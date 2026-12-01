import { timeline, duration, frameAt, organizationGroups, createOrganizationGroup, moveToGroup, isLockedStage } from './model.js';
import { createAssetThumbnail, layerThumbnailAssetId } from './thumbnails.js';
import { audioSelectionLength } from './audio.js';
import { audioSpans } from './media/audio-spans.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const colors = [
  ['#dbe7f3', '#b5c8dc', '#264765'], ['#e0eae6', '#bdcfc6', '#375848'],
  ['#f0e7de', '#d7c8b6', '#64503a'], ['#e8e4ee', '#c8bed6', '#51465f'],
];

export function adjustLayerRange(range, delta, fps, edge = 'move') {
  const limit = Math.max(0, Math.floor(range.scopeDuration * fps + 1e-7));
  if (limit < 1) return { start: 0, end: range.scopeDuration };
  let start = clamp(Math.round(range.start * fps), 0, limit - 1);
  let end = clamp(Math.round(range.end * fps), start + 1, limit);
  const frames = Math.round(delta * fps);
  if (edge === 'start') start = clamp(start + frames, 0, end - 1);
  else if (edge === 'end') end = clamp(end + frames, start + 1, limit);
  else {
    const length = end - start;
    start = clamp(start + frames, 0, limit - length);
    end = start + length;
  }
  return { start: start / fps, end: end / fps };
}

export function createTracks(ctx) {
  const tracks = document.querySelector('#tracks');
  const scroll = document.querySelector('#tracks-scroll');
  const stat = document.querySelector('#timeline-stat');
  const zoomValue = document.querySelector('#zoom-value');
  const divider = document.querySelector('#timeline-divider');
  const toggleTracks = document.querySelector('#toggle-layer-tracks');
  const title = document.querySelector('#timeline-title');
  let detailed = false;
  const setHeight = percent => {
    const height = clamp(Math.round(percent), 20, 60);
    document.body.style.setProperty('--timeline-height', height + 'dvh');
    divider.setAttribute('aria-valuenow', String(height));
  };
  divider.addEventListener('pointerdown', event => {
    if (event.button === 0) { divider.setPointerCapture(event.pointerId); event.preventDefault(); }
  });
  divider.addEventListener('pointermove', event => {
    if (!divider.hasPointerCapture(event.pointerId)) return;
    const bottom = document.querySelector('#timeline-panel').getBoundingClientRect().bottom;
    setHeight(100 * (bottom - event.clientY) / window.innerHeight);
  });
  divider.addEventListener('keydown', event => {
    if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const current = Number(divider.getAttribute('aria-valuenow'));
    setHeight(event.key==='Home' ? 20 : event.key==='End' ? 60 : current + (event.key==='ArrowUp' ? 3 : -3));
  });
  let zoomLevel = 1;
  let pixelsPerSecond = 1;
  let labelWidth = 160;
  let rulerLane;
  let playhead;
  let gesture = null;
  let pendingRender = false;
  let skipClick = { id: '', until: 0 };
  let resizeFrame = 0;
  let renderedWidth = 0;
  let entries = [];
  let clipButtons = new Map();
  let currentClipId = '';
  let selectedClipId = '';
  let currentLabel;

  toggleTracks.addEventListener('click', () => {
    detailed = !detailed;
    scroll.scrollLeft = scroll.scrollTop = 0;
    selectedClipId = '';
    render();
  });

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function iconNode(name) {
    const host = element('i');
    host.setAttribute('aria-hidden', 'true');
    host.innerHTML = ctx.icon(name, 13);
    return host;
  }

  function selected(type, id) {
    const selection = ctx.getSelection();
    return selection.type === type && selection.ids.includes(id);
  }

  function selectLayer(id, event = {}) {
    const selection = ctx.getSelection();
    const multiple = (event.ctrlKey || event.metaKey || event.shiftKey) && selection.type === 'layer';
    const ids = multiple ? (selection.ids.includes(id) ? selection.ids.filter(value => value !== id) : [...selection.ids, id]) : [id];
    ctx.select('layer', ids);
  }

  function row(className, labelText, decoration, onSelect) {
    const node = element('div', `track-row ${className}`);
    const label = element(onSelect ? 'button' : 'div', 'track-label');
    if (onSelect) { label.type = 'button'; label.addEventListener('click', onSelect); }
    if (decoration) label.append(typeof decoration === 'string' ? iconNode(decoration) : decoration);
    label.append(element('span', '', labelText));
    const lane = element('div', 'track-lane');
    node.append(label, lane);
    tracks.append(node);
    return { node, label, lane };
  }

  function secondsAt(event, lane = rulerLane) {
    return clamp((event.clientX - lane.getBoundingClientRect().left) / pixelsPerSecond, 0, duration(ctx.getProject()));
  }

  function seekAt(event) {
    const project = ctx.getProject();
    ctx.seek(Math.round(secondsAt(event) * project.fps) / project.fps);
  }

  function previewClip(id) {
    ctx.select('clip', [id]);
    ctx.previewClip(id);
  }

  function finishGesture(event, cancel = false) {
    const active = gesture;
    if (!active || (active.pointerId !== undefined && active.pointerId !== event.pointerId)) return;
    gesture = null;
    if (active.node?.hasPointerCapture?.(event.pointerId)) active.node.releasePointerCapture(event.pointerId);
    if (cancel) { render(); return; }
    if (active.kind === 'layer') {
      skipClick = { id: active.id, until: performance.now() + 200 };
      if (active.value && (Math.abs(active.value.start - active.range.start) > 1e-7 || Math.abs(active.value.end - active.range.end) > 1e-7)) {
        ctx.commit(active.edge === 'move' ? '移动图层时间' : '裁切图层时间', project => {
          const layer = project.layers.find(item => item.id === active.id);
          if (layer) Object.assign(layer, active.value);
        });
        selectLayer(active.id);
        ctx.seek(active.scopeStart + active.value.start + Math.min(0.1, (active.value.end - active.value.start) / 2));
      } else selectLayer(active.id, event);
    }
    if (pendingRender || active.kind === 'scrub') render();
  }

  function attachScrub(lane) {
    lane.setAttribute('role', 'slider');
    lane.setAttribute('aria-label', '时间标尺，用方向键逐帧移动，Home 回到开头');
    lane.setAttribute('aria-valuemin', '0');
    lane.tabIndex = 0;
    lane.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      gesture = { kind: 'scrub', node: lane, pointerId: event.pointerId };
      ctx.pause();
      event.preventDefault();
      lane.setPointerCapture(event.pointerId);
      seekAt(event);
    });
    lane.addEventListener('pointermove', event => {
      if (gesture?.kind === 'scrub' && gesture.pointerId === event.pointerId) seekAt(event);
    });
    lane.addEventListener('pointerup', event => finishGesture(event));
    lane.addEventListener('pointercancel', event => finishGesture(event, true));
  }

  function drawRange(node, scopeStart, start, end) {
    node.style.left = `${(scopeStart + start) * pixelsPerSecond}px`;
    node.style.width = `${Math.max(2, (end - start) * pixelsPerSecond - 2)}px`;
  }

  function addLayer(layer, entries, total, frame, audible) {
    const span = entries.find(entry => entry.clip.id === layer.clipId);
    if (layer.type !== 'audio' && isLockedStage(span?.clip)) return;
    const scopeStart = span?.start || 0;
    const linkedEnd = layer.audioEdit?.throughNight || layer.audioEdit?.stopAtDaybreak;
    const times = linkedEnd ? audible.get(layer.id) : null;
    if (linkedEnd && !times) return;
    const scopeDuration = times ? times.end - scopeStart : layer.clipId ? (span ? span.end - span.start : 0) : total;
    const range = { scopeDuration, start: clamp(times ? times.start - scopeStart : layer.start ?? 0, 0, scopeDuration), end: 0 };
    range.end = clamp(times ? times.end - scopeStart : Math.min(layer.end ?? scopeDuration, range.start + audioSelectionLength(layer)), range.start, scopeDuration);
    let decoration = layer.type;
    if (['image', 'portrait', 'name'].includes(layer.type)) {
      const project = ctx.getProject();
      const assetId = layerThumbnailAssetId(project, layer, frame);
      const asset = assetId && project.assets.find(item => item.id === assetId);
      decoration = createAssetThumbnail(asset, iconNode(layer.type), 'track-thumbnail');
      decoration.dataset.layerThumbnail = layer.id;
    }
    const track = row('', layer.name, decoration, event => selectLayer(layer.id, event));
    track.node.dataset.layerId = layer.id;
    track.label.dataset.layerId = layer.id;
    track.label.draggable = true;
    track.label.addEventListener('dragstart', event => {
      const selection = ctx.getSelection();
      const ids = selection.type === 'layer' && selection.ids.includes(layer.id) ? selection.ids : [layer.id];
      event.dataTransfer.setData('application/x-jinrou-layers-members', JSON.stringify(ids));
      event.dataTransfer.effectAllowed = 'move';
      ctx.pause();
    });
    track.label.title = `${layer.name} · ${layer.clipId ? '绑定片段' : '全局图层'}`;
    track.label.setAttribute('aria-pressed', String(selected('layer', layer.id)));
    const block = element('button', `layer-span${selected('layer', layer.id) ? ' selected' : ''}${layer.hidden ? ' dim' : ''}`);
    block.type = 'button';
    block.dataset.kind = layer.type;
    block.dataset.layerId = layer.id;
    block.title = linkedEnd ? `${layer.name} · 到白天时结束` : `${layer.name} · ${layer.clipId ? '片段内' : '全局'} ${range.start.toFixed(2)}–${range.end.toFixed(2)} 秒\n拖动移动，拖动两端裁切；也可在属性中输入精确时间。`;
    block.setAttribute('aria-label', block.title);
    block.setAttribute('aria-pressed', String(selected('layer', layer.id)));
    const left = element('b'); left.dataset.edge = 'start'; left.setAttribute('aria-hidden', 'true'); left.title = '调整图层开始时间';
    const right = element('b'); right.dataset.edge = 'end'; right.setAttribute('aria-hidden', 'true'); right.title = '调整图层结束时间';
    const name = element('span', '', layer.name);
    if (linkedEnd) block.append(name);
    else block.append(left, name, right);
    drawRange(block, scopeStart, range.start, range.end);
    track.lane.append(block);
    block.addEventListener('click', event => {
      if (event.detail && skipClick.id === layer.id && performance.now() < skipClick.until) return;
      selectLayer(layer.id, event);
    });
    track.lane.addEventListener('click', event => {
      if (event.target !== track.lane) return;
      ctx.pause();
      selectLayer(layer.id, event);
      ctx.seek(secondsAt(event, track.lane));
    });
    if (linkedEnd) return;
    block.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      gesture = { kind: 'layer', node: block, id: layer.id, pointerId: event.pointerId, x: event.clientX, range, scopeStart, edge: event.target.dataset.edge || 'move' };
      ctx.pause();
      block.setPointerCapture(event.pointerId);
    });
    block.addEventListener('pointermove', event => {
      const active = gesture;
      if (active?.kind !== 'layer' || active.id !== layer.id || active.pointerId !== event.pointerId) return;
      const delta = (event.clientX - active.x) / pixelsPerSecond;
      if (Math.abs(event.clientX - active.x) < 4 || Math.round(delta * ctx.getProject().fps) === 0) {
        active.value = null;
        drawRange(block, scopeStart, range.start, range.end);
        return;
      }
      active.value = adjustLayerRange(range, delta, ctx.getProject().fps, active.edge);
      drawRange(block, scopeStart, active.value.start, active.value.end);
    });
    block.addEventListener('pointerup', event => finishGesture(event));
    block.addEventListener('pointercancel', event => finishGesture(event, true));
  }

  function groupButton(label, title, action, iconName = '') {
    const node = element('button', 'track-group-button', label);
    node.type = 'button'; node.title = title; node.setAttribute('aria-label', title);
    if (iconName) node.replaceChildren(iconNode(iconName));
    node.addEventListener('click', action);
    return node;
  }

  function groupDrop(node, groupId = '') {
    const mime = 'application/x-jinrou-layers-members';
    node.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes(mime)) return;
      event.preventDefault(); event.dataTransfer.dropEffect = 'move';
    });
    node.addEventListener('drop', event => {
      if (!event.dataTransfer.types.includes(mime)) return;
      event.preventDefault(); event.stopPropagation();
      let ids;
      try { ids = JSON.parse(event.dataTransfer.getData(mime)); } catch { return; }
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) return;
      ctx.commit('移动分组成员', p => moveToGroup(p, 'layers', ids, groupId));
    });
  }

  function addLayerGroups(project, entries, total) {
    const frame = frameAt(project, ctx.getTime());
    const audible = new Map(audioSpans(project, { includeSilent: true }).map(span => [span.layer.id, span]));
    const groups = organizationGroups(project, 'layers');
    const selection = ctx.getSelection();
    const ids = selection.type === 'layer' ? selection.ids : [];
    const heading = row('organization-row', '图层', 'layers');
    heading.label.append(groupButton('', ids.length ? '将所选图层新建分组' : '新建图层分组', () => {
      ctx.commit('新建图层分组', p => { createOrganizationGroup(p, 'layers', ids); });
    }, 'plus'));
    if (groups.some(group => group.collapsed && group.members.some(id => ids.includes(id)))) {
      heading.label.append(groupButton('', '展开所选图层的分组', () => ctx.commit('展开所选分组', p => {
        for (const group of organizationGroups(p, 'layers')) if (group.members.some(id => ids.includes(id))) group.collapsed = false;
      }), 'locate-fixed'));
    }
    heading.lane.append(element('span', 'track-group-hint', '拖动图层名称可分组；分组只收起列表'));
    const assigned = new Set(groups.flatMap(group => group.members));
    if (groups.length) {
      const free = row('organization-row', '未分组');
      free.lane.append(element('span', 'track-group-hint', '拖到这里移出分组'));
      groupDrop(free.node);
    }
    for (const layer of [...project.layers].reverse()) if (!assigned.has(layer.id)) addLayer(layer, entries, total, frame, audible);
    for (const group of groups) {
      const chosen = group.members.some(id => ids.includes(id));
      const header = row(`group-row${chosen ? ' group-selected' : ''}`, '');
      header.node.dataset.groupId = group.id;
      header.node.dataset.groupKind = 'layers';
      const toggle = () => ctx.commit('收起 / 展开分组', p => {
        const target = organizationGroups(p, 'layers').find(item => item.id === group.id);
        if (target) target.collapsed = !target.collapsed;
      });
      const fold = groupButton('', `${group.collapsed ? '展开' : '收起'} ${group.name}`, toggle, group.collapsed ? 'chevron-right' : 'chevron-down');
      fold.dataset.groupToggle = group.id;
      fold.setAttribute('aria-expanded', String(!group.collapsed));
      const name = element('input', 'track-group-name');
      name.type = 'text'; name.value = group.name; name.maxLength = 200;
      name.setAttribute('aria-label', '图层分组名称');
      name.addEventListener('change', () => {
        if (!name.value.trim()) { name.value = group.name; return; }
        ctx.commit('重命名图层分组', p => { organizationGroups(p, 'layers').find(item => item.id === group.id).name = name.value.trim(); });
      });
      header.label.append(fold, name);
      header.lane.append(groupButton(`${group.members.length} 个图层`, `选择 ${group.name} 的全部图层`, () => ctx.select('layer', [...group.members])));
      if (group.collapsed) header.lane.append(groupButton('已收起 · 展开', `展开 ${group.name}`, toggle));
      header.lane.append(groupButton('', `解散分组 ${group.name}（保留图层）`, () => ctx.commit('解散图层分组', p => {
        p.organization.layers = organizationGroups(p, 'layers').filter(item => item.id !== group.id);
      }), 'x'));
      groupDrop(header.node, group.id);
      if (!group.collapsed) for (const layer of [...project.layers].reverse()) if (group.members.includes(layer.id)) addLayer(layer, entries, total, frame, audible);
    }
  }

  function addSpeech(entries) {
    const project = ctx.getProject();
    const track = row('voice-row', '片段', 'clip');
    for (const [index, entry] of entries.entries()) {
      const { clip, start, end } = entry;
      const character = project.characters.find(item => item.id === clip.characterId);
      const characterIndex = project.characters.findIndex(item => item.id === clip.characterId);
      const scene = clip.kind === 'scene';
      const label = scene ? clip.title || '自定义演出' : character?.name || '旁白';
      const palette = scene ? ['#e4e5e9','#bfc3cd','#414652'] : colors[Math.max(0, characterIndex) % colors.length];
      const block = element('button', `tl-clip${selected('clip', clip.id) ? ' selected' : ''}`);
      block.type = 'button';
      block.draggable = true;
      block.dataset.clipId = clip.id;
      block.dataset.tone = scene ? 'scene' : String(Math.max(0, characterIndex) % colors.length);
      if (scene) block.dataset.sceneType = clip.sceneType || 'custom';
      if (detailed) {
        block.style.left = `${start * pixelsPerSecond}px`;
        block.style.width = `${Math.max(2, (end - start) * pixelsPerSecond - 3)}px`;
      }
      ['--strip', '--edge', '--type'].forEach((key, index) => block.style.setProperty(key, palette[index]));
      block.title = `第 ${index + 1} 段 · ${label}　${clip.text || ''}\n${start.toFixed(2)}–${end.toFixed(2)} 秒 · 点击预览，拖动调整片段顺序`;
      block.setAttribute('aria-label', block.title);
      block.setAttribute('aria-pressed', String(selected('clip', clip.id)));
      const expression = character?.expressions.find(item => item.id === clip.expressionId);
      const portrait = project.assets.find(item => item.id === (expression?.assetId || character?.portraitId));
      if (portrait) {
        const img = element('img'); img.src = portrait.src; img.alt = ''; img.loading = 'lazy'; img.draggable = false; block.append(img);
      }
      if (scene) block.append(iconNode('film'));
      if (!detailed) block.append(element('small', 'track-index', String(index + 1).padStart(2, '0')));
      block.append(element('strong', '', label), element('span', '', clip.text || (scene ? '' : '空白发言')), element('span', 'track-length', `${(end - start).toFixed(1)}s`));
      block.addEventListener('click', () => previewClip(clip.id));
      block.addEventListener('dragstart', event => {
        gesture = { kind: 'reorder', id: clip.id };
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-jinrou-clip', clip.id);
        event.dataTransfer.setData('text/plain', clip.id);
        ctx.pause();
      });
      block.addEventListener('dragend', () => { gesture = null; render(); });
      track.lane.append(block);
      clipButtons.set(clip.id, block);
    }
    if (!entries.length) track.lane.append(element('span', 'track-empty', '还没有片段，点「新增发言」开始。'));
    const beforeAt = event => detailed
      ? entries.find(entry => secondsAt(event, track.lane) < (entry.start + entry.end) / 2)
      : entries.find(entry => {
        const rect = clipButtons.get(entry.clip.id).getBoundingClientRect();
        return event.clientX < rect.left + rect.width / 2;
      });
    track.lane.addEventListener('click', event => {
      if (!detailed || event.target !== track.lane) return;
      ctx.pause();
      ctx.seek(secondsAt(event, track.lane));
    });
    track.lane.addEventListener('dragover', event => {
      if (gesture?.kind !== 'reorder') return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const before = beforeAt(event);
      for (const block of track.lane.children) block.style.boxShadow = block.dataset.clipId === before?.clip.id ? 'inset 3px 0 var(--accent)' : '';
      if (!before && track.lane.lastElementChild) track.lane.lastElementChild.style.boxShadow = 'inset -3px 0 var(--accent)';
    });
    track.lane.addEventListener('dragleave', event => {
      if (track.lane.contains(event.relatedTarget)) return;
      for (const block of track.lane.children) block.style.boxShadow = '';
    });
    track.lane.addEventListener('drop', event => {
      if (gesture?.kind !== 'reorder') return;
      event.preventDefault();
      const id = gesture.id;
      const beforeId = beforeAt(event)?.clip.id;
      gesture = null;
      const source = ctx.getProject().clips.findIndex(item => item.id === id);
      const rawTarget = beforeId ? ctx.getProject().clips.findIndex(item => item.id === beforeId) : ctx.getProject().clips.length;
      const target = rawTarget > source ? rawTarget - 1 : rawTarget;
      if (source >= 0 && target !== source) {
        ctx.commit('调整发言顺序', current => {
          const index = current.clips.findIndex(item => item.id === id);
          const [clip] = current.clips.splice(index, 1);
          current.clips.splice(target, 0, clip);
        });
      } else render();
      previewClip(id);
    });
  }

  function updateTime() {
    const total = duration(ctx.getProject());
    const time = clamp(ctx.getTime(), 0, total);
    if (playhead) playhead.style.left = `min(${labelWidth + time * pixelsPerSecond}px, calc(100% - 1px))`;
    rulerLane?.setAttribute('aria-valuemax', total.toFixed(3));
    rulerLane?.setAttribute('aria-valuenow', time.toFixed(3));
    rulerLane?.setAttribute('aria-valuetext', `${time.toFixed(2)} 秒，共 ${total.toFixed(2)} 秒`);
    const entry = entries.find(item => time >= item.start && time < item.end) || (time >= (entries.at(-1)?.end ?? Infinity) ? entries.at(-1) : null);
    const id = entry?.clip.id || '';
    if (id !== currentClipId) {
      clipButtons.get(currentClipId)?.removeAttribute('aria-current');
      clipButtons.get(id)?.setAttribute('aria-current', 'true');
      currentClipId = id;
      if (!detailed) revealClip(id);
    }
    if (currentLabel) currentLabel.textContent = entry ? `当前第 ${entries.indexOf(entry) + 1} / ${entries.length} 段` : '还没有片段';
  }

  function revealClip(id) {
    const block = clipButtons.get(id);
    if (!block) return;
    const bounds = block.getBoundingClientRect(), viewport = scroll.getBoundingClientRect();
    if (bounds.left < viewport.left) scroll.scrollLeft += bounds.left - viewport.left - 10;
    else if (bounds.right > viewport.left + scroll.clientWidth) scroll.scrollLeft += bounds.right - viewport.left - scroll.clientWidth + 10;
  }

  function render() {
    if (ctx.isLayout?.() === false) return;
    if (gesture) { pendingRender = true; updateTime(); return; }
    pendingRender = false;
    const project = ctx.getProject();
    entries = timeline(project);
    const total = Math.max(duration(project), 1 / project.fps);
    const active = document.activeElement;
    const focusedId = tracks.contains(active) ? active.dataset.clipId || active.closest('[data-layer-id]')?.dataset.layerId : null;
    const focusedGroup = tracks.contains(active) ? active.closest('[data-group-id]')?.dataset.groupId : null;
    renderedWidth = scroll.clientWidth;
    const scrollTop = scroll.scrollTop;
    tracks.replaceChildren();
    clipButtons = new Map();
    rulerLane = playhead = currentLabel = null;
    document.body.dataset.timeline = detailed ? 'detail' : 'overview';
    tracks.className = detailed ? '' : 'tracks-overview';
    divider.hidden = !detailed;
    title.textContent = detailed ? '图层时间线' : '片段总览';
    toggleTracks.textContent = detailed ? '收起图层轨道' : '展开图层轨道';
    toggleTracks.setAttribute('aria-expanded', String(detailed));
    toggleTracks.title = detailed ? '回到片段总览' : '精确调整图层、声音的出现时段';
    stat.textContent = `${project.clips.length} 个片段 · ${duration(project).toFixed(1)}s${detailed ? ` · ${project.layers.length} 个图层` : ''}`;
    if (!detailed) {
      tracks.style.width = '';
      const hint = element('div', 'track-overview-hint');
      currentLabel = element('strong');
      hint.append(currentLabel, element('span', '', '按顺序点片段预览 · 拖动可排序'));
      tracks.append(hint);
      addSpeech(entries);
      if (currentClipId) clipButtons.get(currentClipId)?.setAttribute('aria-current', 'true');
      updateTime();
      const selection = ctx.getSelection();
      const id = selection.type === 'clip' ? selection.ids[0] : '';
      if (id !== selectedClipId) { revealClip(id); selectedClipId = id; }
      if (focusedId) clipButtons.get(focusedId)?.focus({ preventScroll: true });
      return;
    }
    const ruler = row('ruler-row', '时间 / 秒');
    rulerLane = ruler.lane;
    labelWidth = ruler.label.getBoundingClientRect().width;
    const laneWidth = Math.max(1, renderedWidth - labelWidth) * zoomLevel;
    pixelsPerSecond = laneWidth / total;
    tracks.style.width = zoomLevel === 1 ? '100%' : `${labelWidth + laneWidth}px`;
    const targetStep = 65 / pixelsPerSecond;
    const step = [1 / project.fps, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 7200].find(value => value >= targetStep) || 7200;
    tracks.style.setProperty('--grid-step', `${step * pixelsPerSecond}px`);
    for (let tick = 0; tick <= total + 1e-7; tick += step) {
      const label = tick >= 60 ? `${Math.floor(tick / 60)}:${String(Math.floor(tick % 60)).padStart(2, '0')}` : `${Number(tick.toFixed(2))}s`;
      const mark = element('span', 'tick', label);
      mark.style.left = `${tick * pixelsPerSecond}px`;
      rulerLane.append(mark);
    }
    attachScrub(rulerLane);
    addSpeech(entries);
    addLayerGroups(project, entries, total);
    playhead = element('div'); playhead.id = 'playhead'; tracks.append(playhead);
    scroll.scrollTop = scrollTop;
    if (currentClipId) clipButtons.get(currentClipId)?.setAttribute('aria-current', 'true');
    zoomValue.textContent = `${Math.round(zoomLevel * 100)}%`;
    if (focusedId) {
      for (const button of tracks.querySelectorAll('button')) if (button.dataset.clipId === focusedId || button.dataset.layerId === focusedId) { button.focus({ preventScroll: true }); break; }
    }
    if (focusedGroup) for (const button of tracks.querySelectorAll('[data-group-toggle]')) if (button.dataset.groupToggle === focusedGroup) { button.focus({ preventScroll: true }); break; }
    updateTime();
  }

  new ResizeObserver(() => {
    // Only width changes alter the scale; height/scrollbar updates must not reload every thumbnail.
    if (scroll.clientWidth === renderedWidth) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { if (scroll.clientWidth !== renderedWidth) render(); });
  }).observe(scroll);

  return {
    render,
    updateTime,
    zoom(delta) {
      zoomLevel = clamp(zoomLevel + delta, 1, 8);
      render();
      const head = labelWidth + ctx.getTime() * pixelsPerSecond;
      if (head < scroll.scrollLeft + labelWidth || head > scroll.scrollLeft + scroll.clientWidth) scroll.scrollLeft = Math.max(0, head - scroll.clientWidth / 2);
    },
    resetZoom() { zoomLevel = 1; scroll.scrollLeft = 0; render(); },
    timeAt(event) { return detailed ? secondsAt(event) : ctx.getTime(); },
  };
}
