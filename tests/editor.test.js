import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip, person, validate } from '../studio/engine.js';
import { Editor, moveClip, splitSpeech, updateSpeech } from '../studio/edit.js';
import { glyphs } from '../studio/typography.js';
import { subtitleWipeRows, textLayout } from '../src/text-layout.js';

test('拼写订正按字素移动换脸点，在光标处拆句只带走后半句的停顿', () => {
  const line = clip('say', {
    text: '昨晚👩🏻‍💻，我查了北。',
    face: 'a',
    sound: { name: '原声' },
    ref: 'prev',
    claim: '占卜师',
    cues: [
      { at: 3, pause: 0.3, face: 'b' },
      { at: 8, pause: 0.5, face: 'c' },
    ],
  });
  updateSpeech(line, '就在昨晚👩🏻‍💻，我查了北。');
  assert.deepEqual(
    line.cues.map(c => c.at),
    [5, 10]
  );
  const [a, b] = splitSpeech(line, 6);
  assert.equal(a.text, '就在昨晚👩🏻‍💻，');
  assert.equal(b.text, '我查了北。');
  assert.deepEqual(b.cues, [{ at: 4, pause: 0.5, face: 'c' }]);
  assert.equal(b.face, 'b');
  assert.equal(a.id, line.id);
  assert.notEqual(b.id, a.id);
  assert.ok(!b.sound && !b.claim && !b.ref);
  assert.throws(() => splitSpeech(line, 0));
});

test('连续写作合并撤销，跨片段操作分开，撤销后再写入会清空重做', () => {
  const p = blank();
  p.clips = [clip(), clip()];
  const doc = new Editor(p);
  for (const v of ['早', '早上', '早上好'])
    doc.change((p, c) => {
      c.text = v;
    }, 'text');
  assert.equal(doc.past.length, 1);
  doc.select(p.clips[1].id);
  doc.change((p, c) => {
    c.text = '好';
  }, 'text');
  doc.undo();
  assert.equal(doc.item.text, '');
  doc.undo();
  assert.equal(doc.project.clips[0].text, '');
  doc.undo(true);
  assert.equal(doc.project.clips[0].text, '早上好');
  doc.change((p, c) => {
    c.text = '新';
  }, 'text');
  assert.equal(doc.future.length, 0);
  assert.throws(() =>
    doc.change((p, c) => {
      c.speed = -1;
    })
  );
  assert.equal(doc.item.speed, undefined);
  assert.equal(doc.item.text, '新');
});

test('视点切换定位到最近可见片段，移动使用稳定 id，删除最后一句安全', () => {
  const p = blank();
  const a = clip(),
    b = clip('say', { channel: 'wolf' }),
    c = clip('vote');
  p.clips = [a, b, c];
  const doc = new Editor(p);
  doc.select(b.id);
  doc.switchView('public');
  assert.equal(doc.item.id, c.id);
  doc.change(p => {
    moveClip(p, c.id, a.id);
  });
  assert.equal(doc.entry.index, 0);
  assert.equal(doc.item.id, c.id);
  doc.change(p => {
    p.clips = [];
  });
  assert.equal(doc.entry, undefined);
  assert.equal(doc.plan.frames, 0);
  doc.undo();
  assert.equal(doc.item.id, c.id);
});
test('原模板的连续字幕先按完整台词排版，露字时只改变裁切宽度', () => {
  const ctx = {
    measureText(text) {
      return { width: [...text].length * 10 };
    },
  };
  const layer = {
    text: '甲乙丙丁\n小林',
    x: 40,
    y: 835,
    w: 30,
    h: 211,
    fontSize: 36,
    lineHeight: 46,
    revealPosition: 1.5,
  };
  const lines = textLayout(ctx, layer.text, layer.w);
  const a = subtitleWipeRows(ctx, layer, lines);
  assert.deepEqual(
    a.map(row => [row.text, row.x, row.y, row.revealWidth]),
    [['甲乙丙', 40, 835, 15]]
  );
  layer.revealPosition = 3.5;
  const b = subtitleWipeRows(ctx, layer, lines);
  assert.equal(b[0].text, a[0].text);
  assert.equal(b[1].revealWidth, 5);
  assert.equal(b[1].y, 881);
  assert.equal(glyphs('小林👩🏻‍💻').length, 3);
});
test('新工程为空，项目素材拒绝跨目录和网络地址', () => {
  const p = blank();
  assert.deepEqual(p.cast, []);
  assert.deepEqual(p.clips, []);
  const ch = person('山');
  p.cast.push(ch);
  for (const src of [
    'file:///x.png',
    'https://example.net/a.png',
    'assets/../outside.jpg',
    'assets/%2e%2E/a.jpg',
  ]) {
    ch.portrait = src;
    assert.throws(() => validate(p));
  }
});
