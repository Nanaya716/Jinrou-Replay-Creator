import { audioSelectionLength, nightAudioRange } from './audio.js';
import { duration, MAX_SECONDS, nextDayStart, nightIntervals, timeline } from './model.js';
import { audioSpans } from './media/audio-spans.js';
import { audioRangeLabel, scriptAudioTrack } from './script-audio.js';
import { createDragSession, dragThreshold } from './vendor/ui-sdk/drag-and-drop/pointer.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const EPSILON = 1e-8;
const SNAP_PIXELS = 8;
const SCROLL_EDGE = 32;

function pixelAt(rows, time) {
  const row = rows.find(item => time < item.end) ?? rows.at(-1);
  return row.top + row.height * clamp((time - row.start) / (row.end - row.start), 0, 1);
}

function timeAt(rows, pixel) {
  const row = rows.find(item => pixel < item.top + item.height) ?? rows.at(-1);
  return row.start + (row.end - row.start) * clamp((pixel - row.top) / row.height, 0, 1);
}

function snapPosition(time, from, to, fps, rows, guides, offsets = [0]) {
  const target = clamp(time, from, to);
  let position = target === from || target === to ? target : clamp(Math.round(target * fps) / fps, from, to);
  let snap, distance = SNAP_PIXELS;
  for (const offset of offsets) {
    const pixel = pixelAt(rows, target + offset);
    for (const point of guides) {
      const shifted = point.time - offset, gap = Math.abs(point.pixel - pixel);
      if (shifted < from - EPSILON || shifted > to + EPSILON || gap >= distance) continue;
      distance = gap;
      snap = point.pixel;
      position = clamp(shifted, from, to);
    }
  }
  return { position, snap };
}

function moveRange(span, edge, delta, bounds, fps, rows, guides) {
  const duration = span.end - span.start, minimum = Math.min(duration, 1 / fps);
  const length = bounds.clip ? Infinity : audioSelectionLength(span.layer);
  const from = edge === 'start' ? Math.max(bounds.start, span.end - length) : edge === 'end' ? span.start + minimum : bounds.start;
  const to = edge === 'start' ? span.end - minimum : edge === 'end' ? Math.min(bounds.end, span.start + length) : bounds.end - duration;
  const time = (edge === 'end' ? span.end : span.start) + delta;
  const { position, snap } = snapPosition(time, from, to, fps, rows, guides, edge === 'move' ? [0, duration] : [0]);
  return {
    start: edge === 'end' ? span.start : position,
    end: edge === 'start' ? span.end : position + (edge === 'move' ? duration : 0),
    night: bounds.clip ? bounds : null, snap,
  };
}

function storeRange(layer, range, entries, track) {
  if (range.night) {
    layer.clipId = range.night.clip.id;
    layer.start = Math.max(0, range.start - range.night.start);
    const early = Math.max(0, range.night.end - range.end);
    if (early > EPSILON) layer.audioEdit.endBeforeDay = early;
    else delete layer.audioEdit.endBeforeDay;
    return;
  }
  const autoStop = layer.audioEdit?.stopAtDaybreak;
  const scope = layer.clipId && entries.find(({ start, end }) => range.start >= start && range.start < end && (autoStop || range.end <= end + EPSILON));
  if (scope) layer.clipId = scope.clip.id;
  else {
    if (layer.clipId && !layer.audioTrack) layer.audioTrack = track;
    delete layer.clipId;
  }
  layer.start = range.start - (scope?.start ?? 0);
  const end = autoStop ? range.cap : range.end;
  if (end === undefined) delete layer.end;
  else layer.end = end - (scope?.start ?? 0);
}

export function enableScriptAudioDrag(ctx, steps) {
  const list = ctx.scriptList;
  if (!list) return;
  const gesture = createDragSession();
  const cancel = () => gesture.cancel();

  list.addEventListener('pointerdown', down => {
    const marker = down.target.closest('.script-audio-range');
    if (!marker || !gesture.accepts(down)) return;
    const track = marker.parentElement.dataset.track, id = marker.dataset.audioId;
    const edge = down.target.closest('[data-audio-edge]')?.dataset.audioEdge || 'move';
    const doc = list.ownerDocument, view = doc.defaultView;
    const initialScroll = list.scrollTop;
    let project, entries, rows, interval, nights, guides, original, endCap, origins, ghost, guide, hint, proposed, pointer, frame;
    const listOrigin = () => list.getBoundingClientRect().top + list.clientTop;
    function visual(className) {
      const item = doc.createElement('div');
      item.className = className;
      item.setAttribute('aria-hidden', 'true');
      list.append(item);
      return item;
    }

    function update(event) {
      const pixel = event.clientY - listOrigin() + list.scrollTop;
      const pressed = down.clientY - listOrigin() + initialScroll;
      const delta = timeAt(rows, pixel) - timeAt(rows, pressed);
      const activeGuides = event.altKey ? [] : guides;
      const otherNight = interval && edge === 'move' && nights.find(night => original.start + delta >= night.start && original.start + delta < night.end);
      if (Math.abs(pixel - pressed) < 1) {
        proposed = { start: original.start, end: original.end, night: interval };
      } else if (original.layer.audioEdit?.stopAtDaybreak) {
        const minimum = Math.min(1 / project.fps, original.end - original.start);
        const total = duration(project);
        if (edge === 'end') {
          const dawn = nextDayStart(entries, original.start)?.start ?? total;
          const limit = Math.max(original.end, Math.min(dawn, MAX_SECONDS));
          const { position, snap } = snapPosition(original.end + delta, original.start + minimum, limit, project.fps, rows, activeGuides);
          proposed = { start: original.start, end: position, snap, cap: position < dawn - EPSILON ? position : undefined };
        } else {
          const last = edge === 'start' && endCap !== undefined ? endCap : rows.at(-1).end;
          const limit = Math.max(0, Math.min(MAX_SECONDS, last - minimum));
          const { position, snap } = snapPosition(original.start + delta, 0, limit, project.fps, rows, activeGuides);
          const cap = endCap === undefined ? undefined : Math.min(MAX_SECONDS, endCap + (edge === 'move' ? position - original.start : 0));
          proposed = { start: position, end: Math.min(nextDayStart(entries, position)?.start ?? total, cap ?? Infinity), snap, cap };
        }
      } else if (otherNight && otherNight !== interval) {
        const times = nightAudioRange(original.layer, otherNight);
        const last = Math.max(otherNight.start, otherNight.end - 1 / project.fps);
        const start = Math.min(times.start, last);
        const end = clamp(times.end, Math.min(otherNight.end, start + 1 / project.fps), otherNight.end);
        proposed = { start, end, night: otherNight, snap: event.altKey ? undefined : pixelAt(rows, otherNight.start) };
      } else {
        const bounds = interval || { start: 0, end: Math.max(original.end, Math.min(MAX_SECONDS, rows.at(-1).end)) };
        proposed = moveRange(original, edge, delta, bounds, project.fps, rows, activeGuides);
      }
      const start = pixelAt(rows, proposed.start), end = pixelAt(rows, proposed.end);
      ghost.style.top = `${start}px`;
      ghost.style.height = `${Math.max(3, end - start)}px`;
      guide.hidden = proposed.snap === undefined;
      if (!guide.hidden) guide.style.top = `${proposed.snap}px`;
      hint.style.top = `${clamp(pixel - 32, list.scrollTop + 4, list.scrollTop + list.clientHeight - 27)}px`;
      hint.textContent = audioRangeLabel(proposed);
    }

    function scroll() {
      frame = 0;
      if (!pointer || project !== ctx.getProject() || !list.clientHeight) return;
      const y = pointer.clientY - listOrigin();
      const top = Math.max(0, SCROLL_EDGE - y), bottom = Math.max(0, y - list.clientHeight + SCROLL_EDGE);
      const speed = clamp((bottom - top) / 2, -19, 19);
      if (!speed) return;
      const before = list.scrollTop;
      list.scrollTop += speed;
      if (list.scrollTop === before) return;
      update(pointer);
      frame = view.requestAnimationFrame(scroll);
    }

    const onScroll = () => { if (pointer && project === ctx.getProject()) update(pointer); };
    gesture.start(list, down, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onStart() {
        project = ctx.getProject();
        const spans = audioSpans(project, { includeSilent: true });
        original = spans.find(span => span.layer.id === id);
        if (!original || !marker.isConnected) return false;
        entries = timeline(project);
        if (original.layer.audioEdit?.stopAtDaybreak && original.layer.end !== undefined) {
          const base = entries.find(({ clip }) => clip.id === original.layer.clipId)?.start ?? 0;
          endCap = base + original.layer.end;
        }
        const origin = listOrigin() - list.scrollTop;
        rows = entries.flatMap(entry => {
          const lane = steps.get(entry.clip.id)?.querySelector(`.script-audio-lane[data-track="${track}"]`);
          const rect = lane?.getBoundingClientRect();
          return rect?.height && entry.end > entry.start ? [{ ...entry, top: rect.top - origin, height: rect.height }] : [];
        });
        if (!rows.length) return false;
        ctx.pause();
        const playhead = ctx.getTime();
        const neighbors = spans.filter(span => span.layer.id !== id && span.layer.type === 'audio' && scriptAudioTrack(span.layer) === track);
        const anchors = [playhead, rows.at(-1).end, ...neighbors.flatMap(span => [span.start, span.end])];
        guides = [...rows.map(row => ({ time: row.start, pixel: row.top })), ...anchors.map(time => ({ time, pixel: pixelAt(rows, time) }))];
        nights = original.layer.audioEdit?.throughNight ? nightIntervals(entries) : [];
        interval = nights.find(night => night.clip.id === original.layer.clipId);
        if (interval) original = { ...original, ...nightAudioRange(original.layer, interval) };
        origins = list.querySelectorAll(`[data-audio-id="${CSS.escape(id)}"]`);
        origins.forEach(item => item.classList.add('is-drag-source'));
        list.classList.add('is-audio-dragging');
        ghost = visual('script-audio-ghost');
        guide = visual('script-audio-guide'); guide.hidden = true;
        hint = visual('script-audio-drag-time');
        ghost.dataset.track = track;
        const lane = marker.parentElement.getBoundingClientRect(), box = list.getBoundingClientRect();
        ghost.style.left = hint.style.left = `${lane.left - box.left - list.clientLeft}px`;
        ghost.style.width = `${lane.width}px`;
        list.addEventListener('scroll', onScroll);
        view.addEventListener('blur', cancel);
        view.addEventListener('resize', cancel);
      },
      onMove(sample) {
        if (!ghost || project !== ctx.getProject()) return;
        pointer = sample.event;
        update(pointer);
        frame ||= view.requestAnimationFrame(scroll);
      },
      onEnd(up, canceled) {
        if (!ghost) return;
        if (!canceled && project === ctx.getProject()) update(up);
        view.cancelAnimationFrame(frame);
        view.removeEventListener('blur', cancel);
        view.removeEventListener('resize', cancel);
        list.removeEventListener('scroll', onScroll);
        list.classList.remove('is-audio-dragging');
        origins.forEach(item => item.classList.remove('is-drag-source'));
        ghost.remove(); guide.remove(); hint.remove();
        if (canceled || !proposed || project !== ctx.getProject()) return;
        if (Math.abs(proposed.start - original.start) < EPSILON && Math.abs(proposed.end - original.end) < EPSILON) return;
        ctx.commit(edge === 'move' ? '移动音频时段' : '调整音频边界', target => {
          const layer = target.layers.find(item => item.id === id);
          if (layer) storeRange(layer, proposed, entries, track);
        });
      },
    });
  });
  return cancel;
}
