"""Bounded read-only PSD worker: stdin PSD bytes, stdout JSON; no external files."""
import base64
import io
import json
import logging
import math
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
vendor = ROOT / 'runtime' / 'psd_vendor'
if not vendor.is_dir() and not (ROOT / 'distribution.json').exists():
    env_vendor = os.environ.get('JINROU_PSD_VENDOR', '').strip()
    if env_vendor:
        vendor = Path(env_vendor)
sys.path.insert(0, str(vendor))
MAX_INPUT, MAX_OUTPUT = 64 * 1024 * 1024, 96 * 1024 * 1024
MAX_IMAGE_PIXELS, MAX_TOTAL_PIXELS, MAX_LAYERS = 24_000_000, 100_000_000, 240
LEGACY_FLOW_GROUPS = ('投票', '处刑', '夜晚', '夜晚结算', '白天开始')
IMPORT_LABEL, GUIDE_LABEL, PREVIEW_LABEL = '【导入】', '【定位】', '【仅预览】'
CHANNELS = {'共有频道': 'shared', '人狼频道': 'wolves'}


def template_name(name):
    return name.removeprefix(IMPORT_LABEL).removeprefix(GUIDE_LABEL).strip()


def layer_role(name):
    """Short template names, retaining the shipped v3 names for compatibility."""
    name = template_name(name)
    names = {'背景': 'background', '边框': 'shell', '左边栏': 'sidebar', '发言框': 'speechPanel',
             '笔记板': 'note', '名牌': 'nameplate',
             '头像': 'avatars', '立绘': 'portrait', '姓名': 'speaker', '台词': 'subtitle', '状态': 'status',
             '引用框': 'replyPanel', '引用名': 'replyName', '引文': 'replyBody', '引用立绘': 'replyPortrait',
             '笔记正文': 'noteBody', '处刑记录': 'noteExecution', '死体记录': 'noteDeaths',
             '日期': 'day', '人数': 'alive', '名单': 'rosterArea', '头像框': 'rosterFrame',
             '名单文字': 'rosterText', '名单标题': 'rosterTitle', '人数标签': 'aliveLabel', '人数预设': 'rosterPreset'}
    if name in names:
        return names[name]
    for prefix, role in [('寒蝉主机版', 'background'), ('固定外框', 'shell'), ('记录板', 'note'),
                         ('姓名签', 'nameplate'), ('生存头像', 'avatars'), ('当前发言人', 'portrait'),
                         ('文字快照 · 姓名', 'speaker'), ('文字快照 · 全宽发言', 'subtitle'),
                         ('日期与生存人数', 'status')]:
        if name.startswith(prefix):
            return role
    return None


def character_name(name):
    return re.sub(r'^(?:头像[：:\s]+|\d{1,2}[\s.、_-]+)', '', name).strip()[:200]


def dynamic_text(layer):
    xx, xy, yx, yy, tx, ty = layer.transform
    box = [layer.left, layer.top, layer.width, layer.height]
    shapes = layer.engine_dict.get('Rendered', {}).get('Shapes', {}).get('Children', [])
    if shapes and abs(xy) <= 1e-6 and abs(yx) <= 1e-6 and xx > 0 and yy > 0:
        bounds = shapes[0].get('Cookie', {}).get('Photoshop', {}).get('BoxBounds')
        if bounds and len(bounds) == 4:
            left, top, right, bottom = (float(value.value) for value in bounds)
            box = [tx + left * xx, ty + top * yy, (right - left) * xx, (bottom - top) * yy]
    if any(not math.isfinite(value) or abs(value) > 32768 for value in box) or min(box[2:]) <= 0:
        raise ValueError('文字框尺寸无效')
    paragraph = layer.typesetting.paragraphs[0]
    style = paragraph.runs[0].style
    font = style.font_name.casefold()
    family = next((key for prefix, key in (
        ('microsoftyahei', 'sans'), ('simsun', 'serif'), ('lxgwwenkai', 'wenkai'), ('opposans', 'oppo'),
        ('uddigikyokashonp', 'kyokashoNP'), ('uddigikyokashonk', 'kyokashoNK'),
    ) if font.startswith(prefix)), 'sans')
    fill = style.fill_color
    ink = '#%02x%02x%02x' % tuple(round(max(0, min(1, value)) * 255) for value in fill[1:]) if fill and len(fill) == 4 else None
    horizontal, vertical = math.hypot(xx, xy), math.hypot(yx, yy)
    size = style.font_size * style.vertical_scale * vertical
    leading = size * paragraph.style.auto_leading if style.auto_leading else style.leading * vertical
    spacing = style.tracking * style.font_size * horizontal / 1000
    scale_x = style.horizontal_scale * horizontal / (style.vertical_scale * vertical)
    if size <= 0 or not all(map(math.isfinite, (size, leading, spacing, scale_x))):
        raise ValueError('字形尺寸无效')
    return box, {
        'fontFamily': family, 'fontSize': size, 'lineHeight': leading or size * 1.45,
        'fontWeight': '700' if style.faux_bold or 'bold' in font else '400',
        'fontStyle': 'italic' if style.faux_italic or 'italic' in font else 'normal',
        'textAlign': {'LEFT': 'left', 'RIGHT': 'right'}.get(paragraph.style.justification.name, 'center'),
        'letterSpacing': spacing, 'textScaleX': scale_x, **({'color': ink} if ink else {}),
    }, style.font_name[:200], style.font.family[:200] if style.font else ''


def main():
    from PIL import Image, ImageChops, ImageDraw, ImageOps, ImageStat
    from psd_tools import PSDImage
    logging.disable(logging.CRITICAL)
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    payload = sys.stdin.buffer.read(MAX_INPUT + 1)
    if len(payload) > MAX_INPUT:
        raise ValueError('PSD文件超过64 MiB，请合并不需要的图层后重试。')
    if payload[:6] != b'8BPS\x00\x01':
        raise ValueError('请选择PSD文件；当前不支持PSB大文档。')
    doc = PSDImage.open(io.BytesIO(payload))
    if doc.depth != 8 or doc.color_mode.name != 'RGB':
        raise ValueError('请在绘图软件中另存为8位RGB PSD后导入。')
    result = {'width': doc.width, 'height': doc.height, 'layers': [], 'characters': [], 'warnings': []}
    budget = {'pixels': 0, 'encoded': 0, 'nodes': 0, 'embedded': 0}

    def check_size(width, height):
        if not 0 < width <= 16384 or not 0 < height <= 16384 or width * height > MAX_IMAGE_PIXELS:
            raise ValueError('PSD包含过大的画布或图层，请缩小或拆分后导入。')

    def encode(image):
        if image is None:
            return None
        check_size(*image.size)
        budget['pixels'] += image.width * image.height
        if budget['pixels'] > MAX_TOTAL_PIXELS:
            raise ValueError('PSD图层总像素过多，请仅保留需要的素材后导入。')
        buffer = io.BytesIO()
        image.convert('RGBA').save(buffer, format='PNG')
        data = 'data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')
        budget['encoded'] += len(data)
        if budget['encoded'] > MAX_OUTPUT - 1024 * 1024:
            raise ValueError('提取后的素材超过96 MiB，请拆分PSD。')
        return data

    def preview(node, image):
        if image is None:
            return
        rgba = image.convert('RGBA')
        bounds = rgba.getchannel('A').getbbox()
        node['contentBounds'] = list(bounds) if bounds else None
        if bounds and bounds != (0, 0, rgba.width, rgba.height):
            node['previewSrc'] = encode(rgba.crop(bounds))

    def count_node():
        budget['nodes'] += 1
        if budget['nodes'] > MAX_LAYERS:
            raise ValueError('PSD超过240个图层，请先整理需要的图层。')

    def resembles(cache, target, other):
        size = (min(96, cache.width), min(96, cache.height))
        sample = cache.convert('RGBA').resize(size, Image.Resampling.LANCZOS)
        def error(image):
            tiny = image.resize(size, Image.Resampling.LANCZOS)
            return max(ImageStat.Stat(ImageChops.difference(tiny, sample)).mean)
        closest = error(target)
        return closest < 3 and closest * 2 < error(other)

    def embedded_character(layer, node, cache):
        smart = layer.smart_object
        if smart.kind != 'data':
            result['warnings'].append(f'「{layer.name}」是外链智能对象，仅可使用保存的预览；未读取外部文件。')
            return
        data = smart.data
        budget['embedded'] += len(data)
        if budget['embedded'] > 128 * 1024 * 1024:
            raise ValueError('嵌入对象总数据过大，请拆分PSD。')
        if data[:6] not in (b'8BPS\x00\x01', b'8BPS\x00\x02'):
            return
        child = PSDImage.open(io.BytesIO(data))
        if child.depth != 8 or child.color_mode.name != 'RGB':
            result['warnings'].append(f'「{layer.name}」内部不是8位RGB，只提供外层预览。')
            return
        candidates = []
        for item in child.descendants():
            count_node()
            if not item.is_group() and item.width > 0 and item.height > 0:
                check_size(item.width, item.height)
                candidates.append(item)
        originals = [item for item in candidates if item.name == '立绘' or item.name.startswith('完整立绘')]
        if not originals:
            result['warnings'].append(f'「{layer.name}」内部没有「立绘」层，未作为人物导入。')
            return
        original = originals[0]
        image = original.topil()
        if image is None:
            return
        check_size(child.width, child.height)
        avatar = Image.new('RGBA', child.size, '#b6b2a4')
        base = next((item for item in candidates if item.name in ('底色', '头像底色')), None)
        if base is not None:
            avatar.alpha_composite(base.topil().convert('RGBA'), (base.left, base.top))
        avatar.alpha_composite(image.convert('RGBA'), (original.left, original.top))
        marker = next((item for item in candidates if item.name == '退场标记' or item.name.startswith('死亡X')), None)
        variant = next((item for item in candidates if item.name in ('退场立绘', '死亡灰阶立绘')), None)
        left, top, right, bottom = layer.bbox
        square = (left, top, right, top, right, bottom, left, bottom)
        cached_square = (layer.parent.name == IMPORT_LABEL + '头像' and node.get('src') and cache is not None and
                         layer.width == layer.height and smart.transform_box == square)
        looks_alive = original.is_visible() and not any(item.is_visible() for item in (marker, variant) if item is not None)
        candidate = {'id': node['id'] + '-character', 'name': character_name(layer.name),
            'sourceLayerId': node['id'], 'sourceLayerName': layer.name[:200], 'sourceName': original.name,
            'w': original.width, 'h': original.height}
        if marker is not None:
            dead = avatar.copy()
            if variant is not None:
                dead = Image.new('RGBA', child.size, '#b6b2a4')
                if base is not None:
                    dead.alpha_composite(base.topil().convert('RGBA'), (base.left, base.top))
                dead.alpha_composite(variant.topil().convert('RGBA'), (variant.left, variant.top))
            else:
                dead = dead.convert('L').convert('RGBA')
            dead.alpha_composite(marker.topil().convert('RGBA'), (marker.left, marker.top))
            candidate['deadSrc'] = encode(dead)
            # A placed Smart Object can show a different layer comp from its embedded document.
            if cached_square:
                looks_alive = not resembles(cache, dead, avatar) if looks_alive else resembles(cache, avatar, dead)
        candidate['avatarSrc'] = node['src'] if cached_square and looks_alive else encode(avatar)
        result['characters'].append(candidate)

    def simple_character(node):
        image = Image.open(io.BytesIO(base64.b64decode(node['src'].split(',', 1)[1]))).convert('RGBA')
        dead = ImageOps.grayscale(image).convert('RGBA')
        dead.putalpha(image.getchannel('A'))
        draw = ImageDraw.Draw(dead)
        inset, width = min(image.size) // 8, max(2, min(image.size) // 16)
        draw.line((inset, inset, image.width - inset, image.height - inset), fill='#ab3737', width=width)
        draw.line((image.width - inset, inset, inset, image.height - inset), fill='#ab3737', width=width)
        result['characters'].append({'id': node['id'] + '-character', 'name': character_name(node['name']),
            'sourceLayerId': node['id'], 'sourceLayerName': node['name'], 'avatarSrc': node['src'],
            'deadSrc': encode(dead), 'sourceName': node['name'], 'w': node['w'], 'h': node['h']})

    def artwork_member(layer, own_visibility):
        visible = layer.visible if own_visibility else layer.is_visible()
        return visible and not layer.name.startswith((PREVIEW_LABEL, GUIDE_LABEL))

    def artwork_leaves(container):
        for layer in container:
            if not artwork_member(layer, True) or layer.clipping:
                continue
            if layer.is_group():
                yield from artwork_leaves(layer)
            else:
                yield layer

    def walk(container, parent_id='', avatars=False, avatar_parent=None, anchors=False):
        for index, layer in enumerate(container):
            count_node()
            if layer.name.startswith(PREVIEW_LABEL):
                continue
            name = layer.name if avatars else template_name(layer.name)
            if layer.is_group() and name == '默认立绘':
                result['warnings'].append('「默认立绘」组不参与导入；请在软件内为人物配置立绘。')
                continue
            if layer.is_group() and not avatars and name in LEGACY_FLOW_GROUPS:
                result['warnings'].append(f'「{layer.name}」旧流程组不参与导入；流程使用软件内的黑底文字演出。')
                continue
            marked_art = not avatars and layer.name.startswith(IMPORT_LABEL)
            guide = not avatars and (anchors or layer.name.startswith(GUIDE_LABEL))
            prefix, separator, part = name.partition('·')
            channel = CHANNELS.get(prefix.strip()) if marked_art and not guide and separator else None
            role = layer_role(part) if channel else layer_role(layer.name) if not avatars else None
            left, top, right, bottom = layer.bbox
            if marked_art and role and not guide and layer.is_group():
                left, top, right, bottom = layer.extract_bbox(list(artwork_leaves(layer)), include_invisible=True)
            layer_id = f'{parent_id}.{index}' if parent_id else str(index)
            node = {'id': layer_id, 'parentId': parent_id, 'name': name[:200], 'kind': layer.kind,
                'x': left, 'y': top, 'w': right - left, 'h': bottom - top,
                'visible': layer.is_visible(), 'ownVisible': layer.visible, 'opacity': layer.opacity / 255, 'warnings': []}
            if role:
                node['role'] = role
                if channel:
                    node['channel'] = channel
                if role == 'rosterFrame' and min(node['w'], node['h']) >= 4:
                    node['slice'] = {'left': 2, 'top': 2, 'right': 2, 'bottom': 2}
            if guide and role and not layer.is_group():
                node['layoutAnchor'] = True
            if marked_art and role and not guide:
                node['templateImport'] = True
            if max(map(abs, (left, top, right, bottom))) > 32768:
                raise ValueError('PSD图层位置超出导入范围，请移近画布后重试。')
            result['layers'].append(node)
            complex_layer = layer.has_mask() or layer.has_vector_mask() or layer.has_effects() or layer.clipping or layer.blend_mode.name not in ('NORMAL', 'PASS_THROUGH')
            if complex_layer:
                node['warnings'].append('含蒙版、效果或混合；请核对预览，必要时合并此组件或导出PNG。')
            if layer.kind == 'type':
                node['text'] = layer.text[:20000]
            live_text = marked_art and not guide and role in ('day', 'alive')
            if live_text and node['ownVisible']:
                try:
                    if layer.kind != 'type':
                        raise ValueError('须使用文字图层')
                    node['textBox'], node['textStyle'], node['fontPostScriptName'], node['fontFamilyName'] = dynamic_text(layer)
                except (AttributeError, KeyError, IndexError, TypeError, ValueError, ZeroDivisionError):
                    if layer.kind == 'type' and node['w'] > 0 and node['h'] > 0:
                        size = min(600, max(6, node['h']))
                        node.update(textBox=[left, top, node['w'], node['h']], textStyle={
                            'fontFamily': 'sans', 'fontSize': size, 'lineHeight': size * 1.45,
                            'textAlign': 'left', 'letterSpacing': 0, 'textScaleX': 1,
                        })
                        result['warnings'].append(f'「{name}」保留 PSD 原文字像素，新增文字按该层边界排版。')
                    else:
                        result['warnings'].append(f'「{name}」需要可编辑的 Photoshop 文字图层。')
            if layer.is_group():
                metadata_group = guide or name in ('版位', '名单美术') or role == 'rosterText' or (marked_art and not role)
                if node['w'] > 0 and node['h'] > 0 and not metadata_group:
                    check_size(node['w'], node['h'])
                    try:
                        image = layer.composite(viewport=(left, top, right, bottom),
                                                layer_filter=lambda item: artwork_member(item, marked_art))
                        node['src'] = encode(image)
                        preview(node, image)
                        node['opacity'] = 1
                    except ImportError:
                        node['warnings'].append('此组合成需要额外效果组件，请选择像素子层或导出PNG。')
                walk(layer, layer_id, avatars or role == 'avatars', layer_id if role == 'avatars' else avatar_parent,
                     guide or name == '版位')
            else:
                image = None
                try:
                    if layer.width > 0 and layer.height > 0:
                        check_size(layer.width, layer.height)
                        image = layer.topil()
                        text_anchor = role in ('speaker', 'subtitle', 'noteBody', 'noteExecution', 'noteDeaths',
                                               'day', 'alive', 'replyName', 'replyBody')
                        if node.get('layoutAnchor') and text_anchor and image is not None:
                            sample = image.convert('RGBA').getpixel((image.width // 2, image.height // 2))
                            if sample[3]:
                                node['textColor'] = '#%02x%02x%02x' % sample[:3]
                        if not guide:
                            node['src'] = encode(image)
                            preview(node, image)
                except (ImportError, NotImplementedError):
                    node['warnings'].append('此层没有可读取的像素缓存，请导出PNG。')
                # Decorations are not people: only the named avatar group is eligible.
                if layer.kind == 'smartobject' and avatars:
                    embedded_character(layer, node, image)
            if avatars and parent_id == avatar_parent and layer.kind in ('pixel', 'group') and node.get('src'):
                simple_character(node)

    check_size(doc.width, doc.height)
    walk(doc)
    if '--render-text' in sys.argv[1:]:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from psd_text_variants import add_text_variants
        add_text_variants(doc, result, ROOT)
    if not any(layer.get('src') for layer in result['layers']):
        raise ValueError('PSD里没有可读取的图像层，请先在绘图软件中保存像素预览。')
    result['warnings'].append('图层作为图片素材导入；复杂效果需核对预览。人物按确认时的勾选直接加入本局。')
    output = json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    if len(output) > MAX_OUTPUT:
        raise ValueError('提取结果超过96 MiB，请拆分PSD。')
    sys.stdout.buffer.write(output)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        message = str(error) if isinstance(error, (ValueError, ImportError, OSError)) else 'PSD解析失败，请在绘图软件中重新保存后导入。'
        sys.stderr.buffer.write(message.encode('utf-8', errors='replace')[:4000])
        sys.exit(2)
