import assert from 'node:assert/strict';
import test from 'node:test';
import { makeOpening, openingDuration } from '../src/opening.js';
import { revealDuration, revealStillTime } from '../src/reveal.js';
import { resolvedLayers } from '../src/rendering/frame-layers.js';
import { classicScene, sceneTime } from '../studio/classic-scenes.js';

const member = (id, name, extra) => ({
  id,
  name,
  role: '',
  ending: '',
  credit: '',
  portrait: `assets/${id}.png`,
  avatar: '',
  ...extra,
});
const importedMember = (id, name, extra) => {
  const result = member(id, name, extra);
  return { ...result, classicSceneState: { ...result } };
};
const legacy = (sceneType, details) => ({
  id: 'legacy',
  kind: 'scene',
  sceneType,
  characterId: '',
  expressionId: '',
  rate: 16,
  hold: 2,
  text: '',
  title: '',
  cues: [],
  results: [],
  presentation: 'standalone',
  duration: 5,
  ...details,
});
const entry = (clip, extras) => ({
  clip,
  day: 2,
  start: 0,
  end: Math.ceil((clip.duration || 5) * 30),
  dead: [],
  ...extras,
});
const stageFor = (cast, clips = []) => ({
  width: 1920,
  height: 1080,
  fps: 30,
  clips,
  layers: [],
  characters: cast.map(c => ({ id: c.id, name: c.name, portraitId: c.id })),
  assets: cast.map(c => ({ id: c.id, src: c.portrait, type: 'image' })),
});
const imported = (type, original, fields = {}) => {
  const current = {
    id: original.id,
    type,
    title: original.title || undefined,
    text: original.text,
    duration: original.duration,
    ...fields,
  };
  return { ...current, classicScene: original, classicSceneState: structuredClone(current) };
};
const render = (stage, clip, seconds) => resolvedLayers({ ...stage, clips: [clip] }, seconds);

test('the renderer uses authored scene times and layers on unchanged day, night and finale cards', () => {
  const examples = [
    ['day', legacy('day', { text: '第2天的白天到来了。', duration: 2.8 }), { day: 2 }],
    [
      'night',
      legacy('night', {
        text: '第2天的夜晚到来了。',
        results: [{ at: 3, shot: 'black', text: '' }],
        sceneStyle: 'replay',
      }),
      { day: 2 },
    ],
    ['title', legacy('day', { title: '人狼胜利', text: '人狼向下一个村庄前进了。' }), {}],
  ];
  const stage = stageFor([]),
    project = { cast: [] };
  for (const [type, original, fields] of examples) {
    const compiled = entry(imported(type, original, fields));
    const converted = classicScene(project, compiled, stage);
    assert.deepEqual(converted, original);
    for (let frame = 0; frame < compiled.end; frame++) {
      const seconds = frame / 30;
      assert.equal(sceneTime(converted, seconds, compiled), seconds);
      assert.deepEqual(render(stage, converted, seconds), render(stage, original, seconds));
    }
  }
  const [, original, fields] = examples[1];
  const compiled = entry({ ...imported('night', original, fields), day: 3, duration: 10 }, { day: 3 });
  const converted = classicScene(project, compiled, stage);
  assert.equal(converted.text, '第3天的夜晚到来了。');
  assert.deepEqual(converted.results, [{ at: 6, shot: 'black', text: '' }]);
  assert.equal(render(stage, converted, 7).length, 1);
});

test('vote edits preserve the old prompt and table phases and use current names and counts', () => {
  const cast = [importedMember('a', '甲'), importedMember('b', '乙'), importedMember('c', '丙')];
  const project = { cast };
  const stage = stageFor(cast);
  const original = legacy('vote', {
    sceneStyle: 'preset',
    text: '请投票。',
    title: '投票结果',
    tallyAt: 3.2,
    duration: 8.8,
    tieText: '2次平票',
    executionTarget: '',
    ballots: [
      { voter: '甲', target: '乙' },
      { voter: '乙', target: '甲' },
    ],
  });
  const clip = imported('vote', original, {
    text: '请投票。\n2次平票',
    ballots: [
      { voter: 'a', target: 'b' },
      { voter: 'b', target: 'a' },
    ],
  });
  const compiled = entry(clip);
  assert.deepEqual(classicScene(project, compiled, stage), original);
  cast[0].name = '甲一';
  let converted = classicScene(project, compiled, stage);
  assert.equal(converted.ballots[0].voter, '甲一');
  assert.equal(converted.ballots[1].target, '甲一');
  assert.equal(render(stage, converted, 1.4).find(layer => layer.sceneText === 'body').text, '请投票。');
  let table = render(stage, converted, sceneTime(converted, 0, compiled, true)).find(layer => layer.voteTable);
  assert.equal(table.text, '甲一\t1票\t→ 乙\n乙\t1票\t→ 甲一');
  assert.equal(table.voteTieText, '2次平票');
  clip.ballots.push({ voter: 'c', target: 'a' });
  clip.text = '重新投票。';
  converted = classicScene(project, compiled, stage);
  assert.equal(converted.text, '重新投票。');
  table = render(stage, converted, 5).find(layer => layer.voteTable);
  assert.equal(table.voteHighlight, '甲一');
  assert.equal(table.voteTieText, undefined);
  assert.match(table.text, /甲一\t2票/u);
});

test('death announcements update an authored target name and use the current target portrait', () => {
  const cast = [importedMember('a', '甲'), importedMember('b', '乙')];
  const project = { cast },
    stage = stageFor(cast);
  const original = legacy('execution', {
    sceneStyle: 'preset',
    title: '处刑',
    text: '{name} 被处刑了。',
    blackoutAt: 4,
    executionTarget: '甲',
    wordingOverride: '甲的尸体被发现了。',
    results: [{ at: 0, assetId: 'legacy-silhouette', text: '' }],
  });
  const clip = imported('death', original, { target: 'a', title: '夜间退场', text: original.wordingOverride });
  const compiled = entry(clip);
  assert.deepEqual(classicScene(project, compiled, stage), original);
  cast[0].name = '甲一';
  let converted = classicScene(project, compiled, stage);
  assert.equal(converted.wordingOverride, '甲一的尸体被发现了。');
  assert.equal(converted.results[0].assetId, 'legacy-silhouette');
  clip.target = 'b';
  clip.title = '夜间消息';
  clip.text = '{name} 离开了村庄。';
  converted = classicScene(project, compiled, stage);
  const layers = render(stage, converted, sceneTime(converted, 0, compiled, true));
  assert.equal(layers.find(layer => layer.scenePortrait).assetId, 'b');
  assert.equal(layers.find(layer => layer.scenePortrait).grayscale, true);
  assert.equal(layers.find(layer => layer.sceneText === 'body').text, '夜间消息\n乙 离开了村庄。');
  assert.equal(render(stage, converted, 4.5).length, 1);
});

test('reveal keeps the original sequence and portraits while updating edited role copy and timing', () => {
  const cast = [importedMember('a', '甲', { role: '占卜师' }), importedMember('b', '乙', { role: '人狼' })];
  const project = { cast },
    stage = stageFor(cast);
  const original = legacy('reveal', {
    title: '身份揭晓',
    duration: 22.6,
    revealEntries: [
      {
        characterId: 'b',
        job: '人狼',
        result: '',
        credit: '待填写',
        portraitId: 'special',
        framing: { dx: 12, dy: 0, scale: 1 },
      },
      { characterId: 'a', job: '占卜师', result: '', credit: '' },
    ],
  });
  const exact = revealDuration(original.revealEntries);
  const clip = imported('reveal', original, { duration: exact, cards: true });
  const compiled = entry(clip);
  let converted = classicScene(project, compiled, stage);
  assert.deepEqual(converted, original);
  assert.equal(sceneTime(converted, revealStillTime(1), compiled), revealStillTime(1));
  assert.equal(sceneTime(converted, 0, compiled, true), revealStillTime());
  cast[1].name = '乙二';
  cast[1].role = '猎人';
  cast[1].credit = '扮演者乙';
  cast[1].ending = '存活';
  stage.characters[1].name = '乙二';
  clip.duration = exact / 2;
  clip.title = '角色表';
  clip.text = '本局完结。';
  converted = classicScene(project, compiled, stage);
  const still = sceneTime(converted, revealStillTime() / 2, compiled);
  assert.equal(still, revealStillTime());
  const layers = render(stage, converted, still);
  assert.deepEqual(
    layers.slice(2).map(layer => layer.text),
    ['乙二', '猎人', '存活', '中之人（扮演者乙）']
  );
  assert.equal(layers[1].assetId, 'special');
  assert.deepEqual(layers[1].revealFraming, { dx: 12, dy: 0, scale: 1 });
  assert.equal(converted.revealIntroText, '角色表\n本局完结。');
  assert.equal(sceneTime(converted, 0, compiled, true), 1.5);
  assert.equal(render(stage, converted, 1.5)[1].text, converted.revealIntroText);
});

test('new entries produce classic black layouts and staged vote, death and reveal results', () => {
  const cast = [member('a', '甲', { role: '村人' }), member('b', '乙', { role: '人狼' })];
  const project = { cast },
    stage = stageFor(cast);
  const scenes = [
    { type: 'day', text: '白天到来了。' },
    { type: 'night', text: '夜晚到来了。' },
    { type: 'title', title: '终局', text: '全剧终。' },
    {
      type: 'vote',
      text: '',
      ballots: [
        { voter: 'a', target: 'b' },
        { voter: 'b', target: 'a' },
      ],
    },
    { type: 'death', text: '', target: 'a' },
    { type: 'reveal', text: '' },
  ];
  const results = scenes.map(item => {
    const compiled = entry({ id: item.type, ...item });
    const clip = classicScene(project, compiled, stage);
    return [clip, render(stage, clip, sceneTime(clip, 0, compiled, true))];
  });
  assert.ok(results.every(([, layers]) => layers[0].background === '#000000'));
  assert.equal(results[0][0].title, '第 2 日');
  assert.equal(results[1][0].title, '第 2 夜');
  assert.equal(results[2][0].sceneType, 'day');
  assert.equal(results[3][1].find(layer => layer.voteTable).voteTieText, '1次平票');
  assert.equal(results[4][1].find(layer => layer.scenePortrait).assetId, 'a');
  assert.equal(results[5][0].revealEntries[0].job, '村人');
  const summary = classicScene(project, entry({ id: 'summary', type: 'reveal', cards: false, text: '' }), stage);
  assert.equal(summary.sceneType, 'day');
  assert.equal(summary.text, '甲　村人\n乙　人狼');
});

test('an imported opening uses its original board and updates edited copy in its existing text box', () => {
  const project = { cast: [] },
    stage = stageFor([]);
  const opening = makeOpening(stage);
  const original = legacy('opening', { opening, duration: openingDuration(opening) });
  const originalText = opening.pages[0].boxes[0].text;
  const clip = imported('title', original, { text: originalText });
  const compiled = entry(clip);
  assert.deepEqual(classicScene(project, compiled, stage), original);
  clip.title = '开局介绍';
  clip.text = '规则\n参与者按所属阵营行动。';
  clip.duration = original.duration / 2;
  const edited = classicScene(project, compiled, stage);
  assert.deepEqual(edited.opening.panel, original.opening.panel);
  const layers = render(stage, edited, sceneTime(edited, 0, compiled, true));
  assert.equal(layers.find(layer => layer.name === '开幕标题').text, clip.title);
  assert.equal(layers.find(layer => layer.name === '开幕正文').text, '参与者按所属阵营行动。');
  assert.equal(sceneTime(edited, 2, compiled), 4);
});
