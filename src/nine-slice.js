import { rosterDefinition } from './roster.js';

export function supportsSlice(project, layer) {
  return layer.type === 'image' && !rosterDefinition(project, layer) && !layer.rosterCount && !layer.scenePortrait && layer.replyPart !== 'portrait' && !['victim', 'leftPortrait', 'rightPortrait'].includes(layer.nightPart);
}

// Borders are source pixels after crop; reserve a center pixel when an image is too small.
export function nineSliceRects(source, destination, slice) {
  const { left, top, right, bottom } = slice;
  const thickness = slice.scale ?? 1;
  if (![source.x, source.y, source.w, source.h, destination.x, destination.y, destination.w, destination.h, left, top, right, bottom, thickness].every(Number.isFinite)
    || source.w <= 0 || source.h <= 0 || destination.w <= 0 || destination.h <= 0 || Math.min(left, top, right, bottom) < 0 || thickness <= 0) return [];
  const sourceScale = Math.min(1,
    left + right ? Math.max(0, source.w - 1) / (left + right) : 1,
    top + bottom ? Math.max(0, source.h - 1) / (top + bottom) : 1);
  const l = left * sourceScale, t = top * sourceScale, r = right * sourceScale, b = bottom * sourceScale;
  const scale = Math.min(thickness, l + r ? destination.w / (l + r) : thickness, t + b ? destination.h / (t + b) : thickness);
  const sx = [source.x, source.x + l, source.x + source.w - r, source.x + source.w];
  const sy = [source.y, source.y + t, source.y + source.h - b, source.y + source.h];
  const dx = [destination.x, destination.x + l * scale, destination.x + destination.w - r * scale, destination.x + destination.w];
  const dy = [destination.y, destination.y + t * scale, destination.y + destination.h - b * scale, destination.y + destination.h];
  const rects = [];
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
    const sw = sx[x + 1] - sx[x], sh = sy[y + 1] - sy[y], dw = dx[x + 1] - dx[x], dh = dy[y + 1] - dy[y];
    if (sw > 0 && sh > 0 && dw > 0 && dh > 0) rects.push([sx[x], sy[y], sw, sh, dx[x], dy[y], dw, dh]);
  }
  return rects;
}
