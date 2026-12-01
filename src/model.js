import { typefaces } from './fonts.js';
import { ROSTER_STATES, rosterDefinition, rosterState, rosterAssetId, snapshotRosterCount } from './roster.js';
import { snapshotNote } from './notes.js';
import { CHANNEL_NAMES, sceneryAssetId } from './scenery.js';
import { supportsSlice } from './nine-slice.js';
import { tallyVotes, voteTableText, votePhase, voteFade } from './vote.js';
import { NIGHT_PARTS, nightTextAt, nightPortraitAt, resolveReplayNightLayer } from './night.js';
import { REVEAL_INTRO_LENGTH, revealDuration, revealLayers, resolvedRevealLayers } from './reveal.js';
import { stageTextBox, stageTextOpacity } from './stage-text.js';
import { makeOpening, openingDuration, openingLayers, openingStillTime, resolvedOpeningLayers, OPENING_LIMITS } from './opening.js';
import { audioCaptionLayer, audioSelectionLength } from './audio.js';
export { tallyVotes } from './vote.js';
export { applyReplayNight } from './night.js';

const layerTypes = ['image', 'video', 'audio', 'text', 'portrait', 'name', 'subtitle'];
const mediaTypes = ['image', 'video', 'audio'];
const reserved = new Set(['__proto__', 'prototype', 'constructor']);
const validatedFontSources = new WeakMap();
const validatedAssetSources = new WeakMap();
const speechLengths = new WeakMap();
export const MAX_SECONDS = 43_200;
export const SCRIPT_AUDIO_TRACKS = Object.freeze({ bgm: 'BGM', sfx: '音效' });
export const FONT_LIMITS = { count: 100, sourceLength: 50_000_000, totalSourceLength: 200_000_000 };

export function uid() {
  return globalThis.crypto.randomUUID();
}

export function blankProject(title = '未命名对局') {
  return { version: 1, title, width: 1920, height: 1080, fps: 30, assets: [], fonts: [], characters: [], layers: [], clips: [], prefabs: [], organization: { layers: [], assets: [] } };
}

// History snapshots own their records but can share validation of identical, immutable source strings.
export function copyProject(project) {
  const copyRecords = (items, validated) => items.map(item => {
    const copy = { ...item };
    if (validated.has(item)) validated.set(copy, validated.get(item));
    return copy;
  });
  return {
    ...structuredClone({ ...project, assets: [], fonts: [] }),
    assets: copyRecords(project.assets, validatedAssetSources),
    fonts: copyRecords(project.fonts || [], validatedFontSources),
  };
}

export function organizationGroups(project, kind) {
  return project.organization?.[kind] || [];
}

export function moveToGroup(project, kind, ids, groupId = '') {
  const groups = organizationGroups(project, kind);
  const target = groups.find(group => group.id === groupId);
  if (groupId && !target) throw new Error('找不到此分组');
  const members = new Set(ids);
  if (ids.some(id => !project[kind].some(item => item.id === id))) throw new Error('分组成员已不存在');
  for (const group of groups) group.members = group.members.filter(id => !members.has(id));
  if (target) target.members.push(...members);
}

export function createOrganizationGroup(project, kind, ids = []) {
  project.organization ||= { layers: [], assets: [] };
  const group = { id: uid(), name: '新分组', collapsed: false, members: [] };
  project.organization[kind].push(group);
  moveToGroup(project, kind, ids, group.id);
  return group;
}

export function pruneOrganization(project) {
  for (const kind of ['layers', 'assets']) {
    const ids = new Set(project[kind].map(item => item.id));
    for (const group of organizationGroups(project, kind)) group.members = group.members.filter(id => ids.has(id));
  }
  return project;
}

export function makeLayer(type, name = '', canvas = { width: 1920, height: 1080 }) {
  if (!layerTypes.includes(type)) throw new Error('不支持的图层类型');
  const labels = { image: '图片', video: '视频', audio: '音频', text: '文字', portrait: '当前角色立绘', name: '当前角色姓名', subtitle: '发言字幕' };
  const layer = { id: uid(), name: name || labels[type], type, x: 120, y: 120, w: 640, h: 360, opacity: 1, hidden: false };
  if (mediaTypes.includes(type)) layer.assetId = '';
  if (type === 'image') layer.roster = false;
  if (['text', 'name', 'subtitle'].includes(type)) Object.assign(layer, { text: '', fontSize: 48, color: '#f6f8fa', background: 'transparent', h: 120 });
  if (type === 'portrait') {
    const h = Math.max(1, Math.round(canvas.height * 950 / 1080));
    Object.assign(layer, { x: Math.round(canvas.width * 920 / 1920), y: canvas.height - h, w: Math.max(1, Math.round(canvas.width * 740 / 1920)), h, imageAlign: 'bottom' });
  }
  if (type === 'name') Object.assign(layer, { x: 160, y: 810, w: 340, h: 64, fontSize: 36, color: '#8edacb' });
  if (type === 'subtitle') Object.assign(layer, { x: 160, y: 890, w: 1560, h: 150, fontSize: 42, subtitleReveal: 'wipe' });
  return layer;
}

export function alignPortraitBottom(project, layer, resolvedLayer) {
  if (!project.layers.includes(layer) || !['portrait', 'image'].includes(layer.type) || resolvedLayer?.id !== layer.id) throw new Error('请先选择画面中可见的立绘');
  const offset = project.height - (resolvedLayer.y + resolvedLayer.h);
  const y = layer.y + offset;
  number(y, 'layer.y', -32_768, 32_768);
  for (const key of layer.keyframes || []) if (key.y !== undefined) number(key.y + offset, 'keyframe.y', -32_768, 32_768);
  layer.imageAlign = 'bottom';
  layer.y = y;
  // Translate the whole motion so its relative path and expression offsets survive the snap.
  for (const key of layer.keyframes || []) if (key.y !== undefined) key.y += offset;
  return layer;
}

export function makeClip(characterId = '', text = '') {
  return { id: uid(), characterId, text, rate: 16, hold: 2, expressionId: '', cues: [] };
}

export function makeReplyLayer(canvas = { width: 1920, height: 1080 }) {
  return Object.assign(makeLayer('text', '回复引用'), { replyText: true, x: Math.round(canvas.width / 12), y: Math.round(canvas.height * 0.62),
    w: Math.round(canvas.width * 0.6), h: Math.round(canvas.height * 0.16), fontSize: Math.max(6, Math.round(canvas.height / 34)), textFit: 'shrink', background: 'rgba(18,24,33,0.9)' });
}

export function replyTextAt(clip) {
  if (!clip?.reply || isSceneClip(clip)) return '';
  const { reference, speaker, text } = clip.reply;
  const ref = (reference || '').trim().replace(/^>>\s*/, ''), person = speaker.trim();
  if (!ref && !person && !text.trim()) return '';
  return ['回复', ref && `>>${ref}`, person && `· ${person}`].filter(Boolean).join(' ') + (text ? `\n${text}` : '');
}

export const SCENE_TYPES = [['vote', '投票'], ['execution', '处刑'], ['night', '夜晚结算'], ['day', '白天开始'],
  ['opening', '开幕说明'], ['reveal', '身份揭晓'], ['custom', '自定义演出']];
export const FLOW_STAGES = ['vote', 'execution', 'night', 'day'];
export const FLOW_PARTS = ['background', 'frame', 'title', 'body', 'table', 'portrait'];

export function isLockedStage(clip) {
  return isSceneClip(clip) && (FLOW_STAGES.includes(clip.sceneType) || ['opening', 'reveal'].includes(clip.sceneType));
}

export function stageLayers(project, clip) {
  if (clip.sceneType === 'reveal') return revealLayers(project, clip);
  if (clip.sceneType === 'opening') return openingLayers(project, clip);
  const common = { type: 'text', clipId: clip.id, text: '', opacity: 1, hidden: false, x: 0, y: 0, w: project.width, h: project.height };
  const text = { ...common, ...stageTextBox(project) };
  const portraitId = clip.sceneType === 'execution' ? (clip.results?.[0]?.assetId || '') : '';
  const portrait = portraitId ? [{
    type: 'image', clipId: clip.id, id: `stage:${clip.id}:portrait`, name: '处刑立绘',
    assetId: portraitId, scenePortrait: true, grayscale: true, imageAlign: 'bottom',
    x: project.width * 0.22, y: project.height * 0.30, w: project.width * 0.56, h: project.height * 0.70,
    opacity: 1, hidden: false,
  }] : [];
  return [
    { ...common, id: `stage:${clip.id}:black`, name: '流程黑底', background: '#000000', sceneBackground: true },
    ...portrait,
    { ...text, id: `stage:${clip.id}:title`, name: '流程标题', sceneText: 'title' },
    { ...text, id: `stage:${clip.id}:body`, name: '流程正文', sceneText: 'body' },
  ];
}

// Preview and layered export replace legacy artwork with the same stable tracks, without rewriting saved work.
export function projectVisualLayers(project) {
  const locked = new Set(project.clips.filter(isLockedStage).map(clip => clip.id));
  return [...project.layers.filter(layer => layer.type !== 'audio' && !locked.has(layer.clipId)),
    ...project.clips.filter(isLockedStage).flatMap(clip => stageLayers(project, clip)),
    ...(project.layers.some(layer => layer.audioEdit?.caption) ? [audioCaptionLayer(project)] : [])];
}

export function resolvedStageLayers(project, clip, time) {
  if (clip.sceneType === 'reveal') return resolvedRevealLayers(project, clip, time);
  if (clip.sceneType === 'opening') return resolvedOpeningLayers(project, clip, time);
  const layers = stageLayers(project, clip);
  const base = layers[0];
  const portrait = layers.find(layer => layer.scenePortrait) || null;
  const heading = layers.find(layer => layer.sceneText === 'title');
  const body = layers.find(layer => layer.sceneText === 'body');
  let title = clip.title, text = sceneTextAt(clip, time), table = false;
  const vote = ['replay', 'preset'].includes(clip.sceneStyle) && clip.sceneType === 'vote';
  const execution = clip.sceneStyle === 'preset' && clip.sceneType === 'execution';
  if (vote) {
    const phase = votePhase(clip, time);
    title = phase === 'tally' ? clip.title : '';
    table = phase === 'tally';
    text = sceneTextAt(clip, time, phase === 'prompt' ? 'votePrompt' : table ? 'voteTable' : 'body');
  } else if (execution) title = '';
  else if (clip.sceneType === 'night' && clip.sceneStyle === 'replay') {
    const results = sceneResultsAt(clip, time);
    if (results.some(result => result.shot === 'black')) return [base];
    text = results.length ? results.flatMap(result => [result.text, result.rightText]).filter(Boolean).join('\n') : clip.text;
    if (title === '夜晚结算') title = '';
  }
  const cuts = [0, ...(vote ? [clip.tallyAt] : []), ...clip.results.map(result => result.at), ...((vote || execution) ? [clip.blackoutAt] : [])]
    .filter(at => Number.isFinite(at) && at >= 0 && at < clip.duration);
  const start = Math.max(...cuts.filter(at => at <= time + 1e-9));
  const end = Math.min(clip.duration, ...cuts.filter(at => at > time + 1e-9));
  const opacity = stageTextOpacity(time, start, end);
  Object.assign(heading, { text: title, opacity, verticalAlign: 'middle' });
  Object.assign(body, { text, opacity, verticalAlign: 'middle' });
  if (table) {
    const rows = text ? text.split('\n').length : 0;
    const hasTie = Boolean((clip.tieText || '').trim());
    const maxTableH = project.height * (hasTie ? 0.56 : 0.64);
    const lineHeight = Math.min(project.height * 0.054, maxTableH / Math.max(1, rows));
    const tieExtra = hasTie ? project.height * 0.11 : 0;
    const height = lineHeight * rows + tieExtra, groupHeight = height + (title ? project.height * 0.12 : 0);
    const tallyStart = clip.tallyAt ?? 0;
    const tallyEnd = Math.min(clip.blackoutAt ?? clip.duration, ...clip.results.filter(r => r.at > tallyStart).map(r => r.at));
    const tallyLen = Math.max(0.1, tallyEnd - tallyStart);
    const revealStart = Math.min(0.9, tallyLen * 0.18);
    const revealSpan = Math.min(0.65, tallyLen * 0.16);
    const elapsed = Math.max(0, time - tallyStart);
    const rawProgress = revealSpan > 0 ? Math.max(0, Math.min(1, (elapsed - revealStart) / revealSpan)) : 1;
    const eased = 1 - Math.pow(1 - rawProgress, 3);
    const voteHighlightProgress = Math.round(eased * 12) / 12;
    Object.assign(heading, { y: (project.height - groupHeight) / 2, h: project.height * 0.095 });
    Object.assign(body, { y: (project.height + groupHeight) / 2 - height, h: Math.max(1, height), lineHeight,
      fontSize: Math.max(6, Math.min(body.fontSize, lineHeight / 1.24)), textAlign: 'left', voteTable: true,
      voteHighlight: clip.executionTarget || '', voteHighlightProgress, ...(hasTie ? { voteTieText: clip.tieText.trim() } : {}) });
    delete body.textFit;
  } else if (execution && portrait && votePhase(clip, time) === 'result') {
    Object.assign(body, { x: project.width * 0.08, y: project.height * 0.06, w: project.width * 0.84, h: project.height * 0.24, verticalAlign: 'middle' });
    Object.assign(portrait, { opacity });
    return [base, portrait, ...(text ? [body] : [])];
  } else if (title && text) {
    Object.assign(heading, { y: project.height * 0.18, h: project.height * 0.15 });
    Object.assign(body, { y: project.height * 0.34, h: project.height * 0.46 });
  }
  return [base, ...(title ? [heading] : []), ...(text ? [body] : [])];
}

export function flowTemplateAssetIds(project) {
  return Object.values(project.flowTemplate || {}).flatMap(stage => ['background', 'frame'].map(part => stage[part]?.assetId).filter(Boolean));
}

const DEFAULT_SCENE_PRESETS = {
  vote: { promptDuration: 4, tallyDuration: 4.5, prompt: '白天的讨论时间到此结束，请投票决定要处死的人。', title: '投票结果', background: '#000000', color: '#ffffff', fontScale: 1 },
  execution: { duration: 4.5, blackoutDuration: 2, wording: '{name} 被处刑了。', background: '#000000', color: '#ffffff', fontScale: 1, portraitScale: 1, portraitX: 0.5, grayscale: true },
};

export function scenePresets(project) {
  const presets = structuredClone(project.scenePresets || DEFAULT_SCENE_PRESETS);
  for (const stage of ['vote', 'execution']) for (const key of ['background', 'color', 'fontScale', 'portraitScale', 'portraitX', 'grayscale']) {
    if (key in DEFAULT_SCENE_PRESETS[stage]) presets[stage][key] = DEFAULT_SCENE_PRESETS[stage][key];
  }
  return presets;
}

export function validateScenePresets(presets) {
  object(presets, 'scenePresets', ['vote', 'execution']);
  for (const [type, defaults] of Object.entries(DEFAULT_SCENE_PRESETS)) {
    const preset = presets[type], path = `scenePresets.${type}`;
    object(preset, path, Object.keys(defaults));
    for (const key of type === 'vote' ? ['promptDuration', 'tallyDuration'] : ['duration', 'blackoutDuration']) number(preset[key], `${path}.${key}`, key === 'blackoutDuration' ? 0 : 0.1, MAX_SECONDS);
    for (const key of ['background', 'color']) color(preset[key], `${path}.${key}`);
    number(preset.fontScale, `${path}.fontScale`, 0.25, 3);
    if (type === 'vote') {
      string(preset.prompt, `${path}.prompt`, 20_000);
      string(preset.title, `${path}.title`, 200);
      if (preset.promptDuration + preset.tallyDuration > MAX_SECONDS) fail(path, '总时长过长');
    } else {
      string(preset.wording, `${path}.wording`, 19_800);
      number(preset.portraitScale, `${path}.portraitScale`, 0.1, 2);
      number(preset.portraitX, `${path}.portraitX`, 0, 1);
      if (typeof preset.grayscale !== 'boolean') fail(`${path}.grayscale`, '应为布尔值');
      if (preset.duration + preset.blackoutDuration > MAX_SECONDS) fail(path, '总时长过长');
    }
  }
  return presets;
}

function applyScenePresets(project, clips = project.clips.filter(clip => clip.sceneStyle === 'preset')) {
  const presets = scenePresets(project);
  for (const clip of clips) {
    const preset = presets[clip.sceneType];
    if (clip.sceneType === 'vote') Object.assign(clip, { duration: preset.promptDuration + preset.tallyDuration, tallyAt: preset.promptDuration, text: preset.prompt, title: preset.title });
    else {
      Object.assign(clip, { duration: preset.duration + preset.blackoutDuration, text: preset.wording });
      if (preset.blackoutDuration) clip.blackoutAt = preset.duration;
      else delete clip.blackoutAt;
    }
  }
}

export function setScenePresets(project, presets) {
  validateScenePresets(presets);
  const candidate = { ...project, scenePresets: scenePresets({ scenePresets: presets }), clips: project.clips.map(clip => ({ ...clip })), layers: project.layers.map(layer => ({ ...layer })) };
  applyScenePresets(candidate);
  validateProject(candidate);
  project.scenePresets = candidate.scenePresets;
  applyScenePresets(project);
  return project.scenePresets;
}

export function isSceneClip(clip) {
  return clip?.kind === 'scene';
}

export function sceneArtField(layer) {
  if (layer.nightPart === 'rightPortrait') return 'rightAssetId';
  if (layer.scenePortrait || ['victim', 'leftPortrait'].includes(layer.nightPart)) return 'assetId';
}

export function sceneCopyField(layer) {
  if (['leftText', 'rightText'].includes(layer.nightPart)) return layer.nightPart;
  return layer.sceneText;
}

export function supportsVoteLayer(clip, role) {
  if (clip?.sceneStyle === 'replay') return clip.sceneType === 'vote';
  return clip?.sceneStyle === 'preset' && clip.sceneType === (role === 'voteBlackout' ? 'execution' : 'vote');
}

export function scenePreviewTime(clip, at = 0) {
  if (clip.sceneType === 'reveal') return REVEAL_INTRO_LENGTH / 2;
  if (clip.sceneType === 'opening') return openingStillTime(clip.opening);
  if (!isLockedStage(clip)) return at;
  const next = Math.min(...[clip.duration, clip.tallyAt, clip.blackoutAt, ...clip.results.map(row => row.at)].filter(t => t > at));
  return at + Math.min(2, (next - at) / 2);
}

export function makeSceneClip(sceneType = 'custom', title = SCENE_TYPES.find(([type]) => type === sceneType)?.[1] || '', project) {
  const clip = { ...makeClip(), kind: 'scene', sceneType, title, duration: 5, results: [] };
  if (sceneType === 'reveal') Object.assign(clip, { presentation: 'standalone', revealEntries: [] });
  if (sceneType === 'opening') {
    clip.presentation = 'standalone';
    clip.opening = makeOpening(project);
    clip.duration = openingDuration(clip.opening);
  }
  return clip;
}

export function insertScene(project, afterId, sceneType) {
  const clip = makeSceneClip(sceneType, sceneType === 'custom' ? '' : undefined, project);
  const index = project.clips.findIndex(item => item.id === afterId);
  project.clips.splice(index < 0 ? project.clips.length : index + 1, 0, clip);
  if (sceneType === 'reveal' || sceneType === 'opening') return clip;
  if (isLockedStage(clip)) {
    clip.presentation = 'standalone';
    if (['vote', 'execution'].includes(sceneType)) {
      Object.assign(clip, { sceneStyle: 'preset', executionTarget: '' });
      if (sceneType === 'vote') clip.ballots = [];
      else clip.results = [{ at: 0, text: '' }];
      applyScenePresets(project, [clip]);
    } else if (sceneType === 'night') {
      Object.assign(clip, { sceneStyle: 'replay', duration: 13.5, text: '>> 第二天的晚上……', results: [
        { at: 7.5, shot: 'victim', text: '>> 夜间的消息传来了……' },
        { at: 11, shot: 'black', text: '' },
      ] });
    }
    project.layers.push(...stageLayers(project, clip));
    return clip;
  }
  for (const [part, top, height, size] of [['title', 0.18, 0.09, 0.052], ['body', 0.27, 0.56, 0.032]]) {
    const layer = makeLayer('text', part === 'title' ? '演出标题' : '演出记录');
    Object.assign(layer, { sceneText: part, clipId: clip.id, x: Math.round(project.width * 0.1), y: Math.round(project.height * top),
      w: Math.round(project.width * 0.8), h: Math.max(1, Math.round(project.height * height)), textAlign: 'center',
      fontSize: Math.max(6, Math.round(project.height * size)), strokeWidth: 2, strokeColor: '#13151b' });
    project.layers.push(layer);
  }
  return clip;
}

export function upgradeVoteReplay(project, clip) {
  if (!project.clips.includes(clip) || !isSceneClip(clip) || clip.sceneType !== 'vote') throw new Error('请选择投票片段');
  if (['replay', 'preset'].includes(clip.sceneStyle)) return clip;
  const backgrounds = sceneBackgroundLayers(project, clip);
  for (const layer of backgrounds) layer.sceneBackground = true;
  for (const layer of project.layers.filter(layer => layer.clipId === clip.id && (layer.sceneText || layer.scenePortrait))) layer.hidden = true;
  Object.assign(clip, { presentation: 'standalone', sceneStyle: 'replay', duration: Math.max(15, clip.duration), tallyAt: 4, blackoutAt: 13, executionTarget: '' });
  clip.title = clip.title === '投票' ? '投票结果' : clip.title;
  clip.text ||= '白天的讨论时间到此结束，请投票决定要处死的人。';
  if (!clip.results.length) clip.results.push({ at: 8.5, text: '投票结束。' });
  const shift = Math.max(0, 8.5 - clip.results[0].at);
  for (const result of clip.results) result.at += shift;
  clip.blackoutAt = Math.max(13, clip.results.at(-1).at + 4.5);
  clip.duration = Math.max(clip.duration, clip.blackoutAt + 2);
  project.layers.push(...stageLayers(project, clip).filter(layer => !project.layers.some(item => item.id === layer.id)));
  return clip;
}

export function upgradeScenePresentation(project, clip) {
  if (!isSceneClip(clip) || !['vote', 'night'].includes(clip.sceneType) || !project.clips.includes(clip)) throw new Error('请选择投票或夜晚结算片段');
  if (clip.presentation === 'standalone') return clip;
  clip.presentation = 'standalone';
  if (clip.sceneType === 'vote') clip.tallyAt ??= 0;
  project.layers.push(...stageLayers(project, clip).filter(layer => !project.layers.some(item => item.id === layer.id)));
  return clip;
}

function sceneBackgroundLayers(project, clip) {
  if (clip?.presentation !== 'standalone') return [];
  const bound = project.layers.filter(layer => layer.clipId === clip.id);
  if (['replay', 'preset'].includes(clip.sceneStyle)) return bound.filter(layer => layer.sceneBackground);
  // Old standalone scenes have ordinary background layers without role metadata.
  return bound.filter(layer => layer.sceneBackground || (['演出黑底', '夜晚舷窗', '夜景暗色遮罩'].includes(layer.name) && ['text', 'image'].includes(layer.type) && !layer.sceneText && !layer.scenePortrait));
}

export function sceneBackground(project, clip) {
  if (clip?.opening) {
    const { assetId, color } = clip.opening.background;
    return assetId ? { type: 'image', assetId } : { type: 'color', color };
  }
  if (isLockedStage(clip)) return { type: 'color', color: '#000000' };
  const layers = sceneBackgroundLayers(project, clip).filter(layer => !layer.hidden);
  const image = layers.findLast(layer => layer.type === 'image' && layer.assetId);
  if (image) return { type: 'image', assetId: image.assetId };
  const base = layers.find(layer => layer.type === 'text' && layer.background && layer.background !== 'transparent');
  return base ? { type: 'color', color: base.background } : null;
}

export function setSceneBackground(project, clip, value) {
  if (isLockedStage(clip)) throw new Error('标准流程固定使用黑底文字，不能更改外观');
  if (!isSceneClip(clip) || clip.presentation !== 'standalone' || !project.clips.includes(clip)) throw new Error('请选择独立演出片段');
  if (value && !['color', 'image'].includes(value.type)) throw new Error('背景应为纯色或图片');
  if (value?.type === 'color') color(value.color, 'scene.background.color');
  if (value?.type === 'image' && !project.assets.some(asset => asset.id === value.assetId && asset.type === 'image')) throw new Error('背景须选择图片素材');
  const backgrounds = sceneBackgroundLayers(project, clip);
  for (const layer of backgrounds) { layer.sceneBackground = true; layer.hidden = true; }
  if (!value) return;
  const type = value.type === 'color' ? 'text' : 'image';
  let layer = backgrounds.find(item => item.type === type);
  if (!layer) {
    layer = Object.assign(makeLayer(type, '本段背景'), { clipId: clip.id, sceneBackground: true, x: 0, y: 0, w: project.width, h: project.height });
    const base = project.layers.findIndex(item => item.clipId === clip.id && item.nightPart === 'base');
    const index = base >= 0 ? base + 1 : project.layers.findIndex(item => item.clipId === clip.id);
    project.layers.splice(index < 0 ? project.layers.length : index, 0, layer);
  }
  Object.assign(layer, { hidden: false, opacity: 1, start: 0 });
  if (clip.sceneType === 'night' && clip.sceneStyle === 'replay') layer.nightPart = 'moon';
  delete layer.end;
  if (type === 'text') layer.background = value.color;
  else layer.assetId = value.assetId;
}

export function sceneResultsAt(clip, localTime = Infinity) {
  if (!isSceneClip(clip)) return [];
  const current = clip.results.findLast(result => result.at <= localTime + 1e-9);
  return current ? clip.results.filter(result => result.at === current.at) : [];
}

export function scenePortraitAt(clip, localTime = Infinity) {
  if ((clip?.sceneStyle === 'replay' && clip.sceneType === 'vote' || clip?.sceneStyle === 'preset') && votePhase(clip, localTime) !== 'result') return '';
  if (clip?.sceneStyle === 'replay' && clip.sceneType === 'night') return nightPortraitAt(clip, localTime);
  return sceneResultsAt(clip, localTime).find(result => result.assetId)?.assetId || '';
}

export function sceneTextAt(clip, localTime = Infinity, part = 'body') {
  if (!isSceneClip(clip)) return '';
  if (clip.sceneStyle === 'preset' && clip.sceneType === 'execution') {
    if (part !== 'body' || votePhase(clip, localTime) !== 'result') return '';
    const raw = clip.wordingOverride || clip.results?.[0]?.text || clip.text || '';
    return raw.includes('{name}') ? raw.replaceAll('{name}', () => clip.executionTarget || '未指定人物') : raw;
  }
  if (['replay', 'preset'].includes(clip.sceneStyle) && clip.sceneType === 'vote') {
    const phase = votePhase(clip, localTime);
    if (part === 'voteBlackout') return '';
    if (part === 'votePrompt') return phase === 'prompt' ? clip.text : '';
    if (part === 'title') return phase === 'tally' ? clip.title : '';
    if (part === 'voteTable') return phase === 'tally' ? voteTableText(clip) : '';
    return phase === 'result' ? sceneResultsAt(clip, localTime).map(result => result.text).filter(Boolean).join('\n') : '';
  }
  if (clip.sceneStyle === 'replay' && clip.sceneType === 'night') return part === 'title' ? '' : nightTextAt(clip, localTime);
  if (part === 'title') return clip.title;
  if (clip.presentation === 'standalone') {
    const results = sceneResultsAt(clip, localTime);
    if (results.length) return results.map(result => result.text).filter(Boolean).join('\n');
    if (clip.sceneType === 'night') return clip.text;
    if (localTime + 1e-9 < (clip.tallyAt ?? 0)) return clip.text;
  }
  const vote = clip.sceneType === 'vote' ? tallyVotes(clip.ballots) : { ballots: [], counts: [] };
  const votersByTarget = new Map();
  for (const { voter, target } of vote.ballots) {
    if (!votersByTarget.has(target)) votersByTarget.set(target, []);
    votersByTarget.get(target).push(voter);
  }
  const tally = vote.counts.map(({ target, votes }) => `${target}　${votes} 票（${votersByTarget.get(target).join('、')}）`);
  if (clip.presentation === 'standalone') return tally.length ? tally.join('\n') : clip.text;
  return [clip.text, ...tally, ...clip.results.filter(result => result.at <= localTime + 1e-9).map(result => result.text)].filter(Boolean).join('\n');
}

function speechLength(clip) {
  const cached = speechLengths.get(clip);
  if (cached?.text === clip.text) return cached.length;
  let length = 0;
  for (const character of clip.text) length++;
  speechLengths.set(clip, { text: clip.text, length });
  return length;
}

export function speechLeadIn(clip) {
  if (isSceneClip(clip) || !clip.text) return 0;
  const hasOpeningPause = clip.cues[0]?.at === 0 && clip.cues.some(cue => cue.at === 0 && cue.pause > 0);
  return hasOpeningPause ? 0 : 0.2;
}

function authoredClipDuration(clip) {
  if (isSceneClip(clip)) return clip.sceneType === 'reveal' ? revealDuration(clip.revealEntries) : clip.duration;
  return speechLength(clip) / clip.rate + clip.hold + clip.cues.reduce((sum, cue) => sum + cue.pause, 0);
}

export function clipDuration(clip) {
  return authoredClipDuration(clip) + speechLeadIn(clip);
}

export function cueOffset(clip, index) {
  const { at } = clip.cues[index];
  return (at === 0 ? 0 : speechLeadIn(clip)) + at / clip.rate + clip.cues.slice(0, index).reduce((sum, cue) => sum + cue.pause, 0);
}

export function timeline(project) {
  let end = 0;
  return project.clips.map(clip => {
    const start = end;
    end += clipDuration(clip);
    return { clip, start, end };
  });
}

export function nightIntervals(entries) {
  const nights = [];
  let current;
  for (const { clip, start } of entries) {
    if (!isSceneClip(clip) || !['night', 'day'].includes(clip.sceneType)) continue;
    if (current) current.end = start;
    current = clip.sceneType === 'night' ? { clip, start, end: entries.at(-1).end } : null;
    if (current) nights.push(current);
  }
  return nights;
}

export function nextDayStart(entries, after) {
  // Starts chosen in the audio editor may be rounded to the nearest millisecond.
  return entries.find(({ clip, start }) => start > after + 0.0005 && isSceneClip(clip) && clip.sceneType === 'day');
}

function durationFromSpeech(project, speech) {
  return project.layers.reduce((end, layer) => {
    if (layer.clipId || layer.audioTrack) return end;
    if (layer.audioEdit?.trim && layer.assetId) {
      const sourceEnd = (layer.start ?? 0) + audioSelectionLength(layer);
      return Math.max(end, Math.min(layer.end ?? sourceEnd, sourceEnd));
    }
    return Math.max(end, layer.end ?? 0);
  }, project.clips.length ? speech : 5);
}

export function duration(project) {
  return durationFromSpeech(project, project.clips.reduce((sum, clip) => sum + clipDuration(clip), 0));
}

export function frameAt(project, time) {
  const entries = timeline(project);
  const t = Math.max(0, Math.min(Number.isFinite(time) ? time : 0, durationFromSpeech(project, entries.at(-1)?.end ?? 0)));
  // Decimal clip lengths can put a frame-aligned cut a few ulps beyond its exact frame time.
  const entry = entries.find(({ end }) => t + 1e-9 < end) || (entries.length && Math.abs(entries.at(-1).end - t) <= 1e-9 ? entries.at(-1) : null);
  if (!entry) return { clip: null, localTime: t, text: '', revealPosition: 0, expressionId: '', character: null };
  const { clip, start } = entry;
  const localTime = Math.max(0, t - start);
  if (isSceneClip(clip)) return { clip, localTime, text: '', revealPosition: 0, pausing: false, expressionId: '', character: null };
  const chars = [...clip.text];
  let remaining = Math.max(0, localTime - speechLeadIn(clip));
  let position = 0;
  let expressionId = clip.expressionId || '';
  for (const cue of clip.cues) {
    const travel = (cue.at - position) / clip.rate;
    if (remaining + 1e-9 < travel) break;
    remaining = Math.max(0, remaining - travel);
    position = cue.at;
    if (remaining + 1e-9 < cue.pause) {
      return { clip, localTime, text: chars.slice(0, position).join(''), revealPosition: position, pausing: true, expressionId, character: project.characters.find(c => c.id === clip.characterId) || null };
    }
    remaining = Math.max(0, remaining - cue.pause);
    if (cue.expressionId) expressionId = cue.expressionId;
  }
  let revealPosition = Math.min(chars.length, position + remaining * clip.rate);
  if (Math.abs(revealPosition - Math.round(revealPosition)) < 1e-9) revealPosition = Math.round(revealPosition);
  const count = Math.floor(revealPosition);
  return { clip, localTime, text: chars.slice(0, count).join(''), revealPosition, pausing: false, expressionId, character: project.characters.find(c => c.id === clip.characterId) || null };
}

function fail(path, message) {
  throw new Error(`工程格式无效：${path} ${message}`);
}

function object(value, path, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(path, '应为对象');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${path}.${key}`, '是不支持的字段');
}

function string(value, path, max = 200, empty = true) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) fail(path, `应为${empty ? '' : '非空'}文字（最多 ${max} 字符）`);
}

function identifier(value, path, empty = false) {
  string(value, path, 120, empty);
  if ((value && reserved.has(value)) || /[\u0000-\u001f\u007f]/u.test(value)) fail(path, '含有无效标识');
}

function name(value, path) {
  string(value, path, 200, false);
  if (reserved.has(value)) fail(path, '不可使用此名称');
}

function number(value, path, min, max, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) fail(path, `应为 ${min} 至 ${max} 的${integer ? '整数' : '数值'}`);
}

function list(value, path, max) {
  if (!Array.isArray(value) || value.length > max) fail(path, `应为数组（最多 ${max} 项）`);
}

function uniqueIds(items, path) {
  const ids = new Set();
  for (const item of items) {
    if (!item || typeof item !== 'object') fail(path, '数组元素应为对象');
    identifier(item.id, `${path}.id`);
    if (ids.has(item.id)) fail(`${path}.id`, '不可重复');
    ids.add(item.id);
  }
  return ids;
}

function reference(value, path, ids, empty = true) {
  identifier(value, path, empty);
  if (value && !ids.has(value)) fail(path, '引用的项目不存在');
}

function color(value, path) {
  string(value, path, 100, false);
  if (!/^(?:#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%+\-/]+\))$/i.test(value)) fail(path, '应为有效颜色');
}

function validateOpening(clip, assetIds, assetById, fontIds) {
  const opening = clip.opening, path = 'clip.opening';
  const bounds = ['x', 'y', 'w', 'h'];
  function box(value, key, extra) {
    object(value, key, [...bounds, ...extra]);
    for (const pos of ['x', 'y']) number(value[pos], key + '.' + pos, -32_768, 32_768);
    for (const size of ['w', 'h']) number(value[size], key + '.' + size, 1, 32_768);
  }
  object(opening, path, ['background', 'panel', 'pages']);
  const { background, panel, pages } = opening;
  box(background, path + '.background', ['assetId', 'color', 'opacity']);
  reference(background.assetId, path + '.background.assetId', assetIds);
  if (background.assetId && assetById.get(background.assetId).type !== 'image') fail(path + '.background.assetId', '开幕背景须为图片');
  color(background.color, path + '.background.color');
  number(background.opacity, path + '.background.opacity', 0, 1);
  box(panel, path + '.panel', ['color', 'opacity', 'radius', 'borderColor', 'borderWidth', 'dimColor', 'dimOpacity']);
  for (const key of ['color', 'borderColor', 'dimColor']) color(panel[key], path + '.panel.' + key);
  for (const key of ['opacity', 'dimOpacity']) number(panel[key], path + '.panel.' + key, 0, 1);
  number(panel.radius, path + '.panel.radius', 0, 8_192);
  number(panel.borderWidth, path + '.panel.borderWidth', 0, 100);
  list(pages, path + '.pages', OPENING_LIMITS.pages);
  if (!pages.length) fail(path + '.pages', '至少需要一页');
  uniqueIds(pages, path + '.pages');
  for (const page of pages) {
    const key = path + '.page';
    object(page, key, ['id', 'duration', 'boxes']);
    number(page.duration, key + '.duration', OPENING_LIMITS.minSeconds, OPENING_LIMITS.maxSeconds);
    list(page.boxes, key + '.boxes', OPENING_LIMITS.boxes);
    if (!page.boxes.length) fail(key + '.boxes', '至少需要一个文字框');
    uniqueIds(page.boxes, key + '.boxes');
    for (const text of page.boxes) {
      const at = key + '.box';
      box(text, at, ['id', 'name', 'text', 'rich', 'heading', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'textAlign', 'verticalAlign', 'color']);
      name(text.name, at + '.name');
      string(text.text, at + '.text', 20_000);
      validateRich(text.rich, at + '.rich', text.text, fontIds);
      identifier(text.fontFamily, at + '.fontFamily');
      if (!Object.hasOwn(typefaces, text.fontFamily) && !fontIds.has(text.fontFamily)) fail(at + '.fontFamily', '字体不存在');
      number(text.fontSize, at + '.fontSize', 6, 600);
      number(text.lineHeight, at + '.lineHeight', 1, 1_200);
      color(text.color, at + '.color');
      if (!['left', 'center', 'right'].includes(text.textAlign)) fail(at + '.textAlign', '请选择对齐方式');
      if (!['top', 'middle'].includes(text.verticalAlign)) fail(at + '.verticalAlign', '请选择垂直对齐方式');
      if (!['400', '600', '700'].includes(text.fontWeight)) fail(at + '.fontWeight', '请选择字重');
      if (text.heading !== undefined) {
        const heading = at + '.heading';
        object(text.heading, heading, ['height', 'bodyOffset', 'fontSize']);
        number(text.heading.height, heading + '.height', 1, 32_768);
        number(text.heading.bodyOffset, heading + '.bodyOffset', text.heading.height, 32_768);
        number(text.heading.fontSize, heading + '.fontSize', 6, 600);
        if (page.boxes.length !== 1) fail(heading, '首行标题须与正文使用同一文字框');
      }
    }
  }
  if (clip.presentation !== 'standalone') fail('clip.presentation', '开幕须为独立画面');
  if (clip.duration !== openingDuration(opening)) fail('clip.duration', '须与开幕页总时长一致');
}

function safeSource(src, type, path) {
  string(src, path, 50_000_000, false);
  const mime = { image: '(?:png|jpeg|webp|gif|avif|bmp|x-icon)', video: '(?:mp4|webm|ogg|quicktime)', audio: '(?:mpeg|mp3|wav|x-wav|ogg|mp4|aac|flac|webm)' };
  if (src.startsWith('data:')) {
    const pattern = new RegExp(`^data:${type}/${mime[type]};base64,[A-Za-z0-9+/]+={0,2}$`);
    if (!pattern.test(src) || src.slice(src.indexOf(',') + 1).length % 4 !== 0) fail(path, '仅支持 base64 图片、视频或音频');
    return;
  }
  let decoded;
  try { decoded = decodeURIComponent(src); } catch { fail(path, '含有无效 URL 编码'); }
  const extension = { image: /\.(?:png|jpe?g|webp|gif|avif|bmp|ico)$/i, video: /\.(?:mp4|webm|mov|m4v|ogv)$/i, audio: /\.(?:mp3|wav|ogg|m4a|aac|flac|opus|webm)$/i };
  const builtInImage = type === 'image' && decoded.startsWith('assets/') && /\.(?:png|jpe?g|webp)$/i.test(decoded);
  const localVault = /^assets\/imported\/[a-f0-9]{64}\.[a-z0-9]+$/i.test(decoded) && extension[type].test(decoded);
  if ((!builtInImage && !localVault && !decoded.startsWith('gnosia村素材/')) || /[?#]/u.test(src) || /[\\\u0000-\u001f\u007f:%]/u.test(decoded) || decoded.split('/').some(part => !part || part === '.' || part === '..') || !extension[type].test(decoded)) fail(path, '素材须为工程内的媒体、内置图片或导入的媒体数据');
}

export function validFontHeader(format, bytes, signature) {
  const signatures = { ttf: ['\0\x01\0\0', 'true'], otf: ['OTTO'], woff: ['wOFF'], woff2: ['wOF2'] };
  const minimum = { ttf: 12, otf: 12, woff: 44, woff2: 48 };
  return bytes >= minimum[format] && signatures[format].includes(signature);
}

export function validateFont(font, path = 'font') {
  object(font, path, ['id', 'name', 'src']);
  identifier(font.id, `${path}.id`);
  if (Object.hasOwn(typefaces, font.id)) fail(`${path}.id`, '不能与内置字体重复');
  name(font.name, `${path}.name`);
  string(font.src, `${path}.src`, FONT_LIMITS.sourceLength, false);
  if (validatedFontSources.get(font) === font.src) return font;
  if (/^assets\/imported\/[a-f0-9]{64}\.(ttf|otf|woff2?)$/.test(font.src)) {
    validatedFontSources.set(font, font.src);
    return font;
  }
  const match = /^data:font\/(ttf|otf|woff|woff2);base64,/.exec(font.src);
  if (!match) fail(`${path}.src`, '请选择素材库或工程内嵌的 TTF、OTF、WOFF 或 WOFF2 字体');
  const encoded = font.src.slice(match[0].length);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ||
      (encoded.endsWith('==') && (alphabet.indexOf(encoded.at(-3)) & 15)) ||
      (!encoded.endsWith('==') && encoded.endsWith('=') && (alphabet.indexOf(encoded.at(-2)) & 3))) fail(`${path}.src`, '字体 Base64 数据无效');
  const length = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
  if (!validFontHeader(match[1], length, atob(encoded.slice(0, 8)).slice(0, 4))) fail(`${path}.src`, '数据不是对应格式的字体');
  validatedFontSources.set(font, font.src);
  return font;
}

function validateRich(value, path, text, fontIds) {
  if (value === undefined) return;
  list(value, path, 20000);
  if (typeof text !== 'string') fail(path, '需要对应的正文');
  let end = 0;
  for (const span of value) {
    object(span, path, ['start', 'end', 'bold', 'italic', 'underline', 'color', 'fontFamily', 'fontSize']);
    number(span.start, path, end, text.length, true);
    number(span.end, path, span.start + 1, text.length, true);
    for (const key of ['bold', 'italic', 'underline']) if (span[key] !== undefined && typeof span[key] !== 'boolean') fail(path, '文字样式无效');
    if (span.fontSize !== undefined) number(span.fontSize, path, 6, 600);
    if (span.fontFamily !== undefined && (typeof span.fontFamily !== 'string' || (!Object.hasOwn(typefaces, span.fontFamily) && !fontIds.has(span.fontFamily)))) fail(path, '字体无效');
    if (span.color !== undefined) color(span.color, path);
    end = span.end;
  }
}

function validateAudioEdit(layer, path, clipIds, project) {
  if (layer.type !== 'audio') fail(path, '剪辑、声音渐变与曲名仅适用于音频');
  const edit = layer.audioEdit;
  object(edit, path, ['trim', 'fadeIn', 'fadeOut', 'caption', 'throughNight', 'endBeforeDay', 'stopAtDaybreak']);
  if (edit.stopAtDaybreak !== undefined && (edit.stopAtDaybreak !== true || layer.audioTrack !== 'bgm' || !edit.trim || edit.throughNight)) {
    fail(`${path}.stopAtDaybreak`, '到白天时结束适用于有音频选区的 BGM');
  }
  if (edit.throughNight !== undefined && (edit.throughNight !== true || layer.audioTrack !== 'bgm' || !edit.trim ||
      !project.clips.some(clip => clip.id === layer.clipId && isSceneClip(clip) && clip.sceneType === 'night'))) {
    fail(`${path}.throughNight`, '播到天亮的 BGM 须绑定夜晚片段和音频选区');
  }
  if (edit.endBeforeDay !== undefined) {
    if (!edit.throughNight) fail(`${path}.endBeforeDay`, '仅播到天亮的 BGM 可提前结束');
    number(edit.endBeforeDay, `${path}.endBeforeDay`, 0, MAX_SECONDS);
  }
  if (edit.trim !== undefined) {
    const trim = edit.trim;
    object(trim, `${path}.trim`, ['start', 'end', 'duration']);
    number(trim.duration, `${path}.trim.duration`, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER);
    number(trim.start, `${path}.trim.start`, 0, trim.duration);
    number(trim.end, `${path}.trim.end`, trim.start, trim.duration);
    if (trim.end <= trim.start) fail(`${path}.trim.end`, '出点须晚于入点');
  }
  for (const key of ['fadeIn', 'fadeOut']) if (edit[key] !== undefined) number(edit[key], `${path}.${key}`, 0, MAX_SECONDS);
  if (edit.caption !== undefined) {
    const caption = edit.caption, key = `${path}.caption`;
    object(caption, key, ['clipId', 'text', 'at', 'duration', 'x', 'y']);
    reference(caption.clipId, `${key}.clipId`, clipIds, false);
    string(caption.text, `${key}.text`, 200, false);
    if (/[\r\n\u2028\u2029]/u.test(caption.text)) fail(`${key}.text`, '曲名须为一行文字');
    number(caption.at, `${key}.at`, 0, MAX_SECONDS);
    number(caption.duration, `${key}.duration`, 0.01, MAX_SECONDS);
    if (caption.x !== undefined || caption.y !== undefined) {
      number(caption.x, `${key}.x`, 0, 1);
      number(caption.y, `${key}.y`, 0, 1);
    }
  }
}

function validateLayer(layer, path, assetIds, clipIds, assetById, fontIds, project) {
  object(layer, path, ['id', 'name', 'type', 'assetId', 'text', 'psdTextFrames', 'psdFontName', 'replyText', 'replyPart', 'sceneText', 'scenePortrait', 'sceneBackground', 'sceneryBase', 'channelArt', 'psdStagePart', 'voteTable', 'voteHighlight', 'grayscale', 'imageAlign', 'nightPart', 'x', 'y', 'w', 'h', 'fontSize', 'fontFamily', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'paragraphSpacing', 'textScaleX', 'textFit', 'strokeWidth', 'strokeColor', 'textAlign', 'subtitleReveal', 'color', 'background', 'opacity', 'hidden', 'clipId', 'start', 'end', 'crop', 'slice', 'keyframes', 'chromaKey', 'volume', 'audioTrack', 'audioEdit', 'roster', 'rosterCount', 'note', 'rich']);
  validateRich(layer.rich, path, layer.text, fontIds);
  identifier(layer.id, `${path}.id`);
  name(layer.name, `${path}.name`);
  if (!layerTypes.includes(layer.type)) fail(`${path}.type`, '是不支持的图层类型');
  if (layer.audioTrack !== undefined && (layer.type !== 'audio' || typeof layer.audioTrack !== 'string' || !Object.hasOwn(SCRIPT_AUDIO_TRACKS, layer.audioTrack))) fail(`${path}.audioTrack`, '仅音频图层可加入 BGM 或音效轨道');
  if (layer.audioEdit !== undefined) validateAudioEdit(layer, `${path}.audioEdit`, clipIds, project);
  if (layer.psdStagePart !== undefined) {
    const clip = project.clips.find(clip => clip.id === layer.clipId);
    if (!FLOW_PARTS.includes(layer.psdStagePart) || !FLOW_STAGES.includes(clip?.sceneType) || layer.type !== (['title', 'body', 'table'].includes(layer.psdStagePart) ? 'text' : 'image') || layer.roster || layer.note || layer.replyPart) fail(`${path}.psdStagePart`, 'PSD流程组件须绑定对应演出片段');
  }
  for (const key of ['x', 'y']) number(layer[key], `${path}.${key}`, -32_768, 32_768);
  for (const key of ['w', 'h']) number(layer[key], `${path}.${key}`, 1, 32_768);
  if (layer.assetId !== undefined) {
    reference(layer.assetId, `${path}.assetId`, assetIds);
    if (layer.assetId && mediaTypes.includes(layer.type) && assetById.get(layer.assetId).type !== layer.type) fail(`${path}.assetId`, '素材类型与图层不匹配');
  }
  if (layer.text !== undefined) string(layer.text, `${path}.text`, 20_000);
  if (layer.psdFontName !== undefined) {
    if (layer.type !== 'text') fail(path, 'PSD 字体仅适用于文字图层');
    string(layer.psdFontName, `${path}.psdFontName`, 200, false);
  }
  if (layer.psdTextFrames !== undefined) {
    const key = `${path}.psdTextFrames`;
    if (layer.type !== 'text') fail(key, 'PSD 字形仅适用于文字图层');
    list(layer.psdTextFrames, key, 501);
    const values = new Set();
    for (const frame of layer.psdTextFrames) {
      object(frame, key, ['text', 'assetId', 'x', 'y', 'w', 'h']);
      string(frame.text, key, 20_000, false);
      if (values.has(frame.text)) fail(key, '同一段文字只可配置一张字形图');
      values.add(frame.text);
      reference(frame.assetId, key, assetIds, false);
      if (assetById.get(frame.assetId).type !== 'image') fail(key, '字形必须引用图片');
      for (const field of ['x', 'y']) number(frame[field], key, -65_536, 65_536);
      for (const field of ['w', 'h']) number(frame[field], key, Number.EPSILON, 65_536);
    }
  }
  if (layer.replyText !== undefined && (layer.replyText !== true || layer.type !== 'text' || layer.sceneText || layer.scenePortrait || layer.sceneBackground || layer.nightPart || layer.voteTable || layer.rosterCount || layer.note)) fail(`${path}.replyText`, '仅普通文字可绑定发言回复');
  if (layer.replyPart !== undefined) {
    const type = { panel: 'image', name: 'text', body: 'text', portrait: 'image' }[layer.replyPart];
    if (!type || layer.type !== type || layer.replyText || layer.sceneText || layer.scenePortrait || layer.sceneBackground || layer.sceneryBase || layer.nightPart || layer.voteTable || layer.roster || layer.rosterCount || layer.note) fail(`${path}.replyPart`, '引用组件须为对应的普通文字或图片');
  }
  if (layer.sceneText !== undefined && (layer.type !== 'text' || !['title', 'body', 'votePrompt', 'voteTable', 'voteBlackout'].includes(layer.sceneText))) fail(`${path}.sceneText`, '仅文字可绑定演出标题或记录');
  if (layer.voteTable !== undefined && (layer.voteTable !== true || layer.type !== 'text')) fail(`${path}.voteTable`, '仅文字可绘制逐人投票表');
  if (layer.voteHighlight !== undefined) {
    if (!layer.voteTable) fail(`${path}.voteHighlight`, '须为逐人投票表');
    string(layer.voteHighlight, `${path}.voteHighlight`, 200);
  }
  if (layer.grayscale !== undefined && (layer.grayscale !== true || !['image', 'video', 'portrait'].includes(layer.type))) fail(`${path}.grayscale`, '仅图片、视频或立绘可显示灰阶');
  if (layer.imageAlign !== undefined && (layer.imageAlign !== 'bottom' || !['image', 'portrait'].includes(layer.type))) fail(`${path}.imageAlign`, '仅图片或立绘可底部对齐');
  if (layer.scenePortrait !== undefined && (layer.scenePortrait !== true || layer.type !== 'image' || layer.roster || layer.rosterCount)) fail(`${path}.scenePortrait`, '仅普通图片可绑定公布图片');
  if (layer.sceneBackground !== undefined && (layer.sceneBackground !== true || !['text', 'image'].includes(layer.type) || layer.sceneText || layer.scenePortrait || layer.roster || layer.rosterCount || layer.note)) fail(`${path}.sceneBackground`, '仅普通图片或文字底板可作为本段背景');
  if (layer.sceneryBase !== undefined && (layer.sceneryBase !== true || layer.type !== 'image' || layer.clipId || layer.sceneText || layer.scenePortrait || layer.sceneBackground || layer.nightPart || layer.roster || layer.rosterCount || layer.note)) fail(`${path}.sceneryBase`, '仅全局普通图片可承接布景切换');
  if (layer.channelArt !== undefined) {
    const key = `${path}.channelArt`;
    if (layer.type !== 'image' || !layer.assetId || layer.clipId || layer.sceneryBase || layer.roster || layer.rosterCount || layer.note || layer.replyPart) fail(key, '频道外观须为全局讨论装饰图片');
    object(layer.channelArt, key, ['shared', 'wolves']);
    for (const [channel, id] of Object.entries(layer.channelArt)) {
      reference(id, `${key}.${channel}`, assetIds, false);
      if (assetById.get(id).type !== 'image') fail(key, '频道外观须引用图片');
    }
  }
  if (layer.nightPart !== undefined) {
    const type = ['base', 'moon', 'line'].includes(layer.nightPart) ? ['text', 'image'] : ['body', 'leftText', 'rightText'].includes(layer.nightPart) ? ['text'] : ['image'];
    if (!NIGHT_PARTS.includes(layer.nightPart) || !type.includes(layer.type) || layer.roster || layer.rosterCount || layer.note || layer.scenePortrait || (layer.sceneText && !(layer.nightPart === 'body' && layer.sceneText === 'body'))) fail(`${path}.nightPart`, '须为夜晚镜头中的普通文字或图片');
  }
  if (layer.fontSize !== undefined) number(layer.fontSize, `${path}.fontSize`, 6, 600);
  if (layer.textFit !== undefined && (layer.textFit !== 'shrink' || !['text', 'name'].includes(layer.type))) fail(`${path}.textFit`, '仅文字或姓名可在框内自动缩小');
  if (layer.fontFamily !== undefined && (typeof layer.fontFamily !== 'string' || (!Object.hasOwn(typefaces, layer.fontFamily) && !fontIds.has(layer.fontFamily)))) fail(`${path}.fontFamily`, '字体无效');
  if (layer.paragraphSpacing !== undefined) {
    if (layer.type !== 'text') fail(path, '段后距适用于文字框');
    number(layer.paragraphSpacing, path, 0, 1200);
  }
  if (layer.letterSpacing !== undefined) number(layer.letterSpacing, `${path}.letterSpacing`, -30, 100);
  if (layer.lineHeight !== undefined) number(layer.lineHeight, `${path}.lineHeight`, 1, 1200);
  if (layer.textScaleX !== undefined) number(layer.textScaleX, `${path}.textScaleX`, 0.1, 10);
  if (layer.strokeWidth !== undefined) number(layer.strokeWidth, `${path}.strokeWidth`, 0, 30);
  if (layer.strokeColor !== undefined) color(layer.strokeColor, `${path}.strokeColor`);
  if (layer.fontWeight !== undefined && !['400', '600', '700'].includes(layer.fontWeight)) fail(`${path}.fontWeight`, '应为 400、600 或 700');
  if (layer.fontStyle !== undefined && !['normal', 'italic'].includes(layer.fontStyle)) fail(`${path}.fontStyle`, '应为 normal 或 italic');
  if (layer.textAlign !== undefined && !['left', 'center', 'right'].includes(layer.textAlign)) fail(`${path}.textAlign`, '应为 left、center 或 right');
  if (layer.subtitleReveal !== undefined && (layer.type !== 'subtitle' || !['wipe', 'typewriter'].includes(layer.subtitleReveal))) fail(`${path}.subtitleReveal`, '字幕出现方式应为 wipe 或 typewriter');
  for (const key of ['color', 'background']) if (layer[key] !== undefined) color(layer[key], `${path}.${key}`);
  for (const key of ['opacity', 'chromaKey', 'volume']) if (layer[key] !== undefined) number(layer[key], `${path}.${key}`, 0, 1);
  if (layer.hidden !== undefined && typeof layer.hidden !== 'boolean') fail(`${path}.hidden`, '应为布尔值');
  if (layer.rosterCount !== undefined) {
    const countPath = `${path}.rosterCount`;
    if (layer.sceneText && layer.rosterCount) fail(countPath, '演出文字不可同时绑定人数');
    if (layer.type === 'text') {
      if (typeof layer.rosterCount !== 'boolean') {
        object(layer.rosterCount, countPath, ['mode', 'initial']);
        if (!['alive', 'manual'].includes(layer.rosterCount.mode)) fail(`${countPath}.mode`, '应为 alive 或 manual');
        if (layer.rosterCount.initial !== undefined) number(layer.rosterCount.initial, `${countPath}.initial`, 0, 500, true);
      }
    } else if (layer.type === 'image' && !layer.roster) {
      object(layer.rosterCount, countPath, ['images', 'initial']);
      if (layer.rosterCount.initial !== undefined) number(layer.rosterCount.initial, `${countPath}.initial`, 0, 500, true);
      list(layer.rosterCount.images, `${countPath}.images`, 501);
      const counts = new Set();
      for (const item of layer.rosterCount.images) {
        object(item, `${countPath}.images`, ['count', 'assetId']);
        number(item.count, `${countPath}.images.count`, 0, 500, true);
        if (counts.has(item.count)) fail(`${countPath}.images.count`, '同一人数不可重复配置');
        counts.add(item.count);
        reference(item.assetId, `${countPath}.images.assetId`, assetIds);
        if (item.assetId && assetById.get(item.assetId).type !== 'image') fail(`${countPath}.images.assetId`, '必须引用图片');
      }
    } else fail(countPath, '仅文字或独立人数图片可绑定生存人数');
  }
  if (layer.roster !== undefined && layer.roster !== false) {
    if (layer.type !== 'image') fail(`${path}.roster`, '仅图片可配置玩家头像');
    object(layer.roster, `${path}.roster`, ['alive', 'executed', 'killed', 'initial', 'changes', 'characterId']);
    if (layer.roster.characterId !== undefined) reference(layer.roster.characterId, `${path}.roster.characterId`, new Set(project.characters.map(character => character.id)));
    const states = ROSTER_STATES.map(([state]) => state);
    for (const state of states) {
      reference(layer.roster[state], `${path}.roster.${state}`, assetIds);
      if (layer.roster[state] && assetById.get(layer.roster[state]).type !== 'image') fail(`${path}.roster.${state}`, '必须引用图片');
    }
    if (!states.includes(layer.roster.initial)) fail(`${path}.roster.initial`, '应为支持的玩家状态');
    list(layer.roster.changes, `${path}.roster.changes`, 2000);
    const changed = new Set();
    for (const change of layer.roster.changes) {
      object(change, `${path}.roster.change`, ['clipId', 'state']);
      reference(change.clipId, `${path}.roster.change.clipId`, clipIds, false);
      if (changed.has(change.clipId)) fail(`${path}.roster.change.clipId`, '同一发言不可重复配置状态');
      changed.add(change.clipId);
      if (!states.includes(change.state)) fail(`${path}.roster.change.state`, '应为支持的玩家状态');
    }
  }
  if (layer.roster === false && layer.type !== 'image') fail(`${path}.roster`, '仅图片可排除玩家名单');
  if (layer.clipId !== undefined) reference(layer.clipId, `${path}.clipId`, clipIds);
  for (const key of ['start', 'end']) if (layer[key] !== undefined) number(layer[key], `${path}.${key}`, 0, MAX_SECONDS);
  if (layer.end !== undefined && layer.end <= (layer.start || 0)) fail(`${path}.end`, '应晚于图层开始时间');
  if (layer.note !== undefined) {
    object(layer.note, `${path}.note`, ['groupId', 'part', 'changes']);
    identifier(layer.note.groupId, `${path}.note.groupId`);
    if (!['title', 'body', 'decoration'].includes(layer.note.part)) fail(`${path}.note.part`, '应为标题、正文或装饰');
    if (layer.note.part !== 'decoration' && layer.type !== 'text') fail(`${path}.note.part`, '笔记标题与正文必须为文字');
    list(layer.note.changes, `${path}.note.changes`, 2000);
    const changed = new Set();
    for (const change of layer.note.changes) {
      object(change, `${path}.note.change`, ['clipId', 'text', 'hidden', 'rich']);
      validateRich(change.rich, path, change.text, fontIds);
      reference(change.clipId, `${path}.note.change.clipId`, clipIds, false);
      if (changed.has(change.clipId)) fail(`${path}.note.change.clipId`, '同一发言不可重复配置笔记');
      changed.add(change.clipId);
      if (change.text !== undefined) {
        if (layer.type !== 'text') fail(`${path}.note.change.text`, '仅文字可配置笔记内容');
        string(change.text, `${path}.note.change.text`, 20_000);
      }
      if (change.hidden !== undefined && typeof change.hidden !== 'boolean') fail(`${path}.note.change.hidden`, '应为布尔值');
    }
  }
  if (layer.crop !== undefined) {
    object(layer.crop, `${path}.crop`, ['left', 'right', 'top', 'bottom']);
    for (const key of ['left', 'right', 'top', 'bottom']) number(layer.crop[key], `${path}.crop.${key}`, 0, 99);
    if (layer.crop.left + layer.crop.right >= 100 || layer.crop.top + layer.crop.bottom >= 100) fail(`${path}.crop`, '裁剪后必须保留可见区域');
  }
  if (layer.slice !== undefined) {
    if (!supportsSlice(project, layer)) fail(`${path}.slice`, '仅普通图片可使用九宫格缩放');
    object(layer.slice, `${path}.slice`, ['left', 'top', 'right', 'bottom', 'scale']);
    for (const key of ['left', 'top', 'right', 'bottom']) number(layer.slice[key], `${path}.slice.${key}`, 0, 8192, true);
    if (layer.slice.scale !== undefined) number(layer.slice.scale, `${path}.slice.scale`, 0.05, 4);
    if (!['left', 'top', 'right', 'bottom'].some(key => layer.slice[key] > 0)) fail(`${path}.slice`, '至少一条固定边应大于零');
  }
  if (layer.keyframes !== undefined) {
    list(layer.keyframes, `${path}.keyframes`, 1000);
    let previous = -1;
    for (const keyframe of layer.keyframes) {
      object(keyframe, `${path}.keyframes`, ['time', 'x', 'y', 'w', 'h']);
      number(keyframe.time, `${path}.keyframes.time`, 0, MAX_SECONDS);
      if (keyframe.time <= previous) fail(`${path}.keyframes.time`, '关键帧时间必须严格递增');
      previous = keyframe.time;
      for (const key of ['x', 'y']) number(keyframe[key], `${path}.keyframes.${key}`, -32_768, 32_768);
      for (const key of ['w', 'h']) number(keyframe[key], `${path}.keyframes.${key}`, 1, 32_768);
    }
  }
}

function validateAudioCaptionBox(box, fontIds) {
  object(box, 'audioCaptionBox', ['x', 'y', 'w', 'h', 'style']);
  for (const key of ['w', 'h']) number(box[key], `audioCaptionBox.${key}`, 0.01, 1);
  for (const [key, size] of [['x', 'w'], ['y', 'h']]) number(box[key], `audioCaptionBox.${key}`, 0, 1 - box[size] + 1e-9);
  if (box.style === undefined) return;
  const style = box.style, path = 'audioCaptionBox.style';
  const ranges = { fontSize: [6, 600], letterSpacing: [-30, 100], opacity: [0, 1], strokeWidth: [0, 30] };
  const choices = { fontWeight: ['400', '600', '700'], fontStyle: ['normal', 'italic'], textAlign: ['left', 'center', 'right'], verticalAlign: ['top', 'middle', 'bottom'] };
  object(style, path, ['fontFamily', 'color', 'strokeColor', 'fitToBox', ...Object.keys(ranges), ...Object.keys(choices)]);
  for (const [key, [min, max]] of Object.entries(ranges)) if (style[key] !== undefined) number(style[key], `${path}.${key}`, min, max);
  for (const [key, values] of Object.entries(choices)) {
    if (style[key] !== undefined && !values.includes(style[key])) fail(`${path}.${key}`, '样式选项无效');
  }
  if (style.fontFamily !== undefined) {
    identifier(style.fontFamily, `${path}.fontFamily`);
    if (!Object.hasOwn(typefaces, style.fontFamily) && !fontIds.has(style.fontFamily)) fail(`${path}.fontFamily`, '字体不存在');
  }
  for (const key of ['color', 'strokeColor']) if (style[key] !== undefined) color(style[key], `${path}.${key}`);
  if (style.fitToBox !== undefined && typeof style.fitToBox !== 'boolean') fail(`${path}.fitToBox`, '应为布尔值');
}

export function validateProject(project) {
  object(project, 'project', ['version', 'title', 'width', 'height', 'fps', 'assets', 'fonts', 'characters', 'layers', 'clips', 'prefabs', 'organization', 'scenePresets', 'replyLayout', 'flowTemplate', 'audioCaptionBox']);
  if (project.scenePresets !== undefined) validateScenePresets(project.scenePresets);
  if (project.replyLayout !== undefined) {
    object(project.replyLayout, 'replyLayout', ['panel', 'name', 'body', 'portrait']);
    for (const part of ['panel', 'name', 'body', 'portrait']) {
      const path = `replyLayout.${part}`, box = project.replyLayout[part];
      object(box, path, ['x', 'y', 'w', 'h']);
      for (const key of ['x', 'y']) number(box[key], `${path}.${key}`, -32_768, 32_768);
      for (const key of ['w', 'h']) number(box[key], `${path}.${key}`, 1, 32_768);
    }
  }
  if (project.version !== 1) fail('version', '仅支持版本 1');
  string(project.title, 'title', 200, false);
  for (const key of ['width', 'height']) number(project[key], key, 64, 7680, true);
  number(project.fps, 'fps', 1, 120, true);
  for (const [key, limit] of Object.entries({ assets: 5000, characters: 500, layers: 500, clips: 2000, prefabs: 100 })) list(project[key], key, limit);
  const assetIds = uniqueIds(project.assets, 'assets');
  const characterIds = uniqueIds(project.characters, 'characters');
  const clipIds = uniqueIds(project.clips, 'clips');
  const layerIds = uniqueIds(project.layers, 'layers');
  uniqueIds(project.prefabs, 'prefabs');
  if (project.organization !== undefined) {
    object(project.organization, 'organization', ['layers', 'assets']);
    for (const kind of ['layers', 'assets']) {
      const groups = project.organization[kind];
      list(groups, `organization.${kind}`, 100);
      uniqueIds(groups, `organization.${kind}`);
      const assigned = new Set();
      for (const group of groups) {
        const path = `organization.${kind}`;
        object(group, path, ['id', 'name', 'collapsed', 'members']);
        name(group.name, `${path}.name`);
        if (typeof group.collapsed !== 'boolean') fail(`${path}.collapsed`, '应为布尔值');
        list(group.members, `${path}.members`, kind === 'layers' ? 500 : 5000);
        for (const id of group.members) {
          reference(id, `${path}.members`, kind === 'layers' ? layerIds : assetIds, false);
          if (assigned.has(id)) fail(`${path}.members`, '成员不可重复分组');
          assigned.add(id);
        }
      }
    }
  }
  const fonts = project.fonts === undefined ? [] : project.fonts;
  list(fonts, 'fonts', FONT_LIMITS.count);
  const fontIds = uniqueIds(fonts, 'fonts');
  if (project.audioCaptionBox !== undefined) validateAudioCaptionBox(project.audioCaptionBox, fontIds);
  const assetById = new Map(project.assets.map(asset => [asset.id, asset]));
  if (project.flowTemplate !== undefined) {
    object(project.flowTemplate, 'flowTemplate', FLOW_STAGES);
    for (const [stage, parts] of Object.entries(project.flowTemplate)) {
      object(parts, `flowTemplate.${stage}`, FLOW_PARTS);
      for (const [part, region] of Object.entries(parts)) {
        const path = `flowTemplate.${stage}.${part}`, artwork = ['background', 'frame'].includes(part);
        object(region, path, artwork ? ['x', 'y', 'w', 'h', 'assetId', 'opacity'] : ['title', 'body', 'table'].includes(part) ? ['x', 'y', 'w', 'h', 'color'] : ['x', 'y', 'w', 'h']);
        for (const key of ['x', 'y']) number(region[key], `${path}.${key}`, -32_768, 32_768);
        for (const key of ['w', 'h']) number(region[key], `${path}.${key}`, 1, 32_768);
        if (artwork) {
          reference(region.assetId, `${path}.assetId`, assetIds, false);
          if (assetById.get(region.assetId).type !== 'image') fail(`${path}.assetId`, '流程美术必须引用图片');
          if (region.opacity !== undefined) number(region.opacity, `${path}.opacity`, 0, 1);
        } else if (region.color !== undefined) color(region.color, `${path}.color`);
      }
    }
  }
  let sourceSize = 0;
  for (const asset of project.assets) {
    object(asset, 'asset', ['id', 'name', 'type', 'src']);
    name(asset.name, 'asset.name');
    if (!mediaTypes.includes(asset.type)) fail('asset.type', '是不支持的素材类型');
    const checked = validatedAssetSources.get(asset);
    if (!checked || checked.type !== asset.type || checked.src !== asset.src) {
      safeSource(asset.src, asset.type, 'asset.src');
      validatedAssetSources.set(asset, { type: asset.type, src: asset.src });
    }
    sourceSize += asset.src.length;
  }
  for (const font of fonts) {
    validateFont(font);
    sourceSize += font.src.length;
  }
  if (sourceSize > FONT_LIMITS.totalSourceLength) fail('assets/fonts', '素材与字体数据总量不能超过 200 MB');
  const expressions = new Map();
  for (const character of project.characters) {
    object(character, 'character', ['id', 'name', 'portraitId', 'nameplateId', 'expressions', 'portraitTransform', 'defaultExpressionId']);
    name(character.name, 'character.name');
    if (character.portraitTransform !== undefined) {
      object(character.portraitTransform, 'character.portraitTransform', ['dx', 'dy', 'scale']);
      for (const key of ['dx', 'dy']) number(character.portraitTransform[key], `character.portraitTransform.${key}`, -32_768, 32_768);
      number(character.portraitTransform.scale, 'character.portraitTransform.scale', 0.01, 20);
    }
    for (const key of ['portraitId', 'nameplateId']) {
      reference(character[key], `character.${key}`, assetIds);
      if (character[key] && assetById.get(character[key]).type !== 'image') fail(`character.${key}`, '必须引用图片');
    }
    list(character.expressions, 'character.expressions', 200);
    expressions.set(character.id, uniqueIds(character.expressions, 'character.expressions'));
    if (character.defaultExpressionId !== undefined) reference(character.defaultExpressionId, 'character.defaultExpressionId', expressions.get(character.id));
    for (const expression of character.expressions) {
      object(expression, 'expression', ['id', 'name', 'assetId', 'dx', 'dy', 'scale', 'framing']);
      if (expression.framing !== undefined) {
        object(expression.framing, 'expression.framing', ['top', 'originX']);
        number(expression.framing.top, 'expression.framing.top', 0, 0.95);
        if (expression.framing.originX !== undefined) number(expression.framing.originX, 'expression.framing.originX', -32768, 65536);
      }
      name(expression.name, 'expression.name');
      reference(expression.assetId, 'expression.assetId', assetIds, false);
      if (assetById.get(expression.assetId).type !== 'image') fail('expression.assetId', '必须引用图片');
      for (const key of ['dx', 'dy']) number(expression[key], `expression.${key}`, -32_768, 32_768);
      number(expression.scale, 'expression.scale', 0.01, 20);
    }
  }
  for (const clip of project.clips) {
    object(clip, 'clip', ['id', 'kind', 'sceneType', 'presentation', 'sceneStyle', 'tallyAt', 'blackoutAt', 'executionTarget', 'tieText', 'wordingOverride', 'scenery', 'reply', 'title', 'duration', 'results', 'ballots', 'characterId', 'text', 'rate', 'hold', 'expressionId', 'cues', 'revealEntries', 'revealTitleStyle', 'opening']);
    if (clip.sceneType === 'opening' && isSceneClip(clip)) validateOpening(clip, assetIds, assetById, fontIds);
    else if (clip.opening !== undefined) fail('clip.opening', '仅开幕可配置布景与说明页');
    if (clip.revealTitleStyle !== undefined) {
      const style = clip.revealTitleStyle, path = 'clip.revealTitleStyle';
      if (!isSceneClip(clip) || clip.sceneType !== 'reveal') fail(path, '仅身份揭晓可设置役职公布标题');
      object(style, path, ['fontFamily', 'fontSize', 'color']);
      if (style.fontFamily !== undefined && (typeof style.fontFamily !== 'string' || (!Object.hasOwn(typefaces, style.fontFamily) && !fontIds.has(style.fontFamily)))) {
        fail(`${path}.fontFamily`, '字体无效');
      }
      if (style.fontSize !== undefined) number(style.fontSize, `${path}.fontSize`, 6, 600);
      if (style.color !== undefined) color(style.color, `${path}.color`);
    }
    if (clip.sceneType === 'reveal' && isSceneClip(clip)) {
      list(clip.revealEntries, 'clip.revealEntries', 500);
      const recorded = new Set();
      for (const entry of clip.revealEntries) {
        const path = 'clip.revealEntry';
        object(entry, path, ['characterId', 'job', 'result', 'credit', 'color', 'portraitId', 'framing']);
        reference(entry.characterId, `${path}.characterId`, characterIds, false);
        if (recorded.has(entry.characterId)) fail(`${path}.characterId`, '同一角色不能重复公布');
        recorded.add(entry.characterId);
        for (const key of ['job', 'result', 'credit']) string(entry[key], `${path}.${key}`, 200);
        if (entry.color !== undefined) color(entry.color, `${path}.color`);
        if (entry.portraitId !== undefined) {
          reference(entry.portraitId, `${path}.portraitId`, assetIds);
          if (entry.portraitId && assetById.get(entry.portraitId).type !== 'image') fail(`${path}.portraitId`, '立绘须为图片');
        }
        if (entry.framing !== undefined) {
          object(entry.framing, `${path}.framing`, ['dx', 'dy', 'scale']);
          for (const key of ['dx', 'dy']) number(entry.framing[key], `${path}.framing.${key}`, -1000, 1000);
          number(entry.framing.scale, `${path}.framing.scale`, .25, 4);
        }
      }
    } else if (clip.revealEntries !== undefined) fail('clip.revealEntries', '仅身份揭晓可配置真实职业');
    if (clip.reply !== undefined) {
      if (isSceneClip(clip)) fail('clip.reply', '仅发言可配置回复引用');
      object(clip.reply, 'clip.reply', ['reference', 'speaker', 'text', 'portraitId', 'portraitTransform', 'fadeIn', 'fadeOut']);
      if (clip.reply.reference !== undefined) string(clip.reply.reference, 'clip.reply.reference', 200);
      string(clip.reply.speaker, 'clip.reply.speaker', 200);
      string(clip.reply.text, 'clip.reply.text', 20_000);
      if (clip.reply.portraitId !== undefined) {
        reference(clip.reply.portraitId, 'clip.reply.portraitId', assetIds);
        if (clip.reply.portraitId && assetById.get(clip.reply.portraitId).type !== 'image') fail('clip.reply.portraitId', '引用立绘须为图片');
      }
      if (clip.reply.portraitTransform !== undefined) {
        object(clip.reply.portraitTransform, 'clip.reply.portraitTransform', ['dx', 'dy', 'scale']);
        for (const key of ['dx', 'dy']) number(clip.reply.portraitTransform[key], `clip.reply.portraitTransform.${key}`, -32_768, 32_768);
        number(clip.reply.portraitTransform.scale, 'clip.reply.portraitTransform.scale', 0.01, 20);
      }
      for (const key of ['fadeIn', 'fadeOut']) if (clip.reply[key] !== undefined) number(clip.reply[key], `clip.reply.${key}`, 0, 10);
    }
    if (clip.scenery !== undefined) {
      object(clip.scenery, 'clip.scenery', ['name', 'assetId', 'channel']);
      string(clip.scenery.name, 'clip.scenery.name', 120, false);
      if (!clip.scenery.name.trim()) fail('clip.scenery.name', '不可仅为空白');
      if (clip.scenery.channel !== undefined && !Object.keys(CHANNEL_NAMES).includes(clip.scenery.channel)) fail('clip.scenery.channel', '请选择普通讨论、共有频道或人狼频道');
      if (clip.scenery.assetId !== undefined) {
        reference(clip.scenery.assetId, 'clip.scenery.assetId', assetIds);
        if (clip.scenery.assetId && assetById.get(clip.scenery.assetId).type !== 'image') fail('clip.scenery.assetId', '布景背景须引用图片');
      }
    }
    if (clip.kind !== undefined && !['speech', 'scene'].includes(clip.kind)) fail('clip.kind', '应为发言或演出');
    if (isSceneClip(clip)) {
      if (!SCENE_TYPES.some(([type]) => type === clip.sceneType)) fail('clip.sceneType', '应为支持的演出类型');
      string(clip.title, 'clip.title', 200);
      number(clip.duration, 'clip.duration', 0.1, MAX_SECONDS);
      if (clip.presentation !== undefined && (clip.presentation !== 'standalone' || !isLockedStage(clip))) fail('clip.presentation', '仅预设流程可使用独立画面');
      if (clip.sceneStyle !== undefined && (clip.presentation !== 'standalone' || !(clip.sceneStyle === 'replay' && ['vote', 'night'].includes(clip.sceneType) || clip.sceneStyle === 'preset' && ['vote', 'execution'].includes(clip.sceneType)))) fail('clip.sceneStyle', '演出流程与片段类型不匹配');
      if (clip.blackoutAt !== undefined) {
        if (!(clip.sceneStyle === 'replay' && clip.sceneType === 'vote' || clip.sceneStyle === 'preset' && clip.sceneType === 'execution')) fail('clip.blackoutAt', '仅旧投票或处刑流程可设置黑场');
        number(clip.blackoutAt, 'clip.blackoutAt', 0, clip.duration);
        if (clip.blackoutAt >= clip.duration) fail('clip.blackoutAt', '黑场须早于段末');
      }
      if (clip.executionTarget !== undefined) {
        if (!['vote', 'execution'].includes(clip.sceneType)) fail('clip.executionTarget', '仅投票或处刑可指定人物');
        string(clip.executionTarget, 'clip.executionTarget', 200);
      }
      if (clip.tieText !== undefined) {
        if (clip.sceneType !== 'vote') fail('clip.tieText', '仅投票可设置平票提示');
        string(clip.tieText, 'clip.tieText', 200);
      }
      if (clip.wordingOverride !== undefined) {
        if (clip.sceneType !== 'execution' || clip.sceneStyle !== 'preset') fail('clip.wordingOverride', '仅处刑流程可自定义用语');
        string(clip.wordingOverride, 'clip.wordingOverride', 19_800);
      }
      if (clip.tallyAt !== undefined) {
        if (clip.sceneType !== 'vote') fail('clip.tallyAt', '仅投票可设置计票时间');
        number(clip.tallyAt, 'clip.tallyAt', 0, clip.duration);
        if (clip.tallyAt >= clip.duration) fail('clip.tallyAt', '应早于演出结束');
      }
      if (clip.characterId || clip.expressionId || !Array.isArray(clip.cues) || clip.cues.length) fail('clip', '演出不使用发言角色、表情或字幕停顿');
      list(clip.results, 'clip.results', 1000);
      let previous = -1;
      for (const result of clip.results) {
        object(result, 'clip.result', ['at', 'text', 'assetId', 'shot', 'rightText', 'rightAssetId']);
        number(result.at, 'clip.result.at', 0, clip.duration);
        if (result.at < previous || result.at >= clip.duration) fail('clip.result.at', '应按时间排序且早于演出结束');
        previous = result.at;
        if (result.text !== undefined || !result.shot) string(result.text, 'clip.result.text', 20_000);
        if (['shot', 'rightText', 'rightAssetId'].some(key => result[key] !== undefined) && clip.sceneType !== 'night') fail('clip.result', '镜头类型和双人报告仅用于夜晚');
        if (result.shot !== undefined && !['victim', 'black', 'investigation'].includes(result.shot)) fail('clip.result.shot', '应为夜间公布、黑场或双人报告');
        if (result.rightText !== undefined) string(result.rightText, 'clip.result.rightText', 20_000);
        for (const key of ['assetId', 'rightAssetId']) if (result[key] !== undefined) {
          reference(result[key], `clip.result.${key}`, assetIds);
          if (result[key] && assetById.get(result[key]).type !== 'image') fail(`clip.result.${key}`, '必须引用图片');
        }
      }
      if (clip.ballots !== undefined) {
        if (clip.sceneType !== 'vote') fail('clip.ballots', '仅投票片段可配置票表');
        list(clip.ballots, 'clip.ballots', 2000);
        for (const ballot of clip.ballots) {
          object(ballot, 'clip.ballot', ['voter', 'target']);
          string(ballot.voter, 'clip.ballot.voter', 200);
          string(ballot.target, 'clip.ballot.target', 200);
        }
      }
      string(sceneTextAt(clip), 'clip.body', 20_000);
      if (clip.sceneStyle === 'replay' && clip.sceneType === 'vote') {
        const tallyAt = clip.tallyAt ?? 0, blackoutAt = clip.blackoutAt ?? clip.duration;
        if (tallyAt >= blackoutAt || clip.results.some(result => result.at <= tallyAt || result.at >= blackoutAt)) fail('clip.results', '参考投票的公布须晚于计票、早于黑场');
        string(voteTableText(clip), 'clip.voteTable', 20_000);
      }
      if (clip.sceneStyle === 'preset') {
        if (clip.sceneType === 'vote') {
          if (clip.results.length) fail('clip.results', '投票只展示提示和票表，公布请使用处刑片段');
          string(voteTableText(clip), 'clip.voteTable', 20_000);
        } else if (clip.results.length !== 1 || clip.results[0].at !== 0) fail('clip.results', '处刑人物须从段首公布');
      }
      if (clip.presentation === 'standalone') {
        for (const at of new Set([0, clip.tallyAt ?? 0, ...clip.results.map(result => result.at)])) {
          string(sceneTextAt(clip, at), 'clip.body', 20_000);
          if (clip.sceneType === 'night' && clip.sceneStyle === 'replay') for (const side of ['left', 'right']) string(nightTextAt(clip, at, side), `clip.${side}Report`, 20_000);
        }
      }
    } else if (['sceneType', 'presentation', 'sceneStyle', 'tallyAt', 'blackoutAt', 'executionTarget', 'tieText', 'wordingOverride', 'title', 'duration', 'results', 'ballots'].some(key => clip[key] !== undefined)) fail('clip', '发言不能包含演出设置');
    reference(clip.characterId, 'clip.characterId', characterIds);
    string(clip.text, 'clip.text', 20_000);
    number(clip.rate, 'clip.rate', 0.1, 200);
    number(clip.hold, 'clip.hold', 0, 600);
    const expressionIds = expressions.get(clip.characterId) || new Set();
    reference(clip.expressionId, 'clip.expressionId', expressionIds);
    list(clip.cues, 'clip.cues', 1000);
    let previous = -1;
    const length = speechLength(clip);
    for (const cue of clip.cues) {
      object(cue, 'clip.cue', ['at', 'pause', 'expressionId']);
      number(cue.at, 'clip.cue.at', 0, length, true);
      if (cue.at < previous) fail('clip.cue.at', '断句位置必须递增');
      previous = cue.at;
      number(cue.pause, 'clip.cue.pause', 0, 600);
      reference(cue.expressionId, 'clip.cue.expressionId', expressionIds);
    }
  }
  for (const layer of project.layers) {
    validateLayer(layer, 'layer', assetIds, clipIds, assetById, fontIds, project);
    if (layer.sceneText !== undefined && !project.clips.some(clip => clip.id === layer.clipId && isSceneClip(clip))) fail('layer.sceneText', '须绑定演出片段');
    if (['votePrompt', 'voteTable', 'voteBlackout'].includes(layer.sceneText) && !project.clips.some(clip => clip.id === layer.clipId && supportsVoteLayer(clip, layer.sceneText))) fail('layer.sceneText', '须绑定相应投票或处刑流程');
    if (layer.scenePortrait !== undefined && !project.clips.some(clip => clip.id === layer.clipId && isSceneClip(clip))) fail('layer.scenePortrait', '须绑定演出片段');
    if (layer.sceneBackground !== undefined && !project.clips.some(clip => clip.id === layer.clipId && clip.presentation === 'standalone')) fail('layer.sceneBackground', '须绑定独立演出片段');
    if (layer.nightPart !== undefined && !project.clips.some(clip => clip.id === layer.clipId && clip.sceneType === 'night' && clip.sceneStyle === 'replay')) fail('layer.nightPart', '须绑定参考夜晚流程');
  }
  for (const prefab of project.prefabs) {
    object(prefab, 'prefab', ['id', 'name', 'layers']);
    name(prefab.name, 'prefab.name');
    list(prefab.layers, 'prefab.layers', 500);
    uniqueIds(prefab.layers, 'prefab.layers');
    for (const layer of prefab.layers) {
      validateLayer(layer, 'prefab.layer', assetIds, new Set(), assetById, fontIds, project);
      if (layer.clipId) fail('prefab.layer.clipId', '预制体图层不能绑定发言');
      if (layer.sceneText !== undefined) fail('prefab.layer.sceneText', '预制体须保存演出文字快照');
      if (layer.scenePortrait !== undefined) fail('prefab.layer.scenePortrait', '预制体须保存公布图片快照');
      if (layer.sceneBackground !== undefined) fail('prefab.layer.sceneBackground', '预制体须保存普通背景图层');
      if (layer.nightPart !== undefined) fail('prefab.layer.nightPart', '预制体须保存夜晚镜头快照');
      if (layer.sceneryBase !== undefined) fail('prefab.layer.sceneryBase', '预制体须保存当前布景图片快照');
      if (layer.channelArt !== undefined) fail('prefab.layer.channelArt', '预制体须保存当前频道图片快照');
    }
  }
  const sceneryBases = project.layers.filter(layer => layer.sceneryBase);
  if (sceneryBases.length > 1) fail('layers.sceneryBase', '仅可有一张布景背景');
  if (sceneryBases.some(layer => rosterDefinition(project, layer))) fail('layers.sceneryBase', '玩家头像不可同时承接布景切换');
  if (!sceneryBases.length && project.clips.some(clip => clip.scenery?.assetId)) fail('clip.scenery.assetId', '切换背景需要全局布景图层');
  // Keep the limit on authored timing so the automatic pauses also work in existing projects.
  if (project.clips.reduce((sum, clip) => sum + authoredClipDuration(clip), 0) > MAX_SECONDS) fail('duration', '工程最长为 12 小时');
  return project;
}

export function snapshotSceneLayer(copy, scene, localTime) {
  if ((scene?.sceneStyle === 'replay' && scene.sceneType === 'vote' || scene?.sceneStyle === 'preset') && copy.type !== 'audio') {
    const phase = votePhase(scene, localTime);
    if ((phase === 'black') !== (copy.sceneText === 'voteBlackout')) copy.hidden = true;
    else if (phase !== 'black' && Number.isFinite(localTime) && (copy.sceneText || copy.scenePortrait)) {
      copy.opacity = (copy.opacity ?? 1) * voteFade(scene, localTime, phase);
    }
  }
  if (copy.sceneText) {
    copy.text = sceneTextAt(scene, localTime, copy.sceneText);
    if (copy.voteTable) copy.voteHighlight = scene.executionTarget || '';
    delete copy.sceneText;
  }
  if (copy.scenePortrait) {
    copy.assetId = scenePortraitAt(scene, localTime);
    delete copy.scenePortrait;
  }
  const night = resolveReplayNightLayer(copy, scene, localTime);
  if (night) Object.assign(copy, night);
  else copy.hidden = true;
  delete copy.nightPart;
  delete copy.sceneBackground;
  delete copy.psdStagePart;
}

function detachedCopy(layer, project, clipId, groups, localTime = Infinity) {
  const copy = structuredClone(layer);
  if (project) {
    snapshotNote(project, copy, clipId, groups);
    snapshotRosterCount(project, copy, clipId);
    if (copy.sceneryBase || copy.channelArt) {
      copy.assetId = sceneryAssetId(project, layer, clipId);
      delete copy.sceneryBase;
      delete copy.channelArt;
    }
    const roster = rosterDefinition(project, layer);
    if (roster) {
      copy.roster = { ...structuredClone(roster), initial: rosterState(project, layer, clipId), changes: [] };
      copy.assetId = rosterAssetId(project, layer, clipId);
    }
    snapshotSceneLayer(copy, project.clips.find(clip => clip.id === layer.clipId), localTime);
  }
  copy.id = uid();
  delete copy.sceneBackground;
  delete copy.nightPart;
  delete copy.clipId;
  if (copy.audioEdit) {
    delete copy.audioEdit.caption;
    delete copy.audioEdit.throughNight;
    delete copy.audioEdit.endBeforeDay;
    delete copy.audioEdit.stopAtDaybreak;
  }
  if (copy.roster) copy.roster.changes = [];
  return copy;
}

export function savePrefab(project, ids, presetName, clipId = project.clips[0]?.id || '', localTime = Infinity) {
  name(presetName, 'prefab.name');
  if (!Array.isArray(ids) || !ids.length) throw new Error('请先选择至少一个图层');
  const selected = new Set(ids);
  const layers = project.layers.filter(layer => selected.has(layer.id));
  if (layers.length !== selected.size) throw new Error('选择的图层已不存在');
  if (project.prefabs.length >= 100) throw new Error('预制体数量已达上限（100）');
  const groups = new Map();
  const prefab = { id: uid(), name: presetName, layers: layers.map(layer => detachedCopy(layer, project, clipId, groups, localTime)) };
  project.prefabs.push(prefab);
  return prefab;
}

export function placePrefab(project, id) {
  const prefab = project.prefabs.find(item => item.id === id);
  if (!prefab) throw new Error('找不到此预制体');
  if (project.layers.length + prefab.layers.length > 500) throw new Error('图层数量将超过上限（500）');
  const groups = new Map();
  const layers = prefab.layers.map(layer => detachedCopy(layer, project, '', groups));
  project.layers.push(...layers);
  return layers;
}
