import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, realpath, rename, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

export const MAX_UPLOAD_BYTES = 256 * 1024 * 1024;

export function within(base, target) {
  const relative = path.relative(base, target);
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

export async function workspaceDirectory(workspace, parts) {
  await mkdir(workspace, { recursive: true });
  const base = await realpath(workspace);
  let directory = base;
  for (const part of parts) {
    const child = path.join(directory, part);
    await mkdir(child, { recursive: true });
    directory = await realpath(child);
    if (!within(base, directory)) throw new Error('素材目录须位于 Workspace 内。');
  }
  return directory;
}

// Publish only complete files. Concurrent imports with the same digest have identical bytes.
export async function storeMedia(directory, chunks, extension) {
  const temporary = path.join(directory, '.upload-' + randomUUID() + '.tmp');
  const hash = createHash('sha256');
  let size = 0;
  try {
    async function* measured() {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > MAX_UPLOAD_BYTES) throw Object.assign(new Error('单个素材需小于 256 MB。'), { status: 413 });
        hash.update(chunk);
        yield chunk;
      }
    }
    await pipeline(measured(), createWriteStream(temporary, { flags: 'wx' }));
    if (!size) throw Object.assign(new Error('素材文件为空。'), { status: 400 });
    const filename = hash.digest('hex') + '.' + extension;
    const target = path.join(directory, filename);
    try {
      await access(target);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await rename(temporary, target).catch(async failure => {
        // On Windows another import can finish while this file is being published.
        if (!['EPERM', 'EEXIST'].includes(failure.code)) throw failure;
        await access(target);
      });
    }
    return { src: 'assets/imported/' + filename, size };
  } finally {
    await rm(temporary, { force: true });
  }
}
