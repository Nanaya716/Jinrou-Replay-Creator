import { isSceneClip } from './project-format.js';
import { audioSelectionLength } from './audio.js';
import { revealDuration } from './reveal.js';

const speechLengths = new WeakMap();

export function speechLength(clip) {
  const cached = speechLengths.get(clip);
  if (cached?.text === clip.text) return cached.length;
  const length = Array.from(clip.text).length;
  speechLengths.set(clip, { text: clip.text, length });
  return length;
}

export function speechLeadIn(clip) {
  if (isSceneClip(clip) || !clip.text) return 0;
  const hasOpeningPause = clip.cues[0]?.at === 0 && clip.cues.some(cue => cue.at === 0 && cue.pause > 0);
  return hasOpeningPause ? 0 : 0.2;
}

export function authoredClipDuration(clip) {
  if (isSceneClip(clip)) return clip.sceneType === 'reveal' ? revealDuration(clip.revealEntries) : clip.duration;
  return speechLength(clip) / clip.rate + clip.hold + clip.cues.reduce((sum, cue) => sum + cue.pause, 0);
}

export function clipDuration(clip) {
  return authoredClipDuration(clip) + speechLeadIn(clip);
}

export function cueOffset(clip, index) {
  const { at } = clip.cues[index];
  return (at === 0 ? 0 : speechLeadIn(clip)) + at / clip.rate + clip.cues.slice(0, index).reduce((sum, cue) => sum + cue.pause, 0);
}

export function timeline(project) {
  let end = 0;
  return project.clips.map(clip => {
    const start = end;
    end += clipDuration(clip);
    return { clip, start, end };
  });
}

export function nightIntervals(entries) {
  const nights = [];
  let current;
  for (const { clip, start } of entries) {
    if (!isSceneClip(clip) || !['night', 'day'].includes(clip.sceneType)) continue;
    if (current) current.end = start;
    current = clip.sceneType === 'night' ? { clip, start, end: entries.at(-1).end } : null;
    if (current) nights.push(current);
  }
  return nights;
}

export function nextDayStart(entries, after) {
  // Starts chosen in the audio editor may be rounded to the nearest millisecond.
  return entries.find(({ clip, start }) => start > after + 0.0005 && isSceneClip(clip) && clip.sceneType === 'day');
}

function durationFromSpeech(project, speech) {
  return project.layers.reduce((end, layer) => {
    if (layer.clipId || layer.audioTrack) return end;
    if (layer.audioEdit?.trim && layer.assetId) {
      const sourceEnd = (layer.start ?? 0) + audioSelectionLength(layer);
      return Math.max(end, Math.min(layer.end ?? sourceEnd, sourceEnd));
    }
    return Math.max(end, layer.end ?? 0);
  }, project.clips.length ? speech : 5);
}

export function duration(project) {
  return durationFromSpeech(project, project.clips.reduce((sum, clip) => sum + clipDuration(clip), 0));
}

export function frameAt(project, time) {
  const entries = timeline(project);
  const t = Math.max(0, Math.min(Number.isFinite(time) ? time : 0, durationFromSpeech(project, entries.at(-1)?.end ?? 0)));
  // Decimal clip lengths can put a frame-aligned cut a few ulps beyond its exact frame time.
  const entry = entries.find(({ end }) => t + 1e-9 < end) || (entries.length && Math.abs(entries.at(-1).end - t) <= 1e-9 ? entries.at(-1) : null);
  if (!entry) return { clip: null, localTime: t, text: '', revealPosition: 0, expressionId: '', character: null };
  const { clip, start } = entry;
  const localTime = Math.max(0, t - start);
  if (isSceneClip(clip)) return { clip, localTime, text: '', revealPosition: 0, pausing: false, expressionId: '', character: null };
  const character = project.characters.find(person => person.id === clip.characterId) || null;
  const chars = [...clip.text];
  let remaining = Math.max(0, localTime - speechLeadIn(clip));
  let position = 0;
  let expressionId = clip.expressionId || '';
  for (const cue of clip.cues) {
    const travel = (cue.at - position) / clip.rate;
    if (remaining + 1e-9 < travel) break;
    remaining = Math.max(0, remaining - travel);
    position = cue.at;
    if (remaining + 1e-9 < cue.pause) {
      return {
        clip, localTime, text: chars.slice(0, position).join(''),
        revealPosition: position, pausing: true, expressionId, character,
      };
    }
    remaining = Math.max(0, remaining - cue.pause);
    if (cue.expressionId) expressionId = cue.expressionId;
  }
  let revealPosition = Math.min(chars.length, position + remaining * clip.rate);
  if (Math.abs(revealPosition - Math.round(revealPosition)) < 1e-9) revealPosition = Math.round(revealPosition);
  const count = Math.floor(revealPosition);
  return { clip, localTime, text: chars.slice(0, count).join(''), revealPosition, pausing: false, expressionId, character };
}
