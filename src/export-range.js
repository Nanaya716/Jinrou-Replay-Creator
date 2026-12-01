import { duration, isLockedStage, pruneOrganization, timeline } from './model.js';
import { sceneryChannel } from './scenery.js';
import { uiMessages } from './i18n.js';

export const exportFileStem = value => String(value).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 90) || 'Replay';

export function exportView(range) {
  if (range?.includeShared === false) return range?.includeWolves === false ? 'public' : 'wolves';
  return range?.includeWolves === false ? 'shared' : 'full';
}

// The saved filename and interchange package use the established Chinese view names.
const viewNames = { full: '完整版', shared: '共有视角', wolves: '人狼视角', public: '公开版' };

export function planExport(project, range) {
  const entries = timeline(project);
  const first = range?.firstClipId ? entries.findIndex(entry => entry.clip.id === range.firstClipId) : 0;
  const last = range?.lastClipId ? entries.findIndex(entry => entry.clip.id === range.lastClipId) : entries.length - 1;
  if (range?.firstClipId && first < 0 || range?.lastClipId && last < 0) throw new Error(uiMessages().export.errors.missingClip);
  if (first > last && entries.length) throw new Error(uiMessages().export.errors.reverseRange);
  const keep = { normal: true, shared: range?.includeShared !== false, wolves: range?.includeWolves !== false };
  const label = viewNames[exportView(range)];
  let channel = 'normal';
  let totalOmitted = 0;
  const omitted = entries.filter(({ clip }, index) => {
    if (clip.sceneType === 'day' || clip.sceneType === 'night') channel = 'normal';
    if (clip.scenery) channel = sceneryChannel(clip.scenery);
    const skip = !isLockedStage(clip) && !keep[channel];
    if (skip && index >= first && index <= last) totalOmitted++;
    return skip;
  });
  const elapsed = time => Math.max(0, time - omitted.reduce((cut, span) => cut + Math.max(0, Math.min(time, span.end) - span.start), 0));
  const output = omitted.length ? cutChannels(project, entries, omitted, elapsed) : project;
  // Adjacent ranges share a boundary on the selected version's frame grid.
  const frame = time => Math.max(0, Math.ceil((time - 1e-9) * project.fps));
  const startFrame = range?.firstClipId ? frame(elapsed(entries[first].start)) : 0;
  const endFrame = entries.length && !output.clips.length ? startFrame : frame(range?.lastClipId ? elapsed(entries[last].end) : duration(output));
  const suffix = (keep.shared && keep.wolves ? '' : ` - ${label}`) +
    (range?.firstClipId || range?.lastClipId ? `-frames-${startFrame + 1}-${endFrame}` : '');
  return { project: output, startFrame, endFrame, label, suffix, totalOmitted };
}

function cutChannels(project, entries, omitted, elapsed) {
  const skipped = new Set(omitted.map(({ clip }) => clip.id));
  const clips = project.clips.filter(clip => !skipped.has(clip.id));
  const clipStarts = new Map(entries.map(({ clip, start }) => [clip.id, start]));
  const nextVisible = new Map();
  let nextId;
  for (const { clip } of entries.slice().reverse()) {
    if (!skipped.has(clip.id)) nextId = clip.id;
    if (nextId) nextVisible.set(clip.id, nextId);
  }
  const layers = project.layers.flatMap(layer => {
    if (skipped.has(layer.clipId)) return [];
    const result = { ...layer };
    if (!layer.clipId || layer.audioEdit?.stopAtDaybreak) {
      const base = clipStarts.get(layer.clipId) ?? 0;
      const newBase = elapsed(base);
      const start = base + (layer.start ?? 0);
      // The manual audio editor rounds the selected clip start to milliseconds.
      const anchoredTime = start + 0.0005;
      if (layer.type === 'audio' && layer.start !== undefined && omitted.some(span => anchoredTime >= span.start && anchoredTime < span.end)) return [];
      if (layer.start !== undefined) result.start = Math.max(0, elapsed(start) - newBase);
      if (layer.end !== undefined) {
        result.end = elapsed(base + layer.end) - newBase;
        if (result.end <= (result.start ?? 0) + 1e-9) {
          if (!layer.sceneryBase && !layer.roster) return [];
          result.hidden = true;
          delete result.end;
        }
      }
      if (layer.keyframes?.length) {
        const keys = [];
        const outputStart = elapsed(start);
        for (const key of layer.keyframes) {
          const time = Math.max(0, elapsed(start + key.time) - outputStart);
          if (keys.length && time - keys.at(-1).time < 1e-9) keys.pop();
          keys.push({ ...key, time });
        }
        result.keyframes = keys;
      }
    }
    if (layer.note) result.note = { ...layer.note, changes: layer.note.changes.filter(change => !skipped.has(change.clipId)) };
    if (layer.roster?.changes?.some(change => skipped.has(change.clipId))) {
      const states = new Map(layer.roster.changes.map(change => [change.clipId, change.state]));
      const changes = new Map();
      for (const { clip } of entries) {
        const clipId = nextVisible.get(clip.id);
        if (clipId && states.has(clip.id)) changes.set(clipId, { clipId, state: states.get(clip.id) });
      }
      result.roster = { ...layer.roster, changes: [...changes.values()] };
    }
    if (skipped.has(layer.audioEdit?.caption?.clipId)) {
      result.audioEdit = { ...layer.audioEdit };
      delete result.audioEdit.caption;
    }
    return [result];
  });
  const output = { ...project, clips, layers };
  if (output.organization) {
    output.organization = structuredClone(output.organization);
    pruneOrganization(output);
  }
  return output;
}

export function exportFrameRange(project, range) {
  const { startFrame, endFrame } = planExport(project, range);
  return {
    startFrame, endFrame,
  };
}
