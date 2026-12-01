export const ROSTER_STATES = [['alive', '生存'], ['executed', '白天退场'], ['killed', '夜晚退场']];
export const VILLAGE_ROSTER_FIELDS = ['village-final-roster-label', 'village-final-alive-label', 'village-final-alive'];
export const PSD_ROSTER_FIELDS = ['village-final-psd-roster-label', 'village-final-psd-alive-label', 'village-final-psd-alive'];
export const PSD_ROSTER_PRESET = 'village-final-psd-roster-preset';
export const PSD_DATE_GROUP = 'village-final-psd-date';

// Old v1 scenes identified avatar pairs by their IDs; keep them editable without rewriting a saved draft.
export function rosterDefinition(project, layer) {
  if (layer.roster === false) return null;
  if (layer.roster) return layer.roster;
  if (layer.rosterCount) return null;
  if (layer.type !== 'image') return null;
  const base = layer.id.startsWith('scene-avatar-') ? layer.id.replace('scene-avatar-', 'avatar-') : layer.assetId?.match(/^(avatar-.+)-(?:alive|dead)$/)?.[1];
  if (!base) return null;
  const alive = project.assets.find(a => a.id === base + '-alive');
  const dead = project.assets.find(a => a.id === base + '-dead');
  if (!alive || !dead) return null;
  const exited = layer.assetId === dead.id;
  return { alive: exited ? alive.id : layer.assetId || '', executed: dead.id, killed: dead.id, initial: exited ? 'executed' : 'alive', changes: [] };
}

export function rosterState(project, layer, clipId = '') {
  const roster = rosterDefinition(project, layer);
  if (!roster) return '';
  let state = roster.initial;
  if (!clipId) return state;
  const changes = new Map(roster.changes.map(change => [change.clipId, change.state]));
  for (const clip of project.clips) {
    if (changes.has(clip.id)) state = changes.get(clip.id);
    if (clip.id === clipId) break;
  }
  return state;
}

export function rosterAssetId(project, layer, clipId = '') {
  if (layer.type === 'image' && layer.rosterCount) return layer.rosterCount.images.find(item => item.count === rosterAliveCount(project, clipId, layer.rosterCount.initial))?.assetId || '';
  const roster = rosterDefinition(project, layer);
  return roster ? (roster[rosterState(project, layer, clipId)] || roster.alive || '') : layer.assetId;
}

export const isRosterCount = layer => layer.type === 'text' && (layer.rosterCount || (layer.rosterCount === undefined && layer.id === 'scene-alive'));

export function rosterAliveCount(project, clipId = '', fallback = 0) {
  const players = project.layers.filter(layer => rosterDefinition(project, layer));
  return players.length ? players.filter(layer => rosterState(project, layer, clipId) === 'alive').length : fallback;
}

export function setRosterCountImage(project, layer, clipId, assetId) {
  const count = rosterAliveCount(project, clipId, layer.rosterCount.initial);
  const image = layer.rosterCount.images.find(item => item.count === count);
  if (image) image.assetId = assetId;
  else layer.rosterCount.images.push({ count, assetId });
}

export function rosterCountText(project, layer, clipId = '') {
  if (layer.rosterCount?.mode === 'manual') return layer.text;
  if (!isRosterCount(layer) || !/^\s*\d+\s*$/u.test(layer.text || '')) return layer.text;
  if (layer.rosterCount?.mode === 'alive') return String(rosterAliveCount(project, clipId, layer.rosterCount.initial));
  const delta = project.layers.reduce((sum, item) => {
    const roster = rosterDefinition(project, item);
    return sum + (roster ? Number(rosterState(project, item, clipId) === 'alive') - Number(roster.initial === 'alive') : 0);
  }, 0);
  return layer.text.replace(/\d+/u, digits => String(Math.max(0, Number(digits) + delta)));
}

export function snapshotRosterCount(project, layer, clipId = '') {
  if (isRosterCount(layer)) {
    layer.text = rosterCountText(project, layer, clipId);
    layer.rosterCount ??= true;
    if (layer.rosterCount?.mode === 'alive') layer.rosterCount.initial = rosterAliveCount(project, clipId, layer.rosterCount.initial);
  } else if (layer.type === 'image' && layer.rosterCount) {
    layer.rosterCount.initial = rosterAliveCount(project, clipId, layer.rosterCount.initial);
    layer.assetId = rosterAssetId(project, layer, clipId);
  }
}

export function setRosterState(project, layer, clipId, state) {
  const roster = layer.roster ||= structuredClone(rosterDefinition(project, layer));
  if (clipId) {
    roster.changes = roster.changes.filter(item => item.clipId !== clipId);
    if (state) roster.changes.push({ clipId, state });
  } else {
    const delta = Number(state === 'alive') - Number(roster.initial === 'alive');
    for (const count of project.layers.filter(isRosterCount)) {
      if (!count.rosterCount?.mode && /^\s*\d+\s*$/u.test(count.text || '')) count.text = count.text.replace(/\d+/u, digits => String(Math.max(0, Number(digits) + delta)));
    }
    roster.initial = state;
    layer.assetId = roster[state] || roster.alive || '';
    for (const count of project.layers.filter(item => item.rosterCount?.mode === 'alive' || (item.type === 'image' && item.rosterCount))) {
      if (count.rosterCount.initial !== undefined) count.rosterCount.initial = rosterAliveCount(project);
    }
  }
}
