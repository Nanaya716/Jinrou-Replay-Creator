export function stageTextBox(project) {
  return {
    x: project.width * 0.1, y: project.height * 0.15, w: project.width * 0.8, h: project.height * 0.7,
    fontFamily: 'wenkai', fontSize: Math.max(6, Math.round(project.height * 0.052)),
    textAlign: 'center', textFit: 'shrink', color: '#ffffff', background: 'transparent',
  };
}

export function stageTextOpacity(time, start, end) {
  const length = end - start;
  const openingHold = start === 0 ? Math.min(0.75, length / 4) : 0;
  const fadeIn = Math.min(0.25, length / 2 - openingHold);
  const fadeOut = Math.min(0.25, length / 2);
  return fadeIn ? Math.max(0, Math.min(1, (time - start - openingHold) / fadeIn, (end - time) / fadeOut)) : 1;
}
