import { refreshPoses } from './classic-stage.js';
import { compile } from './engine.js';
import { createPainter } from './media.js';
import { $, btn, dialog, empty, field, message, opt } from './ui.js';

export const neutral = { zoom: 1, offsetX: 0, offsetY: 0 };
export function framing(ch, id) {
  const base = ch?.faces?.find(f => f.id === id)?.frame || ch || {};
  return { zoom: base.zoom ?? 1, offsetX: base.offsetX ?? 0, offsetY: base.offsetY ?? 0 };
}

export function framingDialog(doc, change) {
  if (!doc.speaker) throw new Error('请先选择发言人。');
  const p = structuredClone(doc.project),
    ch = p.cast.find(c => c.id === doc.speaker.id);
  if (!ch.portrait && !ch.avatar && !ch.faces.length) throw new Error('请先在角色页添加头像、立绘或差分。');
  const item = p.clips[doc.entry.index];
  const faces = opt('', '默认立绘', item.face) + ch.faces.map(f => opt(f.id, f.name, item.face)).join('');
  dialog(
    ch.name + ' · 立绘取景',
    '<canvas id="framing" width="1440" height="810" tabindex="0" aria-label="拖动立绘，滚轮缩放"></canvas>' +
      '<div class="pair">' +
      field('预览表情', '<select id="framingFace">' + faces + '</select>') +
      field(
        '应用范围',
        '<select id="framingMode"><option value="all">角色默认 · 保留单独调整</option><option value="face">只调整此表情</option></select>'
      ) +
      '</div>' +
      '<div class="inline"><span id="zoomLabel"></span><input id="zoom" type="range" min=".25" max="3" step=".01" aria-label="立绘缩放"></div>' +
      empty('在画面上拖动立绘，滚轮缩放。方向键微调，按住 Shift 加快。'),
    btn('reset-frame', 'undo', '自动取景', 'outline') +
      btn('inherit-frame', 'link', '跟随角色默认', 'quiet') +
      '<span class="spacer"></span>' +
      btn('close', null, '取消', 'outline') +
      btn('apply-frame', null, '应用', 'primary'),
    'framemodal'
  );
  const canvas = $('#framing'),
    painter = createPainter(canvas),
    mode = $('#framingMode'),
    picker = $('#framingFace'),
    slider = $('#zoom');
  const currentFace = () => ch.faces.find(f => f.id === picker.value);
  let entry, drag;
  const draw = () => {
    const current = framing(ch, picker.value);
    slider.value = current.zoom;
    $('#zoomLabel').textContent =
      Math.round(current.zoom * 100) + '%　X ' + Math.round(current.offsetX) + '　Y ' + Math.round(current.offsetY);
    $('[data-action="inherit-frame"]').disabled = !currentFace()?.frame;
    refreshPoses(p, entry);
    painter.draw(p, entry, 0, true, true).catch(message);
  };
  function refresh() {
    const face = currentFace();
    mode.options[1].disabled = !face;
    mode.value = face?.frame ? 'face' : 'all';
    item.face = picker.value;
    item.cues = [];
    entry = compile(p, doc.view).entries.find(e => e.clip.id === item.id);
    draw();
  }
  const set = props => {
    const face = currentFace();
    const dest = face && mode.value === 'face' ? (face.frame ??= framing(ch)) : ch;
    Object.assign(dest, props);
    draw();
  };
  picker.onchange = refresh;
  mode.onchange = () => {
    if (mode.value === 'all' && currentFace()?.frame) {
      // Keep previously tuned expressions intact. Use a non-overridden face to preview the shared setting.
      picker.value = '';
      refresh();
    }
  };
  const move = (x, y) =>
    set({
      offsetX: Math.round(Math.max(-1800, Math.min(1800, x))),
      offsetY: Math.round(Math.max(-1080, Math.min(1080, y))),
    });
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, ...framing(ch, picker.value) };
  };
  canvas.onpointermove = event => {
    if (!drag || !canvas.hasPointerCapture(event.pointerId)) return;
    const scale = 1920 / canvas.getBoundingClientRect().width;
    move(drag.offsetX + (event.clientX - drag.x) * scale, drag.offsetY + (event.clientY - drag.y) * scale);
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.onkeydown = event => {
    const direction = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!direction) return;
    event.preventDefault();
    const pos = framing(ch, picker.value),
      step = event.shiftKey ? 10 : 1;
    move(pos.offsetX + direction[0] * step, pos.offsetY + direction[1] * step);
  };
  canvas.onwheel = event => {
    event.preventDefault();
    slider.value = Number(slider.value) * Math.exp(-event.deltaY * 0.002);
    slider.oninput();
  };
  slider.oninput = () => set({ zoom: slider.valueAsNumber });
  $('[data-action="reset-frame"]').onclick = () => set(neutral);
  $('[data-action="inherit-frame"]').onclick = () => {
    const f = currentFace();
    if (f) delete f.frame;
    refresh();
  };
  $('[data-action="apply-frame"]').onclick = () => {
    change(project => {
      project.cast[project.cast.findIndex(v => v.id === ch.id)] = ch;
    });
    $('#dialog').close();
  };
  $('#dialog').addEventListener('close', () => painter.dispose(), { once: true });
  refresh();
}
