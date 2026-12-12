import { chapterEntries, chapterText } from './ruler.js';
import { editionPlans, exportEditions } from './batch.js';
import { soundSpans } from './sound.js';
import { compile, diagnose, srt } from './engine.js';
import { download } from './local.js';
import { sources } from './stage.js';
import { movieFilename, renderMovie } from './movie.js';
import { icon } from './icons.js';
import { $, btn, dialog, empty, field, h, message, opt, options, summary, time, toast, views } from './ui.js';
import { get, close } from './form.js';

export function remainingTime(value, elapsedMs) {
  if (value <= 0 || value >= 0.999 || elapsedMs < 4000) return '';
  const seconds = Math.ceil((elapsedMs * (1 - value)) / value / 1000);
  const m = Math.floor(seconds / 60);
  return '　预计剩余 ' + (m > 0 ? m + ' 分 ' : '') + (seconds % 60) + ' 秒';
}

async function audit(doc, plan, start = 0, end = plan.frames) {
  const p = doc.project;
  const subset = plan.entries.filter(e => e.start < end && e.end > start);
  const ids = new Set(subset.map(e => e.clip.id));
  const warnings = diagnose(p, plan.view).filter(w => !w.id || ids.has(w.id));
  const used = new Map();
  const audio = soundSpans(p, plan, start, end);
  for (const span of [...audio.music, ...audio.voices]) used.set(span.asset.src, span.clipId);
  for (const e of subset) {
    for (const path of sources(p, e)) if (!used.has(path)) used.set(path, e.clip.id);
  }
  const paths = Array.from(used.keys());
  for (let i = 0; i < paths.length; i += 5000) {
    const res = await fetch('/api/workspace-assets', {
      method: 'POST',
      body: JSON.stringify(paths.slice(i, i + 5000)),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '素材检查失败');
    for (const path of data.missing)
      warnings.push({ id: used.get(path), message: '素材缺失　' + path.split('/').at(-1), missing: true });
  }
  return { warnings, count: paths.length };
}

export function outputWindow({ doc, p, d, position, select, activity }) {
  function warningRows(warnings, plan) {
    return warnings
      .map(w => {
        const e = plan.entries.find(entry => entry.clip.id === w.id);
        return (
          '<button class="issue" data-jump="' +
          h(w.id) +
          '"' +
          (e ? '' : ' disabled') +
          '><b>' +
          (e ? time(e.start) : '工程') +
          '</b><span>' +
          h(w.message) +
          '</span>' +
          (e ? icon('arrow') : '') +
          '</button>'
        );
      })
      .join('');
  }
  async function check() {
    const { warnings, count } = await audit(doc(), doc().plan);
    dialog(
      '成片检查',
      '<p>' +
        views[doc().view] +
        '　' +
        doc().plan.entries.length +
        ' 段　' +
        count +
        ' 份素材</p>' +
        (warnings.length
          ? '<h3>有 ' + warnings.length + ' 项需要确认</h3>' + warningRows(warnings, doc().plan)
          : empty('没有发现缺失素材、角色引用、退场或计时问题。请在导出前再看一遍引文和非公开信息。')),
      btn('close', null, '完成', 'primary')
    );
    d.querySelectorAll('[data-jump]').forEach(
      b =>
        (b.onclick = () => {
          close();
          select(b.dataset.jump);
        })
    );
  }
  function exportDialog() {
    const project = structuredClone(p());
    const currentId = doc().item?.id;
    const displayed = position();
    if (!project.clips.length) throw new Error('请先添加片段。');
    let plan,
      start,
      end,
      version = 0;
    const viewOptions = Object.entries(views)
      .map(([key, name]) => {
        const other = compile(project, key);
        return opt(key, name + '　' + time(other.frames) + ' · ' + other.entries.length + ' 段', doc().view);
      })
      .join('');
    const dual = window.showDirectoryPicker ? opt('dual', 'P1 共有者 ＋ P2 人狼　整局 MP4 和字幕') : '';
    dialog(
      '导出成片',
      field('成片视点', '<select id="outView">' + viewOptions + dual + '</select>') +
        '<div class="pair">' +
        field(
          '导出范围',
          '<select id="outRange">' +
            options({ all: '全部片段', one: '当前片段', phase: '当前章节', custom: '自选起止片段' }, 'all') +
            '</select>'
        ) +
        field(
          '视频规格',
          '<select id="resolution"><option value="1080">1080p · 30 fps</option><option value="720">720p · 30 fps</option><option value="1440">1440p · 30 fps</option><option value="2160">4K · 30 fps</option></select>'
        ) +
        '</div>' +
        '<div id="customRange">' +
        field('从', '<select id="outStart"></select>') +
        field('到（含本段）', '<select id="outEnd"></select>') +
        '</div>' +
        '<div id="outputInfo"></div><div id="audit"></div><div id="encoding" hidden><progress max="1" value="0"></progress><p></p></div>',
      btn('export-srt', 'file', '字幕 SRT', 'outline') +
        btn('export-chapters', 'book', '章节时间', 'outline') +
        btn('export-png', 'image', '当前帧 PNG', 'outline') +
        '<span class="spacer"></span>' +
        btn('encode', 'share', '导出 MP4', 'primary') +
        btn('abort', null, '停止导出', 'outline', 'hidden'),
      'wide-dialog'
    );
    const busy = state => {
      d.querySelectorAll('select,button:not([data-action="abort"])').forEach(b => (b.disabled = state));
      $('[data-action="abort"]').hidden = !state;
      $('#encoding').hidden = !state;
    };
    let editions;
    function checkDual(token) {
      editions = editionPlans(project);
      $('#outputInfo').innerHTML =
        '<strong>整局双视点</strong>' +
        editions
          .map(
            (p, i) =>
              '<p>P' +
              (i + 1) +
              '　' +
              views[p.view] +
              '　' +
              time(p.frames, true) +
              '　' +
              p.entries.length +
              ' 段</p>'
          )
          .join('') +
        '<p>选择位置后将新建一个目录，依次写入两部 MP4 和对应字幕。中途取消会保留已完成的版本。</p>';
      $('#customRange').hidden = true;
      $('#audit').textContent = '正在检查两个版本…';
      $('[data-action="encode"]').disabled = true;
      Promise.all(editions.map(plan => audit(doc(), plan)))
        .then(results => {
          if (token !== version || !d.open || !$('#audit')) return;
          const incomplete = editions.some(plan => !plan.frames);
          const missing = results.some(r => r.warnings.some(w => w.missing));
          $('#audit').innerHTML = incomplete
            ? '<p class="warning">请确认两个视点均有可见片段。</p>'
            : results
                .map(
                  (r, i) =>
                    '<p class="' +
                    (r.warnings.length ? 'warning' : 'hint') +
                    '">P' +
                    (i + 1) +
                    '　检查 ' +
                    r.count +
                    ' 份素材，' +
                    r.warnings.length +
                    ' 项提醒' +
                    (r.warnings.length ? '。可在单版导出中查看详情。' : '') +
                    '</p>'
                )
                .join('');
          $('[data-action="encode"]').disabled = missing || incomplete;
        })
        .catch(message);
    }
    function update(reset) {
      const token = ++version;
      const range = get('#outRange'),
        mode = get('#outView');
      const batch = mode === 'dual';
      $('#outRange').disabled = batch;
      for (const action of ['export-png', 'export-srt', 'export-chapters'])
        $('[data-action="' + action + '"]').hidden = batch;
      $('[data-action="encode"]').innerHTML = icon('share') + (batch ? '导出两个版本' : '导出 MP4');
      $('#error').hidden = true;
      if (batch) return checkDual(token);
      if (reset) {
        plan = compile(project, mode);
        const choices = plan.entries.map((e, i) => opt(i, summary(project, e))).join('');
        $('#outStart').innerHTML = $('#outEnd').innerHTML = choices;
        $('#outEnd').selectedIndex = plan.entries.length - 1;
      }
      const visible = plan.entries.find(e => e.clip.id === currentId);
      let entries = plan.entries;
      if (range === 'one') entries = visible ? [visible] : [];
      if (range === 'phase') entries = chapterEntries(plan, visible);
      if (range === 'custom') entries = entries.slice(Number(get('#outStart')), 1 + Number(get('#outEnd')));
      start = entries[0]?.start || 0;
      end = entries.at(-1)?.end || 0;
      $('#customRange').hidden = range !== 'custom';
      $('#error').hidden = true;
      $('#outputInfo').innerHTML = entries.length
        ? '<strong>' +
          time(end - start, true) +
          '</strong>　' +
          entries.length +
          ' 段　' +
          (end - start) +
          ' 帧<p>' +
          {
            all: '包含共有密谈和人狼密谈，请留意剧透。',
            public: '仅公开频道。',
            wolf: '公开频道与人狼密谈。',
            shared: '公开频道与共有密谈。',
          }[mode] +
          '</p>'
        : '<p class="warning">此范围在所选视点中没有片段，请调整起止位置或视点。</p>';
      $('[data-action="export-srt"]').disabled = !entries.length;
      $('[data-action="export-chapters"]').disabled = !entries.length;
      $('[data-action="export-png"]').disabled = !visible || visible.start < start || visible.start >= end;
      $('[data-action="encode"]').disabled = true;
      $('#audit').textContent = entries.length ? '正在检查引用与素材…' : '';
      if (!entries.length) return;
      audit(doc(), plan, start, end)
        .then(({ warnings, count }) => {
          if (token !== version || !d.open || !$('#audit')) return;
          const missing = warnings.filter(w => w.missing);
          $('#audit').innerHTML = warnings.length
            ? '<details><summary class="warning">' +
              warnings.length +
              ' 项提醒' +
              (missing.length ? '，请先补齐 ' + missing.length + ' 份缺失素材。' : '') +
              '</summary>' +
              warningRows(warnings, plan) +
              '</details>'
            : '<small>已检查 ' + count + ' 份素材和片段引用</small>';
          $('#audit')
            .querySelectorAll('[data-jump]')
            .forEach(
              b =>
                (b.onclick = () => {
                  close();
                  select(b.dataset.jump, mode);
                })
            );
          $('[data-action="encode"]').disabled = !!missing.length;
        })
        .catch(message);
    }
    $('#outView').onchange = () => update(true);
    $('#outRange').onchange = $('#outStart').onchange = $('#outEnd').onchange = () => update(false);
    update(true);
    const fileName = ext => movieFilename(project, plan, start, end).replace(/\.mp4$/, ext);
    $('[data-action="export-chapters"]').onclick = () => {
      download(chapterText(plan, start, end), fileName('-章节.txt'));
    };
    $('[data-action="export-srt"]').onclick = () => {
      const text = srt(plan, project, start, end);
      if (!text) return message(new Error('所选范围没有可导出的字幕。'));
      download(text, fileName('.srt'), 'application/x-subrip');
    };
    $('[data-action="export-png"]').onclick = async () => {
      try {
        const { createPainter } = await import('./media.js');
        const canvas = document.createElement('canvas');
        canvas.width = 1920;
        canvas.height = 1080;
        const e = plan.entries.find(e => e.clip.id === currentId);
        const painter = createPainter(canvas);
        try {
          await painter.draw(project, e, displayed.local, displayed.full, true);
        } finally {
          painter.dispose();
        }
        const link = document.createElement('a');
        link.download = fileName('-' + (e.index + 1) + '.png');
        link.href = canvas.toDataURL();
        link.click();
      } catch (err) {
        message(err);
      }
    };
    $('[data-action="abort"]').onclick = () => activity.controller?.abort();
    $('[data-action="encode"]').onclick = async () => {
      let started, lastTitle;
      const options = {
        start,
        end,
        height: Number(get('#resolution')),
        onProgress(value, msg) {
          started ??= performance.now();
          const pct = value >= 1 ? '100%' : (Math.floor(value * 1000) / 10).toFixed(1) + '%';
          $('#encoding progress').value = value;
          $('#encoding p').textContent = pct + '　' + msg + remainingTime(value, performance.now() - started);
          if (lastTitle !== pct) {
            lastTitle = pct;
            document.documentElement.dataset.encoding = 'true';
            document.title = pct + ' · 正在导出 · ' + project.title;
          }
        },
      };
      const controller = (activity.controller = new AbortController());
      busy(true);
      $('#error').hidden = true;
      try {
        if (get('#outView') === 'dual') {
          const parent = await window.showDirectoryPicker({ mode: 'readwrite' });
          const folder = await exportEditions(project, editions, parent, { ...options, signal: controller.signal });
          close();
          toast('两个版本已保存到 ' + folder);
          return;
        }
        if (window.showSaveFilePicker)
          options.handle = await window.showSaveFilePicker({
            suggestedName: fileName('.mp4'),
            types: [{ description: 'MP4 视频', accept: { 'video/mp4': ['.mp4'] } }],
          });
        const result = await renderMovie(project, plan, { ...options, signal: controller.signal });
        close();
        toast('已导出 ' + result.filename);
      } catch (error) {
        if (error.name === 'AbortError' || controller.signal.aborted) $('#audit').textContent = '已取消导出。';
        else message(error);
      } finally {
        activity.controller = null;
        delete document.documentElement.dataset.encoding;
        document.title = (doc().dirty ? '• ' : '') + doc().project.title + ' · 人狼 Replay';
        busy(false);
        if (d.open) {
          if (get('#outView') === 'dual') $('#outRange').disabled = true;
          else {
            const e = plan.entries.find(e => e.clip.id === currentId);
            $('[data-action="export-png"]').disabled = !e || e.start < start || e.start >= end;
          }
        }
      }
    };
  }
  return { check, export: exportDialog };
}
