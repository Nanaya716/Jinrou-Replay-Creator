import { FPS, atFrame } from './engine.js';
import { $, rowName, time, types } from './ui.js';

const tones = {
  shared: '#285751',
  wolf: '#693735',
  night: '#3c405f',
  day: '#695238',
  vote: '#5c4869',
  death: '#72443f',
  title: '#3e5470',
  reveal: '#58456b',
};

export function chapters(plan) {
  const spans = [];
  for (const e of plan.entries) {
    const prev = spans.at(-1);
    const kind = e.clip.type;
    if (!prev || ['night', 'day', 'title', 'reveal'].includes(kind)) {
      const name = ['title', 'reveal'].includes(kind)
        ? e.clip.title || types[kind]
        : e.day + (e.night ? ' 夜' : ' 日');
      spans.push({
        start: e.start,
        end: e.end,
        night: e.night,
        label: name,
        kind: ['title', 'reveal'].includes(kind) ? kind : e.night ? 'night' : 'day',
      });
    } else prev.end = e.end;
  }
  return spans;
}

export function frameWindow(plan, frame, seconds) {
  if (!seconds || seconds * FPS >= plan.frames) return [0, plan.frames];
  const size = seconds * FPS;
  const start = Math.min(plan.frames - size, Math.max(0, frame - Math.floor(size * 0.35)));
  return [start, start + size];
}

export function spanPixels(item, from, to, width) {
  if (item.end <= from || item.start >= to || to <= from) return null;
  const x = ((Math.max(item.start, from) - from) / (to - from)) * width;
  const right = ((Math.min(item.end, to) - from) / (to - from)) * width;
  return right > x ? { x, w: right - x } : null;
}

export function createRuler(current, frame) {
  const box = $('#timeline'),
    slider = $('#seek'),
    scale = $('#scale'),
    hover = $('#hoverTime');
  let from = 0,
    to = 0,
    dragging = false;
  function redraw() {
    const doc = current(),
      { plan, project } = doc;
    const seconds = Number(scale.value);
    [from, to] = frameWindow(plan, frame(), seconds);
    slider.min = from;
    slider.max = Math.max(0, to - 1);
    slider.disabled = !plan.frames;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(box.clientWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * dpr);
    canvas.height = Math.ceil(24 * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.textBaseline = 'middle';
    ctx.font = '500 11px -apple-system, "PingFang SC", sans-serif';
    const overview = !seconds && plan.entries.length > Math.max(12, width / 46);
    const list = overview ? chapters(plan) : plan.entries;
    for (const item of list) {
      const span = spanPixels(item, from, to, width);
      if (!span) continue;
      const { x, w } = span;
      const color = overview
        ? tones[item.kind]
        : tones[item.clip.channel] || tones[item.clip.type] || (item.night ? '#34384b' : '#393e48');
      const label = overview ? item.label : rowName(project, item.clip);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, 1, Math.max(1, w - 2), 22, Math.min(w / 3, 4));
      ctx.fill();
      if (w > 28) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 4, 1, w - 10, 22);
        ctx.clip();
        ctx.fillStyle = '#f4f3ef';
        ctx.fillText(label, x + 7, 12.5);
        ctx.restore();
      }
    }
    $('#strip').replaceChildren(canvas);
    position();
  }
  function position(track = false) {
    const f = frame();
    if (track && !dragging && (f < from || f >= to) && current().plan.frames) return redraw();
    const pct = Math.max(0, Math.min(1, (f - from) / Math.max(to - from - 1, 1))) * 100;
    slider.value = f;
    slider.setAttribute('aria-valuetext', time(f, true));
    $('#played').style.width = pct + '%';
    $('#needle').style.left = pct + '%';
  }
  scale.onchange = redraw;
  slider.addEventListener('pointerdown', () => {
    dragging = true;
  });
  slider.addEventListener('lostpointercapture', () => {
    dragging = false;
  });
  slider.addEventListener('pointerup', () => {
    dragging = false;
  });
  slider.addEventListener('pointermove', event => {
    const rect = box.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, event.clientX - rect.left));
    const f = from + Math.round((x / rect.width) * (to - from - 1));
    const doc = current(),
      e = atFrame(doc.plan, f);
    if (!e) return;
    hover.textContent =
      time(f, true) +
      '　' +
      rowName(doc.project, e.clip) +
      (e.clip.text ? '　' + e.clip.text.replace(/\s+/g, ' ').slice(0, 23) : '');
    hover.hidden = false;
    const half = hover.offsetWidth / 2;
    hover.style.left = Math.max(half, Math.min(rect.width - half, x)) + 'px';
  });
  slider.addEventListener('pointerleave', () => {
    hover.hidden = true;
  });
  new ResizeObserver(redraw).observe(box);
  return { redraw, position };
}

export function chapterEntries(plan, entry) {
  if (!entry) return [];
  const section = chapters(plan).find(s => entry.start >= s.start && entry.start < s.end);
  return section ? plan.entries.filter(e => e.start >= section.start && e.start < section.end) : [];
}

// Publication markers use the rendered time for this perspective, never the master transcript's offsets.
export function chapterText(plan, start = 0, end = plan.frames) {
  const rows = [];
  let revealed = false;
  for (const e of plan.entries) {
    if (e.start >= end) break;
    const type = e.clip.type;
    if (type === 'reveal') revealed = true;
    if (e.end <= start) continue;
    const label =
      type === 'title'
        ? revealed
          ? '结局'
          : e.clip.title || '序幕'
        : type === 'reveal'
          ? '身份揭晓'
          : type === 'vote'
            ? '第 ' + e.day + ' 日 · 投票'
            : '第 ' + e.day + (e.night ? ' 夜' : ' 日');
    if (rows.length && !['title', 'day', 'night', 'vote', 'reveal'].includes(type)) continue;
    const stamp = time(Math.max(0, e.start - start));
    const text = label.replace(/[\r\n]+/g, ' ');
    if (rows.at(-1)?.stamp === stamp) rows.at(-1).text += ' · ' + text;
    else rows.push({ stamp, text });
  }
  return rows.map(row => row.stamp + ' ' + row.text).join('\n');
}
