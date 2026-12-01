import {
  clipDuration, duration, frameAt, isLockedStage, isSceneClip, replyTextAt,
  resolvedStageLayers, scenePortraitAt, sceneTextAt, timeline,
} from '../model.js';
import { resolvedAudioCaptions } from '../audio.js';
import { resolveReplayNightLayer } from '../night.js';
import { noteState } from '../notes.js';
import { portraitGeometry, portraitSpaceCenter, resolvePortrait } from '../portrait-layout.js';
import { replyFade } from '../replies.js';
import { PSD_ROSTER_FIELDS, VILLAGE_ROSTER_FIELDS, rosterAssetId, rosterCountText } from '../roster.js';
import { sceneryAssetId, sceneryAt } from '../scenery.js';
import { voteFade, votePhase } from '../vote.js';

export function layerGeometry(layer, time) {
  const base = { x: layer.x ?? 0, y: layer.y ?? 0, w: layer.w ?? 100, h: layer.h ?? 100 };
  const keys = [...(layer.keyframes || [])].sort((a, b) => a.time - b.time);
  if (!keys.length) return base;
  const samples = keys[0].time > 0 ? [{ time: 0, ...base }, ...keys] : keys;
  const right = samples.findIndex(key => key.time > time);
  const start = right < 0 ? samples.at(-1) : samples[Math.max(0, right - 1)];
  const end = right < 0 ? start : samples[right];
  const progress = start === end ? 0 : Math.max(0, Math.min(1, (time - start.time) / (end.time - start.time)));
  for (const key of Object.keys(base)) {
    const from = start[key] ?? base[key];
    const to = end[key] ?? base[key];
    base[key] = from + (to - from) * progress;
  }
  return base;
}

function applyReplyPart(layer, frame, fullCaptionId) {
  const reply = !isSceneClip(frame.clip) && frame.clip?.reply;
  if (!reply || !(reply.speaker.trim() || reply.text.trim() || reply.portraitId)) return false;
  const opacity = frame.clip.id === fullCaptionId ? 1 : replyFade(frame.clip, frame.localTime);
  layer.opacity = (layer.opacity ?? 1) * opacity;

  if (layer.replyPart === 'name' || layer.replyPart === 'body') {
    layer.text = layer.replyPart === 'name' ? reply.speaker : reply.text;
    return Boolean(layer.text.trim());
  }
  if (layer.replyPart === 'portrait') {
    layer.assetId = reply.portraitId || '';
    if (!layer.assetId) return false;
    layer.clipBounds = { x: layer.x, y: layer.y, w: layer.w, h: layer.h };
    Object.assign(layer, portraitGeometry(layer, reply));
  }
  return true;
}

function setSubtitleContent(layer, frame, fullCaptionId, fps) {
  const showFull = frame.clip.id === fullCaptionId;
  if (layer.subtitleReveal !== 'wipe') {
    layer.text = showFull ? frame.clip.text : frame.text;
    return;
  }
  layer.text = frame.clip.text;
  const length = [...layer.text].length;
  layer.revealPosition = showFull ? length : frame.revealPosition;
  // The last moving frame must finish the wipe without advancing the cue or media clock.
  if (!frame.pausing && frame.clip.hold < 1 / fps && layer.revealPosition > 0
      && clipDuration(frame.clip) - frame.localTime <= 1 / fps + 1e-9) {
    layer.revealPosition = length;
  }
}

function applyPsdTextFrame(layer, frames) {
  const raster = !layer.rich?.length && frames.find(item => item.text === layer.text);
  if (raster) {
    layer.assetId = raster.assetId;
    layer.psdTextBox = {
      x: layer.x + raster.x * layer.w, y: layer.y + raster.y * layer.h,
      w: raster.w * layer.w, h: raster.h * layer.h,
    };
  }
  delete layer.psdTextFrames;
}

export function resolvedLayers(project, time, fullCaptionId = '', frame = frameAt(project, time)) {
  const total = duration(project);
  time = Math.max(0, Math.min(time, Math.max(0, total - 1e-7)));
  const span = frame.clip ? timeline(project).find(entry => entry.clip.id === frame.clip.id) : null;
  const vote = (frame.clip?.sceneStyle === 'replay' && frame.clip.sceneType === 'vote') || frame.clip?.sceneStyle === 'preset';
  const voteShot = vote ? votePhase(frame.clip, frame.localTime) : '';
  const noteClipId = frame.clip?.id || project.clips.at(-1)?.id || '';
  const scenery = sceneryAt(project, noteClipId);
  const hasRoster = project.layers.some(layer => layer.roster);
  const locked = isLockedStage(frame.clip);
  const source = locked ? project.layers.filter(layer => layer.type === 'audio') : project.layers;
  const mainPortrait = source.find(layer => layer.type === 'portrait' && !layer.clipId);
  let centeredPortrait, originX;
  const layers = [];
  for (const authored of source) {
    const layer = authored.note ? { ...authored, ...noteState(project, authored, noteClipId) } : authored;
    if (layer.hidden) continue;
    if (!hasRoster && (VILLAGE_ROSTER_FIELDS.includes(layer.id) || PSD_ROSTER_FIELDS.includes(layer.id))) continue;
    if (frame.clip?.presentation === 'standalone' && layer.type !== 'audio' && layer.clipId !== frame.clip.id) continue;
    if (layer.clipId && frame.clip?.id !== layer.clipId) continue;
    if (vote && layer.type !== 'audio' && ((voteShot === 'black') !== (layer.sceneText === 'voteBlackout'))) continue;
    const scopeTime = layer.clipId ? time - (span?.start ?? 0) : time;
    const start = layer.start ?? 0;
    const end = layer.end ?? (layer.clipId ? (span?.end ?? 0) - (span?.start ?? 0) : total);
    if (scopeTime + 1e-9 < start || scopeTime + 1e-9 >= end) continue;
    const sourceTime = Math.max(0, scopeTime - start);
    let result = { ...layer, ...layerGeometry(layer, sourceTime), sourceTime };
    if (layer.type === 'image') {
      result.assetId = layer.sceneryBase || layer.channelArt
        ? sceneryAssetId(project, layer, noteClipId, scenery)
        : rosterAssetId(project, layer, noteClipId);
    }
    if (layer.type === 'text') result.text = rosterCountText(project, layer, noteClipId);
    if (layer.replyText) {
      result.text = replyTextAt(frame.clip);
      if (!result.text) continue;
    }
    if (layer.replyPart && !applyReplyPart(result, frame, fullCaptionId)) continue;
    if (layer.sceneText && layer.clipId === frame.clip?.id) {
      result.text = sceneTextAt(frame.clip, frame.localTime, layer.sceneText);
      if (!result.text && (!layer.background || layer.background === 'transparent')) continue;
    }
    if (layer.scenePortrait) {
      result.assetId = scenePortraitAt(frame.clip, frame.localTime);
      if (!result.assetId) continue;
    }
    if (vote && voteShot !== 'black' && (layer.sceneText || layer.scenePortrait)) {
      result.opacity = (result.opacity ?? 1) * voteFade(frame.clip, frame.localTime, voteShot);
      if (layer.voteTable) result.voteHighlight = frame.clip.executionTarget || '';
    }
    result = resolveReplayNightLayer(result, frame.clip, frame.localTime);
    if (!result) continue;
    const character = frame.character;
    if (layer.type === 'portrait') {
      if (!character) continue;
      const { expression, assetId } = resolvePortrait(character, frame.expressionId);
      result.assetId = assetId;
      Object.assign(result, portraitGeometry(result, character, expression));
      if (layer.id === mainPortrait?.id && expression?.framing?.originX !== undefined) {
        centeredPortrait = result; originX = expression.framing.originX;
      }
    } else if (layer.type === 'name') {
      if (!character) continue;
      result.assetId = character.nameplateId || '';
      result.text = character.name;
    } else if (layer.type === 'subtitle') {
      if (!frame.clip || isSceneClip(frame.clip)) continue;
      setSubtitleContent(result, frame, fullCaptionId, project.fps);
    }
    if (layer.psdTextFrames) applyPsdTextFrame(result, layer.psdTextFrames);
    layers.push(result);
  }
  if (centeredPortrait) {
    const center = portraitSpaceCenter(project.width, layers);
    if (center !== null) centeredPortrait.x += center - originX;
    centeredPortrait.portraitSubjectCenter = true;
  }
  const panel = layers.find(layer => layer.replyPart === 'panel');
  if (panel) {
    const { left = 0, right = 0, top = 0, bottom = 0, scale = 1 } = panel.slice || {};
    const thickness = Math.min(scale, left + right ? panel.w / (left + right) : scale, top + bottom ? panel.h / (top + bottom) : scale);
    for (const layer of layers) if (layer.replyPart === 'portrait') layer.clipBounds = {
      x: panel.x + left * thickness, y: panel.y + top * thickness,
      w: Math.max(0, panel.w - (left + right) * thickness), h: Math.max(0, panel.h - (top + bottom) * thickness),
    };
  }
  if (locked) layers.push(...resolvedStageLayers(project, frame.clip, frame.localTime));
  if (frame.clip) layers.push(...resolvedAudioCaptions(project, frame.clip.id, frame.localTime, clipDuration(frame.clip)));
  return layers;
}

export function layerSignature(layer) {
  if (!layer) return '';
  const { sourceTime, ...visible } = layer;
  // shortcut: videos are rasterized per frame for interchange; switch to native media effects if long video workflows need smaller packages.
  return JSON.stringify(visible) + (layer.type === 'video' && layer.assetId ? `:${sourceTime}` : '');
}
