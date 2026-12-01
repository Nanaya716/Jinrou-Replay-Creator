"""Render the small set of roster counters in Photoshop, when it is available."""
import base64
import hashlib
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

from psd_tools import PSDImage
from psd_tools.constants import Resource


def number_values(text, role):
    pattern = r'[0-9]+|[０-９]+|[零〇一二三四五六七八九十两]+'
    matches = list(re.finditer(pattern, text))
    if len(matches) != 1:
        return []
    span = matches[0]
    digits = span.group()
    def format_number(value):
        if digits.isdecimal():
            result = str(value).zfill(len(digits)) if digits.startswith(('0', '０')) else str(value)
            return result.translate(str.maketrans('0123456789', '０１２３４５６７８９')) if digits[0] >= '０' else result
        han = '零一二三四五六七八九'
        if value < 10:
            return han[value]
        return (han[value // 10] if value >= 20 else '') + '十' + (han[value % 10] if value % 10 else '')
    result = []
    for value in range(0 if role == 'alive' else 1, 31):
        replacement = text[:span.start()] + format_number(value) + text[span.end():]
        result.append((str(value) if role == 'alive' else replacement, replacement))
    return result


def render_sprites(doc, targets, root, folder):
    seed = PSDImage.new('RGB', doc.size)
    for resource in (Resource.RESOLUTION_INFO, Resource.ICC_PROFILE):
        if resource in doc.image_resources:
            seed.image_resources[resource] = doc.image_resources[resource]
    entries = []
    fonts = set()
    for layer, node, values in targets:
        fonts.update(run.style.font_name for paragraph in layer.typesetting.paragraphs for run in paragraph.runs if run.style.font_name)
        complex_layer = layer.has_effects() or layer.has_mask() or layer.has_vector_mask()
        for key, replacement in values:
            copy = layer.copy_to(seed)
            copy.name = 'v' + str(len(entries))
            copy.opacity = 255
            entries.append((node, key, replacement, complex_layer))
    seed.save(folder / 'seed.psd')
    (folder / 'plan.txt').write_text('\n'.join(f"{node['role']}\t{quote(value, safe='')}\t{int(complex_layer)}"
                                                for node, _, value, complex_layer in entries), 'ascii')
    (folder / 'fonts.txt').write_text('\n'.join(quote(font, safe='') for font in sorted(fonts)), 'ascii')
    script = folder / 'render.jsx'
    shutil.copyfile(root / 'desktop' / 'render-text-variants.jsx', script)
    output = folder / 'result.psd'
    key = hashlib.sha256()
    for path in (folder / 'seed.psd', folder / 'plan.txt', script, Path(__file__)):
        key.update(path.read_bytes())
    # Replacing or activating fonts must invalidate the previous native pixels.
    for path in (Path(os.environ['SystemRoot']) / 'Fonts', Path(os.environ['LOCALAPPDATA']) / 'Microsoft/Windows/Fonts',
                 Path(os.environ['APPDATA']) / 'Adobe/CoreSync/plugins/livetype/r'):
        if path.is_dir():
            for font_file in sorted(path.iterdir()):
                stat = font_file.stat()
                key.update(f'{font_file.name}\0{stat.st_size}:{stat.st_mtime_ns}\n'.encode('utf-8'))
    cache = folder.parent / 'roster-type-cache.bin'
    cached = None
    if cache.is_file() and cache.stat().st_size <= 32 * 1024 * 1024:
        with cache.open('rb') as source:
            if source.read(32) == key.digest():
                checksum, data = source.read(32), source.read()
                if checksum == hashlib.sha256(data).digest():
                    cached = data
    if cached is None:
        powershell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
        command = "$ErrorActionPreference='Stop'; $p=New-Object -ComObject Photoshop.Application; $null=$p.DoJavaScriptFile($env:JINROU_TEXT_SCRIPT)"
        run = subprocess.run([str(powershell), '-NoProfile', '-NonInteractive', '-Command', command], cwd=folder,
                             env={**os.environ, 'JINROU_TEXT_SCRIPT': str(script)}, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, timeout=85, creationflags=subprocess.CREATE_NO_WINDOW)
        missing_font = folder / 'missing-font.txt'
        if missing_font.is_file():
            raise ValueError('Photoshop 缺少字体「' + missing_font.read_text('utf-8-sig').strip()[:200] + '」')
        run.check_returncode()
        if output.stat().st_size > 96 * 1024 * 1024:
            raise ValueError('字形文件过大')
    rendered = PSDImage.open(io.BytesIO(cached) if cached is not None else output)
    sheets = {layer.name: layer for layer in rendered}
    total = 0
    variants = {}
    originals = {}
    for index, (node, text_key, replacement, complex_layer) in enumerate(entries):
        layer = sheets['v' + str(index)]
        if layer.width <= 0 or layer.height <= 0 or layer.width * layer.height > 2_000_000:
            raise ValueError('字形尺寸无效')
        image = layer.topil().convert('RGBA')
        buffer = io.BytesIO()
        image.save(buffer, 'PNG')
        src = 'data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')
        total += len(src)
        if total > 8 * 1024 * 1024:
            raise ValueError('字形像素过多')
        pixels = {'x': layer.left, 'y': layer.top, 'w': layer.width, 'h': layer.height, 'src': src}
        if complex_layer and replacement == node['text']:
            originals[node['id']] = pixels
        if node['role'] in ('day', 'alive'):
            variants.setdefault(node['id'], []).append({'text': text_key, **pixels})
    for _, node, _ in targets:
        if node['id'] in variants:
            node['textVariants'] = variants[node['id']]
        if node['id'] in originals:
            node.update(originals[node['id']])
            node.pop('previewSrc', None)
            node['contentBounds'] = [0, 0, node['w'], node['h']]
    if cached is None and output.stat().st_size <= 32 * 1024 * 1024 - 64:
        pending = folder / 'cache.bin'
        data = output.read_bytes()
        pending.write_bytes(key.digest() + hashlib.sha256(data).digest() + data)
        os.replace(pending, cache)


def add_text_variants(doc, result, root):
    targets = []
    for role in ('day', 'alive', 'rosterTitle', 'aliveLabel'):
        sources = [node for node in result['layers'] if node.get('role') == role and node.get('templateImport') and node['ownVisible'] and node['kind'] == 'type']
        if len(sources) != 1:
            continue
        node = sources[0]
        if len(node['text']) > 256:
            continue
        layer = doc
        for index in node['id'].split('.'):
            layer = layer[int(index)]
        values = number_values(node['text'], role) if role in ('day', 'alive') else []
        if role == 'alive':
            for key, rendered in values:
                if rendered == node['text']:
                    node['originalCount'] = key
        if (layer.has_effects() or layer.has_mask() or layer.has_vector_mask()) and all(v != node['text'] for _, v in values):
            values.append((node['text'], node['text']))
        if values:
            targets.append((layer, node, values))
    if not targets:
        return
    try:
        if os.name != 'nt':
            raise FileNotFoundError('Photoshop automation unavailable')
        import winreg
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r'Photoshop.Application\CLSID'):
            pass
        if sum(max(1, layer.width * layer.height) * len(values) for layer, _, values in targets) > 10_000_000:
            raise ValueError('字形像素过多')
        sys.stderr.buffer.write(b'[roster-text-render]\n')
        sys.stderr.buffer.flush()
        scratch = root / '.desktop-data'
        scratch.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='psd-type-', dir=scratch) as directory:
            render_sprites(doc, targets, root, Path(directory))
    except Exception as exc:
        detail = '本机未找到 Photoshop' if isinstance(exc, FileNotFoundError) else 'Photoshop 未完成字形生成'
        if isinstance(exc, ValueError) and str(exc).startswith('Photoshop 缺少字体'):
            detail = str(exc)
        result['warnings'].append(f'{detail}。已保留原文字像素，变化后的日期与人数使用文字层字体绘制。')
