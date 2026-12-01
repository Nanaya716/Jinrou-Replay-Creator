import { duration, makeLayer, MAX_SECONDS, nextDayStart, nightIntervals, SCRIPT_AUDIO_TRACKS, timeline } from './model.js';
import { assetURL } from './media/source.js';
import { audioSpans } from './media/audio-spans.js';
import { checkMediaFiles, readMediaFile } from './local-files.js';
import { audioCaptionBox, formatAudioTime, nightAudioRange } from './audio.js';
import { createAudioTrimmer } from './audio-trimmer.js';
import { createAudioCaptionBoxEditor, createAudioCaptionEditor } from './audio-caption-editor.js';

export const scriptAudioTrack = layer => layer.audioTrack || (layer.clipId ? 'sfx' : 'bgm');

export function audioRangeLabel({ start, end }) {
  return `${formatAudioTime(start)}–${formatAudioTime(end)}`;
}

function clipOption(clip, index) {
  const description = (clip.title || clip.text || '发言').replace(/\s+/g, ' ').slice(0, 26);
  return new Option(`第 ${index + 1} 段 · ${description}`, clip.id);
}

export function createScriptAudio(ctx, { showDialog, closeDialog, elements, action }) {
  const project = ctx.getProject;
  let closeEditor;
  const field = (label, input) => {
    const group = elements('label');
    group.append(elements('span', '', label), input);
    return group;
  };
  const number = (value, max) => Object.assign(elements('input'), { type: 'number', min: '0', max: String(max), step: 'any', value: value ?? '' });

  function watchEditor(root, release, onKeydown) {
    const dialog = root.closest('dialog');
    function onClose() { if (!dialog.open || !root.isConnected) dispose(); }
    function dispose() {
      dialog.removeEventListener('close', onClose);
      if (onKeydown) dialog.removeEventListener('keydown', onKeydown);
      release();
      if (closeEditor === dispose) closeEditor = undefined;
    }
    closeEditor = dispose;
    dialog.addEventListener('close', onClose);
    if (onKeydown) dialog.addEventListener('keydown', onKeydown);
  }

  function open(track, id, anchorId) {
    const p = project(), title = SCRIPT_AUDIO_TRACKS[track];
    const layer = id && p.layers.find(item => item.id === id && item.type === 'audio');
    if (id && !layer) return;
    const clips = timeline(p), selection = ctx.getSelection();
    const preferred = anchorId || (selection.type === 'clip' ? selection.ids[0] : '');
    const selected = clips.find(({ clip }) => clip.id === preferred)
      || clips.find(({ start, end }) => ctx.getTime() >= start && ctx.getTime() < end) || clips[0];
    if (!layer && !selected && track === 'sfx') { ctx.notify('先写一句发言或插入一段流程，再添加音效。'); return; }
    closeEditor?.();
    ctx.pause();
    const body = showDialog(`${layer ? '编辑' : '添加'}${track === 'bgm' ? ' BGM' : '音效'}`);
    const dialog = body.closest('dialog');
    const fields = elements('div', 'scenery-fields script-audio-editor');
    const file = Object.assign(elements('input'), { type: 'file', accept: 'audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac,.opus' });
    const assets = p.assets.filter(asset => asset.type === 'audio');
    const source = elements('select');
    source.add(new Option('选择音频素材', ''));
    for (const asset of assets) source.add(new Option(asset.name, asset.id));
    source.value = layer?.assetId || '';
    const sources = elements('div', assets.length ? 'script-audio-timing' : '');
    sources.append(field('从电脑选择音频', file));
    if (assets.length) sources.append(field('或使用工程里的音频', source));
    fields.append(sources);

    const selectedStart = Math.round((selected?.start ?? 0) * 1000) / 1000;
    const legacyNight = layer?.audioEdit?.throughNight && nightIntervals(clips).find(({ clip }) => clip.id === layer.clipId);
    const legacyRange = legacyNight && nightAudioRange(layer, legacyNight);
    const scopeId = layer ? (legacyNight ? '' : layer.clipId || '') : track === 'sfx' ? selected?.clip.id || '' : '';
    const scope = elements('select');
    scope.add(new Option('整局', ''));
    clips.forEach(({ clip }, index) => scope.add(clipOption(clip, index)));
    scope.value = scopeId;
    const scopeEntry = () => clips.find(entry => entry.clip.id === scope.value);
    const scopeStart = () => scopeEntry()?.start ?? 0;
    const total = duration(p);
    const start = number(legacyRange?.start ?? layer?.start ?? (scopeId ? 0 : selectedStart), MAX_SECONDS);
    const autoStop = Object.assign(elements('input'), { type: 'checkbox', checked: Boolean(legacyNight || layer?.audioEdit?.stopAtDaybreak) });
    const priorDayEnd = layer?.audioEdit?.stopAtDaybreak ? (nextDayStart(clips, scopeStart() + start.valueAsNumber)?.start ?? total) - scopeStart() : undefined;
    const end = number(legacyRange?.end ?? layer?.end ?? priorDayEnd, MAX_SECONDS);
    let keepLegacy = Boolean(legacyRange);
    let keepEnd = Boolean(layer?.audioEdit?.stopAtDaybreak && layer.end !== undefined);
    const useLegacy = () => keepLegacy && autoStop.checked && start.valueAsNumber === legacyRange.start;
    const volume = number(Number(((layer?.volume ?? 1) * 100).toFixed(5)), 100);
    start.required = volume.required = true;
    const muted = Object.assign(elements('input'), { type: 'checkbox', checked: !!layer?.hidden });
    end.placeholder = '随截取选区结束';
    const timing = elements('div', 'script-audio-timing');
    const startLabel = field('', start), endLabel = field('', end);
    const scopeField = track === 'sfx' || scopeId ? field('作用范围', scope) : null;
    const endStatus = elements('output', 'script-audio-auto-end');
    const endStatusField = field('自动结束', endStatus);
    const stopField = elements('label', 'script-audio-mute');
    stopField.append(autoStop, elements('span', '', '到白天时结束'));
    function automaticEnding() {
      if (useLegacy()) return { time: legacyRange.end, label: '原设定' };
      const base = scopeStart();
      const dawn = nextDayStart(clips, base + start.valueAsNumber);
      const deadline = dawn?.start ?? total;
      const cap = keepEnd && end.valueAsNumber > start.valueAsNumber ? end.valueAsNumber : undefined;
      const early = cap !== undefined && base + cap < deadline;
      return { time: early ? base + cap : deadline, cap, label: early ? '提前结束' : dawn ? '白天开始' : '工程结尾' };
    }
    function updateTimeLabels() {
      const origin = scope.value ? '段内' : '全局';
      startLabel.firstChild.textContent = `${origin}开始（秒）`;
      endLabel.firstChild.textContent = `${origin}结束（秒）`;
      endLabel.hidden = end.disabled = autoStop.checked;
      endStatusField.hidden = !autoStop.checked;
      if (!autoStop.checked) return;
      const at = scopeStart() + start.valueAsNumber;
      const { time, label } = automaticEnding();
      endStatus.textContent = Number.isFinite(at) && at < total ? `${label} · ${formatAudioTime(time)}` : '—';
    }
    scope.onchange = () => { start.value = scope.value ? 0 : selectedStart; end.value = ''; keepEnd = false; updateTimeLabels(); };
    autoStop.onchange = () => { keepLegacy = false; keepEnd = false; updateTimeLabels(); };
    start.oninput = updateTimeLabels;
    updateTimeLabels();
    timing.append(startLabel, endLabel, endStatusField);
    const levelField = elements('div', 'script-audio-timing');
    const muteField = elements('label', 'script-audio-mute');
    muteField.append(muted, elements('span', '', '静音'));
    levelField.append(field('音量（%）', volume), muteField);
    function fadeControl(label, seconds, fallback) {
      const checked = Object.assign(elements('input'), { type: 'checkbox', checked: seconds > 0 });
      const time = number(seconds || fallback, MAX_SECONDS);
      time.min = '0.01'; time.required = true; time.disabled = !checked.checked;
      checked.onchange = () => { time.disabled = !checked.checked; };
      const check = elements('label', 'script-audio-mute');
      check.append(checked, elements('span', '', label));
      const row = elements('div', 'script-audio-fade');
      row.append(check, field(label + '时长（秒）', time));
      return { row, time, read: () => checked.checked ? Math.max(0, time.valueAsNumber || 0) : 0 };
    }
    const fadeIn = fadeControl('声音渐入', layer?.audioEdit?.fadeIn, 0.6);
    const fadeOut = fadeControl('声音渐出', layer?.audioEdit?.fadeOut, 0.8);
    const fades = elements('div', 'script-audio-timing');
    fades.append(fadeIn.row, fadeOut.row);
    const getLevels = () => ({ volume: Math.max(0, Math.min(1, (Number.isFinite(volume.valueAsNumber) ? volume.valueAsNumber : 100) / 100)),
      audioEdit: { fadeIn: fadeIn.read(), fadeOut: fadeOut.read() } });
    const caption = createAudioCaptionEditor(clips, selected, layer, { elements, field, number, clipOption });
    const trimmer = createAudioTrimmer({ elements, action, field, number, getLevels, onReady(length) {
      if (layer && !layer.audioEdit?.trim && source.value === layer.assetId && Number(end.value) === layer.end &&
          Math.abs(layer.end - (layer.start ?? 0) - length) < 0.001) end.value = '';
      const focused = document.activeElement;
      if (isCurrent() && (focused === file || focused === source || focused === dialog.querySelector('#close-dialog'))) trimmer.focusCursor();
    } });
    fields.append(trimmer.root);
    if (scopeField) fields.append(scopeField);
    fields.append(timing);
    if (track === 'bgm') fields.append(stopField);
    fields.append(levelField, fades, caption.section);

    const footer = elements('div', 'dialog-actions');
    const errorMessage = elements('p', 'script-audio-error');
    errorMessage.hidden = true;
    errorMessage.setAttribute('role', 'alert');
    const showError = message => { errorMessage.textContent = message; errorMessage.hidden = false; };
    const session = ctx.getSession();
    const isCurrent = () => fields.isConnected && fields.closest('dialog')?.open && session === ctx.getSession();
    function loadSource() {
      errorMessage.hidden = true;
      const chosenFile = file.files[0], chosenAsset = assets.find(asset => asset.id === source.value);
      try {
        if (chosenFile) {
          checkMediaFiles(project(), [chosenFile]);
          trimmer.load(chosenFile, { file: true });
        } else trimmer.load(chosenAsset ? assetURL(chosenAsset.src) : '', { saved: chosenAsset?.id === layer?.assetId ? layer?.audioEdit?.trim : undefined });
        caption.useFilename(chosenFile?.name ?? chosenAsset?.name ?? '');
      } catch (error) { trimmer.load(''); showError(error.message); }
    }
    file.onchange = () => { if (file.files.length) source.value = ''; loadSource(); };
    source.onchange = () => { file.value = ''; loadSource(); };
    const saveLabel = layer ? '保存' : '添加';
    const save = action(saveLabel, true, async () => {
      errorMessage.hidden = true;
      const chosenFile = file.files[0], chosenAsset = assets.find(asset => asset.id === source.value);
      if (!chosenFile && !chosenAsset) { showError('请选择一份音频。'); return; }
      const trim = trimmer.trim();
      if (!trim) { showError('请先载入可试听的音频。'); return; }
      if ([start, end, volume, fadeIn.time, fadeOut.time].some(input => !input.reportValidity())) return;
      const preserveNight = useLegacy(), automatic = autoStop.checked;
      const begin = start.valueAsNumber, base = scopeStart();
      const clipId = preserveNight ? layer.clipId : scope.value, clip = scopeEntry();
      const limit = (automatic ? total : clip?.end ?? total) - base;
      const automaticEnd = automatic ? automaticEnding() : null;
      const manualEnd = end.value === '' ? undefined : end.valueAsNumber;
      const stop = automaticEnd ? automaticEnd.time - base : manualEnd ?? MAX_SECONDS;
      if (stop <= begin || begin >= limit) { showError('开始时间须在播放范围内，且早于结束时间。'); return; }
      const { volume: level, audioEdit } = getLevels();
      const hidden = muted.checked;
      try { const name = caption.read(); if (name) audioEdit.caption = name; }
      catch (error) { showError(error.message); return; }
      audioEdit.trim = trim;
      if (preserveNight) {
        audioEdit.throughNight = true;
        if (layer.audioEdit.endBeforeDay !== undefined) audioEdit.endBeforeDay = layer.audioEdit.endBeforeDay;
      } else if (automatic) {
        audioEdit.stopAtDaybreak = true;
      }
      const savedEnd = automaticEnd ? automaticEnd.cap : manualEnd;
      trimmer.pause();
      save.disabled = fields.inert = true;
      save.textContent = '读取音频…';
      try {
        if (chosenFile) checkMediaFiles(project(), [chosenFile]);
        const asset = chosenFile ? await readMediaFile(chosenFile, 'audio') : chosenAsset;
        if (!isCurrent()) return;
        if (ctx.commit(layer ? '编辑' + title + '音频' : '添加' + title + '音频', target => {
          const item = layer ? target.layers.find(item => item.id === id) : { ...makeLayer('audio', asset.name), audioTrack: track };
          if (!item) throw new Error('这条音频已移除。');
          if (item.audioEdit?.caption || audioEdit.caption) target.audioCaptionBox ??= audioCaptionBox(target);
          if (chosenFile) target.assets.push(asset);
          if (item.assetId !== asset.id) item.name = asset.name;
          Object.assign(item, { assetId: asset.id, start: preserveNight ? layer.start ?? 0 : begin, volume: level, hidden, audioEdit });
          if (automatic) item.audioTrack = 'bgm';
          if (savedEnd !== undefined) item.end = savedEnd; else delete item.end;
          if (clipId) item.clipId = clipId; else delete item.clipId;
          if (!layer) target.layers.push(item);
        }) !== false) closeDialog();
      } catch (error) { if (isCurrent()) showError(error.message); }
      finally { save.disabled = fields.inert = false; save.textContent = saveLabel; }
    });
    if (layer) footer.append(action('移除音频', false, () => {
      if (ctx.commit('移除' + title + '音频', p => {
        if (layer.audioEdit?.caption) p.audioCaptionBox ??= audioCaptionBox(p);
        p.layers = p.layers.filter(item => item.id !== id);
      }) !== false) closeDialog();
    }));
    footer.append(action('取消', false, closeDialog), save);
    body.append(fields, errorMessage, footer);
    watchEditor(fields, trimmer.dispose, event => { if (isCurrent() && !save.disabled) trimmer.onKeydown(event); });
    loadSource();
  }

  function editCaptionBox() {
    closeEditor?.();
    ctx.pause();
    const body = showDialog('曲名文本框（全局）');
    const editor = createAudioCaptionBoxEditor(project(), ctx.getTime(), { elements, field, number, action });
    const footer = elements('div', 'dialog-actions');
    footer.append(action('取消', false, closeDialog), action('保存', true, () => {
      const saved = editor.read();
      if (saved && ctx.commit('调整曲名文本框', p => {
        if (saved.font) (p.fonts ||= []).push(saved.font);
        p.audioCaptionBox = saved.box;
      }) !== false) closeDialog();
    }));
    body.append(editor.root, footer);
    watchEditor(editor.root, editor.dispose);
  }

  function manage() {
    closeEditor?.();
    ctx.pause();
    const p = project(), body = showDialog('管理音轨');
    const spans = new Map(audioSpans(p, { includeSilent: true }).map(span => [span.layer.id, span]));
    const list = elements('div', 'script-audio-list');
    for (const [track, label] of Object.entries(SCRIPT_AUDIO_TRACKS)) {
      list.append(elements('h3', '', label));
      const layers = p.layers.filter(layer => layer.type === 'audio' && scriptAudioTrack(layer) === track);
      layers.sort((a, b) => (spans.get(a.id)?.start ?? Infinity) - (spans.get(b.id)?.start ?? Infinity));
      for (const layer of layers) {
        const span = spans.get(layer.id);
        const edit = action('', false, () => open(track, layer.id));
        const status = span ? audioRangeLabel(span) : '暂无播放时段';
        const silent = layer.hidden || layer.volume === 0;
        edit.append(elements('span', '', layer.name), elements('small', '', silent ? `${status} · 已静音` : status));
        list.append(edit);
      }
      if (!layers.length) list.append(elements('p', '', '暂无音频'));
    }
    body.append(list);
  }

  return { open, manage, editCaptionBox };
}
