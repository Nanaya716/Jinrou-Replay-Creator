import { replaceSkin } from './skin.js';
import { bulkDialog } from './bulk.js';
import { changeSpeaker } from './selection.js';
import { framingDialog } from './framing.js';
import { blank, clip, tally, uid, FPS } from './engine.js';
import { Editor, moveClip, splitSpeech, updateSpeech } from './edit.js';
import { glyphs } from './typography.js';
import { icon } from './icons.js';
import { example, listProjects, openProject, save, choose } from './local.js';
import { audioLength, upload } from './media.js';
import { playback } from './playback.js';
import { windows } from './windows.js';
import { $, $$, message, toast, views } from './ui.js';
import { renderComposer, renderList, renderProperties, scriptLine } from './panels.js';

let doc = new Editor(blank()),
  mode = 'script',
  panel = 'shot',
  timer,
  searchTimer,
  saveError,
  cursor,
  lastCursorId,
  loaded = false;
const current = () => doc;
for (const el of $$('[data-icon]')) el.outerHTML = icon(el.dataset.icon);
const play = playback(current, onSelect);
const modal = windows({ current, position: play.position, activate, change, select, add, saved, focus, showTab });

function savedLabel() {
  if (!document.documentElement.hasAttribute('data-encoding'))
    document.title = (doc.dirty ? '• ' : '') + doc.project.title + ' · 人狼 Replay';
  const s = $('#saved');
  s.classList.toggle('problem', Boolean(saveError));
  s.innerHTML =
    icon(saveError ? 'alert' : doc.dirty || doc.inflight ? 'clock' : 'check') +
    '<span>' +
    (saveError
      ? '保存失败'
      : doc.inflight
        ? '正在保存'
        : doc.dirty
          ? '待保存'
          : doc.revision
            ? '已保存'
            : '本地副本') +
    '</span>';
  s.title = saveError || '保存到本机  ⌘S';
}
async function saved(manual = false) {
  clearTimeout(timer);
  const target = doc;
  try {
    const pending = save(target);
    savedLabel();
    await pending;
    if (target !== doc) return;
    saveError = '';
    if (manual) toast('已保存到 Workspace/projects');
    if (doc.dirty) schedule();
  } catch (error) {
    if (target === doc) saveError = error.message;
    throw error;
  } finally {
    savedLabel();
  }
}
function schedule() {
  clearTimeout(timer);
  savedLabel();
  timer = setTimeout(() => saved().catch(message), 800);
}
function header() {
  $('#projectTitle').textContent = doc.project.title || '未命名村';
  $('[data-action="undo"]').disabled = !doc.past.length;
  $('[data-action="redo"]').disabled = !doc.future.length;
  for (const b of $$('#views button')) {
    b.setAttribute('aria-pressed', String(doc.view === b.dataset.view));
    b.title = views[b.dataset.view] + (b.dataset.view === 'all' ? '，包含全部非公开信息' : '');
  }
  for (const b of $$('.tabs button')) b.classList.toggle('active', [mode, panel].includes(b.dataset.action));
  savedLabel();
}
function showCurrent(scroll = false) {
  if (mode !== 'script') return;
  const selected = $('#list .current');
  const row = doc.entry && $('#list [data-clip="' + CSS.escape(doc.entry.clip.id) + '"]');
  if (selected && selected !== row) {
    selected.classList.remove('current');
    selected.setAttribute('aria-current', 'false');
  }
  if (row) {
    row.classList.add('current');
    row.setAttribute('aria-current', 'true');
    if (scroll) {
      const list = $('#list'),
        y = row.offsetTop - list.scrollTop;
      if (y < 2 || y + row.offsetHeight > list.clientHeight)
        list.scrollTop = row.offsetTop - list.clientHeight * 0.32;
    }
  }
}
function list(scroll = false) {
  renderList(doc, mode, $('#query').value);
  showCurrent(scroll);
}
function onSelect() {
  showCurrent(true);
  if (lastCursorId !== doc.item?.id) {
    cursor = null;
    lastCursorId = doc.item?.id;
  }
  renderComposer(doc);
  if (panel === 'shot') {
    $('#properties').scrollTop = 0;
    renderProperties(doc, panel);
  }
}
function render(scroll = true) {
  header();
  list(scroll);
  renderComposer(doc);
  renderProperties(doc, panel);
  play.update();
  if (lastCursorId !== doc.item?.id) {
    cursor = null;
    lastCursorId = doc.item?.id;
  }
}
function showTab(tab) {
  if (tab === 'cast' || tab === 'script') {
    mode = tab;
    $('#query').value = '';
    list(true);
  } else {
    panel = tab;
    $('#properties').scrollTop = 0;
    renderProperties(doc, panel);
  }
  header();
}

async function activate(next, copy = false) {
  play.stop();
  if (!copy && (doc.dirty || doc.inflight)) await saved();
  clearTimeout(timer);
  doc = next;
  saveError = '';
  mode = 'script';
  panel = 'shot';
  $('#query').value = '';
  $('#dialog').close();
  render();
  if (doc.dirty) schedule();
}
function change(operation, key = '', partial = false) {
  play.stop();
  doc.change(operation, key);
  if (partial) {
    const row = $('#list .current');
    if (row && doc.entry) row.outerHTML = scriptLine(doc.project, doc.entry, true);
    if ($('#metrics') && doc.entry)
      $('#metrics').textContent =
        glyphs(doc.item.text).length + ' 字　·　' + ((doc.entry.end - doc.entry.start) / FPS).toFixed(1) + 's';
    if (key === 'text' && panel === 'shot' && doc.item?.cues?.length) renderProperties(doc, panel);
    header();
    play.update();
  } else render();
  schedule();
}
function select(id, view) {
  if (view && view !== doc.view) {
    doc.switchView(view);
    mode = 'script';
    $('#query').value = '';
    render();
  }
  const e = doc.plan.entries.find(e => e.clip.id === id);
  if (!e) return;
  if (mode !== 'script' || $('#query').value) showTab('script');
  play.jump(e);
  showCurrent(true);
}
function focus() {
  $('#speech')?.focus();
}
function insert(scene) {
  change((p, c) => {
    p.clips.splice(c ? doc.entry.index + 1 : p.clips.length, 0, scene);
    if (scene.channel !== 'public' && !['all', scene.channel].includes(doc.view)) doc.view = 'all';
    return scene.id;
  });
  if (mode !== 'script' || $('#query').value) showTab('script');
  if (panel !== 'shot') showTab('shot');
  if (scene.type === 'say') focus();
}
function add(type) {
  const c = doc.item,
    e = doc.entry;
  const props = {};
  if (type === 'say') {
    props.speaker = c?.speaker || doc.project.cast[0]?.id || '';
    props.channel = c?.channel || 'public';
  }
  if (type === 'day' || type === 'night') props.day = (e?.day || 1) + (type === 'day' && e?.night ? 1 : 0);
  if (type === 'death') props.text = '{name} 被处刑了。';
  if (type === 'vote') props.ballots = [];
  insert(clip(type, props));
}
function position() {
  const text = doc.item?.text || '';
  return glyphs(text.slice(0, cursor ?? text.length)).length;
}
function cue() {
  const at = position();
  change((p, c) => {
    (c.cues ??= []).push({ at, pause: 0.5 });
    c.cues.sort((a, b) => a.at - b.at);
  });
  if (panel !== 'shot') showTab('shot');
  $('#studio').classList.remove('hide-inspector');
  if (matchMedia('(max-width:1070px)').matches) $('#studio').classList.add('show-inspector');
  const i = doc.item.cues.findLastIndex(c => c.at === at);
  const input = $('[data-bind="cues.' + i + '.pause"]');
  input?.focus();
  input?.select();
}
function split() {
  const c = doc.item;
  if (c?.type !== 'say') return;
  const parts = splitSpeech(c, position());
  change(p => {
    p.clips.splice(doc.entry.index, 1, ...parts);
    return parts[1].id;
  });
  focus();
  $('#speech').setSelectionRange(0, 0);
  if (c.sound) toast('配音保留在前句，请检查切分位置。');
}
function history(redo) {
  play.stop();
  doc.undo(redo);
  render();
  schedule();
}
function navigate(delta) {
  const now = doc.plan.entries.indexOf(doc.entry);
  const next = doc.plan.entries[now + delta];
  if (!next) return;
  change((p, c) => {
    const insertion = delta === 1 ? p.clips[next.index + 1]?.id : next.clip.id;
    moveClip(p, c.id, insertion);
  });
}
async function media(key) {
  const audio = ['music', 'sound', 'score'].includes(key);
  const [file] = await choose(audio ? 'audio/*' : 'image/png,image/jpeg,image/webp,image/avif,image/gif');
  if (!file) return;
  const target = doc,
    id = doc.item?.id;
  if (audio && file.size > 128 * 1024 * 1024) throw new Error('单个音频超过 128 MiB，请先分段。');
  const seconds = audio ? await audioLength(file) : undefined;
  const src = await upload(file, audio ? 'audio' : 'image');
  if (target !== doc || id !== doc.item?.id) throw new Error('片段已更改，请重新选择素材。');
  change((p, c) => {
    if (audio)
      (key === 'music' ? p : c)[key] = {
        name: file.name,
        src,
        volume: key === 'sound' ? 1 : 0.2,
        ...(seconds && { seconds }),
      };
    else if (key === 'clip') c.bg = src;
    else p.style[key] = src;
  });
  if (audio && !seconds) toast('未能读取音频时长，请预览确认格式和音频长度。', true);
  if (key === 'sound' && doc.item.duration && seconds > doc.item.duration + 0.02)
    toast('配音超出固定时长，请清空时长以容纳整段声音。', true);
}
function removeMedia(key) {
  change((p, c) => {
    if (key === 'music') delete p.music;
    else if (key === 'sound' || key === 'score') delete c[key];
    else if (key === 'clip') delete c.bg;
    else p.style[key] = '';
  });
}
function bind(el, partial) {
  const key = el.dataset.bind;
  const numeric = el.type === 'number' || el.type === 'range';
  if (
    numeric &&
    el.value !== '' &&
    (!Number.isFinite(el.valueAsNumber) || el.validity.rangeUnderflow || el.validity.rangeOverflow)
  ) {
    renderProperties(doc, panel);
    throw new Error('请输入 ' + el.min + ' 至 ' + el.max + ' 之间的数值。');
  }
  if (key === 'speaker' && el.value === '~new') {
    el.value = doc.item.speaker;
    modal['new-speaker']();
    return;
  }
  const value = el.type === 'checkbox' ? el.checked : numeric ? el.valueAsNumber : el.value;
  const pieces = key.split('.');
  const prop = pieces.pop();
  change(
    (p, c) => {
      if (key === 'text') {
        updateSpeech(c, value);
        return;
      }
      if (key === 'speaker') {
        changeSpeaker(c, value);
        return;
      }
      const obj = pieces.reduce((a, k) => a[k], ['style', 'music'].includes(pieces[0]) ? p : c);
      if (numeric && el.value === '') {
        if (!['duration', 'speed', 'hold'].includes(key)) throw new Error('该数值不能为空。');
        delete obj[prop];
      } else obj[prop] = value;
      if (key === 'channel' && value !== 'public' && doc.view !== value && doc.view !== 'all') doc.view = 'all';
    },
    key,
    partial
  );
  if (key.startsWith('cues.') && !partial) play.inspectCue(Number(key.split('.')[1]));
}
const commands = {
  ...modal,
  'default-skin': () =>
    change(p => {
      replaceSkin(p);
      p.style.day = '';
      p.style.night = '';
      p.style.roster = true;
      p.style.board = true;
      p.style.fontScale = 1;
    }),
  bulk: () => bulkDialog(doc, change),
  script: () => showTab('script'),
  cast: () => showTab('cast'),
  shot: () => showTab('shot'),
  style: () => showTab('style'),
  save: () => saved(true),
  undo: () => history(false),
  redo: () => history(true),
  play: play.toggle,
  prev: () => play.advance(-1),
  next: () => play.advance(1),
  loop: play.toggleLoop,
  fullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : $('#monitor').requestFullscreen()),
  'focus-preview': () => {
    const active = $('#studio').classList.toggle('cinema');
    $('#cinema').setAttribute('aria-pressed', String(active));
  },
  'toggle-list': () => {
    const small = matchMedia('(max-width:835px)').matches;
    $('#studio').classList.toggle(small ? 'mobile-list' : 'hide-list');
    if (small) $('#studio').classList.remove('show-inspector');
  },
  'toggle-inspector': () => {
    const small = matchMedia('(max-width:1070px)').matches;
    $('#studio').classList.toggle(small ? 'show-inspector' : 'hide-inspector');
    if (small) $('#studio').classList.remove('hide-inspector', 'mobile-list');
  },
  add: b => (b?.id === 'sideAdd' && mode === 'cast' ? modal['add-cast']() : modal.add()),
  say: () => add('say'),
  split,
  cue,
  frame: () => framingDialog(doc, change),
  'stop-score': () =>
    change((p, c) => {
      c.score = 'stop';
    }),
  'default-score': () =>
    change((p, c) => {
      c.score = 'default';
    }),
  'inspect-cue': b => play.inspectCue(Number(b.dataset.i)),
  'remove-cue': b =>
    change((p, c) => {
      c.cues.splice(Number(b.dataset.i), 1);
    }),
  duplicate: () => {
    if (doc.item) insert({ ...structuredClone(doc.item), id: uid() });
  },
  delete: () => {
    if (!doc.item) return;
    change(p => {
      p.clips.splice(doc.entry.index, 1);
    });
    toast('已移除片段，按 ⌘Z 撤销。');
  },
  'move-up': () => navigate(-1),
  'move-down': () => navigate(1),
  revote: () => insert(clip('vote', { channel: doc.item.channel, title: '复投结果', ballots: [] })),
  execute: () =>
    insert(
      clip('death', {
        channel: doc.item.channel,
        title: '处刑',
        target: tally(doc.item.ballots)[0].id,
        text: '{name} 被处刑了。',
      })
    ),
  unquote: () =>
    change((p, c) => {
      delete c.quote;
      delete c.ref;
    }),
  white: () =>
    change((p, c) => {
      c.result = (c.result || '').replace(/[●○]$/, '') + '○';
    }),
  black: () =>
    change((p, c) => {
      c.result = (c.result || '').replace(/[●○]$/, '') + '●';
    }),
};
async function handleClick(event) {
  const b = event.target.closest('button');
  if (!b || b.disabled || !loaded) return;
  const { action, view, person, clip: id } = b.dataset;
  if (
    !['play', 'prev', 'next', 'loop', 'fullscreen', 'toggle-list', 'toggle-inspector', 'focus-preview'].includes(
      action
    )
  )
    play.stop();
  if (view) {
    doc.switchView(view);
    $('#query').value = '';
    render();
    if (view !== 'all')
      toast(views[view] + ' · 已隐藏 ' + (doc.project.clips.length - doc.plan.entries.length) + ' 个片段');
    return;
  }
  if (id && event.shiftKey && doc.entry && id !== doc.item.id) return bulkDialog(doc, change, id);
  if (id) {
    $('#studio').classList.remove('mobile-list');
    return play.jump(doc.plan.entries.find(e => e.clip.id === id));
  }
  if (person) return modal.editPerson(person);
  if (/^(file|bg)-/.test(action)) return media(action.split('-')[1]);
  if (/^(clear|remove)-(day|night|clip|music|sound|score)$/.test(action)) return removeMedia(action.split('-')[1]);
  if (Object.hasOwn(commands, action)) await commands[action](b);
}
document.addEventListener('click', e => handleClick(e).catch(message));
document.addEventListener('input', event => {
  const el = event.target;
  if (!el.dataset.bind || !['text', 'textarea', 'range', 'color'].includes(el.type)) return;
  try {
    bind(el, true);
  } catch (e) {
    message(e);
  }
});
document.addEventListener('change', event => {
  const el = event.target;
  if (!el.dataset.bind || ['text', 'textarea', 'range', 'color'].includes(el.type)) return;
  try {
    bind(el, false);
  } catch (e) {
    render();
    message(e);
  }
});
document.addEventListener('selectionchange', () => {
  const el = $('#speech');
  if (document.activeElement === el && el) cursor = el.selectionStart;
});
document.addEventListener('focusin', event => {
  if (event.target.dataset.bind) play.stop();
});
$('#query').oninput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => list(true), 75);
};
$('#phase').onchange = () => {
  if ($('#phase').value) select($('#phase').value);
  $('#phase').value = '';
};
let dragging;
$('#list').ondragstart = event => {
  const row = event.target.closest('[data-clip]');
  if (!row) {
    event.preventDefault();
    return;
  }
  dragging = row.dataset.clip;
  event.dataTransfer.setData('text/plain', dragging);
  event.dataTransfer.effectAllowed = 'move';
};
$('#list').ondragover = event => {
  if (!dragging) return;
  event.preventDefault();
  const row = event.target.closest('[data-clip]');
  $('#list .drop')?.classList.remove('drop');
  row?.classList.add('drop');
};
$('#list').ondragend = () => {
  dragging = null;
  $('#list .drop')?.classList.remove('drop');
};
$('#list').ondrop = event => {
  if (!dragging) return;
  event.preventDefault();
  const row = event.target.closest('[data-clip]');
  const id = dragging;
  dragging = null;
  try {
    change(p => {
      moveClip(p, id, row?.dataset.clip);
      return id;
    });
  } catch (e) {
    message(e);
  }
};

document.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229 || !loaded || $('#dialog').open) return;
  const k = event.key.toLowerCase(),
    mod = event.metaKey || event.ctrlKey;
  const control = event.target.closest('input,textarea,select,[contenteditable]');
  const keys = { ' ': 'play', v: 'focus-preview', arrowup: 'prev', arrowdown: 'next', f: 'fullscreen' };
  const shortcuts = {
    s: 'save',
    z: event.shiftKey ? 'redo' : 'undo',
    y: 'redo',
    d: 'duplicate',
    enter: event.shiftKey ? 'split' : 'say',
  };
  let op;
  if (mod && k === 'f')
    op = () => {
      $('#studio').classList.remove('hide-list');
      $('#query').focus();
      $('#query').select();
    };
  else if (mod && shortcuts[k]) op = commands[shortcuts[k]];
  else if (!control && !mod && !event.altKey) {
    if (k === 'arrowleft' || k === 'arrowright')
      op = () => play.step((k === 'arrowright' ? 1 : -1) * (event.shiftKey ? 30 : 1));
    else if (keys[k]) op = commands[keys[k]];
    else if (k === 'delete' || k === 'backspace') op = commands.delete;
  }
  if (k === 'escape' && !document.fullscreenElement) {
    if ($('#studio').classList.contains('cinema')) op = commands['focus-preview'];
    $('#studio').classList.remove('mobile-list', 'show-inspector');
  }
  if (
    op &&
    $('#studio').classList.contains('cinema') &&
    !['play', 'prev', 'next', 'fullscreen', 'focus-preview'].some(key => op === commands[key]) &&
    !['arrowleft', 'arrowright', 'escape'].includes(k)
  )
    commands['focus-preview']();
  if (op) {
    event.preventDefault();
    Promise.resolve()
      .then(() => op())
      .catch(message);
  }
});
window.addEventListener('beforeunload', event => {
  if (!doc.dirty && !doc.inflight && !modal.hasActiveWrite()) return;
  event.preventDefault();
  event.returnValue = '';
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && doc.dirty) saved().catch(message);
});
async function init() {
  try {
    const projects = await listProjects();
    const last = projects.find(r => !r.broken);
    const next = last ? await openProject(last.id) : await example();
    if (next) doc = next;
    const memory = JSON.parse(localStorage.getItem('studio-position-' + doc.id) || 'null');
    if (memory && Object.hasOwn(views, memory.view)) {
      doc.switchView(memory.view);
      doc.select(memory.id);
    }
  } catch (e) {
    message(e);
  }
  loaded = true;
  render();
}
window.addEventListener('pagehide', () => {
  if (doc.revision > 0)
    localStorage.setItem('studio-position-' + doc.id, JSON.stringify({ id: doc.item?.id, view: doc.view }));
});
init().catch(message);

const grip = $('#grip'),
  composer = $('#composer');
function resizeComposer(height) {
  const px = Math.round(Math.min(Math.max(height, 152), Math.max(152, innerHeight * 0.52)));
  composer.style.height = px + 'px';
  grip.setAttribute('aria-valuenow', px);
}
grip.onpointerdown = event => {
  grip.setPointerCapture(event.pointerId);
};
grip.onpointermove = event => {
  if (grip.hasPointerCapture(event.pointerId)) resizeComposer(innerHeight - event.clientY);
};
grip.ondblclick = () => {
  composer.style.height = '';
};
grip.onkeydown = event => {
  if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  resizeComposer(composer.offsetHeight + (event.key === 'ArrowUp' ? 20 : -20));
};
