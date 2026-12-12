import { abort, cancellable, MAX_AUDIO_BYTES, SAMPLE_RATE } from '../src/media/encoding.js';
import { audioLevelPoints } from '../src/audio.js';
import { assetURL, isWorkspaceMediaPath } from '../src/media/source.js';
import { FPS } from './engine.js';

function makeSpan(asset, start, end, sourceStart, loop) {
  if (!asset?.src || start >= end) return undefined;
  const volume = asset.volume ?? (loop ? 0.2 : 1);
  if (volume === 0) return undefined;
  return {
    asset,
    start: start / FPS,
    end: end / FPS,
    sourceStart: sourceStart / FPS,
    loop,
    layer: { volume, audioEdit: { fadeIn: loop ? 0.3 : 0.01, fadeOut: loop ? 0.6 : 0.01 } },
  };
}

export function soundSpans(project, plan, start = 0, end = plan.frames) {
  const music = [],
    voices = [];
  let song = project.music,
    cue = 0,
    source = '';
  function finish(until) {
    const span = makeSpan(song, Math.max(start, cue), Math.min(end, until), cue, true);
    if (span) music.push({ ...span, clipId: source });
  }
  for (const entry of plan.entries) {
    if (entry.start >= end) break;
    const c = entry.clip;
    // Only cues visible from this perspective can interrupt the preceding score.
    const reset = song?.untilDay && c.type === 'day';
    if (c.score !== undefined || reset) {
      finish(entry.start);
      cue = entry.start;
      source = c.id;
      song = c.score === 'stop' ? undefined : c.score === 'default' || !c.score ? project.music : c.score;
    }
    const span = makeSpan(c.sound, Math.max(start, entry.start), Math.min(end, entry.end), entry.start, false);
    if (span) voices.push({ ...span, clipId: c.id });
  }
  finish(end);
  return { music, voices };
}

function firstSpanning(spans, time) {
  let low = 0,
    high = spans.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (spans[mid].end <= time) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function soundWindow(span, duration, from, to) {
  if (!Number.isFinite(duration) || duration <= 0) return undefined;
  const end = span.loop ? span.end : Math.min(span.end, span.sourceStart + duration);
  from = Math.max(from, span.start);
  to = Math.min(to, end);
  if (from >= to) return undefined;
  const elapsed = from - span.sourceStart;
  return {
    from,
    to,
    offset: span.loop ? elapsed % duration : elapsed,
    points: audioLevelPoints({ ...span, end }, from, to),
  };
}

function audioName(asset) {
  return asset.name || asset.src.split('/').at(-1);
}

async function readAudio(asset, signal) {
  const name = audioName(asset);
  const cannotRead = cause => new Error(`无法读取音频「${name}」。请确认文件在素材库内。`, { cause });
  if (!isWorkspaceMediaPath(asset.src, 'audio')) throw cannotRead();
  let response;
  try {
    response = await fetch('/' + assetURL(asset.src), { signal, redirect: 'error' });
  } catch (error) {
    abort(signal);
    throw cannotRead(error);
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw cannotRead();
  }
  const tooLarge = () => new Error(`音频「${name}」超过 128 MiB，请缩短文件后重试。`);
  if (Number(response.headers.get('content-length')) > MAX_AUDIO_BYTES) {
    await response.body.cancel().catch(() => {});
    throw tooLarge();
  }
  const reader = response.body.getReader();
  const parts = [];
  let bytes = 0;
  try {
    while (true) {
      let part;
      try {
        part = await reader.read();
      } catch (error) {
        abort(signal);
        throw cannotRead(error);
      }
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_AUDIO_BYTES) throw tooLarge();
      parts.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return new Blob(parts).arrayBuffer();
}

function createSoundCache(context, signal, onRead = () => {}) {
  const cache = new Map();
  let bytes = 0;
  return span => {
    const { asset } = span;
    const existing = cache.get(asset.src);
    if (existing) {
      cache.delete(asset.src);
      cache.set(asset.src, existing);
      return existing;
    }
    const record = { buffer: null, error: null, bytes: 0, ready: null };
    cache.set(asset.src, record);
    record.ready = (async () => {
      abort(signal);
      onRead(audioName(asset));
      const data = await readAudio(asset, signal);
      let buffer;
      try {
        buffer = await cancellable(context.decodeAudioData(data), signal);
      } catch (error) {
        abort(signal);
        throw new Error(`无法解码音频「${audioName(asset)}」。请检查文件格式。`, { cause: error });
      }
      const size = buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
      if (size > MAX_AUDIO_BYTES) throw new Error(`音频「${audioName(asset)}」解码后超过 128 MiB，请缩短后重试。`);
      record.buffer = buffer;
      record.bytes = size;
      bytes += size;
      for (const [src, item] of cache) {
        if (bytes <= MAX_AUDIO_BYTES) break;
        if (item === record || !item.bytes) continue;
        bytes -= item.bytes;
        cache.delete(src);
      }
    })().catch(error => {
      record.error = error;
    });
    return record;
  };
}

function placeSound(context, span, buffer, window, when, rate = 1) {
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = buffer;
  source.loop = span.loop;
  source.playbackRate.value = rate;
  source.connect(gain).connect(context.destination);
  const { from, to, offset, points } = window;
  gain.gain.setValueAtTime(points[0].level, when);
  for (const point of points.slice(1)) {
    gain.gain.linearRampToValueAtTime(point.level, when + (point.time - from) / rate);
  }
  source.start(when, offset);
  source.stop(when + (to - from) / rate);
  return () => {
    try {
      source.stop();
    } catch {}
    source.disconnect();
    gain.disconnect();
  };
}

export function createMixer({ music, voices }, signal, onRead) {
  if (!music.length && !voices.length) return null;
  const OfflineContext = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error('当前浏览器无法混合导出音轨。');
  const decoder = new OfflineContext(2, 1, SAMPLE_RATE);
  const load = createSoundCache(decoder, signal, onRead);
  return {
    async render(firstFrame, endFrame) {
      abort(signal);
      const from = firstFrame / FPS,
        to = endFrame / FPS;
      const length = Math.round((endFrame * SAMPLE_RATE) / FPS) - Math.round((firstFrame * SAMPLE_RATE) / FPS);
      const spans = [];
      for (const track of [music, voices]) {
        for (let i = firstSpanning(track, from); i < track.length && track[i].start < to; i++) spans.push(track[i]);
      }
      if (!spans.length) return decoder.createBuffer(2, length, SAMPLE_RATE);
      const context = new OfflineContext(2, length, SAMPLE_RATE);
      const release = [];
      try {
        for (const span of spans) {
          const track = load(span);
          await track.ready;
          abort(signal);
          if (track.error) throw track.error;
          const window = soundWindow(span, track.buffer.duration, from, to);
          if (window) release.push(placeSound(context, span, track.buffer, window, window.from - from));
        }
        return await cancellable(context.startRendering(), signal);
      } finally {
        for (const stop of release) stop();
      }
    },
  };
}

export function createPlayer() {
  let audio,
    resume,
    loader,
    controller,
    media,
    lastPlan,
    lastMusic,
    disposed = false;
  let contextError = null;
  const background = {},
    voice = {};

  function stopSlot(slot) {
    slot.release?.();
    slot.release = null;
    slot.span = null;
    slot.track = null;
  }

  function stop() {
    stopSlot(background);
    stopSlot(voice);
  }

  function setTimeline(project, plan) {
    stop();
    controller?.abort();
    controller = new AbortController();
    media = soundSpans(project, plan);
    lastPlan = plan;
    lastMusic = project.music;
    loader = audio && createSoundCache(audio, controller.signal);
  }

  function resumeAudio() {
    if (audio.state === 'running' || audio.state === 'closed' || resume) return;
    resume = audio
      .resume()
      .then(() => {
        contextError = null;
      })
      .catch(() => {
        contextError = '音频播放被阻止，请重新点击播放。';
      })
      .finally(() => {
        resume = null;
      });
  }

  function playSlot(slot, span, time, rate) {
    if (slot.span !== span) {
      stopSlot(slot);
      slot.span = span;
      slot.track = span && loader(span);
    }
    const buffer = slot.track?.buffer;
    if (!buffer) return;
    const now = audio.currentTime;
    const expected = slot.time + (now - slot.when) * slot.rate;
    if (slot.release && slot.rate === rate && Math.abs(expected - time) <= 0.09) return;
    slot.release?.();
    slot.release = null;
    const window = soundWindow(span, buffer.duration, time, span.end);
    if (!window) return;
    slot.release = placeSound(audio, span, buffer, window, now, rate);
    slot.time = time;
    slot.when = now;
    slot.rate = rate;
  }

  return {
    sync(project, plan, frame, rate = 1) {
      if (disposed) return;
      if (frame < 0 || frame >= plan.frames || !Number.isFinite(rate) || rate <= 0) {
        stop();
        return;
      }
      if (lastPlan !== plan || lastMusic !== project.music) setTimeline(project, plan);
      if (!media.music.length && !media.voices.length) return;
      if (!audio) {
        const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!Context) {
          contextError = '当前浏览器不支持音频预览。';
          return;
        }
        try {
          audio = new Context();
          contextError = null;
        } catch {
          contextError = '无法开启音频预览。请重新点击播放。';
          return;
        }
        loader = createSoundCache(audio, controller.signal);
      }
      resumeAudio();
      const time = frame / FPS;
      const index = firstSpanning(media.voices, time);
      const span = media.voices[index];
      const active = span && span.start <= time;
      const songIndex = firstSpanning(media.music, time);
      const song = media.music[songIndex];
      const audible = song && song.start <= time;
      playSlot(background, audible ? song : undefined, time, rate);
      const nextMusic = media.music[songIndex + Number(Boolean(audible))];
      if (nextMusic && nextMusic.start - time < 4 * rate) loader(nextMusic);
      playSlot(voice, active ? span : undefined, time, rate);
      const upcoming = media.voices[index + Number(Boolean(active))];
      if (upcoming && upcoming.start - time < 3 * rate) loader(upcoming);
    },
    get error() {
      return background.track?.error?.message ?? voice.track?.error?.message ?? contextError;
    },
    stop,
    dispose() {
      disposed = true;
      stop();
      controller?.abort();
      if (audio && audio.state !== 'closed') void audio.close().catch(() => {});
      audio = loader = media = lastPlan = lastMusic = null;
    },
  };
}
