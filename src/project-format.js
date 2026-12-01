export const layerTypes = ['image', 'video', 'audio', 'text', 'portrait', 'name', 'subtitle'];
export const mediaTypes = ['image', 'video', 'audio'];

export const MAX_SECONDS = 43_200;
export const SCRIPT_AUDIO_TRACKS = Object.freeze({ bgm: 'BGM', sfx: '音效' });
export const FONT_LIMITS = { count: 100, sourceLength: 50_000_000, totalSourceLength: 200_000_000 };

export const SCENE_TYPES = [['vote', '投票'], ['execution', '处刑'], ['night', '夜晚结算'], ['day', '白天开始'],
  ['opening', '开幕说明'], ['reveal', '身份揭晓'], ['custom', '自定义演出']];
export const FLOW_STAGES = ['vote', 'execution', 'night', 'day'];
export const FLOW_PARTS = ['background', 'frame', 'title', 'body', 'table', 'portrait'];

export function isSceneClip(clip) {
  return clip?.kind === 'scene';
}

export function isLockedStage(clip) {
  return isSceneClip(clip) && (FLOW_STAGES.includes(clip.sceneType) || ['opening', 'reveal'].includes(clip.sceneType));
}

export function supportsVoteLayer(clip, role) {
  if (clip?.sceneStyle === 'replay') return clip.sceneType === 'vote';
  return clip?.sceneStyle === 'preset' && clip.sceneType === (role === 'voteBlackout' ? 'execution' : 'vote');
}
