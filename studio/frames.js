import { resolvedLayers, layerSignature } from '../src/render.js';
import { replyFade } from '../src/replies.js';
import { shotAt } from './classic-stage.js';

// Only a static, single-caption layout can reuse the pixels above its subtitle.
export function frameState(p, entry, local) {
  const { stage, frame, time } = shotAt(p, entry, local);
  const c = stage.clips[0];
  if (c.kind === 'scene') return { key: resolvedLayers(stage, time, '', frame).map(layerSignature).join('\n') };
  if (stage.layers.some(l => l.type === 'video' || l.keyframes?.length || l.start || l.end)) return { key: null };
  const plate = JSON.stringify([frame.expressionId, c.reply && replyFade(c, time)]);
  const key = JSON.stringify([plate, frame.revealPosition, frame.pausing]);
  const captions = stage.layers.filter(l => l.type === 'subtitle' && !l.hidden);
  const line = captions[0];
  const top =
    stage.width * 9 === stage.height * 16 && captions.length === 1 && !line.psdTextFrames && !line.replyPart
      ? Math.max(0, line.y - (line.strokeWidth || 0) - 4) / stage.height
      : 0;
  return { key, plate, top };
}
