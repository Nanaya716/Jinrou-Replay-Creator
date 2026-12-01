import { copyProject, validateProject, makeLayer, flowTemplateAssetIds, pruneOrganization } from './model.js';
import { applyVillageSkin, addVillagePlayer, imageAsset, layoutVillageRoster, makeVillageNoteBody, villageNoteBounds } from './village-kit.js';
import { ensureReplyLayers, defaultReplyLayout, fitReplyToFrame } from './replies.js';
import { DEATH_NOTE_LABEL_COLOR } from './notes.js';
import { PSD_DATE_GROUP, PSD_ROSTER_FIELDS, PSD_ROSTER_PRESET, VILLAGE_ROSTER_FIELDS } from './roster.js';

export const SKIN_PARTS = [['shell', '固定框体'], ['sidebar', '左边栏'], ['speechPanel', '发言框'], ['note', '可移动笔记板'], ['nameplate', '姓名底板'], ['background', '背景'], ['replyPanel', '引用框']];
const DISCUSSION_PARTS = ['shell', 'sidebar', 'speechPanel', 'nameplate'];

function namedLayer(document, role) {
  const anchors = document.layers.filter(layer => layer.layoutAnchor && layer.role === role);
  const matches = anchors.length ? anchors : document.layers.filter(layer =>
    !layer.channel && (layer.templateImport ? layer.ownVisible : layer.visible) && layer.src && layer.role === role);
  return matches.length === 1 ? matches[0] : null;
}

export function suggestedPsdParts(document) {
  const parts = SKIN_PARTS.map(([role]) => [role, namedLayer(document, role)?.id || '']);
  return Object.fromEntries(parts.filter(([role, id]) => id || !['sidebar', 'speechPanel'].includes(role)));
}

function contentBox(source, scale, ox, oy) {
  const [l, t, r, b] = source.contentBounds || [0, 0, source.w, source.h];
  return { x: (source.x + l) * scale + ox, y: (source.y + t) * scale + oy, w: (r - l) * scale, h: (b - t) * scale };
}

function applyChannelArt(project, document, target, source) {
  if (source.channel) return;
  for (const variant of document.layers) {
    if (variant.role !== source.role || !variant.channel || !variant.ownVisible || !variant.src) continue;
    const art = target.channelArt ||= {};
    if (Object.hasOwn(art, variant.channel)) throw new Error(`PSD 包含重复的「${variant.name}」，请只保留一个。`);
    art[variant.channel] = imageAsset(project, variant.previewSrc || variant.src, variant.name);
  }
}

function applyPsdRosterText(project, document, scale, ox, oy) {
  const sourceFor = role => {
    const sources = document.layers.filter(layer => layer.templateImport && !layer.channel && (layer.ownVisible ?? layer.visible) && layer.role === role);
    if (sources.length > 1) throw new Error(`PSD 有多个可见的「${sources[0].name}」，请只保留一个。`);
    return sources[0];
  };
  const applyText = (target, source, text) => {
    const [x, y, w, h] = source.textBox;
    const style = source.textStyle;
    const bounded = (value, min, max) => Math.min(max, Math.max(min, value));
    Object.assign(target, style, { text, hidden: false, textFit: 'shrink', opacity: source.opacity ?? 1,
      x: x * scale + ox, y: y * scale + oy, w: Math.max(1, w * scale), h: Math.max(1, h * scale),
      fontSize: bounded(style.fontSize * scale, 6, 600), lineHeight: bounded(style.lineHeight * scale, 1, 1200),
      letterSpacing: bounded(style.letterSpacing * scale, -30, 100), textScaleX: bounded(style.textScaleX, 0.1, 10) });
    if (source.fontPostScriptName) target.psdFontName = source.fontPostScriptName;
    const samples = new Map((source.textVariants || []).map(frame => [frame.text, frame]));
    // The Photoshop cache is authoritative for the authored value, including font substitution at save time.
    const authored = (source.text || '').replaceAll('\r', '\n');
    const digits = authored.normalize('NFKC').match(/\d+/u);
    const originalValue = source.role === 'alive' ? String(source.originalCount ?? (digits ? Number(digits[0]) : '')) : authored;
    if (originalValue.trim() && source.src) samples.set(originalValue, source);
    if (samples.size) target.psdTextFrames = Array.from(samples, ([value, frame]) => ({
      text: value, assetId: imageAsset(project, frame.src, source.name + ' ' + value),
      x: (frame.x - x) / w, y: (frame.y - y) / h, w: frame.w / w, h: frame.h / h,
    }));
  };
  project.layers = project.layers.filter(layer => !VILLAGE_ROSTER_FIELDS.includes(layer.id));
  const day = project.layers.find(layer => layer.id === 'village-final-day');
  const date = sourceFor('day');
  day.note.groupId = PSD_DATE_GROUP;
  day.hidden = true;
  day.text = '';
  delete day.rich;
  if (date?.textBox) applyText(day, date, date.text.replaceAll('\r', '\n'));

  const [titleId, labelId, countId] = PSD_ROSTER_FIELDS;
  for (const [role, id] of [['rosterTitle', titleId], ['aliveLabel', labelId]]) {
    const source = sourceFor(role);
    if (!source?.src || source.contentBounds === null) continue;
    project.layers.push({ ...makeLayer('image', source.name), ...contentBox(source, scale, ox, oy), id,
      opacity: source.opacity ?? 1, assetId: imageAsset(project, source.previewSrc || source.src, source.name) });
  }
  const count = sourceFor('alive');
  if (count?.textBox) {
    const layer = { ...makeLayer('text', '存活人数'), id: countId, rosterCount: { mode: 'alive' } };
    applyText(layer, count, '0');
    project.layers.push(layer);
  }
}

export function applyPsdReplyLayout(project, document, panelSource) {
  if (!panelSource?.src || !(panelSource.w > 0 && panelSource.h > 0)) throw new Error('请选择尺寸有效的引用框图片层。');
  const scale = Math.min(project.width / document.width, project.height / document.height);
  const ox = (project.width - document.width * scale) / 2, oy = (project.height - document.height * scale) / 2;
  const box = source => ({ x: source.x * scale + ox, y: source.y * scale + oy, w: source.w * scale, h: source.h * scale });
  const layout = defaultReplyLayout(project, box(panelSource));
  for (const [role, part] of [['replyName', 'name'], ['replyBody', 'body'], ['replyPortrait', 'portrait']]) {
    const source = namedLayer(document, role);
    if (source?.w > 0 && source.h > 0) layout[part] = box(source);
  }
  project.replyLayout = layout;
  fitReplyToFrame(project);
  const panel = project.layers.find(layer => layer.replyPart === 'panel'), opacity = panelSource.opacity ?? 1;
  Object.assign(panel, { assetId: imageAsset(project, panelSource.src, panelSource.name || '引用框'), hidden: false, opacity: opacity > 1 ? opacity / 255 : opacity });
  if (panel.slice && scale >= 0.05 && scale <= 4) panel.slice.scale = scale;
  else delete panel.slice;
  return layout;
}

function applyPsdNoteFooters(project, document, scale, ox, oy) {
  const group = project.organization.layers.find(item => item.id === 'village-final-notes-group');
  const body = project.layers.findIndex(layer => layer.id === 'village-final-note-body');
  let at = body >= 0 ? body + 1 : project.layers.findIndex(layer => layer.replyPart);
  for (const [role, id, name, text] of [
    ['noteExecution', 'village-final-note-execution', '处刑记录', '处刑：'],
    ['noteDeaths', 'village-final-note-deaths', '死体记录', '死体：'],
  ]) {
    const guide = namedLayer(document, role);
    if (!guide?.layoutAnchor || guide.w <= 0 || guide.h <= 0) continue;
    const existing = project.layers.findIndex(layer => layer.id === id ||
      (layer.note?.groupId === 'village-final-notes' && layer.type === 'text' && layer.name === name));
    let layer;
    if (existing >= 0) {
      [layer] = project.layers.splice(existing, 1);
      if (existing < at) at--;
    } else {
      const color = role === 'noteDeaths' ? DEATH_NOTE_LABEL_COLOR : '#262b26';
      layer = { ...makeVillageNoteBody(project), id, name, text, rich: [{ start: 0, end: text.length, bold: true, color }] };
      delete layer.textFit;
    }
    Object.assign(layer, contentBox(guide, scale, ox, oy));
    if (guide.textColor) layer.color = guide.textColor;
    project.layers.splice(at++, 0, layer);
    if (!project.organization.layers.some(item => item.members.includes(layer.id))) group?.members.push(layer.id);
  }
}

export function applyPsdSkin(project, document, choices) {
  const psdRoster = document.layers.some(layer => layer.templateImport);
  const fromTemplate = psdRoster || document.layers.some(layer => layer.stagePart || layer.layoutAnchor);
  const freshCanvas = !project.assets.length && !project.characters.length && !project.clips.length && project.width === 1920 && project.height === 1080;
  if (fromTemplate && freshCanvas && [document.width, document.height].every(size => Number.isInteger(size) && size >= 64 && size <= 7680)) {
    Object.assign(project, { width: document.width, height: document.height });
  }
  const existingAssets = new Set(project.assets.map(asset => asset.id));
  const legacyFlowTemplate = project.flowTemplate;
  applyVillageSkin(project);
  if (legacyFlowTemplate) project.flowTemplate = legacyFlowTemplate;
  const skinAssets = new Set(project.assets.filter(asset => !existingAssets.has(asset.id)).map(asset => asset.id));
  const replies = ensureReplyLayers(project);
  const scale = Math.min(project.width / document.width, project.height / document.height);
  const ox = (project.width - document.width * scale) / 2, oy = (project.height - document.height * scale) / 2;
  const splitUI = !!(choices.sidebar || choices.speechPanel);
  for (const [key, label] of SKIN_PARTS) {
    if (key === 'replyPanel') continue;
    const source = document.layers.find(layer => layer.id === choices[key]);
    const id = 'village-final-' + key;
    let target = project.layers.find(layer => layer.id === id);
    if (!source?.src) {
      if (target) target.hidden = true;
      continue;
    }
    if (!target) {
      target = { ...makeLayer('image', label), id };
      const before = project.layers.findIndex(layer => layer.id === 'village-final-nameplate');
      project.layers.splice(before, 0, target);
      project.organization.layers.find(group => group.id === 'village-final-frame-group')?.members.push(id);
    }
    const content = contentBox(source, scale, ox, oy);
    const trimmed = splitUI && DISCUSSION_PARTS.includes(key);
    const assetId = imageAsset(project, (trimmed && source.previewSrc) || source.src, source.name);
    const opacity = source.opacity ?? 1;
    const box = trimmed ? content : { x: source.x * scale + ox, y: source.y * scale + oy, w: source.w * scale, h: source.h * scale };
    Object.assign(target, box, { assetId, hidden: false, opacity: opacity > 1 ? opacity / 255 : opacity });
    if (trimmed && source.role === key) applyChannelArt(project, document, target, source);
    if (key === 'note') {
      const body = project.layers.find(layer => layer.id === 'village-final-note-body');
      if (body) Object.assign(body, villageNoteBounds(project, content));
    }
    if (key === 'nameplate') {
      const name = project.layers.find(layer => layer.id === 'village-final-speaker');
      Object.assign(name, { x: content.x + 16, y: content.y + 12, w: Math.max(40, content.w - 32), h: Math.max(20, content.h - 20) });
    }
  }
  const panelSource = document.layers.find(layer => layer.id === choices.replyPanel);
  if (panelSource?.src) applyPsdReplyLayout(project, document, panelSource);
  else replies.find(layer => layer.replyPart === 'panel').hidden = true;
  for (const role of ['portrait', 'speaker', 'subtitle']) {
    const sample = namedLayer(document, role);
    if (!sample) continue;
    const box = contentBox(sample, scale, ox, oy);
    const target = project.layers.find(layer => layer.id === 'village-final-' + role);
    if (role === 'portrait' || sample.layoutAnchor) Object.assign(target, box);
    else {
      // A raster sample marks where writing starts; the sample sentence is not the text box width.
      const right = target.x + target.w, bottom = target.y + target.h;
      Object.assign(target, { x: box.x, y: box.y, w: Math.max(box.w, right - box.x), h: Math.max(box.h, bottom - box.y) });
    }
    if (role !== 'portrait' && sample.textColor) target.color = sample.textColor;
  }
  if (fromTemplate) {
    const frameSources = document.layers.filter(layer => layer.role === 'rosterFrame' && !layer.channel && layer.src && layer.ownVisible !== false);
    if (frameSources.length > 1) throw new Error('PSD 包含重复的头像框，请保留一个。');
    const source = frameSources[0];
    const frame = { ...makeLayer('image', '头像框模板'), id: 'village-final-roster-frame', hidden: true,
      assetId: source ? imageAsset(project, source.src, source.name) : '', x: 0, y: 0, w: source?.w || 1, h: source?.h || 1,
      ...(source?.slice ? { slice: structuredClone(source.slice) } : {}),
    };
    if (splitUI && source) applyChannelArt(project, document, frame, source);
    project.layers.push(frame);
  }
  const avatars = (document.characters || []).map(character => document.layers.find(layer => layer.id === character.sourceLayerId)).filter(layer => layer?.w > 0 && layer.w === layer.h);
  if (avatars.length) {
    const left = Math.min(...avatars.map(layer => layer.x)), top = Math.min(...avatars.map(layer => layer.y));
    const right = Math.max(...avatars.map(layer => layer.x + layer.w)), bottom = Math.max(...avatars.map(layer => layer.y + layer.h));
    Object.assign(project.layers.find(layer => layer.id === 'village-final-roster-area'), { x: left * scale + ox, y: top * scale + oy, w: (right - left) * scale, h: (bottom - top) * scale });
  }
  for (const [role, id] of [['noteBody', 'note-body'], ['day', 'day'], ['rosterArea', 'roster-area']]) {
    if (role === 'day' && psdRoster) continue;
    const source = namedLayer(document, role), target = project.layers.find(layer => layer.id === 'village-final-' + id);
    if (source && target) Object.assign(target, { x: source.x * scale + ox, y: source.y * scale + oy, w: source.w * scale, h: source.h * scale, ...(source.textColor && role !== 'rosterArea' ? { color: source.textColor } : {}) });
  }
  applyPsdNoteFooters(project, document, scale, ox, oy);
  const rosterPreset = namedLayer(document, 'rosterPreset');
  if (splitUI && rosterPreset?.layoutAnchor && rosterPreset.w > 0 && rosterPreset.h > 0) {
    project.layers.push({ ...makeLayer('text', '人数预设'), ...contentBox(rosterPreset, scale, ox, oy), id: PSD_ROSTER_PRESET, hidden: true });
  }
  if (psdRoster) applyPsdRosterText(project, document, scale, ox, oy);
  layoutVillageRoster(project);
  const used = new Set(project.layers.map(layer => layer.assetId));
  project.assets = project.assets.filter(asset => !skinAssets.has(asset.id) || used.has(asset.id));
}

export const defaultPsdCharacters = document => new Set((document.characters || []).map(character => character.id));

export function applyPsdImport(project, document, choices, characters) {
  if (project.layers.filter(layer => layer.roster).length + characters.length > 30) throw new Error('加入后超过30人，请取消部分人物后再导入。');
  const staged = copyProject(project);
  const previousArt = new Set([...flowTemplateAssetIds(staged), ...staged.layers
    .filter(layer => PSD_ROSTER_FIELDS.includes(layer.id) || ['background', 'frame'].includes(layer.psdStagePart)).map(layer => layer.assetId)]);
  for (const layer of staged.layers) {
    for (const frame of layer.psdTextFrames || []) previousArt.add(frame.assetId);
    for (const id of Object.values(layer.channelArt || {})) previousArt.add(id);
  }
  applyPsdSkin(staged, document, choices);
  const players = characters.map(character => addVillagePlayer(staged, {
    name: character.name,
    aliveId: imageAsset(staged, character.avatarSrc, character.name + '头像'),
    deadId: character.deadSrc ? imageAsset(staged, character.deadSrc, character.name + '退场') : '',
  }).id);
  const used = new Set(flowTemplateAssetIds(staged));
  for (const layer of [...staged.layers, ...staged.prefabs.flatMap(prefab => prefab.layers)]) {
    used.add(layer.assetId);
    for (const frame of layer.psdTextFrames || []) used.add(frame.assetId);
    for (const id of Object.values(layer.channelArt || {})) used.add(id);
    for (const image of layer.rosterCount?.images || []) used.add(image.assetId);
    for (const state of ['alive', 'executed', 'killed']) used.add(layer.roster?.[state]);
  }
  for (const person of staged.characters) {
    used.add(person.portraitId); used.add(person.nameplateId);
    for (const expression of person.expressions) used.add(expression.assetId);
  }
  for (const clip of staged.clips) {
    used.add(clip.reply?.portraitId); used.add(clip.scenery?.assetId);
    used.add(clip.opening?.background.assetId);
    for (const row of clip.revealEntries || []) used.add(row.portraitId);
    for (const result of clip.results || []) { used.add(result.assetId); used.add(result.rightAssetId); }
  }
  staged.assets = staged.assets.filter(asset => !previousArt.has(asset.id) || used.has(asset.id));
  pruneOrganization(staged);
  validateProject(staged);
  delete project.replyLayout;
  delete project.flowTemplate;
  Object.assign(project, staged);
  return players;
}
