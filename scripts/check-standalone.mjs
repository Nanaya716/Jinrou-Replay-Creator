import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { access, readFile, readdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = path.resolve(process.argv[2] || process.cwd());
const local = name => path.join(root, name);
const load = name => import(pathToFileURL(local(name)).href);
const manifest = JSON.parse(await readFile(local('distribution.json'), 'utf8'));
const { createServer } = await load('server.mjs');
const { EXAMPLE_TEMPLATE, WORKSPACE_TEMPLATE } = await load('src/media/psd-templates.js');
const { typefaces } = await load('src/fonts.js');
const { defaultSkin } = await load('studio/default-skin.js');
const defaultPaths = new Set([
  ...defaultSkin.assets.map(asset => asset.src),
  ...[typefaces.wenkai.file, typefaces.wenkai.bold].map(file => `assets/fonts/${file}`),
]);
const allowedTemplateMedia = new Set([...defaultPaths, 'assets/fonts/LXGWWenKai-OFL.txt']
  .map(name => 'templates/default-skin/' + name));
assert.equal(path.resolve(process.execPath), local('runtime/node.exe'), 'Run this check with the distributed runtime');
assert(!manifest.files.some(({ path: name }) => name !== EXAMPLE_TEMPLATE && !allowedTemplateMedia.has(name) && (
  /^(Workspace|replays|\.desktop-data)\//i.test(name) || /\.(psd|psb|jinrou\.json|ttf)$/i.test(name) ||
  name.startsWith('templates/default-skin/') || (name.startsWith('assets/') && !name.startsWith('assets/brand/')))));
const manifestPaths = new Set(manifest.files.map(file => file.path));
for (const name of allowedTemplateMedia) {
  assert(manifestPaths.has(name), name);
  await access(local(name));
}
const bundledPsd = manifest.files.find(file => file.path === EXAMPLE_TEMPLATE);
assert.ok(bundledPsd, 'The distribution must include the example PSD');
const { createVillageProject } = await load('src/village-kit.js');
const { validateProject, insertScene, timeline } = await load('src/model.js');
const { resolvedLayers } = await load('src/render.js');
const project = validateProject(createVillageProject({ skin: 'blank' }));
assert.equal(project.clips.length, 0);
assert.equal(project.characters.length, 0);
assert.equal(project.layers.filter(layer => layer.roster).length, 0);
for (const type of ['vote', 'execution', 'night', 'day']) insertScene(project, project.clips.at(-1)?.id || '', type);
validateProject(project);
await access(local('runtime/python/python.exe'));
await access(local('runtime/psd_vendor/psd_tools/__init__.py'));
await access(local('assets/brand/replay-studio.ico'));
const required = new Set(['index.html', 'docs/操作手册.html', 'assets/brand/replay-studio.png']);
for (const file of await readdir(local('studio'))) {
  if (/\.(?:js|css|html)$/.test(file)) required.add('studio/' + file);
}
for (const file of ['studio/index.html','studio/app.js','studio/studio.css','studio/engine.js']) required.add(file);
const html = await readFile(local('index.html'), 'utf8');
for (const match of html.matchAll(/(?:src|href)="\/(src\/[^"?#]+)"/g)) required.add(match[1]);
const help = await readFile(local('docs/操作手册.html'), 'utf8');
for (const [, src] of help.matchAll(/<(?:img|source)\b[^>]*\ssrc(?:set)?="([^"]+)"/g)) {
  required.add(path.posix.join('docs', src));
}
for (const file of await readdir(local('src'), { recursive: true })) {
  if (/\.(js|css)$/.test(file)) required.add('src/' + file.split(path.sep).join('/'));
}
await load('src/number-field.js');
const automation = JSON.parse(execFileSync(process.execPath, [local('automation/cli.mjs'), 'tools'], { encoding: 'utf8' }));
assert(automation.tools.some(tool => tool.name === 'replay_edit'));
await access(local('automation/mcp.mjs'));
await access(local('docs/AI接入.md'));
for (const filename of required) await access(local(filename));
const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  for (const filename of required) assert.equal((await fetch(base + filename, { method: 'HEAD' })).status, 200, filename);
  for (const name of defaultPaths) assert.equal((await fetch(base + name, { method: 'HEAD' })).status, 200, name);
  assert.equal((await fetch(base + 'distribution.json')).status, 404);
  assert.equal((await fetch(base + 'runtime/node.exe')).status, 404);
  assert.equal((await fetch(base + 'desktop/psd-import.py')).status, 404);
  assert.equal((await fetch(base + 'automation/mcp.mjs')).status, 404);
  assert.equal((await fetch(base + 'Workspace/.gitignore')).status, 404);
  const example = await fetch(base + EXAMPLE_TEMPLATE);
  assert.equal(example.status, 200);
  assert.match(example.headers.get('content-disposition'), /attachment/);
  assert.equal(example.headers.get('content-type'), 'image/vnd.adobe.photoshop');
  const hash = createHash('sha256');
  for await (const chunk of example.body) hash.update(chunk);
  assert.equal(hash.digest('hex'), bundledPsd.sha256);
  const download = await fetch(base + WORKSPACE_TEMPLATE);
  assert([200, 404].includes(download.status));
  if (download.ok) assert.match(download.headers.get('content-disposition'), /attachment/);
  const bytes = process.argv[3] ? await readFile(process.argv[3]) : download.ok ? Buffer.from(await download.arrayBuffer()) : null;
  if (!bytes) {
    console.log(JSON.stringify({ root, node: process.version, checkedPaths: required.size, workspaceTemplate: false }));
  } else {
    const response = await fetch(base + 'api/import-psd', { method: 'POST',
      headers: { Origin: base.slice(0, -1), 'X-Replay-Import': '1', 'X-Replay-Import-Scope': 'reply', 'Content-Type': 'application/octet-stream' },
      body: bytes });
    const result = await response.json(); assert.equal(response.status, 200, result.error);
    assert.ok(result.layers.some(layer => layer.src));
    const psdImport = { layers: result.layers.length, candidateCharacters: result.characters.length };
    const counters = result.layers.filter(layer => layer.visible && layer.templateImport && layer.kind === 'type' && ['day', 'alive'].includes(layer.role));
    if (counters.length) {
      const { applyPsdImport, suggestedPsdParts } = await load('src/psd-template.js');
      const current = createVillageProject({ skin: 'blank' });
      applyPsdImport(current, result, suggestedPsdParts(result), result.characters);
      validateProject(JSON.parse(JSON.stringify(current)));
      psdImport.rosterText = Object.fromEntries(counters.map(layer => [layer.name, {
        font: layer.fontPostScriptName, nativeVariants: layer.textVariants?.length || 0,
      }]));
    }
    if (!process.argv[3]) {
      const { suggestedPsdParts, applyPsdImport } = await load('src/psd-template.js');
      const current = createVillageProject({ skin: 'blank' });
      applyPsdImport(current, result, suggestedPsdParts(result), result.characters);
      assert.equal(current.clips.length, 0);
      assert.equal(current.characters.length, result.characters.length);
      psdImport.defaultPortraits = current.characters.filter(person => person.portraitId).length;
      assert(current.characters.length > 0 && psdImport.defaultPortraits === 0 && current.characters.every(person => !person.expressions.length));
      assert(!result.layers.some(layer => layer.stage || layer.stagePart));
      for (const stage of ['vote', 'execution', 'night', 'day']) insertScene(current, current.clips.at(-1)?.id || '', stage);
      for (const span of timeline(current)) {
        const layers = resolvedLayers(current, span.start + Math.min(2, (span.end - span.start) / 2));
        assert(layers.length && layers.every(layer => layer.type === 'text'), span.clip.sceneType + ' must only draw black and text');
        assert(layers.some(layer => layer.background === '#000000'), span.clip.sceneType + ' must include opaque black');
      }
      validateProject(JSON.parse(JSON.stringify(current)));
    }
    console.log(JSON.stringify({ root, node: process.version, checkedPaths: required.size, emptyProject: true, noPreselectedCharacters: true, psdImport }));
  }
} finally { await new Promise(resolve => server.close(resolve)); }
