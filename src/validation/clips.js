import { nightTextAt } from '../night.js';
import { OPENING_LIMITS, openingDuration } from '../opening.js';
import { MAX_SECONDS, SCENE_TYPES, isLockedStage, isSceneClip } from '../project-format.js';
import { sceneTextAt } from '../scene-content.js';
import { CHANNEL_NAMES } from '../scenery.js';
import { speechLength } from '../timeline.js';
import { voteTableText } from '../vote.js';
import { color, fail, imageReference, validateBounds, knownFont, identifier, indexById, list, name, number, object, reference, string, validateRich } from './fields.js';

const SCENE_FIELDS = [
  'sceneType', 'presentation', 'sceneStyle', 'tallyAt', 'blackoutAt', 'executionTarget', 'tieText', 'wordingOverride',
  'title', 'duration', 'results', 'ballots',
];

function validateOpening(clip, assets, fonts) {
  const opening = clip.opening, path = 'clip.opening';
  const bounds = ['x', 'y', 'w', 'h'];
  function box(value, key, extra) {
    object(value, key, [...bounds, ...extra]);
    validateBounds(value, key);
  }
  object(opening, path, ['background', 'panel', 'pages']);
  const { background, panel, pages } = opening;
  box(background, path + '.background', ['assetId', 'color', 'opacity']);
  imageReference(background.assetId, path + '.background.assetId', assets, '开幕背景须为图片');
  color(background.color, path + '.background.color');
  number(background.opacity, path + '.background.opacity', 0, 1);
  box(panel, path + '.panel', ['color', 'opacity', 'radius', 'borderColor', 'borderWidth', 'dimColor', 'dimOpacity']);
  for (const key of ['color', 'borderColor', 'dimColor']) color(panel[key], path + '.panel.' + key);
  for (const key of ['opacity', 'dimOpacity']) number(panel[key], path + '.panel.' + key, 0, 1);
  number(panel.radius, path + '.panel.radius', 0, 8_192);
  number(panel.borderWidth, path + '.panel.borderWidth', 0, 100);
  list(pages, path + '.pages', OPENING_LIMITS.pages);
  if (!pages.length) fail(path + '.pages', '至少需要一页');
  indexById(pages, path + '.pages');
  for (const page of pages) {
    const key = path + '.page';
    object(page, key, ['id', 'duration', 'boxes']);
    number(page.duration, key + '.duration', OPENING_LIMITS.minSeconds, OPENING_LIMITS.maxSeconds);
    list(page.boxes, key + '.boxes', OPENING_LIMITS.boxes);
    if (!page.boxes.length) fail(key + '.boxes', '至少需要一个文字框');
    indexById(page.boxes, key + '.boxes');
    for (const text of page.boxes) {
      const at = key + '.box';
      box(text, at, ['id', 'name', 'text', 'rich', 'heading', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'textAlign', 'verticalAlign', 'color']);
      name(text.name, at + '.name');
      string(text.text, at + '.text', 20_000);
      validateRich(text.rich, at + '.rich', text.text, fonts);
      identifier(text.fontFamily, at + '.fontFamily');
      if (!knownFont(text.fontFamily, fonts)) fail(at + '.fontFamily', '字体不存在');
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

function validateReveal(clip, { characters, assets, fonts }) {
  if (clip.revealTitleStyle !== undefined) {
    const style = clip.revealTitleStyle, path = 'clip.revealTitleStyle';
    if (!isSceneClip(clip) || clip.sceneType !== 'reveal') fail(path, '仅身份揭晓可设置役职公布标题');
    object(style, path, ['fontFamily', 'fontSize', 'color']);
    if (style.fontFamily !== undefined && !knownFont(style.fontFamily, fonts)) {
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
      reference(entry.characterId, `${path}.characterId`, characters, false);
      if (recorded.has(entry.characterId)) fail(`${path}.characterId`, '同一角色不能重复公布');
      recorded.add(entry.characterId);
      for (const key of ['job', 'result', 'credit']) string(entry[key], `${path}.${key}`, 200);
      if (entry.color !== undefined) color(entry.color, `${path}.color`);
      if (entry.portraitId !== undefined) {
        imageReference(entry.portraitId, `${path}.portraitId`, assets, '立绘须为图片');
      }
      if (entry.framing !== undefined) {
        object(entry.framing, `${path}.framing`, ['dx', 'dy', 'scale']);
        for (const key of ['dx', 'dy']) number(entry.framing[key], `${path}.framing.${key}`, -1000, 1000);
        number(entry.framing.scale, `${path}.framing.scale`, .25, 4);
      }
    }
  } else if (clip.revealEntries !== undefined) fail('clip.revealEntries', '仅身份揭晓可配置真实职业');
}

function validateReply(clip, assets) {
  if (isSceneClip(clip)) fail('clip.reply', '仅发言可配置回复引用');
  object(clip.reply, 'clip.reply', ['reference', 'speaker', 'text', 'portraitId', 'portraitTransform', 'fadeIn', 'fadeOut']);
  if (clip.reply.reference !== undefined) string(clip.reply.reference, 'clip.reply.reference', 200);
  string(clip.reply.speaker, 'clip.reply.speaker', 200);
  string(clip.reply.text, 'clip.reply.text', 20_000);
  if (clip.reply.portraitId !== undefined) {
    imageReference(clip.reply.portraitId, 'clip.reply.portraitId', assets, '引用立绘须为图片');
  }
  if (clip.reply.portraitTransform !== undefined) {
    object(clip.reply.portraitTransform, 'clip.reply.portraitTransform', ['dx', 'dy', 'scale']);
    for (const key of ['dx', 'dy']) number(clip.reply.portraitTransform[key], `clip.reply.portraitTransform.${key}`, -32_768, 32_768);
    number(clip.reply.portraitTransform.scale, 'clip.reply.portraitTransform.scale', 0.01, 20);
  }
  for (const key of ['fadeIn', 'fadeOut']) if (clip.reply[key] !== undefined) number(clip.reply[key], `clip.reply.${key}`, 0, 10);
}

function validateScenery(scenery, assets) {
  object(scenery, 'clip.scenery', ['name', 'assetId', 'channel']);
  string(scenery.name, 'clip.scenery.name', 120, false);
  if (!scenery.name.trim()) fail('clip.scenery.name', '不可仅为空白');
  if (scenery.channel !== undefined && !Object.keys(CHANNEL_NAMES).includes(scenery.channel)) fail('clip.scenery.channel', '请选择普通讨论、共有频道或人狼频道');
  if (scenery.assetId !== undefined) {
    imageReference(scenery.assetId, 'clip.scenery.assetId', assets, '布景背景须引用图片');
  }
}

function validateScene(clip, assets) {
  if (!SCENE_TYPES.some(([type]) => type === clip.sceneType)) fail('clip.sceneType', '应为支持的演出类型');
  string(clip.title, 'clip.title', 200);
  number(clip.duration, 'clip.duration', 0.1, MAX_SECONDS);
  if (clip.presentation !== undefined && (clip.presentation !== 'standalone' || !isLockedStage(clip))) fail('clip.presentation', '仅预设流程可使用独立画面');
  if (clip.sceneStyle !== undefined) {
    const replay = clip.sceneStyle === 'replay' && ['vote', 'night'].includes(clip.sceneType);
    const preset = clip.sceneStyle === 'preset' && ['vote', 'execution'].includes(clip.sceneType);
    if (clip.presentation !== 'standalone' || !(replay || preset)) fail('clip.sceneStyle', '演出流程与片段类型不匹配');
  }
  if (clip.blackoutAt !== undefined) {
    const replayVote = clip.sceneStyle === 'replay' && clip.sceneType === 'vote';
    const presetExecution = clip.sceneStyle === 'preset' && clip.sceneType === 'execution';
    if (!replayVote && !presetExecution) fail('clip.blackoutAt', '仅旧投票或处刑流程可设置黑场');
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
  validateResults(clip, assets);
  if (clip.ballots !== undefined) {
    if (clip.sceneType !== 'vote') fail('clip.ballots', '仅投票片段可配置票表');
    list(clip.ballots, 'clip.ballots', 2000);
    for (const ballot of clip.ballots) {
      object(ballot, 'clip.ballot', ['voter', 'target']);
      string(ballot.voter, 'clip.ballot.voter', 200);
      string(ballot.target, 'clip.ballot.target', 200);
    }
  }
  validateSceneText(clip);
}

function validateResults(clip, assets) {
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
      imageReference(result[key], `clip.result.${key}`, assets, '必须引用图片');
    }
  }
}

function validateSceneText(clip) {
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
      if (clip.sceneType === 'night' && clip.sceneStyle === 'replay') {
        for (const side of ['left', 'right']) string(nightTextAt(clip, at, side), `clip.${side}Report`, 20_000);
      }
    }
  }
}

export function validateClip(clip, refs) {
  const { assets, characters, fonts, expressions } = refs;
  object(clip, 'clip', [
    'id', 'kind', ...SCENE_FIELDS, 'scenery', 'reply', 'characterId', 'text', 'rate', 'hold',
    'expressionId', 'cues', 'revealEntries', 'revealTitleStyle', 'opening',
  ]);
  if (clip.sceneType === 'opening' && isSceneClip(clip)) validateOpening(clip, assets, fonts);
  else if (clip.opening !== undefined) fail('clip.opening', '仅开幕可配置布景与说明页');
  validateReveal(clip, refs);
  if (clip.reply !== undefined) validateReply(clip, assets);
  if (clip.scenery !== undefined) validateScenery(clip.scenery, assets);
  if (clip.kind !== undefined && !['speech', 'scene'].includes(clip.kind)) fail('clip.kind', '应为发言或演出');
  if (isSceneClip(clip)) validateScene(clip, assets);
  else if (SCENE_FIELDS.some(key => clip[key] !== undefined)) fail('clip', '发言不能包含演出设置');
  reference(clip.characterId, 'clip.characterId', characters);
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
