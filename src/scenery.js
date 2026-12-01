import { rosterDefinition } from './roster.js';

export const CHANNEL_NAMES = { normal: '普通讨论', shared: '共有频道', wolves: '人狼频道' };

export async function availableNightImage() {
  const src = 'assets/higurashi-flow/source/jyt2.png';
  try {
    const response = await fetch('/' + src, { method: 'HEAD' });
    return response.ok ? src : '';
  } catch {
    return '';
  }
}

export function sceneryAt(project, clipId) {
  const end = project.clips.findIndex(clip => clip.id === clipId);
  for (let i = end; i >= 0; i--) if (project.clips[i].scenery) return project.clips[i].scenery;
  return null;
}

export function sceneryChannel(marker) {
  if (marker?.channel) return marker.channel;
  const name = (marker?.name || '').split(/[·・]/u).at(-1).trim();
  if (name === '共有者频道') return 'shared';
  return Object.keys(CHANNEL_NAMES).find(channel => CHANNEL_NAMES[channel] === name) || 'normal';
}

export function sceneryAssetId(project, layer, clipId, marker = sceneryAt(project, clipId)) {
  return (layer.sceneryBase && marker?.assetId) || layer.channelArt?.[sceneryChannel(marker)] || layer.assetId;
}

export function backdropCandidates(project) {
  return project.layers.filter(layer => layer.type === 'image' && !layer.clipId && !layer.hidden && !layer.note &&
    !layer.rosterCount && !layer.channelArt && !rosterDefinition(project, layer) && !layer.start && layer.end === undefined);
}
