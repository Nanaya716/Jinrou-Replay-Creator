import { clipDuration, scenePreviewTime } from '../model.js';
import { fontOptions } from '../font-controls.js';
import { revealEntryStart, revealStillTime, revealTitleStyle, defaultJobColor, newRevealEntry } from '../reveal.js';
import { node, field, number, select } from './controls.js';

function revealTitleControls(clip, project, button, editClip, preview) {
  const titleStyle = revealTitleStyle(project, clip);
  const titlePreview = { seconds: scenePreviewTime(clip) };
  const editTitle = (key, value) => editClip(clip.id, '调整役职公布标题', target => {
    target.revealTitleStyle = { ...target.revealTitleStyle, [key]: value };
  }, { position: titlePreview });
  const titleColor = node('input', 's-input s-job-color');
  titleColor.type = /^#[\da-f]{6}$/i.test(titleStyle.color) ? 'color' : 'text';
  titleColor.value = titleStyle.color;
  titleColor.dataset.simpleField = 'reveal-title-color';
  titleColor.addEventListener('change', () => editTitle('color', titleColor.value));
  return node('fieldset', 's-reveal-title', [node('legend', '', '役职公布标题'),
    field('字体', select(fontOptions(project), titleStyle.fontFamily, value => editTitle('fontFamily', value), 'reveal-title-font')),
    node('div', 'note-geometry-grid', [
      field('字号 / px', number(titleStyle.fontSize, 6, 600, value => editTitle('fontSize', value), 'reveal-title-font-size')),
      field('颜色', titleColor),
    ]),
    button('预览标题', () => preview(clip.id, titlePreview), 'monitor'),
  ]);
}

export function createRevealEditor({ button, textArea }, { editClip, render, preview, playFrom }) {
  const revealSelections = new Map();

  return function renderReveal(clip, project) {
    const id = clip.id;
    const list = clip.revealEntries;
    const characters = new Map(project.characters.map(person => [person.id, person]));
    const rowLabel = row => characters.get(row.characterId)?.name || '未命名';
    const current = Math.max(0, Math.min(list.length - 1, revealSelections.get(id) ?? 0));
    const currentRow = list[current];
    const changeIndex = index => {
      revealSelections.set(id, index);
      render();
      preview(id, { seconds: revealStillTime(index) });
    };
    const changeRows = (label, index, mutate) => {
      const next = structuredClone(list);
      mutate(next);
      revealSelections.set(id, index);
      const position = next.length ? { seconds: revealStillTime(index) } : undefined;
      editClip(id, label, item => {
        item.revealEntries = next;
        item.duration = clipDuration(item);
      }, { position });
    };
    const edit = (fieldName, value, keepInput = true) => editClip(id, '修改揭晓内容', item => {
      const row = item.revealEntries[current];
      if (value === undefined) delete row[fieldName];
      else row[fieldName] = value;
    }, { keepInput, position: { seconds: revealStillTime(current) } });
    const area = (label, fieldName, rows, hint) => {
      const input = textArea(currentRow[fieldName], value => edit(fieldName, value), `reveal-${fieldName}`, rows);
      input.maxLength = 200;
      input.placeholder = hint;
      return field(label, input);
    };
    const move = (from, to) => {
      if (from === to || !list[from] || !list[to]) return;
      changeRows('调整公布顺序', to, rows => { rows.splice(to, 0, rows.splice(from, 1)[0]); });
    };
    const editor = node('div', 's-editor s-scene-editor');
    editor.append(revealTitleControls(clip, project, button, editClip, preview));
    const recorded = new Set(list.map(row => row.characterId));
    const missing = project.characters.filter(person => !recorded.has(person.id));
    const rosterOrder = project.layers.flatMap(layer => layer.roster?.characterId ? [layer.roster.characterId] : []);
    const candidates = [...new Set([...rosterOrder, ...missing.map(person => person.id)])].filter(id => characters.has(id) && !recorded.has(id));
    const useRoster = button('带入本局名单', () => changeRows('带入揭晓名单', current, rows => rows.push(...candidates.map(newRevealEntry))), 'users');
    useRoster.disabled = !candidates.length;
    editor.append(useRoster);
    if (missing.length) editor.append(field('添加角色', select([['', '选择角色…'], ...missing.map(person => [person.id, person.name])], '', person => {
      if (person) changeRows('添加揭晓角色', list.length, rows => rows.push(newRevealEntry(person)));
    }, 'reveal-add-character')));
    if (!project.characters.length) editor.append(node('p', 's-guidance', '在「玩家」添加角色后即可填写揭晓内容。'));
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
      playFrom(id, revealEntryStart(current));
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
      choices.set(currentRow.portraitId, project.assets.find(asset => asset.id === currentRow.portraitId)?.name || '已选立绘');
    }
    const framing = currentRow.framing || { dx: 0, dy: 0, scale: 1 };
    const offset = (label, key, min, max, multiplier = 1) => field(label, number(framing[key] * multiplier, min, max,
      value => edit('framing', { ...framing, [key]: value / multiplier }, false), `reveal-${key}`));
    editor.append(field('片尾立绘', select([['default', '默认立绘'], ['none', '仅文字'], ...choices],
      currentRow.portraitId === undefined ? 'default' : currentRow.portraitId || 'none', value => edit('portraitId', value === 'default' ? undefined : value === 'none' ? '' : value, false), 'reveal-portrait')),
      node('div', 's-preset-grid', [offset('左右 / px', 'dx', -1000, 1000), offset('上下 / px', 'dy', -1000, 1000), offset('缩放 / %', 'scale', 25, 400, 100)]));
    return editor;
  };
}
