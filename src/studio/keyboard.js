import { classifyShortcut, inputKind, isDirtyInput } from '../shortcuts.js';

function rememberValue(field) {
  field.dataset.committedValue = field.value;
  delete field.dataset.dirty;
}

function valid(field) {
  if (typeof field.checkValidity !== 'function' || field.checkValidity()) return true;
  field.reportValidity();
  return false;
}

export function bindStudioKeyboard(getContext, commands) {
  let lastInputWasKeyboard = false;
  let pointerRange = null;
  document.addEventListener('pointerdown', event => {
    lastInputWasKeyboard = false;
    const range = event.target?.closest?.('input[type="range"]');
    pointerRange = range && !range.closest('dialog') ? range : null;
  }, true);
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, () => {
      const range = pointerRange;
      pointerRange = null;
      if (range) setTimeout(() => { if (document.activeElement === range) range.blur(); }, 0);
    }, true);
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Tab') lastInputWasKeyboard = true;
  }, true);
  document.addEventListener('focusin', ({ target }) => {
    if (['number', 'text'].includes(inputKind(target))) rememberValue(target);
  }, true);
  document.addEventListener('input', ({ target }) => {
    if (!['number', 'text'].includes(inputKind(target))) return;
    target.dataset.committedValue ??= target.defaultValue ?? '';
    if (target.value !== target.dataset.committedValue) target.dataset.dirty = '1';
    else delete target.dataset.dirty;
  }, true);
  document.addEventListener('change', ({ target }) => {
    const kind = inputKind(target);
    if (kind === 'number' || kind === 'text') rememberValue(target);
    else if (kind === 'select' && !lastInputWasKeyboard && !target.closest('dialog')) target.blur();
  }, true);
  document.addEventListener('keydown', event => {
    if (event.isComposing || document.querySelector('dialog[open]')) return;
    const field = event.target;
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && inputKind(field) === 'number') {
      if (valid(field)) {
        event.preventDefault();
        field.blur();
      }
      return;
    }
    const intent = classifyShortcut(event, { ...getContext(), lastInputWasKeyboard });
    if (!intent) return;
    if (intent.action !== 'close-menu') event.preventDefault();
    if (intent.action === 'revert-input' || intent.action === 'blur-field') {
      const { field } = intent;
      if ((intent.action === 'revert-input' || intent.revert) && field.dataset.committedValue !== undefined) {
        field.value = field.dataset.committedValue;
      }
      delete field.dataset.dirty;
      delete field.dataset.pDirty;
      if (intent.action === 'blur-field') field.blur();
      return;
    }
    if (intent.commitField) {
      if (isDirtyInput(intent.commitField) && !valid(intent.commitField)) return;
      intent.commitField.blur();
    }
    if (intent.action === 'save') document.activeElement?.blur();
    commands[intent.action](intent);
  });
}
