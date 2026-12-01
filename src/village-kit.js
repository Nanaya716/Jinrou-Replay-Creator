import { blankProject, makeLayer, uid, pruneOrganization } from './model.js';
import { VILLAGE_DATA } from './village-data.js';
import { ensureReplyLayers } from './replies.js';
import { PSD_DATE_GROUP, PSD_ROSTER_FIELDS, PSD_ROSTER_PRESET, VILLAGE_ROSTER_FIELDS } from './roster.js';

export const VILLAGE_NOTE_LIMITS = { min: 440, max: 1400, initial: 1058 };

// In the first village template, slot numbers and character IDs were independent.
// Keep only the FNV-1a fingerprints needed to recover these links after a rename or reorder.
const legacySlotFingerprints = [
  '07cf03f1b8c1bc14', 'd5e1f5432eae57c6', '84c72681e55aa439', 'edc1cb1f151a1efa', 'beb91b3866199264',
  '7620524a4c621cfb', '70d7d41263f7be80', 'abf7531136a3e9d5', 'a7c1831fe639a2c3', '81f4e465430225ad',
  '3f3768f7370dda06', 'b971ebcc1a58abf7', 'deae5a9ae312bda7', '915ac2687e439a55', '1d518613de6ead5e',
];
const utf8 = new TextEncoder();

function fingerprint(id) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of utf8.encode(id)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash.toString(16).padStart(16, '0');
}

export function isVillageProject(project) {
  return !!project?.layers?.some(layer => layer.id === 'village-final-shell');
}

export function villageCharacter(project, player) {
  if (!player) return;
  const { characters } = project;
  if (player.roster?.characterId) return characters.find(person => person.id === player.roster.characterId);
  const slot = /^(?:village-final-player-)?(\d{2})$/.exec(player.id);
  const expected = slot && legacySlotFingerprints[Number(slot[1]) - 1];
  if (expected) {
    const linked = characters.find(person => person.id.startsWith('cast-') && fingerprint(person.id) === expected);
    if (linked) return linked;
  }
  if (!player.roster) return;
  const named = characters.filter(person => person.name === player.name);
  if (named.length === 1) return named[0];
  const avatar = player.roster.alive || player.assetId;
  if (!avatar) return;
  const matches = (named.length ? named : characters).filter(person =>
    person.portraitId === avatar || person.expressions.some(expression => expression.assetId === avatar));
  if (matches.length === 1) return matches[0];
}

export function villageNoteWidth(project) {
  const panel = project.layers.find(layer => layer.id === 'village-final-note');
  return panel ? project.width - panel.x : VILLAGE_NOTE_LIMITS.initial;
}

export function villageNoteBounds(project, panel) {
  const { x, y, w, h } = panel || VILLAGE_DATA.images['note-panel.png'];
  return { x: x + 38, y: y + 40, w: Math.max(40, Math.min(w, project.width - x) - 76),
    h: Math.max(40, Math.min(h - 76, project.height - 340)) };
}

export function makeVillageNoteBody(project, panel) {
  return { ...makeLayer('text', '公开记录'), ...villageNoteBounds(project, panel), id: 'village-final-note-body',
    fontFamily: 'wenkai', fontSize: 27, lineHeight: 38, color: '#3c413b', textFit: 'shrink',
    note: { groupId: 'village-final-notes', part: 'body', changes: [] } };
}

export function setVillageNoteWidth(project, value) {
  if (!isVillageProject(project)) throw new Error('请先导入讨论布景');
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('笔记宽度应为数字');
  const width = Math.round(Math.max(VILLAGE_NOTE_LIMITS.min, Math.min(VILLAGE_NOTE_LIMITS.max, value)));
  const panel = project.layers.find(layer => layer.id === 'village-final-note');
  if (!panel) throw new Error('记录板内容不完整');
  const dx = project.width - width - panel.x;
  panel.x += dx;
  for (const layer of project.layers) {
    if (layer.note?.groupId === 'village-final-notes' && layer.type === 'text') {
      layer.x += dx;
      layer.w = Math.max(1, layer.w - dx);
    }
  }
  return width;
}

export function createVillageProject({ skin = 'village' } = {}) {
  const project = blankProject('未命名对局');
  if (!['village', 'blank'].includes(skin)) throw new Error('请选择内置布景或空白画面');
  function asset(src, name) {
    const id = uid();
    project.assets.push({ id, type: 'image', src, name });
    return id;
  }
  function layer(key, type, name, box, extra = {}) {
    const result = { ...makeLayer(type, name), id: 'village-final-' + key, ...box, ...extra };
    project.layers.push(result);
    return result;
  }
  function image(key, name, filename, extra = {}) {
    return layer(key, 'image', name, VILLAGE_DATA.images[filename], { assetId: asset('assets/village-final/' + filename, name), ...extra });
  }
  function text(key, name, value, box, extra = {}) {
    return layer(key, 'text', name, box, { text: value, fontFamily: 'wenkai', fontSize: 28, color: '#3c413b', ...extra });
  }
  image('background', '背景', 'background.png', { sceneryBase: true });
  layer('portrait', 'portrait', '当前发言人', { x: 196, y: 26, w: 608, h: 1054 }, { imageAlign: 'bottom' });
  image('note', '记录板', 'note-panel.png', { note: { groupId: 'village-final-notes', part: 'decoration', changes: [] } });
  layer('shell', 'image', '固定外框与全宽发言框', { x: 0, y: 0, w: 1920, h: 1080 }, { assetId: asset('assets/village-final/clean-shell.png', '固定外框与全宽发言框') });
  image('nameplate', '固定姓名签', 'nameplate.png');
  text('day', '日期', '第 1 日', { x: 16, y: 12, w: 164, h: 38 },
    { fontWeight: '700', textAlign: 'center', color: '#5a4c35', note: { groupId: 'village-final-date', part: 'body', changes: [] } });
  text('roster-label', '生存表标签', '生存表', { x: 16, y: 48, w: 164, h: 19 }, { fontSize: 16, textAlign: 'center', color: '#66695f' });
  text('roster-area', '名单排版区域', '', { x: 8, y: 72, w: 180, h: 732 }, { hidden: true });
  text('alive-label', '人数标签', '生存', { x: 16, y: 756, w: 164, h: 22 }, { fontSize: 17, textAlign: 'center', color: '#646655' });
  text('alive', '生存人数', '0', { x: 16, y: 779, w: 164, h: 27 }, { fontSize: 25, lineHeight: 27, textAlign: 'center', color: '#7b5732', rosterCount: { mode: 'alive' } });
  layer('speaker', 'name', '姓名', { x: 214, y: 764, w: 268, h: 39 },
    { fontFamily: 'wenkai', fontSize: 30, lineHeight: 38, fontWeight: '700', color: '#665232', textFit: 'shrink' });
  layer('subtitle', 'subtitle', '全宽发言', { x: 40, y: 852, w: 1840, h: 188 },
    { fontFamily: 'wenkai', fontSize: 36, lineHeight: 46, color: '#303831', subtitleReveal: 'wipe' });
  project.layers.push(makeVillageNoteBody(project));
  project.organization.layers = [
    { id: 'village-final-frame-group', name: '固定框体', collapsed: true, members: ['village-final-shell', 'village-final-nameplate', 'village-final-roster-label', 'village-final-alive-label'] },
    { id: 'village-final-player-group', name: '生存表', collapsed: true, members: ['village-final-day', 'village-final-alive'] },
    { id: 'village-final-notes-group', name: '公开记录', collapsed: true, members: ['village-final-note', 'village-final-note-body'] },
    { id: 'village-final-dialogue-group', name: '发言', collapsed: true, members: ['village-final-portrait', 'village-final-speaker', 'village-final-subtitle'] },
  ];
  if (skin === 'blank') {
    project.assets = [];
    for (const item of project.layers) {
      if (item.type === 'image') { item.assetId = ''; item.hidden = true; }
      if (item.type === 'text' && (!item.note || item.id === 'village-final-day')) item.hidden = true;
    }
  }
  if (skin === 'village') ensureReplyLayers(project);
  layoutVillageRoster(project);
  return project;
}

export function clearVillageSkin(project) {
  delete project.replyLayout;
  delete project.flowTemplate;
  const ids = ['shell', 'sidebar', 'speechPanel', 'note', 'nameplate', 'background', 'day'].map(key => 'village-final-' + key);
  for (const layer of project.layers) {
    if (ids.includes(layer.id) || VILLAGE_ROSTER_FIELDS.includes(layer.id) || PSD_ROSTER_FIELDS.includes(layer.id) || layer.replyPart === 'panel') layer.hidden = true;
  }
}

export function imageAsset(project, src, name) {
  let asset = project.assets.find(item => item.type === 'image' && item.src === src);
  if (!asset) project.assets.push(asset = { id: uid(), name: name.slice(0, 200), src, type: 'image' });
  return asset.id;
}

function rosterGrid(area, slots, columns, reserved) {
  const gap = 4;
  for (let rows = Math.ceil(slots / columns); ; rows++) {
    const side = Math.floor(Math.min((area.w + gap) / columns, (area.h + gap) / rows)) - gap;
    if (side <= 4) return null;
    const usedWidth = columns * (side + gap) - gap;
    const startX = area.x + Math.floor((area.w - usedWidth) / 2);
    const cells = [];
    for (let index = 0; index < rows * columns && cells.length < slots; index++) {
      const x = startX + index % columns * (side + gap), y = area.y + Math.floor(index / columns) * (side + gap);
      if (reserved.some(box => x - 2 < box.x + box.w && x + side + 2 > box.x && y - 2 < box.y + box.h && y + side + 2 > box.y)) continue;
      cells.push({ x, y });
    }
    if (cells.length === slots) return { cells, side };
  }
}

export function villageRosterPreset(area, people) {
  const unit = Math.min(area.w / 180, area.h / 732);
  const columns = people >= 19 ? 3 : 2;
  const rows = Math.ceil(people / columns);
  const spare = (columns - people % columns) % columns;
  const gap = 4 * unit, strip = 44 * unit;
  const side = rows ? Math.floor(Math.min(118 * unit,
    (area.h - (rows - 1) * gap - (spare ? 0 : strip + gap)) / rows)) : 0;
  const rowWidth = columns * side + (columns - 1) * gap;
  const width = Math.max(area.w, rowWidth);
  const left = area.x + (width - rowWidth) / 2;
  const at = index => ({ x: Math.round(left + (index % columns) * (side + gap)),
    y: Math.round(area.y + Math.floor(index / columns) * (side + gap)) });
  const cells = Array.from({ length: people }, (_, index) => at(index));
  const target = spare ? { ...at(people), w: spare * side + (spare - 1) * gap, h: side } :
    { x: area.x, y: rows ? cells.at(-1).y + side + gap : area.y, w: width, h: strip };
  // Preserve the authored label and number proportions from the original 15-player slot.
  const ratio = spare === 1 ? side / 88 : Math.min(1.05 * unit, target.w / 172, target.h / 48);
  const textX = spare === 1 ? target.x : target.x + (target.w - 164 * ratio) / 2;
  const label = spare === 1 ? { x: textX + 10 * ratio, y: target.y + 7 * ratio, w: 65 * ratio, h: 32 * ratio } :
    { x: textX, y: target.y + (target.h - 32 * ratio) / 2, w: 65 * ratio, h: 32 * ratio };
  const count = spare === 1 ? { x: textX, y: target.y + 44 * ratio, w: 91 * ratio, h: 46 * ratio } :
    { x: textX + 73 * ratio, y: target.y + (target.h - 46 * ratio) / 2, w: 91 * ratio, h: 46 * ratio };
  return { cells, side, label, count, sidebarWidth: width + 16 * unit, unit, columns };
}

export function layoutVillageRoster(project) {
  const players = project.layers.filter(layer => layer.roster);
  if (players.length > 30) throw new Error('当前生存表最多支持30人');
  const area = project.layers.find(layer => layer.id === 'village-final-roster-area') || { x: 8, y: 72, w: 180, h: 732 };
  const count = project.layers.find(layer => layer.id === 'village-final-alive');
  const label = project.layers.find(layer => layer.id === 'village-final-alive-label');
  const slots = players.length + Number(!!players.length && !!(count || label));
  const reserved = project.layers.filter(layer => !layer.hidden && (PSD_ROSTER_FIELDS.includes(layer.id) || layer.note?.groupId === PSD_DATE_GROUP));
  let grid;
  if (project.layers.some(layer => layer.id === PSD_ROSTER_PRESET)) {
    grid = villageRosterPreset(area, players.length);
    const [, psdLabelId, psdCountId] = PSD_ROSTER_FIELDS;
    const footerLabel = project.layers.find(layer => layer.id === psdLabelId);
    const footerCount = project.layers.find(layer => layer.id === psdCountId);
    if (footerLabel) Object.assign(footerLabel, grid.label);
    if (footerCount) {
      const ratio = grid.count.h / footerCount.h;
      const scale = (value, min, max) => Math.max(min, Math.min(max, value * ratio));
      footerCount.fontSize = scale(footerCount.fontSize, 6, 600);
      if (footerCount.lineHeight !== undefined) footerCount.lineHeight = scale(footerCount.lineHeight, 1, 1200);
      if (footerCount.letterSpacing !== undefined) footerCount.letterSpacing = scale(footerCount.letterSpacing, -30, 100);
      Object.assign(footerCount, grid.count);
    }
    const sidebar = project.layers.find(layer => layer.id === 'village-final-sidebar');
    if (sidebar) {
      const delta = grid.sidebarWidth - sidebar.w;
      sidebar.w = grid.sidebarWidth;
      sidebar.slice ||= { left: 8, top: 0, right: 8, bottom: 0, scale: Math.max(0.05, Math.min(4, grid.unit)) };
      for (const layer of project.layers) {
        if (layer.id === 'village-final-nameplate' || layer.id === 'village-final-speaker') layer.x += delta;
        if (layer.id === 'village-final-day' || layer.id === PSD_ROSTER_FIELDS[0]) layer.x += delta / 2;
      }
    }
  } else {
    const two = slots ? rosterGrid(area, slots, 2, reserved) : { cells: [], side: 0 };
    const three = slots && (!two || players.length > 18) ? rosterGrid(area, slots, 3, reserved) : null;
    grid = three && three.side > (two?.side || 0) ? three : two;
  }
  if (!grid || (players.length && grid.side <= 4)) throw new Error('名单区域放不下头像，请扩大名单区域或移动名单文字。');
  const { cells, side } = grid;
  project.layers = project.layers.filter(layer => !layer.id.startsWith('village-final-cell-'));
  const frameTemplate = project.layers.find(layer => layer.id === 'village-final-roster-frame');
  const frameAsset = players.length ? frameTemplate ? frameTemplate.assetId : imageAsset(project, 'assets/village-final/avatar-cell.png', '头像格框') : '';
  for (const [index, { x, y }] of cells.entries()) {
    const player = players[index];
    if (player) Object.assign(player, { x, y, w: side, h: side });
    if (!frameAsset) continue;
    const frame = { ...makeLayer('image', player ? '头像格框' : '人数格框'), id: 'village-final-cell-' + (player?.id || 'count'),
      assetId: frameAsset, x: x - 2, y: y - 2, w: side + 4, h: side + 4,
      ...(frameTemplate?.channelArt ? { channelArt: { ...frameTemplate.channelArt } } : {}),
      ...(!frameTemplate ? { slice: { left: 2, top: 2, right: 2, bottom: 2 } } : frameTemplate.slice ? { slice: structuredClone(frameTemplate.slice) } : {}) };
    const at = project.layers.findIndex(layer => layer.id === (player?.id || 'village-final-alive-label'));
    project.layers.splice(at < 0 ? project.layers.length : at, 0, frame);
  }
  const last = cells[players.length];
  if (count && count.rosterCount?.mode !== 'manual') count.text = String(players.length);
  if (count && last) Object.assign(count, { x: last.x, y: last.y + side / 2, w: side, h: side * 0.42, textFit: 'shrink' });
  if (label && last) Object.assign(label, { x: last.x, y: last.y + side / 8, w: side, h: side * 0.3, textFit: 'shrink' });
  for (const id of VILLAGE_ROSTER_FIELDS) {
    const layer = project.layers.find(item => item.id === id);
    if (layer) layer.hidden = !players.length;
  }
  const group = project.organization?.layers?.find(item => item.id === 'village-final-player-group');
  if (group) group.members = ['village-final-day', 'village-final-alive', 'village-final-cell-count', ...PSD_ROSTER_FIELDS,
    ...players.flatMap(player => ['village-final-cell-' + player.id, player.id])];
  pruneOrganization(project);
  return players;
}

export function addVillagePlayer(project, { name, portraitId = '', aliveId = '', deadId = '', characterId = '' } = {}) {
  if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new Error('请填写200字以内的姓名');
  if (project.layers.filter(layer => layer.roster).length >= 30) throw new Error('当前生存表最多支持30人');
  for (const id of [portraitId, aliveId, deadId].filter(Boolean)) {
    if (!project.assets.some(asset => asset.id === id && asset.type === 'image')) throw new Error('人物图片不存在，请重新选择');
  }
  let character = characterId && project.characters.find(item => item.id === characterId);
  if (characterId && !character) throw new Error('所选角色不存在');
  if (!character) {
    character = { id: uid(), name: name.trim(), portraitId, nameplateId: '', expressions: [] };
    project.characters.push(character);
  }
  const alive = aliveId || '';
  const player = { ...makeLayer('image', name.trim()), assetId: alive,
    roster: { characterId: character.id, alive, executed: deadId, killed: deadId, initial: 'alive', changes: [] } };
  project.layers.push(player);
  layoutVillageRoster(project);
  return player;
}

export function removeVillagePlayer(project, id) {
  const player = project.layers.find(layer => layer.id === id && layer.roster);
  if (!player) throw new Error('此人物已不在名单中');
  project.layers = project.layers.filter(layer => layer.id !== id && layer.id !== 'village-final-cell-' + id);
  layoutVillageRoster(project);
}

export function applyVillageSkin(project) {
  delete project.replyLayout;
  delete project.flowTemplate;
  const removed = ['village-final-roster-frame', 'village-final-sidebar', 'village-final-speechPanel', PSD_ROSTER_PRESET, ...PSD_ROSTER_FIELDS];
  project.layers = project.layers.filter(layer => !removed.includes(layer.id));
  const skin = createVillageProject();
  skin.layers = skin.layers.filter(layer => !layer.replyPart);
  if (isVillageProject(project) && !project.layers.some(layer => layer.id === 'village-final-note-body')) {
    skin.layers = skin.layers.filter(layer => layer.id !== 'village-final-note-body');
  }
  const roles = new Set(skin.layers.map(layer => layer.id));
  for (const layer of skin.layers) {
    const old = project.layers.find(item => item.id === layer.id);
    if (old?.note && layer.note) {
      layer.text = old.text; layer.note.changes = structuredClone(old.note.changes);
      if (old.rich) layer.rich = structuredClone(old.rich);
      if (layer.id !== 'village-final-day') layer.hidden = old.hidden;
    }
  }
  const assetMap = new Map(skin.assets.map(asset => [asset.id, imageAsset(project, asset.src, asset.name)]));
  for (const layer of skin.layers) if (layer.assetId) layer.assetId = assetMap.get(layer.assetId);
  project.layers = [...skin.layers, ...project.layers.filter(layer => !roles.has(layer.id) && !layer.id.startsWith('village-final-cell-'))];
  project.organization ||= { layers: [], assets: [] };
  for (const group of skin.organization.layers) {
    project.organization.layers = project.organization.layers.filter(item => item.id !== group.id);
    project.organization.layers.push(group);
  }
  ensureReplyLayers(project).find(layer => layer.replyPart === 'panel').hidden = false;
  layoutVillageRoster(project);
  return project;
}

