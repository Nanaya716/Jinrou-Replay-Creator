import { stageTextBox, stageTextOpacity } from './stage-text.js';

export const REVEAL_INTRO_LENGTH = 3;
export const REVEAL_LENGTH = 339 / 30;
export const revealEntryStart = index => REVEAL_INTRO_LENGTH + index * REVEAL_LENGTH;
export const revealEntryIndex = time => Math.floor((time - REVEAL_INTRO_LENGTH + 1e-9) / REVEAL_LENGTH);
export const revealStillTime = (index = 0) => revealEntryStart(index) + 8.8;
export const revealDuration = entries => entries.length ? revealEntryStart(entries.length) : 5;
export const newRevealEntry = characterId => ({ characterId, job: '', result: '', credit: '' });

const white = '#f1efe9';
const jobColors = new Map(Object.entries({
  村人: white, 占卜师: '#78a8d4', 灵能者: '#6b9ed6', 猎人: '#ccaa6e',
  共有者: '#8cb593', 猫又: '#cb8bb2', 人狼: '#cf7f75', 听狂人: '#c99482',
  狂信者: '#c99482', 狂人: '#c99482', 妖狐: '#c9a86e', 背德者: '#aa91a9',
}));

export const defaultJobColor = job => jobColors.get(job.trim()) || white;

export function revealTitleStyle(project, clip) {
  return { ...stageTextBox(project), ...clip.revealTitleStyle };
}

export function revealPortraitId(project, row) {
  if (!row) return '';
  if (row.portraitId !== undefined) return row.portraitId;
  const person = project.characters.find(character => character.id === row.characterId);
  return person?.portraitId || project.layers.find(layer => layer.roster?.characterId === row.characterId)?.roster.alive || '';
}

export function revealLayers(project, clip) {
  const scale = Math.min(project.width / 1920, project.height / 1080);
  const x = (project.width - 1920 * scale) / 2, y = (project.height - 1080 * scale) / 2;
  const layer = (part, name, type, box) => ({ id: `stage:${clip.id}:${part}`, name, clipId: clip.id, type, ...box, opacity: 1, hidden: false });
  const box = (left, top, w, h) => ({ x: x + left * scale, y: y + top * scale, w: w * scale, h: h * scale });
  const base = { ...layer('base', '揭晓黑底', 'text', { x: 0, y: 0, w: project.width, h: project.height }), background: '#000000' };
  const intro = { ...layer('intro', '役职公布', 'text', revealTitleStyle(project, clip)), text: clip.revealIntroText ?? '役职公布', verticalAlign: 'middle', stageOpacity: true };
  const centered = { color: white, fontFamily: 'wenkai', textAlign: 'center', verticalAlign: 'middle', textFit: 'shrink', stageOpacity: true };
  const text = [
    ['name', '揭晓姓名', 325, 90, 57], ['job', '揭晓职业', 520, 207, 174],
    ['result', '揭晓结局', 713, 90, 57], ['credit', '揭晓中之人', 808, 70, 43],
  ].map(([part, name, center, h, size]) => ({
    ...layer(part, name, 'text', box(906, center - h / 2, 700, h)),
    ...centered, fontSize: Math.max(6, size * scale),
    ...(part === 'job' ? { letterSpacing: 37 * scale, fontWeight: '700' } : {}),
  }));
  const portrait = { ...layer('portrait', '揭晓立绘', 'image', box(0, 0, 895, 1080)),
    scenePortrait: true, revealPortrait: true, stageOpacity: true };
  return [base, intro, portrait, ...text];
}

const portraitRamp = [[0, 0], [2, .14], [5, .5], [19, .9], [24, 1]];
const nameRamp = [[0, 0], [2, .14], [6, .5], [14, .91], [19, 1]];
const resultRamp = [[0, 0], [6, .1], [11, .5], [30, .9], [35, 1]];
const creditRamp = [[0, 0], [2, .032], [16, .10], [26, .5], [46, .91], [56, 1]];
const exitRamp = [[0, 1], [3, .96], [7, .89], [20, .33], [25, .025], [26, 0]];
const reveals = [[0, portraitRamp], [45, nameRamp], [81, portraitRamp], [106, resultRamp], [166, creditRamp]];

function rampAt(keys, frame) {
  const index = keys.findIndex(([at]) => at >= frame);
  if (index < 0) return keys.at(-1)[1];
  if (!index) return keys[0][1];
  const [last, from] = keys[index - 1], [next, to] = keys[index];
  return from + (to - from) * (frame - last) / (next - last);
}

export function resolvedRevealLayers(project, clip, localTime) {
  const [base, intro, ...layers] = revealLayers(project, clip);
  if (localTime < REVEAL_INTRO_LENGTH) {
    const opacity = stageTextOpacity(localTime, 0, REVEAL_INTRO_LENGTH);
    return opacity > 0 ? [base, { ...intro, opacity }] : [base];
  }
  const index = revealEntryIndex(localTime);
  const row = clip.revealEntries[index];
  if (!row) return [base];
  // The approved cue sheet is timed at 30 frames/s, independent of the project's export frame rate.
  const at = (localTime - revealEntryStart(index)) * 30 - 20;
  const remaining = rampAt(exitRamp, at - 293);
  const name = project.characters.find(character => character.id === row.characterId)?.name || '';
  const copy = ['', name, row.job.trim(), row.result.trim(), row.credit.trim() ? `中之人（${row.credit.trim()}）` : ''];
  const id = revealPortraitId(project, row);
  return [base, ...layers.flatMap((layer, i) => {
    const [start, curve] = reveals[i];
    const opacity = remaining * rampAt(curve, at - start);
    if (opacity <= 0 || (i ? !copy[i] : !id)) return [];
    if (!i) return [{ ...layer, assetId: id, opacity, revealFraming: row.framing }];
    return [{ ...layer, opacity, text: copy[i], ...(i === 2 ? { color: row.color || defaultJobColor(copy[i]) } : {}) }];
  })];
}
