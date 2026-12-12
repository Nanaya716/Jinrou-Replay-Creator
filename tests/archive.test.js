import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip, person } from '../studio/engine.js';
import { mediaPaths, packProject, unpackProject } from '../studio/archive.js';
import { buildZip } from '../src/export.js';
import { crc32 } from '../src/media/zip.js';

function fixture() {
  const p = blank('试验');
  const a = 'assets/人物/三月.png',
    b = 'assets/b.jpg',
    c = 'assets/未出场.png',
    d = 'assets/main.wav';
  const track = { src: d, name: 'BGM', volume: 0.3 };
  p.music = track;
  p.cast = [
    {
      ...person('春'),
      avatar: a,
      portrait: b,
      faces: [
        { name: '正常', id: 'ok', src: a },
        { name: '笑', id: 'x', src: c },
      ],
    },
  ];
  p.style.day = b;
  p.clips = [
    clip('say', { speaker: p.cast[0].id, text: '早', bg: b, sound: track, score: track }),
    clip('night', { score: 'stop' }),
  ];
  return p;
}
const read = async path => new Blob([path]);
test('可携工程包按路径去重，包含未出场表情和中文文件名，导入重新关联', async () => {
  const p = fixture(),
    copy = structuredClone(p),
    files = mediaPaths(p);
  assert.equal(files.length, 4);
  const archive = await packProject(p, { read });
  const seen = [];
  const next = await unpackProject(archive, {
    install: async (blob, path) => {
      seen.push(path);
      assert.equal(await blob.text(), path);
      return path.replace('assets/', 'assets/restored/');
    },
  });
  assert.deepEqual(seen, files);
  assert.deepEqual(p, copy);
  assert.deepEqual(
    mediaPaths(next),
    files.map(path => path.replace('assets/', 'assets/restored/'))
  );
  assert.equal(next.clips[0].score.src, next.music.src);
  assert.equal(next.clips[1].score, 'stop');
  assert.equal(next.cast[0].faces[0].src, next.cast[0].avatar);
});
test('流式写入与 Blob 输出相同，兼容旧版 ZIP，已取消的导出不读素材', async () => {
  const p = fixture(),
    parts = [];
  const archive = await packProject(p, { read });
  await packProject(p, {
    read,
    sink: {
      async write(chunk) {
        parts.push(chunk);
      },
    },
  });
  assert.deepEqual(await archive.arrayBuffer(), await new Blob(parts).arrayBuffer());
  assert.equal(await crc32(new Blob(['123456789'])), 0xcbf43926);
  assert.equal((await buildZip([{ name: 'a.txt', blob: 'a' }])).type, 'application/zip');
  await assert.rejects(packProject(p, { signal: AbortSignal.abort(), read: () => assert.fail() }), {
    name: 'AbortError',
  });
});
test('发现坏包、重名、越界文件名时停止安装', async () => {
  const install = () => assert.fail();
  const bytes = new Uint8Array(await (await packProject(fixture(), { read })).arrayBuffer());
  bytes[58] ^= 1;
  await assert.rejects(unpackProject(new Blob([bytes]), { install }), /校验失败/);
  await assert.rejects(unpackProject(new Blob([bytes.slice(0, -20)]), { install }), /工程包/);
  for (const name of ['../secret.png', 'assets/../../secret.png', 'project.jinrou.json']) {
    const zip = await buildZip([
      { name: 'project.jinrou.json', blob: JSON.stringify(blank()) },
      { name, blob: 'data' },
    ]);
    await assert.rejects(unpackProject(zip, { install }), /无效或重复/);
  }
});
