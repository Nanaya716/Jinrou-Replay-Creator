import { nineSliceRects } from '../nine-slice.js';
import { portraitImageBounds } from '../portrait-layout.js';
import { REVEAL_CROP, replyPortraitImageBounds, visibleImageBounds } from './image-bounds.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function createMediaPainter(context) {
  const keyCanvas = document.createElement('canvas');
  let revealPlate;

  function drawRevealPortrait(layer, element, [left, top, right, bottom]) {
    if (right <= left || bottom <= top) return;
    const { dx = 0, dy = 0, scale = 1 } = layer.revealFraming || {};
    const key = [layer.w, layer.h, dx, dy, scale].join(',');
    if (revealPlate?.element !== element || revealPlate.key !== key) {
      const plate = revealPlate?.canvas || document.createElement('canvas');
      plate.width = Math.max(1, Math.round(layer.w));
      plate.height = Math.max(1, Math.round(layer.h));
      const painter = plate.getContext('2d');
      const px = plate.height / 1080;
      const h = (plate.height - 157 * px) * scale;
      const w = h * (right - left) / (bottom - top);
      painter.drawImage(element, left, top, right - left, bottom - top,
        plate.width * .54 + dx * px - w / 2, plate.height - h + dy * px, w, h);
      const edge = painter.createLinearGradient(0, 0, plate.width, 0);
      for (const [at, color] of [[0, 'transparent'], [.035, '#000'], [.93, '#000'], [1, 'transparent']]) edge.addColorStop(at, color);
      painter.globalCompositeOperation = 'destination-in';
      painter.fillStyle = edge;
      painter.fillRect(0, 0, plate.width, plate.height);
      revealPlate = { canvas: plate, element, key };
    }
    context.drawImage(revealPlate.canvas, layer.x, layer.y, layer.w, layer.h);
  }

  return function drawMediaLayer(item) {
    const { layer, asset } = item;
    let { element } = item;
    if (layer.psdTextBox) {
      const { x, y, w, h } = layer.psdTextBox;
      context.drawImage(element, x, y, w, h);
      return;
    }
    const originalWidth = element.videoWidth || element.naturalWidth;
    const originalHeight = element.videoHeight || element.naturalHeight;
    const crop = layer.crop || {};
    const sx = originalWidth * (crop.left ?? 0) / 100;
    const sy = originalHeight * (crop.top ?? 0) / 100;
    const sw = originalWidth * (1 - ((crop.left ?? 0) + (crop.right ?? 0)) / 100);
    const sh = originalHeight * (1 - ((crop.top ?? 0) + (crop.bottom ?? 0)) / 100);
    if (sw <= 0 || sh <= 0) return;
    if (layer.scenePortrait && asset.type === 'image') {
      const image = item.visibleBounds || visibleImageBounds(element, layer.revealPortrait ? REVEAL_CROP : crop);
      if (layer.revealPortrait) return drawRevealPortrait(layer, element, image.bounds);
      const [left, top, right, bottom] = image.bounds;
      if (right <= left || bottom <= top) return;
      const vw = right - left, vh = bottom - top;
      const ratio = Math.min(layer.w / vw, layer.h / vh);
      const dw = vw * ratio, dh = vh * ratio;
      const dx = layer.x + (layer.w - dw) / 2;
      const dy = layer.imageAlign === 'bottom' ? layer.y + layer.h - dh : layer.y + (layer.h - dh) / 2;
      context.drawImage(element, left, top, vw, vh, dx, dy, dw, dh);
      return;
    }
    if ((layer.replyPart === 'portrait' || layer.portraitFit === 'cover') && asset.type === 'image') {
      const image = item.visibleBounds || visibleImageBounds(element, crop);
      const [left, top, right, bottom] = image.bounds;
      if (right <= left || bottom <= top) return;
      const destination = layer.portraitFit === 'cover' ? portraitImageBounds(layer, image, crop) : replyPortraitImageBounds(layer, image);
      context.drawImage(element, left, top, right - left, bottom - top, destination.x, destination.y, destination.w, destination.h);
      return;
    }
    if (layer.slice && layer.type === 'image' && asset.type === 'image') {
      for (const rect of nineSliceRects({ x: sx, y: sy, w: sw, h: sh }, layer, layer.slice)) context.drawImage(element, ...rect);
      return;
    }
    const ratio = (layer.imageFit === 'cover' ? Math.max : Math.min)(layer.w / sw, layer.h / sh);
    const dw = sw * ratio, dh = sh * ratio;
    let imageY = layer.y + (layer.h - dh) / 2;
    if (layer.imageAlign === 'bottom' && asset.type === 'image') {
      const image = item.visibleBounds || visibleImageBounds(element, crop);
      const visibleBottom = image.bounds[3];
      imageY = layer.y + layer.h - (visibleBottom > sy ? visibleBottom - sy : sh) * ratio;
    }
    if (layer.chromaKey > 0 && asset.type === 'video') {
      keyCanvas.width = Math.max(1, Math.round(dw));
      keyCanvas.height = Math.max(1, Math.round(dh));
      const keyed = keyCanvas.getContext('2d', { willReadFrequently: true });
      keyed.drawImage(element, sx, sy, sw, sh, 0, 0, keyCanvas.width, keyCanvas.height);
      const pixels = keyed.getImageData(0, 0, keyCanvas.width, keyCanvas.height);
      const threshold = 100 * (1 - layer.chromaKey);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const dominance = pixels.data[i + 1] - Math.max(pixels.data[i], pixels.data[i + 2]);
        if (dominance > threshold) pixels.data[i + 3] *= 1 - clamp((dominance - threshold) / 35, 0, 1);
      }
      keyed.putImageData(pixels, 0, 0); element = keyCanvas;
      context.drawImage(element, layer.x + (layer.w - dw) / 2, imageY, dw, dh);
    } else context.drawImage(element, sx, sy, sw, sh, layer.x + (layer.w - dw) / 2, imageY, dw, dh);
  };
}
