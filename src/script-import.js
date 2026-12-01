import { insertScene, isSceneClip, makeClip, makeLayer, uid, validateProject } from './model.js';
import { ensureReplyLayers } from './replies.js';
import { DEATH_NOTE_LABEL_COLOR, setNoteState } from './notes.js';
import { setRosterState } from './roster.js';
import { addVillagePlayer, imageAsset, isVillageProject, villageCharacter } from './village-kit.js';
import { applyLibraryPortraitsToCharacter, canonicalCharacterKey, matchPortraitFolder, normalizeCharacterName } from './portrait-library.js';

export function parseSpeechScript(project, text, defaultCharacterId = '') {
  if (typeof text !== 'string') throw new Error('请粘贴发言文字。');
  if (text.length > 2000 * 20042) throw new Error('文字过长；工程最多2000段，每段最多20000字符。');
  if (defaultCharacterId && !project.characters.some(person => person.id === defaultCharacterId)) throw new Error('默认发言角色已不存在，请重新选择。');
  const names = new Map();
  for (const person of project.characters) {
    const name = person.name.trim();
    if (!names.has(name)) names.set(name, []);
    names.get(name).push(person.id);
  }
  const rows = [];
  for (const [index, raw] of text.replace(/\r\n?/gu, '\n').split('\n').entries()) {
    const line = raw.trim();
    if (!line) continue;
    const prefix = line.match(/^([^:：]{1,40})[:：]\s*(.*)$/u);
    if (prefix) {
      const name = prefix[1].trim(), matches = names.get(name) || [];
      if (name !== '旁白' && !matches.length) throw new Error(`第${index + 1}行：找不到角色「${name}」，请先添加角色或改正姓名。`);
      if (name !== '旁白' && matches.length > 1) throw new Error(`第${index + 1}行：有多位角色叫「${name}」，请先修改重名。`);
      rows.push({ characterId: name === '旁白' ? '' : matches[0], text: prefix[2], line: index + 1 });
    } else if (rows.length) {
      rows.at(-1).text = rows.at(-1).text ? rows.at(-1).text + '\n' + line : line;
    } else {
      rows.push({ characterId: defaultCharacterId, text: line, line: index + 1 });
    }
    const row = rows.at(-1);
    if (row.text.length > 20000) throw new Error(`第${row.line}行开始的发言超过20000字符，请拆成多段。`);
    if (project.clips.length + rows.length > 2000) throw new Error(`第${index + 1}行：导入后超过2000段，请分章制作。`);
  }
  const clips = rows.map(row => makeClip(row.characterId, row.text));
  if (clips.length) validateProject({ ...project, clips: [...project.clips, ...clips] });
  return clips;
}

const SECTION_HEADERS = new Set([
  '夜晚',
  '晨间公开公告',
  '白天发言与公开信息',
  '投票与处刑',
  '对局结果',
  '当日公开占灵猎列表',
]);

const RESERVED_SPEAKERS = new Set(['系统', '旁白', '游戏管理员', 'GM', '主持']);
const NON_SPEAKER_PREFIXES = new Set(['投票结果', '占卜', '灵能', '猎人', '共有', '猫又', '人狼', '背德', '妖狐', '狂人', '听狂人', '村人', '配置']);

function isSectionHeader(line) {
  if (SECTION_HEADERS.has(line)) return true;
  if (/^夜晚\s*[·・]\s*.+$/u.test(line)) return true;
  return false;
}

function parseDayHeader(line) {
  const match = /^(?:#+\s*)?第\s*(\d+)\s*日\s*$/u.exec(line);
  return match ? Number(match[1]) : null;
}

export function compileNoteRichSpans(text = '') {
  const rich = [];
  let offset = 0;
  const lines = String(text || '').split('\n');
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const lineStart = offset;
    let bodyStart = 0;
    const headerMatch = /^(?:-\s*)?([^:：]{1,18}[:：])/u.exec(line);
    if (headerMatch) {
      const fullPrefix = headerMatch[0];
      const labelStart = fullPrefix.startsWith('-') ? fullPrefix.indexOf(headerMatch[1]) : 0;
      const start = lineStart + labelStart;
      const end = lineStart + fullPrefix.length;
      const deathLabel = /^死体\s*[：:]$/u.test(headerMatch[1].trim());
      if (end > start) rich.push({ start, end, bold: true, ...(deathLabel && { color: DEATH_NOTE_LABEL_COLOR }) });
      bodyStart = fullPrefix.length;
    }
    for (let pos = bodyStart; pos < line.length; pos++) {
      const ch = line[pos];
      if (ch === '●') {
        rich.push({ start: lineStart + pos, end: lineStart + pos + 1, bold: true });
      } else if (ch === '○') {
        rich.push({ start: lineStart + pos, end: lineStart + pos + 1, bold: true, color: '#2a7a5b' });
      }
    }
    offset += line.length + 1;
  }
  return rich;
}

function splitTurnReplies(lines) {
  const segments = [];
  let textLines = [];
  let currentReply = null;

  const flushSegment = () => {
    const text = textLines.join('\n').trim();
    if (text || currentReply) {
      segments.push({
        text: text || (currentReply ? '……' : ''),
        reply: currentReply,
      });
    }
    textLines = [];
    currentReply = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const replyMatch = /^回复\s+(.+)$/u.exec(line);
    if (replyMatch && i + 1 < lines.length && /^「.*」$/u.test(lines[i + 1])) {
      if (textLines.length) flushSegment();
      const targetSpeaker = replyMatch[1].trim();
      const quotes = [];
      while (i + 1 < lines.length && /^「.*」$/u.test(lines[i + 1])) {
        i++;
        quotes.push(lines[i].replace(/^「|」$/gu, '').trim());
      }
      if (currentReply) {
        currentReply.speaker = currentReply.speaker.includes(targetSpeaker)
          ? currentReply.speaker
          : `${currentReply.speaker} / ${targetSpeaker}`;
        currentReply.text = `${currentReply.text}\n${quotes.join('\n')}`;
      } else {
        currentReply = { speaker: targetSpeaker, text: quotes.join('\n') };
      }
      continue;
    }
    textLines.push(line);
  }
  flushSegment();
  return segments;
}

export function isStructuredJinrouLog(text = '') {
  if (typeof text !== 'string') return false;
  return /(?:^|\n)\s*(?:第\s*\d+\s*日|晨间公开公告|白天发言与公开信息|投票与处刑|投票结果[:：]|夜晚\s*[·・]|回复\s+[^\n]+\n\s*「)/u.test(text);
}

export function applyJinrouLog(project, text, {
  afterClipId = '',
  defaultCharacterId = '',
  autoCreateCharacters = true,
  portraitCatalog = [],
  nightImage = '',
  includeNightChannels = true,
  syncPublicNotes = true,
  autoPauses = false,
} = {}) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('请先粘贴或选择人狼 Log 内容。');
  if (!isStructuredJinrouLog(text)) {
    const clips = parseSpeechScript(project, text, defaultCharacterId);
    const index = project.clips.findIndex(item => item.id === afterClipId);
    const empty = project.clips.length === 1 && !isSceneClip(project.clips[0]) && !project.clips[0].text && !project.clips[0].cues.length;
    const firstClipId = empty ? project.clips[0].id : clips[0].id;
    if (empty) {
      Object.assign(project.clips[0], clips[0], { id: firstClipId });
      project.clips.push(...clips.slice(1));
    } else {
      project.clips.splice(index < 0 ? project.clips.length : index + 1, 0, ...clips);
    }
    validateProject(project);
    return { addedClips: clips.length, firstClipId, createdCharacters: 0, voteRounds: 0, replyCount: 0 };
  }

  const rawLines = text.replace(/\r\n?/gu, '\n').split('\n').map(line => line.trim());

  // Pass 1: discover standalone speaker headers ("姓名：") and vote participants
  const standaloneSpeakers = new Set();
  const rosterParticipantKeys = new Set();
  let inVoteBlock = false;
  let inNotesBlock = false;
  for (const line of rawLines) {
    if (!line) continue;
    if (parseDayHeader(line) !== null || isSectionHeader(line)) {
      inVoteBlock = line === '投票与处刑';
      inNotesBlock = line === '当日公开占灵猎列表';
      continue;
    }
    if (inNotesBlock) continue;
    if (line === '投票结果：' || line === '投票结果:') {
      inVoteBlock = true;
      continue;
    }
    if (inVoteBlock) {
      const ballot = /^([^→:：]{1,25}?)\s*→\s*([^→:：]{1,25})$/u.exec(line);
      if (ballot) {
        rosterParticipantKeys.add(canonicalCharacterKey(ballot[1]));
        rosterParticipantKeys.add(canonicalCharacterKey(ballot[2]));
        continue;
      }
    }
    const emptyColon = /^([^:：\-•]{1,24})[:：]\s*$/u.exec(line);
    if (emptyColon) {
      const candidate = emptyColon[1].trim();
      if (!NON_SPEAKER_PREFIXES.has(candidate) && !isSectionHeader(candidate)) {
        standaloneSpeakers.add(candidate);
      }
    }
  }

  const findCharacter = rawName => {
    const cleaned = String(rawName || '').trim();
    if (!cleaned || RESERVED_SPEAKERS.has(cleaned)) return null;
    const direct = project.characters.find(c => c.name.trim() === cleaned);
    if (direct) return direct;
    const norm = normalizeCharacterName(cleaned);
    const byNorm = project.characters.find(c => normalizeCharacterName(c.name) === norm);
    if (byNorm) return byNorm;
    const canon = canonicalCharacterKey(cleaned);
    return project.characters.find(c => canonicalCharacterKey(c.name) === canon) || null;
  };

  let createdCharacters = 0;
  const rosterForCharacter = character => project.layers.find(layer => {
    if (!layer.roster) return false;
    const linked = villageCharacter(project, layer);
    return linked ? linked.id === character.id : canonicalCharacterKey(layer.name) === canonicalCharacterKey(character.name);
  });
  const ensureRosterForCharacter = (character, entry) => {
    if (!isVillageProject(project) || !character) return;
    if (rosterForCharacter(character) || project.layers.filter(l => l.roster).length >= 30) return;
    const matched = entry || matchPortraitFolder(character.name, portraitCatalog);
    const aliveId = character.portraitId || (matched?.defaultPath ? imageAsset(project, matched.defaultPath, character.name + '头像') : '');
    addVillagePlayer(project, { name: character.name, characterId: character.id, aliveId, deadId: aliveId });
  };

  const ensureCharacter = (rawName, addToRoster = true) => {
    const cleaned = String(rawName || '').trim();
    if (!cleaned || RESERVED_SPEAKERS.has(cleaned)) return null;
    const isHostOnly = /[（(].*(?:主持|GM).*[）)]/iu.test(cleaned) && !rosterParticipantKeys.has(canonicalCharacterKey(cleaned));
    let existing = findCharacter(cleaned);
    if (existing) {
      if (addToRoster && !isHostOnly) ensureRosterForCharacter(existing);
      return existing;
    }
    if (!autoCreateCharacters) {
      throw new Error(`找不到角色「${cleaned}」，请先添加该角色或开启「自动补齐角色」。`);
    }
    const displayName = normalizeCharacterName(cleaned) || cleaned;
    const entry = matchPortraitFolder(displayName, portraitCatalog) || matchPortraitFolder(cleaned, portraitCatalog);
    existing = { id: uid(), name: displayName, portraitId: '', nameplateId: '', expressions: [] };
    project.characters.push(existing);
    if (entry) {
      applyLibraryPortraitsToCharacter(project, existing.id, entry, { maxExpressions: 14 });
    }
    if (addToRoster && !isHostOnly) {
      ensureRosterForCharacter(existing, entry);
    }
    createdCharacters++;
    return existing;
  };

  const isKnownSpeakerPrefix = prefix => {
    const trimmed = prefix.trim();
    if (!trimmed || NON_SPEAKER_PREFIXES.has(trimmed) || isSectionHeader(trimmed)) return false;
    if (RESERVED_SPEAKERS.has(trimmed)) return true;
    if (standaloneSpeakers.has(trimmed)) return true;
    if (findCharacter(trimmed)) return true;
    return false;
  };

  // Ensure standard dialogue layers exist if project has none
  if (!project.layers.some(l => ['portrait', 'name', 'subtitle'].includes(l.type))) {
    project.layers.push(makeLayer('portrait', '', project), makeLayer('name'), makeLayer('subtitle'));
  }

  const initial = project.clips[0];
  if (project.clips.length === 1 && !isSceneClip(initial) && !initial.text && !initial.cues.length &&
      !project.layers.some(layer => layer.type === 'audio' && (layer.clipId === initial.id || layer.audioEdit?.caption?.clipId === initial.id))) {
    project.clips = [];
  }

  let currentDay = 1;
  // Build the imported days together so that their clip IDs and note links stay intact.
  const previousClipCount = project.clips.length;
  const anchorIndex = project.clips.findIndex(clip => clip.id === afterClipId);
  let currentSection = '';
  let pendingScenery = null;
  let pendingDateUpdate = '';
  let dayFirstDiscussionClipId = '';
  let addedClips = 0;
  let voteRounds = 0;
  let replyCount = 0;

  const dayBgAssetId = () => {
    const bgLayer = project.layers.find(l => l.id === 'village-final-background' || l.sceneryBase);
    return bgLayer?.assetId || '';
  };

  const applyPendingDate = clipId => {
    if (!pendingDateUpdate) return;
    const dateLayer = project.layers.find(l => l.id === 'village-final-day');
    if (dateLayer) {
      dateLayer.hidden = false;
      setNoteState(project, dateLayer, clipId, { text: pendingDateUpdate, hidden: false });
    }
    pendingDateUpdate = '';
  };

  const setPlayerExitState = (rawName, clipId, state) => {
    const character = ensureCharacter(rawName, true);
    if (!character) return;
    const rosterLayer = rosterForCharacter(character);
    if (rosterLayer) {
      setRosterState(project, rosterLayer, clipId, state);
    }
  };

  const pushSpeechClip = (character, textContent, replyObj = null) => {
    const clip = makeClip(character ? character.id : '', textContent);
    if (pendingScenery) {
      clip.scenery = pendingScenery;
      pendingScenery = null;
    }
    if (replyObj) {
      const replySpeakers = replyObj.speaker.split(' / ').map(s => s.trim()).filter(Boolean);
      const primaryTarget = findCharacter(replySpeakers[0]) || (autoCreateCharacters && replySpeakers.length === 1 ? ensureCharacter(replySpeakers[0], false) : null);
      const formattedSpeaker = replySpeakers.map(s => findCharacter(s)?.name || normalizeCharacterName(s) || s).join(' / ');
      clip.reply = {
        speaker: formattedSpeaker,
        text: replyObj.text,
        portraitId: primaryTarget?.portraitId || '',
      };
      ensureReplyLayers(project);
      replyCount++;
    }
    if (autoPauses && [...textContent].length > 26) {
      const chars = [...textContent];
      const idx = chars.findIndex((ch, pos) => pos >= 12 && pos <= chars.length - 8 && /[。？！…]/u.test(ch));
      if (idx >= 0) {
        clip.cues.push({ at: idx + 1, pause: 0.4, expressionId: '' });
      }
    }
    project.clips.push(clip);
    if (currentSection === '白天发言与公开信息' && !dayFirstDiscussionClipId) {
      dayFirstDiscussionClipId = clip.id;
    }
    applyPendingDate(clip.id);
    addedClips++;
    return clip;
  };

  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i];
    if (!line) { i++; continue; }

    const dayNumber = parseDayHeader(line);
    if (dayNumber !== null) {
      currentDay = dayNumber;
      pendingDateUpdate = `第 ${currentDay} 日`;
      dayFirstDiscussionClipId = '';
      i++;
      continue;
    }

    if (isSectionHeader(line)) {
      currentSection = line;
      i++;
      if (currentSection === '白天发言与公开信息') {
        pendingScenery = { name: `第 ${currentDay} 日 · 白天讨论`, assetId: dayBgAssetId() };
      } else if (/^夜晚\s*[·・]\s*(.+)$/u.test(currentSection)) {
        const channelName = currentSection.replace(/^夜晚\s*[·・]\s*/u, '').trim();
        if (includeNightChannels) {
          if (!project.layers.some(l => l.sceneryBase)) {
            const bg = project.layers.find(l => l.id === 'village-final-background');
            if (bg) bg.sceneryBase = true;
          }
          const assetId = nightImage && project.layers.some(layer => layer.sceneryBase)
            ? imageAsset(project, nightImage, '神社夜景') : '';
          pendingScenery = { name: `第 ${currentDay} 夜 · ${channelName}`, assetId };
        }
      } else if (currentSection === '当日公开占灵猎列表') {
        const noteLines = [];
        while (i < rawLines.length) {
          const nl = rawLines[i];
          if (nl && (parseDayHeader(nl) !== null || isSectionHeader(nl))) break;
          if (nl) noteLines.push(nl);
          i++;
        }
        if (syncPublicNotes && noteLines.length && project.clips.length) {
          const noteBody = project.layers.find(l => l.id === 'village-final-note-body') ||
            project.layers.find(l => l.type === 'text' && l.note?.part === 'body' && l.id !== 'village-final-day');
          if (noteBody) {
            const targetClipId = dayFirstDiscussionClipId || project.clips.at(-1).id;
            const noteText = noteLines.join('\n');
            const rich = compileNoteRichSpans(noteText);
            setNoteState(project, noteBody, targetClipId, { text: noteText, hidden: false, ...(rich.length ? { rich } : {}) });
          }
        }
      } else if (currentSection === '投票与处刑') {
        const ballots = [];
        let executedName = '';
        const collateralVictims = [];
        while (i < rawLines.length) {
          const vl = rawLines[i];
          if (!vl) { i++; continue; }
          if (parseDayHeader(vl) !== null || isSectionHeader(vl)) break;
          if (vl === '投票结果：' || vl === '投票结果:') { i++; continue; }
          const ballotMatch = /^([^→:：]{1,25}?)\s*→\s*([^→:：]{1,25})$/u.exec(vl);
          if (ballotMatch) {
            const voterChar = ensureCharacter(ballotMatch[1].trim(), true);
            const targetChar = ensureCharacter(ballotMatch[2].trim(), true);
            ballots.push({
              voter: voterChar ? voterChar.name : ballotMatch[1].trim(),
              target: targetChar ? targetChar.name : ballotMatch[2].trim(),
            });
            i++;
            continue;
          }
          const directExec = /^(.+?)\s*被(?:村民)?处刑了[。！!]?$/u.exec(vl);
          if (directExec) {
            const execChar = ensureCharacter(directExec[1].trim(), true);
            executedName = execChar ? execChar.name : directExec[1].trim();
            i++;
            continue;
          }
          if (/^系统[:：]\s*(.*)$/u.test(vl)) {
            const inlineSys = vl.replace(/^系统[:：]\s*/u, '').trim();
            const sysText = inlineSys || (rawLines[i + 1] || '').trim();
            if (!inlineSys && i + 1 < rawLines.length) i += 2;
            else i++;
            const execMatch = /^(.+?)\s*被(?:村民)?处刑了[。！!]?$/u.exec(sysText);
            const deadMatch = /^(.+?)\s*不成样子的尸体被发现了[。！!]?$/u.exec(sysText);
            if (execMatch) {
              const execChar = ensureCharacter(execMatch[1].trim(), true);
              executedName = execChar ? execChar.name : execMatch[1].trim();
            } else if (deadMatch) {
              const victimChar = ensureCharacter(deadMatch[1].trim(), true);
              collateralVictims.push({
                name: victimChar ? victimChar.name : deadMatch[1].trim(),
                text: `${victimChar ? victimChar.name : deadMatch[1].trim()} 不成样子的尸体被发现了。`,
              });
            }
            continue;
          }
          break;
        }
        if (ballots.length) {
          const voteClip = insertScene(project, project.clips.at(-1)?.id || '', 'vote');
          voteClip.ballots = ballots;
          if (executedName) voteClip.executionTarget = executedName;
          applyPendingDate(voteClip.id);
          addedClips++;
          voteRounds++;
        }
        if (executedName) {
          const execClip = insertScene(project, project.clips.at(-1)?.id || '', 'execution');
          const execChar = findCharacter(executedName);
          execClip.executionTarget = executedName;
          execClip.wordingOverride = `${executedName} 被处刑了。`;
          if (execChar?.portraitId) execClip.results[0].assetId = execChar.portraitId;
          setPlayerExitState(executedName, execClip.id, 'executed');
          addedClips++;
        }
        for (const victim of collateralVictims) {
          const afterClip = insertScene(project, project.clips.at(-1)?.id || '', 'execution');
          const victimChar = findCharacter(victim.name);
          afterClip.executionTarget = victim.name;
          afterClip.wordingOverride = victim.text;
          if (victimChar?.portraitId) afterClip.results[0].assetId = victimChar.portraitId;
          setPlayerExitState(victim.name, afterClip.id, 'executed');
          addedClips++;
        }
      }
      continue;
    }

    if (/^夜晚\s*[·・]/u.test(currentSection) && !includeNightChannels) {
      i++;
      continue;
    }

    // Handle "系统：" lines in morning/night/result sections
    if (/^系统[:：]\s*(.*)$/u.test(line)) {
      const inlineText = line.replace(/^系统[:：]\s*/u, '').trim();
      const bodyLines = inlineText ? [inlineText] : [];
      i++;
      while (i < rawLines.length) {
        const nextLine = rawLines[i];
        if (!nextLine) { i++; continue; }
        if (parseDayHeader(nextLine) !== null || isSectionHeader(nextLine)) break;
        const colonMatch = /^([^:：]{1,30})[:：]\s*(.*)$/u.exec(nextLine);
        if (colonMatch && (!colonMatch[2] || isKnownSpeakerPrefix(colonMatch[1]))) break;
        bodyLines.push(nextLine);
        i++;
      }
      const sysMessage = bodyLines.join('\n').trim();
      if (!sysMessage) continue;

      if (/第\s*\d+\s*天的白天到来了/u.test(sysMessage)) {
        const dayClip = insertScene(project, project.clips.at(-1)?.id || '', 'day');
        dayClip.title = `第 ${currentDay} 日`;
        dayClip.text = sysMessage;
        applyPendingDate(dayClip.id);
        addedClips++;
        continue;
      }

      const morningVictim = /^(.+?)\s*不成样子的尸体被发现了[。！!]?$/u.exec(sysMessage);
      if (morningVictim) {
        const victimChar = ensureCharacter(morningVictim[1].trim(), true);
        const victimName = victimChar ? victimChar.name : morningVictim[1].trim();
        const deathClip = insertScene(project, project.clips.at(-1)?.id || '', 'execution');
        deathClip.executionTarget = victimName;
        deathClip.wordingOverride = `${victimName} 不成样子的尸体被发现了。`;
        if (victimChar?.portraitId) deathClip.results[0].assetId = victimChar.portraitId;
        applyPendingDate(deathClip.id);
        setPlayerExitState(victimName, deathClip.id, 'killed');
        addedClips++;
        continue;
      }

      if (/第\s*\d+\s*天的夜晚到来了/u.test(sysMessage) || /夜になった/u.test(sysMessage)) {
        const prevClip = project.clips.at(-1);
        if (project.clips.length > previousClipCount && prevClip?.kind === 'scene' && prevClip.sceneType === 'night' && /夜晚到来了/u.test(prevClip.text)) {
          prevClip.text = `${prevClip.text}\n${sysMessage}`;
          prevClip.duration = Math.max(prevClip.duration, 5.5);
          prevClip.results = [{ at: prevClip.duration - 1.5, shot: 'black', text: '' }];
        } else {
          const nightClip = insertScene(project, project.clips.at(-1)?.id || '', 'night');
          nightClip.title = `第 ${currentDay} 夜`;
          nightClip.text = sysMessage;
          nightClip.results = [{ at: 3.5, shot: 'black', text: '' }];
          nightClip.duration = 5;
          applyPendingDate(nightClip.id);
          addedClips++;
        }
        continue;
      }

      if (currentSection === '对局结果' || /^【.+胜利】/u.test(sysMessage)) {
        const endClip = insertScene(project, project.clips.at(-1)?.id || '', 'day');
        const badgeMatch = /^【([^】]+)】\s*(.*)$/su.exec(sysMessage);
        endClip.title = badgeMatch ? badgeMatch[1] : '对局结果';
        endClip.text = badgeMatch ? badgeMatch[2] : sysMessage;
        endClip.duration = 6.5;
        applyPendingDate(endClip.id);
        addedClips++;
        continue;
      }

      // Other system announcements (e.g. wolf attack target in night channel)
      pushSpeechClip(null, sysMessage);
      continue;
    }

    // Speaker line
    const speakerMatch = /^([^:：]{1,30})[:：]\s*(.*)$/u.exec(line);
    if (speakerMatch && (!speakerMatch[2] || isKnownSpeakerPrefix(speakerMatch[1]))) {
      const rawSpeaker = speakerMatch[1].trim();
      const firstLine = speakerMatch[2].trim();
      const bodyLines = firstLine ? [firstLine] : [];
      i++;
      while (i < rawLines.length) {
        const nextLine = rawLines[i];
        if (!nextLine) { i++; continue; }
        if (parseDayHeader(nextLine) !== null || isSectionHeader(nextLine)) break;
        const nextSpeaker = /^([^:：]{1,30})[:：]\s*(.*)$/u.exec(nextLine);
        if (nextSpeaker && (!nextSpeaker[2] || isKnownSpeakerPrefix(nextSpeaker[1]))) break;
        bodyLines.push(nextLine);
        i++;
      }
      if (!bodyLines.length) continue;
      const isNarrator = rawSpeaker === '旁白' || rawSpeaker === '系统';
      const character = isNarrator ? null : ensureCharacter(rawSpeaker, !/[（(].*(?:主持|GM).*[）)]/iu.test(rawSpeaker));
      const segments = splitTurnReplies(bodyLines);
      for (const segment of segments) {
        pushSpeechClip(character, segment.text, segment.reply);
      }
      continue;
    }

    // Fallback continuation or unlabelled line
    const fallbackChar = defaultCharacterId ? project.characters.find(c => c.id === defaultCharacterId) : null;
    pushSpeechClip(fallbackChar, line);
    i++;
  }

  const firstClipId = project.clips[previousClipCount]?.id;
  if (anchorIndex >= 0 && anchorIndex + 1 < previousClipCount) {
    const inserted = project.clips.splice(previousClipCount);
    project.clips.splice(anchorIndex + 1, 0, ...inserted);
  }
  validateProject(project);
  return { addedClips, firstClipId, createdCharacters, voteRounds, replyCount };
}
