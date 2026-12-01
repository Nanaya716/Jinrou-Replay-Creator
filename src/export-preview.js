import { formatAudioTime } from './audio.js';
import { uiMessages } from './i18n.js';
import { audioSpans } from './media/audio-spans.js';
import { createAudioPlayer } from './media/audio-player.js';
import { createRenderer } from './render.js';

export function mountExportPreview(body, { project, startFrame, endFrame }, { elements, action, back }) {
  const messages = uiMessages().export;
  const root = elements('div', 'export-preview'), canvas = elements('canvas');
  const duration = (endFrame - startFrame) / project.fps, start = startFrame / project.fps;
  canvas.width = project.width; canvas.height = project.height;
  const seek = Object.assign(elements('input'), { type: 'range', min: '0', max: String(duration), step: 'any', value: '0' });
  seek.setAttribute('aria-label', messages.previewProgress);
  const status = elements('span'), renderer = createRenderer(canvas), audio = createAudioPlayer();
  const hasSound = audioSpans(project).length > 0;
  let time = 0, playing = false, animation, epoch = 0;
  function pause() {
    ++epoch;
    cancelAnimationFrame(animation);
    playing = false;
    if (hasSound) audio.sync(project, start + time, false);
    button.textContent = messages.play;
  }
  function report(error) {
    if (!root.isConnected) return;
    pause(); status.textContent = error.message;
  }
  function paint() {
    const at = start + Math.min(time, duration - 1 / project.fps);
    seek.value = String(time);
    status.textContent = `${formatAudioTime(time)} / ${formatAudioTime(duration)}`;
    if (hasSound) audio.sync(project, at, playing);
    void renderer.draw(project, at, playing).catch(report);
  }
  const button = action(messages.play, true, async () => {
    if (playing) { pause(); return; }
    if (time >= duration) time = 0;
    playing = true; button.textContent = messages.pause;
    const id = ++epoch;
    try { if (hasSound) await audio.prepare(project); }
    catch (error) { if (id === epoch) report(error); return; }
    if (id !== epoch || !root.isConnected) return;
    const origin = performance.now() / 1000 - time;
    function tick() {
      if (id !== epoch || !root.isConnected) return;
      if (audio.error) { report(audio.error); return; }
      time = Math.min(duration, performance.now() / 1000 - origin);
      if (time >= duration) pause();
      paint();
      if (playing) animation = requestAnimationFrame(tick);
    }
    tick();
  });
  seek.oninput = () => { pause(); time = seek.valueAsNumber; paint(); };
  const actions = elements('div', 'export-preview-actions');
  actions.append(button, seek, status, action(messages.back, false, back));
  root.append(canvas, actions); body.append(root);
  const dialog = root.closest('dialog');
  function dispose() {
    if (dialog.open && root.isConnected) return;
    dialog.removeEventListener('close', dispose);
    pause(); renderer.dispose(); void audio.dispose();
  }
  dialog.addEventListener('close', dispose);
  paint();
}
