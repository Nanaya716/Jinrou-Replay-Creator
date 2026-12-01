import { clipDuration, duration, frameAt, isSceneClip, isLockedStage, nextDayStart, nightIntervals, replyTextAt, sceneTextAt, scenePortraitAt, resolvedStageLayers, timeline } from './model.js';
import { createTypefaceLoader } from './fonts.js';
import { noteState } from './notes.js';
import { PSD_ROSTER_FIELDS, VILLAGE_ROSTER_FIELDS, rosterAssetId, rosterCountText } from './roster.js';
import { votePhase, voteFade, drawVoteTable } from './vote.js';
import { resolveReplayNightLayer } from './night.js';
import { sceneryAt, sceneryAssetId } from './scenery.js';
import { nineSliceRects } from './nine-slice.js';
import { drawRichNotes } from './rich-notes.js';
import { fitTextLayer, subtitleWipeRows, textLayout, textLinesForLayer, textVerticalBleed } from './text-layout.js';
import { portraitGeometry, portraitImageBounds, resolvePortrait, portraitSpaceCenter } from './portrait-layout.js';
import { replyFade } from './replies.js';
import { revealEntryIndex, revealPortraitId } from './reveal.js';
import { AUDIO_CAPTION_PREFIX, audioLevel, audioSelectionLength, audioSourceTime, nightAudioRange, resolvedAudioCaptions } from './audio.js';

export { fitTextLayer, subtitleWipeRows, textLinesForLayer, textVerticalBleed };

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const workspacePresetImage = /^assets\/(?:village-final\/(?:avatar-cell|background|clean-shell|nameplate|note-panel|reply-panel)\.png|higurashi-flow\/source\/jyt2\.png)$/;

export function assetURL(src) {
  if (typeof src !== 'string' || !src) throw new Error('素材地址为空。');
  if (/^data:(image|audio|video)\//i.test(src)) return src;
  if (/^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('\\') || /[?#]/.test(src)) {
    throw new Error('素材只支持导入的媒体或工程目录内的相对路径。');
  }
  let decoded;
  try { decoded = decodeURIComponent(src); } catch { throw new Error('素材路径编码无效。'); }
  if (decoded.replaceAll('\\', '/').split('/').some(part => part === '..') || /[:\0]/.test(decoded)) {
    throw new Error('素材路径不能离开工程目录。');
  }
  return src.replaceAll('\\', '/').split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
}

export function layerGeometry(layer, time) {
  const base = { x: layer.x ?? 0, y: layer.y ?? 0, w: layer.w ?? 100, h: layer.h ?? 100 };
  const keys = [...(layer.keyframes || [])].sort((a, b) => a.time - b.time);
  if (!keys.length) return base;
  const samples = keys[0].time > 0 ? [{ time: 0, ...base }, ...keys] : keys;
  const right = samples.findIndex(key => key.time > time);
  const a = samples[right < 0 ? samples.length - 1 : Math.max(0, right - 1)];
  const b = right < 0 ? a : samples[right];
  const progress = a === b ? 0 : clamp((time - a.time) / (b.time - a.time), 0, 1);
  return Object.fromEntries(Object.keys(base).map(key => [key, (a[key] ?? base[key]) + ((b[key] ?? base[key]) - (a[key] ?? base[key])) * progress]));
}

export function resolvedLayers(project, time, fullCaptionId = '', frame = frameAt(project, time)) {
  const total = duration(project);
  time = Math.max(0, Math.min(time, Math.max(0, total - 1e-7)));
  const span = frame.clip ? timeline(project).find(entry => entry.clip.id === frame.clip.id) : null;
  const vote = frame.clip?.sceneStyle === 'replay' && frame.clip.sceneType === 'vote' || frame.clip?.sceneStyle === 'preset';
  const voteShot = vote ? votePhase(frame.clip, frame.localTime) : '';
  const noteClipId = frame.clip?.id || project.clips.at(-1)?.id || '';
  const scenery = sceneryAt(project, noteClipId);
  const hasRoster = project.layers.some(layer => layer.roster);
  const locked = isLockedStage(frame.clip);
  const source = locked ? project.layers.filter(layer => layer.type === 'audio') : project.layers;
  const mainPortrait = source.find(layer => layer.type === 'portrait' && !layer.clipId);
  let centeredPortrait, originX;
  const layers = source.map(layer => layer.note ? { ...layer, ...noteState(project, layer, noteClipId) } : layer).filter(layer => !layer.hidden).flatMap(layer => {
    if (!hasRoster && (VILLAGE_ROSTER_FIELDS.includes(layer.id) || PSD_ROSTER_FIELDS.includes(layer.id))) return [];
    if (frame.clip?.presentation === 'standalone' && layer.type !== 'audio' && layer.clipId !== frame.clip.id) return [];
    if (layer.clipId && frame.clip?.id !== layer.clipId) return [];
    if (vote && layer.type !== 'audio' && ((voteShot === 'black') !== (layer.sceneText === 'voteBlackout'))) return [];
    const scopeTime = layer.clipId ? time - (span?.start ?? 0) : time;
    const start = layer.start ?? 0;
    const end = layer.end ?? (layer.clipId ? (span?.end ?? 0) - (span?.start ?? 0) : total);
    if (scopeTime + 1e-9 < start || scopeTime + 1e-9 >= end) return [];
    const sourceTime = Math.max(0, scopeTime - start);
    let result = { ...layer, ...layerGeometry(layer, sourceTime), sourceTime };
    if (layer.type === 'image') result.assetId = layer.sceneryBase || layer.channelArt ? sceneryAssetId(project, layer, noteClipId, scenery) : rosterAssetId(project, layer, noteClipId);
    if (layer.type === 'text') result.text = rosterCountText(project, layer, noteClipId);
    if (layer.replyText) {
      result.text = replyTextAt(frame.clip);
      if (!result.text) return [];
    }
    if (layer.replyPart) {
      const reply = !isSceneClip(frame.clip) && frame.clip?.reply;
      if (!reply || !(reply.speaker.trim() || reply.text.trim() || reply.portraitId)) return [];
      result.opacity = (result.opacity ?? 1) * (frame.clip.id === fullCaptionId ? 1 : replyFade(frame.clip, frame.localTime));
      if (layer.replyPart === 'name' || layer.replyPart === 'body') {
        result.text = layer.replyPart === 'name' ? reply.speaker : reply.text;
        if (!result.text.trim()) return [];
      }
      if (layer.replyPart === 'portrait') {
        result.assetId = reply.portraitId || '';
        if (!result.assetId) return [];
        result.clipBounds = { x: result.x, y: result.y, w: result.w, h: result.h };
        Object.assign(result, portraitGeometry(result, reply));
      }
    }
    if (layer.sceneText && layer.clipId === frame.clip?.id) {
      result.text = sceneTextAt(frame.clip, frame.localTime, layer.sceneText);
      if (!result.text && (!layer.background || layer.background === 'transparent')) return [];
    }
    if (layer.scenePortrait) {
      result.assetId = scenePortraitAt(frame.clip, frame.localTime);
      if (!result.assetId) return [];
    }
    if (vote && voteShot !== 'black' && (layer.sceneText || layer.scenePortrait)) {
      result.opacity = (result.opacity ?? 1) * voteFade(frame.clip, frame.localTime, voteShot);
      if (layer.voteTable) result.voteHighlight = frame.clip.executionTarget || '';
    }
    result = resolveReplayNightLayer(result, frame.clip, frame.localTime);
    if (!result) return [];
    const character = frame.character;
    if (layer.type === 'portrait') {
      if (!character) return [];
      const { expression, assetId } = resolvePortrait(character, frame.expressionId);
      result.assetId = assetId;
      Object.assign(result, portraitGeometry(result, character, expression));
      if (layer.id === mainPortrait?.id && expression?.framing?.originX !== undefined) {
        centeredPortrait = result; originX = expression.framing.originX;
      }
    } else if (layer.type === 'name') {
      if (!character) return [];
      result.assetId = character.nameplateId || '';
      result.text = character.name;
    } else if (layer.type === 'subtitle') {
      if (!frame.clip || isSceneClip(frame.clip)) return [];
      if (layer.subtitleReveal === 'wipe') {
        result.text = frame.clip.text;
        const length = [...result.text].length;
        result.revealPosition = frame.clip.id === fullCaptionId ? length : frame.revealPosition;
        // Complete the last moving frame without advancing media/cue time or revealing a paused/untouched sentence.
        if (!frame.pausing && frame.clip.hold < 1 / project.fps && clipDuration(frame.clip) - frame.localTime <= 1 / project.fps + 1e-9 && result.revealPosition > 0) result.revealPosition = length;
      } else result.text = frame.clip.id === fullCaptionId ? frame.clip.text : frame.text;
    }
    if (layer.psdTextFrames) {
      const raster = !result.rich?.length && layer.psdTextFrames.find(item => item.text === result.text);
      if (raster) {
        result.assetId = raster.assetId;
        result.psdTextBox = { x: result.x + raster.x * result.w, y: result.y + raster.y * result.h,
          w: raster.w * result.w, h: raster.h * result.h };
      }
      delete result.psdTextFrames;
    }
    return [result];
  });
  if (centeredPortrait) {
    const center = portraitSpaceCenter(project.width, layers);
    if (center !== null) centeredPortrait.x += center - originX;
    centeredPortrait.portraitSubjectCenter = true;
  }
  const panel = layers.find(layer => layer.replyPart === 'panel');
  if (panel) {
    const { left = 0, right = 0, top = 0, bottom = 0, scale = 1 } = panel.slice || {};
    const thickness = Math.min(scale, left + right ? panel.w / (left + right) : scale, top + bottom ? panel.h / (top + bottom) : scale);
    for (const layer of layers) if (layer.replyPart === 'portrait') layer.clipBounds = {
      x: panel.x + left * thickness, y: panel.y + top * thickness,
      w: Math.max(0, panel.w - (left + right) * thickness), h: Math.max(0, panel.h - (top + bottom) * thickness),
    };
  }
  if (locked) layers.push(...resolvedStageLayers(project, frame.clip, frame.localTime));
  if (frame.clip) layers.push(...resolvedAudioCaptions(project, frame.clip.id, frame.localTime, clipDuration(frame.clip)));
  return layers;
}

export function layerSignature(layer) {
  if (!layer) return '';
  const { sourceTime, ...visible } = layer;
  // shortcut: videos are rasterized per frame for interchange; switch to native media effects if long video workflows need smaller packages.
  return JSON.stringify(visible) + (layer.type === 'video' && layer.assetId ? `:${sourceTime}` : '');
}

function waitEvent(element, event, action, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); element.removeEventListener(event, ready); element.removeEventListener('error', failed); };
    const ready = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error('媒体无法读取，请确认路径、格式和浏览器支持。')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('媒体加载或定位超时，请确认文件可以播放。')); }, timeout);
    element.addEventListener(event, ready, { once: true });
    element.addEventListener('error', failed, { once: true });
    try { action(); } catch (error) { cleanup(); reject(error); }
  });
}

const imageVisibleBounds = new WeakMap();
const revealCrop = { minAlpha: 16 };

export function visibleImageBounds(element, crop = {}) {
  let bounds = imageVisibleBounds.get(element);
  if (!bounds) { bounds = new Map(); imageVisibleBounds.set(element, bounds); }
  const width = element.naturalWidth, height = element.naturalHeight;
  const sx = width * (crop.left ?? 0) / 100, sy = height * (crop.top ?? 0) / 100;
  const ex = width * (1 - (crop.right ?? 0) / 100), ey = height * (1 - (crop.bottom ?? 0) / 100);
  const minimum = crop.minAlpha ?? 1;
  const key = `${width},${height},${sx},${sy},${ex},${ey},${minimum}`;
  if (!bounds.has(key)) {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const sampled = canvas.getContext('2d', { willReadFrequently: true });
    sampled.drawImage(element, 0, 0);
    const x = Math.floor(sx), y = Math.floor(sy), w = Math.ceil(ex) - x, h = Math.ceil(ey) - y;
    let left = ex, top = ey, right = sx, bottom = sy;
    const rowAlpha = new Float64Array(h), rowMoment = new Float64Array(h);
    for (let rowStart = 0; rowStart < h; rowStart += 16) {
      const rows = Math.min(16, h - rowStart), pixels = sampled.getImageData(x, y + rowStart, w, rows).data;
      for (let row = 0; row < rows; row++) for (let column = 0; column < w; column++) {
        const alpha = pixels[(row * w + column) * 4 + 3];
        if (alpha < minimum) continue;
        left = Math.min(left, x + column); top = Math.min(top, y + rowStart + row);
        right = Math.max(right, x + column + 1); bottom = Math.max(bottom, y + rowStart + row + 1);
        rowAlpha[rowStart + row] += alpha;
        rowMoment[rowStart + row] += (x + column + 0.5) * alpha;
      }
    }
    const visible = right > left && bottom > top ? [Math.max(sx, left), Math.max(sy, top), Math.min(ex, right), Math.min(ey, bottom)] : [0, 0, 0, 0];
    const subjectBottom = visible[1] + (visible[3] - visible[1]) * 0.3;
    let alpha = 0, moment = 0;
    // The upper silhouette follows the head and torso instead of an outstretched arm.
    for (let row = Math.floor(visible[1]) - y; row < Math.ceil(subjectBottom) - y; row++) {
      const fraction = Math.max(0, Math.min(y + row + 1, subjectBottom) - Math.max(y + row, visible[1]));
      alpha += rowAlpha[row] * fraction; moment += rowMoment[row] * fraction;
    }
    bounds.set(key, { width, height, bounds: visible, subjectCenterX: alpha ? moment / alpha : (visible[0] + visible[2]) / 2 });
  }
  return bounds.get(key);
}

export function replyPortraitImageBounds(box, image) {
  const [left, top, right, bottom] = image.bounds;
  const w = right - left, h = bottom - top;
  const ratio = w > 0 && h > 0 ? Math.min(box.w / w, box.h / h) : 0;
  return { x: box.x + (box.w - w * ratio) / 2, y: box.y + (box.h - h * ratio) / (box.imageAlign === 'bottom' ? 1 : 2), w: w * ratio, h: h * ratio };
}

function selectionBounds(layers) {
  return layers.filter(layer => layer.type !== 'audio' && !layer.audioCaption).flatMap(({ id, x, y, w, h, clipBounds }) => {
    if (!clipBounds) return [{ id, x, y, w, h }];
    const left = Math.max(x, clipBounds.x), top = Math.max(y, clipBounds.y);
    const right = Math.min(x + w, clipBounds.x + clipBounds.w), bottom = Math.min(y + h, clipBounds.y + clipBounds.h);
    return right > left && bottom > top ? [{ id, x: left, y: top, w: right - left, h: bottom - top }] : [];
  });
}

export function createRenderer(canvas, outputSize) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器无法创建画布。');
  const media = new Map();
  const textLayouts = new Map();
  const fontSet = document.fonts;
  const clearTextLayouts = () => textLayouts.clear();
  fontSet?.addEventListener?.('loadingdone', clearTextLayouts);
  const fonts = createTypefaceLoader();
  const keyCanvas = document.createElement('canvas');
  let revealPlate;
  let serial = 0;
  let queue = Promise.resolve();
  let disposed = false;
  let warmBoundsHandle = 0;
  let warmBoundsMode = '';
  const warmBoundsQueue = [];
  const warmBoundsQueued = new Set();

  function cropKey(crop = {}) {
    return `${crop.left ?? 0},${crop.top ?? 0},${crop.right ?? 0},${crop.bottom ?? 0},${crop.minAlpha ?? 1}`;
  }

  function needsVisibleBounds(layer, asset) {
    if (!asset || asset.type !== 'image' || layer.psdTextBox) return false;
    if (layer.scenePortrait || layer.replyPart === 'portrait' || layer.portraitFit === 'cover') return true;
    if (layer.slice && layer.type === 'image') return false;
    return layer.imageAlign === 'bottom';
  }

  function warmVisibleBounds(element, crop = {}) {
    if (!element?.naturalWidth || !element?.naturalHeight) return null;
    const sw = element.naturalWidth * (1 - ((crop.left ?? 0) + (crop.right ?? 0)) / 100);
    const sh = element.naturalHeight * (1 - ((crop.top ?? 0) + (crop.bottom ?? 0)) / 100);
    if (sw <= 0 || sh <= 0) return null;
    return visibleImageBounds(element, crop);
  }

  function cancelWarmBounds() {
    if (!warmBoundsHandle) return;
    if (warmBoundsMode === 'idle' && typeof globalThis.cancelIdleCallback === 'function') globalThis.cancelIdleCallback(warmBoundsHandle);
    else clearTimeout(warmBoundsHandle);
    warmBoundsHandle = 0;
    warmBoundsMode = '';
  }

  function scheduleWarmBounds() {
    if (disposed || warmBoundsHandle || !warmBoundsQueue.length) return;
    const step = () => {
      warmBoundsHandle = 0;
      warmBoundsMode = '';
      if (disposed) return;
      const next = warmBoundsQueue.shift();
      if (next) {
        try { warmVisibleBounds(next.element, next.crop); } catch { /* 后台预热静默忽略异常 */ }
      }
      if (warmBoundsQueue.length) scheduleWarmBounds();
    };
    if (typeof globalThis.requestIdleCallback === 'function') {
      warmBoundsMode = 'idle';
      warmBoundsHandle = globalThis.requestIdleCallback(step, { timeout: 250 });
    } else {
      warmBoundsMode = 'timeout';
      warmBoundsHandle = setTimeout(step, 16);
    }
  }

  function enqueueWarmBounds(asset, element, crop = {}) {
    if (disposed || !element || asset?.type !== 'image') return;
    const key = `${asset.id}\0${asset.src}\0${cropKey(crop)}`;
    if (warmBoundsQueued.has(key)) return;
    warmBoundsQueued.add(key);
    warmBoundsQueue.push({ element, crop });
    scheduleWarmBounds();
  }

  function subtitleLayout(layer) {
    const width = layer.w / (layer.textScaleX ?? 1);
    const key = [layer.text, width, context.font, context.letterSpacing, context.fontKerning, context.fontStretch, context.fontVariantCaps, context.textRendering, context.direction];
    let cached = textLayouts.get(layer.id);
    if (!cached || !key.every((value, index) => value === cached.key[index])) {
      cached = { key, lines: textLayout(context, layer.text, width) };
    }
    textLayouts.delete(layer.id); textLayouts.set(layer.id, cached);
    if (textLayouts.size > 16) textLayouts.delete(textLayouts.keys().next().value);
    return cached.lines;
  }

  function load(asset) {
    if (!asset || asset.type === 'audio') return Promise.resolve(null);
    let record = media.get(asset.id);
    if (record && record.src !== asset.src) {
      if (record.element.tagName === 'VIDEO') record.element.pause();
      record.element.removeAttribute('src');
      if (record.element.tagName === 'VIDEO') record.element.load();
      media.delete(asset.id); record = null;
    }
    if (!record) {
      const source = assetURL(asset.src);
      const element = asset.type === 'video' ? document.createElement('video') : new Image();
      if (asset.type === 'video') {
        element.preload = 'auto'; element.muted = true; element.playsInline = true;
      }
      record = { src: asset.src, element, promise: null };
      const pending = record;
      // 首次加载图片时等待 decode() 完成，避免首帧绘制因异步位图解码出现闪空或卡顿
      record.promise = waitEvent(element, asset.type === 'video' ? 'loadeddata' : 'load', () => { element.src = source; })
        .then(() => asset.type === 'image' && typeof element.decode === 'function' ? element.decode().catch(() => {}) : undefined)
        .then(() => element)
        .catch(error => {
          if (asset.type === 'image' && workspacePresetImage.test(asset.src)) return null;
          if (media.get(asset.id) === pending) media.delete(asset.id);
          throw error;
        });
      media.set(asset.id, record);
    }
    return record.promise;
  }

  async function prepareLayer(project, layer) {
    if (layer.type === 'audio') return { layer, kind: 'skip' };
    if (layer.openingPanel) return { layer, kind: 'box' };
    if (layer.assetId) {
      const asset = project.assets.find(item => item.id === layer.assetId);
      if (!asset) throw new Error(`图层「${layer.name}」引用的素材不存在。`);
      const element = await load(asset);
      if (!element && layer.replyPart === 'panel') return { layer: { ...layer, background: '#f0eee8' }, kind: 'box' };
      if (!element) return { layer, kind: 'skip' };
      return { layer, kind: 'media', asset, element };
    }
    if (['text', 'name', 'subtitle'].includes(layer.type)) {
      if (layer.audioCaption) {
        const [family, markerFamily] = await Promise.all([
          fonts.load(project, layer), fonts.load(project, { fontFamily: 'wenkai', fontWeight: layer.fontWeight }),
        ]);
        return { layer, kind: 'text', family, markerFamily };
      }
      const family = await fonts.load(project, layer);
      if (layer.rich?.length) {
        const faces = new Map();
        for (const span of layer.rich) {
          if (!span.fontFamily && !span.bold) continue;
          const id = span.fontFamily || layer.fontFamily || 'sans';
          const weight = span.bold ? '700' : layer.fontWeight || '400';
          faces.set(JSON.stringify([id, weight]), [id, weight]);
        }
        const richFamilies = new Map(await Promise.all([...faces.values()].map(async ([id, weight]) =>
          [id, await fonts.load(project, { fontFamily: id, fontWeight: weight })])));
        return { layer: { ...layer, richFamilies }, kind: 'text', family };
      }
      return { layer, kind: 'text', family };
    }
    return { layer, kind: 'box' };
  }

  async function seekVideos(prepared) {
    for (const item of prepared) {
      if (item.kind !== 'media' || item.asset.type !== 'video') continue;
      const { element, layer } = item;
      element.pause();
      const seek = Number.isFinite(element.duration) ? Math.min(layer.sourceTime, Math.max(0, element.duration - 0.001)) : layer.sourceTime;
      if (Math.abs(element.currentTime - seek) > 0.0001) await waitEvent(element, 'seeked', () => { element.currentTime = seek; });
    }
  }

  function drawRevealPortrait(layer, element, [left, top, right, bottom]) {
    if (right <= left || bottom <= top) return;
    const { dx = 0, dy = 0, scale = 1 } = layer.revealFraming || {};
    const key = [layer.w, layer.h, dx, dy, scale].join(',');
    if (revealPlate?.element !== element || revealPlate.key !== key) {
      const plate = revealPlate?.canvas || document.createElement('canvas');
      plate.width = Math.max(1, Math.round(layer.w));
      plate.height = Math.max(1, Math.round(layer.h));
      const painter = plate.getContext('2d'), px = plate.height / 1080;
      const h = (plate.height - 157 * px) * scale, w = h * (right - left) / (bottom - top);
      painter.drawImage(element, left, top, right - left, bottom - top,
        plate.width * .54 + dx * px - w / 2, plate.height - h + dy * px, w, h);
      const edge = painter.createLinearGradient(0, 0, plate.width, 0);
      for (const [at, color] of [[0, 'transparent'], [.035, '#000'], [.93, '#000'], [1, 'transparent']]) edge.addColorStop(at, color);
      painter.globalCompositeOperation = 'destination-in';
      painter.fillStyle = edge; painter.fillRect(0, 0, plate.width, plate.height);
      revealPlate = { canvas: plate, element, key };
    }
    context.drawImage(revealPlate.canvas, layer.x, layer.y, layer.w, layer.h);
  }

  function drawLayerSync(item) {
    if (item.kind === 'skip') return;
    let { layer } = item;
    context.save();
    try {
      context.globalAlpha = layer.opacity ?? 1;
      if (layer.openingPanel) {
        const panel = layer.openingPanel;
        const round = () => context.roundRect(panel.x, panel.y, panel.w, panel.h, panel.radius);
        context.beginPath();
        context.rect(0, 0, layer.w, layer.h);
        round();
        context.globalAlpha *= panel.dimOpacity;
        context.fillStyle = panel.dimColor;
        context.fill('evenodd');
        context.beginPath();
        round();
        context.globalAlpha = (layer.opacity ?? 1) * panel.opacity;
        context.fillStyle = panel.color;
        context.fill();
        if (panel.borderWidth) {
          context.globalAlpha = layer.opacity ?? 1;
          context.lineWidth = panel.borderWidth;
          context.strokeStyle = panel.borderColor;
          context.stroke();
        }
        return;
      }
      if (layer.grayscale) context.filter = 'grayscale(1)';
      const textLayer = !layer.assetId && ['text', 'name', 'subtitle'].includes(layer.type);
      const strokePad = textLayer && layer.strokeWidth ? Math.ceil(layer.strokeWidth / 2) : 0;
      if (layer.background) {
        context.save();
        if (!layer.psdTextBox && !(layer.type === 'portrait' && layer.portraitFit === 'cover')) {
          context.beginPath(); context.rect(layer.x, layer.y, layer.w, layer.h); context.clip();
        }
        if (layer.clipBounds) {
          const { x, y, w, h } = layer.clipBounds;
          context.beginPath(); context.rect(x, y, w, h); context.clip();
        }
        context.fillStyle = layer.background; context.fillRect(layer.x, layer.y, layer.w, layer.h);
        context.restore();
      }
      if (!layer.psdTextBox && !(layer.type === 'portrait' && layer.portraitFit === 'cover')) {
        context.beginPath();
        context.rect(layer.x - strokePad, layer.y - strokePad, layer.w + strokePad * 2, layer.h + strokePad * 2);
        context.clip();
      }
      if (layer.clipBounds) {
        const { x, y, w, h } = layer.clipBounds;
        context.beginPath(); context.rect(x, y, w, h); context.clip();
      }
      if (item.kind === 'media') {
        const { asset } = item;
        let { element } = item;
        if (layer.psdTextBox) {
          const { x, y, w, h } = layer.psdTextBox;
          context.drawImage(element, x, y, w, h);
          return;
        }
        const originalWidth = element.videoWidth || element.naturalWidth;
        const originalHeight = element.videoHeight || element.naturalHeight;
        const crop = layer.crop || {};
        const sx = originalWidth * (crop.left ?? 0) / 100;
        const sy = originalHeight * (crop.top ?? 0) / 100;
        const sw = originalWidth * (1 - ((crop.left ?? 0) + (crop.right ?? 0)) / 100);
        const sh = originalHeight * (1 - ((crop.top ?? 0) + (crop.bottom ?? 0)) / 100);
        if (sw <= 0 || sh <= 0) return;
        if (layer.scenePortrait && asset.type === 'image') {
          const image = item.visibleBounds || visibleImageBounds(element, layer.revealPortrait ? revealCrop : crop), [left, top, right, bottom] = image.bounds;
          if (layer.revealPortrait) { drawRevealPortrait(layer, element, image.bounds); return; }
          if (right <= left || bottom <= top) return;
          const vw = right - left, vh = bottom - top;
          const ratio = Math.min(layer.w / vw, layer.h / vh);
          const dw = vw * ratio, dh = vh * ratio;
          const dx = layer.x + (layer.w - dw) / 2;
          const dy = layer.imageAlign === 'bottom' ? layer.y + layer.h - dh : layer.y + (layer.h - dh) / 2;
          context.drawImage(element, left, top, vw, vh, dx, dy, dw, dh);
          return;
        }
        if ((layer.replyPart === 'portrait' || layer.portraitFit === 'cover') && asset.type === 'image') {
          const image = item.visibleBounds || visibleImageBounds(element, crop), [left, top, right, bottom] = image.bounds;
          if (right <= left || bottom <= top) return;
          const destination = layer.portraitFit === 'cover' ? portraitImageBounds(layer, image, crop) : replyPortraitImageBounds(layer, image);
          context.drawImage(element, left, top, right - left, bottom - top, destination.x, destination.y, destination.w, destination.h);
          return;
        }
        if (layer.slice && layer.type === 'image' && asset.type === 'image') {
          for (const rect of nineSliceRects({ x: sx, y: sy, w: sw, h: sh }, layer, layer.slice)) context.drawImage(element, ...rect);
          return;
        }
        const ratio = (layer.imageFit === 'cover' ? Math.max : Math.min)(layer.w / sw, layer.h / sh);
        const dw = sw * ratio, dh = sh * ratio;
        const visibleBottom = layer.imageAlign === 'bottom' && asset.type === 'image' ? (item.visibleBounds || visibleImageBounds(element, crop)).bounds[3] : null;
        const imageY = layer.imageAlign === 'bottom' && asset.type === 'image'
          ? layer.y + layer.h - (visibleBottom > sy ? visibleBottom - sy : sh) * ratio
          : layer.y + (layer.h - dh) / 2;
        if (layer.chromaKey > 0 && asset.type === 'video') {
          keyCanvas.width = Math.max(1, Math.round(dw)); keyCanvas.height = Math.max(1, Math.round(dh));
          const keyed = keyCanvas.getContext('2d', { willReadFrequently: true });
          keyed.drawImage(element, sx, sy, sw, sh, 0, 0, keyCanvas.width, keyCanvas.height);
          const pixels = keyed.getImageData(0, 0, keyCanvas.width, keyCanvas.height);
          for (let i = 0; i < pixels.data.length; i += 4) {
            const dominance = pixels.data[i + 1] - Math.max(pixels.data[i], pixels.data[i + 2]);
            const threshold = 100 * (1 - layer.chromaKey);
            if (dominance > threshold) pixels.data[i + 3] *= 1 - clamp((dominance - threshold) / 35, 0, 1);
          }
          keyed.putImageData(pixels, 0, 0); element = keyCanvas;
          context.drawImage(element, layer.x + (layer.w - dw) / 2, imageY, dw, dh);
        } else context.drawImage(element, sx, sy, sw, sh, layer.x + (layer.w - dw) / 2, imageY, dw, dh);
      } else if (item.kind === 'text') {
        const { family } = item;
        if (layer.audioCaption) {
          const padding = Math.min(layer.w * 0.04, layer.h * 0.12);
          const maxWidth = layer.w - padding * 2;
          const runs = [
            { text: AUDIO_CAPTION_PREFIX, family: item.markerFamily, spacing: 0 },
            { text: layer.text.slice(AUDIO_CAPTION_PREFIX.length), family, spacing: layer.letterSpacing },
          ];
          function setFont(run, size) {
            context.font = `${layer.fontStyle} ${layer.fontWeight} ${size}px ${run.family}`;
            context.letterSpacing = `${run.spacing * size / layer.fontSize}px`;
          }
          function measure(size) {
            let width = 0;
            for (const run of runs) {
              setFont(run, size);
              run.width = Math.max(0, context.measureText(run.text).width);
              width += run.width;
            }
            return width;
          }
          let size = layer.fitToBox ? Math.min(layer.fontSize, layer.h * 0.75) : layer.fontSize;
          let width = measure(size);
          if (layer.fitToBox && width > maxWidth) {
            size *= maxWidth / width;
            width = measure(size);
          }
          const scale = layer.fitToBox && width > maxWidth ? maxWidth / width : 1;
          const captionWidth = width * scale;
          context.textBaseline = layer.verticalAlign; context.textAlign = 'left';
          let x = layer.x + ({ left: padding, center: (layer.w - captionWidth) / 2, right: layer.w - padding - captionWidth }[layer.textAlign]);
          const y = layer.y + ({ top: padding, middle: layer.h / 2, bottom: layer.h - padding }[layer.verticalAlign]);
          context.lineJoin = 'round';
          context.strokeStyle = layer.strokeColor; context.fillStyle = layer.color;
          if (layer.strokeWidth > 0) context.lineWidth = layer.strokeWidth * size / layer.fontSize;
          for (const run of runs) {
            setFont(run, size);
            const args = scale < 1 && run.width ? [run.text, x, y, run.width * scale] : [run.text, x, y];
            if (layer.strokeWidth > 0) context.strokeText(...args);
            context.fillText(...args);
            x += run.width * scale;
          }
          return;
        }
        context.textBaseline = layer.verticalAlign === 'middle' ? 'middle' : 'top';
        layer = fitTextLayer(context, layer, family);
        const fontSize = layer.fontSize ?? 32;
        context.font = `${layer.fontStyle || 'normal'} ${layer.fontWeight || 'normal'} ${fontSize}px ${family}`;
        context.letterSpacing = (layer.letterSpacing ?? 0) + 'px';
        context.textBaseline = 'top'; context.textAlign = layer.textAlign || 'left'; context.fillStyle = layer.color || '#ffffff';
        const x = layer.textAlign === 'center' ? layer.x + layer.w / 2 : layer.textAlign === 'right' ? layer.x + layer.w : layer.x;
        const scaleX = layer.textScaleX ?? 1;
        if (scaleX !== 1) context.scale(scaleX, 1);
        if (layer.strokeWidth) { context.lineWidth = layer.strokeWidth; context.strokeStyle = layer.strokeColor || '#fff'; context.lineJoin = 'round'; }
        if (layer.rich?.length || layer.paragraphSpacing) drawRichNotes(context, layer, family);
        else if (layer.voteTable) drawVoteTable(context, layer);
        else if (layer.type === 'subtitle' && layer.subtitleReveal === 'wipe') {
          context.textAlign = 'left';
          const wipePadX = strokePad / scaleX;
          for (const row of subtitleWipeRows(context, layer, subtitleLayout(layer))) {
            context.save();
            if (!row.complete) {
              context.beginPath();
              context.rect(layer.x / scaleX - wipePadX, layer.y - strokePad, Math.max(0, row.x + row.revealWidth - (layer.x / scaleX - wipePadX)), layer.h + strokePad * 2);
              context.clip();
            }
            if (layer.strokeWidth) context.strokeText(row.text, row.x, row.y);
            context.fillText(row.text, row.x, row.y);
            context.restore();
          }
        } else {
          const lines = textLinesForLayer(context, layer), lineHeight = layer.lineHeight ?? fontSize * 1.45;
          const firstIdx = lines.findIndex(Boolean);
          const topPad = layer.verticalAlign === 'middle' || firstIdx < 0 ? 0
            : Math.max(0, textVerticalBleed(context, fontSize, lines[firstIdx]).top - firstIdx * lineHeight);
          if (layer.verticalAlign === 'middle') context.textBaseline = 'middle';
          lines.forEach((line, index) => {
            const y = layer.verticalAlign === 'middle' ? layer.y + layer.h / 2 + (index - (lines.length - 1) / 2) * lineHeight : layer.y + topPad + index * lineHeight;
            if (layer.strokeWidth) context.strokeText(line, x / scaleX, y);
            context.fillText(line, x / scaleX, y);
          });
        }
      }
    } finally { context.restore(); }
  }

  function paintPrepared(project, prepared, options) {
    const { width, height, scale = 1 } = outputSize ?? project;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.clearRect(0, 0, width, height);
    if (!options.transparent) { context.fillStyle = '#090b10'; context.fillRect(0, 0, width, height); }
    context.save();
    try {
      if (scale !== 1 || width !== project.width || height !== project.height) {
        const x = Math.max(0, Math.floor((width - project.width * scale) / 2));
        const y = Math.max(0, Math.floor((height - project.height * scale) / 2));
        context.transform(scale, 0, 0, scale, x, y);
        context.imageSmoothingQuality = 'high';
        context.beginPath(); context.rect(0, 0, project.width, project.height); context.clip();
      }
      for (const item of prepared) drawLayerSync(item);
    } finally { context.restore(); }
  }

  async function render(project, time, options = {}, isStale = null) {
    if (disposed) throw new Error('画布已关闭。');
    fonts.sync(project);
    const frame = frameAt(project, time);
    // A paused segment editor can inspect its chosen portrait independently of the
    // caption/timeline position. Playback and exports continue to use frameAt.
    if (options.previewPortrait && frame.clip?.id === options.previewPortrait.clipId && !isSceneClip(frame.clip)) {
      frame.expressionId = options.previewPortrait.expressionId;
    }
    const layers = resolvedLayers(project, time, options.fullCaptionId, frame).filter(layer => !options.layerId || options.layerId === layer.id);
    if (options.straightStageOpacity) for (const layer of layers) if (layer.stageOpacity) layer.opacity = 1;
    // 先并行准备本帧全部素材与字体，期间不清空画布，彻底杜绝首帧黑屏或半成品闪烁
    let prepared;
    try {
      prepared = await Promise.all(layers.map(layer => prepareLayer(project, layer)));
    } catch (error) {
      if (!disposed && isStale?.()) return { bounds: [], skipped: true };
      throw error;
    }
    if (disposed) throw new Error('画布已关闭。');
    if (isStale?.()) return { bounds: [], skipped: true };
    const hasVideo = prepared.some(item => item.kind === 'media' && item.asset.type === 'video');
    const finalize = async () => {
      if (disposed) throw new Error('画布已关闭。');
      if (isStale?.()) return { bounds: [], skipped: true };
      if (hasVideo) {
        await seekVideos(prepared);
        if (disposed) throw new Error('画布已关闭。');
        if (isStale?.()) return { bounds: [], skipped: true };
      }
      for (const item of prepared) {
        if (item.kind === 'media' && item.asset.type === 'image' && needsVisibleBounds(item.layer, item.asset)) {
          item.visibleBounds = warmVisibleBounds(item.element, item.layer.revealPortrait ? revealCrop : item.layer.crop || {});
        }
      }
      paintPrepared(project, prepared, options);
      return { frame, bounds: selectionBounds(layers), skipped: false };
    };
    if (hasVideo) {
      const task = queue.catch(() => {}).then(finalize);
      queue = task;
      return task;
    }
    return finalize();
  }

  function collectWarmTargets(project, time, lookaheadClips = 8, lookbehindClips = 1) {
    const assetsById = new Map(project.assets.map(asset => [asset.id, asset]));
    const charsById = new Map(project.characters.map(character => [character.id, character]));
    const spans = timeline(project);
    const total = duration(project);
    const clamped = Math.max(0, Math.min(time, Math.max(0, total - 1e-7)));
    const foundIndex = spans.findIndex(span => clamped + 1e-9 >= span.start && clamped + 1e-9 < span.end);
    const currentIndex = foundIndex >= 0 ? foundIndex : (spans.length ? spans.length - 1 : -1);
    const assetJobs = new Map();
    const addAsset = (assetId, crop = null) => {
      if (!assetId) return;
      const asset = assetsById.get(assetId);
      if (!asset || asset.type !== 'image') return;
      let job = assetJobs.get(asset.id);
      if (!job) { job = { asset, crops: new Map() }; assetJobs.set(asset.id, job); }
      if (crop !== null) job.crops.set(cropKey(crop), crop);
    };
    const portraitLayer = project.layers.find(layer => !layer.hidden && layer.type === 'portrait' && !layer.clipId);
    const replyPortraitLayer = project.layers.find(layer => !layer.hidden && layer.replyPart === 'portrait');
    const sceneryLayers = project.layers.filter(layer => !layer.hidden && layer.type === 'image' && (layer.sceneryBase || layer.channelArt));
    const currentClipId = currentIndex >= 0 ? spans[currentIndex].clip.id : (project.clips.at(-1)?.id || '');
    for (const layer of project.layers) {
      if (layer.hidden || layer.clipId || layer.type !== 'image' || layer.sceneryBase || layer.channelArt) continue;
      const id = rosterAssetId(project, layer, currentClipId);
      if (id) addAsset(id, needsVisibleBounds(layer, assetsById.get(id)) ? (layer.crop || {}) : null);
    }
    const indices = [];
    if (currentIndex >= 0) {
      const end = Math.min(spans.length - 1, currentIndex + Math.max(0, lookaheadClips));
      for (let i = currentIndex; i <= end; i++) indices.push(i);
      const start = Math.max(0, currentIndex - Math.max(0, lookbehindClips));
      for (let i = currentIndex - 1; i >= start; i--) indices.push(i);
    }
    for (const index of indices) {
      const clip = spans[index].clip;
      if (clip.sceneType === 'reveal') {
        const from = Math.max(0, revealEntryIndex(clamped - spans[index].start));
        for (const row of clip.revealEntries.slice(from, from + 2)) addAsset(revealPortraitId(project, row), revealCrop);
      }
      if (clip.opening) addAsset(clip.opening.background.assetId);
      const scenery = sceneryAt(project, clip.id);
      for (const layer of sceneryLayers) addAsset(sceneryAssetId(project, layer, clip.id, scenery), null);
      if (!isSceneClip(clip)) {
        const character = charsById.get(clip.characterId);
        if (character) {
          if (portraitLayer) {
            const crop = portraitLayer.crop || {};
            const { expression, assetId } = resolvePortrait(character, clip.expressionId);
            addAsset(assetId, (portraitLayer.imageAlign === 'bottom' || expression?.framing) ? crop : null);
            for (const cue of clip.cues || []) {
              if (!cue.expressionId) continue;
              const expr = character.expressions?.find(item => item.id === cue.expressionId);
              if (expr?.assetId) addAsset(expr.assetId, (portraitLayer.imageAlign === 'bottom' || expr.framing) ? crop : null);
            }
          }
          if (character.nameplateId) addAsset(character.nameplateId, null);
        }
        if (clip.reply?.portraitId) addAsset(clip.reply.portraitId, replyPortraitLayer?.crop || {});
      } else {
        for (const result of clip.results || []) {
          if (result.assetId) addAsset(result.assetId, {});
          if (result.rightAssetId) addAsset(result.rightAssetId, {});
        }
      }
      for (const layer of project.layers) {
        if (layer.hidden || layer.clipId !== clip.id || layer.type !== 'image' || !layer.assetId) continue;
        addAsset(layer.assetId, needsVisibleBounds(layer, assetsById.get(layer.assetId)) ? (layer.crop || {}) : null);
      }
    }
    return [...assetJobs.values()];
  }

  async function warmUp(project, time, { lookaheadClips = 8, lookbehindClips = 1, waitCurrent = false } = {}) {
    if (disposed || !project) return;
    fonts.sync(project);
    if (waitCurrent) {
      const frame = frameAt(project, time);
      const layers = resolvedLayers(project, time, '', frame);
      const results = await Promise.allSettled(layers.map(layer => prepareLayer(project, layer)));
      if (disposed) return;
      for (const settled of results) {
        if (settled.status !== 'fulfilled') continue;
        const item = settled.value;
        if (item.kind === 'media' && item.asset.type === 'image' && needsVisibleBounds(item.layer, item.asset)) {
          try { warmVisibleBounds(item.element, item.layer.crop || {}); } catch { /* 忽略单图预热异常 */ }
        }
      }
    }
    const jobs = collectWarmTargets(project, time, lookaheadClips, lookbehindClips);
    for (const layer of project.layers) {
      if (layer.hidden || layer.assetId || !['text', 'name', 'subtitle'].includes(layer.type)) continue;
      void fonts.load(project, layer).catch(() => {});
      if (layer.note?.changes?.length) {
        const seenFaces = new Set();
        for (const change of layer.note.changes) {
          for (const span of change.rich || []) {
            if (!span.fontFamily && !span.bold) continue;
            const id = span.fontFamily || layer.fontFamily || 'sans';
            const weight = span.bold ? '700' : layer.fontWeight || '400';
            const key = `${id}\0${weight}`;
            if (seenFaces.has(key)) continue;
            seenFaces.add(key);
            void fonts.load(project, { fontFamily: id, fontWeight: weight }).catch(() => {});
          }
        }
      }
    }
    let cursor = 0;
    const worker = async () => {
      while (!disposed && cursor < jobs.length) {
        const job = jobs[cursor++];
        try {
          const element = await load(job.asset);
          if (disposed || !element) continue;
          for (const crop of job.crops.values()) enqueueWarmBounds(job.asset, element, crop);
        } catch { /* 后台预热不打断当前预览，真正绘制时再由 draw() 报错 */ }
      }
    };
    const concurrency = Math.min(4, jobs.length);
    for (let i = 0; i < concurrency; i++) void worker();
  }

  return {
    textFamily: (project, layer) => fonts.load(project, layer),
    draw(project, time, playing = false, options = {}) {
      const request = ++serial;
      const effectiveOptions = playing ? { ...options, fullCaptionId: '', previewPortrait: undefined } : options;
      return render(project, time, effectiveOptions, () => request !== serial);
    },
    bounds(project, time) { return selectionBounds(resolvedLayers(project, time)); },
    warmUp,
    async preload(project) {
      fonts.sync(project);
      await Promise.all([
        ...project.assets.filter(asset => asset.type !== 'audio').map(load),
        ...project.layers.filter(layer => ['text', 'name', 'subtitle'].includes(layer.type) && !layer.assetId).map(layer => fonts.load(project, layer)),
      ]);
    },
    dispose() {
      disposed = true; serial++;
      cancelWarmBounds();
      warmBoundsQueue.length = 0;
      warmBoundsQueued.clear();
      fontSet?.removeEventListener?.('loadingdone', clearTextLayouts);
      textLayouts.clear();
      fonts.dispose();
      for (const { element } of media.values()) {
        if (element.tagName === 'VIDEO') { element.pause(); element.removeAttribute('src'); element.load(); }
      }
      media.clear();
    },
  };
}

export function audioSpans(project, { includeSilent = false } = {}) {
  const audio = project.layers.filter(layer => layer.assetId && ['audio', 'video'].includes(layer.type));
  if (!audio.length) return [];
  const entries = timeline(project);
  const clips = new Map(entries.map(span => [span.clip.id, span]));
  const nights = audio.some(layer => layer.audioEdit?.throughNight) ? new Map(nightIntervals(entries).map(span => [span.clip.id, span])) : null;
  const total = duration(project);
  const spans = audio.flatMap(layer => {
    const throughNight = layer.audioEdit?.throughNight;
    const stopAtDaybreak = layer.audioEdit?.stopAtDaybreak;
    const scope = layer.clipId ? (throughNight ? nights : clips).get(layer.clipId) : { start: 0, end: total };
    if (!scope) return [];
    const sourceIn = layer.audioEdit?.trim?.start ?? 0;
    const length = audioSelectionLength(layer);
    const night = throughNight ? nightAudioRange(layer, scope) : null;
    const start = night?.start ?? scope.start + (layer.start ?? 0);
    const authoredEnd = scope.start + (layer.end ?? Infinity);
    const end = night?.end ?? (stopAtDaybreak ? Math.min(nextDayStart(entries, start)?.start ?? total, authoredEnd)
      : Math.min(scope.end, authoredEnd, start + length));
    const looping = (throughNight || stopAtDaybreak) && length < end - start;
    return end > start ? [{ layer, start, end, sourceIn, ...(looping ? { loopLength: length } : {}) }] : [];
  });
  const nextStart = new Map();
  // At the same start time, the last-added item takes over the track.
  const sequenced = spans.filter(span => span.layer.audioTrack).reverse().sort((a, b) => b.start - a.start);
  for (const span of sequenced) {
    const track = span.layer.audioTrack;
    span.end = Math.min(span.end, nextStart.get(track) ?? Infinity);
    nextStart.set(track, span.start);
  }
  return spans.filter(({ layer, start, end }) => end > start && (includeSilent || !layer.hidden && (layer.volume ?? 1) > 0));
}

export function createAudioPlayer() {
  let context;
  let lastError = null;
  const records = new Map();
  const output = { startRequest: null };
  function trackStart(state, request) {
    state.startRequest = request;
    void request.catch(error => {
      if (state.startRequest === request && error.name !== 'AbortError') lastError = error;
    }).finally(() => {
      if (state.startRequest === request) state.startRequest = null;
    });
  }
  function stop(record) {
    const pending = record.startRequest;
    record.startRequest = null;
    if (pending || !record.element.paused) record.element.pause();
  }
  function release(record) {
    stop(record); record.element.removeAttribute('src'); record.element.load();
    record.source.disconnect(); record.gain.disconnect();
  }
  function initialize() {
    if (!context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('浏览器不支持音频混音。');
      context = new AudioContextClass();
    }
  }
  return {
    async prepare(project) {
      lastError = null;
      initialize();
      await context.resume();
      const spans = audioSpans(project);
      const wanted = new Set(spans.map(({ layer }) => layer.id));
      for (const [id, record] of records) if (!wanted.has(id)) { release(record); records.delete(id); }
      await Promise.all(spans.map(async ({ layer }) => {
        const asset = project.assets.find(item => item.id === layer.assetId);
        if (!asset) throw new Error(`音频图层「${layer.name}」引用的素材不存在。`);
        let record = records.get(layer.id);
        if (record && record.src !== asset.src) { release(record); records.delete(layer.id); record = null; }
        if (record) return record.ready;
        const element = document.createElement(asset.type === 'video' ? 'video' : 'audio');
        element.preload = 'auto'; element.playsInline = true;
        const source = context.createMediaElementSource(element);
        const gain = context.createGain(); source.connect(gain);
        gain.connect(context.destination);
        record = { src: asset.src, element, gain, source, ready: null, startRequest: null };
        const pending = record;
        record.ready = waitEvent(element, 'loadeddata', () => { element.src = assetURL(asset.src); }).catch(error => {
          if (records.get(layer.id) === pending) { release(pending); records.delete(layer.id); }
          throw error;
        });
        records.set(layer.id, record);
        await record.ready;
      }));
    },
    sync(project, time, playing) {
      if (!playing) {
        lastError = null;
        output.startRequest = null;
      } else if (context?.state === 'suspended' && !output.startRequest) trackStart(output, context.resume());
      const active = new Set();
      for (const span of audioSpans(project)) {
        const { layer, start, end, sourceIn, loopLength } = span;
        const asset = project.assets.find(item => item.id === layer.assetId);
        const record = records.get(layer.id);
        const sourceTime = audioSourceTime(span, time);
        if (!record || record.src !== asset?.src || time < start || time >= end || sourceTime >= record.element.duration) continue;
        active.add(layer.id);
        const mediaEnd = loopLength ? end : start + record.element.duration - sourceIn;
        record.gain.gain.value = audioLevel(mediaEnd < end ? { ...span, end: mediaEnd } : span, time);
        const desired = Math.min(sourceTime, Math.max(0, record.element.duration - 0.001));
        if (loopLength && record.element.currentTime >= sourceIn + loopLength ||
            Math.abs(record.element.currentTime - desired) > (!playing || record.element.paused ? 0.001 : 0.15)) record.element.currentTime = desired;
        if (!playing) stop(record);
        else if (record.element.paused && !record.element.ended && !record.startRequest) trackStart(record, record.element.play());
      }
      for (const [id, record] of records) if (!active.has(id)) stop(record);
    },
    get error() { return lastError; },
    async dispose() {
      output.startRequest = null;
      for (const record of records.values()) release(record);
      records.clear();
      if (context && context.state !== 'closed') await context.close();
    },
  };
}
