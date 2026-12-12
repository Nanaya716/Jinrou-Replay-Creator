import { openingDuration, openingStillTime } from '../src/opening.js';
import { revealDuration, revealEntryIndex, revealStillTime, REVEAL_INTRO_LENGTH } from '../src/reveal.js';
import { scenePresets } from '../src/scene-presets.js';
import { FPS, tally } from './engine.js';

const TYPES = { day: 'day', night: 'night', vote: 'vote', death: 'execution', reveal: 'reveal', title: 'day' };
const frameSeconds = entry => (entry.end - entry.start) / FPS;
const entrySeconds = entry =>
  entry.seconds ?? (entry.clip.duration > 0 ? entry.clip.duration : frameSeconds(entry));
const value = (state, key, fallback) => (state ? state[key] : fallback);
const originalName = member => member?.classicSceneState?.name ?? member?.name;
const textLines = (...parts) => parts.filter(Boolean).join('\n');
const named = (project, name) => project.cast.find(member => member.id === name || originalName(member) === name);
const assetId = (stage, src) => (src ? stage.assets.find(asset => asset.src === src)?.id || '' : '');
const portraitPath = member => member?.portrait || member?.avatar;

function originalClip(item) {
  const original = item.classicScene;
  if (original?.kind !== 'scene') return;
  if (item.type === 'title' || original.sceneType === TYPES[item.type]) return original;
}

function remapCuts(clip, previousDuration) {
  if (!(previousDuration > 0) || clip.duration === previousDuration) return;
  const ratio = clip.duration / previousDuration;
  for (const field of ['tallyAt', 'blackoutAt']) {
    if (Number.isFinite(clip[field])) clip[field] *= ratio;
  }
  clip.results = clip.results.map(result => ({ ...result, at: result.at * ratio }));
}

function convertDate(clip, entry, original, state) {
  const date = /((?:第\s*)?)([\d０-９]+)(\s*[日夜天])/u;
  const originalDate =
    original && Number((date.exec(original.text)?.[2] ?? date.exec(original.title)?.[2])?.normalize('NFKC'));
  if (original && entry.day === value(state, 'day', originalDate || entry.day)) return;
  let updated = false;
  for (const field of ['title', 'text']) {
    if (original && entry.clip[field] === value(state, field, original[field]) && date.test(clip[field])) {
      clip[field] = clip[field].replace(date, (_, before, digits, after) => {
        updated = true;
        const next = /^[０-９]+$/u.test(digits)
          ? String(entry.day).replace(/\d/gu, digit => String.fromCharCode(digit.charCodeAt(0) + 0xfee0))
          : entry.day;
        return before + next + after;
      });
    }
  }
  if (!updated && !clip.title && (!original || !date.test(clip.text))) {
    clip.title = `第 ${entry.day} ${entry.clip.type === 'day' ? '日' : '夜'}`;
  }
}

function sameBallots(a, b) {
  return (
    a.length === b.length && a.every((ballot, i) => ballot.voter === b[i].voter && ballot.target === b[i].target)
  );
}

function voteScene(project, entry, stage, clip, original, state) {
  const item = entry.clip,
    preset = scenePresets(stage).vote;
  const cast = new Map(project.cast.map(member => [member.id, member]));
  const rawBallots = original?.ballots || [];
  const rawId = name => named(project, name)?.id || '';
  const previous =
    value(
      state,
      'ballots',
      rawBallots.map(({ voter, target }) => ({ voter: rawId(voter), target: rawId(target) }))
    ) || [];
  const current = item.ballots || [];
  const edited = !original || !sameBallots(current, previous);
  const valid = current.filter(({ voter, target }) => cast.has(voter) && cast.has(target));
  if (edited) {
    clip.ballots = valid.map(({ voter, target }) => ({
      voter: cast.get(voter).name,
      target: cast.get(target).name,
    }));
  } else {
    clip.ballots = rawBallots.flatMap((row, index) => {
      const ids =
        rawBallots.length === previous.length
          ? previous[index]
          : { voter: rawId(row.voter), target: rawId(row.target) };
      const currentName = field => {
        const member = cast.get(ids[field]);
        if (member) return member.name === originalName(member) ? row[field] : member.name;
        return ids[field] ? '' : row[field];
      };
      const voter = currentName('voter'),
        target = currentName('target');
      return voter && target ? [{ ...row, voter, target }] : [];
    });
  }

  const voteRows = tally(valid);
  const tie = voteRows.length > 1 && voteRows[0].voters.length === voteRows[1].voters.length;
  if (edited || clip.ballots.length !== rawBallots.length) {
    clip.executionTarget = cast.get(item.target)?.name || (!tie && cast.get(voteRows[0]?.id)?.name) || '';
    if (tie && !clip.tieText) clip.tieText = '1次平票';
    if (!tie) delete clip.tieText;
  } else {
    const winner = named(project, original.executionTarget);
    if (winner && winner.name !== originalName(winner)) clip.executionTarget = winner.name;
    if (item.target && cast.has(item.target)) clip.executionTarget = cast.get(item.target).name;
  }

  const previousText = value(state, 'text', textLines(original?.text, original?.tieText));
  if (original && item.text === previousText) clip.text = original.text;
  else {
    const lines = item.text.split('\n');
    const last = lines.at(-1).trim();
    if (last && (last === original?.tieText?.trim() || /^\d*\s*(?:次\s*)?平[票手]$/u.test(last))) {
      clip.tieText = lines.pop();
      clip.executionTarget = '';
    } else if (original?.tieText && !edited) delete clip.tieText;
    clip.text = lines.join('\n');
  }
  if (!original) {
    clip.sceneStyle = 'preset';
    clip.title = item.title || preset.title;
    clip.text ||= preset.prompt;
    clip.tallyAt = (clip.duration * preset.promptDuration) / (preset.promptDuration + preset.tallyDuration);
  }
}

function deathScene(project, entry, stage, clip, original, state) {
  const item = entry.clip,
    preset = scenePresets(stage).execution;
  const target = project.cast.find(member => member.id === item.target);
  const previousTarget = value(state, 'target', named(project, original?.executionTarget)?.id || '');
  const targetEdited = item.target !== previousTarget || Boolean(previousTarget && !target);
  const renamed = target && target.name !== originalName(target);
  const previousText = value(
    state,
    'text',
    original?.wordingOverride || original?.text?.replaceAll('{name}', () => original?.executionTarget || '')
  );
  const previousTitle = value(state, 'title', original?.title || undefined);
  if (!original) {
    clip.sceneStyle = 'preset';
    clip.blackoutAt = (clip.duration * preset.duration) / (preset.duration + preset.blackoutDuration);
  }
  if (!original || targetEdited || renamed) clip.executionTarget = target?.name || '';
  if (!original || item.text !== previousText || item.title !== previousTitle || targetEdited || renamed) {
    let wording = item.text;
    if (original && wording === previousText && (targetEdited || renamed)) {
      // A saved death announcement can contain a literal name instead of the placeholder.
      const previous = project.cast.find(member => member.id === previousTarget);
      const name = [original.executionTarget, originalName(previous)].find(
        label => label && wording.includes(label)
      );
      if (name) wording = wording.replaceAll(name, () => target?.name || '未指定人物');
    }
    if (!original && !wording) wording = preset.wording;
    const newTitle =
      item.title && (original ? item.title !== previousTitle : item.title !== '处刑') ? item.title : '';
    if (clip.sceneStyle === 'preset') {
      clip.wordingOverride = textLines(newTitle, wording);
      clip.text = '';
      if (clip.results.length)
        clip.results = clip.results.map((result, index) => (index ? result : { ...result, text: '' }));
    } else {
      clip.text = wording.replaceAll('{name}', () => clip.executionTarget || '未指定人物');
      if (clip.results.length)
        clip.results = clip.results.map((result, index) => (index ? result : { ...result, text: clip.text }));
    }
  }
  const changedPortrait =
    target?.classicSceneState && portraitPath(target) !== portraitPath(target.classicSceneState);
  if (!original || targetEdited || !target || changedPortrait) {
    const portrait = assetId(stage, portraitPath(target));
    const first = { ...clip.results[0], at: clip.results[0]?.at ?? 0, text: clip.results[0]?.text || '' };
    if (portrait) first.assetId = portrait;
    else delete first.assetId;
    clip.results = [first, ...clip.results.slice(1)];
  }
}

function revealScene(project, entry, stage, clip, original, state) {
  const item = entry.clip;
  const oldRows = original?.revealEntries || [];
  const previousCards = value(state, 'cards', oldRows.length > 0);
  if (item.cards === false && (!original || previousCards)) {
    clip.sceneType = 'day';
    clip.duration = entrySeconds(entry);
    clip.title = item.title || '身份揭晓';
    clip.text = textLines(item.text, ...project.cast.map(member => `${member.name}　${member.role || '—'}`));
    delete clip.revealEntries;
    return;
  }

  const members = new Map(project.cast.map(member => [member.id, member]));
  const ids = new Set(oldRows.map(row => row.characterId));
  const rows =
    oldRows.length || (original && !item.cards)
      ? [
          ...oldRows,
          ...project.cast
            .filter(member => !ids.has(member.id) && !member.classicSceneState && item.cards)
            .map(member => ({ characterId: member.id })),
        ]
      : project.cast.map(member => ({ characterId: member.id }));
  clip.revealEntries = rows.flatMap(row => {
    const member = members.get(row.characterId);
    if (!member) return [];
    const baseline = member.classicSceneState;
    const next = { ...row };
    for (const [field, key] of [
      ['job', 'role'],
      ['result', 'ending'],
      ['credit', 'credit'],
    ]) {
      const oldValue = field === 'credit' && row[field] === '待填写' ? '' : row[field];
      if (row[field] === undefined || (member[key] ?? '') !== (value(baseline, key, oldValue) ?? ''))
        next[field] = member[key] || '';
    }
    if (baseline && portraitPath(baseline) !== portraitPath(member))
      next.portraitId = assetId(stage, portraitPath(member));
    return [next];
  });
  const copyEdited = original
    ? item.title !== value(state, 'title', original.title || undefined) ||
      item.text !== value(state, 'text', original.text)
    : item.title || item.text;
  if (copyEdited) clip.revealIntroText = textLines(item.title || '役职公布', item.text);
}

function updateOpening(clip, item, stage, original, state) {
  const allBoxes = original.opening.pages.flatMap(page => page.boxes);
  const originalText = value(state, 'text', original.text || textLines(...allBoxes.map(box => box.text)));
  const textEdited = item.text !== originalText;
  const titleEdited = item.title !== value(state, 'title', original.title || undefined);
  const backgroundEdited =
    item.bg !== undefined &&
    item.bg !== (stage.assets.find(asset => asset.id === original.opening.background.assetId)?.src || '');
  if (!textEdited && !titleEdited && !backgroundEdited) return;
  const opening = structuredClone(original.opening);
  const boxes = opening.pages.flatMap(page => page.boxes);
  const lines = item.text.split('\n');
  boxes.forEach((box, index) => {
    let next = box.text;
    if (textEdited)
      next = lines.splice(0, index === boxes.length - 1 ? lines.length : box.text.split('\n').length).join('\n');
    if (titleEdited && index === 0 && box.heading)
      next = (item.title || '') + '\n' + next.split('\n').slice(1).join('\n');
    if (next !== box.text) {
      box.text = next;
      delete box.rich;
    }
  });
  if (backgroundEdited) opening.background.assetId = assetId(stage, item.bg);
  clip.opening = opening;
}

export function classicScene(project, entry, stage) {
  const item = entry.clip,
    original = originalClip(item),
    state = item.classicSceneState;
  const clip = original
    ? { ...original }
    : {
        id: item.id,
        kind: 'scene',
        sceneType: TYPES[item.type],
        characterId: '',
        expressionId: '',
        cues: [],
        rate: 16,
        hold: 2,
        results: [],
        presentation: 'standalone',
      };
  clip.duration =
    original && item.duration === value(state, 'duration', original.duration)
      ? original.duration
      : entrySeconds(entry);
  if (!original || item.title !== value(state, 'title', original.title || undefined)) clip.title = item.title || '';
  if (!original || item.text !== value(state, 'text', original.text)) clip.text = item.text;
  if (['day', 'night'].includes(item.type)) convertDate(clip, entry, original, state);
  if (clip.sceneType === 'opening') {
    updateOpening(clip, item, stage, original, state);
    clip.duration = openingDuration(clip.opening);
  }
  if (
    clip.sceneType === 'custom' &&
    !original.text &&
    item.text !== value(state, 'text', textLines(...original.results.map(row => row.text)))
  )
    clip.results = clip.results.map(row => ({ ...row, text: '' }));
  if (clip.sceneType === 'vote') voteScene(project, entry, stage, clip, original, state);
  if (clip.sceneType === 'execution') deathScene(project, entry, stage, clip, original, state);
  if (clip.sceneType === 'reveal') revealScene(project, entry, stage, clip, original, state);
  if (original && !['opening', 'reveal'].includes(clip.sceneType) && item.type !== 'reveal')
    remapCuts(clip, original.duration);
  return clip;
}

export function sceneTime(clip, localSeconds, entry, full = false) {
  const reveal = clip.sceneType === 'reveal';
  const native = reveal ? revealDuration(clip.revealEntries) : clip.duration;
  const source = entrySeconds(entry);
  const scale =
    (reveal || clip.sceneType === 'opening') && source > 0 && Math.abs(native - source) > 1e-9
      ? native / source
      : 1;
  const time = Math.max(0, Math.min(localSeconds * scale, native - 1e-8));
  if (!full) return time;
  if (reveal) {
    if (!clip.revealEntries.length || (localSeconds < 1 / FPS && clip.revealIntroText))
      return REVEAL_INTRO_LENGTH / 2;
    return revealStillTime(Math.max(0, Math.min(revealEntryIndex(time), clip.revealEntries.length - 1)));
  }
  if (clip.sceneType === 'opening') return openingStillTime(clip.opening);
  const markedVote = clip.sceneType === 'vote' && ['replay', 'preset'].includes(clip.sceneStyle);
  const end = Math.min(native, clip.blackoutAt ?? native);
  const starts = [0, ...(markedVote ? [clip.tallyAt ?? 0] : []), ...clip.results.map(row => row.at)]
    .filter(at => at >= 0 && at < end)
    .sort((a, b) => a - b);
  const tallyStart = markedVote && (clip.ballots?.length || clip.title) ? (clip.tallyAt ?? 0) : -1;
  const firstText = clip.results.find(row => row.text || row.rightText || row.assetId)?.at;
  const start = starts.includes(tallyStart)
    ? tallyStart
    : !clip.text && !clip.title && starts.includes(firstText)
      ? firstText
      : 0;
  const next = starts.find(at => at > start) ?? end;
  return start + (next - start) / 2;
}
