import { makeClip, timeline, isSceneClip } from './model.js';
import { assetURL } from './media/source.js';
import { createRenderer } from './render.js';
import { layerGeometry, resolvedLayers } from './rendering/frame-layers.js';
import { visibleImageBounds, replyPortraitImageBounds } from './rendering/image-bounds.js';
import { ensureReplyLayers } from './replies.js';
import { scrubField } from './number-field.js';
import { portraitGeometry, portraitGuides, portraitImageBounds, portraitSpaceCenter, portraitSubjectCenterX, snapPortrait, defaultPortraitExpression, autoPortraitFraming, makePortraitExpression } from './portrait-layout.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const element = (tag, text = '') => { const el = document.createElement(tag); el.textContent = text; return el; };

export function openPortraitEditor(ctx, characterId, expressionId = '') {
  return openEditor(ctx, { characterId, expressionId });
}

export function openReplyPortraitEditor(ctx, clipId) {
  return openEditor(ctx, { clipId });
}

function openEditor(ctx, { characterId, expressionId = '', clipId = '' }) {
  const session = ctx.getSession(), preview = structuredClone(ctx.getProject());
  const replyClip = clipId && preview.clips.find(item => item.id === clipId);
  const character = preview.characters.find(item => item.id === characterId);
  if (clipId && (!replyClip?.reply?.portraitId || isSceneClip(replyClip))) { ctx.notify('请先为这句引用选择立绘。'); return; }
  if (replyClip) ensureReplyLayers(preview);
  const layer = preview.layers.find(item => replyClip ? item.replyPart === 'portrait' : item.type === 'portrait' && !item.clipId);
  if (!layer || (!replyClip && !character)) { ctx.notify('请先配置人物和立绘区域。'); return; }
  let time = 0, clip = replyClip, clipStart = 0;
  if (replyClip) {
    const span = timeline(preview).find(item => item.clip.id === clipId); clipStart = span.start; time = (span.start + span.end) / 2;
    Object.assign(replyClip.reply, { fadeIn: 0, fadeOut: 0 });
  } else {
    preview.layers = preview.layers.filter(item => !item.clipId && !['audio', 'video'].includes(item.type));
    Object.assign(layer, { hidden: false, start: 0 }); delete layer.end; delete layer.keyframes;
    clip = makeClip(characterId, ''); preview.clips = [clip];
  }
  const baseLayer = replyClip ? { ...layer, ...layerGeometry(layer, Math.max(0, time - (layer.clipId ? clipStart : 0) - (layer.start || 0))) } : layer;
  const clipping = replyClip && resolvedLayers(preview, time).find(item => item.id === layer.id)?.clipBounds;
  const guides = portraitGuides(preview, baseLayer), images = new Map();
  if (replyClip) {
    const panel = preview.layers.find(item => item.replyPart === 'panel');
    if (panel) { guides.xs.push(panel.x, panel.x + panel.w); guides.ys.push(panel.y, panel.y + panel.h); }
  }
  const dialog = element('dialog'); dialog.className = 'portrait-editor';
  const title = element('h2', replyClip ? '本句 · 引用立绘调整' : character.name + ' · 立绘调整'); title.id = 'portrait-editor-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const help = element('p', '拖动立绘移动，拖右下角等比缩放；滚轮缩放，方向键微调（Shift加快）。靠近边缘自动吸附，按住 Alt 暂停吸附。');
  const selector = element('select'); selector.setAttribute('aria-label', '调整人物基础或单张差分');
  for (const [id, name] of replyClip ? [] : [['', '所有立绘的基础比例与位置'], ...character.expressions.map(item => [item.id, item.name + ' · 单独微调'])]) {
    const option = element('option', name); option.value = id; selector.append(option);
  }
  selector.value = expressionId; if (selector.selectedIndex < 0) selector.value = '';
  const stage = element('div'); stage.className = 'portrait-editor-stage';
  const canvas = element('canvas'); canvas.width = preview.width; canvas.height = preview.height; canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '当前布景中的立绘，可拖动或用方向键移动');
  const overlay = element('div'); overlay.className = 'portrait-editor-overlay';
  const box = element('div'); box.className = 'portrait-editor-box';
  const handle = element('button'); handle.type = 'button'; handle.className = 'portrait-editor-handle'; handle.setAttribute('aria-label', '拖动等比缩放立绘');
  box.append(handle); overlay.append(box); stage.append(canvas, overlay);
  const controls = element('div'); controls.className = 'portrait-editor-controls';
  const fields = {};
  for (const [key, name] of [['scale', '比例 / %'], ['dx', '水平偏移 / px'], ['dy', '垂直偏移 / px']]) {
    const label = element('label'), input = element('input');
    input.type = 'number'; input.step = key === 'scale' ? '1' : '0.1'; input.dataset.scrubStep = '1';
    input.min = key === 'scale' ? '1' : '-32768'; input.max = key === 'scale' ? '2000' : '32768'; fields[key] = input;
    const applyValue = () => {
      if (busy) return;
      target()[key] = input.valueAsNumber / (key === 'scale' ? 100 : 1);
      snapped = {};
      void draw();
    };
    let before;
    input.addEventListener('scrubpreview', () => {
      before ??= { transform: target(), value: target()[key], guides: snapped };
      applyValue();
    });
    input.addEventListener('scrubend', event => {
      if (before && !event.detail.commit) {
        before.transform[key] = before.value;
        snapped = before.guides;
        sync(); void draw();
      }
      before = undefined;
    });
    input.addEventListener('change', () => {
      const value = input.valueAsNumber;
      if (Number.isFinite(value) && value >= Number(input.min) && value <= Number(input.max)) applyValue();
      sync();
    });
    label.append(element('span', name), input); controls.append(scrubField(label, input));
  }
  const status = element('p'); status.setAttribute('role', 'status');
  const actions = element('div'); actions.className = 'portrait-editor-actions';
  const toolActions = element('div'); toolActions.className = 'portrait-editor-tools';
  const confirmActions = element('div'); confirmActions.className = 'portrait-editor-confirm';
  const reset = element('button', '恢复基础默认'), cancel = element('button', '取消'), save = element('button', '保存调整');
  let resetAll = null, center = null, auto = null;
  for (const button of [reset, cancel, save]) button.type = 'button';
  save.className = 'prep-primary';
  let image, closed = false, drag, request = 0, batchOp = 0, busy = false, snapped = {};
  const selectedExpression = () => character?.expressions.find(item => item.id === selector.value);
  const expression = () => selectedExpression() || defaultPortraitExpression(character);
  const target = () => replyClip ? (replyClip.reply.portraitTransform ||= { dx: 0, dy: 0, scale: 1 }) : selectedExpression() || (character.portraitTransform ||= { dx: 0, dy: 0, scale: 1 });
  const currentBox = () => resolvedLayers(preview, time).find(item => item.id === layer.id) || portraitGeometry(layer, character, expression());
  const bounds = () => replyClip
    ? replyPortraitImageBounds({ ...portraitGeometry(baseLayer, { portraitTransform: target() }), imageAlign: layer.imageAlign }, image)
    : portraitImageBounds(currentBox(), image, layer.crop, layer.imageAlign === 'bottom');
  const displayBounds = () => {
    const b = bounds(), clipBox = clipping || (!replyClip && expression()?.framing ? { x: 0, y: 0, w: preview.width, h: preview.height } : null);
    if (!clipBox) return b;
    const x = Math.max(b.x, clipBox.x), y = Math.max(b.y, clipBox.y);
    return { x, y, w: Math.max(0, Math.min(b.x + b.w, clipBox.x + clipBox.w) - x), h: Math.max(0, Math.min(b.y + b.h, clipBox.y + clipBox.h) - y) };
  };
  const isDefaultTransform = value => !value || (value.dx === 0 && value.dy === 0 && value.scale === 1);
  const refreshOriginX = entry => {
    if (entry?.framing && entry.framing.originX !== undefined) entry.framing.originX = clamp(layer.x + layer.w / 2, -32768, 65536);
  };
  function setBusy(active) {
    busy = active;
    for (const button of [reset, resetAll, center, auto]) if (button) button.disabled = active;
    save.disabled = active || !image;
  }
  function loadPortraitImage(assetId) {
    const asset = preview.assets.find(item => item.id === assetId);
    if (!asset) return Promise.reject(new Error('立绘图片不存在。'));
    if (!images.has(assetId)) {
      const pending = new Promise((resolve, reject) => {
        const source = new Image(); source.onerror = () => reject(new Error('立绘无法读取，请重新选择图片。'));
        source.onload = () => {
          const finish = () => {
            try {
              const loaded = visibleImageBounds(source, layer.crop);
              if (!loaded || loaded.bounds[2] <= loaded.bounds[0] || loaded.bounds[3] <= loaded.bounds[1]) throw new Error('这张立绘完全透明，请选择有内容的图片。');
              resolve(loaded);
            } catch (error) { reject(error); }
          };
          if (typeof source.decode === 'function') source.decode().catch(() => {}).then(finish);
          else finish();
        }; source.src = assetURL(asset.src);
      }).catch(error => {
        if (images.get(assetId) === pending) images.delete(assetId);
        throw error;
      });
      images.set(assetId, pending);
    }
    return images.get(assetId);
  }
  function ensureDefaultExpression({ framed }) {
    if (!character?.portraitId) return null;
    const currentDefault = defaultPortraitExpression(character);
    if (currentDefault) return currentDefault;
    const existing = character.expressions.find(item => item.assetId === character.portraitId);
    if (existing) { character.defaultExpressionId = existing.id; return existing; }
    if (character.expressions.length >= 200) return null;
    const entry = makePortraitExpression(preview, character.portraitId, '默认立绘');
    if (!framed) delete entry.framing;
    character.expressions.push(entry); character.defaultExpressionId = entry.id;
    const option = element('option', entry.name + ' · 单独微调'); option.value = entry.id; selector.append(option);
    return entry;
  }
  if (!replyClip) {
    center = element('button', '水平居中（全部立绘）'); center.type = 'button';
    center.addEventListener('click', async () => {
      if (!image || busy) return;
      const middle = portraitSpaceCenter(preview.width, resolvedLayers(preview, time));
      if (middle === null) { status.textContent = '两侧没有空余区域，请先调整名单或笔记板。'; return; }
      const single = selectedExpression();
      if (single) {
        if (single.framing) single.framing.originX = clamp(layer.x + layer.w / 2, -32768, 65536);
        const subject = portraitSubjectCenterX(currentBox(), image, layer.crop, layer.imageAlign === 'bottom');
        single.dx = clamp(single.dx + middle - subject, -32768, 32768);
        snapped = { x: middle };
        sync(`已按「${single.name}」的画面主体完成水平居中，不影响其他立绘。`);
        void draw();
        return;
      }
      if (!character.expressions.length) {
        const subject = portraitSubjectCenterX(currentBox(), image, layer.crop, layer.imageAlign === 'bottom');
        const base = character.portraitTransform ||= { dx: 0, dy: 0, scale: 1 };
        base.dx = clamp(base.dx + middle - subject, -32768, 32768);
        snapped = { x: middle };
        sync('已按当前立绘的画面主体完成水平居中。');
        void draw();
        return;
      }
      if (character.portraitId && !defaultPortraitExpression(character) && !ensureDefaultExpression({ framed: false })) {
        status.textContent = '每个人物最多200张立绘，无法补充默认立绘条目。';
        return;
      }
      const token = ++batchOp;
      const unframed = character.expressions.filter(entry => !entry.framing);
      const uniqueAssetIds = [...new Set(unframed.map(entry => entry.assetId))];
      const loadedByAsset = new Map();
      if (uniqueAssetIds.length) {
        setBusy(true);
        status.textContent = `正在逐张分析 ${uniqueAssetIds.length} 张立绘的画面主体…`;
        const settled = await Promise.allSettled(uniqueAssetIds.map(async assetId => [assetId, await loadPortraitImage(assetId)]));
        if (closed || token !== batchOp) return;
        for (const result of settled) if (result.status === 'fulfilled') loadedByAsset.set(result.value[0], result.value[1]);
        setBusy(false);
      }
      const base = character.portraitTransform ||= { dx: 0, dy: 0, scale: 1 };
      base.dx = 0;
      let centered = 0, skipped = 0;
      for (const entry of character.expressions) {
        if (entry.framing) {
          entry.framing.originX = clamp(layer.x + layer.w / 2, -32768, 65536);
          entry.dx = 0;
          centered++;
          continue;
        }
        const entryImage = loadedByAsset.get(entry.assetId);
        if (!entryImage) { skipped++; continue; }
        const entryBox = portraitGeometry(layer, character, entry);
        const subject = portraitSubjectCenterX(entryBox, entryImage, layer.crop, layer.imageAlign === 'bottom');
        entry.dx = clamp(entry.dx + middle - subject, -32768, 32768);
        centered++;
      }
      snapped = { x: middle };
      sync(skipped
        ? `已按每张立绘各自的主体，为 ${centered} 张立绘分别水平居中（另有 ${skipped} 张图片无法读取已跳过）。`
        : `已按每张立绘各自的主体，为全部 ${centered} 张立绘分别完成水平居中。`);
      await draw();
    });
    auto = element('button', '自动取景（全部立绘）'); auto.type = 'button';
    auto.addEventListener('click', () => {
      if (!image || busy) return;
      const single = selectedExpression();
      if (single) {
        const base = character.portraitTransform || { dx: 0, dy: 0, scale: 1 };
        if (base.scale < 0.05) { status.textContent = '请先将人物基础比例调到5%以上，再单独自动取景（或切回「所有立绘」对全部立绘自动取景）。'; return; }
        Object.assign(single, {
          framing: autoPortraitFraming(preview, layer),
          dx: clamp(-base.dx, -32768, 32768),
          dy: clamp(-base.dy, -32768, 32768),
          scale: clamp(1 / base.scale, 0.01, 20),
        });
        snapped = {};
        sync(`已按「${single.name}」的画面尺寸与主体完成自动取景，不影响其他立绘。`);
        void draw();
        return;
      }
      if (character.portraitId && !defaultPortraitExpression(character) && !ensureDefaultExpression({ framed: true })) {
        status.textContent = '每个人物最多200张立绘。';
        return;
      }
      if (!character.expressions.length) return;
      character.portraitTransform = { dx: 0, dy: 0, scale: 1 };
      for (const entry of character.expressions) {
        Object.assign(entry, { framing: autoPortraitFraming(preview, layer), dx: 0, dy: 0, scale: 1 });
      }
      snapped = {};
      sync(`已为全部 ${character.expressions.length} 张立绘分别应用自动取景，每张立绘均按自身画面比例与主体自动居中。`);
      void draw();
    });
    resetAll = element('button', '全部立绘恢复默认'); resetAll.type = 'button';
    resetAll.addEventListener('click', () => {
      if (busy) return;
      character.portraitTransform = { dx: 0, dy: 0, scale: 1 };
      for (const entry of character.expressions) {
        Object.assign(entry, { dx: 0, dy: 0, scale: 1 });
        refreshOriginX(entry);
      }
      snapped = {};
      sync(character.expressions.length
        ? `已将人物基础与全部 ${character.expressions.length} 张立绘恢复为默认比例（100%）与偏移（0, 0）。`
        : '已恢复为默认比例（100%）与偏移（0, 0）。');
      void draw();
    });
    toolActions.append(center, auto, reset, resetAll);
  }
  if (replyClip) {
    const upper = element('button', '上半身'); upper.type = 'button';
    upper.addEventListener('click', () => {
      if (!image || busy) return;
      Object.assign(target(), { dx: 0, dy: 0, scale: 1.9 });
      target().dy += baseLayer.y - bounds().y; snapped = {}; sync(); void draw();
    });
    toolActions.append(upper, reset);
  }
  confirmActions.append(cancel, save);
  actions.append(toolActions, confirmActions);
  dialog.append(title, help, ...(!replyClip ? [selector] : []), stage, controls, status, actions); document.body.append(dialog);
  const renderer = createRenderer(canvas);
  function sync(message = '') {
    for (const key of ['scale', 'dx', 'dy']) fields[key].value = String(Math.round(target()[key] * (key === 'scale' ? 100 : 1) * 100) / 100);
    const single = Boolean(selectedExpression());
    reset.textContent = replyClip ? '恢复为 100%' : single ? '恢复当前立绘默认' : '恢复基础默认';
    if (resetAll) resetAll.hidden = !character.expressions.length;
    if (center) center.textContent = single ? '水平居中（当前立绘）' : '水平居中（全部立绘）';
    if (auto) auto.textContent = single ? '自动取景（当前立绘）' : '自动取景（全部立绘）';
    status.textContent = message || (replyClip
      ? '只调整本句的引用立绘；超出引用框的部分会裁切。此处保持整张卡片不透明，便于调整。'
      : single
        ? '当前比例和偏移叠加在人物基础上，只影响这张立绘。'
        : '当前设置对所有立绘生效；「水平居中」与「自动取景」会按每张立绘各自的画面分别计算应用。');
  }
  function snap(disabled = false) {
    snapped = {};
    if (!image || disabled) return;
    snapped = snapPortrait(bounds(), guides, 8 * preview.width / Math.max(1, canvas.getBoundingClientRect().width));
    const item = target(); item.dx = clamp(item.dx + snapped.dx, -32768, 32768); item.dy = clamp(item.dy + snapped.dy, -32768, 32768);
  }
  function showBounds() {
    overlay.querySelectorAll('.portrait-editor-guide').forEach(item => item.remove());
    box.hidden = !image;
    if (!image) return;
    const b = displayBounds(); box.hidden = b.w <= 0 || b.h <= 0;
    Object.assign(box.style, { left: b.x / preview.width * 100 + '%', top: b.y / preview.height * 100 + '%', width: b.w / preview.width * 100 + '%', height: b.h / preview.height * 100 + '%' });
    for (const axis of ['x', 'y']) if (snapped[axis] != null) {
      const line = element('div'); line.className = 'portrait-editor-guide ' + axis;
      line.style[axis === 'x' ? 'left' : 'top'] = snapped[axis] / (axis === 'x' ? preview.width : preview.height) * 100 + '%'; overlay.append(line);
    }
  }
  async function draw() {
    showBounds();
    try { await renderer.draw(preview, time); } catch (error) { if (!closed) { status.textContent = error.message; save.disabled = true; } }
  }
  async function choose() {
    const token = ++request; batchOp++; setBusy(false); image = null; drag = null; snapped = {}; save.disabled = true;
    if (!replyClip) clip.expressionId = selector.value;
    sync(); showBounds();
    const assetId = replyClip ? replyClip.reply.portraitId : expression()?.assetId || character.portraitId;
    const asset = preview.assets.find(item => item.id === assetId);
    if (!asset) { status.textContent = '请先批量导入这个人物的立绘。'; return; }
    status.textContent = '正在读取立绘…';
    try {
      const loaded = await loadPortraitImage(assetId); if (closed || token !== request) return;
      image = loaded; save.disabled = false; sync(); await draw();
    } catch (error) { if (!closed && token === request) status.textContent = error.message; }
  }
  const point = event => { const r = canvas.getBoundingClientRect(); return { x: (event.clientX - r.left) * preview.width / r.width, y: (event.clientY - r.top) * preview.height / r.height }; };
  stage.addEventListener('pointerdown', event => {
    if (!image || busy || event.button !== 0) return;
    const start = point(event), b = bounds(), visible = displayBounds(), resize = event.target === handle;
    if (!resize && (start.x < visible.x || start.y < visible.y || start.x > visible.x + visible.w || start.y > visible.y + visible.h)) return;
    drag = { id: event.pointerId, start, bounds: b, before: { dx: target().dx, dy: target().dy, scale: target().scale }, resize };
    stage.setPointerCapture(event.pointerId); canvas.focus(); event.preventDefault();
  });
  stage.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const p = point(event), dx = p.x - drag.start.x, dy = p.y - drag.start.y, item = target(); Object.assign(item, drag.before);
    if (drag.resize) {
      const b = drag.bounds, factor = 1 + (dx * b.w + dy * b.h) / (b.w * b.w + b.h * b.h);
      item.scale = clamp(drag.before.scale * factor, 0.01, 20);
      const resized = bounds(); item.dx += b.x - resized.x; item.dy += b.y - resized.y;
    } else { item.dx += dx; item.dy += dy; }
    item.dx = clamp(item.dx, -32768, 32768); item.dy = clamp(item.dy, -32768, 32768);
    snap(event.altKey); sync(); void draw();
  });
  const finish = event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (event.type === 'pointercancel') Object.assign(target(), drag.before);
    drag = null; if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId); sync(); void draw();
  };
  stage.addEventListener('pointerup', finish); stage.addEventListener('pointercancel', finish);
  canvas.addEventListener('wheel', event => {
    if (!image || busy) return; event.preventDefault(); target().scale = clamp(target().scale * (event.deltaY < 0 ? 1.03 : 1 / 1.03), 0.01, 20); snap(event.altKey); sync(); void draw();
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction || !image || busy) return; event.preventDefault();
    target().dx = clamp(target().dx + direction[0] * (event.shiftKey ? 10 : 1), -32768, 32768);
    target().dy = clamp(target().dy + direction[1] * (event.shiftKey ? 10 : 1), -32768, 32768);
    snapped = {}; sync(); void draw();
  });
  selector.addEventListener('change', () => { void choose(); });
  reset.addEventListener('click', () => {
    if (busy) return;
    if (replyClip) {
      Object.assign(target(), { dx: 0, dy: 0, scale: 1 });
      snapped = {}; sync('已将引用立绘恢复为默认比例（100%）与偏移（0, 0）。'); void draw();
      return;
    }
    const single = selectedExpression();
    if (single) {
      Object.assign(single, { dx: 0, dy: 0, scale: 1 });
      refreshOriginX(single);
      snapped = {};
      const base = character.portraitTransform;
      sync(isDefaultTransform(base)
        ? `已将「${single.name}」恢复为默认比例（100%）与偏移（0, 0）。`
        : `已将「${single.name}」的单独微调恢复为默认（100%, 0, 0），现跟随人物基础；如需连同基础一起重置，请点「全部立绘恢复默认」。`);
      void draw();
      return;
    }
    character.portraitTransform = { dx: 0, dy: 0, scale: 1 };
    snapped = {};
    const hasCustom = character.expressions.some(entry => !isDefaultTransform(entry));
    sync(hasCustom
      ? '已将人物基础恢复为默认比例（100%）与偏移（0, 0）；单张差分的单独微调已保留，如需全部归零请点「全部立绘恢复默认」。'
      : '已将人物基础恢复为默认比例（100%）与偏移（0, 0）。');
    void draw();
  });
  cancel.addEventListener('click', () => dialog.close());
  save.addEventListener('click', () => {
    try {
      if (ctx.getSession() !== session) throw new Error('工程已切换，请重新打开立绘调整。');
      const ok = ctx.commit(replyClip ? '调整引用立绘' : '调整人物立绘', p => {
        if (replyClip) {
          const current = p.clips.find(item => item.id === clipId);
          if (!current || isSceneClip(current)) throw new Error('这句发言已删除，请重新打开引用立绘调整。');
          if (current.reply?.portraitId !== replyClip.reply.portraitId) throw new Error('引用立绘已更换，请重新打开调整。');
          current.reply.portraitTransform = { ...target() };
          return;
        }
        const current = p.characters.find(item => item.id === characterId); if (!current) throw new Error('人物已删除。');
        if (character.portraitTransform) current.portraitTransform = { ...character.portraitTransform };
        if (character.defaultExpressionId) current.defaultExpressionId = character.defaultExpressionId;
        for (const expression of character.expressions) {
          const entry = current.expressions.find(item => item.id === expression.id);
          if (entry) {
            Object.assign(entry, { dx: expression.dx, dy: expression.dy, scale: expression.scale });
            if (expression.framing) entry.framing = { ...expression.framing };
            else delete entry.framing;
          } else current.expressions.push(structuredClone(expression));
        }
      });
      if (ok !== false) dialog.close();
      else status.textContent = '保存未完成，请检查调整数值。';
    } catch (error) { status.textContent = error.message; }
  });
  dialog.addEventListener('close', () => { closed = true; batchOp++; renderer.dispose(); dialog.remove(); });
  dialog.showModal(); void choose();
}
