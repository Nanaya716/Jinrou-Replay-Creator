import { $, btn, dialog, h, message } from './ui.js';

const ok = (name = '确定') => btn('confirm', null, name, 'primary');
const cancel = btn('close', null, '取消', 'outline');
const get = selector => $(selector).value.trim();
const raw = (id, value, other = '') => '<input id="' + id + '" value="' + h(value) + '" ' + other + '>';
const writeText = (id, value, other = '') => '<textarea id="' + id + '" ' + other + '>' + h(value) + '</textarea>';
const close = () => $('#dialog').close();

function form(title, body, foot, submit, cls) {
  dialog(title, body, foot, cls);
  const confirm = $('#dialog [data-action="confirm"]');
  if (confirm)
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        await submit();
      } catch (error) {
        message(error);
      } finally {
        confirm.disabled = false;
      }
    };
}
export { ok, cancel, get, raw, writeText, close, form };
