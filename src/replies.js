import { clipDuration, makeLayer, uid } from './model.js';
import { REPLY_TEMPLATE } from './reply-template-data.js';

export const REPLY_FADE = { fadeIn: 0.25, fadeOut: 0.3 };

export function replyFade(clip, localTime) {
  const fadeIn = clip.reply?.fadeIn ?? REPLY_FADE.fadeIn;
  const fadeOut = clip.reply?.fadeOut ?? REPLY_FADE.fadeOut;
  const length = clipDuration(clip);
  if (length <= 0) return 0;
  if (fadeIn + fadeOut === 0) return 1;
  const scale = Math.min(1, length / (fadeIn + fadeOut));
  const progress = Math.max(0, Math.min(1, fadeIn ? localTime / (fadeIn * scale) : 1,
    fadeOut ? (length - localTime) / (fadeOut * scale) : 1));
  return progress * progress * (3 - 2 * progress);
}

const parts = [
  ['panel', 'image', '引用框'],
  ['name', 'text', '引用名称'],
  ['body', 'text', '引文'],
  ['portrait', 'image', '引用立绘'],
];

export function defaultReplyLayout(project, panelBox) {
  const {canvas, parts: boxes} = REPLY_TEMPLATE;
  const scale = Math.min(project.width / canvas.w, project.height / canvas.h);
  const sx = panelBox ? panelBox.w / boxes.panel.w : scale;
  const sy = panelBox ? panelBox.h / boxes.panel.h : scale;
  const ox = (project.width - canvas.w * scale) / 2;
  const oy = (project.height - canvas.h * scale) / 2;
  return Object.fromEntries(Object.entries(boxes).map(([part, {x, y, w, h}]) => [part, {
    x: panelBox ? panelBox.x + (x - boxes.panel.x) * sx : x * sx + ox,
    y: panelBox ? panelBox.y + (y - boxes.panel.y) * sy : y * sy + oy,
    w: Math.max(1, w * sx), h: Math.max(1, h * sy),
  }]));
}

export function fitReplyToFrame(project) {
  const layers = ensureReplyLayers(project);
  const layout = project.replyLayout || defaultReplyLayout(project);
  for (const layer of layers) {
    const box = layout[layer.replyPart];
    // Keep authored motion relative to the new resting position and size.
    for (const key of layer.keyframes || []) {
      if (key.x !== undefined) key.x += box.x - layer.x;
      if (key.y !== undefined) key.y += box.y - layer.y;
      if (key.w !== undefined) key.w *= box.w / layer.w;
      if (key.h !== undefined) key.h *= box.h / layer.h;
    }
    Object.assign(layer, box);
  }
}

export function ensureReplyLayers(project) {
  const scale = Math.min(project.width / REPLY_TEMPLATE.canvas.w, project.height / REPLY_TEMPLATE.canvas.h);
  const layout = project.replyLayout || defaultReplyLayout(project);
  // Keep legacy styling in the project so upgrading the card never destroys it.
  for (const layer of project.layers) if (layer.replyText) layer.hidden = true;
  return parts.map(([part, type, name]) => {
    let layer = project.layers.find(item => item.replyPart === part);
    if (layer) return layer;
    layer = Object.assign(makeLayer(type, name), layout[part], { replyPart: part });
    if (type === 'text') Object.assign(layer, { fontFamily: 'wenkai', fontSize: Math.max(6, 28 * scale),
      lineHeight: Math.max(1, 38 * scale), color: part === 'name' ? '#665232' : '#303831', textFit: 'shrink',
      ...(part === 'name' ? { fontWeight: '700' } : {}) });
    if (part === 'portrait') layer.imageAlign = 'bottom';
    if (part === 'panel') {
      const src = REPLY_TEMPLATE.image;
      let asset = project.assets.find(item => item.type === 'image' && item.src === src);
      if (!asset) { asset = { id: uid(), type: 'image', name, src }; project.assets.push(asset); }
      layer.assetId = asset.id;
      layer.slice = { ...REPLY_TEMPLATE.slice, scale: Math.max(0.05, Math.min(4, scale)) };
    }
    project.layers.push(layer);
    return layer;
  });
}
