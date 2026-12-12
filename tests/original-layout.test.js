import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { blank, clip, compile, person } from '../studio/engine.js';
import { newSeason } from '../studio/cast.js';
import { defaultSkin, defaultDay, defaultNight, templateDigest } from '../studio/default-skin.js';
import { refreshPoses, shotAt, stageFor } from '../studio/classic-stage.js';
import { replaceSkin, skinFromPsd, skinFromProject } from '../studio/skin.js';
import { resolvedLayers } from '../src/render.js';
import { fromLegacy } from '../studio/importer.js';
import { mediaPaths } from '../studio/archive.js';
import { createHash } from 'node:crypto';

function scene(p, e, frameNumber = 0, full = true) {
  const shot = shotAt(p, e, frameNumber, full);
  return resolvedLayers(shot.stage, shot.time, shot.fullCaptionId, shot.frame);
}
const layer = (list, name) => list.find(l => l.name === name);
const bounds = l => [l.x, l.y, l.w, l.h];

test('空村第一次发言即使用原木框、姓名签和全宽台词，时间线不插入演示内容', () => {
  const p = blank();
  assert.equal(p.clips.length, 0);
  assert.equal(p.cast.length, 0);
  const a = person('甲');
  p.cast = [a];
  p.clips = [clip('say', { speaker: a.id, text: '早安。' })];
  const [e] = compile(p).entries;
  const list = scene(p, e);
  assert.deepEqual(bounds(layer(list, '全宽发言')), [40, 835, 1840, 211]);
  assert.deepEqual(bounds(layer(list, '记录板')), [862, 0, 1800, 816]);
  assert.equal(layer(list, '全宽发言').fontFamily, 'wenkai');
  assert.equal(layer(list, '全宽发言').subtitleReveal, 'wipe');
  assert.deepEqual(bounds(layer(list, '发言框')), [0, 808, 1920, 272]);
  assert.equal(layer(list, '姓名').text, '甲');
  assert.equal(layer(list, '存活人数').text, '1');
  assert.equal(layer(list, '背景').assetId, defaultSkin.assets.find(a => a.src === defaultDay).id);
  assert.equal(scene(p, e, 1, false).find(l => l.type === 'subtitle').revealPosition, 0.4);
});
test('原 PSD 文件指纹与模板一致，复制或改名后仍识别为同一个原版版式', async () => {
  const bytes = await readFile(new URL('../templates/人狼演出模板.psd', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), templateDigest);
  const skin = await skinFromPsd({ bundledTemplate: true });
  assert.deepEqual(skin, skinFromProject(defaultSkin));
});
test('频道使用原面板变体，引用卡及判定记录按所选视点显示', () => {
  const p = blank(),
    a = person('先手'),
    b = person('后手');
  a.avatar = 'assets/a.png';
  a.portrait = 'assets/body.png';
  b.avatar = 'assets/b.png';
  p.cast = [a, b];
  p.clips = [
    clip('night', { day: 1 }),
    clip('say', { speaker: a.id, channel: 'wolf', text: '私密', claim: '占卜师', result: '后手●' }),
    clip('say', { speaker: b.id, channel: 'shared', text: '密谈' }),
    clip('day', { day: 2 }),
  ];
  p.clips.push(clip('say', { speaker: b.id, text: '我看到过。', ref: p.clips[1].id }));
  const all = compile(p).entries;
  const frame = defaultSkin.layers.find(l => l.name === '发言框');
  assert.equal(layer(scene(p, all[1]), '发言框').assetId, frame.channelArt.wolves);
  assert.equal(layer(scene(p, all[2]), '发言框').assetId, frame.channelArt.shared);
  assert.equal(layer(scene(p, all[2]), '背景').assetId, defaultSkin.assets.find(a => a.src === defaultNight).id);
  const visible = scene(p, all.at(-1));
  assert.equal(layer(visible, '发言框').assetId, frame.assetId);
  assert.deepEqual(bounds(layer(visible, '引用框')), [862, 508, 1058, 308]);
  assert.equal(layer(visible, '引文').text, '私密');
  assert.match(layer(visible, '公开记录').text, /后手●/);
  const publicFrame = scene(p, compile(p, 'public').entries.at(-1));
  assert.ok(!layer(publicFrame, '引文'));
  assert.equal(layer(publicFrame, '公开记录').text, '');
});
test('模板重置、复用阵容及独立差分取景不带走剧本或改写原图层', () => {
  const p = blank(),
    a = person('青');
  a.portrait = 'assets/p.png';
  a.avatar = 'assets/s.png';
  a.exited = 'assets/dead.png';
  a.role = '人狼';
  a.faces = [
    {
      id: 'sad',
      src: 'assets/sad.png',
      name: '困惑',
      originalPose: { dx: 37, dy: 0, scale: 1, framing: { top: 0.08 } },
    },
  ];
  p.cast = [a];
  p.clips = [clip('say', { speaker: a.id, text: '原文', face: 'sad' })];
  replaceSkin(p);
  const [e] = compile(p).entries;
  const initial = layer(scene(p, e), '当前发言人').x;
  a.faces[0].frame = { zoom: 1, offsetX: 60, offsetY: 0 };
  refreshPoses(p, e);
  assert.equal(layer(scene(p, e), '当前发言人').x, initial + 60);
  assert(mediaPaths(p).includes(a.exited));
  const other = newSeason(p, '后续');
  assert.equal(other.cast[0].role, '');
  assert.deepEqual(other.clips, []);
  assert.equal(other.cast[0].faces[0].originalPose.dx, 37);
  assert.equal(
    other.skin.layers.some(l => l.roster || l.clipId),
    false
  );
  assert.equal(
    other.skin.layers.some(l => l.note?.changes.length),
    false
  );
});
test('旧工程还原带原生录制位置、富文本笔记、退场状态及引用立绘；后文改稿不改前文', () => {
  const src = structuredClone(defaultSkin);
  const a = { id: 'a', name: '秋', expressions: [], portraitId: '', nameplateId: '' };
  src.characters.push(a);
  const portrait = src.assets[0].id;
  const writer = (id, text) => ({ id, text, characterId: 'a', rate: 12, hold: 2, expressionId: '', cues: [] });
  src.clips = [writer('1', '占卜师CO，乙○。'), writer('2', '占卜师CO，丙○。')];
  src.clips[1].reply = { speaker: '秋', text: '小引文', portraitId: portrait };
  const note = src.layers.find(l => l.name === '公开记录');
  note.note.changes = [
    { clipId: '1', text: '手工编排', rich: [{ start: 0, end: 2, bold: true, color: '#123456' }] },
    { clipId: '2', text: '追加手工' },
  ];
  const p = fromLegacy(src);
  p.clips[1].result = '丁●';
  const entries = compile(p).entries;
  const first = layer(scene(p, entries[0]), '公开记录');
  assert.equal(first.text, '手工编排');
  assert.equal(first.rich[0].color, '#123456');
  assert.match(layer(scene(p, entries[1]), '公开记录').text, /丁●/);
  assert.equal(layer(scene(p, entries[1]), '引用立绘').assetId, portrait);
  assert.equal(stageFor(p, entries[0]).width, 1920);
});

test('默认人数下保持原式侧栏不切片，取景中心与原模板相同', () => {
  const p = blank();
  p.cast = Array.from({ length: 15 }, (_, i) => ({
    ...person('人' + i),
    avatar: 'assets/' + i + '.png',
    portrait: 'assets/pose-' + i + '.png',
  }));
  p.clips = [clip('say', { text: '早。', speaker: p.cast[0].id })];
  const entry = compile(p).entries[0],
    first = scene(p, entry);
  assert.equal(layer(first, '当前发言人').x, 193);
  assert.equal(layer(first, '左边栏').slice, undefined);
  assert.equal(layer(first, '存活人数').x, defaultSkin.layers.find(l => l.name === '存活人数').x);
  assert(first.findIndex(l => l.name === '名单标题') > first.findIndex(l => l.name === '人14'));
  replaceSkin(p);
  const restored = scene(p, compile(p).entries[0]);
  assert.deepEqual(
    restored.map(l => [l.name, l.x, l.y, l.w, l.h, l.text]),
    first.map(l => [l.name, l.x, l.y, l.w, l.h, l.text])
  );
});
