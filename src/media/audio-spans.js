import { duration, nextDayStart, nightIntervals, timeline } from '../model.js';
import { audioSelectionLength, nightAudioRange } from '../audio.js';

export function audioSpans(project, { includeSilent = false } = {}) {
  const audio = project.layers.filter(layer => layer.assetId && ['audio', 'video'].includes(layer.type));
  if (!audio.length) return [];
  const entries = timeline(project);
  const clips = new Map(entries.map(span => [span.clip.id, span]));
  const nights = new Map();
  if (audio.some(layer => layer.audioEdit?.throughNight)) {
    for (const span of nightIntervals(entries)) nights.set(span.clip.id, span);
  }
  const total = duration(project);
  const spans = [];
  for (const layer of audio) {
    const { throughNight, stopAtDaybreak, trim } = layer.audioEdit || {};
    const scopes = throughNight ? nights : clips;
    const scope = layer.clipId ? scopes.get(layer.clipId) : { start: 0, end: total };
    if (!scope) continue;
    const length = audioSelectionLength(layer);
    const authoredEnd = scope.start + (layer.end ?? Infinity);
    let start = scope.start + (layer.start ?? 0);
    let end;
    if (throughNight) {
      ({ start, end } = nightAudioRange(layer, scope));
    } else if (stopAtDaybreak) {
      const daybreak = nextDayStart(entries, start)?.start ?? total;
      end = Math.min(daybreak, authoredEnd);
    } else {
      end = Math.min(scope.end, authoredEnd, start + length);
    }
    if (end <= start) continue;
    const span = { layer, start, end, sourceIn: trim?.start ?? 0 };
    if ((throughNight || stopAtDaybreak) && length < end - start) span.loopLength = length;
    spans.push(span);
  }
  const nextStart = new Map();
  // At the same start time, the last-added item takes over the track.
  const sequenced = spans.filter(span => span.layer.audioTrack).reverse().sort((a, b) => b.start - a.start);
  for (const span of sequenced) {
    const track = span.layer.audioTrack;
    span.end = Math.min(span.end, nextStart.get(track) ?? Infinity);
    nextStart.set(track, span.start);
  }
  return spans.filter(({ layer, start, end }) => end > start && (includeSilent || !layer.hidden && (layer.volume ?? 1) > 0));
}
