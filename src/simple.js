import { frameAt, uid, makeLayer, insertScene, isSceneClip, isLockedStage, tallyVotes, scenePreviewTime, sceneTextAt, scenePresets, setScenePresets, pruneOrganization, clipDuration, timeline, SCRIPT_AUDIO_TRACKS } from './model.js';
import { ensureReplyLayers, fitReplyToFrame, REPLY_FADE } from './replies.js';
import { assetURL, audioSpans } from './render.js';
import { audioRangeLabel, scriptAudioTrack } from './script-audio.js';
import { enableScriptAudioDrag } from './script-audio-rail.js';
import { remapCuePositions } from './speech-edit.js';
import { fontOptions, fontFileInput, setLayerProperty } from './font-controls.js';
import { noteDefinition, noteState, setNoteState, noteGroups, showNoteGroup, moveNoteGroup, fitNewNoteGroup } from './notes.js';
import { PSD_DATE_GROUP, ROSTER_STATES, rosterDefinition, rosterState, rosterAssetId, rosterAliveCount, rosterCountText, isRosterCount, setRosterState } from './roster.js';
import { addVillagePlayer, removeVillagePlayer, isVillageProject, makeVillageNoteBody, setVillageNoteWidth, villageNoteWidth, villageCharacter, VILLAGE_NOTE_LIMITS } from './village-kit.js';
import { openAvatarEditor } from './avatar-editor.js';
import { openScriptImportDialog } from './script-import-dialog.js';
import { openPortraitLibraryDialog } from './preparation.js';
import { openPortraitEditor, openReplyPortraitEditor } from './portrait-editor.js';
import { defaultPortraitExpression, makePortraitExpression, resolvePortrait, setDefaultPortrait } from './portrait-layout.js';
import { richNoteEditor } from './rich-notes.js';
import { scrubField } from './number-field.js';
import { revealEntryStart, revealStillTime, revealTitleStyle, defaultJobColor, newRevealEntry } from './reveal.js';
import { makeOpeningPage, openingDuration, openingStillTime, OPENING_LIMITS, OPENING_ROLE_COLORS } from './opening.js';

const shortText = text => [...text].slice(0, 38).join('').replace(/\s+/g, ' ') || '输入发言…';
const segmentLabel = clip => isSceneClip(clip) ? clip.title || '自定义演出' : shortText(clip.text);
const segmentKind = clip => isSceneClip(clip) ? (flowNames[clip.sceneType] || '自定义演出') : '发言';
const voteSummary = clip => tallyVotes(clip.ballots).counts.map(({ target, votes }) => `${target}　${votes} 票`).join('　·　');
const meaningful = text => /[\p{L}\p{N}]/u.test(text || '');
const sceneElement = layer => layer.sceneText || layer.scenePortrait || layer.nightPart || layer.sceneBackground;
const flowNames = { vote: '投票', execution: '处刑', night: '夜晚结算', day: '白天开始', opening: '开幕说明', reveal: '身份揭晓', custom: '自定义流程' };
const openingPalette = Object.entries(OPENING_ROLE_COLORS).map(([role, color]) => [color, role + '色']);
const railText = text => (text || '').replace(/\s+/g, ' ').trim().slice(0, 112);
const flowLabel = clip => clip.sceneType === 'vote' && clip.sceneStyle !== 'preset'
  ? clip.sceneStyle === 'replay' ? '投票与处刑（旧版）' : '投票（旧版）'
  : flowNames[clip.sceneType] || '自定义流程';

function flowSummary(clip) {
  const details = [];
  if (clip.title && clip.title !== flowNames[clip.sceneType]) details.push(railText(clip.title));
  if (clip.sceneType === 'vote') {
    const votes = tallyVotes(clip.ballots);
    details.push(votes.ballots.length ? `${votes.ballots.length} 人已记票` : '尚未记票');
    if (clip.tieText?.trim()) details.push(clip.tieText.trim());
    if (votes.counts.length) details.push(votes.counts.map(({ target, votes }) => `${target} ${votes}票`).join(' / '));
  } else if (clip.sceneType === 'execution' && clip.sceneStyle === 'preset') {
    details.push(railText(sceneTextAt(clip, 0)));
  } else if (clip.sceneType === 'reveal') {
    details.push(`${clip.revealEntries.length} 人`);
  } else if (clip.opening) {
    details.push(String(clip.opening.pages.length) + ' 页');
  } else {
    const copy = railText((clip.results || []).filter(row => row.shot !== 'black').map(row => row.text).filter(Boolean).join(' · ') || clip.text);
    if (copy) details.push(copy);
  }
  details.push(`${Number(clipDuration(clip).toFixed(2))} 秒`);
  return details.join(' · ');
}

function node(tag, className = '', children = []) {
  const result = document.createElement(tag);
  result.className = className;
  if (typeof children === 'string') result.textContent = children;
  else result.append(...children.filter(Boolean));
  return result;
}

function defaultPortraitChoice(character) {
  return defaultPortraitExpression(character) || character?.expressions.find(item =>
    item.assetId === character.portraitId && !item.framing && item.dx === 0 && item.dy === 0 && item.scale === 1);
}

export function createSimple(ctx) {
  let tab = 'speech', activeId = '', rosterId = '', noteId = '', fontLayerId = '', editing = false, composing = false, playingId, listedId = '';
  const carets = new Map(), cueTargets = new Map(), textFields = new Set(), folds = new Map(), scriptRows = new Map(), scriptSteps = new Map();
  const revealSelections = new Map(), openingSelections = new Map();
  let scriptOrder = [];
  let wasPlaying = false;
  const playhead = node('span', 'script-playhead');
  playhead.setAttribute('aria-hidden', 'true');
  const cancelAudioDrag = enableScriptAudioDrag(ctx, scriptSteps);
  let villageBoxId = 'village-final-note-body';
  let presetDialog = null;
  const project = () => ctx.getProject();
  const selectedClip = () => {
    const p = project(), selection = ctx.getSelection();
    return (selection.type === 'clip' && p.clips.find(c => c.id === selection.ids[0]))
      || p.clips.find(c => c.id === activeId) || frameAt(p, ctx.getTime()).clip || p.clips[0];
  };

  function glyph(name) {
    const span = node('span', 's-icon');
    span.innerHTML = ctx.icon(name, 16);
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  function button(label, action, name = '', className = '') {
    const result = node('button', `s-button ${className}`, [name && glyph(name), node('span', '', label)]);
    result.type = 'button';
    result.addEventListener('click', action);
    return result;
  }

  function iconButton(label, action, name, className = '') {
    const result = button(label, action, name, `s-icon-button ${className}`);
    result.title = label;
    result.setAttribute('aria-label', label);
    return result;
  }

  function field(label, input) {
    const wrapper = node('label', 's-field', [node('span', 's-label', label), input]);
    return input.type === 'number' ? scrubField(wrapper, input) : wrapper;
  }

  function select(options, value, change, key) {
    const result = node('select', 's-input');
    result.dataset.simpleField = key;
    for (const [id, label] of options) {
      const option = node('option', '', label);
      option.value = id;
      result.append(option);
    }
    result.value = value || '';
    result.addEventListener('change', () => change(result.value));
    return result;
  }

  function textArea(value, change, key, rows = 5) {
    const result = node('textarea', 's-input s-text');
    result.dataset.simpleField = key;
    result.value = value;
    result.rows = rows;
    result.maxLength = 20000;
    let previous = value;
    const update = () => {
      if (composing || result.value === previous) return;
      previous = result.value;
      change(result.value, result);
    };
    result.addEventListener('compositionstart', () => { composing = true; });
    result.addEventListener('compositionend', () => { composing = false; update(); });
    result.addEventListener('input', event => { if (!event.isComposing) update(); });
    return result;
  }

  function number(value, min, max, change, key) {
    const result = node('input', 's-input s-number');
    result.type = 'number';
    result.min = String(min); result.max = String(max); result.step = '0.1'; result.value = String(value);
    result.dataset.simpleField = key;
    result.addEventListener('change', () => {
      const value = result.valueAsNumber;
      if (!Number.isFinite(value) || value < min || value > max) {
        result.reportValidity();
        return;
      }
      change(value);
    });
    return result;
  }

  function liveNumber(value, min, max, change, key, scrubStep = 1) {
    const input = number(value, min, max, change, key);
    input.dataset.scrubStep = String(scrubStep);
    input.addEventListener('scrubpreview', () => change(input.valueAsNumber, true));
    input.addEventListener('scrubend', () => ctx.clearNumericPreview?.());
    return input;
  }

  function preview(id, position) {
    activeId = id;
    ctx.previewClip(id, position);
  }

  function commit(label, mutate, { keepInput = false, clipId = '', position } = {}) {
    editing = true;
    let accepted;
    try { accepted = ctx.commit(label, mutate); }
    finally { editing = false; }
    if (accepted === false || !keepInput) render();
    else refreshRows(clipId);
    if (accepted !== false && clipId) preview(clipId, position);
    return accepted;
  }

  function editClip(id, label, mutate, options) {
    const clip = project().clips.find(item => item.id === id);
    const position = options?.position;
    const previous = cueTargets.get(id);
    // Explicit portrait edits also select the segment they are editing. Timing-only
    // edits keep the user's portrait selection and the active input intact.
    const selectSegment = clip && !isSceneClip(clip) && !options?.keepInput &&
      (position === 'start' || Number.isInteger(position));
    if (selectSegment) cueTargets.set(id, position === 'start' ? -1 : position);
    const accepted = commit(label, p => {
      const clip = p.clips.find(item => item.id === id);
      if (clip) mutate(clip, p);
    }, { ...options, clipId: id });
    if (accepted === false && selectSegment) {
      if (previous === undefined) cueTargets.delete(id);
      else cueTargets.set(id, previous);
      render();
    }
    return accepted;
  }

  function choose(id) {
    activeId = id;
    ctx.select('clip', [id]);
    const clip = project().clips.find(item => item.id === id);
    preview(id, clip?.opening ? { seconds: openingStillTime(clip.opening, openingPageIndex(clip)) } : undefined);
  }

  function add(before = false) {
    const current = selectedClip();
    if (current) ctx.select('clip', [current.id]);
    ctx.addClip();
    const created = project().clips.find(c => c.id === ctx.getSelection().ids[0]);
    if (!created || created.id === current?.id) return;
    if (before && current) ctx.reorderClip(-1);
    activeId = created.id;
    preview(created.id);
    ctx.root.querySelector('[data-simple-field="speech-text"]')?.focus();
  }

  function insertPause(id) {
    const clip = project().clips.find(c => c.id === id);
    if (!clip) return;
    const at = [...clip.text.slice(0, carets.get(id) ?? clip.text.length)].length;
    if (clip.cues.some(cue => cue.at === at)) {
      ctx.notify('这里已有停顿。');
      ctx.root.querySelector(`[data-simple-field="pause-${clip.cues.findIndex(c => c.at === at)}"]`)?.focus();
      return;
    }
    const index = clip.cues.filter(cue => cue.at < at).length;
    cueTargets.set(id, index);
    if (editClip(id, '插入停顿', target => {
      target.cues.splice(index, 0, { at, pause: 1, expressionId: '' });
    }, { position: index })) ctx.root.querySelector(`[data-simple-field="pause-${index}"]`)?.focus();
  }

  function autoSplitSentencePauses(id) {
    const clip = project().clips.find(c => c.id === id);
    if (!clip || !clip.text) return;
    const chars = [...clip.text];
    const existing = new Set(clip.cues.map(cue => cue.at));
    const splits = [];
    for (let i = 0; i < chars.length - 1; i++) {
      if (!/[。？！]/u.test(chars[i])) continue;
      let end = i + 1;
      while (end < chars.length && /[。？！…\u201d」』）)】]/u.test(chars[end])) end++;
      if (end >= chars.length || end < 2) { i = end - 1; continue; }
      while (end < chars.length && /[\s]/u.test(chars[end])) end++;
      if (end < chars.length && !existing.has(end) && !splits.includes(end)) splits.push(end);
      i = end - 1;
    }
    if (!splits.length) {
      ctx.notify('句中没有可自动切分的新句尾（或均已设置停顿）。');
      return;
    }
    editClip(id, '按句尾插入停顿', target => {
      for (const at of splits) target.cues.push({ at, pause: 1, expressionId: '' });
      target.cues.sort((a, b) => a.at - b.at);
    }, { position: 'start' });
  }

  function speechSegments(clip) {
    const chars = [...(clip.text || '')];
    const bounds = [0, ...clip.cues.map(cue => cue.at), chars.length];
    return Array.from({ length: clip.cues.length + 1 }, (_, i) => ({
      cueIndex: i - 1,
      label: `第 ${i + 1} 段`,
      text: chars.slice(bounds[i], bounds[i + 1]).join('').replace(/\s+/g, ' ').trim(),
      expressionId: i === 0 ? (clip.expressionId || '') : (clip.cues[i - 1].expressionId || ''),
      pause: i === 0 ? 0 : clip.cues[i - 1].pause,
    }));
  }

  function activeCueIndex(clip) {
    return Math.max(-1, Math.min(clip.cues.length - 1, cueTargets.get(clip.id) ?? -1));
  }

  function segmentExpressionId(clip, cueIndex) {
    let current = clip.expressionId || '';
    for (let i = 0; i <= cueIndex; i++) if (clip.cues[i]?.expressionId) current = clip.cues[i].expressionId;
    return current;
  }

  function previewPortrait(clipId) {
    const p = project(), clip = p.clips.find(item => item.id === clipId);
    if (!clip || isSceneClip(clip) || !clip.cues.length || selectedClip()?.id !== clipId) return undefined;
    const character = p.characters.find(item => item.id === clip.characterId);
    if (!character?.expressions.length) return undefined;
    return { clipId, expressionId: segmentExpressionId(clip, activeCueIndex(clip)) };
  }

  function cueExpression(id, index, value) {
    editClip(id, '更换停顿表情', (clip, p) => {
      if (value === '__default__') {
        const person = p.characters.find(c => c.id === clip.characterId);
        let expression = defaultPortraitChoice(person);
        if (!expression) {
          expression = { id: uid(), name: '默认立绘', assetId: person.portraitId, dx: 0, dy: 0, scale: 1 };
          person.expressions.push(expression);
        }
        value = expression.id;
      }
      clip.cues[index].expressionId = value;
    }, { position: index });
  }

  function editor(clip) {
    const id = clip.id, p = project(), character = p.characters.find(c => c.id === clip.characterId);
    const expressions = (character?.expressions || []).map(e => [e.id, e.name]);
    const assets = new Map(p.assets.map(a => [a.id, a]));
    const segments = speechSegments(clip);
    const activeSeg = activeCueIndex(clip);
    const activeExpressionId = segmentExpressionId(clip, activeSeg);
    const { expression: activeExpression, assetId: activeAssetId } = resolvePortrait(character, activeExpressionId);
    const defaultChoice = defaultPortraitChoice(character);
    const defaultCard = character?.portraitId ? defaultChoice || { id: '__default__', name: '默认立绘', assetId: character.portraitId } : null;
    const portraitCards = (character?.expressions || []).filter(item => item !== defaultChoice);
    if (defaultCard) portraitCards.unshift(defaultCard);
    const assetSrc = assetId => {
      const asset = assets.get(assetId);
      if (!asset) return '';
      try { return assetURL(asset.src); } catch { return ''; }
    };
    const text = textArea(clip.text, (value, input) => {
      carets.set(id, input.selectionStart);
      editClip(id, '编辑发言', target => {
        target.cues = remapCuePositions(target.text, value, target.cues);
        target.text = value;
      }, { keepInput: true });
    }, 'speech-text', 6);
    text.placeholder = '输入这句发言…';
    for (const event of ['select', 'keyup', 'click', 'blur']) {
      text.addEventListener(event, () => { carets.set(id, text.selectionStart); });
    }
    const exprStrip = portraitCards.length && (clip.cues.length || portraitCards.length > 1) ? (() => {
      const stripChildren = [];
      if (clip.cues.length > 0) {
        const segBar = node('div', 's-seg-bar');
        segBar.setAttribute('role', 'tablist');
        segBar.setAttribute('aria-label', '选择要指定立绘的停顿分段');
        for (const seg of segments) {
          const isCurrent = seg.cueIndex === activeSeg;
          const pill = node('button', `s-seg-pill${isCurrent ? ' is-active' : ''}`);
          pill.type = 'button';
          pill.dataset.segTarget = String(seg.cueIndex);
          pill.setAttribute('role', 'tab');
          pill.setAttribute('aria-selected', String(isCurrent));
          const { assetId } = resolvePortrait(character, segmentExpressionId(clip, seg.cueIndex));
          const thumbSrc = assetSrc(assetId);
          if (thumbSrc) {
            const thumb = node('img', 's-seg-thumb');
            thumb.src = thumbSrc; thumb.alt = ''; thumb.loading = 'lazy';
            pill.append(thumb);
          }
          const snippet = seg.text ? [...seg.text].slice(0, 8).join('') + ([...seg.text].length > 8 ? '…' : '') : '（空）';
          pill.append(node('span', 's-seg-meta', [
            node('strong', '', seg.label),
            node('small', '', snippet),
          ]));
          pill.addEventListener('click', () => {
            cueTargets.set(id, seg.cueIndex);
            preview(id, seg.cueIndex < 0 ? 'start' : seg.cueIndex);
            render();
          });
          segBar.append(pill);
        }
        const activeLabel = segments.find(s => s.cueIndex === activeSeg)?.label || '第 1 段';
        const portraitName = activeExpression?.name || assets.get(activeAssetId)?.name || '未指定立绘';
        const keepsPrevious = activeSeg >= 0 && !clip.cues[activeSeg].expressionId;
        const inherit = button('保持上段', () => {
          if (activeSeg >= 0 && !keepsPrevious) cueExpression(id, activeSeg, '');
        }, '', `s-pause-pick${keepsPrevious ? ' is-active' : ''}`);
        inherit.disabled = activeSeg < 0;
        inherit.setAttribute('aria-pressed', String(keepsPrevious));
        stripChildren.push(
          node('div', 's-expr-strip-head', [
            node('span', '', `${activeLabel} · ${portraitName}`),
            inherit,
          ]),
          segBar,
        );
      }
      const grid = node('div', 's-expr-grid');
      grid.dataset.clipId = id;
      grid.setAttribute('role', 'listbox');
      grid.setAttribute('aria-label', '可选立绘');
      const selectedCard = activeExpression?.id || defaultCard?.id;
      for (const { id: exprId, name: exprName, assetId } of portraitCards) {
        const active = selectedCard === exprId;
        const card = node('div', `s-expr-card${active ? ' is-active' : ''}`);
        card.setAttribute('role', 'option');
        card.setAttribute('aria-selected', String(active));
        card.tabIndex = 0;
        card.title = exprName;
        const src = assetSrc(assetId);
        if (src) {
          const img = node('img');
          img.src = src; img.alt = ''; img.loading = 'lazy';
          card.append(img);
        }
        card.append(node('span', '', exprName));
        const pick = () => {
          if (activeSeg < 0) editClip(id, '更换表情', target => { target.expressionId = exprId === '__default__' ? '' : exprId; }, { position: 'start' });
          else cueExpression(id, activeSeg, exprId);
        };
        card.addEventListener('click', pick);
        card.addEventListener('keydown', e => {
          if (e.key === 'Enter' || (e.key === ' ' && card.matches(':focus-visible'))) {
            e.preventDefault();
            e.stopPropagation();
            pick();
          }
        });
        grid.append(card);
      }
      stripChildren.push(grid);
      return node('div', 's-expr-strip', stripChildren);
    })() : null;
    const content = node('div', 's-editor', [
      node('div', 's-speaker-fields', [
        field('发言者', select([['', '旁白'], ...p.characters.map(c => [c.id, c.name])], clip.characterId, value => editClip(id, '更换发言者', target => {
          target.characterId = value; target.expressionId = ''; target.cues.forEach(c => { c.expressionId = ''; });
        }), 'speaker')),
        expressions.length && field('开头表情', select([['', '默认立绘'], ...expressions], clip.expressionId, value => editClip(id, '更换表情', target => { target.expressionId = value; }, { position: 'start' }), 'expression')),
      ]),
      exprStrip,
      field('台词', text),
      node('p', 's-guidance', '把光标放在要停的字后插入停顿，或按句尾自动切分；每个停顿后的分段都可单独指定立绘。'),
      node('div', 's-pause-actions', [
        button('插入停顿', () => insertPause(id), 'pause', 's-pause-add'),
        button('按句尾插停顿', () => autoSplitSentencePauses(id), 'pause', 's-pause-auto'),
      ]),
    ]);
    const cues = node('div', 's-pauses');
    clip.cues.forEach((cue, index) => {
      const seg = segments[index + 1];
      const context = node('p', 's-pause-context');
      context.dataset.cueContext = String(index);
      context.textContent = pauseContext(clip, cue);
      const focusSeg = character && expressions.length ? button(activeSeg === index ? `正在选第 ${index + 2} 段立绘` : `选第 ${index + 2} 段立绘`, () => {
        cueTargets.set(id, index);
        preview(id, index);
        render();
      }, '', `s-pause-pick${activeSeg === index ? ' is-active' : ''}`) : null;
      const heading = node('div', 's-pause-heading', [
        node('span', 's-pause-badge', `第 ${index + 2} 段`),
        context,
        focusSeg,
        iconButton('删除停顿', () => editClip(id, '删除停顿', target => {
          target.cues.splice(index, 1);
          if ((cueTargets.get(id) ?? -1) >= target.cues.length) cueTargets.set(id, target.cues.length - 1);
        }), 'x'),
      ]);
      const segPreview = seg?.text ? node('p', 's-pause-seg-text', `本段台词：${seg.text}`) : null;
      const controls = node('div', 's-pause-controls', [
        field('停顿 / 秒', number(cue.pause, 0, 600, value => editClip(id, '调整停顿', target => { target.cues[index].pause = value; }, { keepInput: true, position: index }), `pause-${index}`)),
        expressions.length || character?.portraitId ? field(`第 ${index + 2} 段立绘`, select([
          ['', '保持上段'], ...(character?.portraitId ? [['__default__', '默认立绘']] : []), ...expressions,
        ], cue.expressionId, value => cueExpression(id, index, value), `cue-expression-${index}`)) : null,
      ]);
      cues.append(node('div', `s-pause${activeSeg === index ? ' is-active' : ''}`, [heading, segPreview, controls]));
    });
    content.append(cues);
    const timing = node('details', 's-timing', [node('summary', '', '语速与句尾'), node('div', 's-timing-fields', [
      field('每秒字数', number(clip.rate, 0.1, 200, value => editClip(id, '调整语速', target => { target.rate = value; }, { keepInput: true }), 'rate')),
      field('句尾停留 / 秒', number(clip.hold, 0, 600, value => editClip(id, '调整句尾', target => { target.hold = value; }, { keepInput: true }), 'hold')),
    ])]);
    content.append(node('div', 's-write-actions', [button('预览本句', () => { preview(id, 'start'); void ctx.play?.(); }, 'play', 's-preview-speech'),
      button('接下一句', () => add(), 'plus', 's-add s-next-speech')]), replyEditor(clip), timing);
    if (isVillageProject(p) && character) content.append(
      node('details', 's-speech-expressions', [
        node('summary', '', '立绘与表情图片'),
        button('调整人物立绘…', () => openPortraitEditor(ctx, character.id, activeExpressionId)),
        button('从内置立绘库选择…', () => void openPortraitLibraryDialog(ctx, character.id), 'folder'),
        localImage('导入后可在表情列表重复使用', character.portraitId, assetId => editClip(id, '添加人物表情', (item, target) => {
          const person = target.characters.find(candidate => candidate.id === item.characterId);
          if (!person) return;
          const expression = makePortraitExpression(target, assetId);
          person.expressions.push(expression); item.expressionId = expression.id;
          if (!person.portraitId) { person.portraitId = assetId; person.defaultExpressionId = expression.id; }
        }, { position: 'start' }), 'village-expression-file'),
      ]));
    return content;
  }

  function replyEditor(clip) {
    const update = (key, value) => editClip(clip.id, '编辑回复引用', (target, p) => {
      target.reply ||= { speaker: '', text: '', portraitId: '' };
      target.reply[key] = value;
      ensureReplyLayers(p);
    }, { keepInput: key !== 'portraitId' });
    const speaker = textArea(clip.reply?.speaker || '', value => update('speaker', value), 'reply-speaker', 1);
    speaker.maxLength = 200;
    speaker.placeholder = '被引用的人（可空）';
    const adjust = button('调整引用立绘…', () => openReplyPortraitEditor(ctx, clip.id));
    adjust.disabled = !clip.reply?.portraitId;
    const fades = ['fadeIn', 'fadeOut'].map(key => {
      const input = number(clip.reply?.[key] ?? REPLY_FADE[key], 0, 10, value => update(key, value), `reply-${key}`);
      input.step = '0.05';
      return field(key === 'fadeIn' ? '渐入 / 秒' : '渐出 / 秒', input);
    });
    const details = node('details', 's-reply', [node('summary', '', '回复引用'),
      field('名称（可空）', speaker),
      field('引文', textArea(clip.reply?.text || '', value => update('text', value), 'reply-text', 3)),
      imageChoice('立绘（可空）', clip.reply?.portraitId || '', value => update('portraitId', value), 'reply-portrait', '不显示立绘'),
      adjust,
      node('div', 's-timing-fields', fades),
      button('从本句播放', () => { preview(clip.id, 'start'); void ctx.play?.(); }, 'play'),
      button('套用 PSD 位置（整局）', () => editClip(clip.id, '套用引用 PSD 位置', (_clip, p) => fitReplyToFrame(p)), 'layout'),
      button('清除回复', () => editClip(clip.id, '清除回复引用', target => { delete target.reply; }), 'x'),
    ]);
    if (project().layers.some(layer => layer.replyText) && !project().layers.some(layer => layer.replyPart)) {
      details.append(button('套用模板引用卡', () => editClip(clip.id, '套用模板引用卡', (_clip, p) => ensureReplyLayers(p)), 'layout'));
    }
    details.append(node('p', 's-font-note', '渐入、渐出让整张引用卡片一同变化，只作用于本句；填 0 可关闭。卡片位置和样式可在「布景」调整。'));
    return details;
  }

  function closeTransitionPresets() {
    presetDialog?.remove();
    presetDialog = null;
  }

  function openTransitionPresets() {
    closeTransitionPresets();
    ctx.pause?.();
    const session = ctx.getSession?.();
    let draft = structuredClone(scenePresets(project()));
    const dialog = presetDialog = node('dialog', 'p-dialog s-sidebar s-transition-dialog');
    dialog.setAttribute('aria-label', '流程预设');
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeTransitionPresets(); });
    const checkbox = (label, value, change, key) => {
      const input = node('input');
      input.type = 'checkbox'; input.checked = value; input.dataset.simpleField = key;
      input.addEventListener('change', () => change(input.checked));
      return node('label', 's-preset-check', [input, node('span', '', label)]);
    };
    function draw() {
      const form = node('form', 's-transition-form');
      form.addEventListener('submit', event => event.preventDefault());
      const duration = (type, key, label, min = 0.1) => {
        const input = number(draft[type][key], min, 43200, value => { draft[type][key] = value; }, `preset-${type}-${key}`);
        input.step = 'any';
        input.dataset.scrubStep = '0.1';
        return field(label, input);
      };
      const copy = (type, key, label, rows = 2) => {
        const input = textArea(draft[type][key], value => { draft[type][key] = value; }, `preset-${type}-${key}`, rows);
        if (key === 'title') input.maxLength = 200;
        if (key === 'wording') input.maxLength = 19800;
        return field(label, input);
      };
      const vote = node('section', 's-preset-section', [node('h3', '', '投票'),
        node('div', 's-preset-grid', [duration('vote', 'promptDuration', '提示停留 / 秒'), duration('vote', 'tallyDuration', '票表停留 / 秒')]),
        copy('vote', 'prompt', '开场提示'), copy('vote', 'title', '票表标题', 1)]);
      const execution = node('section', 's-preset-section', [node('h3', '', '处刑'),
        node('div', 's-preset-grid', [duration('execution', 'duration', '公布停留 / 秒'), duration('execution', 'blackoutDuration', '黑场停留 / 秒', 0)]),
        copy('execution', 'wording', '默认公布文字（可在每个处刑段自由修改）')]);
      form.append(node('p', 's-guidance', '投票和处刑统一设置文字与时间。四种标准流程固定为黑底居中文字和淡入淡出。'), vote, execution);
      let saveDefault = false;
      if (ctx.writeDefaultPresets) form.append(checkbox('同时设为本机新工程默认', false, value => { saveDefault = value; }, 'preset-machine-default'));
      const actions = node('div', 's-preset-actions');
      const defaults = ctx.readDefaultPresets?.();
      if (defaults) actions.append(button('载入本机默认', () => { draft = structuredClone(defaults); draw(); }));
      actions.append(button('取消', closeTransitionPresets), button('保存设置', () => {
        if (form.reportValidity?.() === false) return;
        if (session !== ctx.getSession?.()) { closeTransitionPresets(); return; }
        const selected = selectedClip();
        if (commit('修改流程预设', p => setScenePresets(p, draft)) === false) return;
        if (selected) preview(selected.id);
        let saved = true;
        if (saveDefault) {
          try { saved = ctx.writeDefaultPresets(scenePresets(project())) !== false; }
          catch { saved = false; }
        }
        closeTransitionPresets();
        ctx.notify(saved ? '流程预设已保存。' : '工程预设已保存，本机默认未写入。');
      }, '', 's-preset-save'));
      form.append(actions);
      dialog.replaceChildren(node('div', 'p-dialog-header', [node('h2', '', '流程预设'), iconButton('关闭流程预设', closeTransitionPresets, 'x')]), form);
    }
    draw();
    document.body.append(dialog);
    dialog.showModal();
  }

  function appendBallots(votes, clip, edit) {
    const id = clip.id;
    if (project().layers.some(layer => rosterState(project(), layer, id) === 'alive' && layer.name.trim())) {
      votes.append(button('带入存活玩家', () => edit('带入存活玩家', (item, p) => {
        const names = new Set((item.ballots || []).map(ballot => ballot.voter.trim()));
        for (const layer of p.layers) {
          const name = layer.name.trim();
          if (name && rosterState(p, layer, id) === 'alive' && !names.has(name)) {
            (item.ballots ||= []).push({ voter: name, target: '' });
            names.add(name);
          }
        }
      }), 'users'));
    }
    (clip.ballots || []).forEach((ballot, i) => {
      const inputs = [['voter', '投票人'], ['target', '投给']].map(([key, label]) => {
        if (isVillageProject(project())) {
          const names = [...new Set([...project().layers.filter(layer => layer.roster).map(layer => layer.name), ballot[key]].filter(Boolean))];
          return field(label, select([['', '请选择…'], ...names.map(name => [name, name])], ballot[key], value => edit('修改选票', item => { item.ballots[i][key] = value; }, false, clip.tallyAt), 'ballot-' + key + '-' + i));
        }
        const input = textArea(ballot[key], value => edit('修改选票', item => { item.ballots[i][key] = value; }, true, clip.tallyAt), 'ballot-' + key + '-' + i, 1);
        input.maxLength = 200;
        return field(label, input);
      });
      votes.append(node('div', 's-ballot-row', [...inputs,
        iconButton('删除第 ' + (i + 1) + ' 张票', () => edit('删除选票', item => item.ballots.splice(i, 1)), 'trash')]));
    });
    votes.append(button('加一张票', () => edit('添加选票', item => { (item.ballots ||= []).push({ voter: '', target: '' }); }), 'plus'),
      node('output', 's-vote-total', voteSummary(clip)),
      node('p', 's-font-note', '同一人记了多次时，只计最后一张填完整的票。'));
  }

  function presetSceneEditor(clip) {
    const id = clip.id, vote = clip.sceneType === 'vote', p = project();
    const still = at => ({ seconds: scenePreviewTime(clip, at) });
    const edit = (label, mutate, keepInput = false, at = vote ? clip.tallyAt : 0) => editClip(id, label, mutate, { keepInput, position: still(at) });
    const content = node('div', 's-editor s-scene-editor s-preset-scene');
    if (vote) {
      const votes = node('section', 's-ballots', [node('h3', '', '逐人记票')]);
      appendBallots(votes, clip, edit);
      content.append(votes);
      const highlight = textArea(clip.executionTarget || '', value => edit('标红投票行', item => {
        item.executionTarget = value;
        if (value.trim()) delete item.tieText;
      }, true), 'execution-target', 1);
      highlight.maxLength = 200;
      const tieInput = textArea(clip.tieText || '', value => edit('设置平票提示', item => {
        if (value.trim()) { item.tieText = value; item.executionTarget = ''; }
        else delete item.tieText;
      }, true), 'vote-tie-text', 1);
      tieInput.maxLength = 200;
      tieInput.placeholder = '平票时填写，如：1次平票（留空表示正常处刑）';
      const clipIndex = p.clips.findIndex(item => item.id === id);
      let priorTies = 0;
      for (let i = clipIndex - 1; i >= 0; i--) {
        const prev = p.clips[i];
        if (isSceneClip(prev) && prev.sceneType === 'vote') priorTies++;
        else break;
      }
      const tieNumber = priorTies + 1;
      const voteActions = node('div', 's-pause-actions', [
        button(`标记为 ${tieNumber}次平票`, () => edit('标记平票', item => {
          item.tieText = `${tieNumber}次平票`;
          item.executionTarget = '';
        }), '', 's-vote-tie-btn'),
        button('再加一轮投票', () => {
          let nextClipId = '';
          const ok = commit('添加平票重投', target => {
            const current = target.clips.find(item => item.id === id);
            if (!current) return;
            if (!current.tieText?.trim() && !current.executionTarget?.trim()) current.tieText = `${tieNumber}次平票`;
            const nextVote = insertScene(target, id, 'vote');
            nextVote.title = `${current.title || '投票结果'}（重投）`;
            nextVote.ballots = (current.ballots || []).map(b => ({ voter: b.voter, target: '' }));
            nextClipId = nextVote.id;
          });
          if (ok !== false && nextClipId) choose(nextClipId);
        }, 'plus'),
      ]);
      content.append(
        field('被处刑者（投票动画中由白转红，可留空）', highlight),
        field('平票提示（可选，显示在票表下方）', tieInput),
        voteActions,
        button('预览计票动画', () => preview(id, still(clip.tallyAt)), 'play'),
      );
    } else {
      const currentPortraitId = clip.results?.[0]?.assetId || '';
      const wordingValue = clip.wordingOverride ?? (clip.results?.[0]?.text || '');
      const wording = textArea(wordingValue, value => edit('修改本段公布文字', item => {
        if (value) item.wordingOverride = value;
        else delete item.wordingOverride;
      }, true), 'execution-wording', 2);
      wording.maxLength = 19800;
      wording.placeholder = '自由填写公布文字，例如：射命丸文 被处刑了。';
      const portraitChoices = [['', '不显示立绘（纯文字）']];
      const seenAssetIds = new Set();
      for (const person of p.characters) {
        if (person.portraitId && !seenAssetIds.has(person.portraitId)) {
          seenAssetIds.add(person.portraitId);
          portraitChoices.push([person.portraitId, `${person.name} · 默认立绘`]);
        }
        for (const expr of person.expressions || []) {
          if (expr.assetId && !seenAssetIds.has(expr.assetId)) {
            seenAssetIds.add(expr.assetId);
            portraitChoices.push([expr.assetId, `${person.name} · ${expr.name}`]);
          }
        }
      }
      for (const asset of p.assets) {
        if (asset.type === 'image' && !seenAssetIds.has(asset.id)) {
          seenAssetIds.add(asset.id);
          portraitChoices.push([asset.id, asset.name]);
        }
      }
      if (currentPortraitId && !seenAssetIds.has(currentPortraitId)) portraitChoices.push([currentPortraitId, '当前已选图片']);
      const name = textArea(clip.executionTarget || '', value => edit('修改关联人物姓名', item => { item.executionTarget = value; }, true), 'execution-name', 1);
      name.maxLength = 200;
      content.append(
        field('快捷填入人物（自动填入文字与灰阶立绘）', select([['', '选择角色…'], ...p.characters.map(person => [person.id, person.name])], '', value => {
          if (!value) return;
          edit('选择处刑人物', (item, target) => {
            const person = target.characters.find(candidate => candidate.id === value);
            if (!person) return;
            item.executionTarget = person.name;
            if (!item.wordingOverride) item.wordingOverride = `${person.name} 被处刑了。`;
            if (person.portraitId && item.results?.[0]) item.results[0].assetId = person.portraitId;
          });
        }, 'execution-character')),
        field('公布文字（自由编写，位于画面上方）', wording),
        field('死亡立绘（灰阶显示，贴合画面底部）', select(portraitChoices, currentPortraitId, value => edit('更换处刑灰阶立绘', item => {
          if (!item.results?.length) item.results = [{ at: 0, text: '' }];
          if (value) item.results[0].assetId = value;
          else delete item.results[0].assetId;
        }), 'execution-portrait')),
        field('关联生存表姓名（用于同步退场状态）', name),
        button('预览处刑', () => preview(id, still(0)), 'play'),
      );
      if (isVillageProject(p)) {
        const matches = p.layers.filter(layer => layer.roster && layer.name === clip.executionTarget);
        if (matches.length === 1) content.append(button('在生存表标记为白天退场', () => {
          const targetName = project().clips.find(item => item.id === id)?.executionTarget;
          const current = project().layers.filter(layer => layer.roster && layer.name === targetName);
          if (current.length !== 1) { ctx.notify('请先选择唯一对应的玩家，再同步退场。'); return; }
          commit('同步处刑状态', target => setRosterState(target, target.layers.find(layer => layer.id === current[0].id), id, 'executed'), { clipId: id });
        }, 'users'));
      }
    }
    content.append(node('p', 's-font-note', vote ? '黑底居中票表；被处刑者行将在公布中途由白转红。平票时填写「x次平票」并可再加一轮投票。' : '黑底白字位于上方，灰阶立绘贴合底部；公布文字完全由作者自由编写。'));
    if (!vote) content.append(button('夜间讨论…', () => ctx.addNightDiscussion?.(id), 'night'));
    content.append(button('接下一句', () => add(), 'plus', 's-add s-next-speech'));
    return content;
  }

  function revealEditor(clip) {
    const p = project(), id = clip.id, list = clip.revealEntries;
    const characters = new Map(p.characters.map(person => [person.id, person]));
    const rowLabel = row => characters.get(row.characterId)?.name || '未命名';
    const current = Math.max(0, Math.min(list.length - 1, revealSelections.get(id) ?? 0));
    const currentRow = list[current];
    const changeIndex = index => { revealSelections.set(id, index); render(); preview(id, { seconds: revealStillTime(index) }); };
    const changeRows = (label, index, mutate) => {
      const next = structuredClone(list);
      mutate(next);
      revealSelections.set(id, index);
      editClip(id, label, item => { item.revealEntries = next; item.duration = clipDuration(item); }, { position: next.length ? { seconds: revealStillTime(index) } : undefined });
    };
    const edit = (fieldName, value, keepInput = true) => editClip(id, '修改揭晓内容', item => {
      const row = item.revealEntries[current];
      if (value === undefined) delete row[fieldName];
      else row[fieldName] = value;
    }, { keepInput, position: { seconds: revealStillTime(current) } });
    const area = (label, fieldName, rows, hint) => {
      const input = textArea(currentRow[fieldName], value => edit(fieldName, value), `reveal-${fieldName}`, rows);
      input.maxLength = 200; input.placeholder = hint;
      return field(label, input);
    };
    const move = (from, to) => {
      if (from === to || !list[from] || !list[to]) return;
      changeRows('调整公布顺序', to, rows => { rows.splice(to, 0, rows.splice(from, 1)[0]); });
    };
    const editor = node('div', 's-editor s-scene-editor');
    const titleStyle = revealTitleStyle(p, clip), titlePreview = { seconds: scenePreviewTime(clip) };
    const editTitle = (key, value) => editClip(id, '调整役职公布标题', target => {
      target.revealTitleStyle = { ...target.revealTitleStyle, [key]: value };
    }, { position: titlePreview });
    const titleColor = node('input', 's-input s-job-color');
    titleColor.type = /^#[\da-f]{6}$/i.test(titleStyle.color) ? 'color' : 'text';
    titleColor.value = titleStyle.color;
    titleColor.dataset.simpleField = 'reveal-title-color';
    titleColor.addEventListener('change', () => editTitle('color', titleColor.value));
    editor.append(node('fieldset', 's-reveal-title', [node('legend', '', '役职公布标题'),
      field('字体', select(fontOptions(p), titleStyle.fontFamily, value => editTitle('fontFamily', value), 'reveal-title-font')),
      node('div', 'note-geometry-grid', [
        field('字号 / px', number(titleStyle.fontSize, 6, 600, value => editTitle('fontSize', value), 'reveal-title-font-size')),
        field('颜色', titleColor),
      ]),
      button('预览标题', () => preview(id, titlePreview), 'monitor'),
    ]));
    const recorded = new Set(list.map(row => row.characterId));
    const missing = p.characters.filter(person => !recorded.has(person.id));
    const rosterOrder = p.layers.flatMap(layer => layer.roster?.characterId ? [layer.roster.characterId] : []);
    const candidates = [...new Set([...rosterOrder, ...missing.map(person => person.id)])].filter(id => characters.has(id) && !recorded.has(id));
    const useRoster = button('带入本局名单', () => changeRows('带入揭晓名单', current, rows => rows.push(...candidates.map(newRevealEntry))), 'users');
    useRoster.disabled = !candidates.length;
    editor.append(useRoster);
    if (missing.length) editor.append(field('添加角色', select([['', '选择角色…'], ...missing.map(person => [person.id, person.name])], '', person => {
      if (person) changeRows('添加揭晓角色', list.length, rows => rows.push(newRevealEntry(person)));
    }, 'reveal-add-character')));
    if (!p.characters.length) editor.append(node('p', 's-guidance', '在「玩家」添加角色后即可填写揭晓内容。'));
    if (!currentRow) return editor;
    editor.append(field('当前角色', select(list.map((row, index) => [String(index), rowLabel(row)]), String(current), value => changeIndex(Number(value)), 'reveal-current')));
    const up = button('上移', () => move(current, current - 1), 'arrow-up'); up.disabled = current === 0;
    const down = button('下移', () => move(current, current + 1), 'arrow-down'); down.disabled = current === list.length - 1;
    const remove = button('移出揭晓', () => changeRows('移出揭晓人物', Math.max(0, Math.min(current, list.length - 2)), rows => rows.splice(current, 1)), 'trash');
    editor.append(node('div', 's-pause-actions', [up, down, remove]));
    if (list.length > 1) {
      const order = node('details', 's-reveal-order', [node('summary', '', '拖动调整出场顺序')]);
      for (const [index, row] of list.entries()) {
        const entry = button(rowLabel(row), () => changeIndex(index), 'grip');
        entry.draggable = true;
        entry.addEventListener('dragstart', event => event.dataTransfer?.setData('application/x-jinrou-reveal', `${id}:${index}`));
        entry.addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('application/x-jinrou-reveal')) event.preventDefault(); });
        entry.addEventListener('drop', event => {
          const payload = event.dataTransfer?.getData('application/x-jinrou-reveal') || '';
          if (!payload.startsWith(`${id}:`)) return;
          event.preventDefault(); move(Number(payload.slice(id.length + 1)), index);
        });
        order.append(entry);
      }
      editor.append(order);
    }
    editor.append(button('从这一位播放', () => {
      const start = timeline(project()).find(span => span.clip.id === id)?.start ?? 0;
      ctx.seek?.(start + revealEntryStart(current));
      ctx.play?.();
    }, 'play'));
    const person = characters.get(currentRow.characterId);
    const color = node('input', 's-input s-job-color'); color.type = 'color';
    color.value = /^#[\da-f]{6}$/i.test(currentRow.color || '') ? currentRow.color : defaultJobColor(currentRow.job);
    color.addEventListener('change', () => edit('color', color.value, false));
    const automatic = button('恢复职业默认色', () => edit('color', undefined, false), 'undo'); automatic.disabled = !currentRow.color;
    editor.append(area('真实职业', 'job', 1, '例如 人狼'), field('职业颜色', color), automatic,
      area('结局', 'result', 2, '于第二天夜晚被咬杀 / 于最终日存活'), area('中之人', 'credit', 1, '留空时隐藏署名'));
    const choices = new Map((person?.expressions || []).map(item => [item.assetId, item.name]));
    if (currentRow.portraitId && !choices.has(currentRow.portraitId)) {
      choices.set(currentRow.portraitId, p.assets.find(asset => asset.id === currentRow.portraitId)?.name || '已选立绘');
    }
    const framing = currentRow.framing || { dx: 0, dy: 0, scale: 1 };
    const offset = (label, key, min, max, multiplier = 1) => field(label, number(framing[key] * multiplier, min, max,
      value => edit('framing', { ...framing, [key]: value / multiplier }, false), `reveal-${key}`));
    editor.append(field('片尾立绘', select([['default', '默认立绘'], ['none', '仅文字'], ...choices],
      currentRow.portraitId === undefined ? 'default' : currentRow.portraitId || 'none', value => edit('portraitId', value === 'default' ? undefined : value === 'none' ? '' : value, false), 'reveal-portrait')),
      node('div', 's-preset-grid', [offset('左右 / px', 'dx', -1000, 1000), offset('上下 / px', 'dy', -1000, 1000), offset('缩放 / %', 'scale', 25, 400, 100)]));
    return editor;
  }

  function openingPageIndex(clip) {
    return Math.max(0, clip.opening.pages.findIndex(page => page.id === openingSelections.get(clip.id)?.pageId));
  }

  function openingEditor(clip) {
    const id = clip.id, p = project(), opening = clip.opening;
    const { pages, background, panel } = opening;
    const pageIndex = openingPageIndex(clip), page = pages[pageIndex];
    const state = openingSelections.get(id);
    const text = page.boxes.find(box => box.id === state?.boxId) || page.boxes[0];
    const still = openingStillTime(opening, pageIndex);
    const choosePage = next => {
      openingSelections.set(id, { pageId: pages[next].id });
      render();
      preview(id, { seconds: openingStillTime(opening, next) });
    };
    const save = (label, change, { keepInput = false, live = false, seconds = still } = {}) => {
      const apply = item => {
        change(item.opening);
        item.duration = openingDuration(item.opening);
      };
      if (live) return ctx.previewNumeric?.(target => apply(target.clips.find(item => item.id === id)));
      return editClip(id, label, apply, { keepInput, position: { seconds } });
    };
    const editBox = (label, key, value, options) => save(label, draft => {
      const box = draft.pages.find(item => item.id === page.id).boxes.find(item => item.id === text.id);
      box[key] = value;
    }, options);
    const editArtwork = (section, key, value, live) => save('调整开幕画面', draft => {
      draft[section][key] = value;
    }, { live });
    const changePages = (label, nextPages, selected) => {
      openingSelections.set(id, { pageId: nextPages[selected].id });
      if (save(label, draft => { draft.pages = nextPages; }, { seconds: openingStillTime({ pages: nextPages }, selected) }) === false) {
        openingSelections.set(id, state);
        render();
      }
    };
    const move = offset => {
      const next = [...pages];
      next.splice(pageIndex + offset, 0, next.splice(pageIndex, 1)[0]);
      changePages('调整开幕页顺序', next, pageIndex + offset);
    };
    const numeric = (label, key, current, min, max, update, multiplier = 1) => field(label,
      liveNumber(current * multiplier, min, max, (value, live) => update(value / multiplier, live), 'opening-' + key));
    const colorField = (label, key, current, update) => {
      const input = node('input', 's-input');
      input.type = /^#[\da-f]{6}$/i.test(current) ? 'color' : 'text';
      input.dataset.simpleField = 'opening-' + key;
      input.value = current;
      input.addEventListener('change', () => update(input.value));
      return field(label, input);
    };
    const geometry = (key, box, update) => node('div', 'note-geometry-grid',
      [['横向 / px', 'x', -32768], ['纵向 / px', 'y', -32768], ['宽 / px', 'w', 1], ['高 / px', 'h', 1]].map(([label, prop, min]) =>
        numeric(label, key + '-' + prop, box[prop], min, 32768, (value, live) => update(prop, value, live))));
    const limitButton = (label, action, icon, disabled) => {
      const control = button(label, action, icon);
      control.disabled = disabled;
      return control;
    };
    const durationInput = number(page.duration, OPENING_LIMITS.minSeconds, OPENING_LIMITS.maxSeconds, value => {
      save('修改开幕页时长', draft => { draft.pages.find(item => item.id === page.id).duration = value; });
    }, 'opening-page-duration');
    durationInput.step = '0.01';
    const title = item => railText(item.boxes[0].text.split('\n', 1)[0]).slice(0, 20);
    const writer = richNoteEditor(text, 'opening-text', patch => save('修改开幕文字', draft => {
      const box = draft.pages.find(item => item.id === page.id).boxes.find(item => item.id === text.id);
      box.text = patch.text;
      if (patch.rich?.length) box.rich = patch.rich;
      else delete box.rich;
    }, { keepInput: true }), {
      layer: text, fonts: fontOptions(p), label: '开幕文字', palette: openingPalette, initialColor: OPENING_ROLE_COLORS.人狼,
      onComposition: value => { composing = value; },
      loadFamily: ctx.textFamily && (fontFamily => ctx.textFamily(p, { fontFamily, fontWeight: text.fontWeight })),
    });
    writer.classList.add('s-opening-rich');
    const editor = node('div', 's-editor s-scene-editor', [
      node('div', 's-preset-grid', [
        field('开幕页', select(pages.map((item, index) => [String(index), '第 ' + (index + 1) + ' 页' + (title(item) ? ' · ' + title(item) : '')]),
          String(pageIndex), value => choosePage(Number(value)), 'opening-page')),
        field('本页时长 / 秒', durationInput),
      ]),
      node('div', 's-pause-actions', [
        limitButton('新增页', () => changePages('新增开幕页', [...pages, makeOpeningPage(p)], pages.length), 'plus', pages.length >= OPENING_LIMITS.pages),
        limitButton('上移', () => move(-1), 'arrow-up', pageIndex === 0),
        limitButton('下移', () => move(1), 'arrow-down', pageIndex === pages.length - 1),
        limitButton('移除页', () => changePages('移除开幕页', pages.filter(item => item !== page), Math.min(pageIndex, pages.length - 2)), 'trash', pages.length <= 1),
      ]),
      page.boxes.length > 1 && field('当前文字框', select(page.boxes.map(box => [box.id, box.name]), text.id, boxId => {
        openingSelections.set(id, { pageId: page.id, boxId });
        render();
        preview(id, { seconds: still });
      }, 'opening-box')),
      node('div', 's-field', [node('span', 's-label', text.heading ? '文字（首行为标题）' : '文字'), writer]),
      colorField('文字框默认颜色', 'text-color', text.color, value => editBox('修改开幕文字颜色', 'color', value)),
    ]);
    const textStyle = node('details', 's-opening-text-style', [node('summary', '', '文字位置与样式'),
      geometry('text', text, (key, value, live) => editBox('调整开幕文字位置', key, value, { live })),
      field('字体', select(fontOptions(p), text.fontFamily, value => editBox('修改开幕字体', 'fontFamily', value), 'opening-font')),
      node('div', 'note-geometry-grid', [
        numeric('字号 / px', 'font-size', text.fontSize, 6, 600, (value, live) => editBox('修改开幕字号', 'fontSize', value, { live })),
        numeric('行距 / px', 'line-height', text.lineHeight, 1, 1200, (value, live) => editBox('修改开幕行距', 'lineHeight', value, { live })),
        field('对齐', select([['left', '左对齐'], ['center', '居中'], ['right', '右对齐']], text.textAlign,
          value => editBox('修改开幕对齐', 'textAlign', value), 'opening-text-align')),
        field('字重', select([['400', '常规'], ['600', '半粗'], ['700', '粗体']], text.fontWeight,
          value => editBox('修改开幕字重', 'fontWeight', value), 'opening-font-weight')),
      ]),
    ]);
    const backgroundEdit = (key, value, live) => editArtwork('background', key, value, live);
    const backgroundSettings = node('details', 's-opening-background', [node('summary', '', '开幕背景与位置'),
      imageChoice('背景图', background.assetId, value => backgroundEdit('assetId', value), 'opening-image', '仅底色'),
      geometry('background', background, backgroundEdit),
      node('div', 'note-geometry-grid', [
        colorField('底色', 'background-color', background.color, value => backgroundEdit('color', value)),
        numeric('图片不透明度 / %', 'background-opacity', background.opacity, 0, 100, (value, live) => backgroundEdit('opacity', value, live), 100),
      ]),
    ]);
    const panelEdit = (key, value, live) => editArtwork('panel', key, value, live);
    const frameSettings = node('details', 's-opening-frame', [node('summary', '', '文字框底板与外侧遮罩'),
      geometry('panel', panel, panelEdit),
      node('div', 'note-geometry-grid', [
        colorField('底板颜色', 'panel-color', panel.color, value => panelEdit('color', value)),
        numeric('底板不透明度 / %', 'panel-opacity', panel.opacity, 0, 100, (value, live) => panelEdit('opacity', value, live), 100),
        colorField('边框颜色', 'panel-border-color', panel.borderColor, value => panelEdit('borderColor', value)),
        numeric('边框宽度 / px', 'panel-border', panel.borderWidth, 0, 100, (value, live) => panelEdit('borderWidth', value, live)),
        colorField('外侧遮罩颜色', 'dim-color', panel.dimColor, value => panelEdit('dimColor', value)),
        numeric('遮罩不透明度 / %', 'dim-opacity', panel.dimOpacity, 0, 100, (value, live) => panelEdit('dimOpacity', value, live), 100),
        numeric('圆角 / px', 'panel-radius', panel.radius, 0, 8192, (value, live) => panelEdit('radius', value, live)),
      ]),
    ]);
    editor.append(textStyle, backgroundSettings, frameSettings);
    return editor;
  }

  function sceneEditor(clip) {
    if (clip.opening) return openingEditor(clip);
    if (clip.sceneType === 'reveal') return revealEditor(clip);
    if (clip.sceneStyle === 'preset' && ['vote', 'execution'].includes(clip.sceneType)) return presetSceneEditor(clip);
    if (isVillageProject(project()) && clip.sceneType === 'night' && clip.sceneStyle === 'replay' && !clip.results.some(row => row.shot === 'investigation')) return villageNight(clip);
    const id = clip.id;
    const standalone = clip.presentation === 'standalone';
    const replay = clip.sceneStyle === 'replay';
    const locked = isLockedStage(clip);
    const vote = replay && clip.sceneType === 'vote';
    const night = replay && clip.sceneType === 'night';
    const still = at => ({ seconds: scenePreviewTime(clip, at) });
    const edit = (label, mutate, keepInput = false, seconds) => editClip(id, label, mutate,
      { keepInput, position: standalone ? still(seconds) : undefined });
    const title = textArea(clip.title, value => edit('修改演出标题', item => { item.title = value; }, true), 'scene-title', 1);
    title.maxLength = 200;
    const content = node('div', 's-editor s-scene-editor', [
      locked && node('p', 's-font-note', '固定黑底居中文字与淡入淡出；可修改内容与公布时间。'),
      field(night ? '片段名称' : '画面标题', title),
      field('时长 / 秒', number(clip.duration, 0.1, 43200, value => {
        if (clip.results.some(line => line.at >= value)) { ctx.notify('有公布记录在新时长之外，请先调整出现时间。'); render(); return; }
        if (clip.tallyAt >= value) { ctx.notify('计票时间须早于片段结束。'); render(); return; }
        if (vote && clip.blackoutAt >= value) { ctx.notify('请先把黑场开始时间移到新段末之前。'); render(); return; }
        edit('修改演出时长', item => { item.duration = value; });
      }, 'scene-duration')),
      field(standalone ? '开场文字' : '画面文字', textArea(clip.text, value => edit('修改演出文字', item => { item.text = value; }, true), 'scene-copy', 2)),
    ]);
    if (clip.sceneType === 'vote') {
      const votes = node('section', 's-ballots', [node('h3', '', '逐人记票')]);
      const timing = node('details', 's-vote-timing', [node('summary', '', '计票与黑场时间')]);
      if (replay) {
        votes.append(field('处刑者（标红该行）', textArea(clip.executionTarget || '', value => edit('指定处刑者', item => { item.executionTarget = value; }, true, clip.tallyAt), 'execution-target', 1)),
          node('p', 's-font-note', '标红由作者指定；处刑或复投文字在下方公布里填写。'));
        timing.append(field('第几秒开始黑场', number(clip.blackoutAt ?? clip.duration, 0, clip.duration, value => {
          if (value >= clip.duration || value <= (clip.tallyAt ?? 0) || clip.results.some(result => result.at >= value)) { ctx.notify('黑场须晚于计票和公布、早于段末。'); render(); return; }
          edit('调整投票黑场', item => { item.blackoutAt = value; }, false, value);
        }, 'blackout-at')));
      }
      if (standalone) timing.append(field('第几秒显示票数', number(clip.tallyAt ?? 0, 0, clip.duration, value => {
        if (value >= clip.duration) { ctx.notify('计票时间须早于片段结束。'); render(); return; }
        if (vote && (value >= (clip.blackoutAt ?? clip.duration) || clip.results.some(result => result.at <= value))) { ctx.notify('计票须早于公布和黑场。'); render(); return; }
        edit('修改计票时间', item => { item.tallyAt = value; }, false, value);
      }, 'tally-at')));
      appendBallots(votes, clip, edit);
      if (standalone) votes.append(button('预览计票', () => preview(id, still(clip.tallyAt ?? 0)), 'play'));
      if (timing.children.length > 1) votes.append(timing);
      content.append(votes);
    }
    const rows = node('div', 's-results');
    for (const [i, line] of clip.results.entries()) {
      const legacyReport = night && line.shot === 'investigation';
      if (night) {
        const shots = [['', '夜间消息'], ['victim', '发现死者'], ['black', '黑场']];
        if (legacyReport) shots.push(['investigation', '双人调查报告（旧工程）']);
        rows.append(field('镜头 ' + (i + 1), select(shots,
          line.shot || '', value => edit('更换夜晚镜头', item => {
            const result = item.results[i];
            if (value) result.shot = value;
            else { delete result.shot; result.text ??= ''; }
            if (legacyReport && value !== 'investigation') {
              delete result.rightText;
              delete result.rightAssetId;
            }
          }, false, line.at), 'result-shot-' + i)));
      }
      const black = night && line.shot === 'black';
      rows.append(node('div', 's-result-row', [
        field('第几秒', number(line.at, 0, clip.duration, value => {
          if (value >= clip.duration) { ctx.notify('出现时间须早于片段结束。'); render(); return; }
          if (vote && (value <= (clip.tallyAt ?? 0) || value >= (clip.blackoutAt ?? clip.duration))) { ctx.notify('公布须晚于计票、早于黑场。'); render(); return; }
          edit('调整公布时间', item => { item.results[i].at = value; item.results.sort((a,b) => a.at - b.at); }, false, value);
        }, 'result-at-' + i)),
        !black && field(legacyReport ? '左方报告' : '公布内容', textArea(line.text || '', value => edit('修改公布内容', item => { item.results[i].text = value; }, true, line.at), 'result-text-' + i, 2)),
        iconButton('删除第 ' + (i + 1) + ' 条公布', () => edit('删除公布内容', item => item.results.splice(i, 1)), 'trash'),
      ]));
      if (standalone) {
        rows.append(node('div', 's-result-art', [
          !locked && !black && imageChoice(legacyReport ? '左方立绘' : '本幕配图', line.assetId || '', assetId => edit('更换公布配图', item => {
            if (assetId) item.results[i].assetId = assetId; else delete item.results[i].assetId;
          }, false, line.at), 'result-art-' + i, '仅文字', true),
          legacyReport && field('右方报告', textArea(line.rightText || '', value => edit('修改右方报告', item => { item.results[i].rightText = value; }, true, line.at), 'result-right-text-' + i, 2)),
          !locked && legacyReport && imageChoice('右方立绘', line.rightAssetId || '', assetId => edit('更换右方立绘', item => {
            if (assetId) item.results[i].rightAssetId = assetId; else delete item.results[i].rightAssetId;
          }, false, line.at), 'result-right-art-' + i, '仅文字', true),
          button('预览这幕', () => preview(id, still(line.at)), 'play'),
        ]));
      }
    }
    rows.append(button('添加定时公布', () => edit('添加定时公布', item => {
      const last = item.results.at(-1);
      const end = vote ? item.blackoutAt ?? item.duration : item.duration;
      let at = last ? Math.max(last.at, Math.min(last.at + 1, Math.floor((end - 0.001) * 10) / 10)) : standalone ? Math.floor(item.duration * 5) / 10 : 0;
      if (vote) at = last ? Math.max(last.at, Math.min(last.at + 1, end - 1 / project().fps)) : ((item.tallyAt ?? 0) + end) / 2;
      item.results.push({ at, text: '' });
    }), 'plus'));
    content.append(rows);
    if (!locked) {
      const media = node('details', 's-scene-media', [node('summary', '', '本段素材与声音')]);
      const input = node('input');
      input.type = 'file'; input.multiple = true; input.accept = 'image/*,video/*,audio/*'; input.hidden = true;
      input.addEventListener('change', async () => {
        const session = ctx.getSession?.();
        const assets = await ctx.importFiles?.(input.files);
        for (const assetId of assets || []) {
          if (session !== ctx.getSession?.() || !project().clips.some(item => item.id === id)) break;
          await ctx.addSceneAsset(assetId, id);
        }
      });
      media.append(field('本段素材', select([['', '从素材箱选择…'], ...project().assets.map(a => [a.id, a.name])], '', assetId => {
        if (assetId) void ctx.addSceneAsset(assetId, id);
      }, 'scene-asset')), button('从电脑添加…', () => input.click(), 'upload'), input);
      for (const layer of project().layers.filter(item => item.clipId === id && !sceneElement(item) && !item.hidden)) {
        media.append(button(layer.name, () => { preview(id, 'start'); ctx.select('layer', [layer.id]); }, layer.type));
      }
      content.append(media);
    }
    if (['vote','night'].includes(clip.sceneType)) content.append(button('更新本段玩家状态', () => setTab('players'), 'users'));
    if (clip.sceneType === 'execution') content.append(button('夜间讨论…', () => ctx.addNightDiscussion?.(id), 'night'));
    content.append(button('接下一句', () => add(), 'plus', 's-add s-next-speech'));
    return content;
  }

  function pauseContext(clip, cue) {
    const chars = [...clip.text];
    return `${chars.slice(Math.max(0, cue.at - 8), cue.at).join('')} │ ${chars.slice(cue.at, cue.at + 6).join('')}`;
  }

  function speech(body) {
    const p = project(), active = selectedClip();
    if (active) activeId = active.id;
    if (!active) {
      body.append(node('div', 's-empty-script', [node('h2', '', '写下第一句'), node('p', 's-guidance', '选择发言者，输入台词，再接下一句。人物和画面可以稍后补充。'),
        button('写第一句', () => add(), 'plus', 's-add s-next-speech'), button('配置本局素材', () => ctx.openPreparation?.('home'), 'settings')]));
      return;
    }
    const content = node('article', 's-segment', [
      node('div', 's-segment-heading', [
        node('h2', '', `第 ${p.clips.indexOf(active) + 1} 段 · ${segmentKind(active)}`),
        node('p', 's-segment-name', isSceneClip(active) ? segmentLabel(active) : p.characters.find(c => c.id === active.characterId)?.name || '旁白'),
      ]),
      isSceneClip(active) ? sceneEditor(active) : editor(active),
    ]);
    content.dataset.speechId = active.id;
    body.append(content);
  }

  function scriptList() {
    if (!ctx.scriptList) return;
    const p = project(), selected = selectedClip();
    const characters = new Map(p.characters.map(character => [character.id, character]));
    const assets = new Map(p.assets.map(asset => [asset.id, asset]));
    const avatars = new Map();
    for (const layer of p.layers) {
      const portrait = rosterDefinition(p, layer)?.alive;
      if (portrait) avatars.set(layer.name, avatars.has(layer.name) ? '' : portrait);
    }
    const focused = ctx.scriptList.contains(document.activeElement) ? document.activeElement.dataset.speechId : '';
    const scroll = ctx.scriptList.scrollTop;
    const selectedIndex = p.clips.findIndex(clip => clip.id === selected?.id);
    const selectedScenery = p.clips.slice(0, selectedIndex + 1).findLast(clip => clip.scenery)?.id || '';
    let sceneryId = '', sceneryName = '当前布景';
    const updates = new Map();
    for (const layer of p.layers) {
      const note = noteDefinition(layer);
      if (!note || layer.type !== 'text' || layer.id === 'village-final-day') continue;
      for (const change of note.changes) {
        if (!updates.has(change.clipId)) updates.set(change.clipId, []);
        updates.get(change.clipId).push(layer);
      }
    }
    const steps = p.clips.map((clip, index) => {
      const flow = isSceneClip(clip), character = characters.get(clip.characterId);
      let row = scriptRows.get(clip.id), step = scriptSteps.get(clip.id);
      if (!row) {
        row = node('button', 'script-row', [node('span', 'script-thumbnail'), node('span', 'script-index'),
          node('span', 'script-entry', [node('strong', 'script-title'), node('span', 'script-excerpt'), node('span', 'script-badges')])]);
        row.type = 'button'; row.dataset.speechId = clip.id;
        row.querySelector('.script-index').setAttribute('aria-hidden', 'true');
        row.addEventListener('click', () => { tab = 'speech'; choose(clip.id); });
        row.addEventListener('keydown', event => {
          if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          const clips = project().clips, index = clips.findIndex(item => item.id === clip.id);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? clips.length - 1 : Math.max(0, Math.min(clips.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)));
          tab = 'speech'; choose(clips[next].id);
          scriptRows.get(clips[next].id)?.focus({ preventScroll: true });
        });
        scriptRows.set(clip.id, row);
        const rails = node('div', 'script-audio-rails', Object.keys(SCRIPT_AUDIO_TRACKS).map(track => {
          const lane = node('div', 'script-audio-lane');
          lane.dataset.track = track;
          return lane;
        }));
        step = node('div', 'script-step', [node('div', 'script-scenery-lane'), row, rails]);
        scriptSteps.set(clip.id, step);
      }
      row.classList.toggle('script-flow', flow); row.classList.toggle('script-speech', !flow);
      row.classList.toggle('is-selected', clip.id === selected?.id);
      step.classList.toggle('is-selected', clip.id === selected?.id);
      row.dataset.index = String(index + 1);
      row.dataset.sceneType = flow ? clip.sceneType : '';
      row.querySelector('.script-index').textContent = String(index + 1).padStart(2, '0');
      refreshThumbnail(row, clip, character, assets, avatars, clip.id === selected?.id ? activeCueIndex(clip) : -1);
      refreshScriptRow(row, clip, character);
      row.setAttribute('aria-current', String(clip.id === selected?.id));
      row.tabIndex = clip.id === selected?.id ? 0 : -1;
      if (clip.scenery) { sceneryId = clip.id; sceneryName = clip.scenery.name; }
      const lane = step.querySelector('.script-scenery-lane');
      lane.classList.toggle('is-active-scenery', sceneryId === selectedScenery);
      lane.title = sceneryName;
      refreshScriptMarker(clip, index, updates.get(clip.id) || []);
      return step;
    });
    const ids = p.clips.map(clip => clip.id), liveIds = new Set(ids);
    if (ids.length !== scriptOrder.length || ids.some((id, index) => id !== scriptOrder[index])) ctx.scriptList.replaceChildren(...steps);
    for (const id of scriptRows.keys()) if (!liveIds.has(id)) { scriptRows.delete(id); scriptSteps.delete(id); }
    scriptOrder = ids;
    refreshAudioRails(p);
    if (focused) scriptRows.get(focused)?.focus({ preventScroll: true });
    ctx.scriptList.scrollTop = scroll;
    if (selected?.id !== listedId) scriptRows.get(selected?.id)?.scrollIntoView({ block: 'nearest' });
    listedId = selected?.id || '';
  }

  function refreshAudioRails(p) {
    const spans = audioSpans(p, { includeSilent: true }).filter(span => span.layer.type === 'audio');
    if (!spans.length) {
      for (const lane of ctx.scriptList?.querySelectorAll('.script-audio-lane[data-ranges]') || []) {
        lane.removeAttribute('data-ranges');
        lane.replaceChildren();
      }
      return;
    }
    const tracks = Object.keys(SCRIPT_AUDIO_TRACKS).map(track => spans.filter(({ layer }) => scriptAudioTrack(layer) === track));
    for (const { clip, start, end } of timeline(p)) {
      const rails = scriptSteps.get(clip.id)?.lastElementChild;
      if (!rails || end <= start) continue;
      for (const [index, lane] of [...rails.querySelectorAll('.script-audio-lane')].entries()) {
        const track = lane.dataset.track;
        const slices = tracks[index].filter(span => span.start < end && start < span.end).map(span => ({
          id: span.layer.id,
          label: `${SCRIPT_AUDIO_TRACKS[track]} · ${span.layer.name} · ${audioRangeLabel(span)}`,
          top: Math.max(0, (span.start - start) / (end - start) * 100),
          bottom: Math.max(0, (end - span.end) / (end - start) * 100),
          startsHere: span.start >= start,
          endsHere: span.end <= end,
          night: Boolean(span.layer.audioEdit?.throughNight),
          autoStop: Boolean(span.layer.audioEdit?.stopAtDaybreak),
          silent: span.layer.hidden || span.layer.volume === 0,
        }));
        const key = JSON.stringify(slices);
        if (lane.dataset.ranges === key) continue;
        lane.dataset.ranges = key;
        lane.replaceChildren(...slices.map(slice => {
          const marker = node('button', 'script-audio-range');
          marker.type = 'button'; marker.dataset.audioId = slice.id;
          const instructions = slice.night ? '拖到另一晚，拉两端微调'
            : slice.autoStop ? '拖动改起点，拉下端可提前结束' : '上下拖动时段，拉两端调整长度';
          marker.title = `${slice.label}\n${instructions}。Alt 临时关闭吸附。`;
          marker.setAttribute('aria-label', `编辑 ${slice.label}${slice.silent ? ' · 已静音' : ''}`);
          marker.tabIndex = slice.startsHere ? 0 : -1;
          marker.classList.toggle('is-muted', slice.silent);
          marker.classList.toggle('is-short', 100 - slice.top - slice.bottom < 14);
          marker.style.top = `${slice.top}%`;
          marker.style.bottom = `${slice.bottom}%`;
          marker.classList.toggle('auto-end', slice.autoStop && slice.endsHere);
          for (const [edge, visible, label] of [['start', slice.startsHere, '调整开始时间'], ['end', slice.endsHere, '调整结束时间']]) {
            if (!visible) continue;
            const grip = node('span', 'script-audio-grip');
            grip.dataset.audioEdge = edge;
            grip.title = label;
            grip.setAttribute('aria-hidden', 'true');
            marker.append(grip);
          }
          marker.onclick = () => ctx.editAudio?.(track, slice.id, clip.id);
          return marker;
        }));
      }
    }
  }

  function refreshScriptMarker(clip, index, changedNotes) {
    const lane = scriptSteps.get(clip.id)?.querySelector('.script-scenery-lane');
    if (!lane) return;
    const boundary = !!clip.scenery || index === 0;
    const sceneryKey = JSON.stringify([boundary, clip.scenery?.name, index, changedNotes.map(item => [item.id, item.name])]);
    if (lane.dataset.marker === sceneryKey) return;
    lane.dataset.marker = sceneryKey;
    lane.classList.toggle('is-boundary', boundary);
    if (boundary) {
      const sceneryName = clip.scenery?.name || '当前布景';
      const label = node(clip.scenery ? 'button' : 'span', 'script-scenery-label', sceneryName);
      if (clip.scenery) {
        label.type = 'button'; label.disabled = !ctx.editScenery;
        label.setAttribute('aria-label', `编辑场景「${sceneryName}」，从第 ${index + 1} 段起`);
        label.addEventListener('click', () => ctx.editScenery?.(clip.id));
      }
      lane.replaceChildren(label);
    } else lane.replaceChildren();
    if (changedNotes.length) {
      const marker = button('笔记更新', () => {
        villageBoxId = changedNotes[0].id; noteId = noteDefinition(changedNotes[0]).groupId;
        tab = 'notes'; choose(clip.id);
      }, '', 'note-change-marker');
      marker.title = changedNotes.map(item => item.name).join('、');
      marker.setAttribute('aria-label', `第 ${index + 1} 段更新笔记：${marker.title}`);
      lane.append(marker);
    }
  }

  function refreshThumbnail(row, clip, character, assets, avatars, cueIndex) {
    const flow = isSceneClip(clip);
    const { assetId } = resolvePortrait(character, segmentExpressionId(clip, cueIndex));
    const asset = assets.get(assetId) || assets.get(avatars.get(character?.name));
    const key = JSON.stringify([flow, clip.sceneType, character?.name, asset?.type, asset?.name]);
    const thumbnail = row.querySelector('.script-thumbnail');
    if (thumbnail.dataset.source === key && thumbnail.avatarSource === asset?.src) return;
    thumbnail.dataset.source = key;
    thumbnail.avatarSource = asset?.src;
    thumbnail.className = `script-thumbnail ${flow ? 'script-flow-icon' : 'script-avatar'}`;
    thumbnail.title = asset?.name || '';
    thumbnail.setAttribute('aria-hidden', 'true');
    thumbnail.replaceChildren(flow ? glyph(Object.hasOwn(flowNames, clip.sceneType) ? clip.sceneType : 'custom')
      : character ? node('span', 'script-avatar-fallback', [...character.name][0] || '人') : glyph('clip'));
    if (flow || asset?.type !== 'image') return;
    let source;
    try { source = assetURL(asset.src); } catch { /* Invalid media leaves the local placeholder visible. */ }
    if (!source) return;
    const image = node('img');
    image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.src = source;
    image.addEventListener('error', () => { image.hidden = true; });
    thumbnail.append(image);
  }

  function refreshScriptRow(row, clip, character) {
    const flow = isSceneClip(clip), title = flow ? flowLabel(clip) : character?.name || '旁白';
    const excerpt = flow ? flowSummary(clip) : railText(clip.text) || '输入发言…';
    if (row.querySelector('.script-title').textContent !== title) row.querySelector('.script-title').textContent = title;
    if (row.querySelector('.script-excerpt').textContent !== excerpt) row.querySelector('.script-excerpt').textContent = excerpt;
    const badges = row.querySelector('.script-badges');
    if (badges) {
      const hasReply = !flow && clip.reply && (clip.reply.speaker?.trim() || clip.reply.text?.trim() || clip.reply.portraitId);
      const cueCount = !flow ? (clip.cues?.length || 0) : 0;
      const badgeKey = `${hasReply ? 'R' : ''}:${cueCount}`;
      if (badges.dataset.badgeKey !== badgeKey) {
        badges.dataset.badgeKey = badgeKey;
        const pills = [];
        if (hasReply) {
          const pill = node('small', 'script-badge', '引用');
          pill.dataset.badge = 'reply';
          pills.push(pill);
        }
        if (cueCount > 0) {
          const pill = node('small', 'script-badge', `停顿×${cueCount}`);
          pill.dataset.badge = 'cue';
          pills.push(pill);
        }
        badges.replaceChildren(...pills);
      }
    }
    row.title = `${title}\n${excerpt}`;
    row.setAttribute('aria-label', `第 ${row.dataset.index} 段，${title}，${excerpt}`);
  }

  function layerPropertyEditor(layerId, label) {
    return (key, value, preview = false) => {
      const apply = p => {
        const layer = p.layers.find(item => item.id === layerId);
        if (!layer) return;
        setLayerProperty(layer, key, value);
        if (value === undefined) delete layer[key];
      };
      return preview ? ctx.previewNumeric?.(apply) : commit(label, apply);
    };
  }

  function typography(layer, update, note = false) {
    const key = (prop, common) => note ? 'note-box-' + prop + '-' + layer.id : common || 'font-' + prop;
    const numeric = (label, prop, fallback, min, max, common) => field(label,
      liveNumber(layer[prop] ?? fallback, min, max, (value, preview) => update(prop, value, preview),
        key(prop, common), prop === 'letterSpacing' || prop === 'strokeWidth' ? 0.1 : 1));
    const choice = (label, prop, fallback, options, common) => field(label,
      select(options, layer[prop] ?? fallback, value => update(prop, value), key(prop, common)));
    const color = (label, prop, fallback) => {
      const input = node('input', 's-input'); input.dataset.simpleField = key(prop);
      const value = layer[prop] || fallback;
      input.type = /^#[\da-f]{6}$/i.test(value) ? 'color' : 'text'; input.value = value;
      input.addEventListener('change', () => update(prop, input.value));
      return field(label, input);
    };
    const content = node('div', 's-type-controls');
    const family = node('div', 's-type-family', [field('字体', select(fontOptions(project(), layer),
      layer.psdFontName ? 'psd-source' : layer.fontFamily || 'sans', value => update('fontFamily', value), key('fontFamily', 'font-family')))]);
    if (ctx.importFont) {
      const picker = fontFileInput(ctx, layer.id);
      family.append(button('导入字体…', () => picker.click(), 'upload', 's-import-font'), picker);
    }
    const size = layer.fontSize ?? 32;
    const metrics = node('div', 's-type-metrics', [
      numeric('字号 / px', 'fontSize', size, 6, 600, 'font-size'),
      numeric('字距 / px', 'letterSpacing', 0, -30, 100),
      numeric('行距 / px', 'lineHeight', size * 1.45, 1, 1200),
    ]);
    const more = node('details', 's-type-more', [node('summary', '', '更多文字样式')]);
    more.dataset.foldKey = 'type-more-' + layer.id;
    const metrics2 = node('div', 'note-geometry-grid', [
      choice('字重', 'fontWeight', '400', [['400', '常规'], ['600', '半粗'], ['700', '粗体']]),
      choice('字形', 'fontStyle', 'normal', [['normal', '正体'], ['italic', '斜体']]),
      choice('对齐', 'textAlign', 'left', [['left','左对齐'],['center','居中'],['right','右对齐']]),
      color('文字颜色', 'color', '#ffffff'),
      field('字宽 / %', liveNumber((layer.textScaleX ?? 1) * 100, 10, 1000, (value, preview) => update('textScaleX', value / 100, preview), key('textScaleX'))),
      numeric('描边 / px', 'strokeWidth', 0, 0, 30),
      color('描边颜色', 'strokeColor', '#ffffff'),
    ]);
    if (layer.type === 'text' && noteDefinition(layer) && layer.id !== 'village-final-day') {
      metrics2.append(numeric('段后距 / px', 'paragraphSpacing', 0, 0, 1200));
    }
    more.append(metrics2);
    content.append(family, metrics, more);
    return content;
  }

  function fontSettings(body) {
    const p = project(), layers = p.layers.filter(layer => ['text', 'name', 'subtitle'].includes(layer.type) && !isLockedStage(p.clips.find(clip => clip.id === layer.clipId)));
    if (!layers.length) return;
    const layer = layers.find(item => item.id === fontLayerId) || layers.find(item => item.type === 'subtitle') || layers[0];
    const label = item => item.type === 'text' ? item.name : `${item.name}（${item.clipId ? '指定发言' : '全部发言'}）`;
    const update = layerPropertyEditor(layer.id, '调整文字字体');
    const content = node('div', 's-font-controls', [
      field('要改的文字', select(layers.map(item => [item.id, label(item)]), layer.id, value => { fontLayerId = value; render(); }, 'font-target')),
      typography(layer, update),
    ]);
    if (layer.type === 'subtitle') content.append(field('字幕出现', select([['wipe', '连续蒙版（逐行）'], ['typewriter', '逐字出现（旧版）']], layer.subtitleReveal || 'typewriter', value => update('subtitleReveal', value), 'subtitle-reveal')));
    if (layer.type === 'name') content.append(node('p', 's-font-note', '图片名牌不受字体设置影响。'));
    body.append(node('details', 's-fonts', [node('summary', '', '字体与字幕'), content]));
  }

  function imageChoice(label, value, change, key, blank = '未选择', charactersFirst = false) {
    const p = project(), asset = p.assets.find(a => a.id === value);
    const portraits = charactersFirst ? p.characters.filter(c => p.assets.some(a => a.id === c.portraitId && a.type === 'image')).map(c => [c.portraitId, `${c.name} · 默认立绘`]) : [];
    const thumb = node('div', 's-image-thumb', asset ? [] : [glyph('image')]);
    if (asset) {
      const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; image.loading = 'lazy'; thumb.append(image);
    }
    const controls = node('div', 's-image-controls', [
      field(label, select([...(blank ? [['', blank]] : []), ...portraits, ...p.assets.filter(a => a.type === 'image' && !portraits.some(([id]) => id === a.id)).map(a => [a.id, a.name])], value, change, key)),
    ]);
    if (ctx.importFiles) {
      const picker = node('input');
      picker.type = 'file'; picker.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/x-icon'; picker.hidden = true;
      picker.addEventListener('change', async () => {
        if (!picker.files?.length) return;
        const session = ctx.getSession?.();
        try {
          const ids = await ctx.importFiles(picker.files);
          if (session !== ctx.getSession?.()) return;
          if (ids?.[0]) change(ids[0]);
        } catch (error) { ctx.notify('图片导入失败。' + error.message); }
      });
      controls.append(button('本地图片', () => picker.click(), 'upload', 's-local-image'), picker);
    }
    return node('div', 's-image-choice', [thumb, controls]);
  }

  function rosterStatus(layer, active) {
    const p = project(), definition = rosterDefinition(p, layer), state = rosterState(p, layer, active?.id);
    const explicit = definition.changes.find(item => item.clipId === active?.id)?.state;
    const choices = node('div', 's-roster-states');
    choices.dataset.simpleField = 'roster-state-' + layer.id;
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', `${layer.name}的${active ? '本段状态' : '初始状态'}`);
    for (const [value, label] of ROSTER_STATES) {
      const choice = button(label, () => {
        if ((active ? explicit : state) === value) return;
        commit('修改玩家状态', target => {
          const current = target.layers.find(item => item.id === layer.id);
          if (current) setRosterState(target, current, active?.id || '', value);
        }, { clipId: active?.id });
      });
      choice.dataset.rosterState = value;
      choice.setAttribute('aria-pressed', String(value === state));
      choices.append(choice);
    }
    const content = node('section', 's-roster-status', [node('h3', '', active ? '从本段开始的状态' : '初始状态'), choices]);
    if (active) content.append(node('p', 's-font-note', '点选后从本段开始生效，持续到下一次修改。'));
    if (active && explicit) {
      const reset = button('取消本段状态修改', () => commit('取消本段状态修改', target => {
        const current = target.layers.find(item => item.id === layer.id);
        if (current) setRosterState(target, current, active.id, '');
      }, { clipId: active.id }));
      reset.dataset.simpleField = 'roster-reset-' + layer.id;
      content.append(reset);
    }
    return content;
  }

  function rosterSettings(body, active) {
    if (isVillageProject(project())) return villagePlayers(body, active);
    const p = project(), players = p.layers.filter(layer => rosterDefinition(p, layer));
    const chosen = players.find(layer => layer.id === rosterId) || players[0];
    const content = node('section', 's-roster', [node('div', 's-heading', [node('h2', '', '玩家')])]);
    if (active) content.append(field('生效片段', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), active.id, value => { choose(value); render(); }, 'roster-clip')),
      node('p', 's-font-note', '选人物，再设置他从本段开始的状态。'));
    const grid = node('div', 's-roster-grid');
    for (const layer of players) {
      const state = rosterState(p, layer, active?.id);
      const asset = p.assets.find(a => a.id === rosterAssetId(p, layer, active?.id));
      const tile = button('', () => {
        rosterId = layer.id;
        const fold = ctx.root.querySelector('.s-roster-replace');
        if (fold) fold.open = true;
        folds.set('s-roster-replace', true); render();
      }, '', `s-roster-person${layer.id === chosen?.id ? ' is-selected' : ''}${state === 'alive' ? '' : ' is-dead'}`);
      tile.dataset.simpleField = layer.id;
      tile.title = `${layer.name} · 配置头像`;
      tile.setAttribute('aria-label', tile.title);
      tile.setAttribute('aria-pressed', String(layer.id === chosen?.id));
      if (asset) {
        const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; image.loading = 'lazy'; tile.append(image);
      }
      tile.append(node('span', '', layer.name));
      grid.append(node('div', 's-roster-entry', [tile, node('span', 's-roster-state-label', ROSTER_STATES.find(([id]) => id === state)[1])]));
    }
    content.append(grid);
    if (chosen) {
      const definition = rosterDefinition(p, chosen);
      const update = (label, mutate) => commit(label, target => {
        const current = target.layers.find(item => item.id === chosen.id);
        if (!current) return;
        current.roster ||= structuredClone(rosterDefinition(target, current));
        mutate(current, target);
      });
      const name = textArea(chosen.name, value => { if (value.trim()) update('修改玩家名称', current => { current.name = value; }); }, 'roster-name', 1);
      name.maxLength = 200;
      content.append(rosterStatus(chosen, active));
      const replacements = node('details', 's-roster-replace', [node('summary', '', '姓名与头像图片'),
        field('玩家', select(players.map(layer => [layer.id, layer.name]), chosen.id, value => { rosterId = value; render(); }, 'roster-person')),
        field('名称', name), field('初始状态', select(ROSTER_STATES, definition.initial, value => update('修改初始状态', (current, target) => setRosterState(target, current, '', value)), 'roster-initial')),
      ]);
      const images = node('div', 's-roster-images');
      for (const [state, label] of ROSTER_STATES) images.append(imageChoice(`${label}头像`, definition[state], value => update('更换玩家头像', current => {
        current.roster[state] = value;
        if (state === current.roster.initial) current.assetId = value || current.roster.alive || '';
      }), `roster-image-${state}`, state === 'alive' ? '未选择图片' : '使用生存头像'));
      replacements.append(images);
      if (definition.executed && definition.executed === definition.killed) replacements.append(node('p', 's-font-note', '此玩家目前共用一张退场图；白天、夜晚头像可分别替换。'));
      replacements.append(node('p', 's-font-note', '未设置退场图片时显示生存头像。图片设置用于整局；上方状态按片段切换。'),
        button('移除这位玩家', () => commit('移除玩家头像', target => {
          const current = target.layers.find(item => item.id === chosen.id);
          if (current) setRosterState(target, current, '', 'executed');
          target.layers = target.layers.filter(item => item.id !== chosen.id);
        }), 'trash', 's-danger'));
      content.append(replacements);
    }
    content.append(button('添加玩家头像', () => {
      const layer = makeLayer('image', `玩家 ${players.length + 1}`), last = players.at(-1);
      Object.assign(layer, { x: last ? last.x : 20, y: last ? Math.min(p.height - last.h, last.y + last.h + 8) : 80, w: last?.w || 128, h: last?.h || 78,
        roster: { alive: '', executed: '', killed: '', initial: 'executed', changes: [] } });
      rosterId = layer.id;
      const fold = ctx.root.querySelector('.s-roster-replace');
      if (fold) fold.open = true;
      folds.set('s-roster-replace', true);
      commit('添加玩家头像', target => { target.layers.push(layer); setRosterState(target, layer, '', 'alive'); });
    }, 'plus'));
    const counts = p.layers.filter(layer => layer.type === 'text' && !layer.replyText && !layer.replyPart && !sceneElement(layer));
    if (counts.length) content.append(field('生存人数文字', select([['', '不自动统计'], ...counts.map(layer => [layer.id, layer.name])], counts.find(isRosterCount)?.id || '', value => commit('绑定生存人数', target => {
      for (const layer of target.layers.filter(item => item.type === 'text' && !item.replyText && !item.replyPart && !sceneElement(item))) {
        layer.rosterCount = layer.id === value ? { mode: 'alive' } : false;
        if (layer.rosterCount) layer.text = String(rosterAliveCount(target));
      }
    }), 'roster-count')));
    for (const count of p.layers.filter(isRosterCount)) {
      content.append(field('计算方式', select([['alive', '按当前存活人数'], ['legacy', '按初始数字增减（旧工程）'], ['manual', '手工文字或数字']], count.rosterCount?.mode || 'legacy', value => commit('修改人数计算', target => {
        const current = target.layers.find(item => item.id === count.id);
        if (!current) return;
        const wasAlive = current.rosterCount?.mode === 'alive';
        current.text = rosterCountText(target, current, active?.id);
        current.rosterCount = value === 'legacy' ? true : { mode: value };
        if (value === 'alive' || (value === 'legacy' && wasAlive)) current.text = String(rosterAliveCount(target));
      }), `roster-count-mode-${count.id}`)), field(`${count.name}（${count.rosterCount?.mode === 'manual' ? '手工填写' : '数字自动计算，其他文字保留'}）`, textArea(count.text || '', value => commit('修改人数文字', target => {
        const current = target.layers.find(item => item.id === count.id);
        if (current) current.text = value;
      }, { keepInput: true }), `scene-${count.id}`, 1)), node('p', 's-font-note', `本段显示：${rosterCountText(p, count, active?.id)}`));
    }
    const imageCounts = p.layers.filter(layer => layer.type === 'image' && layer.rosterCount);
    const imageLayers = p.layers.filter(layer => layer.type === 'image' && !sceneElement(layer) && !rosterDefinition(p, layer) && !layer.rosterCount);
    const imageSettings = node('details', 's-roster-count-images', [node('summary', '', '按人数换图片'),
      node('p', 's-font-note', '按当前存活人数选图。没有配图的人数留空，位置和尺寸可在「布景」调整。'),
    ]);
    if (imageLayers.length) imageSettings.append(field('绑定已有图片', select([['', '选择图层…'], ...imageLayers.map(layer => [layer.id, layer.name])], '', value => {
      if (value) commit('绑定人数图片', target => { Object.assign(target.layers.find(layer => layer.id === value), { roster: false, rosterCount: { images: [] } }); });
    }, 'roster-count-image-layer')));
    imageSettings.append(button('添加人数图片', () => commit('添加人数图片', target => {
      const layer = makeLayer('image', '生存人数图片'), text = target.layers.find(isRosterCount);
      if (text) Object.assign(layer, { x: text.x, y: text.y, w: text.w, h: text.h });
      layer.rosterCount = { images: [] };
      target.layers.push(layer);
    }), 'plus'));
    for (const layer of imageCounts) {
      const currentCount = rosterAliveCount(p, active?.id, layer.rosterCount.initial);
      const update = (label, mutate) => commit(label, target => {
        const current = target.layers.find(item => item.id === layer.id);
        if (current?.rosterCount) mutate(current);
      });
      const group = node('div', 's-count-image-group', [node('h3', '', layer.name),
        node('p', 's-font-note', `本段 ${currentCount} 人 · ${rosterAssetId(p, layer, active?.id) ? '已配置图片' : '未配置，本段不显示'}`),
      ]);
      group.dataset.simpleField = layer.id;
      group.tabIndex = -1;
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', layer.name);
      for (const [index, item] of layer.rosterCount.images.entries()) {
        const input = number(item.count, 0, 500, value => {
          if (!Number.isInteger(value) || layer.rosterCount.images.some((other, i) => i !== index && other.count === value)) { ctx.notify('人数须为不重复的整数。'); render(); return; }
          update('修改图片人数', current => { current.rosterCount.images[index].count = value; });
        }, `roster-count-image-number-${layer.id}-${index}`);
        input.step = '1';
        group.append(field('存活人数', input), imageChoice('对应图片', item.assetId, value => update('更换人数图片', current => { current.rosterCount.images[index].assetId = value; }), `roster-count-image-${layer.id}-${index}`, '不显示'),
          button(`移除 ${item.count} 人图片`, () => update('移除人数图片配置', current => { current.rosterCount.images.splice(index, 1); }), 'trash', 's-danger'));
      }
      group.append(button('添加人数配置', () => update('添加人数图片配置', current => {
        const used = new Set(current.rosterCount.images.map(item => item.count));
        let count = currentCount;
        if (used.has(count)) count = Array.from({ length: 501 }, (_, i) => i).find(value => !used.has(value));
        if (count !== undefined) current.rosterCount.images.push({ count, assetId: '' });
      }), 'plus'), button('解除人数图片绑定', () => update('解除人数图片绑定', current => {
        current.assetId = rosterAssetId(p, layer, active?.id);
        current.roster = false;
        delete current.rosterCount;
      }), 'unlink'));
      imageSettings.append(group);
    }
    content.append(imageSettings);
    body.append(content);
    return players;
  }

  function notesSettings(body, active) {
    if (isVillageProject(project())) return villageNotes(body, active);
    const p = project(), clipId = active?.id || '', groups = noteGroups(p, clipId).filter(group => group.title || group.body);
    const visible = groups.filter(group => !group.hidden);
    const content = node('section', 's-notes');
    content.append(node('div', 's-heading', [node('h2', '', '笔记'), button('添加栏目', () => {
      let needsMove = false, addedIds = [];
      const accepted = commit('添加笔记栏目', target => {
        const id = uid(), scale = target.height / 1080;
        const available = noteGroups(target, clipId).filter(group => !group.hidden);
        const chosen = available.find(group => group.id === noteId) || available[0];
        const template = chosen?.title && chosen?.body ? chosen : available.find(group => group.title && group.body);
        const titleH = 44 * scale, bodyH = 96 * scale, y = template?.y ?? 80 * scale;
        const beginsLater = !!clipId && target.clips[0]?.id !== clipId;
        const layers = template ? template.layers.map(layer => ({ ...structuredClone(layer), id: uid() }))
          : [['title', y, titleH, 34], ['body', y + titleH + 8 * scale, bodyH, 30]].map(([part, top, height, size]) => Object.assign(makeLayer('text'), {
            x: target.width * 0.57, y: top, w: target.width * 0.39, h: Math.max(1, height), fontSize: Math.max(6, size * scale),
            fontWeight: part === 'title' ? '600' : '400', note: { part },
          }));
        needsMove = !fitNewNoteGroup(target, layers, clipId);
        addedIds = layers.map(layer => layer.id);
        noteId = id;
        for (const layer of layers) {
          const part = noteDefinition(layer).part;
          const hidden = template ? noteState(target, layer, clipId).hidden : false;
          for (const key of ['clipId', 'start', 'end', 'keyframes', 'roster', 'rosterCount']) delete layer[key];
          if (layer.type === 'image') layer.roster = false;
          if (part !== 'decoration') {
            delete layer.rich;
            layer.text = part === 'title' ? '新栏目' : '';
            layer.name = part === 'title' ? '笔记标题' : '笔记正文';
          }
          layer.hidden = beginsLater || hidden;
          layer.note = { groupId: id, part, changes: beginsLater ? [{ clipId, hidden }] : [] };
          target.layers.push(layer);
        }
      }, { clipId });
      if (accepted !== false && needsMove) {
        ctx.pause?.(); ctx.select('layer', addedIds);
        ctx.notify('当前列已满，拖动蓝色名字摆放新栏目。');
      }
    }, 'plus', 's-add')]));
    if (active) content.append(field('从哪段起更新', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), clipId, value => { choose(value); render(); }, 'notes-clip')));
    const selected = visible.find(group => group.id === noteId) || visible[0];
    for (const [index, group] of visible.entries()) {
      const title = group.title ? noteState(p, group.title, clipId).text : group.body?.name || '栏目';
      const opened = group.id === selected?.id;
      const summary = button('', () => { noteId = group.id; render(); }, '', 's-note-summary');
      summary.append(node('strong', 's-note-title', title || '未命名栏目'));
      summary.setAttribute('aria-expanded', String(opened));
      const entry = node('article', `s-note${opened ? ' is-selected' : ''}`, [summary]);
      entry.dataset.noteId = group.id;
      if (!opened) { content.append(entry); continue; }
      const up = iconButton('栏目上移（整套版式）', () => commit('上移笔记栏目', target => moveNoteGroup(target, group.id, clipId, -1)), 'arrow-up');
      const down = iconButton('栏目下移（整套版式）', () => commit('下移笔记栏目', target => moveNoteGroup(target, group.id, clipId, 1)), 'arrow-down');
      up.disabled = index === 0; down.disabled = index === visible.length - 1;
      const controls = node('div', 's-note-actions', [up, down,
        button('移动整栏', () => { ctx.pause?.(); ctx.select('layer', group.layers.map(layer => layer.id)); }, 'move'),
        iconButton('从此段起移除栏目', () => commit('移除笔记栏目', target => showNoteGroup(target, group.id, clipId, false), { clipId }), 'trash', 's-danger'),
      ]);
      entry.append(controls);
      for (const [part, label] of [['title', '标题'], ['body', '正文']]) {
        const layer = group[part];
        if (!layer) continue;
        entry.append(node('span', 's-label', label), noteBoxEditor(layer, clipId, `scene-${layer.id}`), deleteNoteBoxButton(layer, clipId));
      }
      content.append(entry);
    }
    const hidden = groups.filter(group => group.hidden);
    if (hidden.length) {
      const removed = node('details', 's-note-removed', [node('summary', '', `已移除的栏目（${hidden.length}）`)]);
      for (const group of hidden) {
        const label = group.title ? noteState(p, group.title, clipId).text : group.body?.name;
        removed.append(button(`恢复「${label || '未命名栏目'}」`, () => commit('恢复笔记栏目', target => showNoteGroup(target, group.id, clipId, true), { clipId }), 'plus'));
      }
      content.append(removed);
    }
    body.append(content);
  }

  function scene(body) {
    if (isLockedStage(selectedClip())) {
      body.append(node('p', 's-guidance', '本段使用固定的流程画面。内容在「本段」修改，讨论背景从普通发言段设置。'));
      return;
    }
    if (isVillageProject(project())) return villageScene(body);
    const p = project(), active = selectedClip();
    const text = p.layers.filter(layer => layer.type === 'text' && !isLockedStage(p.clips.find(clip => clip.id === layer.clipId)) && !layer.replyText && !layer.replyPart && !noteDefinition(layer) && !isRosterCount(layer) && (layer.id.startsWith('scene-') || meaningful(layer.text) || textFields.has(layer.id)));
    for (const layer of text) {
      textFields.add(layer.id);
      const input = textArea(layer.text || '', value => commit('修改场景文字', target => {
        const current = target.layers.find(l => l.id === layer.id);
        if (current) current.text = value;
      }, { keepInput: true }), `scene-${layer.id}`, (layer.text || '').includes('\n') ? 4 : 2);
      body.append(field(layer.name, input));
    }
    const roster = p.layers.filter(layer => rosterDefinition(p, layer));
    const images = p.layers.filter(layer => layer.type === 'image' && !sceneElement(layer) && !roster.includes(layer) && !layer.rosterCount && (
      /背景|场景|生存|名单|玩家|头像|人员|成员|background|roster/i.test(layer.name)
      || layer.w * layer.h >= p.width * p.height * 0.7));
    const imageOptions = node('details', 's-scene-images', [node('summary', '', '图片与背景')]);
    for (const layer of images) {
      imageOptions.append(imageChoice(layer.name, layer.assetId, value => commit('更换场景图片', target => {
        const current = target.layers.find(l => l.id === layer.id);
        if (current) current.assetId = value;
      }), `image-${layer.id}`));
    }
    const person = p.characters.find(c => c.id === active?.characterId);
    if (person) {
      imageOptions.append(imageChoice(`${person.name} · 名字图片`, person.nameplateId, value => commit('更换名字图片', target => {
        const current = target.characters.find(c => c.id === person.id);
        if (current) current.nameplateId = value;
      }, { clipId: active.id }), 'name-image', '显示文字名字'));
    }
    if (images.length || person) body.append(imageOptions);
    body.append(node('div', 's-scene-actions', [button('管理角色', ctx.openCharacters, 'users'), button('从工程复用', ctx.openReuse, 'folder')]));
  }

  function localImage(label, assetId, change, key) {
    const asset = project().assets.find(item => item.id === assetId);
    const thumb = node('div', 's-image-thumb');
    if (asset) { const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; thumb.append(image); }
    const picker = node('input');
    picker.type = 'file'; picker.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp'; picker.hidden = true;
    picker.dataset.simpleField = key;
    picker.addEventListener('change', async () => {
      if (!picker.files?.length) return;
      const session = ctx.getSession?.();
      try {
        const ids = await ctx.importFiles(picker.files);
        if (session === ctx.getSession?.() && ids?.[0]) change(ids[0]);
      } catch (error) { ctx.notify('图片读取失败。' + error.message); }
    });
    return node('div', 's-image-choice', [thumb, node('div', 's-image-controls', [node('strong', '', label),
      button('从电脑更换…', () => picker.click(), 'upload', 's-local-image'), picker])]);
  }

  function villageWidth(body) {
    const range = node('input', 's-note-width');
    range.type = 'range'; range.min = String(VILLAGE_NOTE_LIMITS.min); range.max = String(VILLAGE_NOTE_LIMITS.max); range.step = '1';
    range.value = String(villageNoteWidth(project())); range.dataset.simpleField = 'village-note-width';
    const readout = node('span', 's-font-note', `宽度 ${range.value} · 左右拖动调整`);
    range.addEventListener('input', () => { readout.textContent = `宽度 ${range.value}`; ctx.previewVillageNoteWidth?.(range.valueAsNumber); });
    range.addEventListener('blur', () => ctx.clearLayoutPreview?.());
    range.addEventListener('change', () => commit('调整笔记板宽度', p => setVillageNoteWidth(p, range.valueAsNumber)));
    body.append(field('笔记板宽度', range), readout);
  }

  function villageNight(clip) {
    const id = clip.id, p = project(), content = node('div', 's-editor s-village-night');
    const edit = (label, fn, keepInput = false, at = 0) => editClip(id, label, fn, { keepInput, position: { seconds: scenePreviewTime(clip, at) } });
    const repack = item => {
      const victims = item.results.filter(row => row.shot !== 'black');
      victims.forEach((row, index) => { row.at = 4 + index * 3.5; row.shot = 'victim'; });
      const black = 4 + victims.length * 3.5;
      item.results = [...victims, { at: black, shot: 'black', text: '' }]; item.duration = black + 2;
    };
    content.append(node('p', 's-guidance', '固定黑底居中文字与淡入淡出。填死者或平安夜文字；开场、公布与黑场自动衔接。生存表需明确同步。'),
      field('开场文字', textArea(clip.text, value => edit('修改夜晚开场', item => { item.text = value; }, true), 'scene-copy', 2)));
    clip.results.forEach((row, index) => {
      if (row.shot === 'black') return;
      const matches = p.characters.filter(character => character.portraitId && character.portraitId === row.assetId);
      const person = matches.length === 1 ? matches[0] : null;
      content.append(field('公布人物', select([['', '仅文字 / 平安夜'], ...p.characters.map(character => [character.id, character.name])], person?.id || '', value => edit('选择夜晚人物', (item, target) => {
        const character = target.characters.find(candidate => candidate.id === value), result = item.results[index];
        if (character) { result.assetId = character.portraitId || ''; result.text = `${character.name} 在夜间退场了。`; }
        else { delete result.assetId; result.text = '昨夜无人退场。'; }
      }, false, row.at), `night-person-${index}`)),
      field('公布文字', textArea(row.text || '', value => edit('修改夜晚公布', item => { item.results[index].text = value; }, true, row.at), `result-text-${index}`, 2)),
      button('预览这条公布', () => preview(id, { seconds: scenePreviewTime(clip, row.at) }), 'play'));
      const player = person && p.layers.find(layer => layer.roster && villageCharacter(p, layer)?.id === person.id);
      if (player) content.append(button(`将${player.name}标记为夜晚退场`, () => commit('同步夜晚退场', target => {
        setRosterState(target, target.layers.find(layer => layer.id === player.id), id, 'killed');
      }, { clipId: id }), 'users'));
      content.append(button('删除这条公布', () => edit('删除夜晚公布', item => { item.results.splice(index, 1); repack(item); }), 'trash', 's-danger'));
    });
    content.append(button('添加一位死者', () => edit('添加夜晚公布', item => {
      item.results.splice(Math.max(0, item.results.findIndex(row => row.shot === 'black')), 0, { at: 0, shot: 'victim', text: '选择人物或填写公布文字。' }); repack(item);
    }), 'plus'), button('预览夜晚', () => preview(id, 'start'), 'play'), button('接下一句', () => add(), 'plus', 's-add s-next-speech'));
    return content;
  }

  function villageNotes(body, active) {
    const p = project(), clipId = active?.id || '';
    const boxes = p.layers.filter(item => item.type === 'text' && item.note?.groupId === 'village-final-notes');
    const layer = boxes.find(item => item.id === villageBoxId) || boxes[0];
    if (active) body.append(field('从哪段起更新', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), active.id,
      value => { choose(value); render(); }, 'notes-clip')));
    const add = button('新增文本框', () => commit('新增笔记文本框', target => {
      const panel = target.layers.find(item => item.id === 'village-final-note');
      const box = makeVillageNoteBody(target, panel);
      if (layer) {
        const line = layer.lineHeight || 38, bottom = panel ? panel.y + panel.h : target.height;
        const y = Math.max(boxes[0].y, Math.min(layer.y + Math.max(line * 2, 96), bottom - line * 2));
        let n = boxes.length + 1;
        while (boxes.some(item => item.name === `笔记框 ${n}`)) n++;
        Object.assign(box, { id: uid(), name: `笔记框 ${n}`, x: layer.x, y, w: layer.w,
          h: Math.max(line, Math.min(line * 4, bottom - y)) });
        for (const prop of ['fontSize','fontFamily','fontWeight','fontStyle','color','strokeWidth','strokeColor','letterSpacing','lineHeight','paragraphSpacing','textAlign','textScaleX','textFit']) {
          if (layer[prop] !== undefined) box[prop] = layer[prop]; else delete box[prop];
        }
      }
      if (clipId) { box.hidden = true; setNoteState(target, box, clipId, { hidden: false }); }
      target.layers.push(box);
      target.organization?.layers.find(group => group.members.includes(boxes[0]?.id || panel?.id))?.members.push(box.id);
      villageBoxId = box.id;
    }, { clipId }), 'plus');
    if (!layer) { body.append(add); villageWidth(body); return; }
    const state = noteState(p, layer, clipId);
    body.append(field('文本框', select(boxes.map(item => [item.id, item.name]), layer.id, id => { villageBoxId = id; render(); }, 'note-box')),
      node('div', 's-note-actions', [add, button(state.hidden ? '从本段显示' : '从本段隐藏', () => commit('更改笔记显隐', target => {
        setNoteState(target, target.layers.find(item => item.id === layer.id), clipId, { hidden: !state.hidden });
      }, { clipId })), deleteNoteBoxButton(layer, clipId)]));
    body.append(noteBoxEditor(layer, clipId, 'village-notes'));
    villageWidth(body);
  }

  function deleteNoteBoxButton(layer, clipId) {
    const remove = button('删除文本框（整局）', () => commit('删除笔记文本框', target => {
      target.layers = target.layers.filter(item => item.id !== layer.id);
      pruneOrganization(target);
    }, { clipId }), 'trash', 's-danger');
    remove.title = `删除「${layer.name}」及它在各段的笔记，可撤销`;
    return remove;
  }

  function noteBoxEditor(layer, clipId, editorKey) {
    const p = project();
    const editor = richNoteEditor(noteState(p, layer, clipId), editorKey, patch => commit('更新笔记', target => {
      setNoteState(target, target.layers.find(item => item.id === layer.id), clipId, patch);
    }, { keepInput: true, clipId }), { layer, fonts: fontOptions(p), onComposition: value => { composing = value; },
      loadFamily: ctx.textFamily && (fontFamily => ctx.textFamily(p, { fontFamily, fontWeight: layer.fontWeight })) });
    const update = layerPropertyEditor(layer.id, '调整笔记文本框');
    const layout = node('details', 's-note-box-layout', [node('summary', '', '文本框排版（整局）')]);
    layout.dataset.foldKey = layer.id;
    const name = node('input', 's-input'); name.value = layer.name; name.maxLength = 200;
    name.addEventListener('change', () => { if (name.value.trim()) update('name', name.value.trim()); });
    layout.append(field('名称', name));
    const grid = node('div', 'note-geometry-grid');
    for (const [key, label, min, max] of [['x','左',-32768,32768],['y','上',-32768,32768],['w','宽',1,32768],['h','高',1,32768]]) {
      const value = layer[key];
      grid.append(field(label + ' / px', liveNumber(value, min, max, (v, preview) => update(key, v, preview), 'note-box-' + key + '-' + layer.id)));
    }
    layout.append(grid, field('文字超出框时', select([['clip','保持字号和行距，裁切超出部分'], ['shrink','自动缩小以完整显示']],
      layer.textFit || 'clip', v => update('textFit', v === 'clip' ? undefined : v), 'note-fit-' + layer.id)));
    return node('section', 's-box-typography', [node('h3', '', '整框字体与间距'), typography(layer, update, true), editor, layout]);
  }

  function villagePlayers(body, active) {
    const p = project(), players = p.layers.filter(layer => rosterDefinition(p, layer));
    body.append(node('p', 's-guidance', '选头像修改姓名、立绘和头像；退场状态从当前片段开始生效，人数自动统计。'));
    if (active) body.append(field('生效片段', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), active.id,
      value => { choose(value); render(); }, 'roster-clip')));
    const grid = node('div', 's-roster-grid s-village-players');
    for (const player of players) {
      const state = rosterState(p, player, active?.id), asset = p.assets.find(item => item.id === rosterAssetId(p, player, active?.id));
      const selected = player.id === (players.find(item => item.id === rosterId) || players[0])?.id;
      const tile = button('', () => { rosterId = player.id; render(); }, '', `s-roster-person${selected ? ' is-selected' : ''}`);
      tile.setAttribute('aria-label', `编辑${player.name}`);
      tile.setAttribute('aria-pressed', String(selected));
      if (asset) { const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; tile.append(image); }
      tile.append(node('span', '', player.name));
      grid.append(node('div', 's-roster-entry', [tile, node('span', 's-roster-state-label', ROSTER_STATES.find(([id]) => id === state)[1])]));
    }
    body.append(grid);
    const player = players.find(item => item.id === rosterId) || players[0];
    if (player) {
      const person = villageCharacter(p, player);
      const update = (label, fn, keepInput = false) => commit(label, target => fn(target.layers.find(item => item.id === player.id), villageCharacter(target, player), target), { keepInput });
      const name = textArea(player.name, value => {
        if (value.trim()) update('修改姓名', (layer, character) => { layer.name = value; if (character) character.name = value; }, true);
      }, 'village-player-name', 1); name.maxLength = 120;
      name.addEventListener('blur', () => render());
      body.append(node('h3', 's-village-person-heading', player.name), field('姓名（生存表与发言共用）', name), rosterStatus(player, active));
      const images = node('div', 's-roster-images', [localImage('生存头像', player.roster.alive, value => cropAvatar(player.id, value), 'village-avatar-file')]);
      for (const [state, label] of ROSTER_STATES.slice(1)) images.append(localImage(label + '头像', player.roster[state], value => update('替换退场头像', layer => { layer.roster[state] = value; }), 'village-' + state + '-file'));
      body.append(node('section', 's-roster-portraits', [node('h3', '', '三种状态的头像图片'), images,
        node('p', 's-font-note', '图片设置用于整局。更换生存头像会重新生成两张红X退场图，也可分别更换退场图。')]));
      const extra = node('details', 's-roster-replace', [node('summary', '', '立绘、表情与名单设置')]);
      if (person) extra.append(localImage('发言立绘', person.portraitId, value => update('更换人物立绘', (_layer, character, target) => setDefaultPortrait(target, character, value)), 'village-portrait-file'),
        button('用立绘制作头像…', () => cropAvatar(player.id, person.portraitId), 'users'));
      extra.append(button('管理人物表情…', () => ctx.openCharacters(person?.id), 'users'));
      extra.append(button('从生存表移除此人', () => commit('移除生存表人物', target => {
        removeVillagePlayer(target, player.id);
      }), 'trash', 's-danger'), node('p', 's-font-note', '只移出生存表，已写好的发言和角色仍保留。'));
      body.append(extra);
    }
    if (players.length < 30) body.append(button('添加本局人物…', () => ctx.openPreparation?.(), 'plus'));
  }

  function cropAvatar(playerId, assetId) {
    const session = ctx.getSession?.();
    try {
      openAvatarEditor({ project: project(), assetId, onError: error => ctx.notify(error.message), onSave: ({ aliveSrc, deadSrc }) => {
        if (session !== ctx.getSession?.()) throw new Error('工程已切换，请重新选择头像。');
        const accepted = commit('保存头像取景', target => {
          const player = target.layers.find(item => item.id === playerId);
          if (!player?.roster) throw new Error('此玩家已移除。');
          const alive = uid(), dead = uid();
          target.assets.push({ id: alive, name: player.name + '生存头像', type: 'image', src: aliveSrc }, { id: dead, name: player.name + '退场头像', type: 'image', src: deadSrc });
          Object.assign(player.roster, { alive, executed: dead, killed: dead }); player.assetId = alive;
        });
        if (accepted === false) throw new Error('未保存，请重试。');
      } });
    } catch (error) { ctx.notify(error.message); }
  }

  function villageScene(body) {
    const p = project(), active = selectedClip(), date = p.layers.find(item => item.id === 'village-final-day');
    body.append(node('p', 's-guidance', '框体和文字位置已固定，选人写发言即可制作。'));
    if (date && (!date.hidden || date.note?.groupId !== PSD_DATE_GROUP)) body.append(field('本段起的日期', textArea(noteState(p, date, active?.id).text, value => commit('更新日期', target => {
      setNoteState(target, target.layers.find(item => item.id === date.id), active?.id || '', { text: value });
    }, { keepInput: true, clipId: active?.id }), 'village-day', 1)));
    const background = p.layers.find(item => item.sceneryBase);
    if (background) body.append(localImage('默认背景', background.assetId, value => commit('更换背景', target => { target.layers.find(item => item.id === background.id).assetId = value; }), 'village-background-file'));
    if (active) body.append(button('从本段换背景…', () => ctx.editScenery?.(active.id), 'image'));
    villageWidth(body);
    const subtitle = p.layers.find(item => item.type === 'subtitle');
    if (subtitle) {
      const sizes = [['30', '较小'], ['36', '标准'], ['42', '较大']];
      if (!sizes.some(([size]) => size === String(subtitle.fontSize))) sizes.push([String(subtitle.fontSize), `自定 · ${subtitle.fontSize} px`]);
      body.append(field('台词大小', select(sizes, String(subtitle.fontSize), value => commit('调整台词大小', target => {
        const layer = target.layers.find(item => item.id === subtitle.id);
        if (Math.abs(layer.lineHeight - layer.fontSize * 46 / 36) < 0.01) layer.lineHeight = Number(value) * 46 / 36;
        layer.fontSize = Number(value);
      }), 'village-text-size')));
    }
    body.append(node('p', 's-font-note', '姓名自动跟随发言者，长姓名自动适配；笔记自动换行。更多字库设置放在下方。'));
    fontSettings(body);
  }

  function openScriptImport() {
    openScriptImportDialog({ ctx, active: selectedClip(), commit, choose, node, button, textArea });
  }

  function refreshRows(clipId) {
    for (const row of ctx.root.querySelectorAll('[data-note-id]')) {
      const group = noteGroups(project(), selectedClip()?.id).find(item => item.id === row.dataset.noteId);
      if (group) row.querySelector('.s-note-title').textContent = (group.title ? noteState(project(), group.title, selectedClip()?.id).text : group.body?.name) || '未命名栏目';
    }
    for (const row of ctx.root.querySelectorAll('[data-speech-id]')) {
      const clip = project().clips.find(c => c.id === row.dataset.speechId);
      if (!clip) continue;
      row.querySelector('.s-segment-name').textContent = isSceneClip(clip) ? segmentLabel(clip) : project().characters.find(c => c.id === clip.characterId)?.name || '旁白';
      const total = row.querySelector('.s-vote-total');
      if (total) total.textContent = voteSummary(clip);
      for (const text of row.querySelectorAll('[data-cue-context]')) {
        const cue = clip.cues[Number(text.dataset.cueContext)];
        if (cue) text.textContent = pauseContext(clip, cue);
      }
    }
    const row = scriptRows.get(clipId), clip = project().clips.find(c => c.id === clipId);
    if (row && clip) refreshScriptRow(row, clip, project().characters.find(c => c.id === clip.characterId));
    if (tab === 'notes' && clip) {
      const changedNotes = project().layers.filter(layer => layer.type === 'text' && layer.id !== 'village-final-day'
        && noteDefinition(layer)?.changes.some(change => change.clipId === clipId));
      refreshScriptMarker(clip, project().clips.indexOf(clip), changedNotes);
    }
    if (clip && project().layers.some(layer => layer.type === 'audio')) refreshAudioRails(project());
    updateTime();
  }

  function updateTime() {
    const { clip, localTime } = frameAt(project(), ctx.getTime());
    const id = clip?.id, step = scriptSteps.get(id), playing = Boolean(ctx.isPlaying?.());
    if (id !== playingId) {
      const previous = scriptRows.get(playingId), current = scriptRows.get(id);
      previous?.classList.toggle('is-playing', false);
      current?.classList.toggle('is-playing', true);
      previous?.setAttribute('aria-description', '');
      current?.setAttribute('aria-description', '当前回放片段');
      scriptSteps.get(playingId)?.classList.toggle('is-playing', false);
      step?.classList.toggle('is-playing', true);
      if (step) step.querySelector('.script-audio-rails').append(playhead);
      else playhead.remove();
      const segment = ctx.root.querySelector('.s-segment');
      if (segment) segment.classList.toggle('is-playing', segment.dataset.speechId === id);
    }
    if (step) playhead.style.top = `${Math.min(100, localTime / (clipDuration(clip) || 1) * 100)}%`;
    if (playing && (!wasPlaying || id !== playingId)) step?.scrollIntoView({ block: 'nearest' });
    if (playing !== wasPlaying) ctx.scriptList?.classList.toggle('is-following-playback', playing);
    playingId = id;
    wasPlaying = playing;
  }

  function render() {
    if (editing || composing) return;
    const focused = document.activeElement;
    const focus = ctx.root.contains(focused) && focused?.dataset.simpleField ? {
      key: focused.dataset.simpleField, start: focused.selectionStart, end: focused.selectionEnd, scroll: focused.scrollTop,
    } : null;
    const scroll = ctx.root.scrollTop;
    const previousGrid = ctx.root.querySelector('.s-expr-grid');
    const gridScroll = previousGrid?.scrollTop ?? 0;
    for (const details of ctx.root.querySelectorAll('details')) folds.set(details.dataset.foldKey || details.className, details.open);
    ctx.root.classList.add('s-sidebar');
    ctx.root.setAttribute('aria-label', '制作面板');
    const tabs = node('div', 's-tabs');
    tabs.setAttribute('role', 'tablist');
    for (const [id, label] of [['speech', '本段'], ['notes', '笔记'], ['players', '玩家'], ['scene', '画面']]) {
      const choice = button(label, () => setTab(id), '', tab === id ? 'is-active' : '');
      choice.setAttribute('role', 'tab'); choice.setAttribute('aria-selected', String(tab === id)); tabs.append(choice);
    }
    const body = node('div', 's-body');
    if (tab === 'speech') speech(body);
    else if (tab === 'notes') notesSettings(body, selectedClip());
    else if (tab === 'players') rosterSettings(body, selectedClip());
    else scene(body);
    if (!isVillageProject(project()) && !isLockedStage(selectedClip()) && tab !== 'players') fontSettings(body);
    const footer = node('div', 's-footer', [button('管理角色', ctx.openCharacters, 'users')]);
    ctx.root.replaceChildren(tabs, body, ...(tab === 'speech' && !isVillageProject(project()) ? [footer] : []));
    for (const details of ctx.root.querySelectorAll('details')) details.open = folds.get(details.dataset.foldKey || details.className) || false;
    if (focus) {
      const input = [...ctx.root.querySelectorAll('[data-simple-field]')].find(n => n.dataset.simpleField === focus.key);
      if (input) {
        input.focus({ preventScroll: true });
        if (focus.start != null && input.tagName === 'TEXTAREA') input.setSelectionRange(focus.start, focus.end);
        input.scrollTop = focus.scroll;
      }
    }
    ctx.root.scrollTop = scroll;
    const grid = ctx.root.querySelector('.s-expr-grid');
    if (grid && grid.dataset.clipId === previousGrid?.dataset.clipId) grid.scrollTop = gridScroll;
    scriptList();
    updateTime();
  }

  function setTab(value, layer) {
    const reply = layer?.replyText || layer?.replyPart;
    const next = reply ? 'speech' : { 本段: 'speech', 对局脚本: 'speech', 发言: 'speech', 笔记: 'notes', 玩家: 'players', 画面: 'scene', 场景: 'scene', talk: 'speech', dialogue: 'speech' }[value] || value;
    if (!['speech', 'notes', 'players', 'scene'].includes(next)) return;
    if (layer && ['text', 'name', 'subtitle'].includes(layer.type)) fontLayerId = layer.id;
    if (layer && noteDefinition(layer)) noteId = noteDefinition(layer).groupId;
    if (layer?.note?.groupId === 'village-final-notes' && layer.type === 'text') villageBoxId = layer.id;
    if (layer && rosterDefinition(project(), layer)) {
      rosterId = layer.id;
      const fold = ctx.root.querySelector('.s-roster-replace');
      if (fold) fold.open = true;
      folds.set('s-roster-replace', true);
    }
    if (layer?.type === 'image' && layer.rosterCount) {
      const fold = ctx.root.querySelector('.s-roster-count-images');
      if (fold) fold.open = true;
      folds.set('s-roster-count-images', true);
    }
    if (reply) {
      const fold = ctx.root.querySelector('.s-reply');
      if (fold) fold.open = true;
      folds.set('s-reply', true);
    }
    tab = next; render();
    if (reply) ctx.root.querySelector(`[data-simple-field="reply-${layer.replyPart === 'name' ? 'speaker' : layer.replyPart === 'portrait' ? 'portrait' : 'text'}"]`)?.focus({ preventScroll: true });
    if (layer?.type === 'image' && layer.rosterCount) [...ctx.root.querySelectorAll('[data-simple-field]')].find(field => field.dataset.simpleField === layer.id)?.focus({ preventScroll: true });
  }

  function reset() {
    cancelAudioDrag?.();
    closeTransitionPresets();
    ctx.scriptList?.replaceChildren();
    activeId = ''; rosterId = ''; noteId = ''; fontLayerId = ''; listedId = ''; tab = 'speech'; composing = false; playingId = undefined; scriptRows.clear(); scriptSteps.clear(); scriptOrder = []; carets.clear(); cueTargets.clear(); openingSelections.clear(); textFields.clear(); folds.clear(); render();
  }

  return { render, setTab, updateTime, reset, previewPortrait, openTransitionPresets, openScriptImport, addSpeech: add };
}
