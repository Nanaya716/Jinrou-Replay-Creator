export const mediaMime = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4',
  aac: 'audio/aac', flac: 'audio/flac',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};

// Project paths are literal filenames relative to Workspace. Encode them only for HTTP.
export function isWorkspaceMediaPath(src, type) {
  if (typeof src !== 'string' || !src.startsWith('assets/') || /^assets\/brand\//i.test(src)) return false;
  if (/[\\<>:"|?*\x00-\x1f\x7f]/u.test(src) || src.split('/').some(part => !part || /[. ]$/u.test(part))) return false;
  const extension = src.slice(src.lastIndexOf('.') + 1).toLowerCase();
  if (!Object.hasOwn(mediaMime, extension)) return false;
  return !type || mediaMime[extension].startsWith(type + '/') || (type === 'audio' && extension === 'webm');
}

export function assetURL(src) {
  if (!isWorkspaceMediaPath(src)) throw new Error('素材地址必须是 Workspace 内的媒体相对路径。');
  return src.split('/').map(encodeURIComponent).join('/');
}

export function waitForMediaEvent(element, event, action, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); element.removeEventListener(event, ready); element.removeEventListener('error', failed); };
    const ready = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error('媒体无法读取，请确认路径、格式和浏览器支持。')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('媒体加载或定位超时，请确认文件可以播放。')); }, timeout);
    element.addEventListener(event, ready, { once: true });
    element.addEventListener('error', failed, { once: true });
    try { action(); } catch (error) { cleanup(); reject(error); }
  });
}
