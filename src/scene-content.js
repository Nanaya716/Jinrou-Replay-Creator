import { isSceneClip } from './project-format.js';
import { tallyVotes, votePhase, voteTableText } from './vote.js';
import { nightPortraitAt, nightTextAt } from './night.js';

export function sceneResultsAt(clip, localTime = Infinity) {
  if (!isSceneClip(clip)) return [];
  const current = clip.results.findLast(result => result.at <= localTime + 1e-9);
  return current ? clip.results.filter(result => result.at === current.at) : [];
}

export function scenePortraitAt(clip, localTime = Infinity) {
  if ((clip?.sceneStyle === 'replay' && clip.sceneType === 'vote' || clip?.sceneStyle === 'preset') && votePhase(clip, localTime) !== 'result') return '';
  if (clip?.sceneStyle === 'replay' && clip.sceneType === 'night') return nightPortraitAt(clip, localTime);
  return sceneResultsAt(clip, localTime).find(result => result.assetId)?.assetId || '';
}

export function sceneTextAt(clip, localTime = Infinity, part = 'body') {
  if (!isSceneClip(clip)) return '';
  if (clip.sceneStyle === 'preset' && clip.sceneType === 'execution') {
    if (part !== 'body' || votePhase(clip, localTime) !== 'result') return '';
    const raw = clip.wordingOverride || clip.results?.[0]?.text || clip.text || '';
    return raw.includes('{name}') ? raw.replaceAll('{name}', () => clip.executionTarget || '未指定人物') : raw;
  }
  if (['replay', 'preset'].includes(clip.sceneStyle) && clip.sceneType === 'vote') {
    const phase = votePhase(clip, localTime);
    if (part === 'voteBlackout') return '';
    if (part === 'votePrompt') return phase === 'prompt' ? clip.text : '';
    if (part === 'title') return phase === 'tally' ? clip.title : '';
    if (part === 'voteTable') return phase === 'tally' ? voteTableText(clip) : '';
    return phase === 'result' ? sceneResultsAt(clip, localTime).map(result => result.text).filter(Boolean).join('\n') : '';
  }
  if (clip.sceneStyle === 'replay' && clip.sceneType === 'night') return part === 'title' ? '' : nightTextAt(clip, localTime);
  if (part === 'title') return clip.title;
  if (clip.presentation === 'standalone') {
    const results = sceneResultsAt(clip, localTime);
    if (results.length) return results.map(result => result.text).filter(Boolean).join('\n');
    if (clip.sceneType === 'night') return clip.text;
    if (localTime + 1e-9 < (clip.tallyAt ?? 0)) return clip.text;
  }
  const vote = clip.sceneType === 'vote' ? tallyVotes(clip.ballots) : { ballots: [], counts: [] };
  const votersByTarget = new Map();
  for (const { voter, target } of vote.ballots) {
    if (!votersByTarget.has(target)) votersByTarget.set(target, []);
    votersByTarget.get(target).push(voter);
  }
  const tally = vote.counts.map(({ target, votes }) => `${target}　${votes} 票（${votersByTarget.get(target).join('、')}）`);
  if (clip.presentation === 'standalone') return tally.length ? tally.join('\n') : clip.text;
  return [clip.text, ...tally, ...clip.results.filter(result => result.at <= localTime + 1e-9).map(result => result.text)].filter(Boolean).join('\n');
}
