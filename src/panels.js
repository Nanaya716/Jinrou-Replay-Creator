import { makeLayer, savePrefab, placePrefab, timeline, duration, clipDuration, frameAt, organizationGroups, createOrganizationGroup, moveToGroup, pruneOrganization, sceneArtField, sceneCopyField, snapshotSceneLayer, isSceneClip, isLockedStage } from './model.js';
import { ensureReplyLayers } from './replies.js';
import { layerGeometry, resolvedLayers } from './rendering/frame-layers.js';
import { assetURL } from './media/source.js';
import { fontOptions, fontFileInput, setLayerProperty } from './font-controls.js';
import { checkMediaFiles, mediaDuration, readMediaFile } from './local-files.js';
import { supportsVoteLayer, alignPortraitBottom, flowTemplateAssetIds } from './model.js';
import { ROSTER_STATES, rosterDefinition, rosterState, rosterAssetId, rosterAliveCount, setRosterCountImage, setRosterState } from './roster.js';
import { createAssetThumbnail, layerThumbnailAssetId } from './thumbnails.js';
import { supportsSlice } from './nine-slice.js';
import { geometryEdits, setLayerGeometry } from './layout.js';
import { createCharacterPanel } from './panels/characters.js';
import { createSpeechInspector } from './panels/speech.js';
import { checkInput, clock, createPanelControls, element, field, key, nameInput, note, selectInput, textInput } from './panels/controls.js';

const layerTypes = { image: '图片', video: '视频', audio: '音频', text: '文字', portrait: '角色立绘', name: '角色名牌', subtitle: '滚动字幕' };
const typeIcons = { image: 'image', video: 'film', audio: 'music', text: 'type', portrait: 'user', name: 'contact', subtitle: 'captions' };
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const round = n => Math.round(n * 1000) / 1000;
const shortText = (text, length = 22) => Array.from(text || '').slice(0, length).join('') || '空白发言';
function setMediaAsset(layer, assetId) {
  if (layer.assetId !== assetId && layer.audioEdit?.trim) delete layer.audioEdit.trim;
  layer.assetId = assetId;
}

export function createPanels(ctx) {
  let tab = 'layers';
  let addMenu = false;
  let modal = '';
  let modalNode = null;
  let prefabIds = [];
  let prefabName = '';
  let anchorId = '';
  let assetFilter = 'all';
  const selectedAssets = new Set();
  let assetSession = ctx.getSession?.();
  let sliceSession = ctx.getSession?.();
  const disabledSlices = new Map();
  const scrollPositions = new Map();
  const project = () => ctx.getProject();
  const selected = () => ctx.getSelection();
  const findLayer = (p, id) => p.layers.find(item => item.id === id);
  const findClip = (p, id) => p.clips.find(item => item.id === id);
  const lockedLayer = layer => layer.type !== 'audio' && isLockedStage(findClip(project(), layer.clipId));

  const controls = createPanelControls(ctx, render);
  const { icon, button, iconButton, numberInput, previewNumber, section, empty, assetSelect } = controls;
  const characters = createCharacterPanel(ctx, controls, render);
  const renderClipInspector = createSpeechInspector(ctx, controls, openCharacters);

  function openCharacters(id) {
    characters.select(id);
    modal = 'characters';
    addMenu = false;
    render();
  }

  function openSpeaker() {
    const p = project();
    openCharacters(frameAt(p, ctx.getTime()).character?.id || p.characters[0]?.id);
  }

  function layerThumbnail(layer, frame) {
    if (!['image', 'portrait', 'name'].includes(layer.type)) return icon(typeIcons[layer.type]);
    const assetId = layerThumbnailAssetId(project(), layer, frame);
    const thumb = createAssetThumbnail(project().assets.find(asset => asset.id === assetId), icon(typeIcons[layer.type]), 'p-layer-thumb');
    thumb.dataset.layerThumbnail = layer.id;
    return thumb;
  }

  function snapshot() {
    const roots = [ctx.left, ctx.right, modalNode].filter(Boolean);
    const active = document.activeElement;
    const focus = roots.some(root => root.contains(active)) && active?.dataset.pField ? {
      key: active.dataset.pField, start: active.selectionStart, end: active.selectionEnd,
      dirty: active.dataset.pDirty === '1', value: active.value,
    } : null;
    for (const root of roots) {
      for (const node of [root, ...root.querySelectorAll('[data-p-scroll]')]) {
        scrollPositions.set(node.dataset.pScroll || (root === ctx.left ? 'left-root' : root === ctx.right ? 'right-root' : 'modal-root'), [node.scrollTop, node.scrollLeft]);
      }
    }
    return { focus, scroll: scrollPositions };
  }

  function restore(state) {
    const roots = [ctx.left, ctx.right, modalNode].filter(Boolean);
    if (state.focus) {
      const target = roots.flatMap(root => [...root.querySelectorAll('[data-p-field]')]).find(node => node.dataset.pField === state.focus.key);
      if (target) {
        if (state.focus.dirty) { target.value = state.focus.value; target.dataset.pDirty = '1'; }
        target.focus({ preventScroll: true });
        if (state.focus.start != null && ['text', 'search', 'url', 'tel', 'password', 'textarea'].includes(target.type)) {
          target.setSelectionRange(state.focus.start, state.focus.end);
        }
      }
    }
    for (const root of roots) {
      for (const node of [root, ...root.querySelectorAll('[data-p-scroll]')]) {
        const name = node.dataset.pScroll || (root === ctx.left ? 'left-root' : root === ctx.right ? 'right-root' : 'modal-root');
        if (state.scroll.has(name)) [node.scrollTop, node.scrollLeft] = state.scroll.get(name);
      }
    }
  }

  function mutateLayer(id, label, mutate, write = ctx.commit) {
    if (lockedLayer(findLayer(project(), id) || {})) return false;
    return write(label, p => { const layer = findLayer(p, id); if (layer) mutate(layer, p); });
  }

  function addLayer(type, x, y) {
    if (type !== 'audio' && isLockedStage(frameAt(project(), ctx.getTime()).clip)) {
      ctx.notify?.('标准流程画面已固定，请选普通发言或自定义演出后添加。');
      return;
    }
    if (type === 'reply') {
      addMenu = false; tab = 'layers';
      let layers;
      if (ctx.commit('添加回复引用组件', p => { layers = ensureReplyLayers(p); }) !== false) ctx.select('layer', [layers.find(layer => layer.replyPart === 'body').id]);
      return;
    }
    const layer = makeLayer(type, '', project());
    const current = frameAt(project(), ctx.getTime()).clip;
    if (current?.presentation === 'standalone' && ['text', 'image', 'audio', 'video'].includes(type)) layer.clipId = current.id;
    if (Number.isFinite(x)) layer.x = clamp(round(x), -32768, 32768);
    if (Number.isFinite(y)) layer.y = clamp(round(y), -32768, 32768);
    addMenu = false;
    tab = 'layers';
    if (ctx.commit(`添加${layerTypes[type]}图层`, p => p.layers.push(layer)) !== false) ctx.select('layer', [layer.id]);
  }

  function layerSelection(id, event) {
    const ids = selected().type === 'layer' ? selected().ids : [];
    if (event.shiftKey && anchorId) {
      const groups = organizationGroups(project(), 'layers');
      const layers = [...project().layers].reverse();
      const assigned = new Set(groups.flatMap(group => group.members));
      const order = [...layers.filter(layer => !assigned.has(layer.id)), ...groups.flatMap(group => group.collapsed ? [] : layers.filter(layer => group.members.includes(layer.id)))].map(layer => layer.id);
      const a = order.indexOf(anchorId), b = order.indexOf(id);
      if (a >= 0 && b >= 0) { ctx.select('layer', order.slice(Math.min(a, b), Math.max(a, b) + 1)); return; }
    }
    anchorId = id;
    ctx.select('layer', event.ctrlKey || event.metaKey ? (ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id]) : [id]);
  }

  function reorderLayers(ids, direction) {
    if (project().layers.some(layer => ids.includes(layer.id) && lockedLayer(layer))) return;
    const chosen = new Set(ids);
    ctx.commit(direction > 0 ? '上移图层' : '下移图层', p => {
      if (Math.abs(direction) > 1) {
        const selected = p.layers.filter(layer => chosen.has(layer.id)), others = p.layers.filter(layer => !chosen.has(layer.id));
        p.layers = direction > 0 ? [...others, ...selected] : [...selected, ...others];
      } else if (direction > 0) {
        for (let i = p.layers.length - 2; i >= 0; i--) if (chosen.has(p.layers[i].id) && !chosen.has(p.layers[i + 1].id)) [p.layers[i], p.layers[i + 1]] = [p.layers[i + 1], p.layers[i]];
      } else {
        for (let i = 1; i < p.layers.length; i++) if (chosen.has(p.layers[i].id) && !chosen.has(p.layers[i - 1].id)) [p.layers[i], p.layers[i - 1]] = [p.layers[i - 1], p.layers[i]];
      }
    });
  }

  function deleteLayers(ids) {
    if (project().layers.some(layer => ids.includes(layer.id) && lockedLayer(layer))) return;
    ctx.commit('删除图层', p => { p.layers = p.layers.filter(layer => !ids.includes(layer.id)); pruneOrganization(p); });
    ctx.select('layer', []);
  }

  function showPrefab(ids) {
    if (project().layers.some(layer => ids.includes(layer.id) && lockedLayer(layer))) return;
    prefabIds = [...ids];
    prefabName = `画面组合 ${project().prefabs.length + 1}`;
    modal = 'prefab';
    render();
  }

  function groupControls(body, kind, ids) {
    const groups = organizationGroups(project(), kind);
    const controls = element('div', 'p-group-controls', [button(ids.length ? '将所选新建分组' : '新建分组', () => {
      ctx.commit('新建分组', p => { createOrganizationGroup(p, kind, ids); });
    }, 'folder')]);
    if (ids.length) {
      const memberships = groups.filter(group => group.members.some(id => ids.includes(id)));
      const current = groups.find(group => ids.every(id => group.members.includes(id)));
      const mixed = !current && memberships.length > 0;
      const move = selectInput([['', mixed ? '多个分组' : '未分组'], ...groups.map(group => [group.id, group.name])], current?.id || '', value => {
        ctx.commit('移动分组成员', p => moveToGroup(p, kind, ids, value));
      }, `${kind}-move-group`);
      if (mixed) move.children[0].disabled = true;
      controls.append(field(`移动所选 ${ids.length} 项`, move));
      if (mixed) controls.append(button('移出分组', () => ctx.commit('移出分组', p => moveToGroup(p, kind, ids)), 'folder'));
      if (memberships.some(group => group.collapsed)) controls.append(button('展开所选', () => ctx.commit('展开所选分组', p => {
        for (const group of organizationGroups(p, kind)) if (group.members.some(id => ids.includes(id))) group.collapsed = false;
      }), 'chevron-down'));
    }
    body.append(controls);
  }

  function groupDrag(node, kind, ids) {
    node.draggable = true;
    node.addEventListener('dragstart', event => {
      event.dataTransfer.setData(`application/x-jinrou-${kind}-members`, JSON.stringify(ids()));
      event.dataTransfer.effectAllowed = kind === 'assets' ? 'copyMove' : 'move';
    });
  }

  function groupDrop(node, kind, groupId = '') {
    const mime = `application/x-jinrou-${kind}-members`;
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
      ctx.commit('移动分组成员', p => moveToGroup(p, kind, ids, groupId));
    });
  }

  function organizedList(body, kind, items, makeRow, ids) {
    const groups = organizationGroups(project(), kind);
    const assigned = new Set(groups.flatMap(group => group.members));
    const listClass = kind === 'layers' ? 'p-layer-list' : 'p-asset-list';
    const free = items.filter(item => !assigned.has(item.id));
    const freeList = element('div', listClass);
    if (groups.length) {
      const label = element('div', 'p-ungrouped-label', '未分组 · 拖到这里移出分组');
      groupDrop(label, kind); body.append(label);
    }
    for (const item of free) freeList.append(makeRow(item));
    groupDrop(freeList, kind); body.append(freeList);
    for (const group of groups) {
      const chosen = group.members.some(id => ids.includes(id));
      const toggle = iconButton(`${group.collapsed ? '展开' : '收起'} ${group.name}`, () => ctx.commit('收起 / 展开分组', p => {
        const target = organizationGroups(p, kind).find(item => item.id === group.id);
        if (target) target.collapsed = !target.collapsed;
      }), group.collapsed ? 'chevron-right' : 'chevron-down');
      toggle.setAttribute('aria-expanded', String(!group.collapsed));
      key(toggle, `${kind}-group-toggle-${group.id}`);
      const rename = nameInput(group.name, value => ctx.commit('重命名分组', p => {
        organizationGroups(p, kind).find(item => item.id === group.id).name = value;
      }), `${kind}-group-${group.id}`);
      rename.setAttribute('aria-label', '分组名称');
      const count = button(String(group.members.length), () => {
        if (kind === 'layers') ctx.select('layer', [...group.members]);
        else { selectedAssets.clear(); for (const id of group.members) selectedAssets.add(id); render(); }
      }, '', 'p-group-count');
      count.title = `选择 ${group.name} 的全部成员`;
      count.setAttribute('aria-label', count.title);
      key(count, `${kind}-group-select-${group.id}`);
      const header = element('div', `p-group-header${chosen ? ' is-selected' : ''}`, [toggle, rename, count,
        iconButton(`解散分组 ${group.name}（保留内容）`, () => ctx.commit('解散分组', p => {
          p.organization[kind] = organizationGroups(p, kind).filter(item => item.id !== group.id);
        }), 'x'),
      ]);
      groupDrop(header, kind, group.id);
      const groupNode = element('div', 'p-organizer-group', header);
      groupNode.dataset.groupId = group.id;
      groupNode.dataset.groupKind = kind;
      if (!group.collapsed) {
        const members = items.filter(item => group.members.includes(item.id));
        const list = element('div', `${listClass} p-group-members`);
        for (const item of members) list.append(makeRow(item));
        if (!members.length) list.append(element('p', 'p-note', '可将内容拖到组名上，或选中后移到此分组。'));
        groupDrop(list, kind, group.id); groupNode.append(list);
      }
      body.append(groupNode);
    }
  }

  function renderLayers(body) {
    const p = project();
    const frame = frameAt(p, ctx.getTime());
    const ids = selected().type === 'layer' ? selected().ids : [];
    groupControls(body, 'layers', ids);
    if (!p.layers.length && !organizationGroups(p, 'layers').length) {
      body.append(empty('尚无图层', '导入素材，或直接添加立绘、名牌和字幕。', button('添加图层', addLayerMenu, 'plus', 'p-primary')));
      return;
    }
    if (isLockedStage(frame.clip)) body.append(note('本段使用流程专用画面。下方布景图层供讨论或自定义演出使用。'));
    organizedList(body, 'layers', [...p.layers].reverse().filter(layer => !lockedLayer(layer)), layer => {
      const row = element('div', `p-layer-row${ids.includes(layer.id) ? ' is-selected' : ''}${layer.hidden ? ' is-hidden' : ''}`);
      row.dataset.layerId = layer.id;
      const choose = button(layer.name || layerTypes[layer.type], event => layerSelection(layer.id, event), layerThumbnail(layer, frame), 'p-layer-choose');
      choose.setAttribute('aria-pressed', String(ids.includes(layer.id)));
      choose.title = `${layer.name} · ${layerTypes[layer.type]}${layer.clipId ? ' · 仅指定片段' : ''}`;
      row.append(choose, iconButton(layer.hidden ? `显示 ${layer.name}` : `隐藏 ${layer.name}`, () => mutateLayer(layer.id, '切换图层可见性', target => { target.hidden = !target.hidden; }), layer.hidden ? 'eye-off' : 'eye', 'p-layer-eye'));
      row.title = 'Ctrl / ⌘ 多选，Shift 连选；可拖到分组名称上';
      groupDrag(row, 'layers', () => ids.includes(layer.id) ? ids : [layer.id]);
      return row;
    }, ids);
    if (ids.length && !p.layers.some(layer => ids.includes(layer.id) && lockedLayer(layer))) {
      const actions = element('div', 'p-selection-actions', [
        button('存为预制体', () => showPrefab(ids), 'package'),
        iconButton('上移所选图层', () => reorderLayers(ids, 1), 'arrow-up'),
        iconButton('下移所选图层', () => reorderLayers(ids, -1), 'arrow-down'),
      ]);
      body.append(actions);
    }
  }

  function assetSource(asset) {
    try { return assetURL(asset.src); } catch { return ''; }
  }

  function selectedSceneId() {
    const selection = ctx.getSelection?.();
    const clip = selection?.type === 'clip' && project().clips.find(item => item.id === selection.ids[0]);
    if (isSceneClip(clip)) return clip.id;
    const current = frameAt(project(), ctx.getTime()).clip;
    return current?.presentation === 'standalone' ? current.id : '';
  }

  async function addAsset(assetId, x, y, clipId = selectedSceneId()) {
    const asset = project().assets.find(item => item.id === assetId);
    if (!asset) return;
    if (asset.type !== 'audio' && isLockedStage(findClip(project(), clipId))) {
      ctx.notify?.('标准流程画面已固定，请将画面素材添加到普通发言或自定义演出。');
      return;
    }
    const layer = makeLayer(asset.type, asset.name.replace(/\.[^.]+$/, ''));
    layer.assetId = asset.id;
    if (clipId) layer.clipId = clipId;
    const session = ctx.getSession?.();
    if (asset.type === 'image') {
      const image = new Image();
      try {
        image.src = assetSource(asset);
        await image.decode();
        const scale = Math.min(project().width / image.naturalWidth, project().height / image.naturalHeight, 1);
        layer.w = round(image.naturalWidth * scale); layer.h = round(image.naturalHeight * scale);
        layer.x = round((project().width - layer.w) / 2); layer.y = round((project().height - layer.h) / 2);
      } catch { ctx.notify('图片无法解码，已添加图层，可在属性中更换素材。'); }
    } else {
      layer.start = clipId ? 0 : round(ctx.getTime());
      const length = await mediaDuration(asset.type, assetSource(asset));
      if (Number.isFinite(length) && length > 0) layer.end = layer.start + Math.max(1/project().fps,length);
      if (asset.type === 'video') Object.assign(layer, { x: 0, y: 0, w: project().width, h: project().height });
    }
    if (Number.isFinite(x)) layer.x = clamp(round(x - layer.w / 2), -32768, 32768);
    if (Number.isFinite(y)) layer.y = clamp(round(y - layer.h / 2), -32768, 32768);
    if (session !== ctx.getSession?.() || !project().assets.some(item => item.id === assetId)) return;
    if (clipId && !project().clips.some(clip => clip.id === clipId)) return;
    const added = ctx.commit('添加素材到画布', p => {
      const titleIndex = clipId ? p.layers.findIndex(item => item.clipId === clipId && (item.sceneText || item.scenePortrait)) : -1;
      p.layers.splice(titleIndex < 0 ? p.layers.length : titleIndex, 0, layer);
    });
    if (added !== false && !clipId) ctx.select('layer', [layer.id]);
  }

  function chooseFiles() {
    const input = element('input');
    input.type = 'file'; input.multiple = true;
    input.accept = 'image/*,video/*,audio/*,.mp4,.webm,.mov,.m4v,.mp3,.wav,.ogg,.m4a,.flac';
    input.addEventListener('change', () => importFiles(input.files));
    input.click();
  }

  async function importFiles(files, replaceLayer) {
    if (replaceLayer && lockedLayer(findLayer(project(), replaceLayer.id) || replaceLayer)) return;
    const fileList = Array.from(files || []);
    if (!fileList.length) return;
    const session = ctx.getSession?.();
    try { checkMediaFiles(project(), fileList); }
    catch (error) { ctx.notify(error.message); return; }
    const results = await Promise.allSettled(fileList.map(file => readMediaFile(file, replaceLayer?.type)));
    const imported = results.filter(item => item.status === 'fulfilled').map(item => item.value);
    const failed = results.filter(item => item.status === 'rejected');
    if (session !== ctx.getSession?.()) { ctx.notify('工作区已切换，已取消本次素材导入。'); return; }
    if (imported.length) {
      if (replaceLayer) {
        if (ctx.commit('替换素材', p => {
          const layer = findLayer(p, replaceLayer.id);
          if (!layer || layer.type !== replaceLayer.type) throw new Error('所选图层已变更。');
          p.assets.push(imported[0]);
          if (layer.type === 'image' && layer.rosterCount) setRosterCountImage(p, layer, frameAt(p, ctx.getTime()).clip?.id || p.clips.at(-1)?.id || '', imported[0].id);
          else setMediaAsset(layer, imported[0].id);
        }) !== false) ctx.notify('已替换素材。');
        return;
      }
      tab = 'assets'; assetFilter = 'all';
      if (ctx.commit('导入本地素材', p => p.assets.push(...imported)) === false) return;
    }
    ctx.notify(`${imported.length ? `已导入 ${imported.length} 个素材，可点击 ＋ 添加到画布。` : ''}${failed.length ? ` ${failed.map(item => item.reason.message).join('；')}` : ''}`.trim());
    return imported.map(asset => asset.id);
  }

  function replacementPicker(layer) {
    const picker = element('input');
    picker.type = 'file'; picker.accept = layer.type + '/*'; picker.hidden = true;
    picker.addEventListener('change', () => importFiles(picker.files, layer));
    return picker;
  }

  function replaceFile(id) {
    const layer = findLayer(project(), id);
    if (layer && lockedLayer(layer)) return;
    if (layer && ['image', 'video', 'audio'].includes(layer.type) && layer.replyPart !== 'portrait' && !sceneArtField(layer) && !rosterDefinition(project(), layer)) replacementPicker(layer).click();
  }

  function deleteAsset(id) {
    const ids = Array.isArray(id) ? id : [id];
    const p = project();
    const uses = layer => ids.includes(layer.assetId) || layer.psdTextFrames?.some(frame => ids.includes(frame.assetId))
      || Object.values(layer.channelArt || {}).some(assetId => ids.includes(assetId))
      || (layer.type === 'image' && layer.rosterCount?.images?.some(image => ids.includes(image.assetId)))
      || ['alive', 'executed', 'killed'].some(state => ids.includes(rosterDefinition(p, layer)?.[state]));
    const used = p.layers.some(uses) || p.prefabs.some(prefab => prefab.layers.some(uses)) || p.characters.some(character => ids.includes(character.portraitId) || ids.includes(character.nameplateId) || character.expressions.some(expression => ids.includes(expression.assetId)));
    if (used || flowTemplateAssetIds(p).some(id => ids.includes(id)) || p.clips.some(clip => ids.includes(clip.reply?.portraitId) || ids.includes(clip.scenery?.assetId) || ids.includes(clip.opening?.background.assetId) ||
      clip.results?.some(result => ids.includes(result.assetId) || ids.includes(result.rightAssetId)) || clip.revealEntries?.some(row => ids.includes(row.portraitId)))) {
      ctx.notify('素材正在被图层、角色、演出或预制体使用，请先更换对应引用。'); return;
    }
    if (ctx.commit('移除素材', target => { target.assets = target.assets.filter(asset => !ids.includes(asset.id)); pruneOrganization(target); }) !== false) for (const id of ids) selectedAssets.delete(id);
  }

  function renderAssets(body) {
    if (assetSession !== ctx.getSession?.()) { selectedAssets.clear(); assetSession = ctx.getSession?.(); }
    body.append(button('导入本地素材', chooseFiles, 'upload', 'p-wide p-primary'));
    const ids = [...selectedAssets].filter(id => project().assets.some(asset => asset.id === id));
    groupControls(body, 'assets', ids);
    const filters = element('div', 'p-filter-row');
    for (const [id, label] of [['all', '全部'], ['image', '图片'], ['video', '视频'], ['audio', '音频']]) {
      const filter = button(label, () => { assetFilter = id; render(); }, '', `p-filter${assetFilter === id ? ' is-active' : ''}`);
      filter.setAttribute('aria-pressed', String(assetFilter === id));
      filters.append(filter);
    }
    body.append(filters);
    const assets = project().assets.filter(asset => assetFilter === 'all' || asset.type === assetFilter);
    if (!assets.length && !organizationGroups(project(), 'assets').length) {
      body.append(empty(project().assets.length ? '这个分类还没有素材' : '把素材拖到这里', '支持图片、视频和音频，可一次选择多个文件。导入素材会随工程保存。'));
      return;
    }
    organizedList(body, 'assets', assets, asset => {
      const thumb = createAssetThumbnail(asset, icon(typeIcons[asset.type], 24), 'p-asset-thumb');
      const title = element('strong', 'p-asset-name', asset.name); title.title = asset.name;
      const pick = checkInput(`选择 ${asset.name}`, ids.includes(asset.id), checked => {
        if (checked) selectedAssets.add(asset.id); else selectedAssets.delete(asset.id);
        render();
      }, `pick-asset-${asset.id}`);
      pick.classList.add('p-asset-pick');
      pick.children[0].setAttribute('aria-label', `选择 ${asset.name}`);
      const card = element('div', `p-asset-card${ids.includes(asset.id) ? ' is-selected' : ''}`, [pick, thumb, element('div', 'p-asset-copy', [title, element('span', 'p-meta', layerTypes[asset.type])]),
        iconButton(`将 ${asset.name} 添加到画布`, () => addAsset(asset.id), 'plus', 'p-asset-add'),
        iconButton(`移除 ${asset.name}`, () => deleteAsset(asset.id), 'x', 'p-asset-remove'),
      ]);
      card.dataset.assetId = asset.id;
      groupDrag(card, 'assets', () => ids.includes(asset.id) ? ids : [asset.id]);
      card.addEventListener('dragstart', event => {
        event.dataTransfer.setData('application/x-jinrou-asset', asset.id);
      });
      card.addEventListener('dblclick', event => { if (!event.target.closest('button, input, label')) addAsset(asset.id); });
      return card;
    }, ids);
  }

  function renderPrefabs(body) {
    const ids = selected().type === 'layer' ? selected().ids.filter(id => project().layers.some(layer => layer.id === id)) : [];
    const save = button('将所选图层存为预制体', () => showPrefab(ids), 'package', 'p-wide');
    save.disabled = !ids.length;
    body.append(save);
    if (!project().prefabs.length) {
      body.append(empty('没有预制体', '在「图层」中选中要一起保存的元素。'));
      return;
    }
    const list = element('div', 'p-prefab-list');
    list.setAttribute('aria-label', '预制体列表');
    for (const prefab of project().prefabs) {
      const place = () => {
        let layers = [];
        const current = frameAt(project(), ctx.getTime()).clip;
        if (isLockedStage(current)) { ctx.notify?.('标准流程画面已固定，请选普通发言或自定义演出后插入。'); return; }
        if (ctx.commit('插入预制体', p => {
          layers = placePrefab(p, prefab.id);
          if (current?.presentation === 'standalone') for (const layer of layers) layer.clipId = current.id;
        }) === false) return;
        tab = 'layers';
        ctx.select('layer', layers.map(layer => layer.id));
        ctx.notify('已插入独立副本。');
      };
      list.append(element('div', 'p-prefab-card', [
        element('div', 'p-prefab-copy', [element('strong', '', prefab.name), element('span', 'p-meta', `${prefab.layers.length} 个图层`)]),
        element('div', 'p-prefab-actions', [button('插入画布', place, 'plus'), iconButton(`删除预制体 ${prefab.name}`, () => ctx.commit('删除预制体', p => { p.prefabs = p.prefabs.filter(item => item.id !== prefab.id); }), 'trash-2')]),
      ]));
    }
    body.append(list);
  }

  function renderLeft() {
    ctx.left.classList.add('p-pane');
    ctx.left.setAttribute('aria-label', '制作资源面板');
    const tabs = element('div', 'p-tabs');
    tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', '制作资源分类');
    for (const [id, title] of [['layers', '图层'], ['assets', '素材'], ['prefabs', '预制体']]) {
      const node = button(title, () => switchTab(id), '', `p-tab${tab === id ? ' is-active' : ''}`);
      key(node, `tab-${id}`);
      node.setAttribute('role', 'tab'); node.setAttribute('aria-selected', String(tab === id));
      node.tabIndex = tab === id ? 0 : -1;
      node.id = `panel-tab-${id}`;
      node.addEventListener('keydown', event => {
        const order = ['layers', 'assets', 'prefabs'];
        let index = order.indexOf(id);
        if (event.key === 'ArrowRight') index = (index + 1) % order.length;
        else if (event.key === 'ArrowLeft') index = (index + order.length - 1) % order.length;
        else if (event.key === 'Home') index = 0;
        else if (event.key === 'End') index = order.length - 1;
        else return;
        event.preventDefault();
        event.stopPropagation();
        switchTab(order[index]);
        [...ctx.left.querySelectorAll('[data-p-field]')].find(item => item.dataset.pField === `tab-${order[index]}`)?.focus();
      });
      tabs.append(node);
    }
    const bar = element('div', 'p-panel-bar', [element('span', 'p-meta', tab === 'layers' ? `${project().layers.length} 个图层` : tab === 'assets' ? `${project().assets.length} 个素材` : `${project().prefabs.length} 个预制体`), element('div', 'p-panel-tools', [
      iconButton('管理角色', openCharacters, 'users'),
      iconButton('导入素材', chooseFiles, 'upload'),
      iconButton('添加图层', addLayerMenu, 'plus', 'p-add-layer'),
    ])]);
    const body = element('div', 'p-panel-body');
    body.dataset.pScroll = `left-${tab}`;
    body.setAttribute('role', 'tabpanel'); body.setAttribute('aria-labelledby', `panel-tab-${tab}`);
    if (tab === 'layers') renderLayers(body);
    else if (tab === 'assets') renderAssets(body);
    else renderPrefabs(body);
    ctx.left.replaceChildren(tabs, bar, body);
    if (addMenu) {
      const menu = element('div', 'p-add-menu'); menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', '添加图层类型');
      for (const [type, title] of Object.entries(layerTypes)) {
        if (type !== 'audio' && isLockedStage(frameAt(project(), ctx.getTime()).clip)) continue;
        const item = button(title, () => addLayer(type), typeIcons[type], 'p-menu-item'); item.setAttribute('role', 'menuitem'); menu.append(item);
      }
      if (!isLockedStage(frameAt(project(), ctx.getTime()).clip)) {
        const reply = button('回复引用卡', () => addLayer('reply'), 'type', 'p-menu-item');
        reply.setAttribute('role', 'menuitem'); menu.append(reply);
      }
      ctx.left.append(menu);
    }
  }

  function layerLocalTime(layer) {
    const span = layer.clipId ? timeline(project()).find(item => item.clip.id === layer.clipId) : null;
    return round(ctx.getTime() - (span?.start || 0) - (layer.start || 0));
  }

  function ensureLayerTime(layer) {
    const t = layerLocalTime(layer);
    const span = layer.clipId ? timeline(project()).find(item => item.clip.id === layer.clipId) : null;
    const end = layer.end ?? (span ? span.end - span.start : Infinity);
    if (t < 0 || t + (layer.start || 0) >= end) { ctx.notify('请先把播放头移到这个图层的有效时段内。'); return null; }
    return t;
  }

  function writeGeometry(layerId, property, value, write) {
    const layer = findLayer(project(), layerId);
    if (!layer || lockedLayer(layer)) return;
    const local = layer.keyframes?.length ? ensureLayerTime(layer) : layerLocalTime(layer);
    if (local == null) return;
    const geometry = { ...layerGeometry(layer, local), [property]: value };
    const edits = geometryEdits(project(), layerId, geometry, ctx.getTime());
    write(layer.keyframes?.length ? '调整位置关键帧' : '调整图层位置与尺寸', p => {
      for (const edit of edits) setLayerGeometry(findLayer(p, edit.id), edit.geometry, edit.local);
    });
  }

  function addKeyframe(layerId) {
    const layer = findLayer(project(), layerId);
    if (!layer) return;
    const time = ensureLayerTime(layer);
    if (time == null) return;
    if (layer.keyframes?.some(frame => Math.abs(frame.time - time) < 0.0005)) { ctx.notify('播放头处已有关键帧，直接修改位置或尺寸即可。'); return; }
    const geometry = layerGeometry(layer, time);
    mutateLayer(layerId, '添加位置关键帧', target => {
      target.keyframes ||= [];
      target.keyframes.push({ time, ...geometry });
      target.keyframes.sort((a, b) => a.time - b.time);
    });
  }

  function layerActions(ids) {
    const hidden = ids.every(id => findLayer(project(), id)?.hidden);
    return element('div', 'p-inspector-actions', [
      button('存为预制体', () => showPrefab(ids), 'package'),
      iconButton('上移图层', () => reorderLayers(ids, 1), 'arrow-up'),
      iconButton('下移图层', () => reorderLayers(ids, -1), 'arrow-down'),
      iconButton(hidden ? '显示所选图层' : '隐藏所选图层', () => ctx.commit('切换图层可见性', p => { for (const layer of p.layers) if (ids.includes(layer.id)) layer.hidden = !hidden; }), hidden ? 'eye-off' : 'eye'),
      iconButton('删除所选图层', () => deleteLayers(ids), 'trash-2', 'p-danger'),
    ]);
  }

  function renderLayerInspector(body, layers) {
    if (!layers.length) return;
    if (layers.some(lockedLayer)) {
      body.append(note('标准流程的黑底、文字位置和淡入淡出已固定。'), button('编辑流程内容', () => ctx.editSegment?.(), 'edit'));
      return;
    }
    body.append(layerActions(layers.map(layer => layer.id)));
    if (layers.length > 1) {
      body.append(element('div', 'p-multi-info', [icon('layers', 30), element('strong', '', `已选择 ${layers.length} 个图层`), note('可一起移动、调整顺序、隐藏，或保存成可反复使用的预制体。')]));
      const frame = frameAt(project(), ctx.getTime());
      for (const layer of layers) {
        const choice = button(layer.name, () => ctx.select('layer', [layer.id]), layerThumbnail(layer, frame), 'p-multi-item');
        body.append(choice);
      }
      return;
    }
    const layer = layers[0], id = layer.id;
    const update = (property, value, label = '编辑图层属性') => mutateLayer(id, label, target => setLayerProperty(target, property, value));
    const layerNumber = (key, value, options, set, label = '编辑图层属性') =>
      previewNumber(value, (n, write) => mutateLayer(id, label, target => set(target, n), write), `layer-${id}-${key}`, options);
    body.append(field('图层名称', nameInput(layer.name, value => update('name', value), `layer-${id}-name`)));
    if (layer.replyPart) body.append(button('编辑本段回复', () => ctx.editSegment?.(layer), 'edit'), note('跟随当前发言的回复；无回复时整张卡片隐藏。'));
    const roster = rosterDefinition(project(), layer);
    if (roster) {
      const currentClipId = frameAt(project(), ctx.getTime()).clip?.id || project().clips.at(-1)?.id || '';
      body.append(note('玩家头像按发言状态切换；三张图片在这里独立配置。'));
      for (const [state, label] of ROSTER_STATES) body.append(field(`${label}头像`, assetSelect(roster[state], value => mutateLayer(id, '更换玩家头像', target => {
        target.roster ||= structuredClone(rosterDefinition(project(), target));
        target.roster[state] = value;
        if (target.roster.initial === state) target.assetId = value || target.roster.alive || '';
      }), `layer-${id}-roster-${state}`, ['image'], state === 'alive' ? '未选择' : '使用生存头像')));
      const currentState = rosterState(project(), layer, currentClipId), explicit = roster.changes.find(item => item.clipId === currentClipId)?.state;
      const states = key(element('div', 'p-roster-states'), `layer-${id}-roster-state`);
      states.setAttribute('role', 'group'); states.setAttribute('aria-label', currentClipId ? '本段状态' : '初始状态');
      for (const [state, label] of ROSTER_STATES) {
        const choice = button(label, () => {
          if ((currentClipId ? explicit : currentState) === state) return;
          mutateLayer(id, '修改玩家状态', (target, p) => setRosterState(p, target, currentClipId, state));
        });
        choice.dataset.rosterState = state; choice.setAttribute('aria-pressed', String(state === currentState)); states.append(choice);
      }
      body.append(element('div', 'p-field', [element('span', 'p-label', currentClipId ? '从本段开始的状态' : '初始状态'), states]));
      if (currentClipId && explicit) body.append(button('取消本段状态修改', () => mutateLayer(id, '取消本段状态修改', (target, p) => setRosterState(p, target, currentClipId, ''))));
    } else if (sceneArtField(layer)) {
      body.append(button('编辑各幕配图', () => {
        if (frameAt(project(), ctx.getTime()).clip?.id !== layer.clipId) ctx.previewClip(layer.clipId);
        ctx.editSegment?.();
      }, 'image'));
    } else if (['image', 'video', 'audio'].includes(layer.type) && layer.replyPart !== 'portrait') {
      const countImage = layer.type === 'image' && layer.rosterCount;
      const clipId = frameAt(project(), ctx.getTime()).clip?.id || project().clips.at(-1)?.id || '';
      body.append(field(countImage ? `${rosterAliveCount(project(), clipId, layer.rosterCount.initial)} 人图片` : '素材', assetSelect(countImage ? rosterAssetId(project(), layer, clipId) : layer.assetId, value => {
        if (countImage) mutateLayer(id, '更换人数图片', (target, p) => setRosterCountImage(p, target, clipId, value));
        else mutateLayer(id, '更换素材', target => setMediaAsset(target, value));
      }, `layer-${id}-asset`, [layer.type], '请选择素材')));
      if (countImage) body.append(note('只替换当前人数的图片；完整人数配置在「玩家 → 按人数换图片」。未配置的人数不显示。'));
      const picker = replacementPicker(layer);
      body.append(button('从电脑替换…', () => picker.click(), 'folder', 'p-replace'), picker);
    }
    if (['portrait', 'name'].includes(layer.type)) body.append(button('编辑角色图片…', openSpeaker, 'portrait', 'p-replace'));
    const geometry = layerGeometry(layer, layerLocalTime(layer));
    const geometryFields = element('div', 'p-grid-2');
    for (const [property, label] of [['x', 'X'], ['y', 'Y'], ['w', '宽度'], ['h', '高度']]) {
      geometryFields.append(field(label, previewNumber(geometry[property], (value, write) => writeGeometry(id, property, value, write), `layer-${id}-${property}`, { min: ['w', 'h'].includes(property) ? 1 : -32768 })));
    }
    const alignBottom = (layer.type === 'portrait' || layer.type === 'image' && !roster && !layer.rosterCount) &&
      button('贴到画面底边', () => {
        const visible = resolvedLayers(project(), ctx.getTime()).find(item => item.id === id);
        if (!visible?.assetId) { ctx.notify('先将播放头移到这张图片出现的时刻。'); return; }
        mutateLayer(id, '贴到画面底边', (target, p) => alignPortraitBottom(p, target, visible));
      }, 'move', 'p-wide');
    body.append(section('位置与尺寸', [geometryFields, alignBottom, layer.keyframes?.length ? note('拖动数值会调整播放头处的关键帧。此处没有关键帧时会新增一帧。') : note('位置和尺寸以像素计。左右拖动可调整，单击可输入。')], 'layer-geometry'));
    if (supportsSlice(project(), layer)) {
      const controls = [checkInput('保留边角，拉伸中间', !!layer.slice, value => mutateLayer(id, '切换九宫格拉伸', target => {
        if (value) {
          const saved = disabledSlices.get(id);
          target.slice = { ...(saved?.assetId === target.assetId ? saved.slice : { left: 64, top: 64, right: 64, bottom: 64 }) };
        }
        else { disabledSlices.set(id, { assetId: target.assetId, slice: { ...target.slice } }); delete target.slice; }
      }), `layer-${id}-slice-enabled`)];
      if (layer.slice) {
        const insets = element('div', 'p-grid-2');
        for (const [property, label] of [['top', '上'], ['bottom', '下'], ['left', '左'], ['right', '右']]) {
          const input = layerNumber('slice-' + property, layer.slice[property], { min: 0, max: 8192 }, (target, value) => {
            const slice = { ...layer.slice, [property]: Math.round(value) };
            if (!['left', 'top', 'right', 'bottom'].some(key => slice[key] > 0)) {
              ctx.notify('至少保留一侧边角；无需保留时请关闭九宫格拉伸。');
              return;
            }
            target.slice = slice;
          }, '调整九宫格边距');
          if (['left', 'top', 'right', 'bottom'].every(key => key === property || !layer.slice[key])) input.dataset.scrubMin = '1';
          insets.append(field(`${label} / 像素`, input));
        }
        controls.push(insets, field('边框厚度 / %', layerNumber('slice-scale', (layer.slice.scale ?? 1) * 100, { min: 5, max: 400, step: 0.5 }, (target, value) => { target.slice.scale = value / 100; }, '调整边框厚度')), note('边距按裁剪后素材的原图像素计算。拖右侧或底边控制点可单独调整宽、高。笔记底板会同步调整标题和正文的边界，字号保持不变。'));
      }
      body.append(section('九宫格拉伸', controls, 'layer-slice'));
    }

    if (layer.audioEdit?.throughNight || layer.audioEdit?.stopAtDaybreak) {
      body.append(section('播放时段', [button('编辑 BGM', () => ctx.editAudio?.('bgm', id), 'edit')], 'layer-timing'));
    } else {
      const timing = element('div', 'p-grid-2');
      const scopeOptions = [['', '整段工程'], ...project().clips.flatMap((clip, index) => layer.type !== 'audio' && isLockedStage(clip) ? [] : [[clip.id, `${String(index + 1).padStart(2, '0')} · ${shortText(isSceneClip(clip) ? clip.title || '自定义演出' : clip.text, 16)}`]])];
      const start = layerNumber('start', layer.start ?? 0, { min: 0, max: 43199.9, step: 0.1 }, (target, value) => {
        target.start = value;
        if (layer.end != null) target.end = layer.end <= value ? round(value + 0.1) : layer.end;
      }, '编辑图层开始时间');
      const end = layerNumber('end', layer.end, { min: 0, max: 43200, step: 0.1, optional: true }, (target, value) => {
        if (value == null) delete target.end;
        else if (value > (target.start || 0)) target.end = value;
        else throw new Error('结束时间需要晚于开始时间。');
      }, '编辑图层结束时间');
      end.dataset.scrubMin = String((Math.floor((layer.start || 0) * 10) + 1) / 10);
      end.placeholder = '自动';
      if (layer.end == null) end.dataset.scrubStart = String(layer.clipId ? clipDuration(findClip(project(), layer.clipId)) : duration(project()));
      timing.append(field('开始 / 秒', start), field('结束 / 秒', end));
      body.append(section('显示时段', [field('作用范围', selectInput(scopeOptions, layer.clipId || '', value => mutateLayer(id, '编辑图层作用范围', (target,p) => {
        const dest = p.clips.find(c => c.id === value);
        const needsSnapshot = target.nightPart ? dest?.sceneStyle !== 'replay' || dest.sceneType !== 'night'
          : ['votePrompt', 'voteTable', 'voteBlackout'].includes(target.sceneText) ? !supportsVoteLayer(dest, target.sceneText)
          : (target.sceneBackground || target.scenePortrait) ? dest?.presentation !== 'standalone' : target.sceneText && !isSceneClip(dest);
        if (needsSnapshot) {
          const frame = frameAt(p, ctx.getTime());
          snapshotSceneLayer(target, p.clips.find(c => c.id === target.clipId), frame.clip?.id === target.clipId ? frame.localTime : Infinity);
        }
        if (value) target.clipId = value; else delete target.clipId;
        target.start = 0; delete target.end;
      }), `layer-${id}-scope`)), timing,
        note(layer.clipId ? '从片段开头计时。结束留空时跟随片段结束。' : '从工程开头计时。结束留空时跟随工程结束。')], 'layer-timing'));
    }

    if (layer.type !== 'audio') {
      const appearance = [field('不透明度 / %', layerNumber('opacity', (layer.opacity ?? 1) * 100, { min: 0, max: 100 }, (target, value) => { target.opacity = value / 100; }))];
      if (['image', 'video', 'portrait', 'name'].includes(layer.type)) {
        const crop = element('div', 'p-grid-2');
        for (const [property, label, opposite] of [['left', '左 / %', 'right'], ['right', '右 / %', 'left'], ['top', '上 / %', 'bottom'], ['bottom', '下 / %', 'top']]) {
          crop.append(field(label, layerNumber('crop-' + property, layer.crop?.[property] ?? 0, { min: 0, max: 99 - (layer.crop?.[opposite] || 0), step: 0.5 }, (target, value) => {
            target.crop = { left: 0, right: 0, top: 0, bottom: 0, ...layer.crop, [property]: value };
          }, '裁剪素材')));
        }
        appearance.push(element('div', 'p-sub-label', '素材裁剪'), crop, note('按素材原图百分比裁剪，保留部分会填满图层尺寸。'));
      }
      if (layer.type === 'video') appearance.push(field('抠绿强度 / %', layerNumber('chroma', (layer.chromaKey ?? 0) * 100, { min: 0, max: 100 }, (target, value) => { target.chromaKey = value / 100; })), note('0 为关闭。提高强度会去掉更多绿色，适合绿幕素材。'));
      body.append(section('外观', appearance, 'layer-appearance'));
    }
    if (['video', 'audio'].includes(layer.type)) body.append(section('声音', [field('音量 / %', numberInput((layer.volume ?? 1) * 100, value => update('volume', value / 100), `layer-${id}-volume`, { min: 0, max: 100 }))], 'layer-sound'));
    if (['text', 'name', 'subtitle'].includes(layer.type)) {
      const textStyle = [];
      if (sceneCopyField(layer)) textStyle.push(button('编辑这段演出', () => { if (frameAt(project(), ctx.getTime()).clip?.id !== layer.clipId) ctx.previewClip(layer.clipId); ctx.editSegment?.(); }, 'edit'));
      else if (layer.replyText) textStyle.push(button('编辑本段回复', () => ctx.editSegment?.(layer), 'edit'), note('跟随当前发言的回复；无回复时整张卡片隐藏。'));
      else if (layer.type === 'text' && !layer.replyPart) textStyle.push(field('文字内容', textInput(layer.text, value => update('text', value), `layer-${id}-text`, true)));
      const color = key(element('input', 'p-color'), `layer-${id}-color`); color.type = 'color'; color.value = /^#[a-f\d]{6}$/i.test(layer.color) ? layer.color : '#f4f1ed';
      color.addEventListener('input', () => update('color', color.value));
      textStyle.push(field('字体', selectInput(fontOptions(project(), layer), layer.psdFontName ? 'psd-source' : layer.fontFamily || 'sans', value => update('fontFamily', value), `layer-${id}-fontFamily`)));
      if (ctx.importFont) {
        const picker = fontFileInput(ctx, id);
        textStyle.push(button('导入字体…', () => picker.click(), 'upload', 'p-import-font'), picker);
      }
      if (layer.type === 'subtitle') textStyle.push(
        field('字幕出现', selectInput([['wipe', '连续蒙版（逐行）'], ['typewriter', '逐字出现（旧版）']], layer.subtitleReveal || 'typewriter', value => update('subtitleReveal', value), `layer-${id}-subtitleReveal`)),
        note(layer.clipId ? '字体、字号与出现方式应用于指定发言的台词。' : '字体、字号与出现方式应用于此台词图层承载的全部发言。'));
      textStyle.push(
        element('div', 'p-grid-2', [field('字号', layerNumber('fontSize', layer.fontSize ?? 40, { min: 6, max: 600 }, (target, value) => {
          setLayerProperty(target, 'fontSize', value);
          if (layer.fontSize === value && layer.psdTextFrames) target.psdTextFrames = layer.psdTextFrames;
        })), field('文字颜色', color)]),
        field('对齐', selectInput([['left', '左对齐'], ['center', '居中'], ['right', '右对齐']], layer.textAlign || 'left', value => update('textAlign', value), `layer-${id}-align`)),
        element('div', 'p-check-row', [checkInput('粗体', Number(layer.fontWeight || 400) >= 600, value => update('fontWeight', value ? '700' : '400'), `layer-${id}-bold`), checkInput('斜体', layer.fontStyle === 'italic', value => update('fontStyle', value ? 'italic' : 'normal'), `layer-${id}-italic`)]),
        field('背景色', textInput(layer.background || '', (value, input) => {
          if (!value || CSS.supports('color', value)) { input.setCustomValidity(''); mutateLayer(id, '编辑文字背景', target => { if (value) target.background = value; else delete target.background; }); }
          else { input.dataset.pDirty = '1'; input.setCustomValidity('请输入有效 CSS 颜色，如 #24232b 或 transparent。'); }
        }, `layer-${id}-background`)), note('背景可留空；支持 #24232b、transparent、rgba(0,0,0,0.5)。'));
      body.append(section('文字样式', textStyle, 'layer-text'));
    }
    if (layer.type !== 'audio') {
      const keys = [...(layer.keyframes || [])].sort((a, b) => a.time - b.time);
      const keyList = element('div', 'p-key-list');
      const span = layer.clipId ? timeline(project()).find(item => item.clip.id === layer.clipId) : null;
      for (const frame of keys) {
        const absolute = (span?.start || 0) + (layer.start || 0) + frame.time;
        keyList.append(element('div', `p-key-row${Math.abs(layerLocalTime(layer) - frame.time) < 0.02 ? ' is-active' : ''}`, [
          button(`${clock(frame.time)}   ${Math.round(frame.x)}, ${Math.round(frame.y)}`, () => ctx.seek(absolute), 'diamond', 'p-key-choose'),
          iconButton(`删除 ${clock(frame.time)} 关键帧`, () => mutateLayer(id, '删除位置关键帧', target => { target.keyframes = target.keyframes.filter(item => item.time !== frame.time); }), 'x'),
        ]));
      }
      body.append(section('位置关键帧', [button('在播放头处添加', () => addKeyframe(id), 'diamond', 'p-wide'), keyList, note(`关键帧时间从图层开始计；帧间匀速插值，最后一帧后保持。${keys.length ? '点击时间定位，再修改上方位置或尺寸。' : '尚无关键帧时，位置和尺寸为整段固定值。'}`)], 'layer-keyframes'));
    }
  }

  function renderRight() {
    ctx.right.classList.add('p-pane'); ctx.right.setAttribute('aria-label', '属性检查器');
    const selection = selected();
    const layers = selection.type === 'layer' ? selection.ids.map(id => findLayer(project(), id)).filter(Boolean) : [];
    const clip = selection.type === 'clip' ? findClip(project(), selection.ids[0]) : null;
    const header = element('div', 'p-inspector-heading', [element('strong', '', '属性'), element('span', 'p-meta', clip ? '发言' : layers.length > 1 ? `${layers.length} 个图层` : layers[0] ? layerTypes[layers[0].type] : '未选择')]);
    const body = element('div', 'p-panel-body p-inspector-body'); body.dataset.pScroll = `inspector-${clip ? `clip-${clip.id}` : layers.map(layer => layer.id).join('-') || 'empty'}`;
    if (isSceneClip(clip)) body.append(button('编辑这段演出', () => ctx.editSegment?.(), 'edit'));
    else if (clip) renderClipInspector(body, clip);
    else if (layers.length) renderLayerInspector(body, layers);
    else body.append(empty('尚未选择图层或发言', '选择画布上的图层可调整画面。选择时间线中的发言可编辑台词、停顿和表情。', button('管理角色', openCharacters, 'users')));
    ctx.right.replaceChildren(header, body);
  }

  function prefabContent() {
    const input = textInput(prefabName, value => { prefabName = value; }, 'prefab-name'); input.maxLength = 80;
    const save = () => {
      const name = prefabName.trim();
      if (!name) { input.setCustomValidity('请给预制体起一个名字。'); input.reportValidity(); return; }
      const ids = prefabIds.filter(id => project().layers.some(layer => layer.id === id));
      if (!ids.length) { ctx.notify('所选图层已经不存在。'); return; }
      if (ctx.commit('保存画面预制体', p => {
        const frame = frameAt(p, ctx.getTime());
        savePrefab(p, ids, name, frame.clip?.id || '', frame.localTime);
      }) === false) return;
      modal = ''; tab = 'prefabs'; render();
      ctx.notify(`已保存「${name}」。`);
    };
    input.addEventListener('input', () => input.setCustomValidity(''));
    input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save(); } });
    return element('div', 'p-prefab-dialog-body', [field('预制体名称', input), note(`保存 ${prefabIds.length} 个所选图层，保留位置、样式、裁剪与关键帧。插入时生成独立副本。`), button('保存预制体', save, 'package', 'p-primary p-wide')]);
  }

  function renderModal() {
    if (!modal) { modalNode?.remove(); modalNode = null; return; }
    if (!modalNode) {
      modalNode = element('dialog', 'p-dialog');
      modalNode.addEventListener('cancel', event => { event.preventDefault(); modal = ''; render(); });
      document.body.append(modalNode);
    }
    modalNode.className = `p-dialog p-dialog-${modal}`;
    modalNode.setAttribute('aria-label', modal === 'characters' ? '角色与表情管理' : '保存画面预制体');
    modalNode.replaceChildren(element('div', 'p-dialog-header', [element('h2', '', modal === 'characters' ? '角色与表情' : '保存预制体'), iconButton('关闭窗口', () => { modal = ''; render(); }, 'x')]), modal === 'characters' ? characters.content() : prefabContent());
    if (!modalNode.open) modalNode.showModal();
  }

  function render() {
    if (sliceSession !== ctx.getSession?.()) { disabledSlices.clear(); sliceSession = ctx.getSession?.(); }
    const showPanels = ctx.isLayout?.() !== false;
    if (!showPanels && !modal && !modalNode) return;
    const state = snapshot();
    if (showPanels) { renderLeft(); renderRight(); }
    renderModal(); restore(state);
  }

  function switchTab(value) {
    const aliases = { 图层: 'layers', 素材: 'assets', 预制体: 'prefabs' };
    const next = aliases[value] || value;
    if (!['layers', 'assets', 'prefabs'].includes(next)) return;
    tab = next; addMenu = false; render();
  }

  function addLayerMenu() { tab = 'layers'; addMenu = !addMenu; render(); }

  function groupingItems(kind, ids) {
    const groups = organizationGroups(project(), kind);
    const containing = groups.filter(group => group.members.some(id => ids.includes(id)));
    return [
      { label: '将所选新建分组', glyph: 'folder', action: () => ctx.commit('新建分组', p => { createOrganizationGroup(p, kind, ids); }) },
      ...groups.map(group => ({ label: `移到「${group.name}」`, glyph: 'folder', action: () => ctx.commit('移动分组成员', p => moveToGroup(p, kind, ids, group.id)) })),
      { label: '移出分组', glyph: 'folder', disabled: !containing.length, action: () => ctx.commit('移出分组', p => moveToGroup(p, kind, ids)) },
      ...(containing.length ? [{ label: '收起所在分组', glyph: 'chevron-right', action: () => ctx.commit('收起分组', p => {
        for (const group of organizationGroups(p, kind)) if (group.members.some(id => ids.includes(id))) group.collapsed = true;
      }) }] : []),
    ];
  }

  function layerContextItems(ids) {
    const layers = project().layers.filter(layer => ids.includes(layer.id));
    if (layers.some(lockedLayer)) return [{ label: '编辑流程内容', glyph: 'edit', action: () => ctx.editSegment?.() }];
    const layer = layers.length === 1 ? layers[0] : null;
    const hidden = layers.every(layer => layer.hidden);
    return [
      ...(layer && ['image', 'video', 'audio'].includes(layer.type) && layer.replyPart !== 'portrait' && !sceneArtField(layer) && !rosterDefinition(project(), layer) ? [{ label: '从电脑替换…', glyph: 'folder', action: () => replaceFile(layer.id) }] : []),
      ...(['portrait', 'name'].includes(layer?.type) ? [{ label: '编辑角色图片…', glyph: 'portrait', action: openSpeaker }] : []),
      { label: hidden ? '显示所选图层' : '隐藏所选图层', glyph: hidden ? 'eye' : 'eye-off', action: () => ctx.commit('切换图层可见性', p => { for (const layer of p.layers) if (ids.includes(layer.id)) layer.hidden = !hidden; }) },
      { label: '调整叠放顺序', glyph: 'layers', children: [
        { label: '上移一层', glyph: 'arrow-up', action: () => reorderLayers(ids, 1) },
        { label: '下移一层', glyph: 'arrow-down', action: () => reorderLayers(ids, -1) },
        { label: '置于顶层', glyph: 'arrow-up', action: () => reorderLayers(ids, 2) },
        { label: '置于底层', glyph: 'arrow-down', action: () => reorderLayers(ids, -2) },
      ] },
      { label: '分组', glyph: 'folder', children: groupingItems('layers', ids) },
      { label: '存为画面预制体…', glyph: 'package', action: () => showPrefab(ids) },
    ];
  }

  function assetContextItems(id, clipId) {
    if (assetSession !== ctx.getSession?.()) { selectedAssets.clear(); assetSession = ctx.getSession?.(); }
    if (!selectedAssets.has(id)) { selectedAssets.clear(); selectedAssets.add(id); }
    const ids = [...selectedAssets].filter(id => project().assets.some(asset => asset.id === id));
    render();
    const selection = selected();
    const layer = selection.type === 'layer' && selection.ids.length === 1 && findLayer(project(), selection.ids[0]);
    const asset = ids.length === 1 && project().assets.find(asset => asset.id === id);
    const canReplace = layer && !lockedLayer(layer) && asset && layer.type === asset.type && layer.replyPart !== 'portrait' && !sceneArtField(layer) && !rosterDefinition(project(), layer);
    const add = async clipId => {
      const session = ctx.getSession?.();
      for (const assetId of ids) { if (session !== ctx.getSession?.()) break; await addAsset(assetId, undefined, undefined, clipId); }
    };
    return { ids, items: [
      { label: '添加为全局图层', glyph: 'plus', action: () => add('') },
      { label: '添加到当前片段', glyph: 'clip', disabled: !clipId || isLockedStage(findClip(project(), clipId)) && ids.some(id => project().assets.find(asset => asset.id === id)?.type !== 'audio'), action: () => add(clipId) },
      ...(canReplace ? [{ label: `替换图层「${layer.name}」`, glyph: 'image', action: () => mutateLayer(layer.id, '替换素材', (target, p) => {
        if (target.type === 'image' && target.rosterCount) setRosterCountImage(p, target, clipId, asset.id);
        else setMediaAsset(target, asset.id);
      }) }] : []),
      null,
      { label: '分组', glyph: 'folder', children: groupingItems('assets', ids) },
      { label: '删除所选素材', glyph: 'trash', danger: true, action: () => deleteAsset(ids) },
    ] };
  }

  function groupContextItems(kind, id) {
    const group = organizationGroups(project(), kind).find(group => group.id === id);
    if (!group) return [];
    return [
      { label: group.collapsed ? '展开分组' : '收起分组', glyph: group.collapsed ? 'chevron-down' : 'chevron-right', action: () => ctx.commit('收起 / 展开分组', p => {
        const target = organizationGroups(p, kind).find(group => group.id === id);
        if (target) target.collapsed = !target.collapsed;
      }) },
      { label: '选择全部成员', glyph: 'check', disabled: !group.members.length, action: () => {
        if (kind === 'layers') ctx.select('layer', [...group.members]);
        else { selectedAssets.clear(); for (const id of group.members) selectedAssets.add(id); render(); }
      } },
      { label: '重命名分组…', glyph: 'edit', action: () => {
        switchTab(kind);
        const field = [...ctx.left.querySelectorAll('[data-p-field]')].find(node => node.dataset.pField === `${kind}-group-${id}`);
        field?.focus({ preventScroll: true }); field?.select();
      } },
      null,
      { label: '解散分组（保留内容）', glyph: 'folder', action: () => ctx.commit('解散分组', p => { p.organization[kind] = organizationGroups(p, kind).filter(group => group.id !== id); }) },
    ];
  }

  ctx.left.addEventListener('dragover', event => {
    if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; ctx.left.classList.add('p-file-drop-active'); }
  });
  ctx.left.addEventListener('dragleave', event => { if (!ctx.left.contains(event.relatedTarget)) ctx.left.classList.remove('p-file-drop-active'); });
  ctx.left.addEventListener('drop', event => { if (event.dataTransfer?.files.length) { event.preventDefault(); ctx.left.classList.remove('p-file-drop-active'); importFiles(event.dataTransfer.files); } });
  document.addEventListener('pointerdown', event => {
    if (addMenu && !event.target.closest('.p-add-menu, .p-add-layer')) { addMenu = false; render(); }
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && addMenu) { addMenu = false; render(); } });
  return { render, importFiles, switchTab, openCharacters, addLayerMenu, addAsset, selectedSceneId,
    addLayer, chooseFiles, layerContextItems, assetContextItems, groupContextItems };
}
