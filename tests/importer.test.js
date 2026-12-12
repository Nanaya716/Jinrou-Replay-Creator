import assert from 'node:assert/strict';
import test from 'node:test';
import { blank, clip, compile, person, validate } from '../studio/engine.js';
import { exampleScript, fromLegacy, parseScript } from '../studio/importer.js';

function parse(text, project = blank()) {
  const result = parseScript(text, project);
  return {
    ...result,
    project: validate({ ...project, cast: result.cast, clips: [...project.clips, ...result.clips] }),
  };
}

test('保留已有名单，解析示例频道、引用、投票和退场', () => {
  const base = blank();
  base.cast.push(person('澪'));
  base.clips.push(clip('title', { title: '之前的片段' }));
  const original = structuredClone(base);
  const { cast, clips, warnings, project } = parse(exampleScript, base);
  assert.deepEqual(base, original);
  assert.deepEqual(warnings, []);
  assert.equal(cast.length, 3);
  assert.equal(cast[0].id, base.cast[0].id);
  assert.equal(cast[0].role, '共有者');
  const talk = clips.find(item => item.result);
  assert.deepEqual([talk.claim, talk.result, talk.note], ['占卜师', '朔●', '椿は朔に黒。澪の相方は潜伏中。']);
  assert.deepEqual(talk.quote, { name: '澪', text: '共有者CO。' });
  assert.match(talk.text, /\n昨夜、朔さんを占いました。/u);
  assert.equal(clips.find(item => item.type === 'vote').ballots.length, 3);
  const plan = compile(project, 'public');
  assert.ok(plan.entries.every(entry => entry.clip.channel === 'public'));
  assert.equal(plan.entries.at(-1).dead.length, 1);
  assert.equal(clips.at(-1).type, 'reveal');
});

test('导入月下人狼日志的日期、时间戳、票表及公告', () => {
  const { cast, clips, warnings } = parse(
    [
      '1日目の夜になりました。 2026-10-16 23:12:00',
      '人狼の会話',
      '楓:',
      '村の外は静かですね。 2026-10-16 23:12:01',
      '【共有者の会話】',
      '花: 明日は出ます。 2026-10-16 23:12:02',
      '2日目の昼になりました。',
      '2026-10-16 23:14:00',
      '花: 占い師CO、楓さんは人狼でした。',
      '二行目の発言。',
      '2026-10-16 23:14:13',
      '昼の議論時間が終了しました。投票してください。',
      '投票結果',
      '花　0票　→楓',
      '楓　2票　→花',
      '桃　0票　→楓',
      '楓は処刑されました。',
      '2日目の夜になりました。',
      '3日目の昼になりました。',
      '花は無惨な姿で発見されました。',
    ].join('\r\n')
  );
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    cast.map(item => item.name),
    ['楓', '花', '桃']
  );
  assert.deepEqual(
    clips.map(item => item.type),
    ['night', 'say', 'say', 'day', 'say', 'vote', 'death', 'night', 'day', 'death']
  );
  assert.equal(clips[1].channel, 'wolf');
  assert.equal(clips[1].text, '村の外は静かですね。');
  assert.equal(clips[2].channel, 'shared');
  assert.equal(clips[4].result, '楓●');
  assert.match(clips[4].text, /\n二行目の発言。$/u);
  assert.equal(clips[5].ballots.length, 3);
  assert.equal(clips[6].target, cast[0].id);
  assert.equal(clips[8].day, 3);
  assert.equal(clips[9].target, cast[1].id);
});

test('公开猜测、夜话和真实身份不会生成公开 CO', () => {
  const { cast, clips, project } = parse(
    [
      '@role 枫 | 占卜师',
      '@night 1',
      '@channel wolf',
      '枫：占い師CO、桃○。',
      '@day 2',
      '枫：桃○。',
      '桃：占い師CO？',
      '花：让占卜师CO吧。',
      '花：把时间记成 12:34:56',
      '  记录：换一行。',
    ].join('\n')
  );
  assert.equal(cast[0].role, '占卜师');
  assert.equal(clips.find(item => item.channel === 'wolf').result, '桃○');
  assert.ok(compile(project, 'public').entries.every(item => item.board.length === 0));
  assert.equal(clips.at(-1).text, '把时间记成 12:34:56\n记录：换一行。');
});

test('报告复投、缺少参数和错误标记的行号', () => {
  const { clips, warnings } = parse('\n@vote\n甲 -> 乙\n甲 -> 丙\n乙 ->\n');
  assert.equal(clips.length, 2);
  assert.equal(clips[0].ballots.length, 1);
  assert.equal(clips[1].ballots.length, 1);
  assert.match(warnings[0], /第 4 行/u);
  assert.match(warnings[1], /第 5 行/u);
  for (const [input, message] of [
    ['\n@channel 私有', /第 2 行.*频道/u],
    ['\n@result 桃〇', /第 2 行/u],
    ['甲：好\n@duration 0x10', /第 2 行.*时长/u],
    ['\n@day -1', /第 2 行.*日期/u],
    ['\n@typo', /第 2 行.*@typo/u],
  ])
    assert.throws(() => parse(input), message);
});

test('v1 迁移保存身份、素材、差分、时长和存活状态', () => {
  const fixture = {
    version: 1,
    title: '小村',
    assets: [
      { id: 'head', src: 'assets/imported/head.png' },
      { id: 'plain', src: 'assets/imported/plain.png' },
      { id: 'sad', src: 'assets/imported/sad.png' },
      { id: 'night', src: 'assets/imported/night.jpg' },
      { id: 'bad', src: 'assets/%2e%2e/private.png' },
    ],
    characters: [
      {
        id: 'a',
        name: '秋葉',
        portraitId: 'plain',
        expressions: [
          { id: 'a1', name: '平常', assetId: 'plain' },
          { id: 'a2', name: '低落', assetId: 'sad' },
        ],
      },
      { id: 'b', name: '泉', portraitId: 'bad', expressions: [] },
    ],
    layers: [
      {
        roster: { characterId: 'a', alive: 'head', initial: 'alive', changes: [{ clipId: 'e', state: 'killed' }] },
      },
    ],
    clips: [
      { id: 'n', kind: 'scene', sceneType: 'night', text: '第1天的夜晚到来了。', duration: 3.4 },
      {
        id: 'w',
        characterId: 'b',
        text: '先等一等。',
        rate: 14,
        hold: 2,
        cues: [],
        scenery: { name: '第 1 夜 · 人狼频道', assetId: 'night' },
      },
      { id: 'w2', text: '以 泉 为首的人狼们决定今晚袭击 秋葉。', rate: 12, hold: 1, cues: [] },
      { id: 'd', kind: 'scene', sceneType: 'day', text: '第2天的白天到来了。', duration: 4 },
      {
        id: 's',
        characterId: 'a',
        text: '占卜师CO，泉●。',
        rate: 10,
        hold: 1.4,
        cues: [{ at: 6, pause: 0.9, expressionId: 'a2' }],
        expressionId: 'a1',
        reply: { speaker: '泉', text: '刚刚的提问' },
      },
      {
        id: 'v',
        kind: 'scene',
        sceneType: 'vote',
        text: '请投票',
        ballots: [{ voter: '泉', target: '秋葉' }],
        duration: 5,
      },
      {
        id: 'e',
        kind: 'scene',
        sceneType: 'execution',
        executionTarget: '秋葉',
        text: '{name} 被处刑了。',
        wordingOverride: '秋葉 不成样子的尸体被发现了。',
        duration: 2.8,
      },
      {
        id: 'r',
        kind: 'scene',
        sceneType: 'reveal',
        text: '',
        duration: 10,
        revealEntries: [
          { characterId: 'a', job: '妖狐' },
          { characterId: 'b', job: '人狼' },
        ],
      },
    ],
  };
  const before = structuredClone(fixture);
  const project = fromLegacy(fixture);
  assert.deepEqual(fixture, before);
  assert.deepEqual(
    project.clips.map(item => item.id),
    fixture.clips.map(item => item.id)
  );
  assert.equal(project.style.night, 'assets/imported/night.jpg');
  assert.equal(project.cast[0].avatar, 'assets/imported/head.png');
  assert.equal(project.cast[1].portrait, '');
  assert.deepEqual(
    project.cast[0].faces.map(item => item.id),
    ['a1', 'a2']
  );
  assert.equal(project.cast[0].role, '妖狐');
  assert.equal(project.clips[2].channel, 'wolf');
  const say = project.clips[4];
  assert.deepEqual([say.face, say.speed, say.hold, say.claim, say.result], ['a1', 10, 1.4, '占卜师', '泉●']);
  assert.deepEqual(say.cues, [
    { at: 0, pause: 0.2 },
    { at: 6, pause: 0.9, face: 'a2' },
  ]);
  assert.deepEqual(say.quote, { name: '泉', text: '刚刚的提问' });
  assert.deepEqual(project.clips[5].ballots, [{ voter: 'b', target: 'a' }]);
  assert.equal(project.clips[6].title, '夜间退场');
  assert.equal(project.clips[6].duration, 2.8);
  assert.equal(project.clips[7].duration, 3 + 2 * (339 / 30));
  assert.deepEqual(compile(project, 'public').entries.at(-1).dead, ['a']);
});

test('不带时间戳的纯文字夜聊也会提醒作者核对频道', () => {
  const { warnings } = parseScript('@night 1\n林：明天先别公开。\n花：好。', blank());
  assert.equal(warnings.filter(w => w.includes('@channel')).length, 1);
});
