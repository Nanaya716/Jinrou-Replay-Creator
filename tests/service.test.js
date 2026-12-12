import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from '../server.mjs';
import { blank, clip, uid } from '../studio/engine.js';

async function serverFixture(t) {
  const scratch = await mkdtemp(path.join(tmpdir(), 'replay-studio-'));
  const projectRoot = path.join(scratch, 'Workspace');
  const server = createServer({ projectRoot });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(scratch, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + '/api/studio/projects';
  const headers = { 'X-Studio': '2', Origin: base };
  const save = (id, revision, project) =>
    fetch(url + '?id=' + id, { method: 'POST', headers, body: JSON.stringify({ revision, project }) });
  const get = (id = '') => fetch(url + (id ? '?id=' + id : ''), { headers });
  return { base, url, headers, save, get, projectRoot, scratch };
}
test('工作台和经典版可用，工程/源码/端点不可被任意路径或外站读取', async t => {
  const { base, url, headers, projectRoot, scratch, get } = await serverFixture(t);
  assert.match(await (await fetch(base + '/')).text(), /studio\/app\.js/);
  assert.match(await (await fetch(base + '/index.html')).text(), /src\/app\.js/);
  for (const path of [
    '/.git/config',
    '/desktop/studio-projects.mjs',
    '/Workspace/projects/x.json',
    '/studio/%2e%2e%2fserver.mjs',
  ]) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { ...headers, Origin: 'http://example.org' } })).status, 403);
  assert.equal((await get('../secret')).status, 400);
  assert.equal((await get()).status, 200);
  const id = uid();
  await writeFile(path.join(scratch, 'secret.json'), '{}');
  await symlink(path.join(scratch, 'secret.json'), path.join(projectRoot, 'projects', id + '.json'));
  assert.equal((await get(id)).status, 400);
});
test('工程自动保存、并发保护、回读和上一版本', async t => {
  const { save, get, projectRoot } = await serverFixture(t);
  const id = uid();
  const project = blank('夜晚工程');
  project.clips.push(clip('say', { text: '今日は。' }));
  assert.deepEqual(await (await get()).json(), []);
  assert.equal((await (await save(id, 0, project)).json()).revision, 1);
  const old = structuredClone(project);
  project.clips[0].text = '明天见';
  const attempts = await Promise.all([save(id, 1, project), save(id, 1, project)]);
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
  assert.equal((await save(id, 1, project)).status, 409);
  assert.equal((await save(id, 2, { ...project, clips: [{}] })).status, 422);
  assert.deepEqual((await (await get(id)).json()).project, project);
  assert.deepEqual((await (await get(id + '&backup')).json()).project, old);
  assert.equal((await (await get()).json())[0].count, 1);
  assert.deepEqual((await readdir(path.join(projectRoot, 'projects'))).sort(), [id + '.bak', id + '.json']);
});
