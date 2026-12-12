import { duration, frameAt, isSceneClip, timeline } from './model.js';
import { createTypefaceLoader } from './fonts.js';
import { rosterAssetId } from './roster.js';
import { sceneryAt, sceneryAssetId } from './scenery.js';
import { fitTextLayer, subtitleWipeRows, textLayout, textLinesForLayer, textVerticalBleed } from './text-layout.js';
import { resolvePortrait } from './portrait-layout.js';
import { revealEntryIndex, revealPortraitId } from './reveal.js';
import { createMediaPainter } from './rendering/draw-media.js';
import { drawTextLayer } from './rendering/draw-text.js';
import { assetURL, waitForMediaEvent } from './media/source.js';
import { resolvedLayers } from './rendering/frame-layers.js';
import { REVEAL_CROP as revealCrop, replyPortraitImageBounds, visibleImageBounds } from './rendering/image-bounds.js';

export { assetURL, fitTextLayer, replyPortraitImageBounds, resolvedLayers, subtitleWipeRows, textLinesForLayer, textVerticalBleed, visibleImageBounds };
export { layerGeometry, layerSignature } from './rendering/frame-layers.js';
export { audioSpans } from './media/audio-spans.js';
export { createAudioPlayer } from './media/audio-player.js';

const workspacePresetImage = /^assets\/(?:village-final\/(?:avatar-cell|background|clean-shell|nameplate|note-panel|reply-panel)\.png|higurashi-flow\/source\/jyt2\.png)$/;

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
  const drawMediaLayer = createMediaPainter(context);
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
      record.promise = waitForMediaEvent(element, asset.type === 'video' ? 'loadeddata' : 'load', () => { element.src = source; })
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
      if (Math.abs(element.currentTime - seek) > 0.0001) {
        await waitForMediaEvent(element, 'seeked', () => { element.currentTime = seek; });
      }
    }
  }

  function drawLayerSync(item) {
    if (item.kind === 'skip') return;
    const { layer } = item;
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
      if (item.kind === 'media') drawMediaLayer(item);
      if (item.kind === 'text') drawTextLayer(context, item, strokePad, subtitleLayout);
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
    const frame = options.frame ?? frameAt(project, time);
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
