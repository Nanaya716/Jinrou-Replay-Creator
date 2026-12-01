import { validateProject } from './model.js';
import { uiMessages } from './i18n.js';
import { createRenderer } from './render.js';
import { exportFileStem, planExport } from './export-range.js';
import { abort, cancellable, createAudioMixer, MAX_AUDIO_BYTES, SAMPLE_RATE } from './audio-mix.js';
export { isSilentMp4 } from './audio-mix.js';

export const AVI_LIMITS = Object.freeze({ frames: 18000, bytes: 512 * 1024 * 1024, audioBytes: MAX_AUDIO_BYTES, sourceBytes: MAX_AUDIO_BYTES, decodedBytes: MAX_AUDIO_BYTES, pixels: 16_777_216 });
const BLOCK_ALIGN = 4;
const encoder = new TextEncoder();
const padded = size => size + (size & 1);
const fourcc = (view, offset, value) => new Uint8Array(view.buffer, view.byteOffset + offset, 4).set(encoder.encode(value));

function chunk(id, payload) {
  const header = new Uint8Array(8), view = new DataView(header.buffer);
  fourcc(view, 0, id); view.setUint32(4, payload.byteLength ?? payload.size, true);
  return [header, payload, ...((payload.byteLength ?? payload.size) & 1 ? [new Uint8Array(1)] : [])];
}

function list(type, parts) {
  const length = parts.reduce((sum, part) => sum + (part.byteLength ?? part.size), 0);
  const header = new Uint8Array(12), view = new DataView(header.buffer);
  fourcc(view, 0, 'LIST'); view.setUint32(4, length + 4, true); fourcc(view, 8, type);
  return [header, ...parts];
}

function streamHeader(type, handler, scale, rate, length, buffer, sampleSize, width = 0, height = 0) {
  const bytes = new Uint8Array(56), view = new DataView(bytes.buffer);
  fourcc(view, 0, type); if (handler) fourcc(view, 4, handler);
  view.setUint32(20, scale, true); view.setUint32(24, rate, true); view.setUint32(32, length, true);
  view.setUint32(36, buffer, true); view.setUint32(40, 0xffffffff, true); view.setUint32(44, sampleSize, true);
  view.setInt16(52, width, true); view.setInt16(54, height, true);
  return bytes;
}

// Frames and PCM are already encoded; keeping them as Blob parts avoids a second full video buffer.
export function buildAvi({ width, height, fps, frames, pcm = null }) {
  for (const value of [width, height, fps]) if (!Number.isInteger(value) || value < 1) throw new Error(uiMessages().export.errors.aviDimensions);
  if (width > 7680 || height > 7680 || width * height > AVI_LIMITS.pixels || fps > 120) throw new Error(uiMessages().export.errors.aviResolution);
  if (!Array.isArray(frames) || !frames.length || frames.length > AVI_LIMITS.frames) throw new Error(uiMessages().export.errors.aviFrameCount);
  const samples = Math.round(frames.length * SAMPLE_RATE / fps);
  if (pcm !== null && (!(pcm instanceof Uint8Array) || pcm.byteLength !== samples * BLOCK_ALIGN || pcm.byteLength > AVI_LIMITS.audioBytes)) throw new Error(uiMessages().export.errors.aviPcm);
  const sizes = frames.map(frame => frame instanceof Blob ? frame.size : frame instanceof Uint8Array ? frame.byteLength : 0);
  if (sizes.some(size => !size)) throw new Error(uiMessages().export.errors.aviEmptyFrame);
  const maxFrame = Math.max(...sizes);
  const maxAudio = pcm ? Math.ceil(SAMPLE_RATE / fps) * BLOCK_ALIGN : 0;
  const main = new Uint8Array(56), mainView = new DataView(main.buffer);
  mainView.setUint32(0, Math.round(1_000_000 / fps), true);
  mainView.setUint32(4, Math.min(0xffffffff, maxFrame * fps + (pcm ? SAMPLE_RATE * BLOCK_ALIGN : 0)), true);
  mainView.setUint32(12, 0x10 | (pcm ? 0x100 : 0), true);
  mainView.setUint32(16, frames.length, true); mainView.setUint32(24, pcm ? 2 : 1, true);
  mainView.setUint32(28, Math.max(maxFrame, maxAudio), true); mainView.setUint32(32, width, true); mainView.setUint32(36, height, true);
  const format = new Uint8Array(40), formatView = new DataView(format.buffer);
  formatView.setUint32(0, 40, true); formatView.setInt32(4, width, true); formatView.setInt32(8, height, true);
  formatView.setUint16(12, 1, true); formatView.setUint16(14, 24, true); fourcc(formatView, 16, 'MJPG'); formatView.setUint32(20, maxFrame, true);
  const streams = list('strl', [...chunk('strh', streamHeader('vids', 'MJPG', 1, fps, frames.length, maxFrame, 0, width, height)), ...chunk('strf', format)]);
  if (pcm) {
    const wave = new Uint8Array(16), waveView = new DataView(wave.buffer);
    waveView.setUint16(0, 1, true); waveView.setUint16(2, 2, true); waveView.setUint32(4, SAMPLE_RATE, true);
    waveView.setUint32(8, SAMPLE_RATE * BLOCK_ALIGN, true); waveView.setUint16(12, BLOCK_ALIGN, true); waveView.setUint16(14, 16, true);
    streams.push(...list('strl', [...chunk('strh', streamHeader('auds', '', BLOCK_ALIGN, SAMPLE_RATE * BLOCK_ALIGN, samples, maxAudio, BLOCK_ALIGN)), ...chunk('strf', wave)]));
  }
  const headers = list('hdrl', [...chunk('avih', main), ...streams]);
  const movie = [], index = new Uint8Array(frames.length * (pcm ? 2 : 1) * 16), indexView = new DataView(index.buffer);
  let offset = 4, entry = 0;
  const add = (id, payload) => {
    const size = payload.byteLength ?? payload.size;
    fourcc(indexView, entry, id); indexView.setUint32(entry + 4, 0x10, true);
    indexView.setUint32(entry + 8, offset, true); indexView.setUint32(entry + 12, size, true);
    entry += 16; offset += 8 + padded(size); movie.push(...chunk(id, payload));
  };
  for (let frame = 0; frame < frames.length; frame++) {
    add('00dc', frames[frame]);
    if (pcm) add('01wb', pcm.subarray(Math.round(frame * SAMPLE_RATE / fps) * BLOCK_ALIGN, Math.round((frame + 1) * SAMPLE_RATE / fps) * BLOCK_ALIGN));
  }
  const parts = [...headers, ...list('movi', movie), ...chunk('idx1', index)];
  const size = 12 + parts.reduce((sum, part) => sum + (part.byteLength ?? part.size), 0);
  if (size > AVI_LIMITS.bytes) throw new Error(uiMessages().export.errors.aviSize);
  const riff = new Uint8Array(12), riffView = new DataView(riff.buffer);
  fourcc(riffView, 0, 'RIFF'); riffView.setUint32(4, size - 8, true); fourcc(riffView, 8, 'AVI ');
  return new Blob([riff, ...parts], { type: 'video/x-msvideo' });
}

async function mixAudio(project, samples, onProgress, signal, offset) {
  const progressText = uiMessages().export.progress;
  const mixer = createAudioMixer(project, offset, samples, signal, asset => onProgress(0, progressText.readAviAudio(asset.name)));
  if (!mixer) return null;
  if (samples * BLOCK_ALIGN > AVI_LIMITS.audioBytes) throw new Error(uiMessages().export.errors.aviAudioSize);
  let pcm, view;
  const blockSamples = SAMPLE_RATE * 4;
  for (let first = 0; first < samples; first += blockSamples) {
    const count = Math.min(blockSamples, samples - first);
    const rendered = await mixer.render(first, count);
    if (!rendered) continue;
    if (!pcm) {
      pcm = new Uint8Array(samples * BLOCK_ALIGN);
      view = new DataView(pcm.buffer);
    }
    const left = rendered.getChannelData(0), right = rendered.getChannelData(1);
    for (let i = 0; i < count; i++) {
      const a = Math.max(-1, Math.min(1, left[i])), b = Math.max(-1, Math.min(1, right[i]));
      view.setInt16((first + i) * BLOCK_ALIGN, Math.round(a * (a < 0 ? 32768 : 32767)), true);
      view.setInt16((first + i) * BLOCK_ALIGN + 2, Math.round(b * (b < 0 ? 32768 : 32767)), true);
    }
    onProgress(0.1 * (first + count) / samples, progressText.aviMix(((first + count) / SAMPLE_RATE).toFixed(1)));
  }
  return pcm ?? null;
}

export async function exportAvi(project, onProgress = () => {}, signal, range) {
  const progressText = uiMessages().export.progress;
  abort(signal); validateProject(project);
  const { project: output, startFrame, endFrame, suffix } = planExport(project, range);
  project = output;
  const frames = endFrame - startFrame;
  if (!frames) throw new Error(uiMessages().export.errors.noFrames);
  if (frames > AVI_LIMITS.frames) throw new Error(uiMessages().export.errors.aviFrames);
  if (project.width * project.height > AVI_LIMITS.pixels) throw new Error(uiMessages().export.errors.aviCanvas);
  onProgress(0, progressText.aviPrepare);
  const pcm = await mixAudio(project, Math.round(frames * SAMPLE_RATE / project.fps), onProgress, signal, startFrame / project.fps);
  abort(signal);
  const canvas = document.createElement('canvas'), renderer = createRenderer(canvas), encoded = [];
  let bytes = pcm?.byteLength || 0;
  const cancelRender = () => renderer.dispose();
  signal?.addEventListener('abort', cancelRender, { once: true });
  try {
    if (document.fonts?.ready) await cancellable(document.fonts.ready, signal);
    for (let frame = 0; frame < frames; frame++) {
      abort(signal);
      await cancellable(renderer.draw(project, (startFrame + frame) / project.fps), signal);
      abort(signal);
      const jpeg = await cancellable(new Promise((resolve, reject) => canvas.toBlob(blob => blob?.type === 'image/jpeg' ? resolve(blob) : reject(new Error(uiMessages().export.errors.jpeg)), 'image/jpeg', 0.9)), signal);
      abort(signal);
      bytes += padded(jpeg.size) + 24 + (pcm ? 24 : 0);
      if (bytes + 1024 > AVI_LIMITS.bytes) throw new Error(uiMessages().export.errors.aviSize);
      encoded.push(jpeg);
      onProgress(0.1 + 0.87 * (frame + 1) / frames, progressText.aviFrames(frame + 1, frames));
      // Yield even for tiny/static canvases so the Cancel button remains responsive.
      await cancellable(new Promise(resolve => setTimeout(resolve, 0)), signal);
    }
    abort(signal); onProgress(0.98, progressText.aviIndex);
    const blob = buildAvi({ width: project.width, height: project.height, fps: project.fps, frames: encoded, pcm });
    abort(signal);
    const filename = `${exportFileStem(project.title)}${suffix}.avi`, url = URL.createObjectURL(blob);
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
    const timer = setTimeout(() => URL.revokeObjectURL(url), 60000); timer.unref?.();
    onProgress(1, progressText.aviSaved);
    return { filename, blob };
  } finally { signal?.removeEventListener('abort', cancelRender); renderer.dispose(); }
}
