import test from 'node:test';
import assert from 'node:assert/strict';
import { newSeason, matchPsd } from '../studio/cast.js';
import { compile, blank, clip, person, srt } from '../studio/engine.js';
import { revealAt } from '../studio/reveal.js';
import { sources } from '../studio/stage.js';

test('名单复用不会带入上一村身份和结局，图片独立引用', () => {
  const p = blank();
  p.cast.push({
    ...person('秋'),
    role: '妖狐',
    ending: '胜利',
    credit: '某人',
    faces: [{ id: 'm', name: '笑', src: 'assets/m.png' }],
  });
  p.clips.push(clip('say', { text: '你好' }));
  const next = newSeason(p, '新村');
  assert.equal(next.cast[0].role, '');
  assert.ok(!next.cast[0].ending && !next.cast[0].credit);
  assert.notEqual(next.cast[0].id, p.cast[0].id);
  assert.deepEqual(next.clips, []);
  assert.equal(next.cast[0].faces[0].src, 'assets/m.png');
  next.cast[0].faces[0].name = '笑顔';
  assert.equal(p.cast[0].faces[0].name, '笑');
});
test('PSD 同名角色只更新头像，不影响差分及台词 id', () => {
  const p = blank(),
    a = { ...person('月'), portrait: 'assets/portrait.png' };
  p.cast = [a];
  const psd = {
    characters: [
      { name: '月', avatarSrc: 'assets/new.png' },
      { name: '星', avatarSrc: 'assets/star.png' },
    ],
    layers: [{ role: 'background', visible: true, src: 'assets/day.png' }],
  };
  const m = matchPsd(p, psd);
  assert.equal(m.updated, 1);
  assert.equal(m.added, 1);
  assert.equal(m.cast[0].id, a.id);
  assert.equal(m.cast[0].portrait, a.portrait);
  assert.equal(m.cast[0].avatar, 'assets/new.png');
  assert.equal(m.cast[1].portrait, '');
  assert.equal(m.background, 'assets/day.png');
  assert.equal(a.avatar, '');
  psd.characters[1].name = '月';
  assert.throws(() => matchPsd(p, psd), /重名/);
});
test('原版揭晓用三秒片头和每人 339 帧，最后一位保留至片尾', () => {
  const p = blank();
  p.cast = Array.from({ length: 15 }, (_, i) => ({ ...person('M' + i), portrait: 'assets/' + i + '.png' }));
  p.clips.push(clip('reveal', { cards: true }));
  const plan = compile(p);
  assert.equal(sources(p, plan.entries[0]).length, 15);
  const cuts = Array.from({ length: plan.frames }, (_, frame) => revealAt(15, plan.frames, frame));
  assert.equal(cuts[0].phase, 'intro');
  assert.equal(cuts.at(-1).phase, 'portrait');
  assert.equal(plan.frames, 90 + 15 * 339);
  assert.equal(cuts[89].phase, 'intro');
  assert.equal(cuts[90].index, 0);
  assert.deepEqual(
    [...new Set(cuts.map(c => c.index).filter(i => i !== undefined))],
    p.cast.map((_, i) => i)
  );
});
test('退场字幕替换姓名模板', () => {
  const p = blank();
  p.cast = [person('星')];
  p.clips = [clip('death', { text: '{name} 被处刑了。', target: p.cast[0].id })];
  assert.match(srt(compile(p), p), /星 被处刑了/);
});
