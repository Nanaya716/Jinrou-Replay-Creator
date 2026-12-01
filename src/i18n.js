import zh from './locales/zh.js';
import en from './locales/en.js';

const catalogs = { en, zh };

export function historyLabel(action, messages = uiMessages().history) {
  if (!action) return '';
  return typeof action === 'string' ? action : messages.textEdits[action.textEdit];
}

export function uiMessages(locale = globalThis.document?.documentElement?.lang) {
  const language = String(locale || '').toLowerCase().split('-')[0];
  return Object.hasOwn(catalogs, language) ? catalogs[language] : zh;
}
