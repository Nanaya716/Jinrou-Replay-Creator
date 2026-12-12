import path from 'node:path';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { storeMedia, workspaceDirectory } from './media-vault.mjs';

export const PSD_LIMIT = 64 * 1024 * 1024;
const OUTPUT_LIMIT = 96 * 1024 * 1024;
let busy = false;

async function storePsdArtwork(root, input, document) {
  const directory = await workspaceDirectory(path.join(root, 'Workspace'), ['assets', 'imported']);
  await storeMedia(directory, [input], 'psd');
  const stored = new Map();
  async function storeImages(record, keys) {
    for (const key of keys) {
      const source = record[key];
      if (!source) continue;
      const prefix = 'data:image/png;base64,';
      if (!source.startsWith(prefix)) throw new Error('PSD 读取组件返回的图片格式无效。');
      if (!stored.has(source)) {
        const bytes = Buffer.from(source.slice(prefix.length), 'base64');
        stored.set(source, (await storeMedia(directory, [bytes], 'png')).src);
      }
      record[key] = stored.get(source);
    }
  }
  for (const layer of document.layers) {
    await storeImages(layer, ['src', 'previewSrc']);
    for (const frame of layer.textVariants || []) await storeImages(frame, ['src']);
  }
  for (const person of document.characters || []) await storeImages(person, ['avatarSrc', 'deadSrc']);
}

function pythonAt(root) {
  const bundled = path.join(root, 'runtime', 'python', 'python.exe');
  if (existsSync(bundled)) return bundled;
  if (existsSync(path.join(root, 'distribution.json'))) return null;
  const vendor = process.env.JINROU_PSD_VENDOR || path.join(root, 'runtime', 'psd_vendor');
  if (!existsSync(path.join(vendor, 'psd_tools', '__init__.py'))) return null;
  return process.env.JINROU_PYTHON || (process.platform === 'win32' ? 'python.exe' : 'python3');
}

export async function handlePsdImport(req, res, root) {
  const json = (status, value) => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(value));
  };
  if (req.method !== 'POST') { json(405, { error: '请通过PSD导入按钮选择文件。' }); return; }
  if (req.headers.origin !== `http://${req.headers.host}` || req.headers['x-replay-import'] !== '1') { json(403, { error: '只允许软件内的本地PSD导入。' }); return; }
  if (req.headers['content-type']?.split(';')[0] !== 'application/octet-stream') { json(415, { error: '请选择PSD文件。' }); return; }
  const length = req.headers['content-length'];
  if (length && (!/^\d+$/.test(length) || Number(length) > PSD_LIMIT)) { json(413, { error: 'PSD文件需小于64 MiB。' }); return; }
  if (busy) { json(409, { error: '已有PSD正在读取，请稍后再试。' }); return; }
  const python = pythonAt(root);
  if (!python) { json(503, { error: '此版本没有PSD读取组件，请使用完整桌面版，或从绘图软件导出PNG。' }); return; }
  busy = true;
  const started = Date.now();
  let child, timer, renderingText = false;
  const uploadTimer = setTimeout(() => req.destroy(new Error('PSD读取超时。')), 45000);
  // Let the isolated native text job close its scratch document even if the picker is dismissed.
  const abort = () => { if (!renderingText) child?.kill(); };
  req.once('aborted', abort);
  res.once('close', abort);
  try {
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > PSD_LIMIT) { json(413, { error: 'PSD文件需小于64 MiB。' }); return; }
      chunks.push(chunk);
    }
    clearTimeout(uploadTimer);
    if (size < 26) { json(400, { error: 'PSD文件为空或不完整。' }); return; }
    const input = Buffer.concat(chunks);
    if (input.subarray(0, 6).toString('hex') !== '384250530001') { json(400, { error: '请选择PSD文件；当前不支持PSB大文档。' }); return; }
    const output = await new Promise((resolve, reject) => {
      const args = ['-B', '-I', '-S', path.join(root, 'desktop', 'psd-import.py')];
      if (!['reply','roster'].includes(req.headers['x-replay-import-scope'])) args.push('--render-text');
      child = spawn(python, args, { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
      let bytes = 0, errorText = '', settled = false; const received = [];
      const fail = error => { if (!settled) { settled = true; child.kill(); reject(error); } };
      timer = setTimeout(() => fail(new Error('PSD读取超过45秒，请减少图层或拆分文件后重试。')), Math.max(1, 45000 - (Date.now() - started)));
      child.once('error', () => fail(new Error('PSD读取组件无法启动，请重新解压完整软件目录。')));
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > OUTPUT_LIMIT) fail(new Error('PSD提取结果过大，请拆分文件后重试。'));
        else received.push(chunk);
      });
      child.stderr.on('data', chunk => {
        if (errorText.length < 4000) errorText += chunk.toString('utf8');
        if (!renderingText && errorText.includes('[roster-text-render]\n')) {
          renderingText = true;
          errorText = errorText.replace('[roster-text-render]\n', '');
          clearTimeout(timer);
          timer = setTimeout(() => fail(new Error('Photoshop 文字渲染超时，请关闭 Photoshop 对话框后再导入。')), 105000);
        }
      });
      child.once('close', code => {
        if (settled) return;
        settled = true;
        if (code !== 0) reject(new Error(errorText || 'PSD读取失败，请重新保存文件后导入。'));
        else resolve(Buffer.concat(received).toString('utf8'));
      });
      child.stdin.end(input);
    });
    const parsed = JSON.parse(output);
    if (!Array.isArray(parsed.layers) || !Number.isFinite(parsed.width) || !Number.isFinite(parsed.height)) throw new Error('PSD读取组件返回了无效数据。');
    await storePsdArtwork(root, input, parsed);
    json(200, parsed);
  } catch (error) {
    json(422, { error: error.message || 'PSD读取失败。' });
  } finally {
    clearTimeout(uploadTimer); clearTimeout(timer); req.off('aborted', abort); res.off('close', abort); busy = false;
  }
}
