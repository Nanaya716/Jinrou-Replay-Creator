import { assetURL } from './media/source.js';
import { uploadToMediaVault } from './local-files.js';

const PREVIEW = 240, OUTPUT = 176;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const loadExitMark = () => loadImage('assets/village-final/death-x.png').catch(() => null);

export function avatarGeometry(width, height, zoom = 1, offsetX = 0, offsetY = 0, size = PREVIEW) {
  if (![width, height, zoom, offsetX, offsetY, size].every(Number.isFinite) || width <= 0 || height <= 0 || size <= 0 || zoom < 1 || zoom > 8) throw new Error('头像取景参数无效。');
  const scale = size / Math.min(width, height) * zoom;
  const w = width * scale, h = height * scale;
  return { x: clamp((size - w) / 2 + offsetX, size - w, 0), y: clamp(offsetY, size - h, 0), w, h };
}

function element(tag, className, text) {
  const item = document.createElement(tag);
  item.className = className || '';
  if (text) item.textContent = text;
  return item;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('无法读取图片，请重新选择本地图片。'));
    image.src = assetURL(src);
  });
}

function pngSnapshot(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('无法生成头像图片。')), 'image/png'));
}

async function avatarSources(source, cross, box, previewSize) {
  const output = document.createElement('canvas'); output.width = output.height = OUTPUT;
  const ctx = output.getContext('2d'), ratio = OUTPUT / previewSize;
  ctx.fillStyle = '#b6b2a4'; ctx.fillRect(0, 0, OUTPUT, OUTPUT);
  ctx.drawImage(source, box.x * ratio, box.y * ratio, box.w * ratio, box.h * ratio);
  const alive = pngSnapshot(output);
  const pixels = ctx.getImageData(0, 0, OUTPUT, OUTPUT);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const gray = Math.round(pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114);
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray;
  }
  ctx.putImageData(pixels, 0, 0);
  if (cross) ctx.drawImage(cross, 0, 0, OUTPUT, OUTPUT);
  else {
    const inset = OUTPUT * 0.22, edge = OUTPUT - inset;
    ctx.strokeStyle = '#b84646'; ctx.lineWidth = OUTPUT * 0.065; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(inset, inset); ctx.lineTo(edge, edge);
    ctx.moveTo(edge, inset); ctx.lineTo(inset, edge);
    ctx.stroke();
  }
  const [aliveSrc, deadSrc] = await Promise.all([alive, pngSnapshot(output)].map(async snapshot =>
    uploadToMediaVault(await snapshot, 'image/png', 'avatar.png')));
  return { aliveSrc, deadSrc };
}

export async function createAvatarSources(src) {
  const [source, cross] = await Promise.all([loadImage(src), loadExitMark()]);
  return avatarSources(source, cross, avatarGeometry(source.naturalWidth, source.naturalHeight), PREVIEW);
}

export function openAvatarEditor({ project, assetId, onSave, onError = () => {} }) {
  const asset = project.assets.find(item => item.id === assetId && item.type === 'image');
  if (!asset || typeof onSave !== 'function') throw new Error('请选择一张头像或立绘图片。');
  const dialog = element('dialog', 'avatar-editor');
  const heading = element('h2', '', '头像取景');
  heading.id = 'avatar-editor-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const help = element('p', 'avatar-editor-help', '拖动图片、调整大小，让脸部填满方框。也可用方向键微调，Shift加快。');
  const canvas = element('canvas', 'avatar-editor-preview');
  canvas.width = canvas.height = PREVIEW;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '头像取景预览，可用方向键移动图片');
  const status = element('p', 'avatar-editor-status', '正在读取图片…');
  status.setAttribute('role', 'status');
  const zoom = element('input');
  zoom.type = 'range'; zoom.min = '1'; zoom.max = '8'; zoom.step = '0.02'; zoom.value = '1';
  zoom.setAttribute('aria-label', '头像放大倍数');
  const zoomLabel = element('label', 'avatar-editor-zoom', '放大');
  zoomLabel.append(zoom);
  const actions = element('div', 'avatar-editor-actions');
  const reset = element('button', '', '重新取景');
  const cancel = element('button', '', '取消');
  const save = element('button', 'dialog-primary', '使用这个头像');
  for (const button of [reset, cancel, save]) button.type = 'button';
  save.disabled = reset.disabled = zoom.disabled = true;
  actions.append(reset, cancel, save);
  dialog.append(heading, help, canvas, zoomLabel, status, actions);
  document.body.append(dialog);
  let source, cross, closed = false, busy = false, offsetX = 0, offsetY = 0, drag;
  const geometry = () => avatarGeometry(source.naturalWidth, source.naturalHeight, Number(zoom.value), offsetX, offsetY);
  function draw() {
    if (!source || closed) return;
    const ctx = canvas.getContext('2d'), box = geometry();
    ctx.fillStyle = '#b6b2a4'; ctx.fillRect(0, 0, PREVIEW, PREVIEW);
    ctx.drawImage(source, box.x, box.y, box.w, box.h);
    status.textContent = `放大 ${Number(zoom.value).toFixed(2)} 倍 · 确认后同时生成生存与退场头像`;
  }
  function move(dx, dy) {
    if (!source || busy) return;
    const box = geometry();
    offsetX = box.x + dx - (PREVIEW - box.w) / 2;
    offsetY = box.y + dy;
    const next = geometry();
    offsetX = next.x - (PREVIEW - next.w) / 2;
    offsetY = next.y;
    draw();
  }
  const close = () => { if (!busy) dialog.close(); };
  dialog.addEventListener('close', () => { closed = true; dialog.remove(); });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  cancel.addEventListener('click', close);
  reset.addEventListener('click', () => { if (!busy) { zoom.value = '1'; offsetX = offsetY = 0; draw(); } });
  let previousZoom = 1;
  zoom.addEventListener('input', () => {
    if (!source || busy) return;
    const current = Number(zoom.value);
    const before = avatarGeometry(source.naturalWidth, source.naturalHeight, previousZoom, offsetX, offsetY);
    const after = avatarGeometry(source.naturalWidth, source.naturalHeight, current);
    const ratio = current / previousZoom;
    offsetX = PREVIEW / 2 - (PREVIEW / 2 - before.x) * ratio - (PREVIEW - after.w) / 2;
    offsetY = PREVIEW / 2 - (PREVIEW / 2 - before.y) * ratio;
    previousZoom = current; draw();
  });
  reset.addEventListener('click', () => { previousZoom = 1; });
  canvas.addEventListener('pointerdown', event => {
    if (!source || busy) return;
    canvas.focus(); canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    move((event.clientX - drag.x) * PREVIEW / rect.width, (event.clientY - drag.y) * PREVIEW / rect.height);
    drag.x = event.clientX; drag.y = event.clientY;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, () => { drag = null; });
  canvas.addEventListener('keydown', event => {
    const vectors = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!vectors[event.key]) return;
    event.preventDefault();
    const [x, y] = vectors[event.key], step = event.shiftKey ? 10 : 1;
    move(x * step, y * step);
  });
  save.addEventListener('click', async () => {
    if (!source || busy) return;
    busy = true; save.disabled = reset.disabled = cancel.disabled = zoom.disabled = true;
    try {
      await onSave(await avatarSources(source, cross, geometry(), PREVIEW));
      busy = false; dialog.close();
    } catch (error) {
      status.textContent = '头像保存失败。' + error.message; onError(error);
      busy = false; save.disabled = reset.disabled = cancel.disabled = zoom.disabled = false;
    }
  });
  dialog.showModal();
  Promise.all([loadImage(asset.src), loadExitMark()]).then(images => {
    if (closed) return;
    [source, cross] = images; save.disabled = reset.disabled = zoom.disabled = false; draw(); canvas.focus();
  }).catch(error => {
    if (!closed) { status.textContent = error.message; onError(error); }
  });
  return dialog;
}
