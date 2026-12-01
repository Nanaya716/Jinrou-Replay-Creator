import { uid, validateFont, validFontHeader } from './model.js';
import { assetURL, mediaMime } from './media/source.js';

export const MAX_ASSETS = 5000;
export const MAX_VAULT_FILE_BYTES = 256 * 1024 * 1024;

export function checkProjectFileSize(file) {
  if (file.size > 225_000_000) throw new Error('工程文件超过 225 MB，请减少未使用的素材或拆分工程后保存。');
}

const supportedMimes = new Set(Object.values(mediaMime).filter(mime => !mime.startsWith('font/')));
supportedMimes.add('audio/webm');

export function checkMediaFiles(project, files) {
  const list = [...files];
  if (project.assets.length + list.length > MAX_ASSETS) {
    throw new Error(`导入后超过 ${MAX_ASSETS} 个素材，请减少选择。`);
  }
  for (const file of list) {
    if (file.size > MAX_VAULT_FILE_BYTES) throw new Error(`${file.name}：单个素材需小于 256 MB`);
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

export async function missingWorkspaceAssets(records) {
  const paths = [...new Set(records.map(record => record.src))];
  if (!paths.length) return [];
  const response = await fetch('/api/workspace-assets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(paths),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || '无法检查 Workspace 中的工程素材。');
  }
  return (await response.json()).missing;
}

export async function readMediaFile(file, type = '') {
  const ext = String(file.name || '').split('.').pop().toLowerCase();
  const mime = supportedMimes.has(file.type) ? file.type : mediaMime[ext];
  if (!supportedMimes.has(mime)) throw new Error(file.name + '：不支持的文件类型');
  if (type && !mime.startsWith(type + '/')) throw new Error('请选择' + ({ image: '图片', video: '视频', audio: '音频' }[type]) + '文件。');
  if (file.size > MAX_VAULT_FILE_BYTES) throw new Error(file.name + '：单个素材需小于 256 MB');
  const src = await uploadToMediaVault(file, mime, file.name);
  return { id: uid(), name: file.name.slice(0, 200), type: mime.split('/')[0], src };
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
  try { await new FontFace('ReplayImportCheck', 'url("' + assetURL(font.src) + '")').load(); }
  catch { throw new Error('浏览器无法读取字体「' + font.name + '」，请检查文件是否完整。'); }
  return font;
}

export async function readFont(file) {
  const ext = /\.(ttf|otf|woff2?)$/i.exec(file.name)?.[1].toLowerCase();
  if (!ext) throw new Error('请选择 TTF、OTF、WOFF 或 WOFF2 字体文件。');
  const mime = 'font/' + ext;
  if (file.size > MAX_VAULT_FILE_BYTES) throw new Error('单个字体文件需小于 256 MiB。');
  const name = file.name.slice(0, -ext.length - 1).trim().slice(0, 200) || '自定义字体';
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (!validFontHeader(ext, file.size, String.fromCharCode(...header))) throw new Error('数据不是对应格式的字体。');
  const src = await uploadToMediaVault(file, mime, file.name);
  return checkFontFile({ id: uid(), name, src });
}
