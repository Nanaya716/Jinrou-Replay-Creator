export const REVEAL_CROP = Object.freeze({ minAlpha: 16 });

const imageVisibleBounds = new WeakMap();

export function visibleImageBounds(element, crop = {}) {
  let bounds = imageVisibleBounds.get(element);
  if (!bounds) { bounds = new Map(); imageVisibleBounds.set(element, bounds); }
  const width = element.naturalWidth, height = element.naturalHeight;
  const sx = width * (crop.left ?? 0) / 100, sy = height * (crop.top ?? 0) / 100;
  const ex = width * (1 - (crop.right ?? 0) / 100), ey = height * (1 - (crop.bottom ?? 0) / 100);
  const minimum = crop.minAlpha ?? 1;
  const key = `${width},${height},${sx},${sy},${ex},${ey},${minimum}`;
  if (!bounds.has(key)) {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const sampled = canvas.getContext('2d', { willReadFrequently: true });
    sampled.drawImage(element, 0, 0);
    const x = Math.floor(sx), y = Math.floor(sy), w = Math.ceil(ex) - x, h = Math.ceil(ey) - y;
    let left = ex, top = ey, right = sx, bottom = sy;
    const rowAlpha = new Float64Array(h), rowMoment = new Float64Array(h);
    for (let rowStart = 0; rowStart < h; rowStart += 16) {
      const rows = Math.min(16, h - rowStart), pixels = sampled.getImageData(x, y + rowStart, w, rows).data;
      for (let row = 0; row < rows; row++) for (let column = 0; column < w; column++) {
        const alpha = pixels[(row * w + column) * 4 + 3];
        if (alpha < minimum) continue;
        left = Math.min(left, x + column); top = Math.min(top, y + rowStart + row);
        right = Math.max(right, x + column + 1); bottom = Math.max(bottom, y + rowStart + row + 1);
        rowAlpha[rowStart + row] += alpha;
        rowMoment[rowStart + row] += (x + column + 0.5) * alpha;
      }
    }
    const visible = right > left && bottom > top ? [Math.max(sx, left), Math.max(sy, top), Math.min(ex, right), Math.min(ey, bottom)] : [0, 0, 0, 0];
    const subjectBottom = visible[1] + (visible[3] - visible[1]) * 0.3;
    let alpha = 0, moment = 0;
    // The upper silhouette follows the head and torso instead of an outstretched arm.
    for (let row = Math.floor(visible[1]) - y; row < Math.ceil(subjectBottom) - y; row++) {
      const fraction = Math.max(0, Math.min(y + row + 1, subjectBottom) - Math.max(y + row, visible[1]));
      alpha += rowAlpha[row] * fraction; moment += rowMoment[row] * fraction;
    }
    bounds.set(key, { width, height, bounds: visible, subjectCenterX: alpha ? moment / alpha : (visible[0] + visible[2]) / 2 });
  }
  return bounds.get(key);
}

export function replyPortraitImageBounds(box, image) {
  const [left, top, right, bottom] = image.bounds;
  const w = right - left, h = bottom - top;
  const ratio = w > 0 && h > 0 ? Math.min(box.w / w, box.h / h) : 0;
  return { x: box.x + (box.w - w * ratio) / 2, y: box.y + (box.h - h * ratio) / (box.imageAlign === 'bottom' ? 1 : 2), w: w * ratio, h: h * ratio };
}
