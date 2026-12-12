import { autoPortraitFraming } from '../src/portrait-layout.js';
import { layoutVillageRoster } from '../src/village-kit.js';
import { frameAt } from '../src/timeline.js';
import { defaultSkin, defaultDay, defaultNight } from './default-skin.js';
import { sequenceOf, FPS, sample, captionSample } from './engine.js';
import { recordsFor } from './records.js';
import { classicScene, sceneTime } from './classic-scenes.js';

const channels = { public: 'normal', shared: 'shared', wolf: 'wolves' };
const bases = new WeakMap();
const shots = new WeakMap();

function configureCast(p, stage, asset) {
  const framing = autoPortraitFraming(stage);
  stage.characters = p.cast.map(ch => {
    const pose = ch.originalPose || {};
    const portraitId = asset(ch.portrait, ch.name);
    const expressions = ch.faces.map(f => {
      const original = f.originalPose || {};
      const transform = f.frame || ch;
      return {
        id: f.id,
        name: f.name,
        assetId: asset(f.src, f.name),
        dx: (original.dx ?? 0) + (transform.offsetX || 0),
        dy: (original.dy ?? 0) + (transform.offsetY || 0),
        scale: (original.scale ?? 1) * (transform.zoom || 1),
        ...(f.originalPose ? original.framing && { framing: original.framing } : { framing }),
      };
    });
    let first = expressions.find(f => f.id === pose.defaultExpressionId && f.assetId === portraitId);
    if (portraitId && !first) {
      first = {
        id: 'default-' + ch.id,
        name: '默认',
        assetId: portraitId,
        dx: ch.offsetX || 0,
        dy: ch.offsetY || 0,
        scale: ch.zoom || 1,
        framing,
      };
      expressions.push(first);
    }
    return {
      id: ch.id,
      name: ch.name,
      portraitId,
      nameplateId: pose.nameplateId || '',
      expressions,
      defaultExpressionId: first?.id,
      portraitTransform: pose.portraitTransform,
    };
  });
}

function configureRoster(p, stage, asset) {
  const existing = stage.layers.filter(l => l.roster);
  const unchanged =
    existing.length === p.cast.length && existing.every((l, i) => l.roster.characterId === p.cast[i].id);
  if (!unchanged) stage.layers = stage.layers.filter(l => !l.roster && !l.id.startsWith('village-final-cell-'));
  for (const [i, ch] of p.cast.entries()) {
    const layer = unchanged ? existing[i] : { type: 'image', id: 'avatar-' + ch.id, opacity: 1, hidden: false };
    const alive = asset(ch.avatar, ch.name + '头像');
    const dead = asset(ch.exited, ch.name + '退场');
    layer.name = ch.name;
    layer.assetId = alive;
    layer.roster = {
      characterId: ch.id,
      alive,
      executed: dead,
      killed: asset(ch.killed, ch.name + '死体') || dead,
      initial: 'alive',
      changes: [],
    };
    if (!unchanged) {
      const slot = stage.layers.findIndex(l => l.id === 'village-final-roster-frame');
      stage.layers.splice(slot < 0 ? stage.layers.length : slot, 0, layer);
    }
  }
  if (!unchanged) {
    // The layout helper enables nine-slicing when the sidebar grows. At native width
    // drawing the original bitmap matters: a sliced sidebar also shifts portrait centering.
    const bar = stage.layers.find(l => l.id === 'village-final-sidebar');
    const width = bar?.w,
      wasSliced = !!bar?.slice;
    const number = stage.layers.find(l => l.id === 'village-final-psd-alive');
    const original = number && { ...number };
    layoutVillageRoster(stage);
    if (bar && !wasSliced && bar.w === width) delete bar.slice;
    if (number && ['x', 'y', 'w', 'h'].every(k => Math.abs(number[k] - original[k]) < 1e-8))
      Object.assign(number, original);
  }
}

function basisFor(p, entry) {
  const entries = sequenceOf(entry);
  if (bases.has(entries)) return bases.get(entries);
  const stage = structuredClone(p.skin || defaultSkin);
  stage.version = 1;
  stage.fps = FPS;
  stage.clips = [];
  stage.title = p.title;
  const byPath = new Map(stage.assets.map(a => [a.src, a.id]));
  function asset(src, name) {
    if (!src) return '';
    if (!byPath.has(src)) {
      const id = 'studio-' + src;
      byPath.set(src, id);
      stage.assets.push({ id, name: name || '素材', src, type: 'image' });
    }
    return byPath.get(src);
  }
  configureCast(p, stage, asset);
  configureRoster(p, stage, asset);
  const records = recordsFor(p, entries, stage);
  const deaths = new Map();
  for (const e of entries) {
    if (e.clip.type === 'death') deaths.set(e.clip.target, e.clip.exitKind || (e.night ? 'killed' : 'executed'));
  }
  const base = { stage, records, asset, deaths };
  bases.set(entries, base);
  return base;
}

function speechClip(p, e, base) {
  const c = e.clip;
  const { asset } = base;
  const backdrop = c.bg || (e.night ? p.style.night || defaultNight : p.style.day || defaultDay);
  const scenery = {
    name: c.marker?.name || '讨论',
    channel: channels[c.channel],
    assetId: asset(backdrop, '讨论背景'),
  };
  const quotes = e.quote;
  const extra = c.replyArt;
  const quoted = quotes && p.cast.find(ch => ch.name === quotes.name);
  const reply = quotes
    ? {
        ...extra,
        speaker: quotes.name,
        text: quotes.text,
        portraitId: extra?.speaker === quotes.name ? extra.portraitId || '' : asset(quoted?.portrait, '引用立绘'),
      }
    : undefined;
  const cues = (c.cues || [])
    .filter(cue => cue.at <= Array.from(c.text).length)
    .map(cue => ({
      at: cue.at,
      pause: cue.pause,
      expressionId: cue.face || '',
    }))
    .sort((a, b) => a.at - b.at);
  // The original opening pause is implicit. Do not count it again as an authored hold.
  if (c.originalSpeech && cues[0]?.at === 0 && cues[0].pause === 0.2 && !cues[0].expressionId) cues.shift();
  const lead = c.text && !cues.some(cue => cue.at === 0 && cue.pause > 0) ? 0.2 : 0;
  const hold = Math.max(
    0,
    e.seconds - lead - Array.from(c.text).length / e.speed - cues.reduce((n, cue) => n + cue.pause, 0)
  );
  return {
    id: c.id,
    characterId: c.speaker,
    text: c.text,
    rate: e.speed,
    hold,
    expressionId: c.face || '',
    cues,
    scenery,
    ...(reply && { reply }),
  };
}

function layersFor(p, e, base) {
  const memo = base.records.get(e);
  const list = [];
  for (const l of base.stage.layers) {
    if (l.clipId && l.clipId !== e.clip.id) {
      if (l.clipId === e.clip.classicScene?.id) list.push({ ...l, clipId: e.clip.id });
      continue;
    }
    if (
      !p.style.roster &&
      (l.roster || l.rosterCount || l.id.startsWith('village-final-cell-') || /^(名单标题|人数标签)$/.test(l.name))
    )
      continue;
    if (!p.style.board && l.note && l.id !== 'village-final-day') continue;
    if (l.roster) {
      const id = l.roster.characterId;
      const state = e.dead.includes(id) ? base.deaths.get(id) || 'executed' : 'alive';
      const roster = { ...l.roster, initial: state };
      let changed = { ...l, roster };
      if (!roster.alive) {
        list.push({ ...changed, hidden: true });
        list.push({
          type: 'text',
          id: 'label-' + id,
          name: l.name,
          x: l.x,
          y: l.y,
          w: l.w,
          h: l.h,
          opacity: 1,
          text: l.name,
          textAlign: 'center',
          verticalAlign: 'middle',
          fontSize: Math.max(13, l.w / 4),
          fontFamily: 'wenkai',
          textFit: 'shrink',
          background: '#f1ecdc',
          color: state === 'alive' ? '#403721' : '#a03032',
        });
        continue;
      }
      if (state !== 'alive' && !roster[state]) changed = { ...changed, grayscale: true, opacity: 0.4 };
      list.push(changed);
    } else if (l.note) {
      list.push({ ...l, ...memo.get(l.id), note: { ...l.note, changes: [] } });
    } else if (l.type === 'subtitle' && p.style.fontScale !== 1) {
      list.push({
        ...l,
        fontSize: l.fontSize * p.style.fontScale,
        lineHeight: (l.lineHeight || l.fontSize * 1.3) * p.style.fontScale,
        textFit: 'shrink',
      });
    } else list.push(l);
  }
  return list;
}

// The framing tool changes offsets in place while dragging. Refresh poses without
// re-evaluating the entire script, roster and note history on every pointer event.
export function refreshPoses(p, e) {
  const base = basisFor(p, e);
  configureCast(p, base.stage, base.asset);
  const stage = shots.get(e);
  if (stage) stage.characters = base.stage.characters;
}

export function stageFor(p, e) {
  if (shots.has(e)) return shots.get(e);
  const base = basisFor(p, e);
  const stage = { ...base.stage, layers: layersFor(p, e, base) };
  if (e.clip.bg) base.asset(e.clip.bg, '片段背景');
  const clip = e.clip.type === 'say' ? speechClip(p, e, base) : classicScene(p, e, stage);
  stage.clips = [clip];
  shots.set(e, stage);
  return stage;
}

// Resolve just one clip with the original layer evaluator. Time remains relative to its exact, unrounded cut.
export function shotAt(p, e, localFrame, full = false) {
  const stage = stageFor(p, e);
  const clip = stage.clips[0];
  const seconds = Math.max(0, localFrame / FPS + (e.shift || 0));
  const speech = e.clip.type === 'say';
  const time = speech ? seconds : sceneTime(clip, seconds, e, full);
  const frame = frameAt(stage, time);
  if (speech && !e.clip.originalSpeech) {
    const state = captionSample(e, localFrame);
    frame.text = state.text;
    frame.expressionId = state.face;
    frame.revealPosition = state.revealPosition;
    frame.pausing = state.pausing;
  }
  if (speech && p.style.reveal === 'instant') {
    frame.text = clip.text;
    frame.revealPosition = Array.from(clip.text).length;
    frame.expressionId = sample(e, localFrame).face;
  }
  return { stage, time, frame, fullCaptionId: full && speech ? clip.id : '' };
}
