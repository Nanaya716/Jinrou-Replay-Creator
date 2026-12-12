import { compile, uid, clip, validate } from './engine.js';
import { glyphs } from './typography.js';

export function splitSpeech(original, cursor) {
  const parts = glyphs(original.text);
  if (original.type !== 'say' || cursor < 1 || cursor >= parts.length)
    throw new Error('把光标放在台词中间，再拆成两句。');
  const before = { ...original, duration: 0, text: parts.slice(0, cursor).join('') };
  const cues = original.cues || [];
  before.cues = cues.filter(cue => cue.at <= cursor);
  const rest = cues.filter(cue => cue.at > cursor).map(cue => ({ ...cue, at: cue.at - cursor }));
  const face =
    before.cues
      .filter(c => c.face)
      .sort((a, b) => a.at - b.at)
      .at(-1)?.face ||
    original.face ||
    '';
  const after = clip('say', {
    speaker: original.speaker,
    text: parts.slice(cursor).join(''),
    channel: original.channel,
    face,
    cues: rest,
  });
  for (const key of ['speed', 'hold', 'bg']) if (original[key] !== undefined) after[key] = original[key];
  return [before, after];
}

export function updateSpeech(item, value) {
  if (item.cues?.length) {
    const prev = glyphs(item.text),
      next = glyphs(value);
    let start = 0,
      suffix = 0;
    while (start < Math.min(prev.length, next.length) && prev[start] === next[start]) start++;
    while (suffix < Math.min(prev.length, next.length) - start && prev.at(-1 - suffix) === next.at(-1 - suffix))
      suffix++;
    item.cues = item.cues.map(c => ({
      ...c,
      at:
        c.at <= start
          ? c.at
          : c.at >= prev.length - suffix
            ? c.at + next.length - prev.length
            : next.length - suffix,
    }));
  }
  item.text = value;
}

export function moveClip(project, id, before) {
  if (id === before) return;
  const i = project.clips.findIndex(c => c.id === id);
  if (i < 0) return;
  const [item] = project.clips.splice(i, 1);
  const j = project.clips.findIndex(c => c.id === before);
  project.clips.splice(j < 0 ? project.clips.length : j, 0, item);
}

export function findEntry(plan, id, index = 0) {
  return (
    plan.entries.find(e => e.clip.id === id) || plan.entries.find(e => e.index >= index) || plan.entries.at(-1)
  );
}

export class Editor {
  constructor(project, id = uid(), revision = 0) {
    this.project = validate(project);
    this.id = id;
    this.revision = revision;
    this.view = 'all';
    this.past = [];
    this.future = [];
    this.generation = 0;
    this.saved = 0;
    this.refresh();
  }
  get dirty() {
    return this.generation !== this.saved;
  }
  get item() {
    return this.project.clips[this.entry?.index];
  }
  get speaker() {
    return this.project.cast.find(person => person.id === this.item?.speaker);
  }
  refresh(id = this.item?.id, index = this.entry?.index) {
    this.plan = compile(this.project, this.view);
    this.entry = findEntry(this.plan, id, index);
  }
  select(id) {
    this.entry = findEntry(this.plan, id);
    this.key = '';
  }
  switchView(view) {
    this.view = view;
    this.key = '';
    this.refresh();
  }
  snapshot() {
    return { json: JSON.stringify(this.project), id: this.item?.id, index: this.entry?.index, view: this.view };
  }
  apply(snapshot) {
    this.view = snapshot.view;
    this.project = JSON.parse(snapshot.json);
    this.refresh(snapshot.id, snapshot.index);
    this.key = '';
  }
  change(operation, key = '') {
    const before = this.snapshot();
    const now = Date.now();
    try {
      const selected = operation(this.project, this.item);
      this.refresh(typeof selected === 'string' ? selected : before.id, before.index);
    } catch (e) {
      this.apply(before);
      throw e;
    }
    if (!key || key !== this.key || now - this.edited > 1400) {
      this.past.push(before);
      while (this.past.length > 90 || (this.past.length > 1 && this.past.length * before.json.length > 24000000))
        this.past.shift();
    }
    this.generation++;
    this.future = [];
    this.edited = now;
    this.key = key;
  }
  undo(redo = false) {
    const next = (redo ? this.future : this.past).pop();
    if (!next) return;
    (redo ? this.past : this.future).push(this.snapshot());
    this.apply(next);
    this.generation++;
  }
}
