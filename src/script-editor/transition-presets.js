import { node, field, number } from './controls.js';

export function openTransitionPresetDialog({ button, iconButton, textArea }, { presets, readDefaults, canSaveDefault, onSave }) {
  let draft = structuredClone(presets);
  const dialog = node('dialog', 'p-dialog s-sidebar s-transition-dialog');
  const close = () => dialog.remove();
  dialog.setAttribute('aria-label', '流程预设');
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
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
    if (canSaveDefault) form.append(checkbox('同时设为本机新工程默认', false, value => { saveDefault = value; }, 'preset-machine-default'));
    const actions = node('div', 's-preset-actions');
    const defaults = readDefaults?.();
    if (defaults) actions.append(button('载入本机默认', () => { draft = structuredClone(defaults); draw(); }));
    actions.append(button('取消', close), button('保存设置', () => {
      if (form.reportValidity?.() === false) return;
      if (onSave(draft, saveDefault) !== false) close();
    }, '', 's-preset-save'));
    form.append(actions);
    dialog.replaceChildren(node('div', 'p-dialog-header', [node('h2', '', '流程预设'), iconButton('关闭流程预设', close, 'x')]), form);
  }
  draw();
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
