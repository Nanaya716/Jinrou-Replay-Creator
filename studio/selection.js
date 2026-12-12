import { updateSpeech } from './edit.js';

// Resolve the filter against the displayed order, not the underlying unfiltered transcript.
export function visibleRange(plan, start, end, visibleIds) {
  const first = plan.entries.findIndex(e => e.clip.id === start);
  const last = plan.entries.findIndex(e => e.clip.id === end);
  if (first < 0 || last < 0) return [];
  return plan.entries
    .slice(Math.min(first, last), Math.max(first, last) + 1)
    .filter(e => !visibleIds || visibleIds.has(e.clip.id));
}
export function changeSpeaker(c, id) {
  if (c.speaker === id) return;
  c.speaker = id;
  c.face = '';
  for (const cue of c.cues || []) delete cue.face;
}

// Replace one match at a time from the end, so a pause between matches remains on the same word.
function replaceSpeech(c, find, replacement) {
  const indexes = [];
  for (let at = c.text.indexOf(find); at >= 0; at = c.text.indexOf(find, at + find.length)) indexes.push(at);
  if (!c.cues?.length) c.text = c.text.split(find).join(replacement);
  else
    for (const at of indexes.reverse())
      updateSpeech(c, c.text.slice(0, at) + replacement + c.text.slice(at + find.length));
}

export function planEdit(project, entries, edit) {
  if (edit.kind === 'replace' && !edit.find) throw new Error('请先输入要查找的字词。');
  if (edit.kind === 'channel' && !['public', 'shared', 'wolf'].includes(edit.channel))
    throw new Error('请选择目标频道。');
  if (edit.kind === 'speaker' && edit.speaker && !project.cast.some(ch => ch.id === edit.speaker))
    throw new Error('目标角色不存在。');
  if (edit.kind === 'timing' && (!(edit.speed >= 1 && edit.speed <= 120) || !(edit.hold >= 0 && edit.hold <= 60)))
    throw new Error('每秒 1 至 120 字，句尾停留 0 至 60 秒。');
  const changes = new Map();
  for (const e of entries) {
    const src = project.clips[e.index];
    if (edit.filter && src.speaker !== edit.filter) continue;
    if (edit.channelFilter && src.channel !== edit.channelFilter) continue;
    if (edit.kind === 'remove') {
      changes.set(src.id, null);
      continue;
    }
    const c = structuredClone(src);
    if (edit.kind === 'channel') c.channel = edit.channel;
    else if (c.type !== 'say') continue;
    else if (edit.kind === 'speaker') changeSpeaker(c, edit.speaker);
    else if (edit.kind === 'replace') replaceSpeech(c, edit.find, edit.replacement);
    else if (edit.kind === 'timing') {
      c.speed = edit.speed;
      c.hold = edit.hold;
      if (edit.reset) delete c.duration;
    }
    if (JSON.stringify(c) !== JSON.stringify(src)) changes.set(c.id, c);
  }
  return changes;
}
export function applyEdit(project, changes) {
  project.clips = project.clips.map(c => (changes.has(c.id) ? changes.get(c.id) : c)).filter(Boolean);
}
