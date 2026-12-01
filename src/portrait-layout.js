import { uid } from './model.js';
import { PSD_ROSTER_FIELDS } from './roster.js';

const defaults = { dx: 0, dy: 0, scale: 1 };

export function autoPortraitFraming(project, box = project.layers.find(layer => layer.type === 'portrait' && !layer.clipId)) {
  // Keep the initial headroom relative to the author's box so later moves and resizing still work.
  return box ? { top: Math.max(0, Math.min(0.95, (project.height * 2 / 17 - box.y) / box.h)), originX: box.x + box.w / 2 } : { top: 0 };
}

// Use the occupied edges inside the canvas, including frames that extend past the roster images.
export function portraitSpaceCenter(width, layers) {
  const roster = [], notes = [];
  for (const layer of layers) {
    if (layer.hidden || layer.opacity === 0 || layer.x >= width || layer.x + layer.w <= 0) continue;
    if (layer.roster || (layer.rosterCount && !PSD_ROSTER_FIELDS.includes(layer.id)) || layer.id.startsWith('village-final-cell-') ||
      (layer.id === 'village-final-sidebar' && layer.slice && layer.assetId)) roster.push(layer);
    else if (layer.type === 'image' && layer.assetId && layer.note?.part === 'decoration') notes.push(layer);
  }
  const intervals = [roster, notes].filter(group => group.length).map(group => ({
    left: Math.max(0, Math.min(...group.map(item => item.x))),
    right: Math.min(width, Math.max(...group.map(item => item.x + item.w))),
  })).sort((a, b) => a.left - b.left);
  if (intervals.length === 2) {
    const [a, b] = intervals;
    return a.right < b.left ? (a.right + b.left) / 2 : null;
  }
  if (!intervals.length) return width / 2;
  const { left, right } = intervals[0];
  if (left === 0 && right === width) return null;
  return left < width - right ? (right + width) / 2 : left / 2;
}

export function makePortraitExpression(project, assetId, name = '') {
  const asset = project.assets.find(item => item.id === assetId && item.type === 'image');
  if (!asset) throw new Error('立绘图片不存在。');
  return { id: uid(), name: (name || asset.name).slice(0, 120), assetId, dx: 0, dy: 0, scale: 1, framing: autoPortraitFraming(project) };
}

export function setDefaultPortrait(project, character, assetId) {
  let entry = character.expressions.find(item => item.assetId === assetId);
  if (assetId && !entry) {
    if (character.expressions.length >= 200) throw new Error('每个人物最多200张立绘。');
    entry = makePortraitExpression(project, assetId); character.expressions.push(entry);
  }
  character.portraitId = assetId;
  if (entry) character.defaultExpressionId = entry.id;
  else delete character.defaultExpressionId;
}

export function defaultPortraitExpression(character) {
  return character?.expressions?.find(item => item.id === character.defaultExpressionId && item.assetId === character.portraitId);
}

export function resolvePortrait(character, expressionId) {
  const expression = character?.expressions?.find(item => item.id === expressionId) || defaultPortraitExpression(character);
  return { expression, assetId: expression?.assetId || character?.portraitId || '' };
}

export function portraitTransform(character, expression) {
  const base = character.portraitTransform || defaults;
  return { scale: base.scale * (expression?.scale ?? 1), dx: base.dx + (expression?.dx ?? 0), dy: base.dy + (expression?.dy ?? 0) };
}

export function portraitGeometry(box, character, expression) {
  if (expression?.framing) box = { ...box, y: box.y + box.h * expression.framing.top, h: box.h * (1 - expression.framing.top) };
  const { dx, dy, scale } = portraitTransform(character, expression);
  return { x: box.x + box.w * (1 - scale) / 2 + dx, y: box.y + box.h * (1 - scale) + dy, w: box.w * scale, h: box.h * scale,
    ...(expression?.framing ? { portraitFit: 'cover' } : {}) };
}

export function portraitGuides(project, layer) {
  const xs = [0, project.width / 2, project.width, layer.x, layer.x + layer.w];
  const ys = [0, project.height / 2, project.height, layer.y, layer.y + layer.h];
  for (const id of ['roster-area', 'note', 'subtitle']) {
    const item = project.layers.find(entry => entry.id === 'village-final-' + id);
    if (!item || (item.hidden && id !== 'roster-area')) continue;
    xs.push(item.x, item.x + item.w); ys.push(item.y, item.y + item.h);
  }
  return { xs: [...new Set(xs)].filter(x => x >= 0 && x <= project.width), ys: [...new Set(ys)].filter(y => y >= 0 && y <= project.height) };
}

export function snapPortrait(box, guides, threshold) {
  const snap = (edges, lines) => {
    let offset = 0, line = null, distance = threshold;
    for (const target of lines) for (const edge of edges) if (Math.abs(target - edge) <= distance) {
      offset = target - edge; distance = Math.abs(offset); line = target;
    }
    return { offset, line };
  };
  const x = snap([box.x, box.x + box.w / 2, box.x + box.w], guides.xs);
  const y = snap([box.y, box.y + box.h / 2, box.y + box.h], guides.ys);
  return { dx: x.offset, dy: y.offset, x: x.line, y: y.line };
}

// Share visible-pixel framing with the compositor and the adjustment window.
export function portraitImageBounds(box, image, crop = {}, bottomAligned = true) {
  const sx = image.width * (crop.left || 0) / 100, sy = image.height * (crop.top || 0) / 100;
  const sw = image.width * (1 - ((crop.left || 0) + (crop.right || 0)) / 100);
  const sh = image.height * (1 - ((crop.top || 0) + (crop.bottom || 0)) / 100);
  const [left, top, right, bottom] = image.bounds;
  const l = Math.max(sx, left), t = Math.max(sy, top), r = Math.min(sx + sw, right), b = Math.min(sy + sh, bottom);
  if (box.portraitFit === 'cover') {
    const w = Math.max(0, r - l), h = Math.max(0, b - t), ratio = w && h ? Math.max(box.w / w, box.h / h) : 0;
    const x = box.portraitSubjectCenter === true && image.subjectCenterX != null
      ? box.x + box.w / 2 - (image.subjectCenterX - l) * ratio : box.x + (box.w - w * ratio) / 2;
    return { x, y: box.y, w: w * ratio, h: h * ratio };
  }
  const ratio = Math.min(box.w / sw, box.h / sh);
  const y = bottomAligned ? box.y + box.h - (b - sy) * ratio : box.y + (box.h - sh * ratio) / 2;
  return { x: box.x + (box.w - sw * ratio) / 2 + (l - sx) * ratio, y: y + (t - sy) * ratio, w: Math.max(0, r - l) * ratio, h: Math.max(0, b - t) * ratio };
}

export function portraitSubjectCenterX(box, image, crop = {}, bottomAligned = true) {
  const drawn = portraitImageBounds(box, image, crop, bottomAligned);
  const left = Math.max(image.width * (crop.left || 0) / 100, image.bounds[0]);
  const right = Math.min(image.width * (1 - (crop.right || 0) / 100), image.bounds[2]);
  return drawn.x + ((image.subjectCenterX ?? (left + right) / 2) - left) * (right > left ? drawn.w / (right - left) : 0);
}
