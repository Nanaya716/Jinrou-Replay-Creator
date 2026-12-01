import { stageLayers } from './stage-layers.js';

export const NIGHT_PARTS = ['base', 'moon', 'line', 'body', 'victim', 'investigation', 'leftText', 'rightText', 'leftPortrait', 'rightPortrait'];


function currentResults(clip, time) {
  const current = clip.results.findLast(result => result.at <= time + 1e-9);
  return current ? clip.results.filter(result => result.at === current.at) : [];
}

export function nightShotAt(clip, time = Infinity) {
  return currentResults(clip, time).find(result => result.shot)?.shot || 'moon';
}

export function nightTextAt(clip, time = Infinity, side = 'body') {
  const results = currentResults(clip, time), shot = nightShotAt(clip, time);
  if (shot === 'black') return '';
  if (side === 'right') return shot === 'investigation' ? results.map(result => result.rightText).filter(Boolean).join('\n') : '';
  if (side === 'body' && shot === 'investigation') return '';
  return results.length ? results.map(result => result.text).filter(Boolean).join('\n') : side === 'body' ? clip.text : '';
}

export function nightPortraitAt(clip, time = Infinity, side = 'left') {
  if (nightShotAt(clip, time) === 'black' || (side === 'right' && nightShotAt(clip, time) !== 'investigation')) return '';
  return currentResults(clip, time).find(result => result[side === 'right' ? 'rightAssetId' : 'assetId'])?.[side === 'right' ? 'rightAssetId' : 'assetId'] || '';
}

export function resolveReplayNightLayer(layer, clip, time = Infinity) {
  if (clip?.sceneType !== 'night' || clip.sceneStyle !== 'replay' || layer.clipId !== clip.id || layer.type === 'audio') return layer;
  const part = layer.nightPart, shot = nightShotAt(clip, time);
  if (shot === 'black') return part === 'base' ? layer : null;
  if (!part && (layer.sceneText || layer.scenePortrait)) return null;
  const moon = ['moon', 'line', 'body', 'victim'].includes(part) || layer.sceneBackground;
  const investigation = ['investigation', 'leftText', 'rightText', 'leftPortrait', 'rightPortrait'].includes(part);
  if (shot === 'investigation' ? moon : investigation) return null;
  let opacity = layer.opacity ?? 1;
  if (moon) {
    const nextBlack = clip.results.find(result => result.at > time && result.shot === 'black');
    opacity *= Math.min(1, Math.max(0, time), nextBlack ? Math.max(0, (nextBlack.at - time) / 0.5) : 1);
  }
  const result = { ...layer, opacity };
  if (part === 'body') {
    result.text = nightTextAt(clip, time);
    if (!currentResults(clip, time).length) result.opacity *= Math.min(1, Math.max(0, time - 1));
  } else if (part === 'leftText' || part === 'rightText') result.text = nightTextAt(clip, time, part === 'rightText' ? 'right' : 'left');
  else if (part === 'victim' || part === 'leftPortrait' || part === 'rightPortrait') {
    result.assetId = nightPortraitAt(clip, time, part === 'rightPortrait' ? 'right' : 'left');
    if (!result.assetId) return null;
  }
  if (['body', 'leftText', 'rightText'].includes(part) && !result.text && (!result.background || result.background === 'transparent')) return null;
  return result;
}

export function applyReplayNight(project, clip) {
  if (!project.clips.includes(clip) || clip.kind !== 'scene' || clip.sceneType !== 'night') throw new Error('请选择夜晚结算片段');
  Object.assign(clip, { presentation: 'standalone', sceneStyle: 'replay' });
  project.layers.push(...stageLayers(project, clip).filter(layer => !project.layers.some(item => item.id === layer.id)));
  return clip;
}
