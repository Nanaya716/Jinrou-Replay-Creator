import { scenePreviewTime } from '../model.js';
import { setRosterState } from '../roster.js';
import { isVillageProject } from '../village-kit.js';
import { node, field, select } from './controls.js';

function portraitOptions(project, selectedId) {
  const choices = new Map([['', '不显示立绘（纯文字）']]);
  const add = (id, name) => {
    if (id && !choices.has(id)) choices.set(id, name);
  };
  for (const person of project.characters) {
    add(person.portraitId, person.name + ' · 默认立绘');
    for (const expression of person.expressions || []) add(expression.assetId, person.name + ' · ' + expression.name);
  }
  for (const asset of project.assets) {
    if (asset.type === 'image') add(asset.id, asset.name);
  }
  add(selectedId, '当前已选图片');
  return [...choices];
}

export function renderExecutionEditor(clip, { button, textArea }, { getProject, editClip, preview, commit, notify, addNightDiscussion, addSpeech }) {
  const id = clip.id;
  const p = getProject();
  const position = { seconds: scenePreviewTime(clip, 0) };
  const edit = (label, mutate, keepInput = false) => editClip(id, label, mutate, { keepInput, position });
  const content = node('div', 's-editor s-scene-editor s-preset-scene');
  const currentPortraitId = clip.results?.[0]?.assetId || '';
  const wordingValue = clip.wordingOverride ?? (clip.results?.[0]?.text || '');
  const wording = textArea(wordingValue, value => edit('修改本段公布文字', item => {
    if (value) item.wordingOverride = value;
    else delete item.wordingOverride;
  }, true), 'execution-wording', 2);
  wording.maxLength = 19800;
  wording.placeholder = '自由填写公布文字，例如：射命丸文 被处刑了。';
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
    field('死亡立绘（灰阶显示，贴合画面底部）', select(portraitOptions(p, currentPortraitId), currentPortraitId, value => edit('更换处刑灰阶立绘', item => {
      if (!item.results?.length) item.results = [{ at: 0, text: '' }];
      if (value) item.results[0].assetId = value;
      else delete item.results[0].assetId;
    }), 'execution-portrait')),
    field('关联生存表姓名（用于同步退场状态）', name),
    button('预览处刑', () => preview(id, position), 'play'),
  );
  if (isVillageProject(p)) {
    const matches = p.layers.filter(layer => layer.roster && layer.name === clip.executionTarget);
    if (matches.length === 1) content.append(button('在生存表标记为白天退场', () => {
      const targetName = getProject().clips.find(item => item.id === id)?.executionTarget;
      const current = getProject().layers.filter(layer => layer.roster && layer.name === targetName);
      if (current.length !== 1) { notify('请先选择唯一对应的玩家，再同步退场。'); return; }
      commit('同步处刑状态', target => setRosterState(target, target.layers.find(layer => layer.id === current[0].id), id, 'executed'), { clipId: id });
    }, 'users'));
  }
  content.append(node('p', 's-font-note', '黑底白字位于上方，灰阶立绘贴合底部；公布文字完全由作者自由编写。'),
    button('夜间讨论…', () => addNightDiscussion?.(id), 'night'));
  content.append(button('接下一句', () => addSpeech(), 'plus', 's-add s-next-speech'));
  return content;
}
