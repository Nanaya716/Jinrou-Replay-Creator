import { isSceneClip, makeClip, makeLayer } from '../model.js';
import { CHANNEL_NAMES, backdropCandidates, sceneryAssetId, sceneryAt } from '../scenery.js';
import { checkMediaFiles, readMediaFile } from '../local-files.js';
import { elements, action } from './dom.js';

function applyScenery(project, clipId, discussion, { marker, asset, baseLayerId }) {
  if (asset) {
    const existing = project.assets.find(item => item.type === 'image' && item.src === asset.src);
    if (!existing) project.assets.push(asset);
    marker.assetId = existing?.id || asset.id;
  }
  if (marker.assetId && !project.layers.some(layer => layer.sceneryBase)) {
    let base = project.layers.find(layer => layer.id === baseLayerId);
    if (!base) {
      base = Object.assign(makeLayer('image', '场景背景'), { x: 0, y: 0, w: project.width, h: project.height });
      project.layers.unshift(base);
    }
    base.sceneryBase = true;
  }
  const index = project.clips.findIndex(clip => clip.id === clipId);
  if (!discussion) {
    project.clips[index].scenery = marker;
    return;
  }
  const speaker = project.clips[index]?.characterId || project.characters[0]?.id || '';
  const clip = makeClip(speaker, '');
  if (!project.clips.some(item => !isSceneClip(item)) && !project.layers.some(layer => ['portrait', 'name', 'subtitle'].includes(layer.type))) {
    project.layers.push(makeLayer('portrait', '', project), makeLayer('name'), makeLayer('subtitle'));
  }
  clip.scenery = marker;
  project.clips.splice(index < 0 ? project.clips.length : index + 1, 0, clip);
  return clip.id;
}

async function importNightImage(project, source) {
  const response = await fetch('/' + source);
  if (!response.ok) throw new Error('内置神社夜景读取失败，请选择本地图片。');
  const file = new File([await response.blob()], '神社夜景.png', { type: 'image/png' });
  checkMediaFiles(project, [file]);
  return readMediaFile(file, 'image');
}

export function mountSceneryDialog(body, project, { clipId, discussion, nightImage }, { isCurrent, commit, notify, onCreated }) {
  const dialog = body.closest('dialog');
  const clip = project.clips.find(item => item.id === clipId);
  const fields = elements('div', 'scenery-fields');
  const field = (title, input) => {
    const label = elements('label');
    label.append(elements('span', '', title), input);
    fields.append(label);
    return label;
  };
  const name = Object.assign(elements('input'), {
    maxLength: 120, required: true, placeholder: '例如：观景室',
    value: discussion ? '夜间讨论' : clip.scenery?.name || '',
  });
  field('场景名', name);
  let channel;
  if (project.layers.some(layer => layer.channelArt)) {
    channel = elements('select', 's-input');
    channel.add(new Option('按场景名自动', ''));
    for (const [value, label] of Object.entries(CHANNEL_NAMES)) channel.add(new Option(label, value));
    channel.value = discussion ? '' : clip.scenery?.channel || '';
    field('频道外观', channel);
  }

  const nightOption = '__builtin_night__';
  const picture = elements('select', 's-input');
  picture.add(new Option(discussion ? '保持当前讨论背景' : '使用布景原图', ''));
  if (nightImage) picture.add(new Option('内置神社夜景', nightOption));
  for (const asset of project.assets) {
    if (asset.type === 'image') picture.add(new Option(asset.name, asset.id));
  }
  const current = sceneryAt(project, clipId);
  picture.value = discussion ? (nightImage ? nightOption : '') : current?.assetId || '';
  field('背景图片', picture);
  const existingBase = project.layers.find(layer => layer.sceneryBase);
  const inheritedBackground = discussion && existingBase ? sceneryAssetId(project, existingBase, clipId) : '';
  const candidates = backdropCandidates(project);
  const base = elements('select', 's-input');
  base.add(new Option('新建全画面底图', ''));
  for (const layer of candidates) base.add(new Option(layer.name, layer.id));
  base.value = candidates.find(layer => /背景|底图|底板|backdrop|background/i.test(layer.name))?.id || '';
  const baseField = field('将哪张图用作背景', base);
  const updateBase = () => { baseField.hidden = Boolean(existingBase) || !picture.value || !candidates.length; };
  updateBase();
  picture.onchange = updateBase;

  const file = Object.assign(elements('input'), { type: 'file', accept: 'image/*', hidden: true });
  const upload = action('从电脑选图…', false, () => file.click());
  const save = action(discussion ? '开始夜间讨论' : '应用', true, submit);
  const pendingAssets = new Map();
  const active = () => isCurrent() && dialog.open && fields.isConnected;
  let busy = false;
  function setBusy(value) {
    busy = value;
    save.disabled = value;
    upload.disabled = value;
  }
  file.onchange = async () => {
    const chosen = file.files[0];
    if (!chosen || busy) return;
    setBusy(true);
    try {
      checkMediaFiles(project, [chosen]);
      const asset = await readMediaFile(chosen, 'image');
      if (!active()) return;
      pendingAssets.set(asset.id, asset);
      picture.add(new Option(asset.name, asset.id));
      picture.value = asset.id;
      updateBase();
    } catch (error) {
      if (active()) notify(error.message);
    } finally {
      setBusy(false);
      file.value = '';
    }
  };

  async function submit() {
    if (busy || !active()) return;
    if (!name.value.trim()) {
      name.value = '';
      name.reportValidity();
      return;
    }
    setBusy(true);
    try {
      const asset = picture.value === nightOption ? await importNightImage(project, nightImage) : pendingAssets.get(picture.value);
      if (!active()) return;
      const marker = { name: name.value.trim() };
      if (channel?.value) marker.channel = channel.value;
      const background = picture.value || inheritedBackground;
      if (!asset && background) marker.assetId = background;
      let createdId;
      const accepted = commit(discussion ? '开始夜间讨论' : '设置场景起点', target => {
        createdId = applyScenery(target, clipId, discussion, { marker, asset, baseLayerId: base.value });
      });
      if (accepted) {
        dialog.close();
        if (createdId) onCreated(createdId);
      }
    } catch (error) {
      if (active()) notify(error.message);
    } finally {
      setBusy(false);
    }
  }
  const actions = elements('div', 'dialog-actions');
  if (!discussion && clip.scenery) actions.append(action('移除场景起点', false, () => {
    if (commit('移除场景起点', target => { delete target.clips.find(item => item.id === clipId).scenery; })) dialog.close();
  }));
  actions.append(action('取消', false, () => dialog.close()), save);
  name.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      save.click();
    }
  };
  const hint = discussion
    ? '新增普通发言并切换讨论场景；在「笔记」从该段更新记录。取消不会添加片段或素材。'
    : '背景持续到下一次换景。独立演出播放自己的画面。';
  body.append(fields, file, upload, elements('p', '', hint), actions);
  name.focus();
  name.select();
}
