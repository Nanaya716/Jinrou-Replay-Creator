import { FONT_LIMITS, uid, validateFont, validFontHeader } from './model.js';

export const MAX_ASSETS = 5000;
export const MAX_VAULT_FILE_BYTES = 256 * 1024 * 1024;
const VAULT_SRC_ESTIMATE = 96;

export function checkProjectFileSize(file) {
  if (file.size > 225_000_000) throw new Error('工程文件超过 225 MB，请减少未使用的素材或拆分工程后保存。');
}

const mimeByExtension = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg',
};
const supportedMimes = new Set(Object.values(mimeByExtension));

export function isLocalServerOrigin() {
  return typeof window !== 'undefined'
    && /^https?:$/i.test(window.location?.protocol || '')
    && typeof globalThis.fetch === 'function';
}

export function checkMediaFiles(project, files) {
  const list = [...files];
  if (project.assets.length + list.length > MAX_ASSETS) {
    throw new Error(`导入后超过 ${MAX_ASSETS} 个素材，请减少选择。`);
  }
  const currentBytes = [...project.assets, ...(project.fonts || [])].reduce((sum, asset) => sum + asset.src.length, 0);
  for (const file of list) {
    if (file.size > MAX_VAULT_FILE_BYTES) throw new Error(`${file.name}：单个素材需小于 256 MB`);
  }
  if (currentBytes + list.length * VAULT_SRC_ESTIMATE > FONT_LIMITS.totalSourceLength) {
    throw new Error('当前工程已有过多内嵌素材，请刷新页面让软件自动转存至本地素材库后再导入。');
  }
}

export async function uploadToMediaVault(blob, mime, filename) {
  const response = await fetch('/api/media', {
    method: 'POST',
    headers: {
      'Content-Type': mime,
      'X-Replay-Import': '1',
      'X-Replay-Filename': encodeURIComponent(filename || 'media'),
    },
    body: blob,
  }).catch(() => { throw new Error('无法连接本地素材库，请重新启动编辑器后再导入。'); });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || '本地素材库保存失败');
  if (!/^assets\/imported\/[a-f0-9]{64}\.[a-z0-9]+$/.test(payload.src)) {
    throw new Error('本地素材库返回路径无效');
  }
  return payload.src;
}

export async function collectWorkspaceAssets(records, { includePresetFonts = false } = {}) {
  const paths = [...new Set(records.map(record => record.src).filter(src => !src.startsWith('data:')))];
  if (!paths.length && !includePresetFonts) return [];
  const response = await fetch('/api/workspace-assets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Replay-Import': '1',
      'X-Replay-Include-Font-Presets': includePresetFonts ? '1' : '0' },
    body: JSON.stringify(paths),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || '无法将工程引用的素材收集到 Workspace。');
  }
  return (await response.json()).missing;
}

export async function readMediaFile(file, type = '') {
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  const mime = supportedMimes.has(file.type) ? file.type : mimeByExtension[ext];
  if (!mime) throw new Error(file.name + '：不支持的文件类型');
  if (type && !mime.startsWith(type + '/')) throw new Error('请选择' + ({ image: '图片', video: '视频', audio: '音频' }[type]) + '文件。');
  if (file.size > MAX_VAULT_FILE_BYTES) throw new Error(file.name + '：单个素材需小于 256 MB');
  const src = await uploadToMediaVault(file, mime, file.name);
  return { id: uid(), name: file.name.slice(0, 200), type: mime.split('/')[0], src };
}

export async function offloadInlineAssets(project, { minAssetLength = 65536, thresholdTotal = 8 * 1024 * 1024 } = {}) {
  if (!isLocalServerOrigin() || !project?.assets?.length) return { migrated: 0, savedBytes: 0, replacements: new Map() };
  const inlineTotal = project.assets.reduce((sum, asset) => sum + (asset.src.startsWith('data:') ? asset.src.length : 0), 0);
  if (inlineTotal < thresholdTotal) return { migrated: 0, savedBytes: 0, replacements: new Map() };
  const replacements = new Map();
  let migrated = 0, savedBytes = 0;
  for (const asset of project.assets) {
    if (!asset.src.startsWith('data:') || asset.src.length < minAssetLength) continue;
    if (replacements.has(asset.src)) {
      migrated++;
      savedBytes += Math.max(0, asset.src.length - replacements.get(asset.src).length);
      continue;
    }
    try {
      const mimeMatch = asset.src.match(/^data:([^;,]+);base64,/i);
      if (!mimeMatch) continue;
      const mime = mimeMatch[1].toLowerCase();
      const blob = await (await fetch(asset.src)).blob();
      const vaultSrc = await uploadToMediaVault(blob, mime, asset.name);
      replacements.set(asset.src, vaultSrc);
      migrated++;
      savedBytes += Math.max(0, asset.src.length - vaultSrc.length);
    } catch {
      // Skip individual asset errors and keep original DataURL safely intact.
    }
  }
  return { migrated, savedBytes, replacements };
}

export async function mediaDuration(type, source) {
  const media = document.createElement(type);
  media.preload = 'metadata';
  let timeout;
  try {
    return await new Promise(resolve => {
      timeout = setTimeout(() => resolve(0), 5000);
      media.onloadedmetadata = () => resolve(media.duration);
      media.onerror = () => resolve(0);
      media.src = source;
    });
  } finally {
    clearTimeout(timeout);
    media.onloadedmetadata = media.onerror = null;
    media.removeAttribute('src'); media.load();
  }
}

export async function checkFontFile(font) {
  validateFont(font);
  try { await new FontFace('ReplayImportCheck', 'url("' + font.src + '")').load(); }
  catch { throw new Error('浏览器无法读取字体「' + font.name + '」，请检查文件是否完整。'); }
  return font;
}

export async function readFont(file) {
  const ext = /\.(ttf|otf|woff2?)$/i.exec(file.name)?.[1].toLowerCase();
  if (!ext) throw new Error('请选择 TTF、OTF、WOFF 或 WOFF2 字体文件。');
  const mime = 'font/' + ext;
  if (4 * Math.ceil(file.size / 3) + ('data:' + mime + ';base64,').length > FONT_LIMITS.sourceLength) {
    throw new Error('单个字体文件需小于约 37.5 MB。');
  }
  const name = file.name.slice(0, -ext.length - 1).trim().slice(0, 200) || '自定义字体';
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!validFontHeader(ext, file.size, String.fromCharCode(...header))) throw new Error('数据不是对应格式的字体。');
  const src = await uploadToMediaVault(file, mime, file.name);
  return checkFontFile({ id: uid(), name, src });
}
