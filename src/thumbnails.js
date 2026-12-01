import { sceneArtField, scenePortraitAt } from './model.js';
import { assetURL } from './media/source.js';
import { rosterAssetId } from './roster.js';
import { sceneryAssetId } from './scenery.js';
import { resolveReplayNightLayer } from './night.js';
import { resolvePortrait } from './portrait-layout.js';

export function layerThumbnailAssetId(project, layer, frame) {
  const clip = layer.clipId ? project.clips.find(item => item.id === layer.clipId) : frame.clip;
  const current = clip?.id === frame.clip?.id;
  if (layer.type === 'portrait' || layer.type === 'name') {
    const character = current ? frame.character : project.characters.find(item => item.id === clip?.characterId);
    if (layer.type === 'name') return character?.nameplateId || '';
    const expressionId = current ? frame.expressionId : clip?.expressionId;
    return resolvePortrait(character, expressionId).assetId;
  }
  if (layer.type !== 'image') return '';
  if (layer.replyPart === 'portrait') return clip?.reply?.portraitId || '';
  const artField = sceneArtField(layer);
  if (artField) {
    if (!clip) return '';
    const pictureAt = time => clip.sceneStyle === 'replay' && clip.sceneType === 'night'
      ? resolveReplayNightLayer(layer, clip, time)?.assetId : scenePortraitAt(clip, time);
    if (current) return pictureAt(frame.localTime) || '';
    // An inactive scene can contain several different portrait layers.
    for (const result of clip.results || []) {
      if (!result[artField]) continue;
      const assetId = pictureAt(result.at);
      if (assetId) return assetId;
    }
    return '';
  }
  const clipId = clip?.id || project.clips.at(-1)?.id || '';
  return layer.sceneryBase || layer.channelArt ? sceneryAssetId(project, layer, clipId) : rosterAssetId(project, layer, clipId);
}

const thumbnailState = new WeakMap();

export function createAssetThumbnail(asset, fallback, className = '') {
  const host = document.createElement('span');
  host.className = `asset-thumbnail ${className}`;
  host.setAttribute('aria-hidden', 'true');
  thumbnailState.set(host, { fallback, source: '' });
  host.append(fallback);
  updateAssetThumbnail(host, asset);
  return host;
}

export function updateAssetThumbnail(host, asset) {
  const state = thumbnailState.get(host);
  if (!state) return;
  let source = '';
  if (asset?.type === 'image') { try { source = assetURL(asset.src); } catch {} }
  if (source === state.source) return;
  state.source = source;
  state.image = null;
  state.fallback.hidden = false;
  host.replaceChildren(state.fallback);
  if (!source) return;
  const image = document.createElement('img');
  image.alt = ''; image.draggable = false; image.loading = 'lazy'; image.decoding = 'async';
  state.image = image;
  image.addEventListener('load', () => {
    if (state.image !== image) return;
    state.fallback.hidden = true; image.dataset.thumbnailReady = 'true';
  });
  image.addEventListener('error', () => {
    if (state.image !== image) return;
    state.fallback.hidden = false; delete image.dataset.thumbnailReady;
  });
  image.src = source;
  host.append(image);
}
