import { ensureReplyLayers, fitReplyToFrame, REPLY_FADE } from '../replies.js';
import { openReplyPortraitEditor } from '../portrait-editor.js';
import { node, field, number } from './controls.js';

export function renderReplyEditor(clip, ctx, { button, textArea }, { editClip, preview, imageChoice }) {
  const update = (key, value) => editClip(clip.id, { textEdit: 'reply' }, (target, p) => {
    target.reply ||= { speaker: '', text: '', portraitId: '' };
    target.reply[key] = value;
    ensureReplyLayers(p);
  }, { keepInput: key !== 'portraitId' });
  const speaker = textArea(clip.reply?.speaker || '', value => update('speaker', value), 'reply-speaker', 1);
  speaker.maxLength = 200;
  speaker.placeholder = '被引用的人（可空）';
  const adjust = button('调整引用立绘…', () => openReplyPortraitEditor(ctx, clip.id));
  adjust.disabled = !clip.reply?.portraitId;
  const fades = ['fadeIn', 'fadeOut'].map(key => {
    const input = number(clip.reply?.[key] ?? REPLY_FADE[key], 0, 10, value => update(key, value), `reply-${key}`);
    input.step = '0.05';
    return field(key === 'fadeIn' ? '渐入 / 秒' : '渐出 / 秒', input);
  });
  const details = node('details', 's-reply', [node('summary', '', '回复引用'),
    field('名称（可空）', speaker),
    field('引文', textArea(clip.reply?.text || '', value => update('text', value), 'reply-text', 3)),
    imageChoice('立绘（可空）', clip.reply?.portraitId || '', value => update('portraitId', value), 'reply-portrait', '不显示立绘'),
    adjust,
    node('div', 's-timing-fields', fades),
    button('从本句播放', () => { preview(clip.id, 'start'); void ctx.play?.(); }, 'play'),
    button('套用 PSD 位置（整局）', () => editClip(clip.id, '套用引用 PSD 位置', (_clip, p) => fitReplyToFrame(p)), 'layout'),
    button('清除回复', () => editClip(clip.id, '清除回复引用', target => { delete target.reply; }), 'x'),
  ]);
  if (ctx.getProject().layers.some(layer => layer.replyText) && !ctx.getProject().layers.some(layer => layer.replyPart)) {
    details.append(button('套用模板引用卡', () => editClip(clip.id, '套用模板引用卡', (_clip, p) => ensureReplyLayers(p)), 'layout'));
  }
  details.append(node('p', 's-font-note', '渐入、渐出让整张引用卡片一同变化，只作用于本句；填 0 可关闭。卡片位置和样式可在「布景」调整。'));
  return details;
}
