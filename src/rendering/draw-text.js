import { AUDIO_CAPTION_PREFIX } from '../audio.js';
import { drawRichNotes } from '../rich-notes.js';
import { fitTextLayer, subtitleWipeRows, textLinesForLayer, textVerticalBleed } from '../text-layout.js';
import { drawVoteTable } from '../vote.js';

function drawAudioCaption(context, item) {
  const { layer, family } = item;
  const padding = Math.min(layer.w * 0.04, layer.h * 0.12);
  const maxWidth = layer.w - padding * 2;
  const runs = [
    { text: AUDIO_CAPTION_PREFIX, family: item.markerFamily, spacing: 0 },
    { text: layer.text.slice(AUDIO_CAPTION_PREFIX.length), family, spacing: layer.letterSpacing },
  ];
  function setFont(run, size) {
    context.font = `${layer.fontStyle} ${layer.fontWeight} ${size}px ${run.family}`;
    context.letterSpacing = `${run.spacing * size / layer.fontSize}px`;
  }
  function measure(size) {
    let width = 0;
    for (const run of runs) {
      setFont(run, size);
      run.width = Math.max(0, context.measureText(run.text).width);
      width += run.width;
    }
    return width;
  }
  let size = layer.fitToBox ? Math.min(layer.fontSize, layer.h * 0.75) : layer.fontSize;
  let width = measure(size);
  if (layer.fitToBox && width > maxWidth) {
    size *= maxWidth / width;
    width = measure(size);
  }
  const scale = layer.fitToBox && width > maxWidth ? maxWidth / width : 1;
  const captionWidth = width * scale;
  context.textBaseline = layer.verticalAlign;
  context.textAlign = 'left';
  let x = layer.x + ({ left: padding, center: (layer.w - captionWidth) / 2, right: layer.w - padding - captionWidth }[layer.textAlign]);
  const y = layer.y + ({ top: padding, middle: layer.h / 2, bottom: layer.h - padding }[layer.verticalAlign]);
  context.lineJoin = 'round';
  context.strokeStyle = layer.strokeColor;
  context.fillStyle = layer.color;
  if (layer.strokeWidth > 0) context.lineWidth = layer.strokeWidth * size / layer.fontSize;
  for (const run of runs) {
    setFont(run, size);
    const args = scale < 1 && run.width ? [run.text, x, y, run.width * scale] : [run.text, x, y];
    if (layer.strokeWidth > 0) context.strokeText(...args);
    context.fillText(...args);
    x += run.width * scale;
  }
}

export function drawTextLayer(context, item, strokePad, subtitleLayout) {
  if (item.layer.audioCaption) return drawAudioCaption(context, item);
  const { family } = item;
  context.textBaseline = item.layer.verticalAlign === 'middle' ? 'middle' : 'top';
  const layer = fitTextLayer(context, item.layer, family);
  const fontSize = layer.fontSize ?? 32;
  context.font = `${layer.fontStyle || 'normal'} ${layer.fontWeight || 'normal'} ${fontSize}px ${family}`;
  context.letterSpacing = (layer.letterSpacing ?? 0) + 'px';
  context.textBaseline = 'top';
  context.textAlign = layer.textAlign || 'left';
  context.fillStyle = layer.color || '#ffffff';
  let x = layer.x;
  if (layer.textAlign === 'center') x += layer.w / 2;
  if (layer.textAlign === 'right') x += layer.w;
  const scaleX = layer.textScaleX ?? 1;
  if (scaleX !== 1) context.scale(scaleX, 1);
  if (layer.strokeWidth) {
    context.lineWidth = layer.strokeWidth;
    context.strokeStyle = layer.strokeColor || '#fff';
    context.lineJoin = 'round';
  }
  if (layer.rich?.length || layer.paragraphSpacing) drawRichNotes(context, layer, family);
  else if (layer.voteTable) drawVoteTable(context, layer);
  else if (layer.type === 'subtitle' && layer.subtitleReveal === 'wipe') {
    context.textAlign = 'left';
    const wipePadX = strokePad / scaleX;
    for (const row of subtitleWipeRows(context, layer, subtitleLayout(layer))) {
      context.save();
      if (!row.complete) {
        context.beginPath();
        const left = layer.x / scaleX - wipePadX;
        const width = Math.max(0, row.x + row.revealWidth - left);
        context.rect(left, layer.y - strokePad, width, layer.h + strokePad * 2);
        context.clip();
      }
      if (layer.strokeWidth) context.strokeText(row.text, row.x, row.y);
      context.fillText(row.text, row.x, row.y);
      context.restore();
    }
  } else {
    const lines = textLinesForLayer(context, layer);
    const lineHeight = layer.lineHeight ?? fontSize * 1.45;
    const firstIdx = lines.findIndex(Boolean);
    const topPad = layer.verticalAlign === 'middle' || firstIdx < 0 ? 0
      : Math.max(0, textVerticalBleed(context, fontSize, lines[firstIdx]).top - firstIdx * lineHeight);
    if (layer.verticalAlign === 'middle') context.textBaseline = 'middle';
    lines.forEach((line, index) => {
      const y = layer.verticalAlign === 'middle'
        ? layer.y + layer.h / 2 + (index - (lines.length - 1) / 2) * lineHeight
        : layer.y + topPad + index * lineHeight;
      if (layer.strokeWidth) context.strokeText(line, x / scaleX, y);
      context.fillText(line, x / scaleX, y);
    });
  }
}
