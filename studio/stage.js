// The monitor, still capture, framing editor and movie writer share the original PSD renderer.
import { createRenderer, resolvedLayers } from '../src/render.js';
import { isLockedStage } from '../src/project-format.js';
import { resolvePortrait } from '../src/portrait-layout.js';
import { revealPortraitId } from '../src/reveal.js';
import { stageFor, shotAt } from './classic-stage.js';

const sourceLists = new WeakMap();

export function sources(project, entry) {
  if (!entry) return [];
  if (sourceLists.has(entry)) return sourceLists.get(entry);
  const stage = stageFor(project, entry),
    c = stage.clips[0];
  const ids = new Set();
  if (entry.clip.type === 'say') {
    const { frame } = shotAt(project, entry, 0, true);
    for (const layer of resolvedLayers(stage, 0, c.id, frame)) ids.add(layer.assetId);
    const ch = stage.characters.find(ch => ch.id === c.characterId);
    if (ch) for (const cue of c.cues) if (cue.expressionId) ids.add(resolvePortrait(ch, cue.expressionId).assetId);
  } else {
    for (const r of c.results || []) {
      ids.add(r.assetId);
      ids.add(r.rightAssetId);
    }
    for (const r of c.revealEntries || []) ids.add(revealPortraitId(stage, r));
    if (c.opening) ids.add(c.opening.background?.assetId);
    if (!isLockedStage(c)) for (const l of stage.layers) if (!l.hidden && l.clipId === c.id) ids.add(l.assetId);
  }
  const paths = [...new Set(stage.assets.filter(a => ids.has(a.id)).map(a => a.src))];
  sourceLists.set(entry, paths);
  return paths;
}

export function createStagePainter(canvas) {
  let size,
    renderer,
    ticket = 0,
    lastWarm;
  function rendererFor(stage) {
    const scale = Math.min(canvas.width / stage.width, canvas.height / stage.height);
    const current = [canvas.width, canvas.height, scale].join('/');
    if (!renderer || size !== current) {
      renderer?.dispose();
      renderer = createRenderer(canvas, { width: canvas.width, height: canvas.height, scale });
      size = current;
    }
    return renderer;
  }
  return {
    async draw(p, entry, local, full = false, strict = false) {
      const request = ++ticket;
      const { stage, time, frame, fullCaptionId } = shotAt(p, entry, local, full);
      try {
        await rendererFor(stage).draw(stage, time, false, { fullCaptionId, frame });
        return [];
      } catch (error) {
        if (request !== ticket) return [];
        if (strict) throw new Error('第 ' + (entry.index + 1) + ' 段无法渲染。' + error.message, { cause: error });
        throw error;
      }
    },
    preload(p, e) {
      if (!e || lastWarm === e) return;
      lastWarm = e;
      const stage = stageFor(p, e);
      void rendererFor(stage)
        .warmUp(stage, 0, { lookaheadClips: 0 })
        .catch(() => {});
    },
    dispose() {
      ticket++;
      renderer?.dispose();
      renderer = null;
      lastWarm = null;
    },
  };
}
