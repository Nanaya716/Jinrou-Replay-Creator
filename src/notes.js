export const DEATH_NOTE_LABEL_COLOR = '#c93636';

// Only the old bundled scene needs ID-based compatibility; new notes carry their own grouping.
const legacyNotes = {
  'scene-role-counts': ['gnosia-roles', 'body'],
  'scene-heading-engineer': ['gnosia-engineer', 'decoration'],
  'scene-title-engineer': ['gnosia-engineer', 'title'],
  'scene-co-engineer': ['gnosia-engineer', 'body'],
  'scene-heading-doctor': ['gnosia-doctor', 'decoration'],
  'scene-title-doctor': ['gnosia-doctor', 'title'],
  'scene-co-doctor': ['gnosia-doctor', 'body'],
  'scene-heading-partner': ['gnosia-partner', 'decoration'],
  'scene-title-partner': ['gnosia-partner', 'title'],
  'scene-co-partner': ['gnosia-partner', 'body'],
  'scene-sleep-frame': ['gnosia-day-exit', 'decoration'],
  'scene-sleep-title': ['gnosia-day-exit', 'title'],
  'scene-sleep': ['gnosia-day-exit', 'body'],
  'scene-lost-frame': ['gnosia-night-exit', 'decoration'],
  'scene-lost-title': ['gnosia-night-exit', 'title'],
  'scene-lost': ['gnosia-night-exit', 'body'],
};

export function noteDefinition(layer) {
  const old = Object.hasOwn(legacyNotes, layer.id) ? legacyNotes[layer.id] : null;
  return layer.note || (old ? { groupId: old[0], part: old[1], changes: [] } : null);
}

export function noteState(project, layer, clipId = '') {
  const state = { text: layer.text || '', hidden: !!layer.hidden };
  if (layer.rich) state.rich = layer.rich;
  const note = noteDefinition(layer);
  if (!note || !clipId) return state;
  const changes = new Map(note.changes.map(change => [change.clipId, change]));
  for (const clip of project.clips) {
    const change = changes.get(clip.id);
    if (change) {
      if (change.text !== undefined) {
        state.text = change.text;
        if (change.rich?.length || layer.rich) state.rich = change.rich || [];
        else delete state.rich;
      }
      if (change.hidden !== undefined) state.hidden = change.hidden;
    }
    if (clip.id === clipId) break;
  }
  return state;
}

export function setNoteState(project, layer, clipId, patch) {
  const note = layer.note ||= structuredClone(noteDefinition(layer));
  if (!clipId) {
    if (patch.text !== undefined) delete layer.rich;
    Object.assign(layer, patch);
  }
  else {
    let change = note.changes.find(item => item.clipId === clipId);
    if (!change) note.changes.push(change = { clipId });
    if (patch.text !== undefined) delete change.rich;
    Object.assign(change, patch);
  }
}

export function noteGroups(project, clipId = '') {
  const groups = new Map();
  for (const layer of project.layers) {
    const note = noteDefinition(layer);
    if (!note) continue;
    if (!groups.has(note.groupId)) groups.set(note.groupId, { id: note.groupId, layers: [] });
    const group = groups.get(note.groupId);
    group.layers.push(layer);
    if (note.part !== 'decoration') group[note.part] ||= layer;
  }
  return [...groups.values()].map(group => ({
    ...group, y: Math.min(...group.layers.map(layer => layer.y)),
    bottom: Math.max(...group.layers.map(layer => layer.y + layer.h)),
    hidden: group.layers.every(layer => noteState(project, layer, clipId).hidden),
  })).sort((a, b) => a.y - b.y);
}

export function showNoteGroup(project, groupId, clipId, visible) {
  for (const layer of project.layers) {
    if (noteDefinition(layer)?.groupId === groupId) setNoteState(project, layer, clipId, { hidden: !visible });
  }
}

export function fitNewNoteGroup(project, layers, clipId = '') {
  const gap = 12 * project.height / 1080;
  const left = Math.min(...layers.map(layer => layer.x)), right = Math.max(...layers.map(layer => layer.x + layer.w));
  const top = Math.min(...layers.map(layer => layer.y));
  const height = Math.max(...layers.map(layer => layer.y + layer.h)) - top;
  const minimum = Math.max(...layers.map(layer => layer.y - top + (noteDefinition(layer)?.part === 'body' ? Math.min(layer.h, layer.fontSize ?? 32) : layer.h)));
  const overlaps = layer => layer.x < right && layer.x + layer.w > left;
  const visible = project.layers.filter(layer => overlaps(layer) && !noteState(project, layer, clipId).hidden && (!layer.clipId || layer.clipId === clipId));
  const notes = visible.filter(layer => noteDefinition(layer));
  const first = notes.length ? Math.min(...notes.map(layer => layer.y)) : 80 * project.height / 1080;
  const bottom = notes.length ? Math.max(...notes.map(layer => layer.y + layer.h)) : first;
  const limit = Math.min(project.height - gap, ...visible.filter(layer => ['name', 'subtitle'].includes(layer.type)).map(layer => layer.y));
  const obstacles = visible.filter(layer => {
    if (layer.type === 'audio') return false;
    // Frames enclosing the existing note column are its background, rather than occupied slots.
    if (!noteDefinition(layer) && ['image', 'video'].includes(layer.type) && layer.x <= left && layer.x + layer.w >= right && layer.y <= (notes.length ? first : 0) && layer.y + layer.h >= (notes.length ? bottom : project.height)) return false;
    return true;
  }).map(layer => [layer.y, layer.y + layer.h]);
  obstacles.push([limit, project.height]);
  obstacles.sort((a, b) => a[0] - b[0]);
  let y = Math.max(gap, first);
  for (const [start, end] of obstacles) {
    const available = Math.min(start, limit) - gap - y;
    if (available >= minimum) {
      const fittedHeight = Math.min(height, available);
      for (const layer of layers) {
        if (noteDefinition(layer)?.part === 'body') layer.h = Math.min(layer.h, fittedHeight - (layer.y - top));
        layer.y += y - top;
      }
      return true;
    }
    y = Math.max(y, end + gap);
    if (y >= limit) break;
  }
  return false;
}

export function moveNoteGroup(project, groupId, clipId, offset) {
  const groups = noteGroups(project, clipId).filter(group => !group.hidden);
  const index = groups.findIndex(group => group.id === groupId), other = index + offset;
  if (index < 0 || other < 0 || other >= groups.length) return;
  const first = groups[Math.min(index, other)], second = groups[Math.max(index, other)];
  const gap = Math.max(0, second.y - first.bottom);
  const firstOffset = second.bottom - second.y + gap, secondOffset = first.y - second.y;
  for (const layer of first.layers) {
    layer.y += firstOffset;
    for (const key of layer.keyframes || []) key.y += firstOffset;
  }
  for (const layer of second.layers) {
    layer.y += secondOffset;
    for (const key of layer.keyframes || []) key.y += secondOffset;
  }
}

export function snapshotNote(project, layer, clipId, groupIds) {
  const definition = noteDefinition(layer);
  if (!definition) return;
  Object.assign(layer, noteState(project, layer, clipId));
  layer.note = { ...structuredClone(definition), changes: [] };
  if (groupIds) {
    if (!groupIds.has(definition.groupId)) groupIds.set(definition.groupId, globalThis.crypto.randomUUID());
    layer.note.groupId = groupIds.get(definition.groupId);
  }
}
