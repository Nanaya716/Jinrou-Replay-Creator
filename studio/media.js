import { assetURL } from '../src/media/source.js';
export { createStagePainter as createPainter } from './stage.js';

export function mediaUrl(src) {
  return '/' + assetURL(src);
}

export async function upload(file, kind = 'image', signal) {
  if (file.type && !file.type.startsWith(kind + '/'))
    throw new Error('请选择' + (kind === 'image' ? '图片' : '音频') + '文件。');
  const res = await fetch('/api/media', {
    method: 'POST',
    headers: {
      'X-Replay-Import': '1',
      'X-Replay-Filename': encodeURIComponent(file.name),
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
    signal,
  });
  const result = await res.json();
  if (!res.ok || !result.src) throw new Error(result.error || '导入素材失败。');
  return result.src;
}

export async function audioLength(file) {
  const url = URL.createObjectURL(file);
  const audio = new Audio();
  try {
    return await new Promise(resolve => {
      const timer = setTimeout(() => finish(), 5000);
      function finish(seconds) {
        clearTimeout(timer);
        resolve(Number.isFinite(seconds) && seconds > 0 ? seconds : undefined);
      }
      audio.onloadedmetadata = () => finish(audio.duration);
      audio.onerror = () => finish();
      audio.preload = 'metadata';
      audio.src = url;
    });
  } finally {
    audio.onerror = audio.onloadedmetadata = null;
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
}
