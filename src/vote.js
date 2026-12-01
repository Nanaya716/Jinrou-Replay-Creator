const singleLine = text => text.trim().replace(/\s+/g, ' ');
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function lerpHex(from, to, t) {
  const p = clamp(t, 0, 1);
  if (p <= 0) return from;
  if (p >= 1) return to;
  const parse = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const a = parse(from), b = parse(to);
  const channel = i => Math.round(a[i] + (b[i] - a[i]) * p).toString(16).padStart(2, '0');
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

function measureTextWidth(context, text, fontSize) {
  if (!text) return 0;
  if (typeof context.measureText === 'function') {
    const measured = context.measureText(text)?.width;
    if (Number.isFinite(measured)) return measured;
  }
  let units = 0;
  for (const ch of text) units += /[\u0020-\u007e]/.test(ch) ? 0.56 : 1;
  return units * fontSize;
}

export function tallyVotes(ballots = []) {
  const voters = new Map(), counts = new Map();
  for (const ballot of ballots) {
    const voter = ballot.voter.trim(), target = ballot.target.trim();
    if (voter && target) voters.set(voter, { voter, target });
  }
  for (const { target } of voters.values()) counts.set(target, (counts.get(target) || 0) + 1);
  return { ballots: [...voters.values()], counts: [...counts].map(([target, votes]) => ({ target, votes })) };
}

export function voteTableText(clip) {
  const { ballots, counts } = tallyVotes(clip.ballots), received = new Map(counts.map(({ target, votes }) => [target, votes]));
  return ballots.map(({ voter, target }) => `${singleLine(voter)}\t${received.get(voter) || 0}票\t→ ${singleLine(target)}`).join('\n');
}

export function votePhase(clip, time) {
  if (time === Infinity) time = clip.results.at(-1)?.at ?? clip.tallyAt ?? 0;
  if (time + 1e-9 >= (clip.blackoutAt ?? clip.duration)) return 'black';
  if (clip.sceneStyle === 'preset' && clip.sceneType === 'execution') return 'result';
  if (clip.results.some(result => result.at <= time + 1e-9)) return 'result';
  return time + 1e-9 < (clip.tallyAt ?? 0) ? 'prompt' : 'tally';
}

export function voteFade(clip, time, phase) {
  if (phase === 'black') return 0;
  const at = phase === 'prompt' ? 0 : phase === 'tally' ? clip.tallyAt ?? 0 : clip.results.findLast(result => result.at <= time + 1e-9)?.at ?? 0;
  const next = Math.min(clip.blackoutAt ?? clip.duration, ...clip.results.filter(result => result.at > time + 1e-9).map(result => result.at), phase === 'prompt' ? clip.tallyAt ?? clip.duration : clip.duration);
  const fade = Math.min(0.25, (next - at) / 2);
  return fade > 0 ? Math.max(0, Math.min(1, (time - at) / fade, (next - time) / fade)) : 1;
}

export function drawVoteTable(context, layer) {
  const rows = layer.text ? layer.text.split('\n').map(line => line.split('\t')) : [];
  if (!rows.length) return;
  const scaleX = layer.textScaleX ?? 1;
  const tieText = singleLine(layer.voteTieText || '');
  const progress = clamp(layer.voteHighlightProgress ?? 1, 0, 1);
  const highlightName = singleLine(layer.voteHighlight || '');
  const tieSpace = tieText ? Math.min(layer.h * 0.18, Math.max(36, (layer.fontSize ?? 32) * 1.85)) : 0;
  const tableAreaH = Math.max(1, layer.h - tieSpace);
  const estRowH = Math.min(layer.lineHeight ?? tableAreaH / 14, tableAreaH / rows.length);
  const rulePad = Math.min(Math.max(4, Math.round(estRowH * 0.28)), Math.max(4, Math.floor(tableAreaH * 0.12)));
  const sampleText = rows[0].filter(Boolean).join(' ').slice(0, 64);
  const preSize = Math.min(layer.fontSize ?? 32, estRowH / 1.24);
  context.font = context.font.replace(/[\d.]+px/, `${preSize}px`);
  const metrics = sampleText && typeof context.measureText === 'function' ? context.measureText(sampleText) : null;
  const topPad = Number.isFinite(metrics?.actualBoundingBoxAscent) ? Math.max(0, Math.ceil(metrics.actualBoundingBoxAscent)) : 0;
  const usableH = Math.max(1, tableAreaH - rulePad);
  const rowHeight = Math.min(layer.lineHeight ?? usableH / 14, usableH / rows.length);
  const size = Math.min(layer.fontSize ?? 32, Math.max(6, (rowHeight - topPad) / 1.18), rowHeight / 1.24);
  context.font = context.font.replace(/[\d.]+px/, `${size}px`);

  // Measure actual column widths so the entire table centers cleanly inside the frame.
  const availW = layer.w / scaleX;
  const padX = Math.min(availW * 0.04, Math.max(12, size * 0.7));
  const innerAvailW = Math.max(1, availW - padX * 2);
  const maxCol0 = Math.min(innerAvailW * 0.37, Math.max(size * 4.2, ...rows.map(cells => measureTextWidth(context, cells[0] || '', size))));
  const maxCol1 = Math.min(innerAvailW * 0.16, Math.max(size * 2.5, ...rows.map(cells => measureTextWidth(context, cells[1] || '', size))));
  const maxCol2 = Math.min(innerAvailW * 0.39, Math.max(size * 4.8, ...rows.map(cells => measureTextWidth(context, cells[2] || '', size))));
  const gap1 = Math.min(innerAvailW * 0.09, Math.max(size * 1.15, innerAvailW * 0.045));
  const gap2 = Math.min(innerAvailW * 0.09, Math.max(size * 1.15, innerAvailW * 0.045));
  const rawContentW = maxCol0 + gap1 + maxCol1 + gap2 + maxCol2;
  const shrink = rawContentW > innerAvailW ? innerAvailW / rawContentW : 1;
  const w0 = maxCol0 * shrink, w1 = maxCol1 * shrink, w2 = maxCol2 * shrink;
  const g1 = gap1 * shrink, g2 = gap2 * shrink;
  const contentW = w0 + g1 + w1 + g2 + w2;
  const boxW = Math.min(availW, contentW + padX * 2);
  const boxLeft = layer.x / scaleX + (availW - boxW) / 2;
  const startX = boxLeft + (boxW - contentW) / 2;
  const colX = [startX, startX + w0 + g1, startX + w0 + g1 + w1 + g2];
  const colW = [w0, w1, w2];

  // Parse vote counts so tied top candidates can softly highlight during tie rounds.
  const parsedCounts = rows.map(cells => Number(/^(\d+)/.exec((cells[1] || '').trim())?.[1] || 0));
  const topVotes = Math.max(0, ...parsedCounts);
  const isTieRound = !highlightName && Boolean(tieText) && topVotes > 0;
  const baseColor = layer.color || '#ffffff';
  const rowsTop = layer.y + rulePad;

  // Subtle top editorial divider rule separating title and ballot table.
  if (typeof context.fillRect === 'function') {
    context.fillStyle = 'rgba(255, 255, 255, 0.22)';
    context.fillRect(boxLeft, layer.y + Math.max(2, Math.round(rulePad * 0.25)), boxW, Math.max(1, Math.round(size * 0.05)));
  }

  rows.forEach((cells, index) => {
    const voterName = singleLine(cells[0] || '');
    const isTarget = Boolean(highlightName) && voterName === highlightName;
    const isTiedTop = isTieRound && parsedCounts[index] === topVotes;
    const rowY = rowsTop + index * rowHeight;
    const textY = rowY + topPad + Math.max(0, (rowHeight - topPad - size) / 2);

    // Subtle alternating strip & smooth highlight glow behind condemned / tied rows.
    if (typeof context.fillRect === 'function') {
      const stripY = rowY + 1, stripH = Math.max(1, rowHeight - 2);
      if (isTarget && progress > 0) {
        context.fillStyle = `rgba(255, 48, 48, ${(0.17 * progress).toFixed(3)})`;
        context.fillRect(boxLeft, stripY, boxW, stripH);
        context.fillStyle = `rgba(255, 64, 58, ${(0.95 * progress).toFixed(3)})`;
        context.fillRect(boxLeft, stripY, Math.max(3, Math.round(size * 0.11)), stripH);
      } else if (isTiedTop && progress > 0) {
        context.fillStyle = `rgba(245, 184, 65, ${(0.14 * progress).toFixed(3)})`;
        context.fillRect(boxLeft, stripY, boxW, stripH);
        context.fillStyle = `rgba(245, 184, 65, ${(0.9 * progress).toFixed(3)})`;
        context.fillRect(boxLeft, stripY, Math.max(3, Math.round(size * 0.11)), stripH);
      } else if (index % 2 === 1) {
        context.fillStyle = 'rgba(255, 255, 255, 0.038)';
        context.fillRect(boxLeft, stripY, boxW, stripH);
      }
    }

    const rowColor = isTarget
      ? lerpHex(baseColor.startsWith('#') && baseColor.length === 7 ? baseColor : '#ffffff', '#ff3030', progress)
      : isTiedTop
        ? lerpHex(baseColor.startsWith('#') && baseColor.length === 7 ? baseColor : '#ffffff', '#f5b841', progress)
        : baseColor;

    cells.slice(0, 3).forEach((cell, column) => {
      const text = cell || '';
      const isZeroVote = column === 1 && parsedCounts[index] === 0 && !isTarget && !isTiedTop;
      context.fillStyle = isZeroVote && typeof context.fillRect === 'function' ? 'rgba(255, 255, 255, 0.56)' : rowColor;
      const alignRight = column === 1 && typeof context.measureText === 'function';
      context.textAlign = alignRight ? 'right' : 'left';
      const drawX = alignRight ? colX[column] + colW[column] : colX[column];
      if (layer.strokeWidth) context.strokeText(text, drawX, textY, colW[column]);
      context.fillText(text, drawX, textY, colW[column]);
    });
  });

  // Render smooth amber tie-vote banner beneath the table when a tie round occurs.
  if (tieText && progress > 0) {
    const tieSize = Math.max(18, Math.round(size * 1.08));
    const tieY = rowsTop + rows.length * rowHeight + Math.max(12, Math.round(tieSpace * 0.28));
    const prevAlpha = context.globalAlpha ?? 1;
    if (typeof context.save === 'function') context.save();
    context.globalAlpha = prevAlpha * progress;
    context.font = context.font.replace(/[\d.]+px/, `${tieSize}px`);
    const pillW = Math.min(boxW, measureTextWidth(context, tieText, tieSize) + tieSize * 2.2);
    const pillH = Math.round(tieSize * 1.62);
    const pillX = boxLeft + (boxW - pillW) / 2;
    if (typeof context.fillRect === 'function') {
      context.fillStyle = 'rgba(245, 184, 65, 0.16)';
      context.fillRect(pillX, tieY, pillW, pillH);
      context.fillStyle = 'rgba(245, 184, 65, 0.88)';
      context.fillRect(pillX, tieY, pillW, Math.max(2, Math.round(tieSize * 0.06)));
    }
    context.textAlign = 'center';
    context.fillStyle = '#f5b841';
    const textY = tieY + Math.max(0, (pillH - tieSize) / 2) + Math.round(topPad * 0.4);
    if (layer.strokeWidth) context.strokeText(tieText, boxLeft + boxW / 2, textY, pillW - tieSize * 0.6);
    context.fillText(tieText, boxLeft + boxW / 2, textY, pillW - tieSize * 0.6);
    if (typeof context.restore === 'function') context.restore();
  }
}
