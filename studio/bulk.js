import {
  $,
  btn,
  channels,
  dialog,
  empty,
  field,
  h,
  message,
  opt,
  options,
  people,
  rowName,
  summary,
  toast,
  views,
} from './ui.js';
import { applyEdit, planEdit, visibleRange } from './selection.js';

const actions = {
  channel: '调整频道',
  replace: '查找替换台词',
  speaker: '更换发言人',
  timing: '调整字速与停留',
  remove: '移除所选片段',
};
const instructions = {
  channel: '会同步调整所选片段的可见范围。将密谈改为公开前，请仔细核对内容。',
  replace: '按原文逐字匹配，只替换发言正文。保留手写引文、CO 与备忘，关联引用会自动更新。',
  speaker: '仅更换发言人的姓名与立绘，移除原角色的表情设置。停顿、声音和 CO 会保留。',
  timing: '仅调整发言，不影响流程卡、停顿和配音。',
  remove: '会从所有视点移除这些片段。应用后可一次撤销。',
};
const select = (id, choices) => '<select id="' + id + '">' + choices + '</select>';

export function bulkDialog(doc, change, until) {
  const { project: p, plan } = doc,
    current = doc.entry;
  if (!current) throw new Error('请先选择一个片段。');
  const matched = new Set(Array.from(document.querySelectorAll('#list [data-clip]'), b => b.dataset.clip));
  const list = plan.entries.filter(e => matched.has(e.clip.id));
  if (!list.length) throw new Error('没有匹配的片段。');
  const byId = (key, defaultId) => select(key, list.map(e => opt(e.clip.id, summary(p, e), defaultId)).join(''));
  const all = !until;
  const start = all ? list[0].clip.id : current.clip.id,
    end = all ? list.at(-1).clip.id : until;
  const input = (id, placeholder, value = '', type = 'text') =>
    '<input id="' + id + '" type="' + type + '" placeholder="' + h(placeholder) + '" value="' + h(value) + '">';
  dialog(
    '批量编辑 · ' + views[doc.view],
    '<div class="pair">' +
      field('开始（含）', byId('bulkStart', start)) +
      field('结束（含）', byId('bulkEnd', end)) +
      '</div>' +
      '<div class="pair">' +
      field('筛选角色', select('bulkMember', people(p.cast, '', '所有角色与流程'))) +
      field('筛选频道', select('bulkFilter', options({ '': '所有可见频道', ...channels }, ''))) +
      '</div>' +
      field('操作', select('bulkKind', options(actions, all ? 'replace' : 'channel'))) +
      '<div class="bulk-command" data-op="channel">' +
      field('改为', select('chooseChannel', options(channels, current.clip.channel))) +
      '</div>' +
      '<div class="bulk-command pair" data-op="replace">' +
      field('查找', input('findText', '需要修改的原文', $('#query').value)) +
      field('替换为', input('newText', '留空将删除匹配字词')) +
      '</div>' +
      '<div class="bulk-command" data-op="speaker">' +
      field('改为', select('chooseMember', people(p.cast, current.clip.speaker))) +
      '</div>' +
      '<div class="bulk-command" data-op="timing"><div class="pair">' +
      field('每秒字数', input('bulkSpeed', '字 / 秒', p.style.speed, 'number')) +
      field('句尾停留', input('bulkHold', '秒', p.style.hold, 'number')) +
      '</div>' +
      '<label class="inline">取消受影响发言的固定时长<input type="checkbox" id="clearTime"></label></div>' +
      '<p class="hint" id="bulkHelp"></p><div class="bulk-preview"></div>' +
      empty('只处理当前视点和搜索结果中的片段。也可以在剧本中按住 Shift 点击另一行来指定范围。'),
    btn('close', null, '取消', 'outline') + btn('apply-bulk', null, '应用', 'primary'),
    'wide-dialog'
  );
  const d = $('#dialog'),
    apply = $('[data-action="apply-bulk"]');
  function preview() {
    $('#error').hidden = true;
    const kind = $('#bulkKind').value;
    for (const panel of d.querySelectorAll('[data-op]')) panel.hidden = panel.dataset.op !== kind;
    $('#bulkHelp').textContent = instructions[kind];
    apply.disabled = true;
    apply.classList.toggle('danger', kind === 'remove');
    const entries = visibleRange(plan, $('#bulkStart').value, $('#bulkEnd').value, matched);
    const box = $('.bulk-preview');
    box.innerHTML = '';
    let edits;
    try {
      edits = planEdit(p, entries, {
        kind,
        filter: $('#bulkMember').value,
        channelFilter: $('#bulkFilter').value,
        channel: $('#chooseChannel').value,
        find: $('#findText').value,
        replacement: $('#newText').value,
        speaker: $('#chooseMember').value,
        speed: $('#bulkSpeed').valueAsNumber,
        hold: $('#bulkHold').valueAsNumber,
        reset: $('#clearTime').checked,
      });
    } catch (err) {
      box.textContent = err.message;
      return;
    }
    apply.disabled = !edits.size;
    apply.textContent = (kind === 'remove' ? '移除 ' : '应用到 ') + edits.size + ' 段';
    const example = entries.filter(e => edits.has(e.clip.id)).slice(0, 8);
    const describe = c =>
      kind === 'channel'
        ? channels[c.channel]
        : kind === 'speaker'
          ? rowName(p, c)
          : kind === 'timing'
            ? (c.speed ?? p.style.speed) + ' 字/秒 · ' + (c.hold ?? p.style.hold) + ' 秒'
            : c.text;
    box.innerHTML =
      example
        .map(e => {
          const before = e.clip,
            after = edits.get(before.id);
          const cells = after
            ? '<span>' + h(describe(before)) + '</span><span>→ ' + h(describe(after)) + '</span>'
            : '<span>' + h(summary(p, e)) + '</span>';
          return '<div><b>#' + (e.index + 1) + '</b>' + cells + '</div>';
        })
        .join('') || empty('没有需要修改的片段。');
    if (edits.size > 8) box.innerHTML += empty('另有 ' + (edits.size - 8) + ' 段。');
    apply.onclick = () => {
      try {
        change(project => applyEdit(project, edits));
        d.close();
        toast('已处理 ' + edits.size + ' 段，按 ⌘Z 可一起撤销。');
      } catch (err) {
        message(err);
      }
    };
  }
  d.querySelectorAll('input,select').forEach(el => (el.oninput = preview));
  preview();
}
