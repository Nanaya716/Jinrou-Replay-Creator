import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip } from '../studio/engine.js';
import { editionPlans, exportEditions } from '../studio/batch.js';

function fixture() {
  const p = blank('双视角');
  for (const channel of ['public', 'shared', 'wolf'])
    p.clips.push(clip('say', { channel, text: channel, duration: 1 }));
  const files = new Map();
  const dir = {
    async getDirectoryHandle(name) {
      this.name = name;
      return this;
    },
    async getFileHandle(name) {
      files.set(name, '');
      return {
        name,
        async getFile() {
          return { size: files.get(name).length };
        },
        async createWritable() {
          return {
            async write(s) {
              files.set(name, s);
            },
            async close() {},
          };
        },
      };
    },
    async removeEntry(name) {
      files.delete(name);
    },
  };
  return { p, files, dir };
}
test('双版本按顺序生成独立视频与字幕，字幕不夹带另一路夜话', async () => {
  const { p, files, dir } = fixture();
  const calls = [];
  const encoder = async (p, plan, { handle, onProgress }) => {
    files.set(handle.name, 'MP4');
    onProgress(1, 'OK');
  };
  await exportEditions(p, editionPlans(p), dir, {
    signal: new AbortController().signal,
    encoder,
    onProgress: f => calls.push(f),
  });
  assert.deepEqual(calls, [0.5, 1]);
  assert.equal(files.size, 4);
  const [a, b] = Array.from(files)
    .filter(([name]) => name.endsWith('.srt'))
    .map(([, content]) => content);
  assert.match(a, /shared/);
  assert.doesNotMatch(a, /wolf/);
  assert.match(b, /wolf/);
  assert.doesNotMatch(b, /shared/);
});
test('取消第二个版本时，保留已完成版本并清除空占位', async () => {
  const { p, files, dir } = fixture();
  const encoder = async (p, plan, { handle }) => {
    if (plan.view === 'wolf') throw new Error('取消');
    files.set(handle.name, 'MP4');
  };
  await assert.rejects(
    exportEditions(p, editionPlans(p), dir, {
      signal: new AbortController().signal,
      encoder,
      onProgress: () => {},
    }),
    /取消/
  );
  assert.equal(files.size, 2);
  assert.ok([...files.keys()].every(s => s.startsWith('P1-')));
});
