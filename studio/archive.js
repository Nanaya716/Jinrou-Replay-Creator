import { buildZip, crc32 } from '../src/media/zip.js';
import { assetURL, isWorkspaceMediaPath, mediaMime } from '../src/media/source.js';
import { validate } from './engine.js';

const manifest = 'project.jinrou.json';
const fail = msg => {
  throw new Error('工程包' + msg);
};
const validName = path => isWorkspaceMediaPath(path) && !path.split('/').some(p => p === '.' || p === '..');

function walkMedia(project, visit) {
  const walk = (obj, key) => {
    if (obj?.[key]) obj[key] = visit(obj[key]);
  };
  walk(project.style, 'day');
  walk(project.style, 'night');
  walk(project.music, 'src');
  for (const asset of project.skin?.assets || []) walk(asset, 'src');
  for (const font of project.skin?.fonts || []) walk(font, 'src');
  for (const ch of project.cast) {
    walk(ch, 'exited');
    walk(ch, 'killed');
    walk(ch.classicSceneState, 'avatar');
    walk(ch.classicSceneState, 'portrait');
    walk(ch, 'avatar');
    walk(ch, 'portrait');
    for (const f of ch.faces) walk(f, 'src');
  }
  for (const c of project.clips) {
    walk(c, 'bg');
    walk(c.sound, 'src');
    walk(c.score, 'src');
  }
}
export function mediaPaths(p) {
  const paths = new Set();
  walkMedia(structuredClone(validate(p)), path => {
    if (!validName(path)) fail('中包含不支持的素材路径。');
    paths.add(path);
    return path;
  });
  return [...paths];
}

async function readLocalAsset(path, signal) {
  const response = await fetch('/' + assetURL(path), { signal, redirect: 'error' });
  if (!response.ok) throw new Error('无法打包缺失的素材 ' + path);
  return response.blob();
}

export async function packProject(project, { signal, sink, read = readLocalAsset, progress = () => {} } = {}) {
  const snapshot = structuredClone(project);
  const paths = mediaPaths(snapshot);
  async function* files() {
    yield { name: manifest, blob: JSON.stringify(snapshot) };
    let total = 0;
    for (const [i, path] of paths.entries()) {
      signal?.throwIfAborted();
      progress(i, paths.length);
      const blob = await read(path, signal);
      if (!blob.size || blob.size > 256 * 1024 * 1024) fail('素材大小异常 ' + path);
      total += blob.size;
      if (!sink && total > 512 * 1024 * 1024) fail('超过内存下载上限，请使用 Chrome 保存到磁盘。');
      yield { name: path, blob };
    }
    progress(paths.length, paths.length);
  }
  return buildZip(files(), signal, sink);
}

// Accept only the stored, UTF-8, single-disk package written above. Never extract paths to disk.
export async function unpackProject(file, { signal, install, progress = () => {} }) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const range = async (start, length) => {
    if (start < 0 || start + length > file.size) fail('已损坏或不完整。');
    return new DataView(await file.slice(start, start + length).arrayBuffer());
  };
  const eocd = await range(file.size - 22, 22);
  const count = eocd.getUint16(10, true);
  const start = eocd.getUint32(16, true);
  const length = eocd.getUint32(12, true);
  if (
    eocd.getUint32(0, true) !== 0x06054b50 ||
    !count ||
    length > 16 * 1024 * 1024 ||
    start + length !== file.size - 22 ||
    eocd.getUint16(8, true) !== count ||
    eocd.getUint32(4, true) !== 0
  )
    fail('格式不受支持，请选择工作台备份的 ZIP 文件。');
  const directory = await range(start, length);
  const records = new Map();
  let pos = 0,
    boundary = 0;
  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted();
    if (
      pos + 46 > length ||
      directory.getUint32(pos, true) !== 0x02014b50 ||
      directory.getUint16(pos + 8, true) !== 0x0800 ||
      directory.getUint16(pos + 10, true) !== 0
    )
      fail('条目不受支持。');
    const nameSize = directory.getUint16(pos + 28, true);
    if (pos + 46 + nameSize > length) fail('目录损坏。');
    const path = decoder.decode(new Uint8Array(directory.buffer, pos + 46, nameSize));
    if (records.has(path) || (path !== manifest && !validName(path))) fail('包含无效或重复的文件名。');
    const size = directory.getUint32(pos + 24, true);
    const offset = directory.getUint32(pos + 42, true);
    const crc = directory.getUint32(pos + 16, true);
    if (
      !size ||
      offset !== boundary ||
      directory.getUint32(pos + 20, true) !== size ||
      size > (path === manifest ? 24 : 256) * 1024 * 1024
    )
      fail('条目大小或偏移无效。');
    boundary = offset + 30 + nameSize + size;
    if (boundary > start) fail('数据越界。');
    records.set(path, { size, offset, nameSize, crc });
    pos += 46 + nameSize;
  }
  if (pos !== length || boundary !== start || !records.has(manifest)) fail('缺少剧本或文件不完整。');
  const read = async path => {
    if (!records.has(path)) fail('内找不到 ' + path);
    const { size, offset, nameSize, crc } = records.get(path);
    const h = await range(offset, 30 + nameSize);
    if (
      h.getUint32(0, true) !== 0x04034b50 ||
      h.getUint16(8, true) !== 0 ||
      h.getUint32(14, true) !== crc ||
      h.getUint32(18, true) !== size ||
      h.getUint32(22, true) !== size ||
      h.getUint16(26, true) !== nameSize ||
      h.getUint16(28, true) !== 0 ||
      decoder.decode(new Uint8Array(h.buffer, 30)) !== path
    )
      fail('文件头无效。');
    const from = offset + 30 + nameSize;
    const blob = file.slice(
      from,
      from + size,
      mediaMime[path.split('.').at(-1).toLowerCase()] || 'application/json'
    );
    if ((await crc32(blob, signal)) !== crc) fail('校验失败 ' + path);
    return blob;
  };
  const p = validate(JSON.parse(await (await read(manifest)).text()));
  const paths = mediaPaths(p);
  if (paths.length !== records.size - 1 || paths.some(path => !records.has(path))) fail('素材清单与剧本不匹配。');
  const mapped = new Map();
  for (const [i, path] of paths.entries()) {
    signal?.throwIfAborted();
    progress(i, paths.length);
    const blob = await read(path);
    const src = await install(blob, path, signal);
    if (!validName(src)) fail('素材入库失败。');
    mapped.set(path, src);
  }
  walkMedia(p, path => mapped.get(path));
  progress(paths.length, paths.length);
  return validate(p);
}
