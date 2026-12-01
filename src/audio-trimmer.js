import { audioLevel, formatAudioTime } from './audio.js';
import { classifyShortcut } from './shortcuts.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round = value => Math.round(value * 1000) / 1000;

export function createAudioTrimmer({ elements, action, field, number, getLevels, onReady }) {
  const root = elements('section', 'script-audio-trimmer');
  root.hidden = true;
  root.setAttribute('aria-label', '试听与截取');
  const status = elements('div', 'script-audio-source-status');
  status.setAttribute('role', 'status');
  const controls = elements('div', 'script-audio-trim-controls');
  const ruler = elements('div', 'script-audio-ruler');
  const selection = elements('span', 'script-audio-selection');
  const time = elements('output', 'script-audio-time');
  const scale = elements('div', 'script-audio-scale');
  const total = elements('span', '', '');
  scale.append(elements('span', '', '0:00.00'), total);
  const startField = number(0, 0), endField = number(0, 0);
  const timing = elements('div', 'script-audio-timing');
  timing.append(field('素材入点（秒）', startField), field('素材出点（秒）', endField));

  let audio, objectUrl, timeout, tick, length = 0, start = 0, end = 0, cursor = 0;
  let drag;
  const handles = new Map();
  for (const [key, name] of [['start', '素材入点'], ['end', '素材出点'], ['cursor', '试听光标']]) {
    const handle = elements('button', `script-audio-handle ${key}`);
    handle.type = 'button'; handle.dataset.handle = key;
    handle.title = name; handle.setAttribute('aria-label', name); handle.setAttribute('role', 'slider');
    handle.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const value = key === 'start' ? start : key === 'end' ? end : cursor;
      const step = event.shiftKey ? 1 : 0.05;
      const direction = ['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 1;
      move(key, event.key === 'Home' ? 0 : event.key === 'End' ? length : round(value + step * direction));
    };
    handles.set(key, handle);
  }
  ruler.append(selection, ...handles.values());

  async function toggleAudition() {
    const player = audio;
    if (!length || !player) return;
    if (!player.paused) { pause(); return; }
    if (cursor < start || cursor >= end - 0.001) cursor = start;
    player.currentTime = cursor;
    updateVolume();
    try { await player.play(); }
    catch (error) {
      if (player !== audio || error.name === 'AbortError') return;
      status.hidden = false;
      status.textContent = '无法试听此音频。' + error.message;
    }
  }
  const play = action('试听选区', false, toggleAudition);
  play.title = '播放或暂停试听（空格）';
  play.setAttribute('aria-keyshortcuts', 'Space');
  const useStart = action('设入点', false, () => move('start', cursor));
  const useEnd = action('设出点', false, () => move('end', cursor));
  useStart.title = '以试听光标作为入点'; useEnd.title = '以试听光标作为出点';
  const toolbar = elements('div', 'script-audio-preview-actions');
  toolbar.append(play, useStart, useEnd, time);
  controls.append(toolbar, ruler, scale, timing);
  root.append(elements('h3', '', '试听与截取'), status, controls);

  function updateTrim() {
    selection.style.left = `${start / length * 100}%`;
    selection.style.right = `${(1 - end / length) * 100}%`;
    startField.value = String(start); endField.value = String(end);
    startField.max = String(end); endField.min = String(start); endField.max = String(length);
    for (const [key, value, min, max] of [['start', start, 0, end], ['end', end, start, length]]) updateHandle(key, value, min, max);
    updateCursor();
  }

  function updateHandle(key, value, min, max) {
    const handle = handles.get(key);
    handle.style.left = `${value / length * 100}%`;
    handle.setAttribute('aria-valuemin', String(min)); handle.setAttribute('aria-valuemax', String(max));
    handle.setAttribute('aria-valuenow', String(value)); handle.setAttribute('aria-valuetext', formatAudioTime(value));
  }

  function updateCursor() {
    updateHandle('cursor', cursor, 0, length);
    time.value = formatAudioTime(cursor);
  }

  function focusCursor() { handles.get('cursor').focus({ preventScroll: true }); }

  function onKeydown(event) {
    if (!length || event.key !== ' ' || event.defaultPrevented) return;
    const auditionControl = event.target === play || ruler.contains(event.target);
    const intent = classifyShortcut(event, { lastInputWasKeyboard: !auditionControl });
    if (intent?.action !== 'play') return;
    event.preventDefault();
    if (event.repeat) return;
    if (intent.commitField) {
      if (!intent.commitField.reportValidity()) return;
      intent.commitField.blur();
      focusCursor();
    }
    void toggleAudition();
  }

  function pause() {
    cancelAnimationFrame(tick);
    audio?.pause();
    play.textContent = '试听选区';
  }

  function updateVolume() {
    audio.volume = audioLevel({ layer: getLevels(), start, end }, cursor);
  }

  function animate() {
    if (!audio || audio.paused) return;
    cursor = Math.min(end, audio.currentTime);
    updateVolume(); updateCursor();
    if (cursor >= end) { pause(); return; }
    tick = requestAnimationFrame(animate);
  }

  function move(key, value) {
    if (!length || !Number.isFinite(value)) return;
    pause();
    const gap = Math.min(0.001, length / 2);
    if (key === 'start') start = clamp(value, 0, end - gap);
    else if (key === 'end') end = clamp(value, start + gap, length);
    else cursor = clamp(value, 0, length);
    updateTrim();
  }

  function dragTo(event) {
    const rect = ruler.getBoundingClientRect();
    const fraction = (event.clientX - rect.left - drag.offset) / rect.width;
    move(drag.key, round(fraction * length));
  }
  ruler.onpointerdown = event => {
    if (event.button !== 0 || !length) return;
    const handle = event.target.closest('[data-handle]');
    const rect = handle?.getBoundingClientRect();
    drag = { key: handle?.dataset.handle || 'cursor', offset: rect ? event.clientX - (rect.left + rect.width / 2) : 0 };
    (handle || handles.get('cursor')).focus({ preventScroll: true });
    ruler.setPointerCapture(event.pointerId);
    dragTo(event);
  };
  ruler.onpointermove = event => { if (drag) dragTo(event); };
  ruler.onlostpointercapture = () => { drag = undefined; };
  startField.onchange = () => move('start', Number.isFinite(startField.valueAsNumber) ? startField.valueAsNumber : start);
  endField.onchange = () => move('end', Number.isFinite(endField.valueAsNumber) ? endField.valueAsNumber : end);

  function dispose() {
    pause(); clearTimeout(timeout);
    if (audio) { audio.removeAttribute('src'); audio.load(); audio.remove(); audio = undefined; }
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = undefined; }
    length = 0;
  }

  function load(source, { file, saved } = {}) {
    dispose();
    root.hidden = !source;
    controls.hidden = true;
    status.hidden = false;
    if (!source) return;
    status.textContent = '正在读取音频…';
    if (file) objectUrl = URL.createObjectURL(source);
    const player = audio = elements('audio');
    player.hidden = true; player.preload = 'metadata';
    root.append(player);
    const unavailable = () => {
      if (audio !== player || length > 0) return;
      clearTimeout(timeout);
      status.textContent = '无法读取音频，请选择可播放的文件。';
    };
    player.onloadedmetadata = () => {
      if (audio !== player) return;
      clearTimeout(timeout);
      const duration = player.duration;
      if (!Number.isFinite(duration) || duration <= 0) { unavailable(); return; }
      length = duration;
      end = Math.min(length, saved?.end ?? length);
      start = saved?.start >= 0 && saved.start < end ? saved.start : 0;
      cursor = start;
      total.textContent = formatAudioTime(length);
      status.hidden = true; controls.hidden = false;
      updateTrim();
      onReady(length);
    };
    player.onerror = () => {
      if (audio !== player) return;
      if (!length) { unavailable(); return; }
      pause();
      status.hidden = false;
      status.textContent = '音频读取中断。';
    };
    player.onplay = () => { if (audio === player) { play.textContent = '暂停试听'; animate(); } };
    player.onended = () => { if (audio === player) { pause(); cursor = end; updateCursor(); } };
    timeout = setTimeout(unavailable, 12000);
    player.src = objectUrl || source;
  }

  const hidden = () => { if (document.hidden) pause(); };
  document.addEventListener('visibilitychange', hidden);
  return { root, load, pause, focusCursor, onKeydown, trim: () => length ? { start, end, duration: length } : null, dispose() {
    document.removeEventListener('visibilitychange', hidden);
    dispose();
  } };
}
