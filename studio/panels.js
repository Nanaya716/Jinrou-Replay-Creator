import { defaultDay, defaultNight } from './default-skin.js';
import { icon } from './icons.js';
import { glyphs } from './typography.js';
import { FPS, tally } from './engine.js';
import {
  $,
  faceLabel,
  avatar,
  btn,
  channels,
  empty,
  field,
  h,
  img,
  input,
  number,
  opt,
  options,
  pad,
  people,
  rowName,
  select,
  symbol,
  time,
  types,
} from './ui.js';

const secs = e => ((e.end - e.start) / FPS).toFixed(1) + 's';
function group(name, sym, content, action = '') {
  return '<section class="group"><h3>' + icon(sym) + h(name) + action + '</h3>' + content + '</section>';
}
export function linePreview(p, e) {
  const c = e.clip;
  return c.text.trim().replace(/\s+/g, ' ') || (c.type === 'say' ? '输入台词…' : c.title || types[c.type]);
}
export function scriptLine(p, e, active) {
  const c = e.clip,
    ch = p.cast.find(a => a.id === c.speaker);
  const badge = c.type === 'say' ? avatar(ch) : '<span class="avatar scene">' + icon(symbol(c.type)) + '</span>';
  const tag = c.channel === 'public' ? '' : '<em class="' + c.channel + '">' + channels[c.channel] + '</em>';
  return (
    '<button draggable="true" data-clip="' +
    h(c.id) +
    '" class="line' +
    (active ? ' current' : '') +
    (c.type === 'say' ? '' : ' flow') +
    '" aria-current="' +
    active +
    '"><span class="row-no">' +
    pad(e.index + 1) +
    '</span>' +
    badge +
    '<span class="line-body"><span><strong>' +
    h(rowName(p, c)) +
    '</strong>' +
    tag +
    (c.claim ? '<em>CO</em>' : '') +
    (e.quote ? icon('quote') : '') +
    (c.sound || c.score ? icon('sound') : '') +
    '<small>' +
    secs(e) +
    '</small></span><span class="excerpt">' +
    h(linePreview(p, e)) +
    '</span></span></button>'
  );
}

export function renderList(doc, mode, query = '') {
  const p = doc.project,
    plan = doc.plan;
  const cast = mode === 'cast';
  $('#clipCount').textContent = plan.entries.length;
  $('#castCount').textContent = p.cast.length;
  $('#sideAdd').title = cast ? '添加角色' : '插入片段';
  $('#phaseRow').hidden = cast;
  $('#query').placeholder = cast ? '搜索角色' : '搜索台词、角色、CO';
  const q = query.trim().toLowerCase();
  const list = $('#list');
  if (cast) {
    list.innerHTML =
      p.cast
        .filter(ch => ch.name.toLowerCase().includes(q))
        .map(ch => {
          const count = plan.entries.filter(e => e.clip.speaker === ch.id).length;
          return (
            '<button class="line actor" data-person="' +
            h(ch.id) +
            '">' +
            avatar(ch) +
            '<span class="line-body"><strong>' +
            h(ch.name) +
            '</strong><span class="excerpt">' +
            count +
            ' 次发言　' +
            ch.faces.length +
            ' 个表情</span></span>' +
            icon('edit') +
            '</button>'
          );
        })
        .join('') || empty(q ? '没有找到角色。' : '可以先粘贴剧本，自动建立角色名单。');
    $('#sideFoot').innerHTML =
      btn('add-cast', 'plus', '批量添加角色', 'outline') + btn('batch-pictures', 'image', '批量配图', 'outline');
  } else {
    const sections = [];
    const matches = plan.entries.filter(e => {
      if (['day', 'night', 'title', 'reveal'].includes(e.clip.type)) sections.push(e);
      return (
        !q ||
        [
          e.clip.text,
          rowName(p, e.clip),
          e.clip.claim,
          e.clip.result,
          e.clip.note,
          e.quote?.text,
          e.quote?.name,
          channels[e.clip.channel],
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    });
    list.innerHTML =
      matches.map(e => scriptLine(p, e, doc.entry === e)).join('') ||
      empty(q ? '没有匹配项，试试姓名或关键词。' : '当前视点还没有片段。');
    $('#phase').innerHTML =
      opt('', '跳转章节', '') +
      sections
        .map(e =>
          opt(
            e.clip.id,
            time(e.start) +
              '  ' +
              (['day', 'night'].includes(e.clip.type)
                ? '第 ' + e.day + (e.night ? ' 夜' : ' 日')
                : rowName(p, e.clip)),
            ''
          )
        )
        .join('');
    $('#sideFoot').innerHTML = btn('say', 'plus', '新发言', 'outline') + btn('add', 'down', '插入流程', 'outline');
  }
}

export function renderComposer(doc) {
  const p = doc.project,
    c = doc.item,
    e = doc.entry;
  const area = $('#composer');
  if (!c) {
    area.innerHTML =
      '<div class="empty-tools">' +
      btn('import', 'import', '导入剧本', 'primary') +
      btn('add-cast', 'person', '建立名单', 'outline') +
      btn('add', 'plus', '插入片段', 'outline') +
      '</div>';
    return;
  }
  const ch = doc.speaker;
  const say = c.type === 'say';
  const faceIndex = ch?.faces.findIndex(f => f.id === c.face) ?? -1;
  const chosen = ch?.faces[faceIndex];
  const who = say
    ? '<div class="who">' +
      avatar(ch) +
      select('speaker', people(p.cast, c.speaker) + opt('~new', '＋ 添加角色'), '发言人') +
      '</div>' +
      btn(
        'faces',
        'smile',
        chosen ? faceLabel(chosen.name, faceIndex) : '默认表情',
        'face-button',
        'title="' + h(chosen?.name || '选择表情') + '"'
      )
    : '<strong class="kind">' + icon(symbol(c.type)) + h(types[c.type]) + '</strong>';
  area.innerHTML =
    '<div class="compose-head">' +
    who +
    '<span class="spacer"></span>' +
    (say ? btn('split', 'cut', '', '', 'title="在光标处拆句  ⌘⇧Enter"') : '') +
    btn('duplicate', 'copy', '', '', 'title="复制片段  ⌘D"') +
    btn('delete', 'delete', '', '', 'title="移除片段，可撤销"') +
    '</div>' +
    '<textarea id="speech" data-bind="text" aria-label="片段正文" spellcheck="false" placeholder="' +
    (say ? '写下这句台词…' : '可编辑的画面正文…') +
    '">' +
    h(c.text) +
    '</textarea>' +
    '<div class="compose-foot"><span id="metrics">' +
    glyphs(c.text).length +
    ' 字　·　' +
    secs(e) +
    '</span>' +
    (say
      ? btn('cue', 'pause', '停顿', 'quiet', 'title="在光标处停顿或换表情"') +
        btn('quote', 'quote', '引用', 'quiet')
      : '') +
    '<span class="spacer"></span>' +
    btn('say', 'plus', '下一句', 'outline', 'title="在后面添加发言  ⌘Enter"') +
    '</div>';
}

function track(track, target) {
  const key = target === 'music' ? '背景音乐' : target === 'score' ? '本段配乐' : '本句声音';
  return (
    (track
      ? '<div class="track"><span title="' +
        h(track.name) +
        '">' +
        h(track.name) +
        '</span>' +
        btn('remove-' + target, 'close', '', '', 'title="移除声音"') +
        '</div>' +
        field(
          '音量' + (track.seconds ? ' · ' + track.seconds.toFixed(1) + ' 秒' : ''),
          input(target + '.volume', track.volume, '', 'type="range" min="0" max="1" step=".01"'),
          'inline'
        )
      : '') + btn('file-' + target, 'sound', track ? '替换' + key : '添加' + key, 'outline wide')
  );
}

export function renderProperties(doc, tab = 'shot') {
  const p = doc.project,
    c = doc.item,
    e = doc.entry,
    style = p.style;
  const box = $('#properties'),
    prior = box.scrollTop;
  if (tab === 'style') {
    box.innerHTML =
      group(
        '成片版式',
        'image',
        '<strong class="skin-label">' +
          h(p.skinName || (p.skin?.records ? '原工程 · PSD 排版' : '人狼演出模板.psd')) +
          '</strong>' +
          btn('psd', 'folder', '导入 PSD 模板', 'outline wide') +
          btn('default-skin', 'undo', '恢复原版排版', 'quiet') +
          '<div class="scenes">' +
          ['day', 'night']
            .map(
              k =>
                '<div><button data-action="bg-' +
                k +
                '">' +
                img(style[k] || (k === 'day' ? defaultDay : defaultNight), k) +
                '</button><span>' +
                (k === 'day' ? '白天背景' : '夜晚背景') +
                (style[k] ? btn('clear-' + k, 'close', '', '', 'title="恢复模板背景"') : '') +
                '</span></div>'
            )
            .join('') +
          '</div>' +
          field(
            '名单与存活人数',
            '<input type="checkbox" data-bind="style.roster" ' + (style.roster ? 'checked' : '') + '>',
            'inline'
          ) +
          field(
            '推理记录板',
            '<input type="checkbox" data-bind="style.board" ' + (style.board ? 'checked' : '') + '>',
            'inline'
          )
      ) +
      group(
        '台词节奏',
        'clock',
        field(
          '台词显示',
          select('style.reveal', options({ type: '原版连续露字', instant: '整句出现' }, style.reveal))
        ) +
          field('字号倍率', number('style.fontScale', style.fontScale, 0.7, 1.4, 0.05), 'inline') +
          field('每秒字数', number('style.speed', style.speed, 1, 100, 1), 'inline') +
          field('句尾停留（秒）', number('style.hold', style.hold, 0, 30, 0.1), 'inline') +
          empty('单独指定过字速或停留的片段会保留原设置。') +
          btn('retime', 'clock', '批量统一节奏', 'outline wide')
      ) +
      group('配乐', 'sound', track(p.music, 'music') + empty('背景音乐全片循环，首尾自动淡入淡出。')) +
      group(
        '工程',
        'folder',
        btn('rename', 'edit', '修改工程名', 'outline wide') +
          btn('projects', 'folder', '管理本地工程', 'outline wide')
      );
    box.scrollTop = prior;
    return;
  }
  if (!c) {
    box.innerHTML = empty('选择片段后，可在这里调整画面和时间。');
    return;
  }
  const say = c.type === 'say';
  const ch = doc.speaker;
  const chapter = c.type === 'day' || c.type === 'night';
  const title = say ? '' : field('画面标题', input('title', c.title, types[c.type]));
  let html = group(
    '片段 ' + pad(e.index + 1),
    symbol(c.type),
    field('可见频道', select('channel', options(channels, c.channel), '可见频道'), 'inline') +
      (chapter ? field('日期', number('day', e.day, 1, 999, 1), 'inline') : '') +
      title +
      (c.type === 'death'
        ? field('退场角色', select('target', people(p.cast, c.target, '请选择'))) +
          empty('可在正文中用 {name} 自动填入姓名。')
        : '') +
      (c.type === 'reveal'
        ? field(
            '原版逐人揭晓',
            '<input type="checkbox" data-bind="cards" ' + (c.cards !== false ? 'checked' : '') + '>',
            'inline'
          ) + empty('在角色页填写身份、结局与扮演者。关闭逐人揭晓后使用黑底汇总卡。')
        : '') +
      (say && ch ? btn('frame', 'expand', '立绘取景', 'outline wide') : '') +
      '<div class="timing">' +
      field('时长（秒）', number('duration', c.duration || '', 0, 3600, 0.1, '自动 ' + secs(e)), 'inline') +
      (say
        ? '<div class="pair">' +
          field('每秒字数', number('speed', c.speed, 1, 120, 1, style.speed)) +
          field('句尾停留 / 秒', number('hold', c.hold, 0, 60, 0.1, style.hold)) +
          '</div>'
        : '') +
      '</div>'
  );
  if (say) {
    const letters = glyphs(c.text);
    const cues = (c.cues || [])
      .map(
        (cue, i) =>
          '<div class="cue"><div class="cue-caption">' +
          btn(
            'inspect-cue',
            'reveal',
            cue.at ? '…' + letters.slice(Math.max(0, cue.at - 9), cue.at).join('') : '开口前',
            'quiet',
            'data-i="' + i + '" title="定位到停顿结束后的画面"'
          ) +
          btn('remove-cue', 'close', '', '', 'title="移除停顿" data-i="' + i + '"') +
          '</div><div class="cue-head"><span>字后</span>' +
          number('cues.' + i + '.at', cue.at, 0, glyphs(c.text).length, 1) +
          '<span>停</span>' +
          number('cues.' + i + '.pause', Number(cue.pause.toFixed(3)), 0, 60, 0.1) +
          '<span>秒</span></div>' +
          (ch?.faces.length
            ? select(
                'cues.' + i + '.face',
                opt('', '保持当前表情', cue.face) +
                  ch.faces.map((f, i) => opt(f.id, faceLabel(f.name, i), cue.face)).join(''),
                '停顿后表情'
              )
            : '') +
          '</div>'
      )
      .join('');
    html += group(
      '停顿与表情',
      'pause',
      cues || empty('把光标放到台词中，点 ＋ 插入停顿或切换表情。'),
      btn('cue', 'plus', '', '', 'title="在光标后插入停顿"')
    );
    html += group(
      '推理记录',
      'book',
      (ch
        ? '<div class="pair claim">' +
          field('CO 身份', input('claim', c.claim, '占卜师', 'list="claims"')) +
          field('追加结果', input('result', c.result, '姓名＋判定')) +
          '</div><datalist id="claims">' +
          ['占卜师', '灵能者', '共有者', '猎人', '猫又', '村人', '背德者', '妖狐', '人狼']
            .map(v => opt(v, v))
            .join('') +
          '</datalist>' +
          '<div class="quick-results">' +
          btn('white', null, '○ 白', 'outline') +
          btn('black', null, '● 黑', 'outline') +
          btn('result-person', 'person', '选人', 'outline') +
          '</div>'
        : '') + field('更新备忘', input('note', c.note, '沿用前文，输入 - 清空'))
    );
    html += group(
      '引用',
      'quote',
      e.quote
        ? '<blockquote>' +
            h(e.quote.name) +
            '　' +
            h(e.quote.text) +
            '</blockquote>' +
            btn('unquote', 'close', '取消引用', 'quiet')
        : empty(c.ref ? '引用来源在当前视点不可见。' : '可关联前文，修改原句后同步更新。'),
      btn('quote', e.quote ? 'edit' : 'plus', '', '', 'title="编辑引用"')
    );
  }
  if (c.type === 'vote') {
    const rows = tally(c.ballots);
    html += group(
      '计票',
      'vote',
      rows
        .map(
          r =>
            '<p class="inline"><span>' +
            h(p.cast.find(a => a.id === r.id)?.name) +
            '</span><strong>' +
            r.voters.length +
            ' 票</strong></p>'
        )
        .join('') +
        btn('ballots', 'edit', '编辑选票', 'outline wide') +
        btn('revote', 'vote', '插入复投', 'outline wide') +
        (rows[0] && rows[0].voters.length !== rows[1]?.voters.length
          ? btn('execute', 'death', '高票者退场', 'outline wide')
          : '')
    );
  }
  const trackHere = typeof c.score === 'object' ? c.score : null;
  html += group(
    '配乐切换',
    'sound',
    (c.score && !trackHere
      ? '<div class="inline"><span>' +
        (c.score === 'stop' ? '从这里静音' : '从这里恢复全局配乐') +
        '</span>' +
        btn('remove-score', 'close', '', '', 'title="取消切换"') +
        '</div>'
      : '') +
      track(trackHere, 'score') +
      (trackHere
        ? field(
            '下个白天恢复全局配乐',
            '<input type="checkbox" data-bind="score.untilDay" ' + (trackHere.untilDay ? 'checked' : '') + '>',
            'inline'
          )
        : '') +
      '<div class="pair">' +
      btn('stop-score', null, '从此静音', 'outline') +
      btn('default-score', null, '恢复全局', 'outline') +
      '</div>' +
      empty('指定配乐从此段开始播放，直到下次切换。隐藏的片段不触发换曲。')
  );
  html += group(
    '声音与布景',
    'sound',
    track(c.sound, 'sound') +
      btn('bg-clip', 'image', c.bg ? '替换片段背景' : '添加片段背景', 'outline wide') +
      (c.bg ? btn('clear-clip', 'close', '恢复全局背景', 'quiet') : '')
  );
  html += group(
    '调整顺序',
    'sliders',
    '<div class="pair">' +
      btn('move-up', 'up', '上移', 'outline') +
      btn('move-down', 'down', '下移', 'outline') +
      '</div>'
  );
  box.innerHTML = html;
  box.scrollTop = prior;
}
