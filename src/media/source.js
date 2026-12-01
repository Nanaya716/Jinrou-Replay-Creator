export function assetURL(src) {
  if (typeof src !== 'string' || !src) throw new Error('素材地址为空。');
  if (/^data:(image|audio|video)\//i.test(src)) return src;
  if (/^[a-z][a-z\d+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('\\') || /[?#]/.test(src)) {
    throw new Error('素材只支持导入的媒体或工程目录内的相对路径。');
  }
  let decoded;
  try { decoded = decodeURIComponent(src); } catch { throw new Error('素材路径编码无效。'); }
  if (decoded.replaceAll('\\', '/').split('/').some(part => part === '..') || /[:\0]/.test(decoded)) {
    throw new Error('素材路径不能离开工程目录。');
  }
  return src.replaceAll('\\', '/').split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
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
