import { rosterDefinition, rosterState, rosterAssetId, snapshotRosterCount } from './roster.js';
import { snapshotNote } from './notes.js';
import { sceneryAssetId } from './scenery.js';
import { votePhase, voteFade } from './vote.js';
import { resolveReplayNightLayer } from './night.js';
import { REVEAL_INTRO_LENGTH, resolvedRevealLayers } from './reveal.js';
import { stageTextOpacity } from './stage-text.js';
import { makeOpening, openingDuration, openingStillTime, resolvedOpeningLayers } from './opening.js';
import { layerTypes, mediaTypes, SCENE_TYPES, isLockedStage, isSceneClip } from './project-format.js';
import { scenePresets, validateScenePresets, applyScenePresets } from './scene-presets.js';
import { sceneResultsAt, sceneTextAt, scenePortraitAt } from './scene-content.js';
import { stageLayers } from './stage-layers.js';
import { color, name, number } from './validation/fields.js';
import { copyMediaRecords } from './validation/media.js';
import { validateProject } from './validation/project.js';

export { SCENE_TYPES, FLOW_STAGES, FLOW_PARTS, MAX_SECONDS, SCRIPT_AUDIO_TRACKS, FONT_LIMITS,
  isSceneClip, isLockedStage, supportsVoteLayer } from './project-format.js';
export { speechLeadIn, clipDuration, cueOffset, timeline, nightIntervals, nextDayStart, duration, frameAt } from './timeline.js';
export { sceneResultsAt, sceneTextAt, scenePortraitAt, scenePresets, validateScenePresets, stageLayers, validateProject };
export { projectVisualLayers } from './stage-layers.js';
export { validateFont, validFontHeader } from './validation/media.js';
export { tallyVotes } from './vote.js';
export { applyReplayNight } from './night.js';

export function uid() {
  return globalThis.crypto.randomUUID();
}

export function blankProject(title = '未命名对局') {
  return { version: 1, title, width: 1920, height: 1080, fps: 30, assets: [], fonts: [], characters: [], layers: [], clips: [], prefabs: [], organization: { layers: [], assets: [] } };
}

export function copyProject(project) {
  return {
    ...structuredClone({ ...project, assets: [], fonts: [] }),
    ...copyMediaRecords(project),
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

export function setScenePresets(project, presets) {
  validateScenePresets(presets);
  const candidate = { ...project, scenePresets: scenePresets({ scenePresets: presets }), clips: project.clips.map(clip => ({ ...clip })), layers: project.layers.map(layer => ({ ...layer })) };
  applyScenePresets(candidate);
  validateProject(candidate);
  project.scenePresets = candidate.scenePresets;
  applyScenePresets(project);
  return project.scenePresets;
}

export function sceneArtField(layer) {
  if (layer.nightPart === 'rightPortrait') return 'rightAssetId';
  if (layer.scenePortrait || ['victim', 'leftPortrait'].includes(layer.nightPart)) return 'assetId';
}

export function sceneCopyField(layer) {
  if (['leftText', 'rightText'].includes(layer.nightPart)) return layer.nightPart;
  return layer.sceneText;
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
