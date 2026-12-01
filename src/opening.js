const LEAD = 1.47;
const VILLAGE_IMAGE = 'assets/village-final/background.png';
const clampOpacity = value => Math.max(0, Math.min(1, value));

export const OPENING_LIMITS = { pages: 30, boxes: 12, minSeconds: 3, maxSeconds: 300 };

export const OPENING_ROLE_COLORS = {
  村人: '#806445', 占卜师: '#3e7374', 灵能者: '#435e85', 猎人: '#826330',
  共有者: '#47715b', 猫又: '#6a5384', 人狼: '#934944', 听狂人: '#895571',
  妖狐: '#7d6c38', 背德者: '#6f6074',
};
const openingInk = {
  ...OPENING_ROLE_COLORS,
  村人阵营: OPENING_ROLE_COLORS.村人, 人狼阵营: OPENING_ROLE_COLORS.人狼, 妖狐阵营: OPENING_ROLE_COLORS.妖狐,
};
const openingTerms = new RegExp(Object.keys(openingInk).sort((a, b) => b.length - a.length).join('|'), 'g');

export function openingRoleSpans(text) {
  return Array.from(text.matchAll(openingTerms), match => ({
    start: match.index, end: match.index + match[0].length, color: openingInk[match[0]],
  }));
}

const layout = (project, x, y, w, h) => ({
  x: Math.round(x * project.width / 1920), y: Math.round(y * project.height / 1080),
  w: Math.max(1, Math.round(w * project.width / 1920)),
  h: Math.max(1, Math.round(h * project.height / 1080)),
});

const defaultRules = [
  '每位玩家开局获得一个身份，并按所属阵营行动。',
  '',
  '白天，存活玩家讨论后投票，选出一人处刑。',
  '夜晚，人狼商议袭击目标，部分职业可使用能力。',
  '昼夜交替，直到有阵营达成胜利条件。',
  '',
  '所有人狼出局时，村人阵营达成胜利条件。',
  '存活的人狼人数不少于其他人类时，人狼阵营达成胜利条件。',
  '若结算时妖狐仍然存活，则由妖狐阵营获胜。',
].join('\n');

export function makeOpeningPage(project, { title = '', body = '', duration = 16.7 } = {}) {
  const scale = project.height / 1080;
  const fontSize = Math.max(6, Math.round(47 * scale));
  const titleSize = Math.min(600, Math.max(6, Math.round(86 * scale)));
  const y = Math.round(101 * scale);
  const text = title + '\n' + body;
  const rich = [
    ...(title ? [{ start: 0, end: title.length, fontSize: titleSize, bold: true }] : []),
    ...openingRoleSpans(body).map(span => ({ ...span, start: span.start + title.length + 1, end: span.end + title.length + 1 })),
  ];
  const box = {
    id: globalThis.crypto.randomUUID(), name: '开幕文字', text,
    ...layout(project, 212, 101, 1496, 832), fontFamily: 'wenkai', fontWeight: '400', fontSize,
    lineHeight: Math.max(1, Math.round(68 * scale)),
    color: '#000000', textAlign: 'left', verticalAlign: 'top',
    heading: { height: Math.max(1, Math.round(115 * scale)), bodyOffset: Math.max(1, Math.round(280 * scale) - y), fontSize: titleSize },
    ...(rich.length ? { rich } : {}),
  };
  return {
    id: globalThis.crypto.randomUUID(), duration, boxes: [box],
  };
}

export function makeOpening(project) {
  const canvas = project ?? { width: 1920, height: 1080 };
  const artwork = project?.layers.findLast(layer => layer.type === 'image' && layer.sceneryBase && !layer.clipId && !layer.hidden && layer.assetId);
  let assetId = artwork?.assetId || project?.assets.find(asset => asset.type === 'image' && asset.src === VILLAGE_IMAGE)?.id || '';
  if (project && !assetId) {
    assetId = globalThis.crypto.randomUUID();
    project.assets.push({ id: assetId, name: '默认开幕背景', type: 'image', src: VILLAGE_IMAGE });
  }
  const scale = Math.min(canvas.width / 1920, canvas.height / 1080);
  const firstPage = makeOpeningPage(canvas, { title: '游戏规则', body: defaultRules, duration: project ? undefined : 5 - LEAD });
  return {
    background: { assetId, ...layout(canvas, 0, 0, 1920, 1080), color: '#000000', opacity: 1 },
    panel: {
      ...layout(canvas, 76, 61, 1768, 958), color: '#ffffff', opacity: 0.8,
      radius: 40 * scale, borderColor: '#ffffff', borderWidth: 4 * scale,
      dimColor: '#000000', dimOpacity: 0.64,
    },
    pages: [firstPage],
  };
}

export function openingPageStart(opening, index) {
  return opening.pages.slice(0, index).reduce((at, page) => at + page.duration, LEAD);
}

export function openingDuration(opening) {
  return Math.round(openingPageStart(opening, opening.pages.length) * 100) / 100;
}

export function openingStillTime(opening, index = 0) {
  return openingPageStart(opening, index) + 1.2;
}

function stageLayer(project, clip, part, name, fields = {}) {
  return {
    id: 'stage:' + clip.id + ':opening:' + part, name, clipId: clip.id,
    type: 'text', text: '', x: 0, y: 0, w: project.width, h: project.height, opacity: 1, hidden: false,
    ...fields,
  };
}

function openingArtwork(project, clip) {
  const { background, panel } = clip.opening;
  return [
    stageLayer(project, clip, 'solid', '开幕底色', { background: background.color }),
    ...(background.assetId ? [stageLayer(project, clip, 'art', '开幕背景', {
      type: 'image', imageFit: 'cover', assetId: background.assetId,
      x: background.x, y: background.y, w: background.w, h: background.h, opacity: background.opacity,
    })] : []),
    stageLayer(project, clip, 'frame', '开幕白框', { openingPanel: panel }),
  ];
}

function styledSlice(box, start, end) {
  const rich = (box.rich || []).filter(span => span.start < end && span.end > start)
    .map(span => ({ ...span, start: Math.max(0, span.start - start), end: Math.min(end, span.end) - start }));
  return { text: box.text.slice(start, end), rich };
}

function pageLayers(project, clip, page) {
  return page.boxes.flatMap(({ id, name, heading, ...style }) => {
    const key = page.id + ':' + id;
    const textLayer = stageLayer(project, clip, key, name, { ...style, textFit: 'shrink', stageOpacity: true });
    if (!heading) return [textLayer];
    const split = style.text.indexOf('\n');
    const titleEnd = split < 0 ? style.text.length : split;
    const bodyStart = split < 0 ? titleEnd : split + 1;
    const offset = Math.min(heading.bodyOffset, style.h - 1);
    return [
      { ...textLayer, ...styledSlice(style, 0, titleEnd), id: textLayer.id + ':title', name: '开幕标题',
        h: Math.min(style.h, heading.height), fontSize: heading.fontSize, lineHeight: heading.fontSize * 1.2,
        fontWeight: '700', textAlign: 'center', verticalAlign: 'middle' },
      { ...textLayer, ...styledSlice(style, bodyStart, style.text.length), id: textLayer.id + ':body', name: '开幕正文',
        y: style.y + offset, h: style.h - offset },
    ];
  });
}

function openingFade(project, clip, opacity = 1) {
  return stageLayer(project, clip, 'fade', '开幕黑场', { background: '#000000', opacity, stageOpacity: true });
}

export function openingLayers(project, clip) {
  return [...openingArtwork(project, clip), ...clip.opening.pages.flatMap(page => pageLayers(project, clip, page)), openingFade(project, clip)];
}

export function resolvedOpeningLayers(project, clip, time) {
  const opening = clip.opening;
  const duration = openingDuration(opening);
  const reveal = Math.min(clampOpacity((time - 0.5) / 0.63), clampOpacity((duration - 0.27 - time) / 0.9));
  const layers = openingArtwork(project, clip);
  let start = LEAD;
  for (const [index, page] of opening.pages.entries()) {
    const end = start + page.duration;
    if (time >= start && time < end) {
      const exit = index === opening.pages.length - 1 ? 1 : clampOpacity((end - 0.34 - time) / 0.53);
      for (const [boxIndex, layer] of pageLayers(project, clip, page).entries()) {
        if (!layer.text) continue;
        const entrance = boxIndex === 0 ? clampOpacity((time - start) / 0.47) : clampOpacity((time - start - 0.47) / 0.53);
        layers.push({ ...layer, opacity: Math.min(entrance, exit) });
      }
      break;
    }
    start = end;
  }
  return [...layers, openingFade(project, clip, 1 - reveal)];
}
