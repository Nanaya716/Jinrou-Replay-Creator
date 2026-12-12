import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chapters, frameWindow, spanPixels } from '../studio/ruler.js';
import { blank, clip, compile } from '../studio/engine.js';

test('画面宽度只与裁切后的时长成比例，后半程不出现负数', () => {
  assert.deepEqual(spanPixels({ start: 82, end: 85 }, 0, 100, 1000), { x: 820, w: 30 });
  assert.deepEqual(spanPixels({ start: 2, end: 15 }, 10, 20, 200), { x: 0, w: 100 });
  assert.deepEqual(spanPixels({ start: 19, end: 24 }, 10, 20, 200), { x: 180, w: 20 });
  assert.equal(spanPixels({ start: 10, end: 20 }, 0, 10, 300), null);
});
test('394 段章节与精剪档覆盖播放帧，任意视点都没有反向条', () => {
  const p = blank();
  p.clips = Array.from({ length: 394 }, (_, i) =>
    clip(i % 55 ? 'say' : i % 110 ? 'night' : 'day', { duration: 1 + (i % 11), channel: i % 7 ? 'public' : 'wolf' })
  );
  for (const view of ['wolf', 'public']) {
    const plan = compile(p, view);
    for (const sec of [0, 10, 30, 120])
      for (const f of [0, 1, 234, 3111, plan.frames - 1]) {
        const [start, end] = frameWindow(plan, f, sec);
        assert.ok(start <= f && end > f && start >= 0 && end <= plan.frames);
        const list = sec ? plan.entries : chapters(plan);
        const pixels = list.map(it => spanPixels(it, start, end, 973)).filter(Boolean);
        assert.ok(pixels.every(it => it.w > 0 && it.x >= 0));
        assert.ok(Math.abs(pixels.reduce((n, it) => n + it.w, 0) - 973) < 1e-5);
      }
  }
});
test('章节跟随视点与选区重置，片尾标题不泄露胜方', async () => {
  const { chapterEntries, chapterText } = await import('../studio/ruler.js');
  const p = blank();
  p.clips = [
    clip('night', { day: 1, duration: 2 }),
    clip('say', { channel: 'wolf', duration: 3 }),
    clip('day', { day: 2, duration: 3 }),
    clip('vote', { duration: 2 }),
    clip('reveal', { duration: 2 }),
    clip('title', { title: '人狼胜利', duration: 2 }),
  ];
  const plan = compile(p, 'public');
  assert.equal(chapterText(plan), '00:00 第 1 夜\n00:02 第 2 日\n00:05 第 2 日 · 投票\n00:07 身份揭晓\n00:09 结局');
  assert.match(chapterText(compile(p, 'wolf')), /00:05 第 2 日/);
  assert.equal(chapterText(plan, 60, 210), '00:00 第 2 日\n00:03 第 2 日 · 投票');
  assert.deepEqual(
    chapterEntries(plan, plan.entries.at(-2)).map(e => e.clip.type),
    ['reveal']
  );
  assert.equal(chapterEntries(plan, plan.entries[1]).length, 2);
});
