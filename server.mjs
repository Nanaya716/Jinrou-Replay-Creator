import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { copyFile, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { MAX_UPLOAD_BYTES, storeMedia, within, workspaceDirectory } from './desktop/media-vault.mjs';
import { handlePsdImport } from './desktop/psd-service.mjs';
import { typefaces } from './src/fonts.js';
import { canonicalCharacterKey, cleanExpressionLabel, normalizeCharacterName, pickDefaultPortraitFile, setPortraitAliases } from './src/portrait-library.js';

const root = await realpath(path.dirname(fileURLToPath(import.meta.url)));
const workspace = path.join(root, 'Workspace');
const VAULT_EXT_BY_MIME = {
  'font/ttf': 'ttf', 'font/otf': 'otf', 'font/woff': 'woff', 'font/woff2': 'woff2',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/bmp': 'bmp', 'image/x-icon': 'ico',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/webm': 'webm',
};
const ALLOWED_VAULT_EXTS = new Set([...Object.values(VAULT_EXT_BY_MIME), 'jpeg', 'm4v', 'opus']);
export const STUDIO_TEMPLATE = 'assets/village-final/templates/人狼演出模板.psd';
const mime = {
  psd: 'image/vnd.adobe.photoshop',
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon', mp4: 'video/mp4', m4v: 'video/mp4',
  webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg', wav: 'audio/wav', mp3: 'audio/mpeg',
  aac: 'audio/aac', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
};

// Limit the local preview server to the editor and playable media in the supplied pack.
export function publicFile(name) {
  if (name.includes('\\') || /[\x00-\x1f:]/.test(name) || name.split('/').some(part => part === '..' || part === '.')) return false;
  return name === 'index.html' || name === 'docs/操作手册.html' || name === STUDIO_TEMPLATE || /^src\/[a-z0-9_./-]+\.(js|css)$/i.test(name)
    || /^assets\/fonts\/[A-Za-z0-9-]+\.ttf$/.test(name)
    || /^assets\/imported\/[a-f0-9]{64}\.(png|jpe?g|webp|gif|avif|bmp|ico|mp4|m4v|mov|webm|ogv|wav|mp3|aac|m4a|ogg|opus|flac|ttf|otf|woff2?)$/i.test(name)
    || (name.startsWith('assets/') && /\.(png|jpe?g|webp)$/i.test(name))
    || (name.startsWith('gnosia村素材/') && /\.(png|jpe?g|webp|gif|bmp|avif|ico|mp4|m4v|mov|webm|ogv|wav|mp3|aac|m4a|ogg|opus|flac)$/i.test(name));
}

export function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < size ? { start, end } : null;
}

function resolvePortraitBaseDir() {
  const candidates = [
    process.env.JINROU_PORTRAIT_DIR,
    path.join(workspace, 'assets', 'portraits'),
    path.join(workspace, 'assets', '立绘搜集'),
    path.join(root, 'assets', 'portraits'),
    path.join(root, 'assets', '立绘搜集'),
  ].filter(Boolean);
  return candidates.find(dir => existsSync(dir)) || '';
}

function extraImportedDirs() {
  return String(process.env.JINROU_IMPORTED_DIRS || '')
    .split(path.delimiter)
    .map(dir => dir.trim())
    .filter(dir => dir && existsSync(dir));
}

async function fileIn(base, name) {
  try {
    const directory = base === root ? root : await realpath(base);
    const target = await realpath(path.join(directory, name));
    if (!within(directory, target)) return null;
    const file = await stat(target);
    return file.isFile() ? { target, file } : null;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    return null;
  }
}

async function staticFile(name) {
  const localMedia = (name.startsWith('assets/') && !name.startsWith('assets/brand/')) || name.startsWith('gnosia村素材/');
  const direct = (localMedia ? await fileIn(workspace, name) : null) ?? await fileIn(root, name);
  if (direct) return direct;
  const portraitPrefix = 'assets/立绘搜集/';
  if (name.startsWith(portraitPrefix)) {
    const directory = resolvePortraitBaseDir();
    if (directory) return fileIn(directory, name.slice(portraitPrefix.length));
  }
  const importedPrefix = 'assets/imported/';
  if (name.startsWith(importedPrefix)) {
    for (const directory of extraImportedDirs()) {
      const asset = await fileIn(directory, name.slice(importedPrefix.length));
      if (asset) return asset;
    }
  }
  return null;
}

function sendJson(res, status, data) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

// Older projects can resolve through a configured portrait/media library or the old app directory.
// Copy only assets the author uses, retaining their project-relative names.
async function collectWorkspaceAssets(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: '请通过工程导入素材。' });
  if (req.headers['x-replay-import'] !== '1' || req.headers.origin !== `http://${req.headers.host}`) {
    return sendJson(res, 403, { error: '只允许编辑器收集工程素材。' });
  }
  try {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) return sendJson(res, 413, { error: '素材路径清单过长。' });
      chunks.push(chunk);
    }
    const paths = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!Array.isArray(paths) || paths.length > 5200) return sendJson(res, 400, { error: '素材路径清单无效。' });
    const names = [...new Set(paths.map(source => decodeURIComponent(source)))];
    if (names.some(name => !publicFile(name) || !/^(assets|gnosia村素材)\//.test(name) ||
        name.split('/').some(part => !part))) return sendJson(res, 400, { error: '素材路径无效。' });
    const base = await workspaceDirectory(workspace, []);
    const missing = [];
    // Legacy installations kept the renderer's optional preset fonts beside the app.
    const legacyFonts = path.join(root, 'assets', 'fonts');
    if (req.headers['x-replay-include-font-presets'] === '1' && existsSync(legacyFonts)) {
      for (const face of Object.values(typefaces)) {
        for (const file of [face.file, face.bold]) {
          if (file && existsSync(path.join(legacyFonts, file))) names.push('assets/fonts/' + file);
        }
      }
    }
    for (const name of new Set(names)) {
      const entry = await staticFile(name);
      if (!entry) {
        missing.push(name);
        continue;
      }
      if (name.startsWith('assets/brand/') || await fileIn(base, name)) continue;
      const parts = name.split('/');
      const filename = parts.pop();
      const directory = await workspaceDirectory(base, parts);
      const pending = path.join(directory, '.copy-' + randomUUID() + '.tmp');
      try {
        await copyFile(entry.target, pending);
        await rename(pending, path.join(directory, filename)).catch(async error => {
          if (!['EPERM', 'EEXIST'].includes(error.code) || !await fileIn(base, name)) throw error;
        });
      } finally {
        await rm(pending, { force: true });
      }
    }
    return sendJson(res, 200, { missing });
  } catch (error) {
    return sendJson(res, 400, { error: '无法收集工程素材。' + error.message });
  }
}

const portraitAliases = await fileIn(workspace, 'portrait-aliases.json').then(async entry =>
  entry ? setPortraitAliases(JSON.parse(await readFile(entry.target, 'utf8'))) : []).catch(() => []);

async function handlePortraitLibrary(res) {
  const baseDir = resolvePortraitBaseDir();
  if (!baseDir) return sendJson(res, 200, { characters: [], aliases: portraitAliases });
  try {
    const entries = await readdir(baseDir, { withFileTypes: true });
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
    const folders = entries.filter(entry => entry.isDirectory() && !entry.name.includes('游戏原档')).sort((a, b) => collator.compare(a.name, b.name));
    const characters = [];
    for (const folder of folders) {
      const folderPath = path.join(baseDir, folder.name);
      const children = await readdir(folderPath, { withFileTypes: true });
      const rawFiles = children
        .filter(item => item.isFile() && /\.(png|jpe?g|webp)$/i.test(item.name))
        .map(item => item.name)
        .sort((a, b) => collator.compare(a, b));
      const files = rawFiles.map(fileName => ({
        name: fileName,
        label: cleanExpressionLabel(fileName),
        path: `assets/立绘搜集/${folder.name}/${fileName}`,
      }));
      const subdirs = children
        .filter(item => item.isDirectory() && !item.name.includes('原包'))
        .sort((a, b) => collator.compare(a.name, b.name));
      for (const sub of subdirs) {
        const subFiles = (await readdir(path.join(folderPath, sub.name), { withFileTypes: true }))
          .filter(item => item.isFile() && /\.(png|jpe?g|webp)$/i.test(item.name))
          .map(item => item.name)
          .sort((a, b) => collator.compare(a, b));
        for (const fileName of subFiles) {
          files.push({
            name: `${sub.name}/${fileName}`,
            label: `${sub.name} · ${cleanExpressionLabel(fileName)}`,
            path: `assets/立绘搜集/${folder.name}/${sub.name}/${fileName}`,
          });
        }
      }
      if (!files.length) continue;
      const canonical = canonicalCharacterKey(folder.name) || normalizeCharacterName(folder.name) || folder.name;
      const aliasRow = portraitAliases.find(([key]) => key === canonical);
      const aliases = [...new Set([canonical, normalizeCharacterName(folder.name), folder.name, ...(aliasRow ? aliasRow[1] : [])].filter(Boolean))];
      const defaultFile = pickDefaultPortraitFile(files);
      const defaultEntry = files.find(item => item.name === defaultFile) || files[0];
      characters.push({
        id: folder.name,
        folder: folder.name,
        name: canonical,
        aliases,
        count: files.length,
        defaultFile: defaultEntry.name,
        defaultPath: defaultEntry.path,
        files,
      });
    }
    sendJson(res, 200, { characters, aliases: portraitAliases });
  } catch (error) {
    sendJson(res, 500, { error: error.message || '读取立绘搜集目录失败' });
  }
}

async function handleSampleReplay(res) {
  const candidates = [
    process.env.JINROU_SAMPLE_REPLAY_DIR,
    path.join(workspace, 'replays', 'sample'),
    path.join(root, 'replays', 'sample'),
  ].filter(Boolean);
  const targetDir = candidates.find(dir => existsSync(dir));
  if (!targetDir) return sendJson(res, 200, { source: '', days: [] });
  try {
    const entries = await readdir(targetDir, { withFileTypes: true });
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
    const mdFiles = entries
      .filter(item => item.isFile() && /^day[_-]\d+\.md$/i.test(item.name))
      .map(item => item.name)
      .sort((a, b) => collator.compare(a, b));
    const days = [];
    for (const fileName of mdFiles) {
      const content = await readFile(path.join(targetDir, fileName), 'utf8');
      const firstLine = content.split(/\r?\n/, 1)[0]?.trim() || fileName.replace(/\.md$/i, '');
      days.push({ id: fileName.replace(/\.md$/i, ''), name: fileName, title: firstLine, content });
    }
    sendJson(res, 200, { source: targetDir, days });
  } catch (error) {
    sendJson(res, 500, { error: error.message || '读取示例 Replay 失败' });
  }
}

async function handleMediaUpload(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: '仅支持 POST 上传素材。' });
  if (req.headers['x-replay-import'] !== '1') return sendJson(res, 403, { error: '缺少导入校验头。' });
  const origin = req.headers.origin;
  if (origin && origin !== `http://${req.headers.host}`) return sendJson(res, 403, { error: '禁止跨源上传素材。' });
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  let filenameExt = '';
  try {
    const rawName = decodeURIComponent(String(req.headers['x-replay-filename'] || ''));
    const match = rawName.match(/\.([a-z0-9]{1,6})$/i);
    if (match && ALLOWED_VAULT_EXTS.has(match[1].toLowerCase())) filenameExt = match[1].toLowerCase();
  } catch { /* ignore invalid filename header */ }
  const ext = VAULT_EXT_BY_MIME[contentType] || filenameExt;
  if (!ext || !ALLOWED_VAULT_EXTS.has(ext)) return sendJson(res, 415, { error: '不支持的素材文件类型。' });
  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
    return sendJson(res, 413, { error: '单个素材需小于 256 MB。' });
  }
  try {
    const directory = await workspaceDirectory(workspace, ['assets', 'imported']);
    const result = await storeMedia(directory, req, ext);
    const type = (Object.hasOwn(VAULT_EXT_BY_MIME, contentType) ? contentType : mime[ext]).split('/')[0];
    return sendJson(res, 200, { ...result, type });
  } catch (error) {
    return sendJson(res, error.status || 500, { error: error.message || '保存素材失败。' });
  }
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const fail = (status) => { res.writeHead(status); res.end(); };
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.headers.host || '')) return fail(403);
    if (req.url === '/api/import-psd') return handlePsdImport(req, res, root);
    if (req.url === '/api/media') return handleMediaUpload(req, res);
    if (req.url === '/api/workspace-assets') return collectWorkspaceAssets(req, res);
    if (!['GET', 'HEAD'].includes(req.method)) return fail(405);
    const parsedUrl = new URL(req.url, 'http://localhost');
    if (parsedUrl.pathname === '/api/portrait-library') return handlePortraitLibrary(res);
    if (parsedUrl.pathname === '/api/sample-replay') return handleSampleReplay(res);
    try {
      const name = decodeURIComponent(parsedUrl.pathname.slice(1)) || 'index.html';
      if (!publicFile(name)) return fail(404);
      const entry = await staticFile(name);
      if (!entry) return fail(404);
      const { target, file } = entry;
      res.setHeader('Content-Type', mime[path.extname(target).slice(1).toLowerCase()]);
      if (name === STUDIO_TEMPLATE) res.setHeader('Content-Disposition',
        "attachment; filename=\"replay-template.psd\"; filename*=UTF-8''" + encodeURIComponent(path.basename(name)));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Replay-Studio', '2');
      const immutableAsset = /^assets\/imported\/[a-f0-9]{64}\.[a-z0-9]+$/i.test(name);
      res.setHeader('Cache-Control', immutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.setHeader('Accept-Ranges', 'bytes');
      let range;
      if (req.headers.range) {
        range = byteRange(req.headers.range, file.size);
        if (!range) { res.setHeader('Content-Range', 'bytes */' + file.size); return fail(416); }
        res.setHeader('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + file.size);
      }
      res.setHeader('Content-Length', range ? range.end - range.start + 1 : file.size);
      res.writeHead(range ? 206 : 200);
      if (req.method === 'HEAD') return res.end();
      const stream = createReadStream(target, range);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch (error) {
      if (!res.headersSent) fail(error instanceof URIError ? 400 : 404);
      else res.destroy();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let port = Number(process.env.REPLAY_PORT || 4173);
  const url = () => 'http://127.0.0.1:' + port;
  const openFile = process.argv.find(argument => argument.startsWith('--open='))?.slice(7);
  const open = () => {
    if ((process.argv.includes('--open') || openFile) && process.platform === 'win32') {
      spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url() + (openFile && publicFile(openFile) ? '/' + openFile : '')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
  };
  const server = createServer();
  server.on('error', async error => {
    if (error.code === 'EADDRINUSE') {
      const running = await fetch(url(), { method: 'HEAD', signal: AbortSignal.timeout(2000) }).catch(() => null);
      const version = running?.headers.get('X-Replay-Studio');
      if (version === '2') { console.log('编辑器已在运行  ' + url()); open(); return; }
      if (version === '1' && port === 4173 && !process.env.REPLAY_PORT) {
        console.log('旧版服务仍在 4173 运行。新版使用 4175，两处草稿分别保存。');
        port = 4175;
        server.listen(port, '127.0.0.1');
        return;
      }
    }
    console.error('编辑器启动失败  ' + error.message);
    process.exitCode = 1;
  });
  server.on('listening', () => { console.log('人狼 Replay Studio  ' + url() + '\n按 Ctrl+C 关闭本地服务。'); open(); });
  server.listen(port, '127.0.0.1');
}
