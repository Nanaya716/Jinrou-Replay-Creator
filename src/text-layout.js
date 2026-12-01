import { richLines, richTextPadding } from './rich-notes.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function textLayout(context, text, width) {
  const lines = [];
  let position = 0;
  for (const paragraph of String(text ?? '').split('\n')) {
    for (const line of fittedTextLines(context, paragraph, width)) {
      const length = [...line].length;
      lines.push({ text: line, start: position, length });
      position += length;
    }
    position++;
  }
  return lines;
}

function fittedTextLines(context, text, width, maximum = Infinity) {
  const lines = [];
  for (const paragraph of String(text ?? '').split('\n')) {
    const characters = [...paragraph];
    if (!characters.length) lines.push('');
    for (let start = 0; start < characters.length;) {
      const remaining = characters.length - start;
      const fits = count => context.measureText(characters.slice(start, start + count).join('')).width <= width;
      // Always consume at least one character, even when its glyph is wider than the box.
      let low = 1;
      let high = 1;
      while (high < remaining && fits(high)) {
        low = high;
        high = Math.min(remaining, high * 2);
      }
      if (fits(high)) low = high;
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (fits(middle)) low = middle;
        else high = middle;
      }
      lines.push(characters.slice(start, start + low).join(''));
      start += low;
      if (lines.length > maximum) return lines;
    }
    if (lines.length > maximum) return lines;
  }
  return lines;
}

export function textVerticalBleed(context, fontSize, sample = '') {
  if (!sample) return { top: 0, bottom: 0 };
  const metrics = context.measureText(sample.slice(0, 64));
  const top = Number.isFinite(metrics?.actualBoundingBoxAscent) ? Math.max(0, Math.ceil(metrics.actualBoundingBoxAscent)) : 0;
  const bottom = Number.isFinite(metrics?.actualBoundingBoxDescent) ? Math.max(0, Math.ceil(metrics.actualBoundingBoxDescent - fontSize)) : 0;
  return { top, bottom };
}

export function fitTextLayer(context, layer, family) {
  if (layer.textFit !== 'shrink') return layer;
  const base = layer.fontSize ?? 32;
  const prevBaseline = context.textBaseline;
  const prevAlign = context.textAlign;
  context.textBaseline = layer.verticalAlign === 'middle' ? 'middle' : 'top';
  context.textAlign = 'left';
  const sample = size => {
    const scale = size / base;
    const padding = (layer.strokeWidth ?? 0) * scale;
    const fitted = {
      ...layer,
      x: layer.x + padding,
      y: layer.y + padding,
      w: Math.max(0.001, layer.w - padding * 2),
      h: Math.max(0.001, layer.h - padding * 2),
      fontSize: size,
      lineHeight: (layer.lineHeight ?? base * 1.45) * scale,
      strokeWidth: padding,
      letterSpacing: (layer.letterSpacing ?? 0) * scale,
    };
    context.font = `${layer.fontStyle || 'normal'} ${layer.fontWeight || 'normal'} ${size}px ${family}`;
    context.letterSpacing = fitted.letterSpacing + 'px';
    const width = fitted.w / (layer.textScaleX ?? 1);
    if (layer.rich?.length || layer.paragraphSpacing) {
      fitted.richScale = scale;
      fitted.paragraphSpacing = (layer.paragraphSpacing || 0) * scale;
      const maxLines = Math.floor(fitted.h / fitted.lineHeight) + 1;
      const lines = richLines(context, fitted, family, maxLines);
      const pad = layer.verticalAlign === 'middle' ? { top: 0, bottom: 0 } : richTextPadding(context, fitted, lines);
      const last = lines.findLast(line => line.parts.length);
      const bottomEdge = last ? pad.top + last.y + last.size + pad.bottom : 0;
      const fits = lines.length <= maxLines && bottomEdge <= fitted.h
        && lines.every(line => line.width <= width && pad.top + line.y + line.size <= fitted.h);
      return { fitted, fits };
    }
    const maximum = Math.floor((fitted.h - size) / fitted.lineHeight) + 1;
    const lines = fittedTextLines(context, layer.text, width, maximum);
    let topPad = 0;
    let bottomPad = 0;
    if (layer.verticalAlign !== 'middle') {
      const firstIdx = lines.findIndex(Boolean);
      const lastLine = lines.findLast(Boolean);
      if (firstIdx >= 0) {
        const bleed = textVerticalBleed(context, size, lines[firstIdx]);
        topPad = Math.max(0, bleed.top - firstIdx * fitted.lineHeight);
      }
      if (lastLine) bottomPad = textVerticalBleed(context, size, lastLine).bottom;
    }
    const fitsWidth = line => {
      const metrics = context.measureText(line);
      const right = Number.isFinite(metrics.actualBoundingBoxRight) ? metrics.actualBoundingBoxRight : 0;
      return Math.max(metrics.width, right) <= width;
    };
    const height = topPad + size + (lines.length - 1) * fitted.lineHeight + bottomPad;
    return { fitted, fits: height <= fitted.h && lines.every(fitsWidth) };
  };
  try {
    const full = sample(base);
    if (full.fits) return full.fitted;
    let low = 0, high = base;
    for (let step = 0; step < 20; step++) {
      const middle = (low + high) / 2;
      if (sample(middle).fits) low = middle;
      else high = middle;
    }
    let size = low || base / 2 ** 20;
    let result = sample(size);
    for (let step = 0; !result.fits && step < 32; step++) {
      size /= 2;
      result = sample(size);
    }
    return result.fitted;
  } finally {
    if (prevBaseline) context.textBaseline = prevBaseline;
    if (prevAlign) context.textAlign = prevAlign;
  }
}

export function textLinesForLayer(context, layer) {
  const lines = fittedTextLines(context, layer.text, layer.w / (layer.textScaleX ?? 1));
  if (layer.textFit === 'shrink' || layer.type !== 'subtitle') return lines;
  const fontSize = layer.fontSize ?? 32;
  const sample = lines.find(Boolean) || '';
  const bleed = textVerticalBleed(context, fontSize, sample);
  const rows = Math.max(1, Math.floor((layer.h - fontSize - bleed.top - bleed.bottom) / (layer.lineHeight ?? fontSize * 1.45)) + 1);
  return lines.slice(-rows);
}

export function subtitleWipeRows(context, layer, lines = textLayout(context, layer.text, layer.w / (layer.textScaleX ?? 1))) {
  const scaleX = layer.textScaleX ?? 1;
  const last = lines.at(-1);
  const length = last.start + last.length;
  const position = clamp(layer.revealPosition ?? length, 0, length);
  const fontSize = layer.fontSize ?? 32;
  const lineHeight = layer.lineHeight ?? fontSize * 1.45;
  const firstSample = lines.find(line => line.text)?.text.slice(0, 32) || '';
  const bleed = textVerticalBleed(context, fontSize, firstSample);
  const rows = Math.max(1, Math.floor((layer.h - fontSize - bleed.top - bleed.bottom) / lineHeight) + 1);
  const active = lines.findLastIndex(line => position > line.start || (position === length && position >= line.start));
  const first = Math.max(0, active - rows + 1);
  const visible = lines.slice(first, active + 1);
  const topSample = visible[0]?.text.slice(0, 32) || '';
  const topPad = topSample && topSample !== firstSample ? textVerticalBleed(context, fontSize, topSample).top : bleed.top;
  return visible.map((line, index) => {
    const characters = [...line.text];
    const shown = clamp(position - line.start, 0, characters.length);
    const width = context.measureText(line.text).width;
    const count = Math.floor(shown);
    const fraction = shown - count;
    const before = context.measureText(characters.slice(0, count).join('')).width;
    const after = fraction ? context.measureText(characters.slice(0, count + 1).join('')).width : before;
    const space = layer.w / scaleX - width;
    let left = 0;
    if (layer.textAlign === 'center') left = space / 2;
    if (layer.textAlign === 'right') left = space;
    return {
      text: line.text,
      x: layer.x / scaleX + left,
      y: layer.y + topPad + index * lineHeight,
      revealWidth: before + (after - before) * fraction,
      complete: shown === characters.length,
    };
  });
}
