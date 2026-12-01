import { isSceneClip, uid } from '../model.js';
import { remapCuePositions } from '../speech-edit.js';
import { makePortraitExpression } from '../portrait-layout.js';
import { isVillageProject } from '../village-kit.js';
import { openPortraitEditor } from '../portrait-editor.js';
import { openPortraitLibraryDialog } from '../preparation.js';
import { defaultPortraitChoice, renderExpressionPicker } from './expression-picker.js';
import { renderReplyEditor } from './reply-editor.js';
import { node, field, number, select } from './controls.js';

export function pauseContext(clip, cue) {
  const chars = [...clip.text];
  return `${chars.slice(Math.max(0, cue.at - 8), cue.at).join('')} │ ${chars.slice(cue.at, cue.at + 6).join('')}`;
}

export function createSpeechEditor(ctx, controls, { editClip, render, preview, selectedClip, addSpeech, localImage, imageChoice }) {
  const { button, iconButton, textArea } = controls;
  const project = () => ctx.getProject();
  const carets = new Map();
  const cueTargets = new Map();

  function selectSegment(id, index) {
    cueTargets.set(id, index);
    preview(id, index < 0 ? 'start' : index);
    render();
  }

  function editSpeech(id, label, mutate, options) {
    const clip = project().clips.find(item => item.id === id);
    const position = options?.position;
    const previous = cueTargets.get(id);
    // Explicit portrait edits also select the segment they are editing. Timing-only
    // edits keep the user's portrait selection and the active input intact.
    const selectsSegment = clip && !isSceneClip(clip) && !options?.keepInput &&
      (position === 'start' || Number.isInteger(position));
    if (selectsSegment) cueTargets.set(id, position === 'start' ? -1 : position);
    const accepted = editClip(id, label, mutate, options);
    if (accepted === false && selectsSegment) {
      if (previous === undefined) cueTargets.delete(id);
      else cueTargets.set(id, previous);
      render();
    }
    return accepted;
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
    if (editSpeech(id, '插入停顿', target => {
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
    editSpeech(id, '按句尾插入停顿', target => {
      for (const at of splits) target.cues.push({ at, pause: 1, expressionId: '' });
      target.cues.sort((a, b) => a.at - b.at);
    }, { position: 'start' });
  }

  function speechSegments(clip) {
    const chars = [...clip.text];
    const boundaries = [0, ...clip.cues.map(cue => cue.at), chars.length];
    let expressionId = clip.expressionId || '';
    return boundaries.slice(1).map((end, index) => {
      const cueIndex = index - 1;
      expressionId = clip.cues[cueIndex]?.expressionId || expressionId;
      return {
        cueIndex, expressionId,
        label: '第 ' + (index + 1) + ' 段',
        text: chars.slice(boundaries[index], end).join('').replace(/\s+/g, ' ').trim(),
      };
    });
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
    editSpeech(id, '更换停顿表情', (clip, p) => {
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

  function renderSpeech(clip) {
    const id = clip.id;
    const p = project();
    const character = p.characters.find(c => c.id === clip.characterId);
    const expressions = (character?.expressions || []).map(e => [e.id, e.name]);
    const segments = speechSegments(clip);
    const activeSeg = activeCueIndex(clip);
    const activeExpressionId = segments[activeSeg + 1].expressionId;
    const text = textArea(clip.text, (value, input) => {
      carets.set(id, input.selectionStart);
      editSpeech(id, { textEdit: 'speech' }, target => {
        target.cues = remapCuePositions(target.text, value, target.cues);
        target.text = value;
      }, { keepInput: true });
    }, 'speech-text', 6);
    text.placeholder = '输入这句发言…';
    for (const event of ['select', 'keyup', 'click', 'blur']) {
      text.addEventListener(event, () => { carets.set(id, text.selectionStart); });
    }
    const expressionPicker = renderExpressionPicker(clip, character, p, {
      activeSeg, segments, button,
      selectSegment: index => selectSegment(id, index),
      pickExpression(value) {
        if (activeSeg >= 0) return cueExpression(id, activeSeg, value);
        editSpeech(id, '更换表情', target => { target.expressionId = value === '__default__' ? '' : value; }, { position: 'start' });
      },
    });
    const content = node('div', 's-editor', [
      node('div', 's-speaker-fields', [
        field('发言者', select([['', '旁白'], ...p.characters.map(c => [c.id, c.name])], clip.characterId, value => editSpeech(id, '更换发言者', target => {
          target.characterId = value; target.expressionId = ''; target.cues.forEach(c => { c.expressionId = ''; });
        }), 'speaker')),
        expressions.length && field('开头表情', select([['', '默认立绘'], ...expressions], clip.expressionId, value => editSpeech(id, '更换表情', target => { target.expressionId = value; }, { position: 'start' }), 'expression')),
      ]),
      expressionPicker,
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
        selectSegment(id, index);
      }, '', `s-pause-pick${activeSeg === index ? ' is-active' : ''}`) : null;
      const heading = node('div', 's-pause-heading', [
        node('span', 's-pause-badge', `第 ${index + 2} 段`),
        context,
        focusSeg,
        iconButton('删除停顿', () => editSpeech(id, '删除停顿', target => {
          target.cues.splice(index, 1);
          if ((cueTargets.get(id) ?? -1) >= target.cues.length) cueTargets.set(id, target.cues.length - 1);
        }), 'x'),
      ]);
      const segPreview = seg?.text ? node('p', 's-pause-seg-text', `本段台词：${seg.text}`) : null;
      const pauseControls = node('div', 's-pause-controls', [
        field('停顿 / 秒', number(cue.pause, 0, 600, value => editSpeech(id, '调整停顿', target => { target.cues[index].pause = value; }, { keepInput: true, position: index }), `pause-${index}`)),
        expressions.length || character?.portraitId ? field(`第 ${index + 2} 段立绘`, select([
          ['', '保持上段'], ...(character?.portraitId ? [['__default__', '默认立绘']] : []), ...expressions,
        ], cue.expressionId, value => cueExpression(id, index, value), `cue-expression-${index}`)) : null,
      ]);
      cues.append(node('div', `s-pause${activeSeg === index ? ' is-active' : ''}`, [heading, segPreview, pauseControls]));
    });
    content.append(cues);
    const timing = node('details', 's-timing', [node('summary', '', '语速与句尾'), node('div', 's-timing-fields', [
      field('每秒字数', number(clip.rate, 0.1, 200, value => editSpeech(id, '调整语速', target => { target.rate = value; }, { keepInput: true }), 'rate')),
      field('句尾停留 / 秒', number(clip.hold, 0, 600, value => editSpeech(id, '调整句尾', target => { target.hold = value; }, { keepInput: true }), 'hold')),
    ])]);
    content.append(node('div', 's-write-actions', [button('预览本句', () => { preview(id, 'start'); void ctx.play?.(); }, 'play', 's-preview-speech'),
      button('接下一句', () => addSpeech(), 'plus', 's-add s-next-speech')]), renderReplyEditor(clip, ctx, controls, { editClip: editSpeech, preview, imageChoice }), timing);
    if (isVillageProject(p) && character) content.append(
      node('details', 's-speech-expressions', [
        node('summary', '', '立绘与表情图片'),
        button('调整人物立绘…', () => openPortraitEditor(ctx, character.id, activeExpressionId)),
        button('从内置立绘库选择…', () => void openPortraitLibraryDialog(ctx, character.id), 'folder'),
        localImage('导入后可在表情列表重复使用', character.portraitId, assetId => editSpeech(id, '添加人物表情', (item, target) => {
          const person = target.characters.find(candidate => candidate.id === item.characterId);
          if (!person) return;
          const expression = makePortraitExpression(target, assetId);
          person.expressions.push(expression); item.expressionId = expression.id;
          if (!person.portraitId) { person.portraitId = assetId; person.defaultExpressionId = expression.id; }
        }, { position: 'start' }), 'village-expression-file'),
      ]));
    return content;
  }

  return {
    render: renderSpeech,
    previewPortrait,
    expressionFor: (clip, selected) => segmentExpressionId(clip, selected ? activeCueIndex(clip) : -1),
    reset() {
      carets.clear();
      cueTargets.clear();
    },
  };
}
