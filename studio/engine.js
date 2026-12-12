import { checkSkin } from './skin.js';
import { revealSections } from './reveal.js';
import { isWorkspaceMediaPath } from '../src/media/source.js';
export const FPS = 30;

const CLIP_TYPES = new Set(['say', 'day', 'night', 'vote', 'death', 'reveal', 'title']);
const CHANNELS = new Set(['public', 'shared', 'wolf']);
const VIEWS = new Set([...CHANNELS, 'all']);
const SCENE_SECONDS = { day: 2.5, night: 2.5, vote: 3.5, death: 3, reveal: 4, title: 3 };
const FRAME_EPSILON = 1e-9;
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
const entryTimings = new WeakMap();

export function uid() {
  return globalThis.crypto.randomUUID();
}

export function blank(title = '未命名村') {
  return {
    version: 2,
    title,
    cast: [],
    clips: [],
    style: {
      day: '',
      night: '',
      accent: '#e3b56a',
      speed: 12,
      hold: 1.8,
      reveal: 'type',
      roster: true,
      board: true,
      fontScale: 1,
    },
  };
}

export function person(name) {
  return { id: uid(), name, role: '', avatar: '', portrait: '', faces: [] };
}

export function clip(type = 'say', props = {}) {
  return { id: uid(), type, channel: 'public', speaker: '', text: '', ...props };
}

function check(condition, where, message) {
  if (!condition) throw new Error(`${where}：${message}`);
}

function object(value, where) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value), where, '应为对象。');
}

function string(value, where) {
  check(typeof value === 'string' && value.isWellFormed(), where, '应为有效文本。');
}

function number(value, where, allowed, message) {
  check(Number.isFinite(value) && allowed(value), where, message);
}

function asset(value, where) {
  string(value, where);
  if (!value) return;
  const parts = value.split('/');
  check(
    isWorkspaceMediaPath(value) &&
      parts[0] === 'assets' &&
      parts.length > 1 &&
      parts.slice(1).every(part => part && !/[. ]$/u.test(part)) &&
      !/[\\<>:"|?*\u0000-\u001f\u007f]/u.test(value) &&
      !/%(?:2e|2f|5c|00)/iu.test(value),
    where,
    '应为 Workspace 内的 assets/ 相对素材路径。'
  );
}

function items(values, where, visit) {
  check(Array.isArray(values), where, '应为列表。');
  for (const [index, value] of values.entries()) {
    const location = `${where}第 ${index + 1} 项`;
    object(value, location);
    visit(value, location);
  }
}

function withIds(values, where, visit) {
  const ids = new Set();
  items(values, where, (value, location) => {
    string(value.id, `${location}的 ID`);
    check(value.id.trim() && !ids.has(value.id), `${location}的 ID`, '应为非空且不重复的文本。');
    ids.add(value.id);
    visit(value, location);
  });
}

function volumeTrack(track, where) {
  object(track, where);
  if (track.seconds !== undefined) seconds(track.seconds, where + '时长');
  asset(track.src, `${where}地址`);
  string(track.name, `${where}名称`);
  number(track.volume, `${where}音量`, value => value >= 0 && value <= 1, '应为 0 至 1 之间的数值。');
}

function speed(value, where) {
  number(value, where, amount => amount > 0, '每秒字数应大于 0。');
}

function seconds(value, where) {
  number(
    value,
    where,
    amount => amount >= 0 && Number.isSafeInteger(Math.ceil(amount * FPS)),
    '应为可表示为播放帧的非负秒数。'
  );
}

export function validate(project) {
  object(project, '工程');
  check(project.version === 2, '工程版本', '应为 2。');
  string(project.title, '工程名称');
  if (project.skin !== undefined) checkSkin(project.skin);
  const { style } = project;
  object(style, '画面样式');
  asset(style.day, '白天背景');
  asset(style.night, '夜晚背景');
  check(
    typeof style.accent === 'string' && /^#[0-9a-f]{6}$/iu.test(style.accent),
    '强调色',
    '应为六位十六进制颜色。'
  );
  speed(style.speed, '默认字速');
  seconds(style.hold, '默认句尾停留');
  check(style.reveal === 'type' || style.reveal === 'instant', '台词显示方式', '应为逐字或立即显示。');
  check(typeof style.roster === 'boolean', '显示名单', '应为开关。');
  check(typeof style.board === 'boolean', '显示场况', '应为开关。');
  number(style.fontScale, '字体缩放', value => value >= 0.5 && value <= 2, '应在 0.5 至 2 之间。');
  if (project.music !== undefined) volumeTrack(project.music, '背景音乐');

  check(project.cast?.length <= 30, '人物名单', '最多支持 30 名角色。');
  withIds(project.cast, '人物', (castMember, where) => {
    string(castMember.name, `${where}的姓名`);
    string(castMember.role, `${where}的身份`);
    for (const key of ['ending', 'credit'])
      if (castMember[key] !== undefined) string(castMember[key], where + '的片尾信息');
    for (const key of ['exited', 'killed'])
      if (castMember[key] !== undefined) asset(castMember[key], where + '的退场头像');
    asset(castMember.avatar, `${where}的头像`);
    asset(castMember.portrait, `${where}的立绘`);
    withIds(castMember.faces, `${where}的差分`, (face, location) => {
      string(face.name, `${location}的名称`);
      asset(face.src, `${location}的地址`);
      if (face.frame !== undefined) {
        object(face.frame, location);
        number(face.frame.zoom, location, n => n > 0 && n <= 10, '差分缩放应为 0 至 10 之间的正数。');
        for (const key of ['offsetX', 'offsetY'])
          check(Number.isFinite(face.frame[key]), location, '差分偏移须为有限数值。');
      }
    });
    if (castMember.zoom !== undefined)
      number(castMember.zoom, `${where}的立绘缩放`, value => value > 0, '应大于 0。');
    for (const field of ['offsetX', 'offsetY']) {
      if (castMember[field] !== undefined)
        check(Number.isFinite(castMember[field]), `${where}的立绘偏移`, '应为有限数值。');
    }
  });

  withIds(project.clips, '片段', (item, where) => {
    check(CLIP_TYPES.has(item.type), `${where}的类型`, '类型不受支持。');
    check(CHANNELS.has(item.channel), `${where}的频道`, '应为公开、共有或人狼。');
    string(item.speaker, `${where}的发言人`);
    string(item.text, `${where}的正文`);
    for (const [field, label] of Object.entries({
      title: '标题',
      face: '表情',
      ref: '引用',
      target: '退场目标',
      claim: 'CO 身份',
      result: 'CO 结果',
      note: '备忘',
    })) {
      if (item[field] !== undefined) string(item[field], `${where}的${label}`);
    }
    if (item.cards !== undefined)
      check(item.type === 'reveal' && typeof item.cards === 'boolean', where, '人物特写仅适用于身份揭晓。');
    if (item.day !== undefined) {
      check(item.type === 'day' || item.type === 'night', `${where}的日期`, '仅昼夜片段可设置日期。');
      check(Number.isSafeInteger(item.day) && item.day >= 1, `${where}的日期`, '应为正整数。');
    }
    if (item.duration !== undefined) seconds(item.duration, `${where}的时长`);
    if (item.speed !== undefined) speed(item.speed, `${where}的字速`);
    if (item.hold !== undefined) seconds(item.hold, `${where}的句尾停留`);
    if (item.bg !== undefined) asset(item.bg, `${where}的背景`);
    if (item.score !== undefined && !['stop', 'default'].includes(item.score)) {
      volumeTrack(item.score, where + '背景音乐');
      if (item.score.untilDay !== undefined)
        check(typeof item.score.untilDay === 'boolean', where, '白天换曲须为开关。');
    }
    if (item.sound !== undefined) volumeTrack(item.sound, `${where}的声音`);
    if (item.quote !== undefined) {
      object(item.quote, `${where}的引文`);
      string(item.quote.name, `${where}的引用署名`);
      string(item.quote.text, `${where}的引文正文`);
    }
    if (item.cues !== undefined) {
      items(item.cues, `${where}的停顿`, (cue, location) => {
        check(Number.isSafeInteger(cue.at) && cue.at >= 0, `${location}的位置`, '应为非负整数字数。');
        seconds(cue.pause, `${location}的时长`);
        if (cue.face !== undefined) string(cue.face, `${location}的表情`);
      });
    }
    if (item.ballots !== undefined) {
      items(item.ballots, `${where}的选票`, (ballot, location) => {
        string(ballot.voter, `${location}的投票人`);
        string(ballot.target, `${location}的投票对象`);
      });
    }
  });
  return project;
}

function graphemeOffsets(value) {
  const offsets = Array.from(segmenter.segment(value), ({ index }) => index);
  offsets.push(value.length);
  return offsets;
}

function frameCeiling(seconds) {
  return Math.ceil(seconds * FPS - FRAME_EPSILON);
}

function timing(item, style, castSize) {
  const speed = item.speed ?? style.speed;
  const hold = item.hold ?? style.hold;
  const offsets = graphemeOffsets(item.text);
  const length = offsets.length - 1;
  const typed = item.type === 'say' && style.reveal !== 'instant';
  const cues =
    item.type === 'say'
      ? (item.cues ?? [])
          .map((cue, index) => ({ ...cue, index }))
          .filter(({ at }) => at <= length)
          .sort((a, b) => a.at - b.at)
      : [];
  let paused = 0;
  const events = cues.map(cue => {
    const revealTime = typed ? cue.at / speed : 0;
    const start = revealTime + paused;
    paused += cue.pause;
    return { ...cue, start, end: revealTime + paused };
  });
  const readTime = length / speed;
  const animation = (typed ? readTime : 0) + paused;
  const automatic = Math.max(
    item.sound?.seconds || 0,
    SCENE_SECONDS[item.type] ?? 0,
    readTime + paused + hold,
    item.type === 'reveal' && item.cards !== false ? (castSize ? 3 + (castSize * 339) / 30 : 5) : 0
  );
  const frames =
    item.duration > 0
      ? Math.max(1, frameCeiling(item.duration))
      : Math.max(1, frameCeiling(automatic), frameCeiling(animation) + 1);
  const seconds = item.duration > 0 ? item.duration : Math.max(automatic, 1 / FPS);
  return { speed, hold, offsets, length, typed, events, animation, frames, seconds };
}

export function compile(project, view = 'all') {
  validate(project);
  check(VIEWS.has(view), '播放视点', '应为公开、共有、人狼或全部。');
  const people = new Map(project.cast.map(member => [member.id, member]));
  const prior = new Map();
  const records = new Map();
  const entries = [];
  let frames = 0,
    clock = 0;
  let day = 1;
  let night = false;
  let dead = [];
  let board = [];
  let note = '';

  for (const [index, item] of project.clips.entries()) {
    if (view !== 'all' && item.channel !== 'public' && item.channel !== view) continue;

    if (item.type === 'day' || item.type === 'night') {
      day = item.day ?? (item.type === 'day' && night ? day + 1 : day);
      check(Number.isSafeInteger(day), `第 ${index + 1} 个片段的日期`, '日期超出可用范围。');
      night = item.type === 'night';
    }
    if (item.type === 'death' && people.has(item.target) && !dead.includes(item.target)) {
      dead = [...dead, item.target];
    }
    if ((item.claim?.trim() || item.result?.trim()) && people.has(item.speaker)) {
      const previous = records.get(item.speaker);
      records.set(item.speaker, {
        id: item.speaker,
        claim: item.claim?.trim() || previous?.claim || '',
        results: item.result?.trim()
          ? [...(previous?.results ?? []), item.result.trim()]
          : (previous?.results ?? []),
      });
      board = Array.from(records.values());
    }
    if (item.note?.trim()) note = item.note.trim() === '-' ? '' : item.note;

    const source = prior.get(item.ref);
    let quote;
    if (source) {
      const text = source.text.trim() ? source.text : source.title || '';
      if (text.trim()) quote = { name: people.get(source.speaker)?.name || '旁白', text };
    }
    if (!item.ref && (item.quote?.text.trim() || item.quote?.name.trim())) quote = { ...item.quote };

    // A live reference supersedes an authored quote even when its source is unavailable.
    let visibleClip = item;
    if (item.ref && item.quote) {
      visibleClip = { ...item };
      delete visibleClip.quote;
    }

    const data = timing(item, project.style, project.cast.length);
    const exact = project.classicTiming === true;
    const seconds = exact ? data.seconds : data.frames / FPS;
    const end = exact ? Math.max(frames + 1, Math.ceil((clock + seconds - 1e-9) * FPS)) : frames + data.frames;
    data.frames = end - frames;
    data.shift = exact ? frames / FPS - clock : 0;
    check(Number.isSafeInteger(end), `第 ${index + 1} 个片段的时长`, '计算后的时间线超出可用帧数。');
    const entry = {
      clip: visibleClip,
      seconds,
      shift: data.shift,
      index,
      start: frames,
      end,
      day,
      night,
      dead,
      board,
      note,
      speed: data.speed,
      hold: data.hold,
    };
    if (quote) entry.quote = quote;
    data.entries = entries;
    entryTimings.set(entry, data);
    clock = exact ? clock + seconds : end / FPS;
    entries.push(entry);
    prior.set(item.id, item);
    frames = end;
  }
  return { entries, frames, view };
}

export function atFrame(plan, frame) {
  if (!Number.isFinite(frame) || frame < 0 || frame >= plan.frames) return undefined;
  let low = 0;
  let high = plan.entries.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    const entry = plan.entries[middle];
    if (frame < entry.start) high = middle;
    else if (frame >= entry.end) low = middle + 1;
    else return entry;
  }
  return undefined;
}

export function sequenceOf(entry) {
  return entryTimings.get(entry)?.entries || [entry];
}

export function sample(entry, localFrame) {
  const { text, face } = captionSample(entry, localFrame);
  return { text, face };
}

export function captionSample(entry, localFrame) {
  const data = entryTimings.get(entry);
  check(data, '预览片段', '应来自已编译的时间线。');
  check(Number.isFinite(localFrame), '片段内帧号', '应为有限数值。');
  const time = Math.max(0, Math.min(localFrame, data.frames - 1)) / FPS + data.shift;
  let face = entry.clip.face || '';
  let elapsedPauses = 0;
  for (const event of data.events) {
    if (time + FRAME_EPSILON / FPS < event.start) break;
    if (time + FRAME_EPSILON / FPS < event.end) {
      const text = data.typed ? entry.clip.text.slice(0, data.offsets[event.at]) : entry.clip.text;
      return { text, face, pausing: true, revealPosition: Array.from(text).length };
    }
    elapsedPauses += event.pause;
    if (event.face) face = event.face;
  }
  const count = data.typed
    ? Math.min(data.length, Math.floor(Math.max(0, time - elapsedPauses + FRAME_EPSILON / FPS) * data.speed))
    : data.length;
  const text = entry.clip.text.slice(0, data.offsets[count]);
  const fraction =
    data.typed && count < data.length ? Math.min(1, Math.max(0, (time - elapsedPauses) * data.speed - count)) : 0;
  return { text, face, pausing: false, revealPosition: Array.from(text).length + fraction };
}

export function cueWindow(entry, index) {
  const item = entryTimings.get(entry)?.events.find(e => e.index === index);
  if (!item) return null;
  const start = entry.start + Math.max(0, frameCeiling(item.start - (entry.shift || 0)));
  const end = entry.start + Math.max(0, frameCeiling(item.end - (entry.shift || 0)));
  if (start >= entry.end) return null;
  return { start, end: Math.min(end, entry.end - 1), truncated: end >= entry.end };
}

export function tally(ballots = []) {
  const lastTargets = new Map();
  for (const { voter, target } of ballots) {
    if (voter) lastTargets.set(voter, target);
  }
  const groups = new Map();
  for (const [voter, target] of lastTargets) {
    if (!target) continue;
    if (!groups.has(target)) groups.set(target, { id: target, voters: [] });
    groups.get(target).voters.push(voter);
  }
  return Array.from(groups.values()).sort((a, b) => b.voters.length - a.voters.length);
}

function timecode(frame) {
  const totalMs = Math.round((frame * 1000) / FPS);
  const units = [Math.floor(totalMs / 3600000), Math.floor(totalMs / 60000) % 60, Math.floor(totalMs / 1000) % 60];
  return `${units.map(unit => String(unit).padStart(2, '0')).join(':')},${String(totalMs % 1000).padStart(3, '0')}`;
}

function captionChunks(value, frames) {
  const offsets = graphemeOffsets(value);
  const length = offsets.length - 1;
  const chunks = [];
  // Leave room for the speaker's name and keep short clips to one subtitle.
  const count = Math.min(Math.ceil(length / 44), Math.max(1, Math.floor(frames / FPS)));
  let offset = 0;
  for (let part = 0; part < count; part++) {
    const remainingParts = count - part;
    const ideal = offset + Math.ceil((length - offset) / remainingParts);
    let boundary = ideal;
    if (remainingParts > 1) {
      const earliest = Math.max(offset + 1, ideal - 8);
      while (
        boundary > earliest &&
        !/[\s。！？；，、.!?]/u.test(value.slice(offsets[boundary - 1], offsets[boundary]))
      )
        boundary--;
      if (boundary === earliest) boundary = ideal;
    }
    chunks.push({ text: value.slice(offsets[offset], offsets[boundary]).trim(), offset, boundary, length });
    offset = boundary;
  }
  return chunks;
}

export function srt(plan, project, startFrame = 0, endFrame = plan.frames) {
  check(Number.isSafeInteger(startFrame) && Number.isSafeInteger(endFrame), '字幕范围', '起止帧应为整数。');
  const start = Math.max(0, Math.min(plan.frames, startFrame));
  const end = Math.max(start, Math.min(plan.frames, endFrame));
  const names = new Map(project.cast.map(member => [member.id, member.name.replace(/\s+/gu, ' ').trim()]));
  const blocks = [];
  function caption(from, to, text) {
    from = Math.max(start, from);
    to = Math.min(end, to);
    const value = text
      ?.trim()
      ?.replace(/\r\n?|\u2028|\u2029/gu, '\n')
      .replace(/\n(?:[\t ]*\n)+/gu, '\n');
    if (!value || from >= to) return;
    blocks.push(`${blocks.length + 1}\n${timecode(from - start)} --> ${timecode(to - start)}\n${value}`);
  }
  for (const entry of plan.entries) {
    if (entry.end <= start) continue;
    if (entry.start >= end) break;
    const item = entry.clip;
    const duration = entry.end - entry.start;
    if (item.type === 'reveal' && item.cards !== false) {
      for (const segment of revealSections(project.cast.length, duration)) {
        const ch = project.cast[segment.index];
        const text = ch
          ? [ch.name + (ch.role ? '　' + ch.role : ''), ch.ending, ch.credit].filter(Boolean).join('　')
          : segment.phase === 'intro'
            ? item.title || '身份揭晓'
            : item.text || '身份一览';
        caption(entry.start + segment.start, entry.start + segment.end, text);
      }
      continue;
    }
    const targetName = item.type === 'death' ? names.get(item.target) : '';
    const fallback = {
      day: '第 ' + entry.day + ' 日',
      night: '第 ' + entry.day + ' 夜',
      death: targetName,
      vote: '投票结果',
      reveal: '身份揭晓',
      title: project.title,
    };
    const text =
      (targetName ? item.text.replaceAll('{name}', targetName) : item.text).trim() ||
      item.title?.trim() ||
      fallback[item.type];
    if (!text) continue;
    const name = names.get(item.speaker);
    const timing = entryTimings.get(entry);
    function cut(offset, length) {
      if (offset === 0) return entry.start;
      if (offset === length) return entry.end;
      if (timing?.typed && timing.length === length && timing.animation * FPS < duration) {
        const delay = timing.events.reduce((sum, cue) => sum + (cue.at <= offset ? cue.pause : 0), 0);
        return entry.start + Math.min(duration - 1, frameCeiling(offset / timing.speed + delay));
      }
      return entry.start + Math.floor(duration * (offset / length));
    }
    for (const chunk of captionChunks(text, duration)) {
      if (!chunk.text) continue;
      caption(
        cut(chunk.offset, chunk.length),
        cut(chunk.boundary, chunk.length),
        (name ? name + '：' : '') + chunk.text
      );
    }
  }
  return blocks.length ? `${blocks.join('\n\n')}\n` : '';
}

export function diagnose(project, view = 'all') {
  const plan = compile(project, view);
  const people = new Map(project.cast.map(member => [member.id, member]));
  const names = id => people.get(id)?.name || id;
  const warnings = [];
  const visibleIds = new Set(plan.entries.map(e => e.clip.id));
  const hiddenLines = project.clips.filter(c => !visibleIds.has(c.id) && c.type === 'say').map(c => c.text.trim());
  const seen = new Set();
  let dead = [];
  let previousVote;
  let previousEntry;

  for (const entry of plan.entries) {
    const item = entry.clip;
    const warn = message => warnings.push({ id: item.id, message });
    const member = people.get(item.speaker);
    if (item.speaker && !member) warn('发言人已不在人物名单中。');
    if (item.type === 'say' && dead.includes(item.speaker)) warn(`${names(item.speaker)}已退场，仍有发言。`);
    if (item.type === 'say' && !item.text.trim()) warn('本句没有台词。');
    const handQuote = !item.ref && item.quote?.text?.trim();
    if (handQuote && handQuote.length >= 8 && hiddenLines.some(text => text.includes(handQuote))) {
      warn('手写引文与当前视点看不到的发言重合，请确认是否会剧透。');
    }
    if (item.ref && !seen.has(item.ref)) warn('引用在当前视点的前文中不可用。');
    if (item.ref && seen.has(item.ref) && !entry.quote) warn('引用片段没有正文。');
    if ((item.claim?.trim() || item.result?.trim()) && !member) warn('CO 身份或结果需要指定发言人。');
    if (item.face && !member?.faces.some(face => face.id === item.face)) warn('初始表情不属于当前发言人。');
    const data = entryTimings.get(entry);
    for (const [index, cue] of (item.cues ?? []).entries()) {
      if (cue.at > data.length) warn(`第 ${index + 1} 个停顿的位置超出台词字数。`);
      if (cue.face && !member?.faces.some(face => face.id === cue.face))
        warn(`第 ${index + 1} 个停顿的表情不属于当前发言人。`);
    }
    if (item.sound?.seconds > data.frames / FPS + 0.02 && item.sound.volume > 0)
      warn('声音长于片段，末尾会被截断。清空固定时长可自动适配。');
    if (item.type === 'say' && item.duration > 0) {
      if (frameCeiling(data.animation) >= data.frames) warn('指定时长过短，最后的字或表情可能来不及显示。');
      else if (data.hold > 0 && frameCeiling(data.animation + data.hold) > data.frames)
        warn('指定时长缩短了句尾停留。');
    }
    if (item.type === 'reveal' && item.cards !== false && data.frames < FPS * (3 + project.cast.length * 1.5))
      warn('身份特写时间较短，建议使用自动时长。');
    if (item.type === 'death') {
      if (!people.has(item.target)) warn('退场片段没有有效的目标。');
      else if (dead.includes(item.target)) warn(`${names(item.target)}已退场，重复记录了退场。`);
    }
    if (previousEntry && entry.day < previousEntry.day) warn('日期早于前一个可见片段。');

    if (item.type === 'vote') {
      const ballots = item.ballots ?? [];
      const voters = new Set();
      const valid = [];
      for (const { voter, target } of ballots) {
        if (!people.has(voter)) {
          warn('有一张选票缺少有效的投票人。');
          continue;
        }
        if (voters.has(voter)) warn(`${names(voter)}在本轮填写了多张选票，计票使用最后一张。`);
        voters.add(voter);
        if (dead.includes(voter)) warn(`${names(voter)}已退场，仍有选票。`);
        if (!target) warn(`${names(voter)}尚未填写投票对象。`);
        else if (!people.has(target)) warn(`${names(voter)}的投票对象已不在人物名单中。`);
        else if (dead.includes(target)) warn(`${names(voter)}把票投给了已退场的${names(target)}。`);
        if (voter === target) warn(`${names(voter)}投了自己。`);
        valid.push({ voter, target: people.has(target) ? target : '' });
      }
      const missing = project.cast.filter(ch => !dead.includes(ch.id) && !voters.has(ch.id));
      if (missing.length && voters.size) warn(missing.map(ch => ch.name).join('、') + '没有选票，请核对是否弃权。');
      const groups = tally(valid);
      const highest = groups
        .filter(group => group.voters.length === groups[0].voters.length)
        .map(group => group.id);
      if (!highest.length) warn('本轮没有有效选票。');
      if (previousVote?.day === entry.day && previousVote.night === entry.night) {
        if (previousVote.highest.length > 1) {
          for (const { id } of groups) {
            if (!previousVote.highest.includes(id)) warn(`复投对象${names(id)}不在上一轮的最高同票名单中。`);
          }
        } else if (previousVote.highest.length === 1) warn('本轮为同一时段的再次投票，上一轮没有最高票并列。');
      }
      if (highest.length > 1) warn(`${highest.map(names).join('、')}同为最高票。`);
      previousVote = { day: entry.day, night: entry.night, highest };
    }
    if (item.type === 'death' || item.type === 'day' || item.type === 'night') previousVote = undefined;
    seen.add(item.id);
    dead = entry.dead;
    previousEntry = entry;
  }
  return warnings;
}
