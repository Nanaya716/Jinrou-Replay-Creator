import { typefaces } from './fonts.js';

export function fontOptions(project, layer) {
  return [...(layer?.psdFontName ? [['psd-source', layer.psdFontName + '（PSD）']] : []),
    ...Object.entries(typefaces).map(([id, face]) => [id, face.name]),
    ...(project.fonts || []).map(font => [font.id, `${font.name} · 工程字体`])];
}

const typographyProperties = new Set(['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'textAlign', 'letterSpacing',
  'lineHeight', 'paragraphSpacing', 'textScaleX', 'strokeWidth', 'strokeColor', 'color', 'textFit']);

export function setLayerProperty(layer, key, value) {
  if (layer[key] === value && !(key === 'fontFamily' && layer.psdFontName)) return;
  if (key === 'fontFamily') {
    if (value === 'psd-source' && layer.psdFontName) return;
    delete layer.psdFontName;
  }
  if (typographyProperties.has(key)) delete layer.psdTextFrames;
  layer[key] = value;
}

export function fontFileInput(ctx, layerId) {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.ttf,.otf,.woff,.woff2'; input.hidden = true;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    try { await ctx.importFont(file, layerId); }
    finally { input.value = ''; }
  });
  return input;
}
