import { compile, srt, uid } from './engine.js';
import { movieFilename, renderMovie } from './movie.js';
import { exportFileStem } from '../src/media/encoding.js';

export function editionPlans(project) {
  return ['shared', 'wolf'].map(view => compile(project, view));
}

// Both playlists use the same snapshot. A cancelled second pass keeps the first completed edition.
export async function exportEditions(
  project,
  plans,
  parent,
  { height, signal, onProgress, encoder = renderMovie }
) {
  const length = plans.reduce((n, plan) => n + plan.frames, 0);
  if (!length || plans.some(plan => !plan.frames)) throw new Error('两个视点都需要有可见片段。');
  signal.throwIfAborted();
  const folder = await parent.getDirectoryHandle(
    exportFileStem(project.title).slice(0, 70) + '-双视点-' + uid().slice(0, 8),
    { create: true }
  );
  let done = 0;
  for (const [i, plan] of plans.entries()) {
    signal.throwIfAborted();
    const prefix = i === 0 ? 'P1 · 共有者　' : 'P2 · 人狼　';
    const name = 'P' + (i + 1) + '-' + movieFilename(project, plan);
    const handle = await folder.getFileHandle(name, { create: true });
    try {
      await encoder(project, plan, {
        height,
        signal,
        handle,
        onProgress: (v, msg) => onProgress((done + plan.frames * v) / length, prefix + msg),
      });
    } catch (error) {
      // Only discard the empty file reserved by this new job.
      if ((await handle.getFile().catch(() => null))?.size === 0) await folder.removeEntry(name).catch(() => {});
      throw error;
    }
    done += plan.frames;
    const text = srt(plan, project);
    if (text) {
      const sub = await folder.getFileHandle(name.replace(/\.mp4$/, '.srt'), { create: true });
      const file = await sub.createWritable();
      try {
        await file.write(text);
        await file.close();
      } catch (err) {
        await file.abort().catch(() => {});
        throw err;
      }
    }
  }
  return folder.name;
}
