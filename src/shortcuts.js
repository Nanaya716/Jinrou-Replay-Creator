const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email', 'password']);
const NON_TEXT_INPUT_TYPES = new Set(['range', 'checkbox', 'radio', 'color', 'file']);
const SPACE_SAFE_NON_TEXT_TYPES = new Set(['range', 'color']);
const KEYBOARD_INTERACTIVE_SELECTOR = 'button,a,summary,[role="option"],[role="tab"],[role="menuitem"]';
const FIELD_SELECTOR = 'input,textarea,select,[contenteditable="true"],[contenteditable=""]';

export const COALESCABLE_LABELS = new Set([
  '编辑发言',
  '更新笔记',
  '编辑回复引用',
  '修改姓名',
  '修改公布内容',
  '修改夜晚开场',
  '修改夜晚公布',
  '修改右方报告',
  '修改标题',
  '修改正文',
  '修改开场文字',
  '编辑文字',
]);

export function inputKind(element) {
  if (!element) return 'none';
  const tag = String(element.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || element.isContentEditable || element.contentEditable === 'true') return 'live-text';
  if (tag === 'SELECT') return 'select';
  if (tag === 'INPUT') {
    const type = String(element.type || 'text').toLowerCase();
    if (type === 'number') return 'number';
    if (NON_TEXT_INPUT_TYPES.has(type)) return type;
    if (TEXT_INPUT_TYPES.has(type)) return 'text';
    return type;
  }
  return 'none';
}

export function isDirtyInput(element) {
  return element?.dataset?.dirty === '1' || element?.dataset?.pDirty === '1';
}

function isKeyboardFocused(element, lastInputWasKeyboard) {
  if (!element) return false;
  if (lastInputWasKeyboard === false) return false;
  try {
    if (typeof element.matches === 'function') return element.matches(':focus-visible');
  } catch { /* Non-browser mock DOMs fall back to lastInputWasKeyboard. */ }
  return Boolean(lastInputWasKeyboard);
}

export function classifyShortcut(event, { preparing = false, menuOpen = false, lastInputWasKeyboard = false } = {}) {
  if (!event || event.isComposing || event.altKey) return null;
  const mod = Boolean(event.ctrlKey || event.metaKey);
  const shift = Boolean(event.shiftKey);
  const key = String(event.key || '').toLowerCase();

  if (mod && key === 's') return { action: 'save', asCopy: shift };
  if (mod && key === 'o') return { action: 'open' };

  const target = event.target;
  const field = target?.closest?.(FIELD_SELECTOR) || null;
  const kind = inputKind(field);

  if (key === 'escape' && !mod) {
    if (menuOpen) return { action: 'close-menu' };
    if (field) return { action: 'blur-field', field, revert: isDirtyInput(field) };
    return { action: 'close-menu' };
  }

  if (mod && (key === 'z' || key === 'y')) {
    const isRedo = key === 'y' || (key === 'z' && shift);
    if (!field) return { action: isRedo ? 'redo' : 'undo' };
    if (kind === 'live-text' || kind === 'select' || NON_TEXT_INPUT_TYPES.has(kind)) {
      return { action: isRedo ? 'redo' : 'undo' };
    }
    if (kind === 'number') {
      if (!isRedo && isDirtyInput(field)) return { action: 'revert-input', field };
      return { action: isRedo ? 'redo' : 'undo' };
    }
    if (kind === 'text') {
      if (isDirtyInput(field)) return null;
      return { action: isRedo ? 'redo' : 'undo' };
    }
    return { action: isRedo ? 'redo' : 'undo' };
  }

  if (key === ' ' && !mod && !shift) {
    if (preparing || menuOpen) return null;
    if (field) {
      if (kind === 'live-text' || kind === 'text') return null;
      if (kind === 'number') return { action: 'play', commitField: field };
      if (SPACE_SAFE_NON_TEXT_TYPES.has(kind)) return { action: 'play' };
      if (kind === 'select' || kind === 'checkbox' || kind === 'radio') {
        return isKeyboardFocused(field, lastInputWasKeyboard) ? null : { action: 'play' };
      }
      return null;
    }
    const control = target?.closest?.(KEYBOARD_INTERACTIVE_SELECTOR) || null;
    if (!control || target?.closest?.('#tracks,#script-list') || !isKeyboardFocused(control, lastInputWasKeyboard)) {
      return { action: 'play' };
    }
    return null;
  }

  if (field || preparing || menuOpen) return null;

  if (mod && key === 'd') return { action: 'duplicate' };
  if (!mod && key === 'delete') return { action: 'remove' };
  if (!mod && !shift && key === 'arrowleft') return { action: 'step-back' };
  if (!mod && !shift && key === 'arrowright') return { action: 'step-forward' };
  if (!mod && !shift && key === 'home') return { action: 'seek-start' };
  if (!mod && !shift && key === 'end') return { action: 'seek-end' };
  return null;
}

export function shouldCoalesceHistory(previous, next, windowMs = 800) {
  if (!previous || !next) return false;
  if (!COALESCABLE_LABELS.has(next.label)) return false;
  if (previous.label !== next.label) return false;
  if (previous.selectionKey !== next.selectionKey) return false;
  return next.at - previous.at <= windowMs;
}
