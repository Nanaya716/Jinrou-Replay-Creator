import { uiMessages } from './i18n.js';

export const MP4_VIDEO_COLOUR_SPACE = Object.freeze({
  primaries: 'bt709',
  transfer: 'iec61966-2-1',
  matrix: 'bt709',
  fullRange: false,
});

const weightScale = 65536;
const redLuma = Math.round(0.2126 * weightScale);
const greenLuma = Math.round(0.7152 * weightScale);
const blueLuma = weightScale - redLuma - greenLuma;
const narrowLuma = 219 / (255 * weightScale);
const blueChroma = 224 / (4 * 255 * 1.8556);
const redChroma = 224 / (4 * 255 * 1.5748);
const red = pixel => pixel & 255;
const blue = pixel => (pixel >>> 16) & 255;
const luminance = pixel => red(pixel) * redLuma + ((pixel >>> 8) & 255) * greenLuma + blue(pixel) * blueLuma;

// Canvas pixels are sRGB. BT.709 shares those primaries, so keep the transfer function
// and convert the actual samples to video range (16–235 luma, 16–240 chroma).
export function rgbaToLimitedNv12(rgba, width, height, output) {
  const pixels = new DataView(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  let chroma = width * height;
  for (let row = 0; row < height; row += 2) {
    const nextRow = (row + 1) * width;
    for (let top = row * width, bottom = nextRow; top < nextRow; top += 2, bottom += 2) {
      const a = pixels.getUint32(top * 4, true);
      const b = pixels.getUint32((top + 1) * 4, true);
      const c = pixels.getUint32(bottom * 4, true);
      const d = pixels.getUint32((bottom + 1) * 4, true);
      const ya = luminance(a), yb = luminance(b), yc = luminance(c), yd = luminance(d);
      output[top] = Math.round(16 + ya * narrowLuma);
      output[top + 1] = Math.round(16 + yb * narrowLuma);
      output[bottom] = Math.round(16 + yc * narrowLuma);
      output[bottom + 1] = Math.round(16 + yd * narrowLuma);

      // NV12 stores one interleaved Cb/Cr pair for each 2×2 block.
      const totalLuma = (ya + yb + yc + yd) / weightScale;
      const totalBlue = blue(a) + blue(b) + blue(c) + blue(d);
      const totalRed = red(a) + red(b) + red(c) + red(d);
      output[chroma++] = Math.round(128 + (totalBlue - totalLuma) * blueChroma);
      output[chroma++] = Math.round(128 + (totalRed - totalLuma) * redChroma);
    }
  }
  return output;
}

export function createMp4FrameCapture(canvas) {
  const { width, height } = canvas;
  const context = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb', willReadFrequently: true });
  if (!context) throw new Error(uiMessages().export.errors.mp4Canvas);
  const data = new Uint8Array(width * height * 3 / 2);
  let captured = false, band;
  return (timestamp, duration, unchanged = false, stableTop = 0) => {
    if (!captured || (!unchanged && (!stableTop || stableTop >= height || stableTop % 2 !== 0))) {
      rgbaToLimitedNv12(context.getImageData(0, 0, width, height).data, width, height, data);
    } else if (!unchanged) {
      // Preserve the exact NV12 representation of the unmodified area (Y and UV have different strides in rows).
      const rows = height - stableTop, pixels = width * rows;
      if (band?.length !== pixels * 1.5) band = new Uint8Array(pixels * 1.5);
      rgbaToLimitedNv12(context.getImageData(0, stableTop, width, rows).data, width, rows, band);
      data.set(band.subarray(0,pixels), stableTop*width);
      data.set(band.subarray(pixels), width*height + stableTop*width/2);
    }
    captured = true;
    const start = Math.round(timestamp * 1_000_000), end = Math.round((timestamp + duration) * 1_000_000);
    return new VideoFrame(data, {
      format: 'NV12', codedWidth: width, codedHeight: height,
      timestamp: start, duration: end - start, colorSpace: MP4_VIDEO_COLOUR_SPACE,
    });
  };
}
