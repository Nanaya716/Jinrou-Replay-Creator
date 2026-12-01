import { audioLevel, audioSourceTime } from '../audio.js';
import { audioSpans } from './audio-spans.js';
import { assetURL, waitForMediaEvent } from './source.js';

export function createAudioPlayer() {
  let context;
  let lastError = null;
  const records = new Map();
  const output = { startRequest: null };
  function trackStart(state, request) {
    state.startRequest = request;
    void request.catch(error => {
      if (state.startRequest === request && error.name !== 'AbortError') lastError = error;
    }).finally(() => {
      if (state.startRequest === request) state.startRequest = null;
    });
  }
  function stop(record) {
    const pending = record.startRequest;
    record.startRequest = null;
    if (pending || !record.element.paused) record.element.pause();
  }
  function release(record) {
    stop(record);
    record.element.removeAttribute('src');
    record.element.load();
    record.source.disconnect();
    record.gain.disconnect();
  }
  function initialize() {
    if (!context) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('浏览器不支持音频混音。');
      context = new AudioContextClass();
    }
  }
  return {
    async prepare(project) {
      lastError = null;
      initialize();
      await context.resume();
      const spans = audioSpans(project);
      const wanted = new Set(spans.map(({ layer }) => layer.id));
      for (const [id, record] of records) {
        if (wanted.has(id)) continue;
        release(record);
        records.delete(id);
      }
      await Promise.all(spans.map(async ({ layer }) => {
        const asset = project.assets.find(item => item.id === layer.assetId);
        if (!asset) throw new Error(`音频图层「${layer.name}」引用的素材不存在。`);
        let record = records.get(layer.id);
        if (record && record.src !== asset.src) {
          release(record);
          records.delete(layer.id);
          record = null;
        }
        if (record) return record.ready;
        const element = document.createElement(asset.type === 'video' ? 'video' : 'audio');
        element.preload = 'auto';
        element.playsInline = true;
        const source = context.createMediaElementSource(element);
        const gain = context.createGain();
        source.connect(gain);
        gain.connect(context.destination);
        record = { src: asset.src, element, gain, source, ready: null, startRequest: null };
        const pending = record;
        record.ready = waitForMediaEvent(element, 'loadeddata', () => { element.src = assetURL(asset.src); }).catch(error => {
          if (records.get(layer.id) === pending) { release(pending); records.delete(layer.id); }
          throw error;
        });
        records.set(layer.id, record);
        await record.ready;
      }));
    },
    sync(project, time, playing) {
      if (!playing) {
        lastError = null;
        output.startRequest = null;
      } else if (context?.state === 'suspended' && !output.startRequest) trackStart(output, context.resume());
      const active = new Set();
      for (const span of audioSpans(project)) {
        const { layer, start, end, sourceIn, loopLength } = span;
        const asset = project.assets.find(item => item.id === layer.assetId);
        const record = records.get(layer.id);
        const sourceTime = audioSourceTime(span, time);
        if (!record || record.src !== asset?.src || time < start || time >= end || sourceTime >= record.element.duration) continue;
        active.add(layer.id);
        const mediaEnd = loopLength ? end : start + record.element.duration - sourceIn;
        record.gain.gain.value = audioLevel(mediaEnd < end ? { ...span, end: mediaEnd } : span, time);
        const desired = Math.min(sourceTime, Math.max(0, record.element.duration - 0.001));
        const loopEnded = loopLength && record.element.currentTime >= sourceIn + loopLength;
        const tolerance = !playing || record.element.paused ? 0.001 : 0.15;
        if (loopEnded || Math.abs(record.element.currentTime - desired) > tolerance) {
          record.element.currentTime = desired;
        }
        if (!playing) stop(record);
        else if (record.element.paused && !record.element.ended && !record.startRequest) trackStart(record, record.element.play());
      }
      for (const [id, record] of records) if (!active.has(id)) stop(record);
    },
    get error() { return lastError; },
    async dispose() {
      output.startRequest = null;
      for (const record of records.values()) release(record);
      records.clear();
      if (context && context.state !== 'closed') await context.close();
    },
  };
}
