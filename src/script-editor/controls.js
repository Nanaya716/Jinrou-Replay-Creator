import { scrubField } from '../number-field.js';

export function node(tag, className = '', children = []) {
  const result = document.createElement(tag);
  result.className = className;
  if (typeof children === 'string') result.textContent = children;
  else result.append(...children.filter(Boolean));
  return result;
}

export function field(label, input) {
  const wrapper = node('label', 's-field', [node('span', 's-label', label), input]);
  return input.type === 'number' ? scrubField(wrapper, input) : wrapper;
}

export function select(options, value, change, key) {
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

export function number(value, min, max, change, key) {
  const result = node('input', 's-input s-number');
  result.type = 'number';
  result.min = String(min);
  result.max = String(max);
  result.step = '0.1';
  result.value = String(value);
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

export function createScriptControls({ icon, clearNumericPreview }) {
  let composing = false;

  function glyph(name) {
    const span = node('span', 's-icon');
    span.innerHTML = icon(name, 16);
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

  function liveNumber(value, min, max, change, key, scrubStep = 1) {
    const input = number(value, min, max, change, key);
    input.dataset.scrubStep = String(scrubStep);
    input.addEventListener('scrubpreview', () => change(input.valueAsNumber, true));
    input.addEventListener('scrubend', () => clearNumericPreview?.());
    return input;
  }

  return {
    glyph, button, iconButton, textArea, liveNumber,
    get composing() { return composing; },
    setComposing(value) { composing = value; },
  };
}
