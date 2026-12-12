import { icon } from './icons.js';
import { mediaUrl } from './media.js';
import { FPS } from './engine.js';
export const $ = selector => document.querySelector(selector);
export const $$ = selector => Array.from(document.querySelectorAll(selector));
export const h = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    c =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]
  );
export const pad = n => String(n).padStart(2, '0');
export function time(frame, detail = false) {
  const sec = Math.floor(frame / FPS);
  return (
    (sec >= 3600 ? pad(Math.floor(sec / 3600)) + ':' : '') +
    pad(Math.floor(sec / 60) % 60) +
    ':' +
    pad(sec % 60) +
    (detail ? '.' + pad(frame % FPS) : '')
  );
}
export const types = {
  say: '发言',
  day: '白天',
  night: '夜晚',
  vote: '投票',
  death: '退场',
  reveal: '身份揭晓',
  title: '标题卡',
};
export const channels = { public: '公开', shared: '共有者', wolf: '人狼' };
export const views = { all: '全部频道', public: '公开视点', shared: '共有者视点', wolf: '人狼视点' };
export const symbol = type => ({ day: 'sun', night: 'moon' })[type] || type;
export const options = (map, current) =>
  Object.entries(map)
    .map(([key, label]) => opt(key, label, current))
    .join('');
export const opt = (key, label, current) =>
  '<option value="' +
  h(key) +
  '"' +
  (String(current) === String(key) ? ' selected' : '') +
  '>' +
  h(label) +
  '</option>';
export const people = (cast, current, placeholder = '旁白') =>
  opt('', placeholder, current) + cast.map(ch => opt(ch.id, ch.name, current)).join('');
export const btn = (action, ico, label = '', cls = '', extra = '') =>
  '<button data-action="' +
  h(action) +
  '" class="' +
  cls +
  '" ' +
  extra +
  '>' +
  (ico ? icon(ico) : '') +
  h(label) +
  '</button>';
export const img = (src, alt, cls = '') =>
  src ? '<img loading="lazy" class="' + cls + '" alt="' + h(alt) + '" src="' + h(mediaUrl(src)) + '">' : '';
export const avatar = ch =>
  ch?.avatar
    ? img(ch.avatar, ch.name, 'avatar')
    : '<span class="avatar">' + h(ch?.name?.slice(0, 1) || '旁') + '</span>';
export const rowName = (p, c) =>
  c.type === 'say' ? p.cast.find(ch => ch.id === c.speaker)?.name || '旁白' : c.title || types[c.type];
export const summary = (p, e) =>
  time(e.start) + '  ' + rowName(p, e.clip) + '  ' + e.clip.text.replace(/\s+/g, ' ').slice(0, 20);
export const field = (label, body, cls = '') =>
  '<label class="field ' + cls + '"><span>' + label + '</span>' + body + '</label>';
export const input = (prop, value, placeholder = '', extra = '') =>
  '<input data-bind="' + prop + '" value="' + h(value) + '" placeholder="' + h(placeholder) + '" ' + extra + '>';
export const number = (key, value, min, max, step, placeholder = '') =>
  input(key, value, placeholder, 'type="number" min="' + min + '" max="' + max + '" step="' + step + '"');
export const select = (key, body, label = '') =>
  '<select data-bind="' + key + '" aria-label="' + h(label || key) + '">' + body + '</select>';
export const empty = text => '<p class="hint">' + h(text) + '</p>';
export function toast(text, bad = false) {
  clearTimeout(toast.timer);
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  el.classList.toggle('bad', bad);
  toast.timer = setTimeout(
    () => {
      el.hidden = true;
    },
    bad ? 6800 : 2600
  );
}
export function message(e) {
  if (e?.name === 'AbortError') return;
  const text = e?.message || String(e);
  if ($('#dialog').open && $('#error')) {
    $('#error').textContent = text;
    $('#error').hidden = false;
  } else toast(text, true);
}
export function dialog(title, body, foot = '', cls = '') {
  const d = $('#dialog');
  d.className = cls;
  d.innerHTML =
    '<header><h2 id="dialogTitle">' +
    h(title) +
    '</h2>' +
    btn('close', 'close', '', '', 'aria-label="关闭"') +
    '</header><div class="dialog-content scroll">' +
    body +
    '</div><p id="error" role="alert" hidden></p>' +
    (foot ? '<footer>' + foot + '</footer>' : '');
  if (!d.open) d.showModal();
  d.querySelector('[autofocus]')?.focus();
}

export function faceLabel(name, index) {
  const base = name
    .replace(/\.(png|bmp|jpe?g|webp|gif|avif)$/i, '')
    .replace(/^.*?\.bup\.bmp/i, '')
    .trim();
  if (/[一-龥ぁ-んァ-ン]/u.test(base) && Array.from(base).length <= 12) return base;
  const label = base.match(/[一-龥ぁ-んァ-ン]+[０-９0-9]*$/u)?.[0];
  return label || '表情 ' + pad(index + 1);
}
