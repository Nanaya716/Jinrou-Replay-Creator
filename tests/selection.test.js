import assert from 'node:assert/strict';
import test from 'node:test';
import { blank, clip, person } from '../studio/engine.js';
import { Editor } from '../studio/edit.js';
import { visibleRange, planEdit, applyEdit } from '../studio/selection.js';

function village() {
  const p = blank();
  p.cast = [person('一'), person('二')];
  p.clips = [
    clip('day'),
    clip('say', {
      speaker: p.cast[0].id,
      text: '山上看山',
      cues: [
        { at: 2, pause: 1 },
        { at: 4, pause: 0.5 },
      ],
    }),
    clip('say', { text: '山', channel: 'wolf' }),
    clip('say', { text: '山', speaker: p.cast[1].id }),
    clip('night'),
  ];
  const doc = new Editor(p);
  doc.switchView('public');
  return doc;
}
test('倒选范围不波及隐藏频道或未命中的搜索结果，统一撤销和重做', () => {
  const doc = village(),
    p = doc.project;
  const ids = p.clips.map(c => c.id);
  const range = visibleRange(doc.plan, ids[4], ids[0], new Set(ids.slice(1, 4)));
  assert.deepEqual(
    range.map(e => e.index),
    [1, 3]
  );
  const edit = planEdit(p, range, { kind: 'channel', channel: 'shared' });
  doc.change(p => applyEdit(p, edit));
  assert.equal(doc.plan.entries.length, 2);
  assert.equal(p.clips[2].channel, 'wolf');
  doc.undo();
  assert.equal(doc.plan.entries.length, 4);
  doc.undo(true);
  assert.equal(doc.plan.entries.length, 2);
});
test('批量替换中的每处停顿跟着原字移动，筛选角色不修改他人发言', () => {
  const doc = village(),
    p = doc.project;
  const edits = planEdit(p, doc.plan.entries, {
    kind: 'replace',
    find: '山',
    replacement: '北山',
    filter: p.cast[0].id,
  });
  assert.equal(edits.size, 1);
  assert.equal(p.clips[1].text, '山上看山');
  applyEdit(p, edits);
  assert.equal(p.clips[1].text, '北山上看北山');
  assert.deepEqual(
    p.clips[1].cues.map(c => c.at),
    [3, 6]
  );
  assert.equal(p.clips[3].text, '山');
});
test('改字速可保留固定时长，更换人物清除失效表情', () => {
  const doc = village(),
    p = doc.project;
  Object.assign(p.clips[1], { duration: 5, face: 'old' });
  p.clips[1].cues[0].face = 'old';
  applyEdit(p, planEdit(p, doc.plan.entries, { kind: 'timing', speed: 14, hold: 2, reset: false }));
  assert.equal(p.clips[1].duration, 5);
  applyEdit(p, planEdit(p, doc.plan.entries, { kind: 'speaker', speaker: p.cast[1].id }));
  assert.equal(p.clips[1].face, '');
  assert.equal(p.clips[1].cues[0].face, undefined);
  assert.equal(p.clips[1].cues[0].pause, 1);
  assert.equal(p.clips[0].speaker, '');
  assert.throws(() => planEdit(p, doc.plan.entries, { kind: 'timing', speed: 0, hold: 2 }));
});
