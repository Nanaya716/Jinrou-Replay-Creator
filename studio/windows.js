import { projectWindows } from './project-windows.js';
import { castWindows } from './cast-windows.js';
import { outputWindow } from './output-window.js';
import { compile, tally } from './engine.js';
import { choose } from './local.js';
import { icon } from './icons.js';
import { $, avatar, btn, dialog, empty, field, h, message, opt, people, summary, symbol, types } from './ui.js';
import { ok, cancel, get, raw, writeText, close, form } from './form.js';

export function windows({ current, position, activate, change, select, add, saved, focus, showTab }) {
  const doc = () => current(),
    p = () => doc().project;
  const activity = { controller: null, importing: false };
  const imageTypes = 'image/png,image/jpeg,image/webp,image/avif,image/gif';
  const d = $('#dialog');
  d.addEventListener('cancel', event => {
    if (activity.controller || activity.importing) event.preventDefault();
  });
  const file = async (action, multiple = false, filter = imageTypes) => {
    const chosen = await choose(filter, multiple);
    if (!chosen.length || activity.importing) return;
    activity.importing = true;
    const block = $('#dialog footer button.primary');
    if (block) block.disabled = true;
    try {
      await action(chosen);
    } catch (e) {
      message(e);
    } finally {
      activity.importing = false;
      if (block) block.disabled = false;
    }
  };
  function quote() {
    const c = doc().item;
    const previous = doc()
      .plan.entries.filter(e => e.index < doc().entry.index && e.clip.type === 'say')
      .reverse();
    const refs = previous.map(e => opt(e.clip.id, summary(p(), e), c.ref)).join('');
    form(
      '引用发言',
      field('关联之前的台词', '<select id="quoteId">' + opt('', '手写引文', c.ref) + refs + '</select>') +
        '<div id="manualQuote">' +
        field('署名', raw('quoteName', c.quote?.name)) +
        field('引文', writeText('quoteText', c.quote?.text)) +
        '</div>' +
        '<p id="quoted"></p>' +
        empty('原句不可见时，关联引用也会自动隐藏。手写引文请自行检查是否透露隐藏信息。'),
      cancel + ok('应用引用'),
      () => {
        const ref = get('#quoteId');
        const quote = { name: get('#quoteName'), text: $('#quoteText').value };
        if (!ref && !quote.text.trim()) throw new Error('请选择前文或填写引文。');
        change((p, c) => {
          delete c.ref;
          delete c.quote;
          if (ref) c.ref = ref;
          else c.quote = quote;
        });
        close();
      }
    );
    const update = () => {
      const src = previous.find(e => e.clip.id === get('#quoteId'));
      $('#manualQuote').hidden = !!src;
      $('#quoted').textContent = src?.clip.text || '';
    };
    $('#quoteId').onchange = update;
    update();
  }
  function ballots() {
    const e = doc().entry;
    const voters = p().cast.filter(ch => !e.dead.includes(ch.id));
    const votes = new Map(e.clip.ballots?.map(b => [b.voter, b.target]));
    if (!voters.length) throw new Error('没有可投票的存活角色，请先检查名单。');
    form(
      '编辑选票',
      '<div class="ballots">' +
        voters
          .map(
            (ch, i) =>
              '<label>' +
              avatar(ch) +
              '<b>' +
              h(ch.name) +
              '</b>' +
              icon('arrow') +
              '<select id="voter-' +
              i +
              '">' +
              people(voters, votes.get(ch.id), '未投票') +
              '</select></label>'
          )
          .join('') +
        '</div><p id="votePreview"></p>',
      cancel + ok('应用票表'),
      () => {
        const votes = read();
        change((p, c) => {
          c.ballots = votes;
        });
        close();
      },
      'wide-dialog'
    );
    const read = () => voters.map((ch, i) => ({ voter: ch.id, target: get('#voter-' + i) })).filter(b => b.target);
    const count = () => {
      const groups = tally(read());
      $('#votePreview').textContent = [
        read().length + ' / ' + voters.length + ' 人已投票',
        ...groups.map(r => voters.find(a => a.id === r.id).name + ' ' + r.voters.length + ' 票'),
      ].join('　');
    };
    d.querySelectorAll('select').forEach(s => (s.onchange = count));
    count();
  }
  function retime() {
    form(
      '统一发言节奏',
      empty('将所选发言改为全局字速、句尾停留与自动时长。保留原有停顿、表情和配音，可撤销。') +
        '<select id="scope"><option value="all">全部发言 · 含其他频道</option><option value="view">仅当前视点</option><option value="day">当前视点的本日或本夜</option></select>',
      cancel + ok('应用'),
      () => {
        const scope = get('#scope');
        const candidates = scope === 'all' ? compile(p()).entries : doc().plan.entries;
        change(project => {
          for (const e of candidates) {
            if (
              e.clip.type !== 'say' ||
              (scope === 'day' && (e.day !== doc().entry?.day || e.night !== doc().entry?.night))
            )
              continue;
            const c = project.clips[e.index];
            delete c.hold;
            delete c.speed;
            delete c.duration;
          }
        });
        close();
      }
    );
  }
  function menu() {
    dialog(
      '插入片段',
      '<div class="action-grid">' +
        Object.entries(types)
          .map(
            ([key, label]) =>
              '<button class="outline" data-kind="' + key + '">' + icon(symbol(key)) + label + '</button>'
          )
          .join('') +
        '</div>' +
        empty('插入到当前片段之后。可以直接拖动剧本行调整顺序。')
    );
    d.querySelectorAll('[data-kind]').forEach(
      b =>
        (b.onclick = () => {
          close();
          add(b.dataset.kind);
        })
    );
  }
  function resultPerson() {
    dialog(
      '选择判定对象',
      '<div class="action-grid">' +
        p()
          .cast.map(
            (ch, i) => '<button class="outline" data-target="' + i + '">' + avatar(ch) + h(ch.name) + '</button>'
          )
          .join('') +
        '</div>'
    );
    d.querySelectorAll('[data-target]').forEach(
      b =>
        (b.onclick = () => {
          change((p, c) => {
            c.result = p.cast[Number(b.dataset.target)].name + (c.result?.match(/[●○]$/)?.[0] || '');
          });
          close();
        })
    );
  }
  function help() {
    dialog(
      '使用指南',
      '<h3>从对局到成片</h3><ol><li>点击顶部工程名新建工程，也可打开 4984 村示例副本。</li>' +
        '<li>导入剧本，核对公开、共有和人狼频道。切到「角色」批量导入立绘，再从全局设置添加背景和音乐。</li>' +
        '<li>选中台词后直接修改。把光标放到某个字后点「停顿」，可设置停多久、换哪张表情。点停顿旁的眼睛直接检查切换结果。拖动左侧行可调整顺序。</li>' +
        '<li>按住 Shift 点击另一行能批量编辑。右侧填 CO 和结果后，记录板会从此句更新。投票后单独插入退场，身份只在揭晓卡显示。</li>' +
        '<li>选择视点，检查每条引用和非公开信息，导出 MP4 或字幕。时间码末两位为帧，每秒 30 帧。</li></ol>' +
        '<h3>快捷键</h3>' +
        [
          ['播放或暂停', '空格'],
          ['前后片段', '↑ / ↓'],
          ['逐帧查看', '← / →'],
          ['专注预览 / 恢复工作台', 'V'],
          ['全屏预览', 'F'],
          ['搜索', '⌘ F'],
          ['下一句', '⌘ Enter'],
          ['拆句', '⇧ ⌘ Enter'],
          ['复制片段', '⌘ D'],
          ['保存到本机', '⌘ S'],
          ['撤销或重做', '⌘ Z / ⇧ ⌘ Z'],
        ]
          .map(([name, key]) => '<p class="inline">' + name + '<kbd>' + key + '</kbd></p>')
          .join('') +
        empty('Windows 可用 Ctrl 代替 ⌘。自动保存位置为 Workspace/projects，媒体在 Workspace/assets。'),
      btn('close', null, '明白了', 'primary')
    );
  }
  const shared = { doc, p, d, file, change, showTab, activity };
  return {
    hasActiveWrite: () => Boolean(activity.controller || activity.importing),
    ...projectWindows({ ...shared, activate, saved }),
    ...castWindows({ ...shared, focus }),
    ...outputWindow({ doc, p, d, position, select, activity }),
    quote,
    ballots,
    retime,
    add: menu,
    'result-person': resultPerson,
    help,
    close: () => {
      if (!activity.controller && !activity.importing) close();
    },
  };
}
