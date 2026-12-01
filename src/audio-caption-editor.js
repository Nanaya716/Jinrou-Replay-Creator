import { FONT_LIMITS, makeClip, MAX_SECONDS, timeline } from './model.js';
import { createRenderer } from './render.js';
import { audioCaptionBox, audioCaptionStyle } from './audio.js';
import { fontFileInput, fontOptions } from './font-controls.js';
import { readFont } from './local-files.js';

const captionText = value => value.replace(/[\r\n\u2028\u2029]+/gu, ' ').trim().slice(0, 200);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function createAudioCaptionEditor(clips, selected, layer, { elements, field, number, clipOption }) {
  const saved = layer?.audioEdit?.caption;
  const section = elements('section', 'script-audio-caption');
  const enabled = Object.assign(elements('input'), { type: 'checkbox', checked: !!saved, disabled: !clips.length });
  const check = elements('label', 'script-audio-mute');
  check.append(enabled, elements('span', '', '在片段里显示曲名'));
  const options = elements('div', 'script-audio-caption-fields');
  const clipId = elements('select');
  clips.forEach((span, index) => clipId.add(clipOption(span.clip, index)));
  clipId.value = saved?.clipId || selected?.clip.id || '';
  const copy = Object.assign(elements('input'), { type: 'text', maxLength: 200, value: saved?.text || '', required: true });
  const at = number(saved?.at ?? 0, MAX_SECONDS);
  const hold = number(saved?.duration ?? 3, MAX_SECONDS);
  hold.min = '0.01';
  at.required = hold.required = true;
  const timing = elements('div', 'script-audio-timing');
  timing.append(field('段内出现（秒）', at), field('显示时长（秒）', hold));
  options.append(field('曲名文字', copy), field('显示片段', clipId), timing);
  section.append(check, options);
  function update() { options.hidden = !enabled.checked; }
  enabled.onchange = update;
  clipId.onchange = () => { at.value = '0'; };
  update();

  let defaultText = '';
  return {
    section,
    useFilename(filename) {
      const text = captionText(filename.replace(/\.[^.]+$/, '') || filename);
      if (!copy.value || copy.value === defaultText) copy.value = text;
      defaultText = text;
    },
    read() {
      if (!enabled.checked) return undefined;
      if ([copy, at, hold].some(input => !input.reportValidity())) throw new Error('请完成曲名设置。');
      const caption = { clipId: clipId.value, text: captionText(copy.value), at: at.valueAsNumber, duration: hold.valueAsNumber };
      const span = clips.find(entry => entry.clip.id === caption.clipId);
      if (!caption.text) throw new Error('请输入曲名。');
      if (!span || caption.at >= span.end - span.start) throw new Error('曲名的出现时间须在所选片段内。');
      return caption;
    },
  };
}

export function createAudioCaptionBoxEditor(project, time, { elements, field, number, action }) {
  const root = elements('div', 'scenery-fields script-audio-box-editor');
  const layout = elements('div', 'script-audio-box-layout');
  const stage = elements('div', 'script-audio-box-stage');
  stage.style.setProperty('--script-audio-box-aspect', String(project.width / project.height));
  const preview = elements('div', 'script-audio-box-preview');
  const canvas = elements('canvas');
  canvas.width = project.width; canvas.height = project.height;
  canvas.setAttribute('aria-label', '全局曲名文本框预览');
  const outline = elements('div', 'prep-canvas-box active');
  const grip = elements('span', 'prep-box-grip');
  outline.setAttribute('aria-hidden', 'true');
  outline.append(grip);
  preview.append(canvas, outline);
  stage.append(preview);
  const positions = elements('div', 'script-audio-timing');
  const inputs = new Map();
  let box = { ...audioCaptionBox(project) }, drag, request, disposed = false;
  const style = audioCaptionStyle(project);
  for (const [key, label] of [['x', '左侧（%）'], ['y', '顶部（%）'], ['w', '宽度（%）'], ['h', '高度（%）']]) {
    const input = number(box[key] * 100, 100);
    input.required = true;
    if (key === 'w' || key === 'h') input.min = '1';
    input.onchange = () => { if (input.checkValidity()) update({ ...box, [key]: input.valueAsNumber / 100 }); };
    inputs.set(key, input);
    positions.append(field(label, input));
  }
  const instruction = '拖动文本框设置位置，拖动右下角调整大小';
  const help = elements('div', 'script-audio-scale', instruction);
  layout.append(stage, help, positions);
  const typography = elements('div', 'script-audio-box-typography');
  const styleInputs = [];
  const fonts = [...(project.fonts || [])], imported = new Map();
  const notice = elements('div', 'script-audio-source-status');
  notice.hidden = true;
  notice.setAttribute('role', 'status');
  help.setAttribute('role', 'status');
  root.append(layout, typography);

  function selectControl(key, options) {
    const select = elements('select');
    for (const [value, label] of options) select.add(new Option(label, value));
    select.value = style[key];
    select.onchange = () => { style[key] = select.value; draw(); };
    return select;
  }
  function numericStyle(key, label, min, max, scale = 1) {
    const input = number(Number((style[key] * scale).toFixed(3)), max);
    input.min = String(min); input.required = true;
    styleInputs.push(input);
    input.oninput = () => {
      if (input.checkValidity()) { style[key] = input.valueAsNumber / scale; draw(); }
    };
    return field(label, input);
  }
  function colorStyle(key, label, fallback) {
    const input = elements('input');
    input.type = 'color';
    input.value = /^#[\da-f]{6}$/i.test(style[key]) ? style[key] : fallback;
    input.oninput = () => { style[key] = input.value; draw(); };
    return field(label, input);
  }
  function pair(...controls) {
    const row = elements('div', 'script-audio-timing');
    row.append(...controls);
    return row;
  }

  const family = selectControl('fontFamily', fontOptions(project));
  let loadingFont = false;
  const fontPicker = fontFileInput({ async importFont(file) {
    loadingFont = fontButton.disabled = family.disabled = true;
    notice.hidden = false; notice.textContent = '正在读取字体…';
    try {
      const font = await readFont(file);
      if (disposed) return;
      const existing = fonts.find(item => item.src === font.src);
      if (!existing) {
        if ((project.fonts?.length ?? 0) >= FONT_LIMITS.count) throw new Error('工程字体已达上限。');
        imported.set(font.id, font);
        fonts.push(font);
        family.add(new Option(`${font.name} · 新导入`, font.id));
      }
      family.value = style.fontFamily = (existing || font).id;
      notice.hidden = true; draw();
    } catch (error) { if (!disposed) notice.textContent = error.message; }
    finally { loadingFont = fontButton.disabled = family.disabled = false; }
  } });
  const fontButton = action('导入字体…', false, () => fontPicker.click());
  const fontRow = elements('div', 'script-audio-box-font');
  fontRow.append(field('字体', family), fontButton, fontPicker);
  const fit = Object.assign(elements('input'), { type: 'checkbox', checked: style.fitToBox });
  fit.onchange = () => { style.fitToBox = fit.checked; draw(); };
  const fitLabel = elements('label', 'script-audio-mute');
  fitLabel.append(fit, elements('span', '', '超出文本框时自动缩小'));
  typography.append(fontRow, notice,
    pair(field('水平对齐', selectControl('textAlign', [['left', '左对齐'], ['center', '居中'], ['right', '右对齐']])),
      field('垂直对齐', selectControl('verticalAlign', [['top', '顶部'], ['middle', '居中'], ['bottom', '底部']]))),
    pair(numericStyle('fontSize', '字号（px）', 6, 600), colorStyle('color', '文字颜色', '#ffffff')),
    pair(field('字重', selectControl('fontWeight', [['400', '常规'], ['600', '半粗'], ['700', '粗体']])),
      field('字形', selectControl('fontStyle', [['normal', '正体'], ['italic', '斜体']]))),
    pair(numericStyle('letterSpacing', '字距（px）', -30, 100), numericStyle('opacity', '不透明度（%）', 0, 100, 100)),
    pair(numericStyle('strokeWidth', '描边宽度（px）', 0, 30), colorStyle('strokeColor', '描边颜色', '#000000')),
    fitLabel);

  const spans = timeline(project).filter(span => span.end > span.start);
  const span = spans.find(entry => time >= entry.start && time < entry.end) ?? spans.at(-1) ?? { clip: makeClip(), start: 0, end: 2 };
  const length = span.end - span.start, fade = Math.min(0.35, length / 3);
  const title = project.layers.find(layer => layer.audioEdit?.caption?.clipId === span.clip.id)?.audioEdit.caption.text
    ?? project.layers.find(layer => layer.audioEdit?.caption)?.audioEdit.caption.text ?? '曲名预览';
  const sample = { id: 'audio-caption-box-preview', type: 'audio', audioEdit: { caption: { clipId: span.clip.id, text: title, at: 0, duration: length } } };
  const scene = { ...project, clips: spans.length ? project.clips : [span.clip], layers: [...project.layers.filter(layer => layer.type !== 'audio'), sample] };
  const look = clamp(time, span.start + fade, span.end - fade);
  const renderer = createRenderer(canvas);

  function update(next) {
    box = next;
    box.x = clamp(box.x, 0, 1 - box.w); box.y = clamp(box.y, 0, 1 - box.h);
    for (const [key, input] of inputs) input.value = String(Number((box[key] * 100).toFixed(3)));
    Object.assign(outline.style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` });
    draw();
  }

  function draw() {
    if (request) return;
    request = requestAnimationFrame(() => {
      request = undefined;
      help.textContent = instruction;
      void renderer.draw({ ...scene, fonts, audioCaptionBox: { ...box, style: { ...style } } }, look).catch(error => {
        if (!disposed) help.textContent = '曲名画面预览失败。' + error.message;
      });
    });
  }

  outline.onpointerdown = event => {
    if (event.button !== 0) return;
    event.preventDefault();
    const { width, height } = preview.getBoundingClientRect();
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width, height, box: { ...box }, resize: event.target === grip };
    outline.setPointerCapture(event.pointerId);
  };
  outline.onpointermove = event => {
    if (event.pointerId !== drag?.pointer) return;
    const { x, y, w, h } = drag.box;
    const dx = (event.clientX - drag.x) / drag.width, dy = (event.clientY - drag.y) / drag.height;
    update(drag.resize ? { x, y, w: clamp(w + dx, 0.01, 1 - x), h: clamp(h + dy, 0.01, 1 - y) }
      : { x: x + dx, y: y + dy, w, h });
  };
  outline.onlostpointercapture = () => { drag = undefined; };
  update(box);

  return { root, read: () => !loadingFont && [...inputs.values(), ...styleInputs].every(input => input.reportValidity())
    ? { box: { ...box, style }, font: imported.get(style.fontFamily) } : null,
    dispose() { disposed = true; cancelAnimationFrame(request); renderer.dispose(); } };
}
