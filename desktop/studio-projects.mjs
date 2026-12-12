import path from 'node:path';
import { open, readdir, readFile, realpath, rename, stat, writeFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { within, workspaceDirectory } from './media-vault.mjs';
import { validate } from '../studio/engine.js';

const projectId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;
const fail = (status, message) => Object.assign(new Error(message), { status });
const limit = 24 * 1024 * 1024;

async function readProject(folder, file, optional = false) {
  try {
    const safe = await realpath(path.join(folder, file));
    if (!within(folder, safe)) throw fail(400, '工程必须位于工作区中。');
    if ((await stat(safe)).size > limit) throw fail(413, '工程超过 24 MB。');
    return JSON.parse(await readFile(safe, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      if (optional) return null;
      throw fail(404, '找不到这份本地工程。');
    }
    throw error;
  }
}

// One running server serializes saves by id. Old tabs cannot silently overwrite a newer draft.
export function projectService(workspace) {
  const locks = new Set();
  return async function serve(req, res, url) {
    const respond = (status, data) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.end(JSON.stringify(data));
    };
    try {
      if (
        req.headers['x-studio'] !== '2' ||
        (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
      )
        throw fail(403, '请从本机工作台访问。');
      const id = url.searchParams.get('id');
      if (id !== null && !projectId.test(id)) throw fail(400, '无效的工程编号。');
      const dir = await workspaceDirectory(workspace, ['projects']);
      if (req.method === 'GET') {
        if (url.pathname === '/api/studio/example') {
          return respond(
            200,
            await readProject(await realpath(workspace), 'replays/15人听狂村示例工程.json', true)
          );
        }
        if (id)
          return respond(200, await readProject(dir, id + (url.searchParams.has('backup') ? '.bak' : '.json')));
        const list = [];
        for (const file of await readdir(dir)) {
          if (!file.endsWith('.json') || !projectId.test(file.slice(0, -5))) continue;
          try {
            const { id, updated, revision, project } = await readProject(dir, file);
            if (file === id + '.json')
              list.push({
                id,
                updated,
                revision,
                title: project.title,
                count: project.clips.length,
                people: project.cast.length,
              });
          } catch {
            list.push({ id: file.slice(0, -5), title: '工程读取失败，可尝试恢复备份', broken: true });
          }
        }
        return respond(
          200,
          list.sort((a, b) => (b.updated || 0) - (a.updated || 0))
        );
      }
      if (req.method !== 'POST' || !id || url.pathname !== '/api/studio/projects')
        throw fail(405, '不支持该操作。');
      if (req.headers.origin !== 'http://' + req.headers.host) throw fail(403, '只允许工作台保存工程。');
      const data = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > limit - 1024) throw fail(413, '工程过大，请拆分后保存。');
        data.push(chunk);
      }
      let record;
      try {
        record = JSON.parse(Buffer.concat(data).toString('utf8'));
        validate(record.project);
      } catch (e) {
        throw fail(422, e.message || '工程格式错误。');
      }
      if (locks.has(id)) throw fail(409, '另一个窗口正在保存，请另存副本。');
      locks.add(id);
      const temp = path.join(dir, randomUUID() + '.tmp');
      try {
        const old = await readProject(dir, id + '.json', true);
        if ((old?.revision ?? 0) !== record.revision)
          throw fail(409, '其他窗口已更新此工程。请另存副本以保留本次修改。');
        const meta = { id, updated: Date.now(), revision: record.revision + 1 };
        const handle = await open(temp, 'wx');
        try {
          await handle.writeFile(JSON.stringify({ ...meta, project: record.project }));
          await handle.sync();
        } finally {
          await handle.close();
        }
        if (old) {
          await writeFile(temp + '.bak', JSON.stringify(old), { flag: 'wx' });
          await rename(temp + '.bak', path.join(dir, id + '.bak'));
        }
        await rename(temp, path.join(dir, id + '.json'));
        respond(200, meta);
      } finally {
        locks.delete(id);
        await Promise.all([temp, temp + '.bak'].map(p => rm(p, { force: true }).catch(() => {})));
      }
    } catch (e) {
      if (!res.headersSent)
        respond(e.status || 500, {
          error: e.status ? e.message : '无法读写本地工程，请检查工作区权限和磁盘空间。',
        });
    }
  };
}
