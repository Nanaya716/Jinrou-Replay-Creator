import { scrubField } from './number-field.js';

// Offsets use the same UTF-16 indices as DOM text selections.
export function richPieces(text, spans = []) {
  const pieces = [];
  let end = 0;
  for (const span of spans) {
    if (end < span.start) pieces.push({ text: text.slice(end, span.start) });
    pieces.push({ ...span, text: text.slice(span.start, span.end) });
    end = span.end;
  }
  if (end < text.length) pieces.push({ text: text.slice(end) });
  return pieces;
}

export function richLines(context, layer, family, maximum = Infinity) {
  const width = layer.w / (layer.textScaleX || 1);
  const base = layer.fontSize ?? 32, leading = layer.lineHeight ?? base * 1.45;
  const lines = [{ parts: [], width: 0, y: 0, size: base }];
  function nextLine(paragraph) {
    const previous = lines.at(-1);
    const y = previous.y + leading + Math.max(0, previous.size - base) + (paragraph ? layer.paragraphSpacing || 0 : 0);
    lines.push({ parts: [], width: 0, y, size: base });
  }
  for (const piece of richPieces(layer.text, layer.rich)) {
    const size = piece.fontSize ? piece.fontSize * (layer.richScale ?? 1) : base;
    const face = layer.richFamilies?.get(piece.fontFamily) || family;
    const font = `${piece.italic ? 'italic' : layer.fontStyle || 'normal'} ${piece.bold ? '700' : layer.fontWeight || '400'} ${size}px ${face}`;
    context.font = font;
    for (const [index, paragraph] of piece.text.split('\n').entries()) {
      if (index) nextLine(true);
      if (lines.length > maximum) return lines;
      const chars = [...paragraph];
      for (let start = 0; start < chars.length;) {
        const line = lines.at(-1), room = width - line.width;
        let lo = 0, hi = 1;
        const fits = n => context.measureText(chars.slice(start, start + n).join('')).width <= room;
        const remaining = chars.length - start;
        while (hi < remaining && fits(hi)) { lo = hi; hi = Math.min(hi * 2, remaining); }
        if (fits(hi)) lo = hi;
        else while (hi - lo > 1) {
          const mid = Math.floor((hi + lo) / 2);
          if (fits(mid)) lo = mid; else hi = mid;
        }
        if (!lo && !line.parts.length) lo = 1;
        if (lo) {
          const text = chars.slice(start, start + lo).join('');
          const advance = context.measureText(text).width;
          line.size = line.parts.length ? Math.max(line.size, size) : size;
          line.parts.push({ text, font, size, color: piece.color || layer.color, underline: piece.underline, width: advance });
          line.width += advance; start += lo;
        }
        if (start < chars.length) nextLine(false);
        if (lines.length > maximum) return lines;
      }
    }
  }
  return lines;
}

export function richTextPadding(context, layer, lines) {
  let top = 0, bottom = 0;
  for (const line of lines) {
    if (!line.parts.length) continue;
    for (const part of line.parts) {
      context.font = part.font;
      const metrics = context.measureText(part.text.slice(0, 64));
      const ascent = Number.isFinite(metrics?.actualBoundingBoxAscent) ? metrics.actualBoundingBoxAscent : 0;
      const overhang = ascent - line.y - (line.size - part.size);
      if (overhang > top) top = overhang;
    }
    if (line.y > 0) break;
  }
  const last = lines.findLast(line => line.parts.length);
  if (last) {
    for (const part of last.parts) {
      context.font = part.font;
      const metrics = context.measureText(part.text.slice(0, 64));
      const descent = Number.isFinite(metrics?.actualBoundingBoxDescent) ? metrics.actualBoundingBoxDescent - part.size : 0;
      const underline = part.underline ? Math.max(1, part.size / 18) : 0;
      const overhang = Math.max(descent, underline);
      if (overhang > bottom) bottom = overhang;
    }
  }
  return { top: Math.max(0, Math.ceil(top)), bottom: Math.max(0, Math.ceil(bottom)) };
}

export function drawRichNotes(context, layer, family, lines = richLines(context, layer, family)) {
  const scaleX = layer.textScaleX || 1, width = layer.w / scaleX;
  const middle = layer.verticalAlign === 'middle';
  const y = middle ? layer.y + (layer.h - lines.at(-1).y) / 2 : layer.y + richTextPadding(context, layer, lines).top;
  if (middle) context.textBaseline = 'middle';
  context.textAlign = 'left';
  for (const line of lines) {
    let x = layer.x / scaleX;
    if (layer.textAlign === 'right') x += width - line.width;
    if (layer.textAlign === 'center') x += (width - line.width) / 2;
    for (const part of line.parts) {
      const baseline = y + line.y + (line.size - part.size) * (middle ? 0.5 : 1);
      context.font = part.font; context.fillStyle = part.color || '#fff';
      if (layer.strokeWidth) context.strokeText(part.text, x, baseline);
      context.fillText(part.text, x, baseline);
      if (part.underline) context.fillRect(x, baseline + part.size * (middle ? 0.5 : 1), part.width, Math.max(1, part.size / 18));
      x += part.width;
    }
  }
}

function isDarkInkColor(value) {
  const text = String(value || '').trim();
  let r, g, b;
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map(c => c + c).join('') : hex[1];
    r = parseInt(digits.slice(0, 2), 16);
    g = parseInt(digits.slice(2, 4), 16);
    b = parseInt(digits.slice(4, 6), 16);
  } else {
    const rgb = text.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/i);
    if (!rgb) return false;
    [r, g, b] = rgb.slice(1, 4).map(Number);
  }
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.55;
}

const notePalette = [['#c93636', '黑/狼红'], ['#2a7a5b', '白/绿'], ['#2463a8', '强调蓝'], ['#303831', '墨黑']];

function clipboardRuns({ text, rich }, plain) {
  if (text === plain) return { text, rich };
  // HTML fragments can contain whitespace around tags that isn't part of the copied text.
  if (text.replace(/\s+/g, '') === plain.replace(/\s+/g, '')) {
    const positions = plain.matchAll(/\S/g), remapped = [];
    let index = 0, previous;
    for (const { index: source } of text.matchAll(/\S/g)) {
      const { index: target } = positions.next().value;
      while (rich[index]?.end <= source) index++;
      const span = rich[index];
      if (!span || span.start > source) continue;
      if (span === previous) remapped.at(-1).end = target + 1;
      else remapped.push({ ...span, start: target, end: target + 1 });
      previous = span;
    }
    return { text: plain, rich: remapped };
  }
  // Some clipboard producers supply HTML only, or different words in the two formats.
  const start = text.match(/^(?:[^\S\n]*\n)+/)?.[0].length ?? 0;
  const trailingBreak = text.indexOf('\n', Math.max(start, text.trimEnd().length));
  const end = trailingBreak === -1 ? text.length : trailingBreak;
  return {
    text: text.slice(start, end),
    rich: rich.filter(span => span.start < end && span.end > start)
      .map(span => ({ ...span, start: Math.max(span.start, start) - start, end: Math.min(span.end, end) - start })),
  };
}

export function richNoteEditor(state, key, onEdit, { layer, fonts, loadFamily, onComposition, label = '笔记正文', palette = notePalette, initialColor = '#af3932' }) {
  const wrap = document.createElement('div'), bar = document.createElement('div'), edit = document.createElement('div');
  bar.className = 'note-format-bar'; edit.className = 's-input rich-note-editor';
  edit.contentEditable = 'true'; edit.setAttribute('role', 'textbox'); edit.setAttribute('aria-label', label);
  edit.setAttribute('aria-multiline', 'true'); edit.dataset.simpleField = key;
  if (layer.color) edit.dataset.inkTone = isDarkInkColor(layer.color) ? 'dark' : 'light';
  const indices = new Map(fonts.map(([id], index) => [id, index])), loaded = new Set();
  const baseSize = layer.fontSize || 32;
  function editorFamily(id) {
    const property = '--note-face-' + indices.get(id);
    if (loadFamily && !loaded.has(id)) {
      loaded.add(id);
      loadFamily(id).then(face => wrap.style.setProperty(property, face)).catch(() => {});
    }
    return `var(${property}, inherit)`;
  }
  Object.assign(edit.style, { fontFamily: editorFamily(layer.fontFamily || 'sans'), fontWeight: layer.fontWeight || '400',
    fontStyle: layer.fontStyle || 'normal', textAlign: layer.textAlign || 'left',
    lineHeight: String((layer.lineHeight ?? baseSize * 1.45) / baseSize), letterSpacing: (layer.letterSpacing || 0) / baseSize + 'em' });
  function styledSpan(piece) {
    const el = document.createElement('span'); el.textContent = piece.text;
    if (piece.bold) el.style.fontWeight = 'bold';
    if (piece.italic) el.style.fontStyle = 'italic';
    if (piece.underline) el.style.textDecoration = 'underline';
    if (piece.color) { el.dataset.noteColor = piece.color; el.style.color = piece.color; }
    if (piece.fontFamily) { el.dataset.noteFont = piece.fontFamily; el.style.fontFamily = editorFamily(piece.fontFamily); }
    if (piece.fontSize) { el.dataset.noteSize = String(piece.fontSize); el.style.fontSize = piece.fontSize / baseSize + 'em'; }
    return el;
  }
  for (const piece of richPieces(state.text, state.rich)) edit.append(styledSpan(piece));
  let composing = false, last = JSON.stringify([state.text, state.rich || []]);
  function readRuns(root, range) {
    let text = '';
    const rich = [];
    let start, end;
    const defaultEditorColor = root === edit && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(edit).color : '';
    function boundary(parent, offset) {
      if (range?.startContainer === parent && range.startOffset === offset) start = text.length;
      if (range?.endContainer === parent && range.endOffset === offset) end = text.length;
    }
    function append(value, style) {
      const start = text.length;
      text += value;
      if (!value || !Object.keys(style).length) return;
      const prev = rich.at(-1);
      if (prev?.end === start && ['bold','italic','underline','color','fontFamily','fontSize'].every(k => prev[k] === style[k])) prev.end = text.length;
      else rich.push({ start, end: text.length, ...style });
    }
    function walk(parent, style) {
      for (const [index, child] of [...parent.childNodes].entries()) {
        boundary(parent, index);
        if (child.nodeType === 3) {
          if (range?.startContainer === child) start = text.length + range.startOffset;
          if (range?.endContainer === child) end = text.length + range.endOffset;
          append(child.data, style); continue;
        }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName, css = child.style;
        if (!css) continue;
        if (['STYLE', 'SCRIPT', 'TEMPLATE', 'NOSCRIPT'].includes(tag)) continue;
        if (tag === 'BR') {
          if (child.nextSibling) append('\n', style);
          continue;
        }
        if (index && ['DIV', 'P', 'LI', 'TR'].includes(tag)) append('\n', {});
        const next = { ...style };
        if (indices.has(child.dataset?.noteFont)) next.fontFamily = child.dataset.noteFont;
        const localSize = Number(child.dataset?.noteSize);
        if (localSize >= 6 && localSize <= 600) next.fontSize = localSize;
        if (tag === 'B' || tag === 'STRONG' || css.fontWeight === 'bold' || Number(css.fontWeight) >= 600) next.bold = true;
        if (css.fontWeight === 'normal') delete next.bold;
        if (tag === 'I' || tag === 'EM' || css.fontStyle === 'italic') next.italic = true;
        if (css.fontStyle === 'normal') delete next.italic;
        if (tag === 'U' || css.textDecoration?.includes('underline')) next.underline = true;
        if (css.textDecoration === 'none') delete next.underline;
        const explicitColor = child.dataset?.noteColor;
        const rawColor = explicitColor || css.color || (tag === 'FONT' && child.getAttribute('color'));
        if (rawColor && /^(#[0-9a-f]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%+\-/]+\))$/i.test(rawColor)) {
          if (explicitColor || !defaultEditorColor || rawColor !== defaultEditorColor) next.color = rawColor;
        }
        walk(child, next);
      }
      boundary(parent, parent.childNodes.length);
    }
    walk(root, {});
    return { text, rich, start, end };
  }
  function update() {
    if (composing) return;
    const { text, rich } = readRuns(edit);
    const signature = JSON.stringify([text, rich]);
    if (signature !== last) { last = signature; onEdit(rich.length ? { text, rich } : { text }); }
  }
  const command = (name, value) => { edit.focus(); document.execCommand(name, false, value); update(); };
  for (const [label, action] of [['粗体','bold'], ['斜体','italic'], ['下划线','underline'], ['清除格式','removeFormat']]) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => {
      if (action === 'removeFormat' && applySelectionStyle(null)) return;
      command(action);
    }); bar.append(b);
  }
  const color = document.createElement('input'); color.type = 'color'; color.value = initialColor; color.title = '选中文字的颜色'; color.setAttribute('aria-label', color.title);
  const inlineFont = document.createElement('select'), inlineSize = document.createElement('input');
  const sizeLabel = document.createElement('label'), sizeTitle = document.createElement('span');
  sizeTitle.textContent = '字号'; sizeLabel.append(sizeTitle, inlineSize);
  inlineFont.disabled = inlineSize.disabled = true;
  let savedRange;
  const remember = () => {
    const sel = window.getSelection();
    if (sel.rangeCount && edit.contains(sel.anchorNode) && edit.contains(sel.focusNode)) {
      savedRange = sel.getRangeAt(0).cloneRange();
      inlineFont.disabled = inlineSize.disabled = savedRange.collapsed;
      if (savedRange.collapsed) {
        inlineSize.placeholder = '—';
        return;
      }
      const { text, rich, start, end } = readRuns(edit, savedRange);
      const sizes = new Set();
      let offset = 0;
      for (const piece of richPieces(text, rich)) {
        if (offset >= end) break;
        offset += piece.text.length;
        if (offset > start) sizes.add(piece.fontSize ?? baseSize);
      }
      inlineSize.dataset.scrubStart = String(sizes.values().next().value ?? baseSize);
      inlineSize.placeholder = sizes.size === 1 ? inlineSize.dataset.scrubStart : '—';
    }
  };
  edit.addEventListener('pointerup', remember); edit.addEventListener('keyup', remember);
  function applySelectionStyle(prop, value) {
    if (edit.contains(document.activeElement)) remember();
    if (!savedRange || savedRange.collapsed || !edit.contains(savedRange.commonAncestorContainer)) return;
    const { text, rich, start, end } = readRuns(edit, savedRange);
    if (!(start < end)) return;
    const spans = [];
    const selected = document.createRange();
    let pos = 0;
    for (const piece of richPieces(text, rich)) {
      const stop = pos + piece.text.length;
      const cuts = [start, end].filter(n => n > pos && n < stop);
      let offset = 0;
      for (const cut of [...cuts, stop]) {
        const from = pos + offset;
        const run = { ...piece, text: piece.text.slice(offset, cut - pos) };
        if (from >= start && cut <= end) {
          if (prop) run[prop] = value;
          else for (const attr of Object.keys(run)) if (attr !== 'text') delete run[attr];
        }
        const span = styledSpan(run); spans.push(span);
        offset = cut - pos;
      }
      pos = stop;
    }
    edit.replaceChildren(...spans);
    pos = 0;
    for (const span of spans) {
      const stop = pos + span.textContent.length;
      if (start >= pos && start < stop) selected.setStart(span.firstChild, start - pos);
      if (end > pos && end <= stop) selected.setEnd(span.firstChild, end - pos);
      pos = stop;
    }
    edit.focus();
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(selected); remember();
    update();
    return true;
  }
  for (const [id, label] of [['', '选区字体'], ...fonts]) {
    const option = document.createElement('option'); option.value = id; option.textContent = label; inlineFont.append(option);
  }
  inlineFont.setAttribute('aria-label', '选中文字的字体');
  inlineSize.type = 'number'; inlineSize.min = '6'; inlineSize.max = '600'; inlineSize.placeholder = '—';
  inlineSize.setAttribute('aria-label', '选中文字的字号（像素）');
  for (const control of [inlineFont, sizeLabel]) {
    control.title = '先在正文选中文字'; control.addEventListener('pointerdown', remember);
  }
  inlineFont.addEventListener('change', () => { if (inlineFont.value) applySelectionStyle('fontFamily', inlineFont.value); inlineFont.value = ''; });
  inlineSize.addEventListener('change', () => {
    const size = inlineSize.valueAsNumber;
    if (size >= 6 && size <= 600) applySelectionStyle('fontSize', size);
    inlineSize.value = '';
  });
  edit.addEventListener('focusout', remember); color.addEventListener('pointerdown', remember);
  const applyColor = value => {
    if (applySelectionStyle('color', value)) return;
    edit.focus();
    if (savedRange && edit.contains(savedRange.commonAncestorContainer)) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(savedRange); }
    command('foreColor', value);
  };
  color.addEventListener('change', () => applyColor(color.value));
  const swatches = document.createElement('span');
  swatches.className = 'note-color-swatches';
  for (const [hex, label] of palette) {
    const swatch = document.createElement('button');
    swatch.type = 'button'; swatch.className = 'note-color-swatch';
    swatch.title = '设为' + label; swatch.setAttribute('aria-label', '设为' + label);
    swatch.style.background = hex;
    swatch.addEventListener('mousedown', e => e.preventDefault());
    swatch.addEventListener('click', () => { color.value = hex; applyColor(hex); });
    swatches.append(swatch);
  }
  bar.append(color, swatches, inlineFont, scrubField(sizeLabel, inlineSize));
  edit.addEventListener('compositionstart', () => { composing = true; onComposition?.(true); });
  edit.addEventListener('compositionend', () => { composing = false; onComposition?.(false); update(); });
  edit.addEventListener('input', event => { if (!event.isComposing) update(); });
  edit.addEventListener('paste', e => {
    e.preventDefault();
    const plain = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    const html = e.clipboardData.getData('text/html');
    if (html) {
      const template = document.createElement('template');
      template.innerHTML = html;
      const parsed = readRuns(template.content);
      const { text, rich } = clipboardRuns(parsed, plain);
      if (rich.length) {
        const safe = document.createElement('div');
        for (const piece of richPieces(text, rich)) safe.append(styledSpan(piece));
        command('insertHTML', safe.innerHTML);
        return;
      }
      if (!plain && text) {
        command('insertText', text);
        return;
      }
    }
    command('insertText', plain);
  });
  edit.addEventListener('drop', e => e.preventDefault());
  wrap.append(bar, edit);
  return wrap;
}
