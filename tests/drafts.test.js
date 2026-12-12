import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../studio/edit.js';
import { blank, clip } from '../studio/engine.js';
import { save, openProject } from '../studio/local.js';

test('示例首次保存建档，重复保存不冲掉旧备份，编辑期间串行落盘', async t => {
  const writes = [];
  let release;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const record = JSON.parse(options.body);
    writes.push(record);
    if (writes.length === 1)
      await new Promise(resolve => {
        release = resolve;
      });
    return Response.json({ revision: record.revision + 1 });
  });
  const p = blank();
  p.clips.push(clip('say', { text: '第一稿' }));
  const doc = new Editor(p);
  const first = save(doc);
  doc.change((p, c) => {
    c.text = '第二稿';
  });
  const second = save(doc);
  const third = save(doc);
  release();
  await Promise.all([first, second, third]);
  assert.equal(doc.revision, 2);
  assert.equal(doc.dirty, false);
  await save(doc);
  assert.deepEqual(
    writes.map(w => [w.revision, w.project.clips[0].text]),
    [
      [0, '第一稿'],
      [1, '第二稿'],
    ]
  );
});

test('保存冲突保留内存草稿，恢复备份创建新编号', async t => {
  const p = blank('冲突');
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'POST') return Response.json({ error: '需要另存副本' }, { status: 409 });
    return Response.json({ id: 'old-id', revision: 4, project: p });
  });
  const a = await openProject('old-id');
  a.change(p => {
    p.title = '未保存修改';
  });
  await assert.rejects(save(a), /另存副本/);
  assert.equal(a.dirty, true);
  assert.equal(a.revision, 4);
  assert.equal(a.project.title, '未保存修改');
  assert.equal(a.inflight, null);
  const restored = await openProject(a.id, true);
  assert.notEqual(restored.id, a.id);
  assert.equal(restored.revision, 0);
  assert.equal(restored.dirty, true);
  assert.match(restored.project.title, /恢复/);
});
