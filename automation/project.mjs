import { constants } from 'node:fs';
import { open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { validateProject } from '../src/model.js';
import { checkProjectFileSize } from '../src/local-files.js';

const revisionOf = bytes => createHash('sha256').update(bytes).digest('hex');

async function readProject(file) {
  const handle = await open(file, 'r');
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new Error('请选择已保存的 Replay 工程 JSON。');
    checkProjectFileSize(before);
    const bytes = await handle.readFile();
    checkProjectFileSize({ size: bytes.length });
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { project: validateProject(JSON.parse(text)), revision: revisionOf(bytes), mode: before.mode & 0o777 };
  } finally { await handle.close(); }
}

export async function openProjectFile(filename, { writable = false } = {}) {
  if (!filename || !/\.json$/i.test(filename)) throw new Error('请用 --project 指定一个已保存的 Replay 工程 JSON。');
  const file = await realpath(resolve(filename));
  if (!/\.json$/i.test(file)) throw new Error('工程实际文件须以 .json 结尾。');
  const read = () => readProject(file);
  await read();
  return {
    name: basename(file), writable, read,
    async save(project, expectedRevision, mode) {
      if (!writable) throw new Error('当前会话为只读。用 --write 启动后才可保存。');
      const bytes = Buffer.from(JSON.stringify(validateProject(project)) + '\n');
      checkProjectFileSize({ size: bytes.length });
      const lockPath = `${file}.ai.lock`;
      const pending = join(dirname(file), `.${randomUUID()}.ai.tmp`);
      const lock = await open(lockPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600).catch(error => {
        if (error.code === 'EEXIST') throw new Error('另一个 AI 会话正在保存此工程。请稍后重新读取。');
        throw error;
      });
      let created = false;
      try {
        const check = async () => {
          if (revisionOf(await readFile(file)) !== expectedRevision) throw new Error('工程已发生变化，请重新读取后再修改。');
        };
        await check();
        const handle = await open(pending, 'wx', mode);
        created = true;
        try { await handle.writeFile(bytes); await handle.sync(); }
        finally { await handle.close(); }
        await check();
        await rename(pending, file);
        created = false;
        return revisionOf(bytes);
      } finally {
        try { if (created) await unlink(pending); }
        finally { await lock.close(); await unlink(lockPath); }
      }
    },
  };
}
