// Editor positions count user-perceived characters. All screen typography is delegated to the PSD compositor.
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
export const glyphs = text => Array.from(segmenter.segment(text), g => g.segment);
