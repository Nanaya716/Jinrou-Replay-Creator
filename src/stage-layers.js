import { isLockedStage } from './project-format.js';
import { audioCaptionLayer } from './audio.js';
import { openingLayers } from './opening.js';
import { revealLayers } from './reveal.js';
import { stageTextBox } from './stage-text.js';

export function stageLayers(project, clip) {
  if (clip.sceneType === 'reveal') return revealLayers(project, clip);
  if (clip.sceneType === 'opening') return openingLayers(project, clip);
  const common = { type: 'text', clipId: clip.id, text: '', opacity: 1, hidden: false, x: 0, y: 0, w: project.width, h: project.height };
  const text = { ...common, ...stageTextBox(project) };
  const portraitId = clip.sceneType === 'execution' ? (clip.results?.[0]?.assetId || '') : '';
  const portrait = portraitId ? [{
    type: 'image', clipId: clip.id, id: `stage:${clip.id}:portrait`, name: '处刑立绘',
    assetId: portraitId, scenePortrait: true, grayscale: true, imageAlign: 'bottom',
    x: project.width * 0.22, y: project.height * 0.30, w: project.width * 0.56, h: project.height * 0.70,
    opacity: 1, hidden: false,
  }] : [];
  return [
    { ...common, id: `stage:${clip.id}:black`, name: '流程黑底', background: '#000000', sceneBackground: true },
    ...portrait,
    { ...text, id: `stage:${clip.id}:title`, name: '流程标题', sceneText: 'title' },
    { ...text, id: `stage:${clip.id}:body`, name: '流程正文', sceneText: 'body' },
  ];
}

// Preview and layered export replace legacy artwork with the same stable tracks, without rewriting saved work.
export function projectVisualLayers(project) {
  const locked = new Set(project.clips.filter(isLockedStage).map(clip => clip.id));
  return [...project.layers.filter(layer => layer.type !== 'audio' && !locked.has(layer.clipId)),
    ...project.clips.filter(isLockedStage).flatMap(clip => stageLayers(project, clip)),
    ...(project.layers.some(layer => layer.audioEdit?.caption) ? [audioCaptionLayer(project)] : [])];
}
