import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { typefaces } from '../src/fonts.js';
import { makeClip, timeline, validateProject } from '../src/model.js';
import { resolvedLayers } from '../src/rendering/frame-layers.js';
import { PSD_ROSTER_FIELDS, PSD_ROSTER_PRESET } from '../src/roster.js';
import { addVillagePlayer } from '../src/village-kit.js';
import { defaultDay, defaultNight, defaultSkin } from '../studio/default-skin.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundled = 'templates/default-skin';
const imagePaths = defaultSkin.assets.map(asset => asset.src);
const fontPaths = [typefaces.wenkai.file, typefaces.wenkai.bold].map(file => `assets/fonts/${file}`);
const layerById = (layers, id) => layers.find(layer => layer.id === id);
const bounds = ({ x, y, w, h }) => [x, y, w, h];

test('默认 PSD 仅含全局布景、空记录、引用和计数', () => {
  const project = JSON.parse(JSON.stringify(defaultSkin));
  validateProject(project);
  assert.deepEqual([project.version, project.width, project.height, project.fps], [1, 1920, 1080, 30]);
  for (const key of ['characters', 'clips', 'fonts', 'prefabs']) assert.deepEqual(project[key], []);
  assert(!project.layers.some(layer => layer.roster || layer.clipId || layer.id.startsWith('village-final-cell-')));
  const notes = project.layers.filter(
    layer => layer.note?.groupId === 'village-final-notes' && layer.type === 'text'
  );
  assert.deepEqual(
    notes.map(layer => [layer.text, ...bounds(layer)]),
    [
      ['', 881, 26, 1020, 494],
      ['处刑：', 881, 520, 1020, 76],
      ['死体：', 881, 596, 1020, 199],
    ]
  );
  assert(project.layers.filter(layer => layer.note).every(layer => layer.note.changes.length === 0));
  for (const layer of project.layers.filter(layer => layer.replyPart)) {
    assert.deepEqual(bounds(layer), bounds(project.replyLayout[layer.replyPart]));
  }
  const day = layerById(project.layers, 'village-final-day');
  const count = layerById(project.layers, PSD_ROSTER_FIELDS[2]);
  assert.deepEqual(
    day.psdTextFrames.map(frame => frame.text),
    Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 日`)
  );
  assert.deepEqual(
    count.psdTextFrames.map(frame => frame.text),
    Array.from({ length: 31 }, (_, i) => String(i))
  );
  assert(imagePaths.includes(defaultDay) && imagePaths.includes(defaultNight));
  assert.equal(project.layers.filter(layer => layer.channelArt?.shared && layer.channelArt?.wolves).length, 5);
  assert.deepEqual(bounds(layerById(project.layers, PSD_ROSTER_PRESET)), [100, 716, 88, 88]);
});

test('1、15 和 30 人使用原版名单框、频道素材与数字光栅', () => {
  const project = structuredClone(defaultSkin);
  const frameTemplate = layerById(project.layers, 'village-final-roster-frame');
  const bgId = project.assets.find(asset => asset.src === defaultNight).id;
  const players = [];
  const publicClip = makeClip('', '普通讨论');
  const sharedClip = {
    ...makeClip('', '共有频道'),
    scenery: { name: '共有频道', channel: 'shared', assetId: bgId },
  };
  const wolvesClip = {
    ...makeClip('', '人狼频道'),
    scenery: { name: '人狼频道', channel: 'wolves', assetId: bgId },
  };
  project.clips = [publicClip, sharedClip, wolvesClip];
  for (const total of [1, 15, 30]) {
    while (players.length < total)
      players.push(addVillagePlayer(project, { name: `测试用户 ${players.length + 1}` }));
    validateProject(project);
    if (total === 15) {
      assert.deepEqual(bounds(players[0]), [8, 72, 88, 88]);
      assert.deepEqual(bounds(players.at(-1)), [8, 716, 88, 88]);
      assert.deepEqual(bounds(layerById(project.layers, PSD_ROSTER_FIELDS[1])), [110, 723, 65, 32]);
      assert.deepEqual(bounds(layerById(project.layers, PSD_ROSTER_FIELDS[2])), [100, 760, 91, 46]);
    }
    assert.equal(project.layers.filter(layer => layer.id.startsWith('village-final-cell-')).length, total);
    assert.equal(new Set(players.map(player => `${player.x},${player.y}`)).size, total);
    const sidebar = layerById(project.layers, 'village-final-sidebar');
    assert(players.every(({ x, y, w, h }) => x >= 0 && y >= 72 && x + w < sidebar.w && y + h <= sidebar.h));
    for (const { clip, start } of timeline(project)) {
      const channel = clip.scenery?.channel || 'normal';
      const layers = resolvedLayers(project, start + 0.1);
      const frame = layerById(layers, 'village-final-cell-' + players[0].id);
      assert.equal(frame.assetId, frameTemplate.channelArt[channel] || frameTemplate.assetId);
      assert.deepEqual(frame.slice, frameTemplate.slice);
      const count = layerById(layers, PSD_ROSTER_FIELDS[2]);
      assert.equal(count.assetId, layerById(project.layers, count.id).psdTextFrames[total].assetId);
      if (clip.scenery) assert.equal(layerById(layers, 'village-final-background').assetId, bgId);
    }
  }
});

test('没有 Workspace 或 Python 的安装可以读取全部默认素材', async t => {
  const install = await mkdtemp(path.join(tmpdir(), 'replay-default-skin-'));
  t.after(() => rm(install, { recursive: true, force: true }));
  await Promise.all(
    ['package.json', 'server.mjs', 'desktop', 'src', 'studio', bundled].map(name =>
      cp(path.join(root, name), path.join(install, name), { recursive: true })
    )
  );
  const { createServer } = await import(pathToFileURL(path.join(install, 'server.mjs')).href);
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const none = 'assets/imported/missing.png';
  const paths = [...imagePaths, ...fontPaths];
  for (const name of paths) {
    const response = await fetch(`${base}/${name}`, { method: 'HEAD' });
    assert.equal(response.status, 200, name);
    assert(Number(response.headers.get('content-length')) > 0, name);
    const originalHash = /assets\/imported\/([a-f0-9]{64})\.png$/.exec(name)?.[1];
    if (originalHash) {
      const bytes = await readFile(path.join(install, bundled, name));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), originalHash, name);
    }
  }
  const license = await readFile(path.join(install, bundled, 'assets/fonts/LXGWWenKai-OFL.txt'), 'utf8');
  assert.match(license, /SIL OPEN FONT LICENSE/);
  const response = await fetch(`${base}/api/workspace-assets`, {
    method: 'POST',
    headers: { Origin: base },
    body: JSON.stringify([...paths, none]),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { missing: [none] });
  assert.equal((await fetch(`${base}/${none}`, { method: 'HEAD' })).status, 404);
  assert.equal((await fetch(`${base}/${bundled}/${defaultDay}`, { method: 'HEAD' })).status, 404);
  const prefix = await fetch(`${base}/${defaultDay}`, { headers: { Range: 'bytes=0-7' } });
  assert.equal(prefix.status, 206);
  assert.deepEqual(Buffer.from(await prefix.arrayBuffer()), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const workspace = path.join(install, 'Workspace');
  await assert.rejects(access(workspace), { code: 'ENOENT' });
  const userNight = path.join(workspace, defaultNight);
  await mkdir(path.dirname(userNight), { recursive: true });
  await writeFile(userNight, 'workspace override');
  assert.equal(await (await fetch(`${base}/${defaultNight}`)).text(), 'workspace override');
});
