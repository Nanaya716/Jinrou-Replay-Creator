const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const AUDIO_CAPTION_PREFIX = '♪ ';

export function formatAudioTime(seconds) {
  const hundredths = Math.round(seconds * 100);
  return `${Math.floor(hundredths / 6000)}:${(hundredths % 6000 / 100).toFixed(2).padStart(5, '0')}`;
}

export function audioSelectionLength(layer) {
  const trim = layer.audioEdit?.trim;
  return trim ? trim.end - trim.start : Infinity;
}

export function nightAudioRange(layer, night) {
  return { start: night.start + (layer.start ?? 0), end: night.end - (layer.audioEdit?.endBeforeDay ?? 0) };
}

export function audioSourceTime({ start, sourceIn, loopLength }, time) {
  const elapsed = Math.max(0, time - start);
  return sourceIn + (loopLength ? elapsed % loopLength : elapsed);
}

function fadeLengths({ layer, start, end }) {
  const fadeIn = layer.audioEdit?.fadeIn || 0, fadeOut = layer.audioEdit?.fadeOut || 0;
  const scale = Math.min(1, (end - start) / (fadeIn + fadeOut || 1));
  return [fadeIn * scale, fadeOut * scale];
}

export function audioLevel(span, time, [fadeIn, fadeOut] = fadeLengths(span)) {
  const inLevel = fadeIn ? (time - span.start) / fadeIn : 1;
  const outLevel = fadeOut ? (span.end - time) / fadeOut : 1;
  return (span.layer.volume ?? 1) * clamp(Math.min(inLevel, outLevel), 0, 1);
}

export function audioLevelPoints(span, from, to) {
  const fades = fadeLengths(span);
  const turns = [span.start + fades[0], span.end - fades[1]].sort((a, b) => a - b);
  const times = [...new Set([from, ...turns.filter(time => time > from && time < to), to])];
  return times.map(time => ({ time, level: audioLevel(span, time, fades) }));
}

export function audioCaptionBox(project) {
  if (project.audioCaptionBox) return project.audioCaptionBox;
  const previous = project.layers.find(layer => layer.audioEdit?.caption?.x !== undefined)?.audioEdit.caption;
  if (!previous) return { x: 0.54, y: 0.06, w: 0.42, h: 0.08 };
  const w = clamp(2 * Math.min(previous.x, 1 - previous.x), 0.18, 0.42), h = 0.08;
  return { x: clamp(previous.x - w / 2, 0, 1 - w), y: clamp(previous.y - h / 2, 0, 1 - h), w, h };
}

export function audioCaptionStyle(project) {
  const fontSize = Math.max(6, project.height * 0.036);
  return {
    fontFamily: 'wenkai', fontSize, fontWeight: '400', fontStyle: 'normal', letterSpacing: 0,
    textAlign: 'center', verticalAlign: 'middle', color: '#ffffff', opacity: 1,
    strokeColor: 'rgba(0,0,0,0.88)', strokeWidth: Math.min(30, fontSize * 0.11), fitToBox: true,
    ...project.audioCaptionBox?.style,
  };
}

export function audioCaptionLayer(project) {
  const box = audioCaptionBox(project);
  return {
    id: 'audio-caption:global', name: '曲名文本框', type: 'text', text: '',
    x: box.x * project.width, y: box.y * project.height,
    w: box.w * project.width, h: box.h * project.height,
    ...audioCaptionStyle(project), stageOpacity: true, audioCaption: true,
  };
}

export function resolvedAudioCaptions(project, clipId, localTime, clipLength) {
  let current, next = clipLength;
  for (const layer of project.layers) {
    const caption = layer.audioEdit?.caption;
    if (!caption || caption.clipId !== clipId) continue;
    if (caption.at > localTime) next = Math.min(next, caption.at);
    else if (!current || caption.at >= current.at) current = caption;
  }
  if (!current) return [];
  const end = Math.min(next, current.at + current.duration);
  if (localTime >= end) return [];
  const fade = Math.min(0.35, (end - current.at) / 3);
  const opacity = clamp(Math.min(localTime - current.at, end - localTime) / fade, 0, 1);
  const layer = audioCaptionLayer(project);
  const name = current.text.replace(/^♪\s*/u, '');
  return [{ ...layer, text: AUDIO_CAPTION_PREFIX + name, opacity: layer.opacity * opacity }];
}
