import { createDragSession, dragThreshold } from './vendor/ui-sdk/drag-and-drop/pointer.js';
import { stepValue } from './vendor/ui-sdk/number/steps.js';

const gesture = createDragSession();
export const cancelNumberScrub = () => gesture.cancel();

function startScrub(event, input) {
  if (!gesture.accepts(event) || input.disabled || input.readOnly) return;
  const doc = input.ownerDocument;
  if (event.target === input && doc.activeElement === input) return;
  event.preventDefault();

  // Finishing a typed edit can rebuild the inspector, including the field just pressed.
  const focused = doc.activeElement;
  if (focused?.matches('input,textarea,select,[contenteditable=true]')) {
    focused.blur();
    if (!input.isConnected) {
      const key = [...input.attributes].find(a => ['data-p-field', 'data-prep-field', 'data-simple-field'].includes(a.name));
      input = key && doc.querySelector(`input[${key.name}="${CSS.escape(key.value)}"]`);
      if (!input || input.disabled || input.readOnly) return;
    }
  }

  const field = input.closest('label');
  const original = input.value;
  const initial = original === '' ? Number(input.dataset.scrubStart ?? 0) : input.valueAsNumber;
  if (!Number.isFinite(initial)) return;
  const range = {
    min: Number(input.dataset.scrubMin ?? (input.min || -Infinity)),
    max: Number(input.max || Infinity),
    step: Number(input.dataset.scrubStep || input.step) || 1,
  };
  let value = initial, distance = 0, dragging = false;
  const view = doc.defaultView;
  view.addEventListener('blur', cancelNumberScrub);
  gesture.start(field, event, {
    threshold: dragThreshold,
    cancelOnEscape: true,
    onStart() {
      dragging = true;
      field.classList.add('scrubbing');
    },
    onMove(sample) {
      distance += sample.movementX * (sample.event.shiftKey ? 10 : sample.event.altKey ? 0.1 : 1);
      const steps = Math.trunc(distance / 2);
      if (!steps) return;
      distance -= steps * 2;
      const next = stepValue(value, steps, range);
      if (next === value) return;
      value = next;
      input.value = String(value);
      input.dispatchEvent(new Event('scrubpreview', { bubbles: true }));
    },
    onEnd(_up, canceled) {
      view.removeEventListener('blur', cancelNumberScrub);
      field.classList.remove('scrubbing');
      if (!dragging) {
        if (!canceled && input.isConnected) {
          input.focus({ preventScroll: true });
          input.select();
        }
        return;
      }
      const commit = !canceled && input.isConnected && value !== initial;
      if (!commit) input.value = original;
      input.dispatchEvent(new CustomEvent('scrubend', { bubbles: true, detail: { commit } }));
      if (commit) input.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });
}

export function scrubField(label, input) {
  label.classList.add('numeric-field');
  label.title = '左右拖动调整，单击数字输入。Shift 加快，Alt 微调，Esc 取消拖动。';
  label.addEventListener('pointerdown', event => startScrub(event, input));
  return label;
}
