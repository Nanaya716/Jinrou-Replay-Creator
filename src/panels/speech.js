import { uid } from '../model.js';
import { defaultPortraitExpression } from '../portrait-layout.js';
import { remapCuePositions } from '../speech-edit.js';
import { clipDuration, cueOffset, timeline } from '../timeline.js';
import { clock, element, field, note, selectInput, textInput } from './controls.js';

export function createSpeechInspector(ctx, { button, iconButton, numberInput, section }, openCharacters) {
  const carets = new Map();
  const findClip = (project, id) => project.clips.find(clip => clip.id === id);

  function mutateClip(id, label, mutate) {
    return ctx.commit(label, project => {
      const clip = findClip(project, id);
      if (clip) mutate(clip);
    });
  }

  function seekCue(id, index) {
    const span = timeline(ctx.getProject()).find(item => item.clip.id === id);
    const cue = span?.clip.cues[index];
    if (cue) ctx.seek(span.start + cueOffset(span.clip, index) + cue.pause);
  }

  function insertCue(id) {
    const clip = findClip(ctx.getProject(), id);
    if (!clip) return;
    // Text selection uses UTF-16. Cue positions count Unicode code points.
    const at = Array.from(clip.text.slice(0, carets.get(id) ?? clip.text.length)).length;
    if (clip.cues.some(cue => cue.at === at)) {
      ctx.notify(`第 ${at} 字后已有停顿，在下方修改即可。`);
      return;
    }
    const accepted = mutateClip(id, '插入字幕停顿', target => {
      target.cues.push({ at, pause: 0.6, expressionId: '' });
      target.cues.sort((a, b) => a.at - b.at);
    });
    if (accepted === false) return;
    seekCue(id, findClip(ctx.getProject(), id).cues.findIndex(cue => cue.at === at));
    ctx.notify(`已在第 ${at} 字后插入停顿。`);
  }

  function resetCuePortrait(id, index, characterId) {
    ctx.commit('切回角色默认立绘', project => {
      const person = project.characters.find(item => item.id === characterId);
      let expression = defaultPortraitExpression(person) || person.expressions.find(item =>
        item.name === '默认立绘' && item.assetId === person.portraitId && item.dx === 0 && item.dy === 0 && item.scale === 1);
      if (!expression) {
        expression = { id: uid(), name: '默认立绘', assetId: person.portraitId, dx: 0, dy: 0, scale: 1 };
        person.expressions.push(expression);
      }
      findClip(project, id).cues[index].expressionId = expression.id;
    });
  }

  function cueCard(id, cue, index, chars, character, options) {
    const prefix = `clip-${id}-cue-${index}`;
    function change(property, value) {
      return mutateClip(id, '编辑字幕停顿', clip => {
        if (clip.cues[index]) clip.cues[index][property] = value;
        clip.cues.sort((a, b) => a.at - b.at);
      });
    }
    function locate() {
      seekCue(id, index);
      const textarea = [...ctx.right.querySelectorAll('textarea')].find(node => node.dataset.pField === `clip-${id}-text`);
      if (!textarea) return;
      const offset = chars.slice(0, cue.at).join('').length;
      carets.set(id, offset);
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(offset, offset);
    }
    function changeExpression(value) {
      if (value === '__return_default__') resetCuePortrait(id, index, character.id);
      else change('expressionId', value);
      seekCue(id, index);
    }
    const before = chars.slice(Math.max(0, cue.at - 8), cue.at).join('');
    const after = chars.slice(cue.at, cue.at + 8).join('');
    const remove = () => mutateClip(id, '删除字幕停顿', clip => clip.cues.splice(index, 1));
    return element('div', 'p-cue-card', [
      element('div', 'p-cue-header', [
        button(`停顿 ${index + 1}`, locate, 'text-cursor', 'p-cue-locate'),
        iconButton(`删除停顿 ${index + 1}`, remove, 'x'),
      ]),
      element('p', 'p-cue-context', before + '│' + after),
      element('div', 'p-grid-2', [
        field('第几字后', numberInput(cue.at, n => change('at', Math.round(n)), prefix + '-at', { min: 0, max: chars.length })),
        field('停顿 / 秒', numberInput(cue.pause, n => change('pause', n), prefix + '-pause', { min: 0, max: 600, step: 0.1 })),
      ]),
      field('停顿后表情', selectInput(options, cue.expressionId || '', changeExpression, prefix + '-expression')),
    ]);
  }

  return function renderSpeechInspector(body, clip) {
    const project = ctx.getProject();
    const { id } = clip;
    const prefix = 'clip-' + id;
    const character = project.characters.find(person => person.id === clip.characterId);
    const speakers = [['', '未指定角色'], ...project.characters.map(person => [person.id, person.name])];
    const expressions = character?.expressions.map(expression => [expression.id, expression.name]) || [];
    const update = (property, value) => mutateClip(id, { textEdit: 'speech' }, target => { target[property] = value; });
    const changeSpeaker = value => mutateClip(id, '更换发言角色', target => {
      target.characterId = value;
      target.expressionId = '';
      for (const cue of target.cues) cue.expressionId = '';
    });
    const textarea = textInput(clip.text, (value, input) => {
      carets.set(id, input.selectionStart ?? value.length);
      mutateClip(id, '编辑发言文字', target => {
        target.cues = remapCuePositions(target.text, value, target.cues || []);
        target.text = value;
      });
    }, prefix + '-text', true);
    textarea.rows = 7;
    textarea.classList.add('p-speech-text');
    textarea.placeholder = '输入这段发言……';
    const saveCaret = () => carets.set(id, textarea.selectionStart ?? clip.text.length);
    for (const event of ['select', 'keyup', 'click', 'blur']) textarea.addEventListener(event, saveCaret);

    const sequence = String(project.clips.indexOf(clip) + 1).padStart(2, '0');
    body.append(
      element('div', 'p-clip-summary', [element('span', '', '发言 ' + sequence), element('span', 'p-meta', `${clipDuration(clip).toFixed(2)} 秒`)]),
      field('说话角色', selectInput(speakers, clip.characterId, changeSpeaker, prefix + '-character')),
      button(character ? '编辑角色与表情' : '创建角色', () => openCharacters(character?.id), 'users', 'p-wide p-subtle'),
      field('起始表情', selectInput([['', '默认立绘'], ...expressions], clip.expressionId || '', id => update('expressionId', id), prefix + '-expression')),
      field('发言内容', textarea),
      element('div', 'p-grid-2', [
        field('字速 / 字每秒', numberInput(clip.rate, n => update('rate', n), prefix + '-rate', { min: 0.1, max: 200, step: 0.1 })),
        field('结束停留 / 秒', numberInput(clip.hold, n => update('hold', n), prefix + '-hold', { min: 0, max: 600, step: 0.1 })),
      ]),
    );
    const chars = Array.from(clip.text);
    const options = [['', '保持当前表情'], ...(character?.portraitId ? [['__return_default__', '切回默认立绘']] : []), ...expressions];
    const cards = clip.cues.map((cue, index) => cueCard(id, cue, index, chars, character, options));
    body.append(section('停顿与表情切换', [
      button('在文字光标处插入停顿', () => insertCue(id), 'pause', 'p-wide'),
      note('先点击上方文字中的断句位置，再插入停顿。字幕到这里时暂停；停顿结束后切换指定表情并继续。「切回默认立绘」会生成一个可复用的默认表情。'),
      element('div', 'p-cue-list', cards),
    ], 'clip-cues'));
    const span = timeline(project).find(item => item.clip.id === id);
    if (span) body.append(button(`定位这条发言 · ${clock(span.start)}`, () => ctx.seek(span.start), 'locate-fixed', 'p-wide p-subtle'));
  };
}
