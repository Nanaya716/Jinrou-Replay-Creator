import { assetURL } from './media/source.js';
import { audioSpans } from './media/audio-spans.js';
import { audioLevelPoints, audioSourceTime } from './audio.js';
import { uiMessages } from './i18n.js';

export const SAMPLE_RATE = 48000;
export const MAX_AUDIO_BYTES = 128 * 1024 * 1024;
export const abort = signal => { if (signal?.aborted) throw new DOMException(uiMessages().export.cancelled, 'AbortError'); };

export function cancellable(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const cancel = () => { cleanup(); reject(new DOMException(uiMessages().export.cancelled, 'AbortError')); };
    const cleanup = () => signal.removeEventListener('abort', cancel);
    signal.addEventListener('abort', cancel, { once: true });
    Promise.resolve(promise).then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    if (signal.aborted) cancel();
  });
}

// Only a complete ISO BMFF track table proves silence; unknown containers must never silently lose audio.
export function isSilentMp4(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  const code = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  function boxes(start, end) {
    const result = [];
    while (start < end) {
      if (start + 8 > end) return null;
      let size = view.getUint32(start), header = 8;
      if (size === 1) {
        if (start + 16 > end) return null;
        size = Number(view.getBigUint64(start + 8)); header = 16;
      } else if (!size) size = end - start;
      if (!Number.isSafeInteger(size) || size < header || start + size > end) return null;
      result.push({ type: code(start + 4), start: start + header, end: start + size }); start += size;
    }
    return result;
  }
  const roots = boxes(0, bytes.length);
  if (!roots?.some(box => box.type === 'ftyp')) return false;
  const movies = roots.filter(box => box.type === 'moov');
  if (movies.length !== 1) return false;
  const children = boxes(movies[0].start, movies[0].end);
  const tracks = children?.filter(box => box.type === 'trak');
  if (!tracks?.length) return false;
  let video = false;
  for (const track of tracks) {
    const media = boxes(track.start, track.end)?.filter(box => box.type === 'mdia');
    if (media?.length !== 1) return false;
    const handlers = boxes(media[0].start, media[0].end)?.filter(box => box.type === 'hdlr');
    if (handlers?.length !== 1 || handlers[0].start + 12 > handlers[0].end) return false;
    const type = code(handlers[0].start + 8);
    if (type === 'soun') return false;
    if (type === 'vide') video = true;
  }
  return video;
}

async function fetchAudio(asset, signal) {
  const response = await fetch(assetURL(asset.src), { signal });
  if (!response.ok) throw new Error(uiMessages().export.errors.audioRead(asset.name));
  if (Number(response.headers.get('content-length')) > MAX_AUDIO_BYTES) throw new Error(uiMessages().export.errors.audioSourceLimit(asset.name));
  const reader = response.body.getReader(), parts = [];
  let bytes = 0;
  try {
    while (true) {
      abort(signal);
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_AUDIO_BYTES) throw new Error(uiMessages().export.errors.audioSourceLimit(asset.name));
      parts.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  return new Blob(parts).arrayBuffer();
}


export function createAudioMixer(project, offset, samples, signal, onRead = () => {}) {
  const sampleAt = time => Math.ceil((time - offset) * SAMPLE_RATE);
  const spans = audioSpans(project).map(span => ({
    ...span,
    firstSample: Math.max(0, sampleAt(span.start)),
    lastSample: Math.min(samples, sampleAt(span.end)),
  })).filter(span => span.firstSample < span.lastSample);
  if (!spans.length) return null;
  const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error(uiMessages().export.errors.offlineMix);
  const decoder = new OfflineContext(2, 1, SAMPLE_RATE), decoded = new Map();
  const assets = new Map(project.assets.map(asset => [asset.id, asset]));

  async function renderBlock(first, last) {
    abort(signal);
    const start = offset + first / SAMPLE_RATE, end = offset + last / SAMPLE_RATE;
    const active = spans.filter(span => span.firstSample < last && span.lastSample > first);
    const ids = new Set(active.map(({ layer }) => layer.assetId));
    for (const id of decoded.keys()) if (!ids.has(id)) decoded.delete(id);
    let bytes = [...decoded.values()].reduce((total, buffer) => total + decodedSize(buffer), 0);
    for (const { layer } of active) {
      if (decoded.has(layer.assetId)) continue;
      const asset = assets.get(layer.assetId);
      if (!asset) throw new Error(uiMessages().export.errors.audioLayerMissing(layer.name));
      onRead(asset);
      const data = await fetchAudio(asset, signal);
      abort(signal);
      if (asset.type === 'video' && isSilentMp4(data)) { decoded.set(asset.id, null); continue; }
      let buffer;
      try { buffer = await cancellable(decoder.decodeAudioData(data), signal); }
      catch (error) {
        abort(signal);
        throw new Error(uiMessages().export.errors.audioDecode(asset), { cause: error });
      }
      bytes += decodedSize(buffer);
      if (bytes > MAX_AUDIO_BYTES) throw new Error(uiMessages().export.errors.decodedLimit);
      decoded.set(asset.id, buffer);
    }
    if (!active.some(({ layer }) => decoded.get(layer.assetId))) return null;
    const context = new OfflineContext(2, last - first, SAMPLE_RATE), nodes = [];
    try {
      for (const span of active) {
        const buffer = decoded.get(span.layer.assetId);
        if (!buffer || buffer.duration <= span.sourceIn) continue;
        const loopLength = span.loopLength && Math.min(span.loopLength, buffer.duration - span.sourceIn);
        const mediaEnd = loopLength ? span.end : Math.min(span.end, span.start + buffer.duration - span.sourceIn);
        const from = Math.max(start, span.start), to = Math.min(end, mediaEnd);
        if (to <= from) continue;
        const source = context.createBufferSource(), gain = context.createGain();
        source.buffer = buffer; gain.gain.value = span.layer.volume ?? 1;
        if (loopLength) {
          source.loop = true;
          source.loopStart = span.sourceIn;
          source.loopEnd = span.sourceIn + loopLength;
        }
        if (span.layer.audioEdit?.fadeIn || span.layer.audioEdit?.fadeOut) {
          const [first, ...rest] = audioLevelPoints({ ...span, end: mediaEnd }, from, to);
          gain.gain.setValueAtTime(first.level, first.time - start);
          for (const point of rest) gain.gain.linearRampToValueAtTime(point.level, point.time - start);
        }
        source.connect(gain); gain.connect(context.destination);
        source.start(from - start, audioSourceTime({ ...span, loopLength }, from), to - from);
        nodes.push({ source, gain });
      }
      return nodes.length ? await cancellable(context.startRendering(), signal) : null;
    } finally {
      for (const { source, gain } of nodes) { try { source.stop(); } catch {} source.disconnect(); gain.disconnect(); }
    }
  }

  return {
    async render(first, count) {
      const last = first + count, boundaries = new Set([last]);
      // One export block can contain a cut. Limit each mix to the sources playing between cuts.
      for (const { firstSample, lastSample } of spans) {
        if (firstSample > first && firstSample < last) boundaries.add(firstSample);
        if (lastSample > first && lastSample < last) boundaries.add(lastSample);
      }
      if (boundaries.size === 1) return renderBlock(first, last);
      let output = null, cursor = first;
      for (const boundary of [...boundaries].sort((a, b) => a - b)) {
        const block = await renderBlock(cursor, boundary);
        if (block) {
          output ??= decoder.createBuffer(2, count, SAMPLE_RATE);
          for (let channel = 0; channel < 2; channel++) {
            output.copyToChannel(block.getChannelData(channel), channel, cursor - first);
          }
        }
        cursor = boundary;
      }
      return output;
    },
  };
}

function decodedSize(buffer) {
  return buffer ? buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT : 0;
}
