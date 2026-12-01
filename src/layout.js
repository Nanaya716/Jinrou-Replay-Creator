import { timeline } from './model.js';
import { layerGeometry } from './rendering/frame-layers.js';
import { noteDefinition } from './notes.js';

export function resizeGeometry(before, dx, dy, axis = 'both', keepAspect = false) {
  const box = { ...before };
  if (axis !== 'bottom') box.w = Math.max(1, Math.min(32768, Math.round(box.w + dx)));
  if (axis !== 'right') box.h = Math.max(1, Math.min(32768, Math.round(keepAspect && axis === 'both' ? box.w * before.h / before.w : box.h + dy)));
  return box;
}

export function setLayerGeometry(layer, geometry, local) {
  if (!layer.keyframes?.length) { Object.assign(layer, geometry); return; }
  const key = layer.keyframes.find(item => Math.abs(item.time - local) < 0.0005);
  if (key) Object.assign(key, geometry);
  else { layer.keyframes.push({ time: local, ...geometry }); layer.keyframes.sort((a, b) => a.time - b.time); }
}

export function geometryEdits(project, id, geometry, time) {
  const layer = project.layers.find(item => item.id === id);
  if (!layer) return [];
  const spans = timeline(project);
  const localTime = item => {
    const scope = spans.find(entry => entry.clip.id === item.clipId);
    return Math.max(0, Math.round((time - (scope?.start || 0) - (item.start || 0)) * 1000) / 1000);
  };
  const local = localTime(layer), before = layerGeometry(layer, local);
  const edits = [{ id, geometry, local }];
  const note = noteDefinition(layer);
  const dw = geometry.w - before.w, dh = geometry.h - before.h;
  if (!layer.slice || note?.part !== 'decoration' || (!dw && !dh)) return edits;
  for (const item of project.layers) {
    const attached = noteDefinition(item);
    if (attached?.groupId !== note.groupId || !['title', 'body'].includes(attached.part)) continue;
    const local = localTime(item), box = layerGeometry(item, local);
    box.w = Math.max(1, Math.min(32768, box.w + dw));
    if (attached.part === 'body') box.h = Math.max(1, Math.min(32768, box.h + dh));
    edits.push({ id: item.id, geometry: box, local });
  }
  return edits;
}
