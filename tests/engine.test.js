import assert from 'node:assert/strict';
import test from 'node:test';
import {
  atFrame,
  blank,
  clip,
  compile,
  diagnose,
  FPS,
  person,
  sample,
  srt,
  tally,
  uid,
  validate,
} from '../studio/engine.js';

function roster(project) {
  const a = { ...person('一宫'), id: 'a', role: '占卜师' };
  const b = { ...person('真壁'), id: 'b', role: '人狼' };
  const c = { ...person('三条'), id: 'c', role: '共有者' };
  project.cast.push(a, b, c);
  return { a, b, c };
}

test('新工程可保存且时间线为空', () => {
  const project = blank();
  assert.equal(project.title, '未命名村');
  assert.equal(validate(project), project);
  const plan = compile(project);
  assert.deepEqual(plan, { entries: [], frames: 0, view: 'all' });
  assert.equal(atFrame(plan, 0), undefined);
  assert.equal(srt(plan, project), '');
  assert.notEqual(uid(), uid());
});

test('校验嵌套值、有效数值、ID 和 Workspace 路径', () => {
  const makeProject = () => {
    const project = blank();
    const { a } = roster(project);
    a.portrait = 'assets/imported/立绘 春.png';
    a.faces.push({ id: 'smile', name: '笑', src: 'assets/imported/笑.png' });
    project.music = { src: 'assets/imported/bg.ogg', name: '音乐', volume: 0.2 };
    project.clips.push(clip('say', { speaker: a.id, hold: 0, cues: [{ at: 0, pause: 0.1, face: 'smile' }] }));
    return project;
  };
  assert.doesNotThrow(() => validate(makeProject()));
  for (const path of [
    '/assets/absolute.png',
    'https://site.example/a.png',
    'assets/../a.png',
    'assets/./a.png',
    'assets/%2e%2e/a.png',
    'assets/%2fa.png',
    'assets/back\\slash.png',
    'assets//a.png',
    'assets/a.png?query=1',
    'assets/folder /a.png',
    'assets/a\u0000.png',
  ]) {
    const project = makeProject();
    project.style.day = path;
    assert.throws(() => validate(project), /白天背景.*相对素材路径/u, path);
  }
  const invalidChanges = [
    [project => project.cast.push({ ...project.cast[0] }), /人物.*不重复/u],
    [
      project => {
        project.clips[0].channel = 'all';
      },
      /频道/u,
    ],
    [
      project => {
        project.clips[0].type = 'ban';
      },
      /类型/u,
    ],
    [
      project => {
        project.clips[0].day = 2;
      },
      /仅昼夜/u,
    ],
    [
      project => {
        project.clips[0].hold = Infinity;
      },
      /句尾停留/u,
    ],
    [
      project => {
        project.clips[0].cues[0].at = 0.25;
      },
      /整数字数/u,
    ],
    [
      project => {
        project.clips[0].cues[0].pause = -0.1;
      },
      /停顿.*非负秒数/u,
    ],
    [
      project => {
        project.clips[0].quote = null;
      },
      /引文.*对象/u,
    ],
    [
      project => {
        project.clips[0].ballots = [{ voter: 4, target: 'a' }];
      },
      /投票人.*有效文本/u,
    ],
    [
      project => {
        project.clips[0].sound = { src: '', name: '', volume: 1.1 };
      },
      /音量/u,
    ],
    [
      project => {
        project.clips[0].text = '\ud800';
      },
      /正文.*有效文本/u,
    ],
    [
      project => {
        project.style.speed = 0;
      },
      /默认字速/u,
    ],
    [
      project => {
        project.style.fontScale = NaN;
      },
      /字体缩放/u,
    ],
    [
      project => {
        project.music.volume = -0.1;
      },
      /音量/u,
    ],
  ];
  for (const [change, pattern] of invalidChanges) {
    const project = makeProject();
    change(project);
    assert.throws(() => validate(project), pattern);
  }
});

test('视点独立累计日期、退场、CO、备忘和活引用', () => {
  const project = blank();
  roster(project);
  project.clips.push(
    clip('day', { id: 'day', day: 1, duration: 1 }),
    clip('say', {
      id: 'open',
      speaker: 'a',
      text: '我来占卜。',
      claim: '占卜师',
      result: '三条○',
      note: '公开备忘',
      duration: 1,
    }),
    clip('night', { id: 'hidden-night', channel: 'wolf', day: 2, duration: 1 }),
    clip('say', {
      id: 'wolves',
      channel: 'wolf',
      speaker: 'b',
      text: '今晚的目标',
      note: '狼队备忘',
      claim: '狼队长',
      duration: 1,
    }),
    clip('death', { id: 'wolf-death', channel: 'wolf', target: 'a', duration: 1 }),
    clip('say', {
      id: 'partners',
      channel: 'shared',
      speaker: 'c',
      text: '另一个线索',
      note: '共有备忘',
      result: '真壁●',
      duration: 1,
    }),
    clip('say', {
      id: 'hidden-ref',
      speaker: 'a',
      ref: 'wolves',
      quote: { name: '真壁', text: '秘密引文' },
      text: '请看前文。',
      duration: 1,
    }),
    clip('say', { id: 'future-ref', speaker: 'a', ref: 'next', text: '还要说一点。', duration: 1 }),
    clip('say', {
      id: 'next',
      speaker: 'a',
      ref: 'open',
      text: '新的占卜。',
      result: '真壁●',
      note: '-',
      duration: 1,
    }),
    clip('death', { id: 'death', target: 'c', duration: 1 }),
    clip('say', { id: 'static-quote', text: '独立引文。', quote: { name: '村长', text: '开始。' }, duration: 1 })
  );
  const original = structuredClone(project);
  const pub = compile(project, 'public');
  const shared = compile(project, 'shared');
  const wolf = compile(project, 'wolf');
  const all = compile(project);
  const get = (plan, id) => plan.entries.find(({ clip: item }) => item.id === id);
  assert.deepEqual(project, original);
  assert.deepEqual(
    [pub.frames, shared.frames, wolf.frames, all.frames],
    [7, 8, 10, 11].map(seconds => seconds * FPS)
  );
  assert.equal(get(pub, 'hidden-ref').index, 6);
  assert.equal(get(pub, 'hidden-ref').start, 2 * FPS);
  assert.equal(get(pub, 'hidden-ref').day, 1);
  assert.equal(get(pub, 'hidden-ref').night, false);
  assert.deepEqual(get(pub, 'hidden-ref').dead, []);
  assert.equal(get(pub, 'hidden-ref').note, '公开备忘');
  assert.deepEqual(get(pub, 'hidden-ref').board, [{ id: 'a', claim: '占卜师', results: ['三条○'] }]);
  assert.equal(get(pub, 'hidden-ref').quote, undefined);
  assert.equal(get(pub, 'hidden-ref').clip.quote, undefined);
  assert.doesNotMatch(JSON.stringify(pub), /秘密引文|今晚的目标|狼队备忘|共有备忘/u);
  assert.equal(get(pub, 'future-ref').quote, undefined);
  assert.equal(get(shared, 'hidden-ref').note, '共有备忘');
  assert.deepEqual(get(shared, 'hidden-ref').board[1], { id: 'c', claim: '', results: ['真壁●'] });
  assert.equal(get(wolf, 'hidden-ref').day, 2);
  assert.equal(get(wolf, 'hidden-ref').night, true);
  assert.deepEqual(get(wolf, 'hidden-ref').dead, ['a']);
  assert.deepEqual(get(wolf, 'hidden-ref').quote, { name: '真壁', text: '今晚的目标' });
  assert.deepEqual(get(pub, 'next').quote, { name: '一宫', text: '我来占卜。' });
  assert.deepEqual(get(pub, 'next').board[0].results, ['三条○', '真壁●']);
  assert.equal(get(pub, 'next').note, '');
  assert.deepEqual(get(pub, 'death').dead, ['c']);
  assert.deepEqual(get(pub, 'static-quote').quote, { name: '村长', text: '开始。' });
  assert.equal(atFrame(pub, 2 * FPS - 1).clip.id, 'open');
  assert.equal(atFrame(pub, 2 * FPS).clip.id, 'hidden-ref');
  assert.equal(atFrame(pub, pub.frames), undefined);
  assert.equal(atFrame(pub, -1), undefined);
  assert.equal(atFrame(pub, NaN), undefined);
  assert.throws(() => compile(project, 'everyone'), /播放视点/u);

  const publicWarnings = diagnose(project, 'public');
  assert.ok(publicWarnings.some(warning => warning.id === 'hidden-ref' && warning.message.includes('引用')));
  assert.ok(publicWarnings.every(warning => !warning.message.includes('已退场')));
  assert.ok(publicWarnings.every(warning => !['wolves', 'wolf-death', 'partners'].includes(warning.id)));
});

test('日夜标记按可见顺序推进且显式日期覆盖自动日期', () => {
  const project = blank();
  project.clips.push(clip('night'), clip('day'), clip('night', { day: 7 }), clip('day'));
  assert.deepEqual(
    compile(project).entries.map(({ day, night }) => [day, night]),
    [
      [1, true],
      [2, false],
      [7, true],
      [8, false],
    ]
  );
});

test('可引用前文标题或独立添加仅带署名的引文', () => {
  const project = blank();
  project.clips.push(
    clip('title', { id: 'topic', title: '开场' }),
    clip('say', { ref: 'topic', text: '回到开场。' }),
    clip('say', { quote: { name: '村长', text: '' }, text: '村长说的话。' })
  );
  const [, linked, named] = compile(project).entries;
  assert.deepEqual(linked.quote, { name: '旁白', text: '开场' });
  assert.deepEqual(named.quote, { name: '村长', text: '' });
});

test('逐字、停顿和差分以帧为界，跨组合表情时字形完整', () => {
  const project = blank();
  const { a } = roster(project);
  a.faces.push(...['open', 'pause', 'next', 'end'].map(id => ({ id, name: id, src: '' })));
  project.clips.push(
    clip('say', {
      id: 'speech',
      speaker: 'a',
      text: '甲👩‍👩‍👧‍👦乙',
      face: 'open',
      speed: 3,
      hold: 0,
      cues: [
        { at: 2, pause: 0.2, face: 'next' },
        { at: 0, pause: 0.1 },
        { at: 2, pause: 0.1, face: 'pause' },
        { at: 3, pause: 0, face: 'end' },
      ],
    })
  );
  const plan = compile(project);
  const [entry] = plan.entries;
  assert.equal(entry.end, 43);
  assert.deepEqual(sample(entry, 0), { text: '', face: 'open' });
  assert.deepEqual(sample(entry, 12), { text: '', face: 'open' });
  assert.deepEqual(sample(entry, 13), { text: '甲', face: 'open' });
  assert.deepEqual(sample(entry, 22), { text: '甲', face: 'open' });
  assert.deepEqual(sample(entry, 23), { text: '甲👩‍👩‍👧‍👦', face: 'open' });
  assert.deepEqual(sample(entry, 28), { text: '甲👩‍👩‍👧‍👦', face: 'open' });
  assert.deepEqual(sample(entry, 29), { text: '甲👩‍👩‍👧‍👦', face: 'next' });
  assert.deepEqual(sample(entry, 32), { text: '甲👩‍👩‍👧‍👦', face: 'pause' });
  assert.deepEqual(sample(entry, 42), { text: '甲👩‍👩‍👧‍👦乙', face: 'end' });
  assert.deepEqual(diagnose(project), []);
});

test('立即显示保留表情停顿，显式时长不足给出诊断', () => {
  const project = blank();
  const { a } = roster(project);
  a.faces.push({ id: 'next', name: '下一表情', src: '' });
  project.clips.push(
    clip('say', {
      id: 'speech',
      speaker: 'a',
      text: '名字我记住了。',
      speed: 5,
      duration: 0.3,
      cues: [
        { at: 3, pause: 0.1, face: 'next' },
        { at: 80, pause: 20 },
      ],
    })
  );
  const type = compile(project);
  assert.equal(type.frames, 9);
  assert.equal(sample(type.entries[0], 8).text, '名');
  assert.ok(diagnose(project).some(({ message }) => message.includes('指定时长过短')));
  assert.ok(diagnose(project).some(({ message }) => message.includes('超出台词字数')));
  project.style.reveal = 'instant';
  const instant = compile(project);
  assert.deepEqual(sample(instant.entries[0], 0), { text: '名字我记住了。', face: '' });
  assert.deepEqual(sample(instant.entries[0], 3), { text: '名字我记住了。', face: 'next' });
  assert.ok(diagnose(project).some(({ message }) => message.includes('缩短了句尾停留')));
});

test('同票稳定排列，重复选票以最后一票为准并提示自投和复投', () => {
  const project = blank();
  roster(project);
  const first = [
    { voter: 'a', target: 'c' },
    { voter: 'b', target: 'b' },
    { voter: 'a', target: 'a' },
  ];
  assert.deepEqual(tally(first), [
    { id: 'a', voters: ['a'] },
    { id: 'b', voters: ['b'] },
  ]);
  assert.deepEqual(tally([...first, { voter: 'a', target: '' }]), [{ id: 'b', voters: ['b'] }]);
  project.clips.push(
    clip('vote', { id: 'first', ballots: first }),
    clip('say', { id: 'pause', text: '请在最高同票者中复投。' }),
    clip('vote', {
      id: 'again',
      ballots: [
        { voter: 'a', target: 'c' },
        { voter: 'b', target: 'a' },
      ],
    }),
    clip('death', { id: 'execution', target: 'c' }),
    clip('vote', {
      id: 'after',
      ballots: [
        { voter: 'c', target: 'missing' },
        { voter: 'a', target: 'c' },
      ],
    })
  );
  const warnings = diagnose(project);
  const has = (id, pattern) => warnings.some(warning => warning.id === id && pattern.test(warning.message));
  assert.ok(has('first', /多张选票/u));
  assert.ok(has('first', /投了自己/u));
  assert.ok(has('first', /同为最高票/u));
  assert.ok(has('again', /三条.*不在上一轮/u));
  assert.ok(has('after', /三条已退场/u));
  assert.ok(has('after', /投给了已退场/u));
  assert.ok(has('after', /投票对象已不在人物名单/u));
  assert.ok(!has('after', /复投/u));
});

test('字幕保持公开视点、名字、半开区间以及相对时间码', () => {
  const project = blank();
  roster(project);
  project.clips.push(
    clip('say', { id: 'one', speaker: 'a', text: '听得见吗？', duration: 2 }),
    clip('say', { id: 'private', speaker: 'b', text: '私密台词', channel: 'wolf', duration: 3 }),
    clip('day', { id: 'two', title: '第二日', duration: 1 }),
    clip('say', { id: 'three', speaker: 'c', text: '大家早。', duration: 2 })
  );
  const plan = compile(project, 'public');
  const captions = srt(plan, project, 45, 105);
  assert.equal(
    captions,
    [
      '1\n00:00:00,000 --> 00:00:00,500\n一宫：听得见吗？',
      '2\n00:00:00,500 --> 00:00:01,500\n第二日',
      '3\n00:00:01,500 --> 00:00:02,000\n三条：大家早。\n',
    ].join('\n\n')
  );
  assert.equal(srt(plan, project, 60, 60), '');
  assert.doesNotMatch(srt(plan, project), /真壁|私密台词/u);
  assert.match(srt(compile(project, 'wolf'), project), /真壁：私密台词/u);
  assert.throws(() => srt(plan, project, 0.5), /起止帧应为整数/u);
});

test('长台词字幕分段，裁切区间不会重新排布字幕', () => {
  const project = blank();
  const { a } = roster(project);
  const text = '这是一段长发言，请仔细听。'.repeat(14);
  project.clips.push(clip('say', { speaker: a.id, text, duration: 12 }));
  const plan = compile(project);
  const blocks = srt(plan, project).trim().split('\n\n');
  assert.ok(blocks.length > 1);
  assert.equal(blocks.map(block => block.split('\n')[2].replace(/^一宫：/u, '')).join(''), text);
  const selected = srt(plan, project, FPS * 11, FPS * 12);
  assert.match(selected, /^1\n00:00:00,000 --> 00:00:01,000\n/u);
  assert.match(selected, new RegExp(blocks.at(-1).split('\n')[2], 'u'));
});

test('单句音频可以延长自动时长，固定时长仍由作者决定并提示裁音', () => {
  const p = blank();
  p.clips = [
    clip('say', { text: '嗯。', sound: { src: 'assets/一.wav', name: '一.wav', seconds: 6.54, volume: 1 } }),
  ];
  assert.equal(compile(p).frames, 197);
  p.clips[0].duration = 4;
  assert.equal(compile(p).frames, 120);
  assert.match(diagnose(p)[0].message, /声音长于/);
});
test('片尾字幕只在身份揭晓段逐人出现，截取中间行时从零计时', () => {
  const p = blank();
  const { a } = roster(p);
  a.ending = '第一夜退场';
  p.clips = [clip('say', { text: '早上好', duration: 2 }), clip('reveal', { cards: true, duration: 20 })];
  const plan = compile(p);
  assert.doesNotMatch(srt(plan, p, 0, 60), /占卜师/);
  assert.match(srt(plan, p, 120, 160), /^1\n00:00:00,000 --> 00:00:01,333\n一宫　占卜师　第一夜退场/);
});
test('长字幕在台词内按原停顿分割', () => {
  const p = blank();
  p.clips = [
    clip('say', { text: '甲'.repeat(25) + '乙'.repeat(25), speed: 10, hold: 1, cues: [{ at: 16, pause: 3 }] }),
  ];
  assert.match(srt(compile(p), p), /00:00:05,500 --> 00:00:09,000/);
});
test('停顿预览能定位作者填入的第几项，排序后仍跳到正确的换脸帧', async () => {
  const { cueWindow } = await import('../studio/engine.js');
  const p = blank();
  p.clips = [
    clip('day', { duration: 2 }),
    clip('say', {
      text: '你好',
      speed: 2,
      cues: [
        { at: 2, pause: 1, face: 'b' },
        { at: 0, pause: 0.5, face: 'a' },
        { at: 4, pause: 1 },
      ],
    }),
  ];
  const e = compile(p).entries[1];
  assert.deepEqual(cueWindow(e, 0), { start: 105, end: 135, truncated: false });
  assert.equal(sample(e, cueWindow(e, 0).end - e.start).face, 'b');
  assert.equal(cueWindow(e, 1).end, 75);
  assert.equal(cueWindow(e, 2), null);
});

test('复核只提示可能泄密的手写引用，不在提示中暴露原句或未知人名', () => {
  const p = blank(),
    { a, b, c } = roster(p);
  const text = '今夜要选谁当袭击目标呢？';
  p.clips = [
    clip('say', { speaker: a.id, text, channel: 'wolf' }),
    clip('say', { speaker: b.id, text: '听到了。', quote: { name: '一宫', text } }),
    clip('vote', {
      ballots: [
        { voter: a.id, target: b.id },
        { voter: b.id, target: a.id },
      ],
    }),
  ];
  const warnings = diagnose(p, 'public');
  assert.ok(warnings.some(w => /手写引文/.test(w.message)));
  assert.ok(warnings.every(w => !w.message.includes(text)));
  assert.ok(warnings.some(w => w.message.includes(c.name + '没有选票')));
  assert.ok(!diagnose(p, 'wolf').some(w => /手写引文/.test(w.message)));
});
