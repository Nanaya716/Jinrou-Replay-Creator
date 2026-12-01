import { scrubField } from '../number-field.js';

export const clock = seconds => `${Math.floor(Math.max(0, seconds) / 60).toString().padStart(2, '0')}:${(Math.max(0, seconds) % 60).toFixed(2).padStart(5, '0')}`;

export function element(tag, className = '', children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (typeof children === 'string') node.textContent = children;
  else node.append(...(Array.isArray(children) ? children.filter(Boolean) : [children]));
  return node;
}

export function key(node, value) {
  node.dataset.pField = value;
  return node;
}

export function field(label, control, className = '') {
  const row = element('label', `p-field ${className}`, [element('span', 'p-label', label), control]);
  if (control.type === 'number') scrubField(row, control);
  return row;
}

export function textInput(value, change, fieldKey, multiline = false, eventName = 'input') {
  const node = key(element(multiline ? 'textarea' : 'input', 'p-input'), fieldKey);
  if (!multiline) node.type = 'text';
  else node.rows = 4;
  node.value = value ?? '';
  node.maxLength = multiline ? 20000 : 200;
  let composing = false, previous = node.value;
  const changed = () => {
    if (composing || node.value === previous) return;
    delete node.dataset.pDirty;
    previous = node.value;
    change(node.value, node);
  };
  node.addEventListener('input', event => {
    node.dataset.pDirty = '1';
    if (eventName === 'input' && !event.isComposing) changed();
  });
  node.addEventListener('compositionstart', () => { composing = true; });
  node.addEventListener('compositionend', () => { composing = false; if (eventName === 'input') changed(); });
  if (eventName !== 'input') node.addEventListener(eventName, changed);
  return node;
}

export function nameInput(value, change, fieldKey) {
  return textInput(value, (text, node) => {
    if (!text.trim()) { node.setCustomValidity('名称不能为空。'); node.reportValidity(); return; }
    node.setCustomValidity(''); change(text.trim());
  }, fieldKey, false, 'change');
}

export function selectInput(options, value, change, fieldKey) {
  const node = key(element('select', 'p-input p-select'), fieldKey);
  for (const [id, title] of options) {
    const option = element('option', '', title);
    option.value = id;
    node.append(option);
  }
  node.value = value ?? '';
  node.addEventListener('change', () => change(node.value));
  return node;
}

export function checkInput(label, checked, change, fieldKey) {
  const input = key(element('input'), fieldKey);
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => change(input.checked));
  return element('label', 'p-check', [input, element('span', '', label)]);
}

export function note(text) { return element('p', 'p-note', text); }

export function createPanelControls(ctx, render) {
  const folds = new Map();

  function icon(name, size = 16) {
    const node = element('span', 'p-icon');
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = ctx.icon(name, size);
    return node;
  }

  function button(label, action, iconName = '', className = '') {
    const glyph = iconName && (typeof iconName === 'string' ? icon(iconName) : iconName);
    const node = element('button', `p-button ${className}`, [glyph, element('span', '', label)]);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function iconButton(label, action, iconName, className = '') {
    const node = button(label, action, iconName, `p-icon-button ${className}`);
    node.title = label;
    node.setAttribute('aria-label', label);
    return node;
  }

  function numberInput(value, change, fieldKey, { min = -32768, max = 32768, step = 1, optional = false } = {}) {
    const node = key(element('input', 'p-input p-number'), fieldKey);
    node.type = 'number';
    node.min = String(min);
    node.max = String(max);
    node.step = String(step);
    node.value = value == null ? '' : String(Math.round(value * 1000) / 1000);
    node.addEventListener('input', () => { node.dataset.pDirty = '1'; });
    node.addEventListener('change', () => {
      delete node.dataset.pDirty;
      if (optional && node.value === '') return change(undefined);
      const n = Number(node.value);
      if (node.value === '' || !Number.isFinite(n)) { ctx.notify('请输入有效数字。'); render(); return; }
      change(Math.max(min, Math.min(max, n)));
    });
    return node;
  }

  function previewNumber(value, change, fieldKey, options) {
    const input = numberInput(value, n => change(n, ctx.commit), fieldKey, options);
    input.addEventListener('scrubpreview', () => change(input.valueAsNumber, (_label, mutate) => ctx.previewNumeric?.(mutate)));
    input.addEventListener('scrubend', () => ctx.clearNumericPreview?.());
    return input;
  }

  function section(title, children, sectionKey = title) {
    const node = element('details', 'p-section');
    node.open = folds.get(sectionKey) !== false;
    node.append(element('summary', 'p-section-title', [element('span', '', title), icon('chevron-down', 13)]), element('div', 'p-section-content', children));
    node.addEventListener('toggle', () => { folds.set(sectionKey, node.open); });
    return node;
  }

  function empty(title, description, action) {
    return element('div', 'p-empty', [icon('layers', 30), element('strong', '', title), note(description), action]);
  }

  function assetSelect(value, change, fieldKey, types = ['image'], blank = '未设置', required = false) {
    const options = ctx.getProject().assets
      .filter(asset => types.includes(asset.type))
      .map(asset => [asset.id, asset.name]);
    if (!required) options.unshift(['', blank]);
    return selectInput(options, value, change, fieldKey);
  }

  return { icon, button, iconButton, numberInput, previewNumber, section, empty, assetSelect };
}
