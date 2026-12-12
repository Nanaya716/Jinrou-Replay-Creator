import { createRuler } from './ruler.js';
import { atFrame, FPS, cueWindow, compile, clip } from './engine.js';
import { createPainter } from './media.js';
import { createPlayer } from './movie.js';
import { icon } from './icons.js';
import { $, message, time, toast } from './ui.js';

export function playback(current, changed) {
  const canvas = $('#canvas');
  const painter = createPainter(canvas),
    audio = createPlayer();
  let displayFull = true,
    lastView,
    lastId;
  let frame = 0,
    running = false,
    loop = false,
    request,
    origin,
    originFrame,
    rate = 1,
    sequence = 0,
    lastAudioError;
  const ruler = createRuler(current, () => frame);
  function clock() {
    $('#now').textContent = time(frame, true);
    ruler.position(true);
  }
  function draw(full = false) {
    const doc = current();
    let e = doc.entry;
    let project = doc.project;
    if (!e && !project.clips.length) {
      // The template is visible even before the first line. It never inserts data into a new document.
      project = { ...project, clips: [clip('say')] };
      e = compile(project).entries[0];
    }
    const ticket = ++sequence;
    clock();
    displayFull = full;
    if (!e) {
      painter.dispose();
      $('#stageLoading').hidden = true;
      return;
    }
    if (lastView !== doc.view || lastId !== doc.id) {
      $('#stageLoading').hidden = false;
      lastView = doc.view;
      lastId = doc.id;
    }
    painter
      .draw(project, e, frame - e.start, full)
      .then(missing => {
        if (ticket !== sequence) return;
        $('#stageLoading').hidden = true;
        $('#mediaWarning').hidden = !missing?.length;
        if (missing?.length)
          $('#mediaWarning').textContent = '缺少 ' + missing.length + ' 个素材，导出前请检查工作区。';
      })
      .catch(err => {
        $('#stageLoading').textContent = '无法显示画面';
        stop();
        message(err);
      });
  }
  function update() {
    stop();
    const doc = current(),
      plan = doc.plan;
    const e = doc.entry;
    const empty = $('#empty');
    empty.hidden = !!e || !doc.project.clips.length;
    $('#mediaWarning').hidden = true;
    if (!empty.hidden)
      empty.innerHTML = '<h2>此视点没有可见片段</h2><button data-view="all" class="outline">查看全部频道</button>';
    frame = e?.start ?? 0;
    $('#total').textContent = time(plan.frames, true);
    $('#play').disabled = !e;
    try {
      ruler.redraw();
    } catch (err) {
      message(err);
    }
    draw(true);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(request);
    audio.stop();
    $('#play').innerHTML = icon('play');
    $('#play').title = '播放  空格';
  }
  function jump(to, full = true) {
    stop();
    const doc = current();
    if (!to) return;
    const change = doc.entry !== to;
    doc.select(to.clip.id);
    frame = to.start;
    if (change) changed();
    draw(full);
  }
  function advance(n) {
    const doc = current();
    const pos = doc.plan.entries.indexOf(doc.entry);
    jump(doc.plan.entries[pos + n]);
  }
  function seek(value) {
    const doc = current();
    const e = atFrame(doc.plan, value);
    if (!e) return;
    const change = e !== doc.entry;
    frame = value;
    if (change) {
      doc.select(e.clip.id);
      changed();
    }
    if (e.end - frame < FPS) painter.preload(doc.project, atFrame(doc.plan, e.end));
    draw();
  }
  function tick(now) {
    if (!running) return;
    const doc = current();
    let next = originFrame + Math.floor((Math.max(0, now - origin) * FPS * rate) / 1000);
    if (loop && next >= doc.entry.end) {
      next = doc.entry.start + ((next - doc.entry.start) % (doc.entry.end - doc.entry.start));
      originFrame = next;
      origin = now;
    }
    if (next >= doc.plan.frames) {
      stop();
      seek(doc.plan.frames - 1);
      return;
    }
    if (next !== frame) seek(next);
    audio.sync(doc.project, doc.plan, frame, rate);
    if (audio.error && audio.error !== lastAudioError) toast(audio.error, true);
    lastAudioError = audio.error;
    request = requestAnimationFrame(tick);
  }
  function toggle() {
    if (running) {
      stop();
      return;
    }
    const doc = current();
    if (!doc.entry) return;
    if (frame >= doc.plan.frames - 1) seek(loop ? doc.entry.start : 0);
    running = true;
    originFrame = frame;
    origin = performance.now();
    $('#play').innerHTML = icon('pause');
    $('#play').title = '暂停  空格';
    draw();
    audio.sync(doc.project, doc.plan, frame, rate);
    request = requestAnimationFrame(tick);
  }
  function toggleLoop() {
    loop = !loop;
    $('[data-action="loop"]').setAttribute('aria-pressed', String(loop));
    toast(loop ? '循环当前片段' : '按顺序连续播放');
  }
  $('#seek').addEventListener('input', event => {
    stop();
    seek(Number(event.target.value));
  });
  $('#rate').addEventListener('change', event => {
    originFrame = frame;
    origin = performance.now();
    rate = Number(event.target.value);
  });
  canvas.addEventListener('click', toggle);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
  });
  function inspectCue(index) {
    const cut = cueWindow(current().entry, index);
    if (!cut) return toast('此停顿超出台词或片段范围，请检查时间设置。', true);
    stop();
    seek(cut.end);
    if (cut.truncated) toast('片段提前结束，停顿后的表情尚未出现。', true);
  }
  return {
    update,
    draw,
    stop,
    toggle,
    toggleLoop,
    jump,
    advance,
    inspectCue,
    position() {
      return { full: displayFull, local: frame - (current().entry?.start ?? 0) };
    },
    get frame() {
      return frame;
    },
    get running() {
      return running;
    },
    step(delta) {
      stop();
      seek(Math.min(current().plan.frames - 1, Math.max(frame + delta, 0)));
    },
  };
}
