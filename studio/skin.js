// A production layout retains the authored PSD layers, but owns no script or cast.
import { isWorkspaceMediaPath } from '../src/media/source.js';
import { defaultSkin } from './default-skin.js';

const keep = (object, keys) =>
  Object.fromEntries(
    keys.filter(key => object?.[key] !== undefined).map(key => [key, structuredClone(object[key])])
  );

export function skinFromProject(source) {
  const layout = keep(source, [
    'width',
    'height',
    'fps',
    'fonts',
    'scenePresets',
    'replyLayout',
    'flowTemplate',
    'organization',
  ]);
  layout.layers = structuredClone(source.layers.filter(layer => layer.type !== 'audio'));
  layout.assets = structuredClone(
    (source.assets || []).filter(
      asset => ['image', 'video'].includes(asset.type) && isWorkspaceMediaPath(asset.src)
    )
  );
  return layout;
}

// Keep artist-authored expression origins, role card placements, reply portraits and notes.
// New controls act relative to those originals, not a flattened approximation of them.
export function retainArtwork(p, source) {
  if (!source.layers?.some(l => l.type === 'subtitle') || !source.layers.some(l => l.type === 'portrait')) return;
  p.skin = skinFromProject(source);
  p.classicTiming = true;
  const cast = new Map(source.characters.map(ch => [ch.id, ch]));
  for (const ch of p.cast) {
    const original = cast.get(ch.id);
    if (!original) continue;
    ch.classicSceneState = keep(ch, ['name', 'role', 'ending', 'credit', 'portrait', 'avatar']);
    ch.originalPose = keep(original, ['portraitTransform', 'defaultExpressionId', 'nameplateId']);
    ch.zoom = 1;
    ch.offsetX = 0;
    ch.offsetY = 0;
    for (const face of ch.faces) {
      const exp = original.expressions?.find(f => f.id === face.id);
      if (exp) face.originalPose = keep(exp, ['scale', 'dx', 'dy', 'framing']);
    }
    const roster = source.layers.find(l => l.roster?.characterId === ch.id)?.roster;
    const lookup = id => source.assets?.find(a => a.id === id)?.src;
    if (roster && lookup(roster.executed)) ch.exited = lookup(roster.executed);
    if (roster && lookup(roster.killed)) ch.killed = lookup(roster.killed);
  }
  const oldRows = new Map(source.clips.map(c => [c.id, c]));
  for (const item of p.clips) {
    const row = oldRows.get(item.id);
    if (!row) continue;
    if (item.type !== 'say' && row.kind === 'scene') {
      item.classicScene = structuredClone(row);
      item.classicSceneState = keep(item, ['text', 'title', 'day', 'target', 'duration', 'cards', 'ballots']);
    }
    if (row.reply && item.quote)
      item.replyArt = keep(row.reply, [
        'portraitId',
        'dx',
        'dy',
        'scale',
        'portraitTransform',
        'fadeIn',
        'fadeOut',
        'speaker',
      ]);
    if (row.scenery) item.marker = keep(row.scenery, ['name', 'channel']);
    if (item.type === 'death') {
      const ch = p.cast.find(ch => ch.id === item.target);
      const roster = source.layers.find(l => l.roster?.characterId === ch?.id)?.roster;
      item.exitKind =
        roster?.changes?.find(state => state.clipId === item.id)?.state === 'killed' ? 'killed' : 'executed';
    }
    if (item.type === 'say') item.originalSpeech = true;
  }
  p.skin.order = p.clips.map(c => c.id);
  p.skin.records = p.clips
    .filter(c => c.claim || c.result || c.type === 'death')
    .map(c => keep(c, ['id', 'speaker', 'claim', 'result', 'target', 'exitKind', 'channel']));
}

export function checkSkin(skin) {
  if (
    !skin ||
    !Array.isArray(skin.layers) ||
    !Array.isArray(skin.assets) ||
    ![skin.width, skin.height].every(n => Number.isInteger(n) && n >= 64 && n <= 7680)
  )
    throw new Error('工程的 PSD 版式或画布尺寸无效。');
  for (const asset of [...skin.assets, ...(skin.fonts || [])]) {
    if (!isWorkspaceMediaPath(asset.src)) throw new Error('PSD 素材必须来自工作区。');
  }
  if (
    !skin.layers.every(
      l => typeof l?.id === 'string' && ['text', 'subtitle', 'name', 'image', 'portrait', 'video'].includes(l.type)
    )
  )
    throw new Error('PSD 模板包含无法使用的图层。');
}

export function cleanSkin(skin) {
  if (!skin) return;
  const next = structuredClone(skin);
  delete next.records;
  delete next.order;
  delete next.organization;
  next.layers = next.layers.filter(
    layer => !layer.clipId && !layer.roster && !layer.id.startsWith('village-final-cell-')
  );
  const used = new Set();
  for (const l of next.layers) {
    if (l.note) {
      l.note.changes = [];
      if (l.note.part === 'body') {
        l.text =
          l.name === '日期' ? '第 1 日' : l.name === '处刑记录' ? '处刑：' : l.name === '死体记录' ? '死体：' : '';
        delete l.rich;
      }
    }
    used.add(l.assetId);
    for (const id of Object.values(l.channelArt || {})) used.add(id);
    for (const f of l.psdTextFrames || []) used.add(f.assetId);
  }
  next.assets = next.assets.filter(a => used.has(a.id));
  return next;
}

export async function skinFromPsd(document) {
  if (document.bundledTemplate) return skinFromProject(defaultSkin);
  const [{ createVillageProject }, { applyPsdImport, suggestedPsdParts }] = await Promise.all([
    import('../src/village-kit.js'),
    import('../src/psd-template.js'),
  ]);
  const choices = suggestedPsdParts(document);
  if (!choices.shell && !choices.speechPanel && !choices.sidebar) return null;
  const stage = createVillageProject({ skin: 'blank' });
  applyPsdImport(stage, document, choices, []);
  return skinFromProject(stage);
}

// Switching only the PSD must not drop referenced portraits from a death card, an authored reply,
// or the original note updates. Actor names and dialogue continue to live in the editable model.
export function replaceSkin(p, skin, name) {
  const old = p.skin,
    next = skinFromProject(skin || defaultSkin);
  if (old) {
    const noteLayers = old.layers.filter(l => l.note);
    for (const layer of next.layers) {
      if (!layer.note) continue;
      const prev = noteLayers.find(l => l.id === layer.id) || noteLayers.find(l => l.name === layer.name);
      if (prev) layer.note.changes = structuredClone(prev.note.changes);
    }
    if (old.records) next.records = structuredClone(old.records);
    if (old.order) next.order = [...old.order];
    for (const l of old.layers.filter(l => l.clipId)) next.layers.push(structuredClone(l));
    const used = new Set(next.assets.map(a => a.id));
    for (const asset of old.assets) if (!used.has(asset.id)) next.assets.push({ ...asset });
    next.fonts = structuredClone(old.fonts || []);
  }
  checkSkin(next);
  p.skin = next;
  p.skinName = name || '人狼演出模板.psd';
}
