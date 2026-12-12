import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { typefaces } from '../src/fonts.js';
import { isWorkspaceMediaPath } from '../src/media/source.js';
import { validateProject } from '../src/model.js';
import { PSD_ROSTER_PRESET } from '../src/roster.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const workspace = path.join(root, 'Workspace');
const bundle = path.join(root, 'templates/default-skin');
const source = path.join(workspace, 'replays/15人听狂村示例工程.json');
const sample = JSON.parse((await readFile(source, 'utf8')).replace(/^\uFEFF/, ''));

const villageLayers = [
  'background',
  'portrait',
  'note',
  'shell',
  'sidebar',
  'speechPanel',
  'nameplate',
  'day',
  'roster-area',
  'speaker',
  'subtitle',
  'note-body',
  'roster-frame',
  'psd-roster-label',
  'psd-alive-label',
  'psd-alive',
];
const recordLabels = new Map([
  ['7330a6d9-58ba-401e-8475-6a8d889c5f34', '处刑：'],
  ['6bd44bdf-a97d-4e85-b678-ddf00fa2bf9a', '死体：'],
]);
const layerIds = new Set([...villageLayers.map(key => 'village-final-' + key), ...recordLabels.keys()]);
const layers = sample.layers.filter(
  layer => !layer.roster && !layer.clipId && (layerIds.has(layer.id) || layer.replyPart)
);
if (layers.length !== layerIds.size + 4) throw new Error('示例工程的固定图层不完整。');
for (const layer of layers) {
  if (layer.note) layer.note.changes = [];
  if (layer.type !== 'text' && layer.type !== 'name' && layer.type !== 'subtitle') continue;
  if (layer.id === 'village-final-day') layer.text = '第 1 日';
  else if (layer.id === 'village-final-psd-alive') layer.text = '0';
  else layer.text = recordLabels.get(layer.id) || '';
  if (layer.rich) layer.rich = layer.rich.filter(run => run.end <= layer.text.length);
}

// The replay predates the preset marker. Its bounds are those of 【定位】人数预设 in the bundled PSD.
layers.push({
  id: PSD_ROSTER_PRESET,
  name: '人数预设',
  type: 'text',
  x: 100,
  y: 716,
  w: 88,
  h: 88,
  opacity: 1,
  hidden: true,
  text: '',
  fontSize: 48,
  color: '#f6f8fa',
  background: 'transparent',
});

const dayId = layers.find(layer => layer.id === 'village-final-background').assetId;
const defaultDay = sample.assets.find(asset => asset.id === dayId).src;
const defaultNight = 'assets/higurashi-flow/source/jyt2.png';
const night = sample.assets.find(asset => asset.src === defaultNight);
if (!night) throw new Error('示例工程缺少原版夜景。');
const artworkIds = new Set([night.id]);
for (const layer of layers) {
  if (layer.assetId) artworkIds.add(layer.assetId);
  for (const id of Object.values(layer.channelArt || {})) artworkIds.add(id);
  for (const frame of layer.psdTextFrames || []) artworkIds.add(frame.assetId);
}
const assets = sample.assets.filter(asset => artworkIds.has(asset.id));
const project = {
  version: sample.version,
  title: '未命名对局',
  width: sample.width,
  height: sample.height,
  fps: sample.fps,
  assets,
  fonts: [],
  characters: [],
  layers,
  clips: [],
  prefabs: [],
  organization: {
    layers: sample.organization.layers.map(group => ({
      ...group,
      members: group.members.filter(id => layerIds.has(id)),
    })),
    assets: [],
  },
  replyLayout: sample.replyLayout,
  scenePresets: sample.scenePresets,
};
validateProject(project);

const fontFiles = [typefaces.wenkai.file, typefaces.wenkai.bold, 'LXGWWenKai-OFL.txt'];
const paths = [...new Set([...assets.map(asset => asset.src), ...fontFiles.map(file => `assets/fonts/${file}`)])];
for (const relative of paths) {
  if (!isWorkspaceMediaPath(relative) && relative !== 'assets/fonts/LXGWWenKai-OFL.txt')
    throw new Error('无效模板素材路径：' + relative);
  const target = path.join(bundle, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await cp(path.join(workspace, relative), target);
}
const template = await readFile(path.join(root, 'templates/人狼演出模板.psd'));
const digest = createHash('sha256').update(template).digest('hex');
await writeFile(
  path.join(root, 'studio/default-skin.js'),
  [
    '// Original PSD layout and artwork from the saved replay. Regenerate with scripts/extract-default-skin.mjs.',
    `export const templateDigest = ${JSON.stringify(digest)};`,
    `export const templateBytes = ${template.length};`,
    `export const defaultDay = ${JSON.stringify(defaultDay)};`,
    `export const defaultNight = ${JSON.stringify(defaultNight)};`,
    '',
    `export const defaultSkin = ${JSON.stringify(project, null, 2)};`,
    '',
  ].join('\n')
);
