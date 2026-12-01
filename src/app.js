import { copyProject, makeClip, makeLayer, validateProject, validateScenePresets, timeline, duration, frameAt, cueOffset, uid, insertScene, SCENE_TYPES, isSceneClip, isLockedStage, sceneArtField, sceneCopyField, scenePreviewTime, pruneOrganization } from './model.js';
import { revealEntryIndex } from './reveal.js';
import { uiMessages } from './i18n.js';
import { CHANNEL_NAMES, sceneryAt, sceneryAssetId, backdropCandidates, availableNightImage } from './scenery.js';
import { createVillageProject, isVillageProject, setVillageNoteWidth } from './village-kit.js';
import { newReplayFrom } from './new-replay.js';
import { createPreparation } from './preparation.js';
import { createRenderer, createAudioPlayer, layerGeometry, audioSpans } from './render.js';
import { exportPremiere, PREMIERE_LIMITS } from './export.js';
import { exportAvi, AVI_LIMITS } from './avi.js';
import { canSaveMp4, exportMp4, mp4VideoSettings, MP4_QUALITIES, MP4_RESOLUTIONS } from './mp4.js';
import { planExport } from './export-range.js';
import { mountExportPreview } from './export-preview.js';
import { formatAudioTime } from './audio.js';
import { createPanels } from './panels.js';
import { createTracks } from './tracks.js';
import { createSimple } from './simple.js';
import { createScriptAudio } from './script-audio.js';
import { openDraft } from './draft.js';
import { importPresets } from './reuse.js';
import { rosterDefinition, rosterState, rosterAssetId, isRosterCount } from './roster.js';
import { noteDefinition } from './notes.js';
import { checkFontFile, readFont, checkProjectFileSize, checkMediaFiles, readMediaFile, offloadInlineAssets, collectWorkspaceAssets } from './local-files.js';
import { icon } from './icons.js';
import { setLayerProperty } from './font-controls.js';
import { cancelNumberScrub } from './number-field.js';
import { createMenu, textContextTarget, contextIds } from './context-menu.js';
import { layerThumbnailAssetId, updateAssetThumbnail } from './thumbnails.js';
import { geometryEdits, resizeGeometry, setLayerGeometry } from './layout.js';
import { classifyShortcut, shouldCoalesceHistory, inputKind, isDirtyInput } from './shortcuts.js';

const $ = id => document.getElementById(id);
const themeStorageKey = 'jinrou.replay.theme.v1';
function applyStudioTheme(mode) {
  const next = mode === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'light' ? '#eef0f4' : '#14161a');
  const toggle = $('theme-toggle');
  if (toggle) {
    toggle.innerHTML = icon(next === 'light' ? 'night' : 'day');
    const label = next === 'light' ? '切换到暗夜工作台主题' : '切换到日间工作台主题';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
  }
}
try {
  const savedTheme = localStorage.getItem(themeStorageKey);
  applyStudioTheme(savedTheme === 'light' ? 'light' : 'dark');
} catch { applyStudioTheme('dark'); }
for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);
if ($('theme-toggle')) {
  applyStudioTheme(document.documentElement.dataset.theme || 'dark');
  $('theme-toggle').onclick = () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyStudioTheme(next);
    try { localStorage.setItem(themeStorageKey, next); } catch { /* ignore */ }
  };
}
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
const elements = (tag, className, value) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (value !== undefined) el.textContent = value;
  return el;
};
const canvas = $('scene');
const defaultPresetsKey = 'jinrou.replay.scene-presets.v1';
function readDefaultPresets() {
  try {
    const stored = localStorage.getItem(defaultPresetsKey);
    if (stored) return validateScenePresets(JSON.parse(stored));
  } catch { /* An unavailable store or an old preference should not block opening a replay. */ }
  return null;
}
function writeDefaultPresets(settings) {
  try {
    localStorage.setItem(defaultPresetsKey, JSON.stringify(settings));
    return true;
  } catch { return false; }
}
function withNewProjectDefaults(next) {
  const settings = next.scenePresets || readDefaultPresets();
  if (settings) next.scenePresets = settings;
  return next;
}
let renderer = createRenderer(canvas);
let audio = createAudioPlayer();
let project = withNewProjectDefaults(createVillageProject({ skin: 'blank' }));
let draft;
let restoreError = '';
try {
  const opened = await openDraft();
  if (opened.project) project = validateProject(opened.project);
  draft = opened;
} catch (error) { restoreError = '草稿读取失败，本次请另存工程；不会覆盖原草稿。' + error.message; }
let time = 0;
let layoutMode = false;
let preparing = !project.clips.length;
let fullCaptionId = '', playFromId = project.clips[0]?.id || '';
let selection = project.clips.length ? { type:'clip', ids:[project.clips[0].id] } : {type:'layer', ids:[]};
let draftEpoch = 0, persisted = 0, writing = false, draftTimer;
let playing = false, playbackEpoch = 0, animation = 0, muted = false;
let toastTimer, warmUpTimer, exportTask, liveProject, numericPreview, lastRenderError = '';
let undoStack = [], redoStack = [];
let lastCommitMeta = null;
let lastInputWasKeyboard = false;
let pointerDraggingRange = null;
let projectSession = 0;
let fileSavedRevision = draft?.project ? -1 : 0, revision = 0;
let projectFile = null, savingFile = false;
const desktopFiles = window.replayDesktop && typeof window.showSaveFilePicker === 'function' && typeof window.showOpenFilePicker === 'function';
const projectFileTypes = [{ description: 'Replay 工程', accept: { 'application/json': ['.json'] } }];
const dialog = $('studio-dialog');
let panels, tracks, simple, preparation;

let thumbnailFrame;

function notify(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4300);
}
function saveStatus(message) { $('save-status').textContent = message; }
async function persist() {
  if (!draft || writing || draftEpoch === persisted) return;
  writing = true;
  const target = draftEpoch;
  try {
    await draft.write(project);
    persisted = target;
    if (target === draftEpoch) saveStatus('草稿已保存');
  } catch (error) {
    saveStatus('草稿未保存');
    notify('请保存工程文件。' + error.message);
  } finally {
    writing = false;
    if (target !== draftEpoch) void persist();
  }
}
function scheduleDraft() {
  draftEpoch++;
  clearTimeout(draftTimer);
  saveStatus(draft ? '正在保存…' : '请保存工程文件');
  if (draft) draftTimer = setTimeout(persist, 300);
}
window.addEventListener('beforeunload', event => {
  if ((persisted !== draftEpoch && fileSavedRevision !== revision) || exportTask || savingFile) {
    event.preventDefault(); event.returnValue = '';
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pause(); void persist(); }
});

function stamp(seconds) {
  const fps = project.fps;
  const frames = Math.max(0, Math.round(seconds * fps));
  return [Math.floor(frames / (3600 * fps)), Math.floor(frames / (60 * fps)) % 60, Math.floor(frames / fps) % 60, frames % fps]
    .map(value => String(value).padStart(2, '0')).join(':');
}
function displayTime() { return Math.min(time, Math.max(0, duration(project) - 0.00001)); }
function fitCanvas() {
  const stage = $('stage');
  const ratio = project.width / project.height;
  const gap = document.fullscreenElement || !layoutMode ? 0 : 16;
  const width = Math.max(1, Math.min(stage.clientWidth - gap, (stage.clientHeight - gap) * ratio));
  $('canvas-frame').style.width = width + 'px';
  $('canvas-frame').style.height = width / ratio + 'px';
}
function setOverlay(bounds) {
  const overlay = $('selection-overlay');
  overlay.replaceChildren();
  if (!layoutMode || selection.type !== 'layer' || playing || isLockedStage(frameAt(project, displayTime()).clip)) return;
  for (const bound of bounds.filter(b => selection.ids.includes(b.id))) {
    const box = elements('div','select-box');
    Object.assign(box.style, { left:bound.x/project.width*100+'%', top:bound.y/project.height*100+'%', width:bound.w/project.width*100+'%', height:bound.h/project.height*100+'%' });
    const grip = elements('span','move-handle',project.layers.find(l=>l.id===bound.id)?.name);
    grip.dataset.layerId = bound.id;
    grip.title = '拖动此元素';
    box.append(grip);
    if (selection.ids.length === 1) {
      const layer = project.layers.find(item => item.id === bound.id);
      box.append(elements('span','handle'));
      if (layer?.slice) for (const [axis, title] of [['right', '拖动调整宽度'], ['bottom', '拖动调整高度']]) {
        const handle = elements('span', `handle handle-${axis}`);
        handle.dataset.resize = axis; handle.title = title;
        box.append(handle);
      }
    }
    overlay.append(box);
  }
}
function updateLayerThumbnails(frame) {
  const { clip, expressionId, localTime } = frame;
  const reveal = clip?.results?.findLast(item => item.at <= localTime + 1e-9);
  const blackout = localTime + 1e-9 >= (clip?.blackoutAt ?? Infinity);
  if (thumbnailFrame && thumbnailFrame.clip === clip && thumbnailFrame.expressionId === expressionId &&
      thumbnailFrame.reveal === reveal && thumbnailFrame.blackout === blackout) return;
  thumbnailFrame = { clip, expressionId, reveal, blackout };
  const layers = new Map(project.layers.map(layer => [layer.id, layer]));
  const assets = new Map(project.assets.map(asset => [asset.id, asset]));
  for (const host of document.querySelectorAll('[data-layer-thumbnail]')) {
    const layer = layers.get(host.dataset.layerThumbnail);
    if (layer) updateAssetThumbnail(host, assets.get(layerThumbnailAssetId(project, layer, frame)));
  }
}
function previewNumeric(mutate) {
  if (!numericPreview) {
    pause();
    numericPreview = copyProject(liveProject || project);
  }
  try { mutate(numericPreview); }
  catch { clearNumericPreview(); return; } // The final edit reports validation errors through commit().
  paint();
}

function clearNumericPreview() {
  if (!numericPreview) return;
  numericPreview = null;
  paint();
}

function paint() {
  const p = numericPreview || liveProject || project;
  const activeRenderer = renderer;
  const t = displayTime();
  const previewPortrait = !playing && !layoutMode && !preparing && playFromId ? simple?.previewPortrait(playFromId) : undefined;
  renderer.draw(p,t,playing,{fullCaptionId: playing ? '' : fullCaptionId, previewPortrait}).then(result => {
    if (result.skipped || p !== (numericPreview || liveProject || project)) return;
    setOverlay(result.bounds);
    if (layoutMode && p === project) updateLayerThumbnails(result.frame);
  }).catch(error => {
    if (activeRenderer !== renderer) return;
    if (lastRenderError !== error.message) { lastRenderError = error.message; notify('预览失败。' + error.message); }
    if (playing) pause();
  });
  if (layoutMode) {
    $('time-readout').textContent = stamp(time);
    tracks?.updateTime();
  } else {
    const progress = $('preview-progress');
    progress.value = String(time);
    const label = playbackTime(time) + ' / ' + playbackTime(Number(progress.max));
    $('time-readout').textContent = label;
    progress.setAttribute('aria-valuetext', label);
    simple?.updateTime();
  }
}
function playbackTime(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}
function pause() {
  ++playbackEpoch;
  cancelAnimationFrame(animation);
  if (playing) audio.sync(project, time, false);
  playing = false;
  $('play').innerHTML = icon('play');
  $('play').setAttribute('aria-label','播放 (空格)');
}
function scheduleWarmUp(lookaheadClips = 8, lookbehindClips = 1, delay = 0) {
  clearTimeout(warmUpTimer);
  const run = () => {
    warmUpTimer = 0;
    const p = numericPreview || liveProject || project;
    void renderer.warmUp?.(p, displayTime(), { lookaheadClips, lookbehindClips });
  };
  if (delay > 0) warmUpTimer = setTimeout(run, delay);
  else run();
}
function seek(seconds) {
  pause();
  fullCaptionId = playFromId = '';
  time = clamp(Number(seconds) || 0, 0, duration(project));
  if (layoutMode && selection.type === 'layer') panels?.render();
  paint();
  scheduleWarmUp(6, 1, 120);
}
function previewClip(id, position) {
  const span = timeline(project).find(entry => entry.clip.id === id);
  if (!span) return;
  pause();
  time = Math.max(span.start, span.end - 0.00001);
  fullCaptionId = playFromId = id;
  if (position === undefined && isLockedStage(span.clip)) position = { seconds: scenePreviewTime(span.clip, span.clip.tallyAt || 0) };
  if (position === 'start') time = span.start;
  if (isSceneClip(span.clip) && Number.isFinite(position?.seconds)) {
    time = clamp(span.start + position.seconds, span.start, time);
  }
  if (Number.isInteger(position) && span.clip.cues[position]) {
    time = Math.min(time, span.start + cueOffset(span.clip, position) + span.clip.cues[position].pause);
    fullCaptionId = '';
  }
  paint();
  scheduleWarmUp(6, 1, 0);
}
async function play() {
  if (playing) { pause(); paint(); return; }
  const total = duration(project);
  if (total <= 0) return;
  if (playFromId) time = timeline(project).find(entry=>entry.clip.id===playFromId)?.start ?? time;
  fullCaptionId = playFromId = '';
  if (time >= total - 0.001) time = 0;
  const epoch = ++playbackEpoch;
  playing = true;
  $('play').innerHTML = icon('pause');
  $('play').setAttribute('aria-label','暂停 (空格)');
  try {
    if (!muted && audioSpans(project).some(s => s.layer.assetId)) await audio.prepare(project);
    // 播放起步前先等待首帧立绘与场景解码完成，并启动后续片段的滑动窗口预热
    await renderer.warmUp?.(project, displayTime(), { lookaheadClips: 10, lookbehindClips: 0, waitCurrent: true });
    if (!playing || epoch !== playbackEpoch) return;
    const origin = performance.now() / 1000 - time;
    const warmPosition = () => {
      const { clip, localTime } = frameAt(project, displayTime());
      return clip?.sceneType === 'reveal' ? `${clip.id}:${revealEntryIndex(localTime)}` : clip?.id || '';
    };
    let lastWarmed = warmPosition();
    function tick() {
      if (!playing || epoch !== playbackEpoch) return;
      time = Math.min(total, performance.now()/1000 - origin);
      audio.sync(project,time,!muted && time < total);
      if (audio.error) { notify('音频播放失败。' + audio.error.message); pause(); paint(); return; }
      if (time >= total) pause();
      const active = warmPosition();
      if (active && active !== lastWarmed) {
        lastWarmed = active;
        void renderer.warmUp?.(project, displayTime(), { lookaheadClips: 10, lookbehindClips: 0 });
      }
      paint();
      if (playing) animation = requestAnimationFrame(tick);
    }
    tick();
  } catch (error) {
    if (epoch !== playbackEpoch) return;
    pause(); paint(); notify('播放失败。' + error.message);
  }
}
function pruneSelection() {
  const items = selection.type === 'clip' ? project.clips : project.layers;
  selection = { ...selection, ids:selection.ids.filter(id => items.some(item => item.id === id)) };
}
function select(type, ids) {
  selection = { type, ids:[...new Set(ids)] };
  if (ids.length && type === 'layer') layoutMode = true;
  pruneSelection();
  render();
}
function render() {
  numericPreview = null;
  cancelNumberScrub();
  time = clamp(time, 0, duration(project));
  document.body.dataset.view = preparing ? 'prepare' : layoutMode ? 'layout' : 'speech';
  $('edit-prepare').textContent = project.clips.length ? '本局设置' : '准备本局';
  $('edit-prepare').setAttribute('aria-pressed', String(preparing));
  $('edit-layout').hidden = false;
  $('edit-layout').setAttribute('aria-pressed', String(layoutMode));
  $('edit-speech').setAttribute('aria-pressed', String(!preparing && !layoutMode));
  $('project-name').textContent = project.title;
  $('script-count').textContent = `${project.clips.length} 段`;
  document.title = project.title + ' · Replay Studio';
  $('format').textContent = project.width+' × '+project.height+'   /   '+project.fps+' FPS';
  $('blank-add').hidden = !layoutMode || project.layers.length > 0;
  $('undo').disabled = !undoStack.length;
  $('redo').disabled = !redoStack.length;
  $('undo').title = undoStack.length && undoStack.at(-1).label ? `撤销：${undoStack.at(-1).label} (Ctrl+Z)` : '撤销 (Ctrl+Z)';
  $('redo').title = redoStack.length && redoStack.at(-1).label ? `重做：${redoStack.at(-1).label} (Ctrl+Shift+Z)` : '重做 (Ctrl+Shift+Z)';
  $('export').disabled = duration(project) <= 0;
  $('remove').disabled = $('duplicate').disabled = !selection.ids.length;
  const clipIndex = selection.type === 'clip' ? project.clips.findIndex(c => c.id === selection.ids[0]) : -1;
  $('previous-clip').disabled = clipIndex < 1;
  $('next-clip').disabled = clipIndex < 0 || clipIndex >= project.clips.length - 1;
  $('script-selection').textContent = clipIndex < 0 ? '未选片段' : `第 ${clipIndex + 1} 段`;
  $('script-move-up').disabled = clipIndex < 1;
  $('script-move-down').disabled = clipIndex < 0 || clipIndex >= project.clips.length - 1;
  $('script-duplicate').disabled = $('script-remove').disabled = clipIndex < 0;
  $('foot-selection').textContent = project.layers.length + ' 个图层   ·   ' + stamp(duration(project));
  panels.render();
  if (preparing) {
    preparation?.render();
    liveProject = copyProject(project);
    const shot = frameAt(project, displayTime()).clip;
    if (!preparation?.reviewing() || !shot || isSceneClip(shot)) {
      liveProject.clips = [makeClip(preparation?.selectedCharacterId() || '', '')];
    }
  } else if (layoutMode) {
    tracks.render();
  } else {
    const progress = $('preview-progress');
    const total = duration(project);
    progress.max = String(total);
    progress.step = String(1 / project.fps);
    progress.disabled = total === 0;
    simple.render();
  }
  fitCanvas();
  paint();
}
function historyPoint(label = '') { return {project,selection,time,fullCaptionId,playFromId,layoutMode,preparing,label}; }
function commit(label, mutate) {
  pause();
  liveProject = null;
  const next = copyProject(project);
  try { mutate(next); pruneOrganization(next); validateProject(next); }
  catch (error) { notify(error.message); render(); return false; }
  const now = Date.now();
  const selectionKey = `${selection.type}:${selection.ids.join(',')}`;
  const meta = { label, selectionKey, at: now };
  if (!undoStack.length || !shouldCoalesceHistory(lastCommitMeta, meta)) {
    undoStack.push(historyPoint(label));
    if (undoStack.length > 120) undoStack.shift();
  }
  lastCommitMeta = meta;
  redoStack = [];
  if (next.assets.length > project.assets.length) {
    const existing = new Set(project.assets.map(asset => asset.src));
    const additions = next.assets.filter(asset => !existing.has(asset.src) && !asset.src.startsWith('assets/imported/'));
    void collectWorkspaceAssets(additions).catch(error => notify(error.message));
  }
  project = next;
  revision++;
  pruneSelection();
  scheduleDraft();
  render();
  void optimizeInlineAssets(32 * 1024 * 1024);
  return true;
}
let offloadingAssets = false;
async function optimizeInlineAssets(thresholdTotal = 8 * 1024 * 1024) {
  if (offloadingAssets) return;
  const session = projectSession;
  const inlineTotal = project.assets.reduce((sum, asset) => sum + (asset.src.startsWith('data:') ? asset.src.length : 0), 0);
  if (inlineTotal < thresholdTotal) return;
  offloadingAssets = true;
  try {
    const { migrated, savedBytes, replacements } = await offloadInlineAssets(project, { thresholdTotal });
    if (session !== projectSession || !replacements.size) return;
    const rewrite = target => {
      if (!target?.assets) return;
      target.assets = target.assets.map(asset => replacements.has(asset.src) ? { ...asset, src: replacements.get(asset.src) } : asset);
    };
    rewrite(project);
    for (const point of undoStack) rewrite(point.project);
    for (const point of redoStack) rewrite(point.project);
    if (liveProject) rewrite(liveProject);
    scheduleDraft();
    render();
    const savedMb = Math.max(1, Math.round(savedBytes / (1024 * 1024)));
    notify(`已自动将 ${migrated} 个内嵌素材转存到本地素材库，工程瘦身约 ${savedMb} MB。`);
  } finally {
    offloadingAssets = false;
  }
}
function restore(from,to) {
  if (!from.length) return;
  pause();
  liveProject = null;
  lastCommitMeta = null;
  const active = document.activeElement;
  if (active?.dataset) { delete active.dataset.dirty; delete active.dataset.pDirty; }
  const point = from.pop();
  const label = point.label || '';
  to.push(historyPoint(label));
  ({ project,selection,time,fullCaptionId,playFromId,layoutMode,preparing = false } = point);
  revision++;
  scheduleDraft();
  render();
  const verb = from === undoStack ? '已撤销' : '已重做';
  notify(label ? `${verb}：${label}` : verb);
}
async function importFont(file, layerId) {
  const session = projectSession;
  try {
    const font = await readFont(file);
    if (session !== projectSession) return;
    if (commit('导入字体', p => {
      const layer = p.layers.find(item => item.id === layerId);
      if (!layer) throw new Error('所选文字已移除。');
      const existing = p.fonts.find(item => item.src === font.src);
      if (!existing) p.fonts.push(font);
      setLayerProperty(layer, 'fontFamily', existing?.id || font.id);
    })) notify('已应用字体，将随工程保存。');
  } catch (error) { if (session === projectSession) notify('导入字体失败。' + error.message); }
}
const ctx = { left:$('left-panel'),right:$('right-panel'),isLayout:()=>layoutMode,getProject:()=>project,getSession:()=>projectSession,getSelection:()=>selection,getTime:()=>time,select,commit,seek,previewClip,previewNumeric,clearNumericPreview,editSegment:layer=>setEditor('speech',layer),notify,icon,pause,importFont };
const scriptAudio = createScriptAudio(ctx, { showDialog, closeDialog, elements, action });
panels = createPanels({ ...ctx, editAudio: scriptAudio.open });
tracks = createTracks(ctx);
simple = createSimple({ ...ctx,root:$('simple-panel'),scriptList:$('script-list'),addClip,duplicate,remove:removeSelected,reorderClip,readDefaultPresets,writeDefaultPresets,editScenery,addNightDiscussion,play,isPlaying:()=>playing,
  editAudio: scriptAudio.open,
  textFamily: (p, layer) => renderer.textFamily(p, layer),
  openPreparation: (step = 'people') => openPreparation(step),
  previewVillageNoteWidth: width => { pause(); liveProject = copyProject(project); setVillageNoteWidth(liveProject, width); paint(); },
  clearLayoutPreview: () => { liveProject = null; paint(); },
  addSceneAsset:(id, clipId)=>panels.addAsset(id, undefined, undefined, clipId),
  openCharacters:id=>panels.openCharacters(id), openReuse:()=>$('preset-source').click(), importFiles:files=>panels.importFiles(files) });
preparation = createPreparation({ ...ctx, root:$('preparation-panel'), nav:$('preparation-nav'), openProject:openProjectFile,
  openLogImport:() => { pause(); setEditor('speech'); simple.openScriptImport(); },
  start:() => {
    if (!project.clips.length && !commit('开始编写', p => { p.clips.push(makeClip(p.characters[0]?.id || '', '')); })) return;
    setEditor('speech');
    $('simple-panel').querySelector('[data-simple-field="speech-text"]')?.focus({ preventScroll: true });
  }, preview:() => render(), overlay:$('region-overlay'), previewBox:apply => {
    if (!preparing || !liveProject) return;
    try { apply(liveProject); paint(); } catch { /* Invalid drags are reported on commit. */ }
  } });

function openPreparation(step) { pause(); preparing = true; layoutMode = false; liveProject = null; if (step) preparation.setStep(step); render(); }

function setEditor(tab, textLayer) {
  pause();
  preparing = false; liveProject = null;
  layoutMode = false;
  const clip = frameAt(project,displayTime()).clip || project.clips[0];
  selection = {type:'clip',ids:clip ? [clip.id] : []};
  simple.setTab(tab, textLayer);
  render();
}
function setLayout(enabled) {
  pause();
  preparing = false; liveProject = null;
  layoutMode = enabled;
  if (enabled && selection.type === 'clip') selection = {type:'layer',ids:[]};
  render();
}

function addClip(afterId) {
  const id = typeof afterId === 'string' ? afterId : selection.type === 'clip' ? selection.ids[0] : '';
  const previous = project.clips.find(c => c.id === id);
  const clip = makeClip(previous?.characterId || project.characters[0]?.id || '');
  if (!commit('新增发言', p => {
    if (!p.clips.some(c=>!isSceneClip(c)) && !p.layers.some(l=>['portrait','name','subtitle'].includes(l.type))) {
      p.layers.push(makeLayer('portrait', '', p), makeLayer('name'), makeLayer('subtitle'));
    }
    const index = previous ? p.clips.findIndex(c => c.id === previous.id) + 1 : p.clips.length;
    p.clips.splice(index,0,clip);
  })) return;
  select('clip',[clip.id]);
  seek(timeline(project).find(e => e.clip.id === clip.id).start);
  if (!layoutMode) simple.setTab('speech');
  requestAnimationFrame(() => layoutMode ? $('right-panel').querySelector('textarea')?.focus() : $('simple-panel').querySelector('[data-simple-field="speech-text"]')?.focus());
}
function addScene(type, afterId = selection.type === 'clip' ? selection.ids[0] : frameAt(project, displayTime()).clip?.id) {
  let clip;
  if (!commit('插入流程', next => {
    const previous = next.clips.find(c => c.id === afterId);
    clip = insertScene(next, afterId, type);
    if (isVillageProject(next) && type === 'night') clip.text = '夜幕降临了……';
    if (type === 'execution' && previous?.sceneType === 'vote' && previous.executionTarget) {
      clip.executionTarget = previous.executionTarget;
    }
  })) return;
  select('clip', [clip.id]);
  previewClip(clip.id);
  setEditor('speech');
  const selector = clip.opening ? '[data-simple-field="opening-text"]' : clip.sceneStyle !== 'preset' ? '[data-simple-field="scene-title"]'
    : type === 'vote' ? '.s-ballots button' : '[data-simple-field="execution-character"]';
  const input = $('simple-panel').querySelector(selector);
  input?.focus({preventScroll:true});
  input?.scrollIntoView({block:'nearest'});
}
function reorderClip(offset) {
  const i = project.clips.findIndex(c => c.id === selection.ids[0]);
  const j = i + offset;
  if (selection.type !== 'clip' || i < 0 || j < 0 || j >= project.clips.length) return;
  commit('移动片段',p => { const [clip] = p.clips.splice(i,1); p.clips.splice(j,0,clip); });
  if (layoutMode) seek(timeline(project)[j].start); else previewClip(project.clips[j].id);
}
function duplicate() {
  const ids = selection.ids;
  if (!ids.length) return;
  if (selection.type === 'layer' && project.layers.some(layer => ids.includes(layer.id) && layer.type !== 'audio' && isLockedStage(project.clips.find(clip => clip.id === layer.clipId)))) return;
  let created = [];
  const type = selection.type;
  if (!commit('复制',p => {
    if (type === 'clip') {
      const i = p.clips.findIndex(c => c.id === ids[0]);
      const clip = { ...structuredClone(p.clips[i]), id:uid() };
      delete clip.scenery;
      p.clips.splice(i+1,0,clip);
      for (const layer of p.layers) {
        const change = layer.roster?.changes.find(item => item.clipId === ids[0]);
        if (change) layer.roster.changes.push({ ...change, clipId: clip.id });
        const noteChange = layer.note?.changes.find(item => item.clipId === ids[0]);
        if (noteChange) layer.note.changes.push({ ...noteChange, clipId: clip.id });
      }
      p.layers = p.layers.flatMap(layer => {
        if (layer.clipId !== ids[0]) return [layer];
        const copy = { ...structuredClone(layer), id: uid(), clipId: clip.id };
        if (copy.audioEdit?.caption?.clipId === ids[0]) copy.audioEdit.caption.clipId = clip.id;
        else if (copy.audioEdit?.caption) delete copy.audioEdit.caption;
        return [layer, copy];
      });
      created = [clip.id];
    } else {
      const noteGroups = new Map();
      p.layers = p.layers.flatMap(l => {
        if (!ids.includes(l.id)) return [l];
        const id = uid(); created.push(id);
        const copy = { ...structuredClone(l),id,name:(l.name.slice(0,192)+' 副本') };
        if (copy.sceneryBase || copy.channelArt) {
          copy.assetId = sceneryAssetId(p, l, frameAt(p, displayTime()).clip?.id);
          delete copy.sceneryBase;
          delete copy.channelArt;
        }
        const note = noteDefinition(l);
        if (note) {
          if (!noteGroups.has(note.groupId)) noteGroups.set(note.groupId, uid());
          copy.note = { ...structuredClone(note), groupId: noteGroups.get(note.groupId) };
        }
        return [l,copy];
      });
    }
  })) return;
  select(type,created);
  if (type === 'clip') {
    if (layoutMode) seek(timeline(project).find(e => e.clip.id === created[0]).start); else previewClip(created[0]);
  }
}
function removeSelected() {
  const ids = selection.ids;
  if (!ids.length) return;
  if (selection.type === 'layer' && project.layers.some(layer => ids.includes(layer.id) && layer.type !== 'audio' && isLockedStage(project.clips.find(clip => clip.id === layer.clipId)))) return;
  const type = selection.type;
  const index = project.clips.findIndex(c => c.id === ids[0]);
  commit('删除',p => {
    if (type === 'clip') {
      let carry;
      for (const clip of p.clips) {
        if (ids.includes(clip.id)) { carry = clip.scenery || carry; continue; }
        if (carry && !clip.scenery) clip.scenery = carry;
        carry = null;
      }
      p.clips = p.clips.filter(c => !ids.includes(c.id));
      p.layers = p.layers.filter(l => !ids.includes(l.clipId));
      for (const layer of p.layers) if (layer.roster) layer.roster.changes = layer.roster.changes.filter(change => !ids.includes(change.clipId));
      for (const layer of p.layers) if (layer.note) layer.note.changes = layer.note.changes.filter(change => !ids.includes(change.clipId));
      for (const layer of p.layers) if (ids.includes(layer.audioEdit?.caption?.clipId)) delete layer.audioEdit.caption;
    } else p.layers = p.layers.filter(l => !ids.includes(l.id));
  });
  if (type === 'clip' && project.clips.length) {
    const id = project.clips[Math.min(index,project.clips.length-1)].id;
    select(type,[id]);
    if (!layoutMode) previewClip(id);
  }
}
const menus = createMenu($('menu'), icon);
function closeMenu() { menus.close(); }
function menu(anchor, items) {
  const box = anchor.getBoundingClientRect();
  menus.show({ x: box.left, y: box.bottom + 6, label: anchor.textContent.trim(), trigger: anchor,
    returnFocus: () => anchor.focus({preventScroll:true}), items: items.map(item => Array.isArray(item) ? { label:item[0],glyph:item[1],shortcut:item[2],action:item[3] } : item) });
}
function showDialog(title) {
  closeMenu();
  if (dialog.open) dialog.close();
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren();
  dialog.showModal();
  return $('dialog-body');
}
function action(label,primary,fn) {
  const btn = elements('button',primary?'dialog-primary':'dialog-secondary',label);
  btn.type = 'button'; btn.onclick = fn; return btn;
}
function closeDialog() {
  if (exportTask) { exportTask.abort(); return; }
  dialog.close();
}
function addNightDiscussion(afterId = selection.type === 'clip' ? selection.ids[0] : frameAt(project, displayTime()).clip?.id) {
  editScenery(afterId, { discussion: true });
}
async function editScenery(id, { discussion = false } = {}) {
  const session = projectSession;
  const nightImage = discussion ? await availableNightImage() : '';
  if (session !== projectSession) return;
  const index = project.clips.findIndex(clip => clip.id === id);
  if (index < 0 && !discussion) { notify('先写一句发言或插入一段流程。'); return; }
  if (!discussion && isLockedStage(project.clips[index])) { notify('标准流程使用固定黑底。请在普通发言设置讨论场景，或选择「夜间讨论…」。'); return; }
  if (index >= 0) { select('clip', [id]); previewClip(id); }
  const pendingAssets = new Map();
  let reading = false;
  const clip = project.clips[index], current = sceneryAt(project, id);
  const body = showDialog(discussion ? '开始夜间讨论' : '从第 ' + (index + 1) + ' 段设置场景');
  const fields = elements('div', 'scenery-fields');
  const field = (title, input) => {
    const label = elements('label');
    label.append(elements('span', '', title), input); fields.append(label);
    return label;
  };
  const name = elements('input'); name.maxLength = 120; name.required = true;
  name.value = discussion ? '夜间讨论' : clip.scenery?.name || ''; name.placeholder = '例如：观景室';
  field('场景名', name);
  let channel;
  if (project.layers.some(layer => layer.channelArt)) {
    channel = elements('select', 's-input');
    channel.add(new Option('按场景名自动', ''));
    for (const [value, label] of Object.entries(CHANNEL_NAMES)) channel.add(new Option(label, value));
    channel.value = discussion ? '' : clip.scenery?.channel || '';
    field('频道外观', channel);
  }
  const picture = elements('select', 's-input');
  picture.add(new Option(discussion ? '保持当前讨论背景' : '使用布景原图', ''));
  if (nightImage) picture.add(new Option('内置神社夜景', '__builtin_night__'));
  for (const asset of project.assets) if (asset.type === 'image') picture.add(new Option(asset.name, asset.id));
  picture.value = discussion ? (nightImage ? '__builtin_night__' : '') : current?.assetId || '';
  field('背景图片', picture);
  const candidates = backdropCandidates(project);
  const existing = project.layers.find(layer => layer.sceneryBase);
  const inheritedBackground = discussion && existing ? sceneryAssetId(project, existing, id) : '';
  const base = elements('select', 's-input');
  base.add(new Option('新建全画面底图', ''));
  for (const layer of candidates) base.add(new Option(layer.name, layer.id));
  base.value = candidates.find(layer => /背景|底图|底板|backdrop|background/i.test(layer.name))?.id || '';
  const baseField = field('将哪张图用作背景', base);
  const updateFields = () => { baseField.hidden = !!existing || !picture.value || !candidates.length; };
  updateFields(); picture.onchange = updateFields;
  const file = elements('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
  const upload = action('从电脑选图…', false, () => file.click());
  file.onchange = async () => {
    if (!file.files.length) return;
    reading = true; save.disabled = true;
    try {
      checkMediaFiles(project, [file.files[0]]);
      const asset = await readMediaFile(file.files[0], 'image');
      if (session !== projectSession || !dialog.open || !fields.isConnected) return;
      pendingAssets.set(asset.id, asset);
      picture.add(new Option(asset.name, asset.id)); picture.value = asset.id; updateFields();
    } catch (error) { if (session === projectSession && dialog.open) notify(error.message); }
    finally { reading = false; save.disabled = false; file.value = ''; }
  };
  const bar = elements('div', 'dialog-actions');
  if (!discussion && clip.scenery) bar.append(action('移除场景起点', false, () => {
    if (commit('移除场景起点', p => { delete p.clips.find(c => c.id === id).scenery; })) closeDialog();
  }));
  const save = action(discussion ? '开始夜间讨论' : '应用', true, async () => {
    if (reading || session !== projectSession) return;
    if (!name.value.trim()) { name.value = ''; name.reportValidity(); return; }
    save.disabled = true; reading = true;
    try {
      let asset = pendingAssets.get(picture.value);
      if (picture.value === '__builtin_night__') {
        const response = await fetch('/' + nightImage);
        if (!response.ok) throw new Error('内置神社夜景读取失败，请选择本地图片。');
        const file = new File([await response.blob()], '神社夜景.png', { type: 'image/png' });
        checkMediaFiles(project, [file]);
        asset = await readMediaFile(file, 'image');
      }
      if (session !== projectSession || !dialog.open || !fields.isConnected) return;
      let createdId;
      if (commit(discussion ? '开始夜间讨论' : '设置场景起点', p => {
        const marker = { name: name.value.trim() };
        if (channel?.value) marker.channel = channel.value;
        if (asset) {
          const existing = p.assets.find(item => item.type === 'image' && item.src === asset.src);
          if (!existing) p.assets.push(asset);
          marker.assetId = existing?.id || asset.id;
        } else if (picture.value) marker.assetId = picture.value;
        else if (inheritedBackground) marker.assetId = inheritedBackground;
        if (marker.assetId && !p.layers.some(layer => layer.sceneryBase)) {
          let layer = p.layers.find(item => item.id === base.value);
          if (!layer) {
            layer = Object.assign(makeLayer('image', '场景背景'), { x: 0, y: 0, w: p.width, h: p.height });
            p.layers.unshift(layer);
          }
          layer.sceneryBase = true;
        }
        if (discussion) {
          const previous = p.clips.find(item => item.id === id), created = makeClip(previous?.characterId || p.characters[0]?.id || '', '');
          if (!p.clips.some(item => !isSceneClip(item)) && !p.layers.some(layer => ['portrait', 'name', 'subtitle'].includes(layer.type))) p.layers.push(makeLayer('portrait', '', p), makeLayer('name'), makeLayer('subtitle'));
          created.scenery = marker; createdId = created.id;
          const after = p.clips.findIndex(item => item.id === id);
          p.clips.splice(after < 0 ? p.clips.length : after + 1, 0, created);
        } else p.clips.find(c => c.id === id).scenery = marker;
      })) {
        closeDialog();
        if (createdId) {
          select('clip', [createdId]); previewClip(createdId); setEditor('speech');
          $('simple-panel').querySelector('[data-simple-field="speech-text"]')?.focus();
          notify('已进入夜间讨论。在「笔记」从本段更新记录。');
        }
      }
    } catch (error) { if (session === projectSession && dialog.open) notify(error.message); }
    finally { save.disabled = false; reading = false; }
  });
  bar.append(action('取消', false, closeDialog), save);
  name.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save.click(); } };
  body.append(fields, file, upload, elements('p', '', discussion ? '新增普通发言并切换讨论场景；在「笔记」从该段更新记录。取消不会添加片段或素材。' : '背景持续到下一次换景。独立演出播放自己的画面。'), bar);
  name.focus(); name.select();
}
$('close-dialog').onclick = closeDialog;
dialog.addEventListener('cancel',e => { if (exportTask) { e.preventDefault(); exportTask.abort(); } });
function rename() {
  const body = showDialog('工程名称');
  const input = elements('input'); input.maxLength = 200; input.value = project.title; input.setAttribute('aria-label','工程名称');
  const submit = () => {
    if (!input.value.trim()) { input.focus(); return; }
    commit('重命名工程',p => { p.title=input.value.trim(); }); dialog.close();
  };
  const bar = elements('div','dialog-actions');
  bar.append(action('取消',false,closeDialog), action('保存',true,submit)); body.append(input,bar);
  input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } };
  input.focus(); input.select();
}
function showMissingAssets(missing, messages) {
  const report = elements('dialog', 'prep-psd');
  const heading = elements('h2', '', messages.missingTitle);
  const list = elements('textarea', 'prep-input');
  list.readOnly = true;
  list.rows = Math.min(12, missing.length + 1);
  list.setAttribute('aria-label', messages.missingPaths);
  list.value = missing.join('\n');
  report.setAttribute('aria-label', heading.textContent);
  report.append(heading, elements('p', '', messages.restoreFiles),
    list, action(messages.close, true, () => report.close()));
  report.addEventListener('close', () => report.remove(), { once: true });
  document.body.append(report);
  report.showModal();
}
async function saveFile(asCopy = false) {
  if (savingFile) return false;
  savingFile = true;
  const session = projectSession, saved = revision;
  const messages = uiMessages().saveProject;
  try {
    const snapshot = project;
    const blob = new Blob([JSON.stringify(snapshot)],{type:'application/json'});
    checkProjectFileSize(blob);
    const name = (project.title.replace(/[<>:"/\\|?*\x00-\x1F]/g,'_') || '工程') + '.jinrou.json';
    const file = desktopFiles && ((!asCopy && projectFile) || await window.showSaveFilePicker({ suggestedName: name, types: projectFileTypes }));
    if (session !== projectSession) return false;
    const missing = await collectWorkspaceAssets([...snapshot.assets, ...(snapshot.fonts || [])], { includePresetFonts: true });
    if (session !== projectSession) return false;
    if (file) {
      const stream = await file.createWritable();
      try { await stream.write(blob); await stream.close(); }
      catch (error) { await stream.abort().catch(()=>{}); throw error; }
      if (session !== projectSession) return false;
      projectFile = file;
      notify(messages.saved(file.name));
    } else {
      const url = URL.createObjectURL(blob);
      const link = elements('a'); link.href=url; link.download=name;
      link.click(); setTimeout(()=>URL.revokeObjectURL(url),60000);
      notify(messages.downloaded);
    }
    fileSavedRevision = saved;
    if (missing.length) showMissingAssets(missing, messages);
    return saved === revision;
  } catch (error) {
    if (error.name !== 'AbortError') notify(messages.failed(error.message));
    return false;
  } finally { savingFile = false; }
}
function replaceProject(next, {time: nextTime = 0, view = 'edit', file = null} = {}) {
  const apply = () => {
    pause(); audio.dispose().catch(()=>{}); audio=createAudioPlayer();
    renderer.dispose(); renderer=createRenderer(canvas);
    projectSession++;
    project=next; selection=next.clips.length?{type:'clip',ids:[next.clips[0].id]}:{type:'layer',ids:[]};
    time=nextTime; fullCaptionId=''; playFromId=next.clips[0]?.id || '';
    undoStack=[]; redoStack=[]; lastCommitMeta=null; revision++; lastRenderError='';
    projectFile = file;
    if (file) fileSavedRevision = revision;
    simple.reset(); preparation.reset();
    setLayout(view === 'layout');
    if (!next.clips.length || view === 'prepare') preparing = true;
    if (view === 'edit' && next.clips.length) setEditor('speech');
    tracks.resetZoom(); scheduleDraft(); render();
    scheduleWarmUp(8, 0, 0);
    void optimizeInlineAssets();
  };
  if (revision === fileSavedRevision) { apply(); return; }
  const body=showDialog('替换当前工作区？');
  body.append(elements('p','','新工程将替换当前草稿。你可以先保存一份工程文件。'));
  const bar=elements('div','dialog-actions');
  bar.append(action('取消',false,closeDialog),action('先保存并继续',false,async ()=>{
    if (!await saveFile() || !dialog.open || !bar.isConnected) return;
    try {
      // Reopening the same file after saving must not restore the copy read before that save.
      const reopenedCurrent = file && projectFile && await file.isSameEntry(projectFile);
      if (!dialog.open || !bar.isConnected) return;
      dialog.close();
      if (!reopenedCurrent) apply();
    } catch (error) { notify('无法确认工程文件，当前工作区已保留。' + error.message); }
  }),action('替换',true,()=>{ dialog.close(); apply(); })); body.append(bar);
}
async function readProject(file) {
  checkProjectFileSize(file);
  const imported = validateProject(JSON.parse(await file.text()));
  for (const font of imported.fonts || []) await checkFontFile(font);
  return imported;
}
function readSelectedProject(input) {
  const file = input.files[0];
  input.value = '';
  return file ? readProject(file) : null;
}
async function openProjectFile() {
  if (!desktopFiles) { $('open-project').click(); return; }
  try {
    const [file] = await window.showOpenFilePicker({ types: projectFileTypes });
    replaceProject(await readProject(await file.getFile()), { file });
  } catch (error) {
    if (error.name !== 'AbortError') notify('打开失败，当前工程已保留。' + error.message);
  }
}
$('open-project').onchange = async e => {
  try {
    const next=await readSelectedProject(e.target);
    if (next) replaceProject(next);
  } catch (error) { notify('打开失败，当前工程已保留。' + error.message); }
};
$('preset-source').onchange = async e => {
  try {
    const source = await readSelectedProject(e.target);
    if (!source) return;
    if (!source.prefabs.length && !source.characters.length) { notify('这个工程还没有已保存的预制体或角色。'); return; }
    const body = showDialog('从其他工程复用');
    body.append(elements('p','',source.title + ' · 勾选要带入的预制体与角色，关联素材会一同导入。'));
    const choices = elements('div','reuse-choices');
    const checked = {prefabs:[],characters:[]};
    for (const [collection,label] of [['prefabs','画面预制体'],['characters','角色']]) {
      if (!source[collection].length) continue;
      choices.append(elements('h3','',label));
      for (const item of source[collection]) {
        const row = elements('label','reuse-row');
        const checkbox = elements('input'); checkbox.type = 'checkbox'; checkbox.value = item.id;
        row.append(checkbox,elements('span','',item.name)); choices.append(row);
        checked[collection].push(checkbox);
      }
    }
    const actions = elements('div','dialog-actions');
    const confirm = action('导入所选',true,()=>{
      const chosen = group=>checked[group].filter(c=>c.checked).map(c=>c.value);
      const prefabs=chosen('prefabs'), characters=chosen('characters');
      if (commit('跨工程复用',p=>importPresets(p,source,prefabs,characters))) {
        dialog.close();
        if (prefabs.length) { setLayout(true); panels.switchTab('prefabs'); } else panels.openCharacters();
        notify('已导入 '+prefabs.length+' 个预制体、'+characters.length+' 个角色。');
      }
    });
    confirm.disabled=true;
    choices.onchange=()=>{ confirm.disabled=!choices.querySelector('input:checked'); };
    actions.append(action('取消',false,closeDialog),confirm); body.append(choices,actions);
  } catch (error) { notify('导入失败。' + error.message); }
};
function mp4QualityControls(previous = {}) {
  const panel = elements('div', 'export-quality'), custom = elements('div', 'export-fields');
  const preset = elements('select'), resolution = elements('select'), bitrate = elements('input');
  const summary = elements('p');
  summary.setAttribute('role', 'status');
  for (const [value, label] of Object.entries(MP4_QUALITIES)) preset.add(new Option(label, value));
  for (const value of Object.keys(MP4_RESOLUTIONS)) {
    resolution.add(new Option(value === 'original' ? '原始分辨率' : value === '2160p' ? '2160p（4K）' : value, value));
  }
  preset.value = previous.preset ?? 'high';
  resolution.value = previous.resolution ?? 'original';
  const initialBitrate = previous.bitrateMbps ?? Math.round(mp4VideoSettings(project).bitrate / 100_000) / 10;
  Object.assign(bitrate, { type: 'number', min: '0.1', step: 'any',
    value: Number.isFinite(initialBitrate) ? String(initialBitrate) : '' });
  const field = (label, control) => {
    const item = elements('label', '', label);
    item.append(control);
    return item;
  };
  custom.append(field('分辨率', resolution), field('视频码率（Mbps）', bitrate));
  panel.append(field('MP4 画质', preset), custom, summary);
  const read = () => ({ preset: preset.value, resolution: resolution.value, bitrateMbps: bitrate.valueAsNumber });
  return { panel, read, refresh() {
    custom.hidden = preset.value !== 'custom';
    try {
      const { width, height, bitrate: target } = mp4VideoSettings(project, read());
      const compression = preset.value === 'custom'
        ? `目标码率 ${(target / 1_000_000).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} Mbps`
        : '优先保持画质，文件大小随画面变化';
      summary.textContent = `${width} × ${height} · ${project.fps} 帧/秒 · ${compression}`;
      bitrate.removeAttribute('aria-invalid');
      return true;
    } catch (error) {
      summary.textContent = error.message;
      bitrate.setAttribute('aria-invalid', 'true');
      return false;
    }
  } };
}

function exportMenu(previous = {}) {
  pause(); paint();
  const body=showDialog('导出工程');
  const channels = elements('div', 'export-channels');
  const include = (name, checked) => {
    const input = Object.assign(elements('input'), { type: 'checkbox', checked: checked !== false });
    const label = elements('label'); label.append(input, elements('span', '', name)); channels.append(label);
    return input;
  };
  const shared = include('保留共有频道', previous.includeShared), wolves = include('保留人狼频道', previous.includeWolves);
  body.append(channels);
  const fields = elements('div', 'export-fields'), summary = elements('p');
  summary.setAttribute('role', 'status');
  const select = (label, placeholder, selected) => {
    const field = elements('label', '', label), input = elements('select');
    input.add(new Option(placeholder, ''));
    for (const [i, clip] of project.clips.entries()) {
      const preview = (clip.title || clip.text || '空发言').replace(/\s+/g, ' ').slice(0, 24);
      input.add(new Option((i + 1) + ' · ' + preview, clip.id));
    }
    input.value = selected || ''; field.append(input); fields.append(field);
    return input;
  };
  const first = select('从', '工程开头', previous.firstClipId);
  const last = select('到（含本段）', '工程结尾（含尾奏）', previous.lastClipId);
  if (project.clips.length) body.append(fields);
  body.append(summary);
  const mp4 = canSaveMp4(), quality = mp4 ? mp4QualityControls(previous.mp4) : null;
  const range = () => ({ firstClipId: first.value, lastClipId: last.value, includeShared: shared.checked, includeWolves: wolves.checked,
    ...(quality && { mp4: quality.read() }) });
  const preview = action('预览所选视角', false, () => {
    const chosen = range(), plan = planExport(project, chosen);
    const area = showDialog('预览 · ' + plan.label);
    mountExportPreview(area, plan, { elements, action, back: () => exportMenu(chosen) });
  });
  body.append(preview);
  if (quality) body.append(quality.panel);
  const buttons = [];
  for (const [label,desc,glyph,fn,maxFrames] of [
    ['成片视频（MP4）',mp4 ? '将所选视角保存为一个视频文件。' : '需要桌面版或支持保存文件的 Chrome / Edge。','film',exportMp4,mp4 ? Infinity : 0],
    ['成片视频（AVI）',`逐帧导出 · 单次最多 ${formatAudioTime(AVI_LIMITS.frames / project.fps)}`,'film',exportAvi,AVI_LIMITS.frames],
    ['Premiere 分层包','所选视角的分层画面、音轨、工程与素材。','layers',exportPremiere,PREMIERE_LIMITS.frames],
  ]) {
    const btn=elements('button','export-choice'); btn.type='button'; btn.innerHTML=icon(glyph,22);
    const group=elements('span'); group.append(elements('strong','',label),elements('small','',desc)); btn.append(group);
    btn.onclick=()=>runExport(label,fn,range()); body.append(btn); buttons.push({btn, maxFrames, fn});
  }
  const update = () => {
    const qualityValid = quality?.refresh() ?? true;
    try {
      const { startFrame, endFrame, label, totalOmitted } = planExport(project, range()), count = endFrame - startFrame;
      preview.disabled = count === 0;
      for (const {btn, maxFrames, fn} of buttons) btn.disabled = count === 0 || count > maxFrames || (fn === exportMp4 && !qualityValid);
      summary.textContent = count === 0 ? '此范围没有可导出的帧，请扩大范围。' :
        `${label} · ${formatAudioTime(count / project.fps)}` + (totalOmitted ? ` · 跳过 ${totalOmitted} 段` : '') +
        (buttons.every(({maxFrames}) => count > maxFrames) ? '。超过单次导出帧数，请缩短范围。' : '');
    } catch (error) {
      preview.disabled = true;
      buttons.forEach(({btn}) => { btn.disabled = true; }); summary.textContent = error.message;
    }
  };
  quality?.panel.addEventListener('input', update);
  first.onchange = last.onchange = shared.onchange = wolves.onchange = update; update();
}
async function runExport(label, fn, range) {
  const body=showDialog('正在导出'+label);
  const status=elements('p','','准备中…'), bar=elements('progress');
  bar.max=1; bar.value=0; bar.setAttribute('aria-label','导出进度'); status.setAttribute('role','status');
  const actions=elements('div','dialog-actions'); actions.append(action('取消导出',false,closeDialog));
  body.append(status,bar,actions);
  const controller=new AbortController(); exportTask=controller;
  try {
    const result=await fn(project,(fraction,message)=>{ bar.value=fraction; status.textContent=message; },controller.signal,range);
    if (fn === exportMp4) exportMenu(range);
    else dialog.close();
    notify('已生成 '+result.filename);
  } catch (error) {
    if (controller.signal.aborted) { dialog.close(); notify('已取消导出。'); }
    else if (error.name === 'AbortError' && fn === exportMp4) exportMenu(range);
    else { $('dialog-title').textContent='导出未完成'; status.textContent=error.message; bar.remove(); actions.replaceChildren(action('关闭',false,closeDialog), action(fn === exportMp4 ? '调整导出设置' : '调整导出范围',true,()=>exportMenu(range))); }
  } finally { exportTask=null; }
}

function newReplay() {
  const rosterClipId = frameAt(project, displayTime()).clip?.id || project.clips.at(-1)?.id || '';
  replaceProject(withNewProjectDefaults(newReplayFrom(project, rosterClipId)),{time:0,view:'edit'});
}
$('file-menu').onclick=()=>menu($('file-menu'),[
  ['新建对局','file','',()=>replaceProject(withNewProjectDefaults(createVillageProject({skin:'blank'})), {time:0,view:'prepare'})],
  ['用当前人物开新一局','users','',newReplay],
  ['打开工程…','folder','Ctrl+O',openProjectFile],
  ['另存为…','save','Ctrl+Shift+S',()=>saveFile(true)],
  { label:'高级工具…',glyph:'settings',children:[
    {label:layoutMode?'返回对局脚本':'自由布景',glyph:'layers',action:()=>layoutMode ? setEditor('speech') : setLayout(true)},
    {label:'从其他工程复用…',glyph:'package',action:()=>$('preset-source').click()},
  ]},
]);
$('edit-speech').onclick=()=>setEditor('speech');
$('edit-prepare').onclick=()=>openPreparation();
$('edit-layout').onclick=()=>setLayout(true);
$('project-name').onclick=rename; $('save-project').onclick=()=>saveFile(); $('export').onclick=()=>exportMenu();
$('undo').onclick=()=>restore(undoStack,redoStack); $('redo').onclick=()=>restore(redoStack,undoStack);
$('new-clip').onclick=addClip; $('previous-clip').onclick=()=>reorderClip(-1); $('next-clip').onclick=()=>reorderClip(1);
$('script-add-speech').onclick = addClip;
$('script-tools').onclick = () => menu($('script-tools'), [
  { label: '在本段前插入发言', glyph: 'plus', disabled: selection.type !== 'clip' || !selection.ids.length, action: () => simple.addSpeech(true) },
  ...(isVillageProject(project) ? [{ label: '批量写入发言…', glyph: 'edit', action: () => { pause(); simple.openScriptImport(); } }] : []),
  null,
  { label: '流程预设…', glyph: 'settings', action: () => { pause(); simple.openTransitionPresets(); } },
]);
$('script-move-up').onclick = () => reorderClip(-1);
$('script-move-down').onclick = () => reorderClip(1);
$('script-duplicate').onclick = duplicate;
$('script-remove').onclick = removeSelected;
$('script-set-scenery').onclick = () => editScenery(selection.type === 'clip' ? selection.ids[0] : frameAt(project, displayTime()).clip?.id);
$('script-add-audio').onclick = () => menu($('script-add-audio'), [
  { label: '添加 BGM…', glyph: 'music', action: () => scriptAudio.open('bgm') },
  { label: '添加音效…', glyph: 'volume', disabled: !project.clips.length, action: () => scriptAudio.open('sfx') },
  { label: '曲名文本框…', glyph: 'text', action: scriptAudio.editCaptionBox },
  { label: '管理音轨…', glyph: 'settings', action: scriptAudio.manage },
]);
for (const id of ['new-scene','script-add-scene']) $(id).onclick=()=>menu($(id), [...SCENE_TYPES.map(([type,label])=>[label,type,'',()=>addScene(type)]), ['夜间讨论…','night','',()=>addNightDiscussion()]]);
$('preview-progress').oninput = event => seek(event.target.valueAsNumber);
$('preview-progress').onchange = () => {
  const clip = frameAt(project, displayTime()).clip;
  if (clip && selection.ids[0] !== clip.id) select('clip', [clip.id]);
};
$('duplicate').onclick=duplicate; $('remove').onclick=removeSelected;
$('zoom-out').onclick=()=>tracks.zoom(-0.5); $('zoom-in').onclick=()=>tracks.zoom(0.5);
$('play').onclick=play;
$('skip-back-five').onclick=()=>seek(time - 5);
$('skip-forward-five').onclick=()=>seek(time + 5);
$('mute').onclick=()=>{ const resume=playing; pause(); muted=!muted; $('mute').innerHTML=icon(muted?'mute':'volume'); $('mute').setAttribute('aria-pressed',String(muted)); if(resume) void play(); };
$('blank-add').onclick=()=>panels.addLayerMenu();
$('fullscreen').onclick=()=>{ (document.fullscreenElement?document.exitFullscreen():$('monitor').requestFullscreen()).catch(e=>notify(e.message)); };
new ResizeObserver(fitCanvas).observe($('stage'));
let hidePreviewControls;
function showPreviewControls() {
  if (document.fullscreenElement !== $('monitor')) return;
  $('monitor').classList.add('show-controls');
  clearTimeout(hidePreviewControls);
  hidePreviewControls = setTimeout(() => $('monitor').classList.remove('show-controls'), 2000);
}
$('monitor').addEventListener('pointermove', showPreviewControls);
$('monitor').addEventListener('pointerdown', showPreviewControls);
document.addEventListener('fullscreenchange', () => {
  clearTimeout(hidePreviewControls);
  $('monitor').classList.remove('show-controls');
  showPreviewControls();
  const label = document.fullscreenElement ? '退出全屏' : '全屏预览';
  $('fullscreen').title = label; $('fullscreen').setAttribute('aria-label', label); fitCanvas();
});
document.addEventListener('pointerdown', event => {
  lastInputWasKeyboard = false;
  const range = event.target?.closest?.('input[type="range"]');
  pointerDraggingRange = range && !range.closest('dialog') ? range : null;
}, true);
for (const type of ['pointerup', 'pointercancel']) {
  window.addEventListener(type, () => {
    const range = pointerDraggingRange;
    pointerDraggingRange = null;
    if (range) setTimeout(() => { if (document.activeElement === range) range.blur(); }, 0);
  }, true);
}
document.addEventListener('keydown', event => {
  if (event.key === 'Tab') lastInputWasKeyboard = true;
}, true);
document.addEventListener('focusin', event => {
  const el = event.target;
  if (['number', 'text'].includes(inputKind(el))) {
    el.dataset.committedValue = el.value;
    delete el.dataset.dirty;
  }
}, true);
document.addEventListener('input', event => {
  const el = event.target;
  if (['number', 'text'].includes(inputKind(el))) {
    if (el.dataset.committedValue === undefined) el.dataset.committedValue = el.defaultValue ?? '';
    if (el.value !== el.dataset.committedValue) el.dataset.dirty = '1';
    else delete el.dataset.dirty;
  }
}, true);
document.addEventListener('change', event => {
  const el = event.target;
  const kind = inputKind(el);
  if (kind === 'number' || kind === 'text') {
    el.dataset.committedValue = el.value;
    delete el.dataset.dirty;
  } else if (kind === 'select' && !lastInputWasKeyboard && !el.closest('dialog')) {
    el.blur();
  }
}, true);
document.addEventListener('keydown', e => {
  if (e.isComposing || document.querySelector('dialog[open]')) return;
  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && inputKind(e.target) === 'number') {
    if (typeof e.target.checkValidity === 'function' && !e.target.checkValidity()) { e.target.reportValidity(); return; }
    e.preventDefault();
    e.target.blur();
    return;
  }
  const intent = classifyShortcut(e, { preparing, menuOpen: !$('menu').hidden, lastInputWasKeyboard });
  if (!intent) return;
  switch (intent.action) {
    case 'save':
      e.preventDefault(); document.activeElement?.blur(); void saveFile(intent.asCopy); break;
    case 'open':
      e.preventDefault(); void openProjectFile(); break;
    case 'undo':
      e.preventDefault(); restore(undoStack, redoStack); break;
    case 'redo':
      e.preventDefault(); restore(redoStack, undoStack); break;
    case 'revert-input': {
      e.preventDefault();
      const field = intent.field;
      if (field.dataset.committedValue !== undefined) field.value = field.dataset.committedValue;
      delete field.dataset.dirty;
      delete field.dataset.pDirty;
      break;
    }
    case 'blur-field': {
      e.preventDefault();
      const field = intent.field;
      if (intent.revert && field.dataset.committedValue !== undefined) field.value = field.dataset.committedValue;
      delete field.dataset.dirty;
      delete field.dataset.pDirty;
      field.blur();
      break;
    }
    case 'close-menu':
      closeMenu(); break;
    case 'duplicate':
      e.preventDefault(); duplicate(); break;
    case 'remove':
      e.preventDefault(); removeSelected(); break;
    case 'play': {
      e.preventDefault();
      if (intent.commitField) {
        if (isDirtyInput(intent.commitField)) {
          if (typeof intent.commitField.checkValidity === 'function' && !intent.commitField.checkValidity()) {
            intent.commitField.reportValidity();
            break;
          }
          intent.commitField.blur();
        } else {
          intent.commitField.blur();
        }
      }
      void play();
      break;
    }
    case 'step-back':
      e.preventDefault(); seek(time - 1 / project.fps); break;
    case 'step-forward':
      e.preventDefault(); seek(time + 1 / project.fps); break;
    case 'seek-start':
      e.preventDefault(); seek(0); break;
    case 'seek-end':
      e.preventDefault(); seek(duration(project)); break;
  }
});

function projectPoint(event) {
  const rect=canvas.getBoundingClientRect();
  return {x:(event.clientX-rect.left)*project.width/rect.width,y:(event.clientY-rect.top)*project.height/rect.height};
}
const frame = $('canvas-frame');
let drag;
function editCanvasContent(point) {
    const hit=renderer.bounds(project,displayTime()).reverse().find(b=>{
      const layer = project.layers.find(item=>item.id===b.id);
      return layer && (layer.replyPart || (layer.type === 'text' && (layer.replyText || noteDefinition(layer) || sceneCopyField(layer) || layer.text?.trim() || layer.id.startsWith('scene-'))) || sceneArtField(layer) || ['name','subtitle','portrait'].includes(layer.type) || rosterDefinition(project, layer) || layer.rosterCount)
        && point.x>=b.x && point.y>=b.y && point.x<=b.x+b.w && point.y<=b.y+b.h;
    });
    return editLayerContent(project.layers.find(l=>l.id===hit?.id));
}
function editLayerContent(layer) {
    if (!layer) return false;
    if (isLockedStage(project.clips.find(clip => clip.id === layer.clipId))) { previewClip(layer.clipId); setEditor('speech'); return true; }
    const copyField = sceneCopyField(layer), artField = sceneArtField(layer);
    if ((copyField || artField) && frameAt(project, displayTime()).clip?.id !== layer.clipId) previewClip(layer.clipId);
    const current = frameAt(project, displayTime());
    const resultIndex = current.clip?.presentation === 'standalone' ? current.clip.results.findLastIndex(result => result.at <= current.localTime + 1e-9) : -1;
    const countImage = layer.type === 'image' && !!layer.rosterCount;
    const isPlayer = rosterDefinition(project, layer) || isRosterCount(layer) || countImage;
    const isNote = noteDefinition(layer);
    const villageDate = isVillageProject(project) && layer.id === 'village-final-day';
    setEditor(villageDate ? 'scene' : isPlayer ? 'players' : isNote ? 'notes' : layer.replyText || layer.replyPart ? 'speech' : layer.type === 'text' && !copyField ? 'scene' : 'speech', layer);
    let key = layer.type === 'text' ? 'scene-' + layer.id : isPlayer ? layer.id : 'speech-text';
    if (layer.replyText || layer.replyPart) key = 'reply-' + (layer.replyPart === 'name' ? 'speaker' : layer.replyPart === 'portrait' ? 'portrait' : 'text');
    if (copyField === 'title') key = 'scene-title';
    if (copyField === 'votePrompt') key = 'scene-copy';
    if (copyField === 'voteTable') key = current.clip.ballots?.length ? 'ballot-voter-0' : 'execution-target';
    if (copyField === 'body' || copyField === 'leftText') key = resultIndex >= 0 ? 'result-text-' + resultIndex : 'scene-copy';
    if (copyField === 'rightText') key = 'result-right-text-' + resultIndex;
    if (artField && resultIndex >= 0) {
      const at = current.clip.results[resultIndex].at;
      key = (artField === 'rightAssetId' ? 'result-right-art-' : 'result-art-') + current.clip.results.findIndex(result => result.at === at && result[artField]);
    }
    if (current.clip?.sceneStyle === 'preset') {
      if (copyField === 'votePrompt' || (copyField === 'title' && current.clip.sceneType === 'vote')) { simple.openTransitionPresets(); return true; }
      if (current.clip.sceneType === 'execution') key = artField ? 'execution-art' : 'execution-name';
    }
    if (isVillageProject(project)) {
      if (villageDate) key = 'village-day';
      else if (layer.note?.groupId === 'village-final-notes' && layer.type === 'text') key = 'village-notes';
      else if (layer.roster) key = 'village-player-name';
    }
    const field = $('simple-panel').querySelector('[data-simple-field="' + CSS.escape(key) + '"]');
    if (field) {
      for (let fold=field.closest('details'); fold; fold=fold.parentElement.closest('details')) fold.open=true;
      field.focus({preventScroll:true});
      field.scrollIntoView({block:'nearest'});
    }
    return true;
}
frame.addEventListener('dblclick',event=>{
  if (layoutMode && !document.fullscreenElement) editCanvasContent(projectPoint(event));
});
frame.addEventListener('click', event => {
  if (!preparing && !layoutMode && !document.fullscreenElement) editCanvasContent(projectPoint(event));
});
frame.addEventListener('pointerdown',event=>{
  if (event.button !== 0 || document.fullscreenElement || !layoutMode) return;
  if (isLockedStage(frameAt(project, displayTime()).clip)) { setEditor('speech'); return; }
  pause();
  const point=projectPoint(event);
  const resize=event.target.closest('.handle');
  const grip=event.target.closest('.move-handle');
  const hit=resize ? selection.ids[0] : grip?.dataset.layerId || renderer.bounds(project,displayTime()).reverse().find(b=>point.x>=b.x && point.y>=b.y && point.x<=b.x+b.w && point.y<=b.y+b.h)?.id;
  if (!hit) { select('layer',[]); return; }
  if (event.ctrlKey || event.metaKey) {
    const ids=selection.type==='layer'?selection.ids:[];
    select('layer',ids.includes(hit)?ids.filter(id=>id!==hit):[...ids,hit]); return;
  }
  const ids=selection.type==='layer' && selection.ids.includes(hit) ? selection.ids : [hit];
  if (ids!==selection.ids) select('layer',ids);
  const spans=timeline(project);
  const before=project.layers.filter(l=>ids.includes(l.id)).map(l=>{
    const scope=spans.find(e=>e.clip.id===l.clipId);
    const local=Math.max(0,Math.round((displayTime()-(scope?.start||0)-(l.start||0))*1000)/1000);
    return {id:l.id,local,box:layerGeometry(l,local)};
  });
  drag={id:event.pointerId,project,start:point,origin:[event.clientX,event.clientY],before,ids,resize:resize ? resize.dataset.resize || 'both' : '',time:displayTime(),changedIds:new Set(ids),moved:false};
  frame.setPointerCapture(event.pointerId); event.preventDefault();
});
frame.addEventListener('pointermove',event=>{
  if (!drag || drag.id!==event.pointerId || drag.project!==project) return;
  if (!drag.moved && Math.hypot(event.clientX-drag.origin[0],event.clientY-drag.origin[1])<3) return;
  const point=projectPoint(event), dx=point.x-drag.start.x, dy=point.y-drag.start.y;
  drag.moved=true;
  if (!liveProject) liveProject=copyProject(project);
  for (const before of drag.before) {
    let box={...before.box};
    if (drag.resize) {
      box=resizeGeometry(before.box,dx,dy,drag.resize,event.shiftKey);
    } else {
      box.x=clamp(Math.round(box.x+dx),-32768,32768);
      box.y=clamp(Math.round(box.y+dy),-32768,32768);
    }
    for (const edit of geometryEdits(project,before.id,box,drag.time)) {
      setLayerGeometry(liveProject.layers.find(layer=>layer.id===edit.id),edit.geometry,edit.local);
      drag.changedIds.add(edit.id);
    }
  }
  paint();
});
function finishCanvas(event) {
  if (!drag || drag.id!==event.pointerId) return;
  const active=drag, edited=liveProject;
  drag=null; liveProject=null;
  if (frame.hasPointerCapture(event.pointerId)) frame.releasePointerCapture(event.pointerId);
  if (event.type==='pointercancel' || active.project!==project) { paint(); return; }
  if (!active.moved || !edited) return;
  commit(active.resize?'缩放图层':'移动图层',p=>{
    for (const id of active.changedIds) {
      const i=p.layers.findIndex(l=>l.id===id);
      p.layers[i]=edited.layers.find(l=>l.id===id);
    }
  });
}
frame.addEventListener('pointerup',finishCanvas);
frame.addEventListener('pointercancel',finishCanvas);

function focusContext(selector) {
  const target = document.querySelector(selector);
  const control = target?.matches('button,canvas,[tabindex]') ? target : target?.querySelector('button');
  (control || canvas).focus({preventScroll:true});
}
function clipContextItems(id) {
  const clip = project.clips.find(clip => clip.id === id);
  const index = project.clips.indexOf(clip);
  const run = action => () => { select('clip', [id]); action(); };
  return [
    { label: '编辑本段', glyph: 'edit', action: run(() => { previewClip(id); setEditor('speech'); }) },
    { label: '从本段开头预览', glyph: 'play', action: run(() => { previewClip(id, 'start'); void play(); }) },
    null,
    ...insertionItems(id),
    { label: '添加素材到此段', glyph: 'image', disabled: !project.assets.some(asset => !isLockedStage(clip) || asset.type === 'audio'), children: project.assets.filter(asset => !isLockedStage(clip) || asset.type === 'audio').map(asset => ({
      label: asset.name, glyph: asset.type, action: () => { select('clip', [id]); void panels.addAsset(asset.id, undefined, undefined, id); },
    })) },
    null,
    { label: '向前移动一段', glyph: 'arrow-left', disabled: index <= 0, action: run(() => reorderClip(-1)) },
    { label: '向后移动一段', glyph: 'arrow-right', disabled: index >= project.clips.length - 1, action: run(() => reorderClip(1)) },
    { label: '复制本段', glyph: 'copy', shortcut: 'Ctrl+D', action: run(duplicate) },
    { label: '删除本段', glyph: 'trash', shortcut: 'Delete', danger: true, action: run(removeSelected) },
  ];
}
function insertionItems(afterId) {
  return [
    { label: afterId ? '在此段后写下一句' : '新增发言', glyph: 'plus', action: () => addClip(afterId || '') },
    { label: '夜间讨论…', glyph: 'night', action: () => addNightDiscussion(afterId) },
    { label: afterId ? '在此段后插入流程' : '插入流程', glyph: 'film', children: SCENE_TYPES.map(([type,label]) => ({ label, glyph: type, action: () => addScene(type, afterId) })) },
  ];
}
function showContext(event, keyboard = false) {
  if (event.isComposing || document.querySelector('dialog[open]') || document.fullscreenElement || textContextTarget(event.target) || event.target.closest('#menu')) return false;
  const target = event.target;
  const box = target.getBoundingClientRect();
  const x = keyboard ? box.left + Math.min(32, box.width / 2) : event.clientX;
  const y = keyboard ? box.top + Math.min(24, box.height / 2) : event.clientY;
  const layerNode = target.closest('[data-layer-id]');
  const assetNode = target.closest('[data-asset-id]');
  const clipNode = target.closest('[data-clip-id],[data-speech-id]');
  const groupNode = target.closest('[data-group-id]');
  const currentId = frameAt(project, displayTime()).clip?.id || project.clips.at(-1)?.id || '';
  let layerId = layerNode?.dataset.layerId, items, label, focus;
  if (target.closest('#stage') && (!layoutMode || isLockedStage(project.clips.find(clip => clip.id === currentId)))) {
    focus = '#scene'; label = '回放预览';
    items = currentId ? clipContextItems(currentId) : insertionItems('');
  } else if (target.closest('#stage')) {
    const point = projectPoint(keyboard ? {clientX:x,clientY:y} : event);
    const hit = !keyboard && renderer.bounds(project, displayTime()).reverse().find(b => point.x >= b.x && point.y >= b.y && point.x <= b.x + b.w && point.y <= b.y + b.h);
    layerId ||= keyboard ? selection.type === 'layer' && selection.ids[0] : hit?.id;
    if (!layerId) {
      label = '画布'; focus = '#scene';
      items = [
        { label: '在此处添加文字', glyph: 'text', action: () => panels.addLayer('text', point.x, point.y) },
        { label: '添加图层', glyph: 'layers', children: [['image','图片'],['video','视频'],['audio','音频'],['portrait','角色立绘'],['name','角色名牌'],['subtitle','滚动字幕']].map(([type,label]) => ({ label, glyph:type, action: () => panels.addLayer(type) })) },
        { label: '选择已有素材…', glyph: 'folder', action: () => panels.switchTab('assets') },
        { label: '导入本地素材…', glyph: 'upload', action: panels.chooseFiles },
        null, ...insertionItems(currentId),
      ];
    }
  }
  if (layerId && project.layers.some(layer => layer.id === layerId)) {
    const ids = contextIds(selection, 'layer', layerId);
    const layer = project.layers.find(layer => layer.id === layerId);
    const run = action => () => { select('layer', ids); action(); };
    label = ids.length > 1 ? `${ids.length} 个图层` : layer.name;
    focus = target.closest('#stage') ? '#scene' : `[data-layer-id="${CSS.escape(layerId)}"]`;
    select('layer', ids);
    items = layer.type !== 'audio' && isLockedStage(project.clips.find(clip => clip.id === layer.clipId)) ? [
      { label: '编辑流程内容', glyph: 'edit', action: () => { previewClip(layer.clipId); setEditor('speech'); } },
    ] : [
      { label: '编辑属性', glyph: 'settings', action: run(() => $('right-panel').querySelector('input,textarea,select')?.focus({preventScroll:true})) },
      ...(ids.length === 1 && (['text','name','subtitle','portrait'].includes(layer.type) || sceneArtField(layer) || rosterDefinition(project, layer) || layer.rosterCount || isRosterCount(layer)) ? [{ label: '编辑内容…', glyph: 'edit', action: () => editLayerContent(layer) }] : []),
      ...panels.layerContextItems(ids),
      null,
      { label: '复制所选图层', glyph: 'copy', shortcut: 'Ctrl+D', action: run(duplicate) },
      { label: '删除所选图层', glyph: 'trash', shortcut: 'Delete', danger: true, action: run(removeSelected) },
    ];
  } else if (assetNode) {
    const id = assetNode.dataset.assetId;
    const asset = project.assets.find(asset => asset.id === id);
    if (!asset) return false;
    const result = panels.assetContextItems(id, currentId);
    label = result.ids.length > 1 ? `${result.ids.length} 个素材` : asset.name; items = result.items;
    focus = `[data-asset-id="${CSS.escape(id)}"]`;
  } else if (clipNode) {
    const id = clipNode.dataset.clipId || clipNode.dataset.speechId;
    const clip = project.clips.find(clip => clip.id === id);
    if (!clip) return false;
    label = isSceneClip(clip) ? clip.title || '自定义演出' : `发言 ${project.clips.indexOf(clip) + 1}`;
    focus = target.closest('#tracks') ? `[data-clip-id="${CSS.escape(id)}"]` : `[data-speech-id="${CSS.escape(id)}"]`;
    select('clip', [id]); items = clipContextItems(id);
  } else if (groupNode) {
    const { groupId, groupKind = 'layers' } = groupNode.dataset;
    label = '分组'; items = panels.groupContextItems(groupKind, groupId);
    focus = `[data-group-id="${CSS.escape(groupId)}"]`;
  } else if (target.closest('#tracks-scroll')) {
    const t = keyboard ? time : tracks.timeAt(event);
    const id = frameAt(project, Math.min(t, Math.max(0, duration(project) - 0.00001))).clip?.id || project.clips.at(-1)?.id || '';
    label = id ? `第 ${project.clips.findIndex(clip => clip.id === id) + 1} 段后` : '时间线';
    items = insertionItems(id); focus = document.body.dataset.timeline === 'overview' ? '#toggle-layer-tracks' : '#tracks .ruler-row .track-lane';
  } else if (target.closest('#left-panel')) {
    label = '工程资源'; focus = '#panel-tab-layers';
    items = [{ label: '导入本地素材…', glyph: 'upload', action: panels.chooseFiles }, { label: '添加文字图层', glyph: 'text', action: () => panels.addLayer('text') }, { label: '管理角色…', glyph: 'portrait', action: panels.openCharacters }];
  }
  if (!items?.length) return false;
  event.preventDefault(); pause();
  menus.show({ x, y, label, items, returnFocus: () => focusContext(focus) });
  return true;
}
canvas.tabIndex = 0;
document.addEventListener('contextmenu', event => {
  if (!showContext(event) && window.replayDesktop && !textContextTarget(event.target)) event.preventDefault();
});
document.addEventListener('keydown', event => {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    if (showContext(event, true)) event.stopPropagation();
  }
});
$('stage').addEventListener('dragover',e=>{
  if (e.dataTransfer.types.some(type=>type==='Files'||type==='application/x-jinrou-asset')) { e.preventDefault(); e.dataTransfer.dropEffect='copy'; }
});
$('stage').addEventListener('drop',async e=>{
  const assetId=e.dataTransfer.getData('application/x-jinrou-asset');
  if (!assetId && !e.dataTransfer.files.length) return;
  e.preventDefault();
  if (!layoutMode) { notify('请在「布景」中拖入画面素材。'); return; }
  if (isLockedStage(frameAt(project, displayTime()).clip)) { notify('标准流程画面已固定，请选普通发言或自定义演出后添加。'); return; }
  const point=projectPoint(e);
  const clipId=panels.selectedSceneId(), session=projectSession;
  if (assetId) await panels.addAsset(assetId,point.x,point.y,clipId);
  else {
    const imported = await panels.importFiles(e.dataTransfer.files);
    for (const id of imported || []) {
      if (session !== projectSession) break;
      await panels.addAsset(id,point.x,point.y,clipId);
    }
  }
});
saveStatus(restoreError ? '请另存工程' : draft?.project ? '已恢复草稿' : '本地工程');
render();
scheduleWarmUp(8, 0, 0);
if (restoreError) notify(restoreError);
void optimizeInlineAssets();
