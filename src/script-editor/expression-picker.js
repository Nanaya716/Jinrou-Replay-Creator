import { defaultPortraitExpression, resolvePortrait } from '../portrait-layout.js';
import { assetURL } from '../media/source.js';
import { node } from './controls.js';

export function defaultPortraitChoice(character) {
  return defaultPortraitExpression(character) || character?.expressions.find(item =>
    item.assetId === character.portraitId && !item.framing && item.dx === 0 && item.dy === 0 && item.scale === 1);
}

export function renderExpressionPicker(clip, character, project, { activeSeg, segments, selectSegment, pickExpression, button }) {
  const id = clip.id;
  const defaultChoice = defaultPortraitChoice(character);
  const defaultCard = character?.portraitId && (defaultChoice || {
    id: '__default__', name: '默认立绘', assetId: character.portraitId,
  });
  const portraitCards = (character?.expressions || []).filter(item => item !== defaultChoice);
  if (defaultCard) portraitCards.unshift(defaultCard);
  if (!portraitCards.length || (!clip.cues.length && portraitCards.length === 1)) return null;

  const activeExpressionId = segments[activeSeg + 1].expressionId;
  const { expression: activeExpression, assetId: activeAssetId } = resolvePortrait(character, activeExpressionId);
  const assets = new Map(project.assets.map(asset => [asset.id, asset]));
  const assetSrc = assetId => {
    const asset = assets.get(assetId);
    if (!asset) return '';
    try { return assetURL(asset.src); } catch { return ''; }
  };
  const stripChildren = [];
  if (clip.cues.length > 0) {
    const segBar = node('div', 's-seg-bar');
    segBar.setAttribute('role', 'tablist');
    segBar.setAttribute('aria-label', '选择要指定立绘的停顿分段');
    for (const seg of segments) {
      const isCurrent = seg.cueIndex === activeSeg;
      const pill = node('button', `s-seg-pill${isCurrent ? ' is-active' : ''}`);
      pill.type = 'button';
      pill.dataset.segTarget = String(seg.cueIndex);
      pill.setAttribute('role', 'tab');
      pill.setAttribute('aria-selected', String(isCurrent));
      const { assetId } = resolvePortrait(character, seg.expressionId);
      const thumbSrc = assetSrc(assetId);
      if (thumbSrc) {
        const thumb = node('img', 's-seg-thumb');
        thumb.src = thumbSrc; thumb.alt = ''; thumb.loading = 'lazy';
        pill.append(thumb);
      }
      const snippet = seg.text ? [...seg.text].slice(0, 8).join('') + ([...seg.text].length > 8 ? '…' : '') : '（空）';
      pill.append(node('span', 's-seg-meta', [
        node('strong', '', seg.label),
        node('small', '', snippet),
      ]));
      pill.addEventListener('click', () => selectSegment(seg.cueIndex));
      segBar.append(pill);
    }
    const activeLabel = segments.find(s => s.cueIndex === activeSeg)?.label || '第 1 段';
    const portraitName = activeExpression?.name || assets.get(activeAssetId)?.name || '未指定立绘';
    const keepsPrevious = activeSeg >= 0 && !clip.cues[activeSeg].expressionId;
    const inherit = button('保持上段', () => {
      if (!keepsPrevious && activeSeg >= 0) pickExpression('');
    }, '', `s-pause-pick${keepsPrevious ? ' is-active' : ''}`);
    inherit.disabled = activeSeg < 0;
    inherit.setAttribute('aria-pressed', String(keepsPrevious));
    stripChildren.push(
      node('div', 's-expr-strip-head', [
        node('span', '', `${activeLabel} · ${portraitName}`),
        inherit,
      ]),
      segBar,
    );
  }
  const grid = node('div', 's-expr-grid');
  grid.dataset.clipId = id;
  grid.setAttribute('role', 'listbox');
  grid.setAttribute('aria-label', '可选立绘');
  const selectedCard = activeExpression?.id || defaultCard?.id;
  for (const { id: exprId, name: exprName, assetId } of portraitCards) {
    const active = selectedCard === exprId;
    const card = node('div', `s-expr-card${active ? ' is-active' : ''}`);
    card.setAttribute('role', 'option');
    card.setAttribute('aria-selected', String(active));
    card.tabIndex = 0;
    card.title = exprName;
    const src = assetSrc(assetId);
    if (src) {
      const img = node('img');
      img.src = src; img.alt = ''; img.loading = 'lazy';
      card.append(img);
    }
    card.append(node('span', '', exprName));
    const pick = () => pickExpression(exprId);
    card.addEventListener('click', pick);
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || (e.key === ' ' && card.matches(':focus-visible'))) {
        e.preventDefault();
        e.stopPropagation();
        pick();
      }
    });
    grid.append(card);
  }
  stripChildren.push(grid);
  return node('div', 's-expr-strip', stripChildren);
}
