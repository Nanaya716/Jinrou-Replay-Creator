import { NIGHT_PARTS } from '../night.js';
import { supportsSlice } from '../nine-slice.js';
import { FLOW_PARTS, FLOW_STAGES, MAX_SECONDS, SCRIPT_AUDIO_TRACKS, isSceneClip, layerTypes, mediaTypes, supportsVoteLayer } from '../project-format.js';
import { ROSTER_STATES } from '../roster.js';
import { color, fail, imageReference, validateBounds, knownFont, identifier, list, name, number, object, reference, string, validateRich } from './fields.js';

const LAYER_FIELDS = [
  'id', 'name', 'type', 'assetId', 'text', 'psdTextFrames', 'psdFontName',
  'replyText', 'replyPart', 'sceneText', 'scenePortrait', 'sceneBackground', 'sceneryBase', 'channelArt',
  'psdStagePart', 'voteTable', 'voteHighlight', 'grayscale', 'imageAlign', 'nightPart', 'x',
  'y', 'w', 'h', 'fontSize', 'fontFamily', 'fontWeight', 'fontStyle',
  'letterSpacing', 'lineHeight', 'paragraphSpacing', 'textScaleX', 'textFit', 'strokeWidth', 'strokeColor',
  'textAlign', 'subtitleReveal', 'color', 'background', 'opacity', 'hidden', 'clipId',
  'start', 'end', 'crop', 'slice', 'keyframes', 'chromaKey', 'volume',
  'audioTrack', 'audioEdit', 'roster', 'rosterCount', 'note', 'rich',
];

function validateAudioEdit(layer, path, clipIds, clips) {
  if (layer.type !== 'audio') fail(path, '剪辑、声音渐变与曲名仅适用于音频');
  const edit = layer.audioEdit;
  object(edit, path, ['trim', 'fadeIn', 'fadeOut', 'caption', 'throughNight', 'endBeforeDay', 'stopAtDaybreak']);
  if (edit.stopAtDaybreak !== undefined && (edit.stopAtDaybreak !== true || layer.audioTrack !== 'bgm' || !edit.trim || edit.throughNight)) {
    fail(`${path}.stopAtDaybreak`, '到白天时结束适用于有音频选区的 BGM');
  }
  if (edit.throughNight !== undefined && (edit.throughNight !== true || layer.audioTrack !== 'bgm' || !edit.trim ||
      !(isSceneClip(clips.get(layer.clipId)) && clips.get(layer.clipId).sceneType === 'night'))) {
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

export function validateLayer(layer, path, refs, clipIds = refs.clips) {
  const { assets, fonts, clips, project } = refs;
  object(layer, path, LAYER_FIELDS);
  validateRich(layer.rich, path, layer.text, fonts);
  identifier(layer.id, `${path}.id`);
  name(layer.name, `${path}.name`);
  if (!layerTypes.includes(layer.type)) fail(`${path}.type`, '是不支持的图层类型');
  if (layer.audioTrack !== undefined) {
    const knownTrack = typeof layer.audioTrack === 'string' && Object.hasOwn(SCRIPT_AUDIO_TRACKS, layer.audioTrack);
    if (layer.type !== 'audio' || !knownTrack) fail(`${path}.audioTrack`, '仅音频图层可加入 BGM 或音效轨道');
  }
  if (layer.audioEdit !== undefined) validateAudioEdit(layer, `${path}.audioEdit`, clipIds, clips);
  if (layer.psdStagePart !== undefined) {
    const clip = clips.get(layer.clipId);
    const expectedType = ['title', 'body', 'table'].includes(layer.psdStagePart) ? 'text' : 'image';
    if (!FLOW_PARTS.includes(layer.psdStagePart) || !FLOW_STAGES.includes(clip?.sceneType)
        || layer.type !== expectedType || layer.roster || layer.note || layer.replyPart) {
      fail(`${path}.psdStagePart`, 'PSD流程组件须绑定对应演出片段');
    }
  }
  validateBounds(layer, path);
  if (layer.assetId !== undefined) {
    reference(layer.assetId, `${path}.assetId`, assets);
    if (layer.assetId && mediaTypes.includes(layer.type) && assets.get(layer.assetId).type !== layer.type) {
      fail(`${path}.assetId`, '素材类型与图层不匹配');
    }
  }
  if (layer.text !== undefined) string(layer.text, `${path}.text`, 20_000);
  validatePsdText(layer, path, assets);
  validateSceneBindings(layer, path, assets);
  validateAppearance(layer, path, fonts);
  validateRoster(layer, path, refs, clipIds);
  if (layer.clipId !== undefined) reference(layer.clipId, `${path}.clipId`, clipIds);
  for (const key of ['start', 'end']) if (layer[key] !== undefined) number(layer[key], `${path}.${key}`, 0, MAX_SECONDS);
  if (layer.end !== undefined && layer.end <= (layer.start || 0)) fail(`${path}.end`, '应晚于图层开始时间');
  if (layer.note !== undefined) validateNote(layer, path, clipIds, fonts);
  validateImageGeometry(layer, path, project);
}

function validatePsdText(layer, path, assets) {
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
      imageReference(frame.assetId, key, assets, '字形必须引用图片', false);
      for (const field of ['x', 'y']) number(frame[field], key, -65_536, 65_536);
      for (const field of ['w', 'h']) number(frame[field], key, Number.EPSILON, 65_536);
    }
  }
}

function validateSceneBindings(layer, path, assets) {
  const hasRosterOrNote = layer.roster || layer.rosterCount || layer.note;
  const hasSceneRole = layer.sceneText || layer.scenePortrait || layer.sceneBackground || layer.nightPart;
  if (layer.replyText !== undefined && (layer.replyText !== true || layer.type !== 'text' || hasSceneRole || layer.voteTable || layer.rosterCount || layer.note)) {
    fail(`${path}.replyText`, '仅普通文字可绑定发言回复');
  }
  if (layer.replyPart !== undefined) {
    const type = { panel: 'image', name: 'text', body: 'text', portrait: 'image' }[layer.replyPart];
    if (!type || layer.type !== type || layer.replyText || hasSceneRole || layer.sceneryBase || layer.voteTable || hasRosterOrNote) {
      fail(`${path}.replyPart`, '引用组件须为对应的普通文字或图片');
    }
  }
  if (layer.sceneText !== undefined && (layer.type !== 'text' || !['title', 'body', 'votePrompt', 'voteTable', 'voteBlackout'].includes(layer.sceneText))) {
    fail(`${path}.sceneText`, '仅文字可绑定演出标题或记录');
  }
  if (layer.voteTable !== undefined && (layer.voteTable !== true || layer.type !== 'text')) {
    fail(`${path}.voteTable`, '仅文字可绘制逐人投票表');
  }
  if (layer.voteHighlight !== undefined) {
    if (!layer.voteTable) fail(`${path}.voteHighlight`, '须为逐人投票表');
    string(layer.voteHighlight, `${path}.voteHighlight`, 200);
  }
  if (layer.grayscale !== undefined && (layer.grayscale !== true || !['image', 'video', 'portrait'].includes(layer.type))) {
    fail(`${path}.grayscale`, '仅图片、视频或立绘可显示灰阶');
  }
  if (layer.imageAlign !== undefined && (layer.imageAlign !== 'bottom' || !['image', 'portrait'].includes(layer.type))) {
    fail(`${path}.imageAlign`, '仅图片或立绘可底部对齐');
  }
  if (layer.scenePortrait !== undefined && (layer.scenePortrait !== true || layer.type !== 'image' || layer.roster || layer.rosterCount)) {
    fail(`${path}.scenePortrait`, '仅普通图片可绑定公布图片');
  }
  if (layer.sceneBackground !== undefined && (layer.sceneBackground !== true || !['text', 'image'].includes(layer.type) || layer.sceneText || layer.scenePortrait || hasRosterOrNote)) {
    fail(`${path}.sceneBackground`, '仅普通图片或文字底板可作为本段背景');
  }
  if (layer.sceneryBase !== undefined && (layer.sceneryBase !== true || layer.type !== 'image' || layer.clipId || hasSceneRole || hasRosterOrNote)) {
    fail(`${path}.sceneryBase`, '仅全局普通图片可承接布景切换');
  }
  if (layer.channelArt !== undefined) {
    const key = `${path}.channelArt`;
    if (layer.type !== 'image' || !layer.assetId || layer.clipId || layer.sceneryBase || hasRosterOrNote || layer.replyPart) {
      fail(key, '频道外观须为全局讨论装饰图片');
    }
    object(layer.channelArt, key, ['shared', 'wolves']);
    for (const [channel, id] of Object.entries(layer.channelArt)) {
      reference(id, `${key}.${channel}`, assets, false);
      if (assets.get(id).type !== 'image') fail(key, '频道外观须引用图片');
    }
  }
  if (layer.nightPart !== undefined) {
    const isText = ['body', 'leftText', 'rightText'].includes(layer.nightPart);
    const isBackdrop = ['base', 'moon', 'line'].includes(layer.nightPart);
    const types = isBackdrop ? ['text', 'image'] : [isText ? 'text' : 'image'];
    const conflictingText = layer.sceneText && !(layer.nightPart === 'body' && layer.sceneText === 'body');
    if (!NIGHT_PARTS.includes(layer.nightPart) || !types.includes(layer.type)
        || hasRosterOrNote || layer.scenePortrait || conflictingText) fail(`${path}.nightPart`, '须为夜晚镜头中的普通文字或图片');
  }
}

function validateAppearance(layer, path, fonts) {
  if (layer.fontSize !== undefined) number(layer.fontSize, `${path}.fontSize`, 6, 600);
  if (layer.textFit !== undefined && (layer.textFit !== 'shrink' || !['text', 'name'].includes(layer.type))) {
    fail(`${path}.textFit`, '仅文字或姓名可在框内自动缩小');
  }
  if (layer.fontFamily !== undefined && !knownFont(layer.fontFamily, fonts)) fail(`${path}.fontFamily`, '字体无效');
  if (layer.paragraphSpacing !== undefined) {
    if (layer.type !== 'text') fail(path, '段后距适用于文字框');
    number(layer.paragraphSpacing, path, 0, 1200);
  }
  if (layer.letterSpacing !== undefined) number(layer.letterSpacing, `${path}.letterSpacing`, -30, 100);
  if (layer.lineHeight !== undefined) number(layer.lineHeight, `${path}.lineHeight`, 1, 1200);
  if (layer.textScaleX !== undefined) number(layer.textScaleX, `${path}.textScaleX`, 0.1, 10);
  if (layer.strokeWidth !== undefined) number(layer.strokeWidth, `${path}.strokeWidth`, 0, 30);
  if (layer.strokeColor !== undefined) color(layer.strokeColor, `${path}.strokeColor`);
  if (layer.fontWeight !== undefined && !['400', '600', '700'].includes(layer.fontWeight)) {
    fail(`${path}.fontWeight`, '应为 400、600 或 700');
  }
  if (layer.fontStyle !== undefined && !['normal', 'italic'].includes(layer.fontStyle)) {
    fail(`${path}.fontStyle`, '应为 normal 或 italic');
  }
  if (layer.textAlign !== undefined && !['left', 'center', 'right'].includes(layer.textAlign)) {
    fail(`${path}.textAlign`, '应为 left、center 或 right');
  }
  if (layer.subtitleReveal !== undefined && (layer.type !== 'subtitle' || !['wipe', 'typewriter'].includes(layer.subtitleReveal))) {
    fail(`${path}.subtitleReveal`, '字幕出现方式应为 wipe 或 typewriter');
  }
  for (const key of ['color', 'background']) if (layer[key] !== undefined) color(layer[key], `${path}.${key}`);
  for (const key of ['opacity', 'chromaKey', 'volume']) if (layer[key] !== undefined) number(layer[key], `${path}.${key}`, 0, 1);
  if (layer.hidden !== undefined && typeof layer.hidden !== 'boolean') fail(`${path}.hidden`, '应为布尔值');
}

function validateRoster(layer, path, { assets, characters }, clipIds) {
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
        imageReference(item.assetId, `${countPath}.images.assetId`, assets, '必须引用图片');
      }
    } else fail(countPath, '仅文字或独立人数图片可绑定生存人数');
  }
  if (layer.roster !== undefined && layer.roster !== false) {
    if (layer.type !== 'image') fail(`${path}.roster`, '仅图片可配置玩家头像');
    object(layer.roster, `${path}.roster`, ['alive', 'executed', 'killed', 'initial', 'changes', 'characterId']);
    if (layer.roster.characterId !== undefined) reference(layer.roster.characterId, `${path}.roster.characterId`, characters);
    const states = ROSTER_STATES.map(([state]) => state);
    for (const state of states) {
      imageReference(layer.roster[state], `${path}.roster.${state}`, assets, '必须引用图片');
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
}

function validateNote(layer, path, clipIds, fonts) {
  object(layer.note, `${path}.note`, ['groupId', 'part', 'changes']);
  identifier(layer.note.groupId, `${path}.note.groupId`);
  if (!['title', 'body', 'decoration'].includes(layer.note.part)) fail(`${path}.note.part`, '应为标题、正文或装饰');
  if (layer.note.part !== 'decoration' && layer.type !== 'text') fail(`${path}.note.part`, '笔记标题与正文必须为文字');
  list(layer.note.changes, `${path}.note.changes`, 2000);
  const changed = new Set();
  for (const change of layer.note.changes) {
    object(change, `${path}.note.change`, ['clipId', 'text', 'hidden', 'rich']);
    validateRich(change.rich, path, change.text, fonts);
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

function validateImageGeometry(layer, path, project) {
  if (layer.crop !== undefined) {
    object(layer.crop, `${path}.crop`, ['left', 'right', 'top', 'bottom']);
    for (const key of ['left', 'right', 'top', 'bottom']) number(layer.crop[key], `${path}.crop.${key}`, 0, 99);
    if (layer.crop.left + layer.crop.right >= 100 || layer.crop.top + layer.crop.bottom >= 100) {
      fail(`${path}.crop`, '裁剪后必须保留可见区域');
    }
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
      validateBounds(keyframe, path + '.keyframes');
    }
  }
}

export function validateLayerClip(layer, clip) {
  if (layer.sceneText !== undefined && !isSceneClip(clip)) fail('layer.sceneText', '须绑定演出片段');
  if (['votePrompt', 'voteTable', 'voteBlackout'].includes(layer.sceneText) && !supportsVoteLayer(clip, layer.sceneText)) {
    fail('layer.sceneText', '须绑定相应投票或处刑流程');
  }
  if (layer.scenePortrait !== undefined && !isSceneClip(clip)) fail('layer.scenePortrait', '须绑定演出片段');
  if (layer.sceneBackground !== undefined && clip?.presentation !== 'standalone') fail('layer.sceneBackground', '须绑定独立演出片段');
  if (layer.nightPart !== undefined && !(clip?.sceneType === 'night' && clip.sceneStyle === 'replay')) {
    fail('layer.nightPart', '须绑定参考夜晚流程');
  }
}

export function validateAudioCaptionBox(box, fonts) {
  object(box, 'audioCaptionBox', ['x', 'y', 'w', 'h', 'style']);
  for (const key of ['w', 'h']) number(box[key], `audioCaptionBox.${key}`, 0.01, 1);
  for (const [key, size] of [['x', 'w'], ['y', 'h']]) number(box[key], `audioCaptionBox.${key}`, 0, 1 - box[size] + 1e-9);
  if (box.style === undefined) return;
  const style = box.style, path = 'audioCaptionBox.style';
  const ranges = { fontSize: [6, 600], letterSpacing: [-30, 100], opacity: [0, 1], strokeWidth: [0, 30] };
  const choices = {
    fontWeight: ['400', '600', '700'],
    fontStyle: ['normal', 'italic'],
    textAlign: ['left', 'center', 'right'],
    verticalAlign: ['top', 'middle', 'bottom'],
  };
  object(style, path, ['fontFamily', 'color', 'strokeColor', 'fitToBox', ...Object.keys(ranges), ...Object.keys(choices)]);
  for (const [key, [min, max]] of Object.entries(ranges)) if (style[key] !== undefined) number(style[key], `${path}.${key}`, min, max);
  for (const [key, values] of Object.entries(choices)) {
    if (style[key] !== undefined && !values.includes(style[key])) fail(`${path}.${key}`, '样式选项无效');
  }
  if (style.fontFamily !== undefined) {
    identifier(style.fontFamily, `${path}.fontFamily`);
    if (!knownFont(style.fontFamily, fonts)) fail(`${path}.fontFamily`, '字体不存在');
  }
  for (const key of ['color', 'strokeColor']) if (style[key] !== undefined) color(style[key], `${path}.${key}`);
  if (style.fitToBox !== undefined && typeof style.fitToBox !== 'boolean') fail(`${path}.fitToBox`, '应为布尔值');
}
