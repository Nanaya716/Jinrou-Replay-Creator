import { templateBytes, defaultDay, templateDigest } from './default-skin.js';
import { cleanSkin } from './skin.js';
import { person, blank, uid } from './engine.js';
import { isWorkspaceMediaPath } from '../src/media/source.js';

// A returning cast can be reused without carrying role spoilers, statements or vote history forward.
export function newSeason(source, title) {
  const project = blank(title);
  project.style = structuredClone(source.style);
  if (source.skin) project.skin = cleanSkin(source.skin);
  if (source.skinName) project.skinName = source.skinName;
  project.cast = source.cast.map(ch => {
    const { name, avatar, portrait, faces, zoom, offsetX, offsetY } = ch;
    const next = { ...person(name), avatar, portrait, zoom, offsetX, offsetY };
    if (ch.exited) next.exited = ch.exited;
    if (ch.killed) next.killed = ch.killed;
    if (ch.originalPose) next.originalPose = structuredClone(ch.originalPose);
    next.faces = faces.map(f => {
      const face = structuredClone(f);
      face.id = uid();
      if (next.originalPose?.defaultExpressionId === f.id) next.originalPose.defaultExpressionId = face.id;
      return face;
    });
    return next;
  });
  return project;
}

export function matchPsd(project, document) {
  const cast = structuredClone(project.cast);
  const keys = new Set();
  let added = 0,
    updated = 0;
  for (const c of document.characters || []) {
    const name = c.name?.trim();
    if (!name || !isWorkspaceMediaPath(c.avatarSrc, 'image')) continue;
    const key = name.normalize('NFKC');
    if (keys.has(key)) throw new Error('PSD 中有重名角色「' + name + '」，请先在图层中区分。');
    keys.add(key);
    let dest = cast.find(ch => ch.name.trim().normalize('NFKC') === key);
    if (!dest) {
      cast.push((dest = person(name)));
      added++;
    } else updated++;
    dest.avatar = c.avatarSrc;
    if (isWorkspaceMediaPath(c.deadSrc, 'image')) dest.exited = dest.killed = c.deadSrc;
    else {
      delete dest.exited;
      delete dest.killed;
    }
  }
  if (cast.length > 30) throw new Error('合并后的名单超过 30 人，请先核对姓名或新建空工程。');
  const background = document.bundledTemplate
    ? defaultDay
    : document.layers?.find(l => l.role === 'background' && l.visible && isWorkspaceMediaPath(l.src, 'image'))?.src;
  if (!added && !updated && !background) throw new Error('未发现头像或背景。请使用示例 PSD 的图层命名。');
  return { cast, added, updated, background };
}

export async function readPsd(file) {
  const res = await fetch('/api/import-psd', {
    method: 'POST',
    body: file,
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Replay-Import': '1',
      'X-Replay-Import-Scope': 'roster',
    },
  });
  const parsed = await res.json();
  if (!res.ok) throw new Error(parsed.error || '无法解析 PSD。');
  // PSD extraction on another machine may rasterize fonts differently. Only use the
  // bundled, authored text and geometry for the byte-identical original PSD.
  if (file.size === templateBytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
    parsed.bundledTemplate = Array.from(hash, n => n.toString(16).padStart(2, '0')).join('') === templateDigest;
  }
  return parsed;
}
