import { uiMessages } from '../i18n.js';

export const SAMPLE_RATE = 48000;
export const MAX_AUDIO_BYTES = 128 * 1024 * 1024;
export const abort = signal => {
  if (signal?.aborted) throw new DOMException(uiMessages().export.cancelled, 'AbortError');
};

export function cancellable(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const cancel = () => {
      cleanup();
      reject(new DOMException(uiMessages().export.cancelled, 'AbortError'));
    };
    const cleanup = () => signal.removeEventListener('abort', cancel);
    signal.addEventListener('abort', cancel, { once: true });
    Promise.resolve(promise).then(
      value => {
        cleanup();
        resolve(value);
      },
      error => {
        cleanup();
        reject(error);
      }
    );
    if (signal.aborted) cancel();
  });
}

export const exportFileStem = value =>
  String(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .slice(0, 90) || 'Replay';
