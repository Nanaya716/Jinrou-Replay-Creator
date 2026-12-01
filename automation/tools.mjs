import { clipDuration, duration, insertScene, isSceneClip, makeClip, makeLayer, SCENE_TYPES, timeline, uid, validateProject } from '../src/model.js';
import { noteDefinition, noteState, setNoteState } from '../src/notes.js';
import { setRosterState, rosterDefinition, rosterState, ROSTER_STATES } from '../src/roster.js';
import { ensureReplyLayers } from '../src/replies.js';
import { parseSpeechScript } from '../src/script-import.js';
import { autoPortraitFraming, makePortraitExpression, setDefaultPortrait } from '../src/portrait-layout.js';
import { addVillagePlayer, isVillageProject } from '../src/village-kit.js';
import { remapCuePositions } from '../src/speech-edit.js';
import { resolvedLayers } from '../src/rendering/frame-layers.js';
import { exportFrameRange } from '../src/export-range.js';
import { openingDuration, OPENING_LIMITS } from '../src/opening.js';

const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const array = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems });
const string = (maxLength = 200, description) => ({ type: 'string', maxLength, ...(description ? { description } : {}) });
const number = { type: 'number' }, boolean = { type: 'boolean' }, nil = { type: 'null' };
const id = string(120), text = string(20_000);
const page = { offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } };
const oneOf = (...choices) => ({ oneOf: choices });
const afterClipId = oneOf({ ...id, description: 'Insert after this clip ID.' }, { ...nil, description: 'Insert at the beginning. Omit to append.' });
const placement = { afterClipId };
const transform = object({ dx: number, dy: number, scale: number }, ['dx', 'dy', 'scale']);
const cue = object({ at: number, pause: number, expressionId: id }, ['at', 'pause', 'expressionId']);
const result = object({ at: number, text, assetId: id, shot: string(30), rightText: text, rightAssetId: id }, ['at']);
const reveal = object({ characterId: id, job: string(), result: string(), credit: string(), color: string(100), portraitId: id, framing: transform }, ['characterId', 'job', 'result', 'credit']);
const richSpan = object({ start: number, end: number, bold: boolean, italic: boolean, underline: boolean, fontFamily: id, fontSize: number, color: string(100) }, ['start', 'end']);
const requiredObject = fields => object(fields, Object.keys(fields));
const openingBounds = { x: number, y: number, w: number, h: number };
const openingColor = string(100);
const openingTextFields = { id, name: string(), text, ...openingBounds, fontFamily: id, fontSize: number,
  fontWeight: { enum: ['400', '600', '700'] }, lineHeight: number, textAlign: { enum: ['left', 'center', 'right'] },
  verticalAlign: { enum: ['top', 'middle'] }, color: openingColor };
const openingBox = object({ ...openingTextFields, rich: array(richSpan, 20_000),
  heading: requiredObject({ height: number, bodyOffset: number, fontSize: number }) }, Object.keys(openingTextFields));
const opening = requiredObject({
  background: requiredObject({ assetId: id, ...openingBounds, color: openingColor, opacity: number }),
  panel: requiredObject({ ...openingBounds, color: openingColor, opacity: number, radius: number, borderColor: openingColor,
    borderWidth: number, dimColor: openingColor, dimOpacity: number }),
  pages: array(requiredObject({ id, duration: number, boxes: array(openingBox, OPENING_LIMITS.boxes, 1) }), OPENING_LIMITS.pages, 1),
});
const operation = (type, properties, required) => object({ type: { const: type }, ...properties }, ['type', ...required]);

const operations = [
  operation('speech_insert', { ...placement, characterId: id, text }, ['text']),
  operation('speech_update', { clipId: id, changes: object({ characterId: id, text, rate: number, hold: number, expressionId: id, cues: array(cue, 1000) }) }, ['clipId', 'changes']),
  operation('script_insert', { ...placement, text: string(250_000, 'Lines formatted as 角色名：台词 or 旁白：台词.'), defaultCharacterId: id }, ['text']),
  operation('reply_set', { clipId: id, reply: oneOf(nil, object({ reference: string(), speaker: string(), text, portraitId: id, portraitTransform: transform, fadeIn: number, fadeOut: number }, ['speaker', 'text'])) }, ['clipId', 'reply']),
  operation('scene_insert', { ...placement, sceneType: { enum: SCENE_TYPES.map(([type]) => type) } }, ['sceneType']),
  operation('scene_update', { clipId: id, changes: object({ title: string(), text, duration: number, tallyAt: number, blackoutAt: number, executionTarget: string(), tieText: string(), wordingOverride: string(19_800), results: array(result, 1000), ballots: array(object({ voter: string(), target: string() }, ['voter', 'target']), 2000) }) }, ['clipId', 'changes']),
  operation('opening_set', { clipId: id, opening }, ['clipId', 'opening']),
  operation('reveal_set', { clipId: id, entries: array(reveal, 500) }, ['clipId', 'entries']),
  operation('reveal_update', { clipId: id, characterId: id, changes: object({ job: string(), result: string(), credit: string(), color: string(100), portraitId: id, framing: transform }) }, ['clipId', 'characterId', 'changes']),
  operation('note_set', { layerId: id, clipId: id, patch: object({ text, hidden: boolean, rich: array(richSpan, 2000) }) }, ['layerId', 'patch']),
  operation('roster_set', { layerId: id, clipId: id, state: { enum: ['', ...ROSTER_STATES.map(([state]) => state)], description: 'With clipId, an empty state removes that clip’s override.' } }, ['layerId', 'state']),
  operation('portrait_set', { characterId: id, expressionId: id, assetId: id, transform }, ['characterId']),
  operation('character_add', { name: string(), roster: boolean, avatarId: id, deadAvatarId: id }, ['name']),
  operation('expression_add', { characterId: id, assetId: id, name: string(), makeDefault: boolean }, ['characterId', 'assetId']),
];

const tool = (name, description, inputSchema, write = false) => ({ name, description, inputSchema,
  annotations: { readOnlyHint: !write, destructiveHint: write, openWorldHint: false } });

export const replayTools = [
  tool('replay_info', 'Validate the saved replay and return its revision, canvas, duration and record counts.', object()),
  tool('replay_timeline', 'List or search the timeline by speaker, title or dialogue. Returns stable clip IDs and absolute times.', object({ ...page, query: string() })),
  tool('replay_clip', 'Read a single clip. With atSeconds, also inspect the layers shown at that time within the clip.', object({ clipId: id, atSeconds: { type: 'number', minimum: 0 } }, ['clipId'])),
  tool('replay_catalog', 'Find character IDs, their expressions, local asset metadata, layer IDs, or the note state at a clip. Media bytes are omitted.', object({ ...page, kind: { enum: ['characters', 'expressions', 'assets', 'layers', 'notes'] }, characterId: id, clipId: id }, ['kind'])),
  tool('replay_export_range', 'Resolve the selected view to the same frame boundaries used by MP4, AVI and Premiere exports. End frame is exclusive. Both night channels are included by default.', object({ firstClipId: id, lastClipId: id, includeShared: boolean, includeWolves: boolean })),
  tool('replay_edit', 'Validate a batch of edits. apply is false by default. To save atomically, start the server with --write and submit apply:true with the current revision from replay_info.', object({ revision: { type: 'string', pattern: '^[0-9a-f]{64}$' }, apply: boolean, operations: array(oneOf(...operations), 100, 1) }, ['revision', 'operations']), true),
];

function check(value, schema, path) {
  const invalid = () => { throw new Error(`参数 ${path} 不符合工具定义。`); };
  if (schema.oneOf) {
    const rule = schema.oneOf.find(candidate => candidate.properties?.type?.const === value?.type && candidate.properties?.type);
    if (rule) return check(value, rule, path);
    for (const candidate of schema.oneOf) {
      try { check(value, candidate, path); return; } catch { /* Try the next alternative. */ }
    }
    invalid();
  }
  if (Object.hasOwn(schema, 'const') && value !== schema.const || schema.enum && !schema.enum.includes(value)) invalid();
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    for (const key of schema.required) if (!Object.hasOwn(value, key)) throw new Error(`缺少参数 ${path}.${key}。`);
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, key)) throw new Error(`不支持参数 ${path}.${key}。`);
      check(item, schema.properties[key], `${path}.${key}`);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems) invalid();
    value.forEach((item, i) => check(item, schema.items, `${path}[${i}]`));
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (!Number.isFinite(value) || schema.type === 'integer' && !Number.isInteger(value) || value < schema.minimum || value > schema.maximum) invalid();
  } else if (schema.type === 'null') {
    if (value !== null) invalid();
  } else if (schema.type && (typeof value !== schema.type || value.length > schema.maxLength || schema.pattern && !new RegExp(schema.pattern).test(value))) invalid();
}

function find(rows, id, label) {
  const match = rows.find(row => row.id === id);
  if (!match) throw new Error(`${label}不存在：${id}`);
  return match;
}

function insertAt(project, after) {
  if (after === null) return 0;
  if (after === undefined) return project.clips.length;
  return project.clips.indexOf(find(project.clips, after, '锚点片段')) + 1;
}

function applyOperation(project, op) {
  if (op.type === 'speech_insert' || op.type === 'script_insert') {
    const index = insertAt(project, op.afterClipId);
    const clips = op.type === 'speech_insert' ? [makeClip(op.characterId, op.text)] : parseSpeechScript(project, op.text, op.defaultCharacterId);
    if (!clips.length) throw new Error('没有可加入的发言。');
    if (!project.clips.some(clip => !isSceneClip(clip)) && !project.layers.some(layer => ['portrait', 'name', 'subtitle'].includes(layer.type))) {
      project.layers.push(makeLayer('portrait', '', project), makeLayer('name'), makeLayer('subtitle'));
    }
    project.clips.splice(index, 0, ...clips);
    return { clipIds: clips.map(clip => clip.id) };
  }
  if (op.type === 'scene_insert') {
    const index = insertAt(project, op.afterClipId);
    const clip = insertScene(project, project.clips[index - 1]?.id, op.sceneType);
    if (!index && project.clips.length > 1) project.clips.unshift(project.clips.pop());
    return { clipId: clip.id };
  }
  if (op.type === 'note_set' || op.type === 'roster_set') {
    const layer = find(project.layers, op.layerId, '图层');
    if (op.clipId) find(project.clips, op.clipId, '片段');
    if (op.type === 'note_set') {
      if (!noteDefinition(layer) || layer.type !== 'text') throw new Error('请选择文字笔记图层。');
      const patch = op.patch.rich !== undefined && op.patch.text === undefined
        ? { ...op.patch, text: noteState(project, layer, op.clipId).text } : op.patch;
      setNoteState(project, layer, op.clipId || '', patch);
    } else {
      if (!rosterDefinition(project, layer)) throw new Error('请选择生存名单图层。');
      if (!op.state && !op.clipId) throw new Error('请选择要清除状态覆盖的片段。');
      setRosterState(project, layer, op.clipId || '', op.state);
    }
    return { layerId: layer.id, clipId: op.clipId || null };
  }
  if (op.type === 'character_add') {
    if (op.roster || op.avatarId || op.deadAvatarId) {
      if (!isVillageProject(project)) throw new Error('请先在软件中设置讨论布景，再添加名单头像。');
      const layer = addVillagePlayer(project, { name: op.name, aliveId: op.avatarId, deadId: op.deadAvatarId });
      return { characterId: layer.roster.characterId, layerId: layer.id };
    }
    const characterId = uid();
    project.characters.push({ id: characterId, name: op.name.trim(), portraitId: '', nameplateId: '', expressions: [] });
    return { characterId };
  }
  if (op.type === 'expression_add') {
    const person = find(project.characters, op.characterId, '角色');
    const expression = makePortraitExpression(project, op.assetId, op.name?.trim());
    person.expressions.push(expression);
    if (op.makeDefault || !person.portraitId) {
      person.portraitId = expression.assetId;
      person.defaultExpressionId = expression.id;
    }
    return { characterId: person.id, expressionId: expression.id };
  }
  if (op.type === 'portrait_set') {
    const person = find(project.characters, op.characterId, '角色');
    if (!Object.hasOwn(op, 'assetId') && !op.transform) throw new Error('请选择立绘素材或调整位置。');
    if (op.assetId && find(project.assets, op.assetId, '素材').type !== 'image') throw new Error('立绘须引用图片。');
    if (op.expressionId) {
      const expression = find(person.expressions, op.expressionId, '表情');
      if (op.assetId !== undefined) {
        expression.assetId = op.assetId;
        expression.framing = autoPortraitFraming(project);
        if (person.defaultExpressionId === expression.id) person.portraitId = op.assetId;
      }
      if (op.transform) Object.assign(expression, op.transform);
    } else {
      if (op.assetId !== undefined) setDefaultPortrait(project, person, op.assetId);
      if (op.transform) person.portraitTransform = op.transform;
    }
    return { characterId: person.id };
  }
  const clip = find(project.clips, op.clipId, '片段');
  if (op.type === 'speech_update' || op.type === 'reply_set') {
    if (isSceneClip(clip)) throw new Error('请选择发言片段。');
    if (op.type === 'reply_set') {
      if (op.reply === null) delete clip.reply;
      else { clip.reply = op.reply; ensureReplyLayers(project); }
    } else {
      const next = op.changes;
      if (!next.cues && next.text !== undefined) clip.cues = remapCuePositions(clip.text, next.text, clip.cues);
      if (next.characterId !== undefined && next.characterId !== clip.characterId) {
        clip.expressionId = '';
        for (const cue of clip.cues) cue.expressionId = '';
      }
      Object.assign(clip, next);
    }
  } else {
    if (!isSceneClip(clip)) throw new Error('请选择演出片段。');
    if (op.type === 'scene_update') {
      if (clip.sceneType === 'reveal' && Object.keys(op.changes).some(key => key !== 'title')) throw new Error('身份揭晓的内容与时长由名单决定，请用 reveal_set 或 reveal_update。');
      if (clip.opening && Object.keys(op.changes).some(key => key !== 'title')) throw new Error('用 opening_set 修改开幕页及其时长。');
      Object.assign(clip, op.changes);
    } else if (op.type === 'opening_set') {
      if (!clip.opening) throw new Error('请选择开幕说明片段。');
      clip.opening = op.opening;
      clip.duration = openingDuration(clip.opening);
    }
    else {
      if (clip.sceneType !== 'reveal') throw new Error('请选择身份揭晓片段。');
      if (op.type === 'reveal_set') clip.revealEntries = op.entries;
      else {
        const row = clip.revealEntries.find(row => row.characterId === op.characterId);
        if (!row) throw new Error('该角色不在此揭晓名单。');
        Object.assign(row, op.changes);
      }
      clip.duration = clipDuration(clip);
    }
  }
  return { clipId: clip.id };
}

const paginate = (rows, { offset = 0, limit = 30 }) => ({ total: rows.length, offset, items: rows.slice(offset, offset + limit) });

export async function callReplayTool(file, name, args = {}) {
  const spec = replayTools.find(item => item.name === name);
  if (!spec) throw new Error(`未知工具：${name}`);
  check(args, spec.inputSchema, 'arguments');
  const { project, revision, mode } = await file.read();
  if (name === 'replay_info') return { revision, file: file.name, writable: file.writable, title: project.title, width: project.width,
    height: project.height, fps: project.fps, seconds: duration(project), clips: project.clips.length, characters: project.characters.length, assets: project.assets.length };
  if (name === 'replay_timeline') {
    const names = new Map(project.characters.map(person => [person.id, person.name]));
    const query = (args.query ?? '').trim().toLocaleLowerCase();
    const rows = timeline(project).flatMap(({ clip, start, end }, i) => {
      const speaker = names.get(clip.characterId) || '', copy = clip.title || clip.text;
      if (query && ![speaker, clip.title, clip.text].some(value => value?.toLocaleLowerCase().includes(query))) return [];
      return [{ index: i + 1, id: clip.id, kind: clip.sceneType || 'speech', start, end, speaker, summary: copy.replace(/\s+/gu, ' ').slice(0, 120) }];
    });
    return { revision, ...paginate(rows, args) };
  }
  if (name === 'replay_clip') {
    const { clip, start, end } = timeline(project).find(row => row.clip.id === args.clipId) || {};
    if (!clip) throw new Error('片段不存在。');
    const response = { revision, clip, start, end };
    if (args.atSeconds !== undefined) {
      if (args.atSeconds >= end - start) throw new Error('预览时间必须早于片段结束。');
      response.visibleLayers = resolvedLayers(project, start + args.atSeconds).map(({ id, name, type, text, assetId, opacity, x, y, w, h }) => ({ id, name, type, text, assetId, opacity, x, y, w, h }));
    }
    return response;
  }
  if (name === 'replay_catalog') {
    if (args.clipId) find(project.clips, args.clipId, '片段');
    let rows;
    if (args.kind === 'assets') rows = project.assets.map(({ id, name, type, src }) => ({ id, name, type, embedded: src.startsWith('data:') }));
    else if (args.kind === 'characters') rows = project.characters.map(({ id, name, portraitId, defaultExpressionId, portraitTransform, expressions }) => ({ id, name, portraitId, defaultExpressionId, portraitTransform, expressions: expressions.length }));
    else if (args.kind === 'expressions') rows = find(project.characters, args.characterId, '角色').expressions;
    else if (args.kind === 'notes') rows = project.layers.filter(layer => layer.type === 'text' && noteDefinition(layer)).map(layer => ({ id: layer.id, name: layer.name, ...noteState(project, layer, args.clipId) }));
    else rows = project.layers.map(layer => {
      const { id, name, type, clipId, assetId, hidden } = layer, roster = rosterDefinition(project, layer);
      return { id, name, type, clipId, assetId, hidden, ...(roster ? { roster: { characterId: roster.characterId, state: rosterState(project, layer, args.clipId) } } : {}) };
    });
    return { revision, ...paginate(rows, args) };
  }
  if (name === 'replay_export_range') return { revision, fps: project.fps, ...exportFrameRange(project, args) };
  if (args.revision !== revision) throw new Error('工程已发生变化，请重新读取后再修改。');
  if (args.apply && !file.writable) throw new Error('当前会话为只读。用 --write 启动后才可保存。');
  const changes = args.operations.map((operation, index) => {
    try { return { type: operation.type, ...applyOperation(project, operation) }; }
    catch (error) { throw new Error(`第 ${index + 1} 项：${error.message}`); }
  });
  validateProject(project);
  return { revision: args.apply ? await file.save(project, revision, mode) : revision, applied: args.apply === true,
    clips: project.clips.length, seconds: duration(project), changes };
}
