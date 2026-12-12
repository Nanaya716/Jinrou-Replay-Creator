import { packProject, unpackProject } from './archive.js';
import { exportFileStem } from '../src/media/encoding.js';
import { blank } from './engine.js';
import { newSeason } from './cast.js';
import { Editor } from './edit.js';
import { parseScript, exampleScript, fromLegacy } from './importer.js';
import { choose, download, example, listProjects, openProject } from './local.js';
import { upload } from './media.js';
import { icon } from './icons.js';
import { $, btn, dialog, empty, field, h, message, toast } from './ui.js';
import { ok, cancel, get, raw, writeText, close, form } from './form.js';

export function projectWindows({ doc, p, d, file, change, activate, saved, showTab, activity }) {
  function newProject(mode = 'new') {
    const title = mode === 'rename' ? '修改工程名' : mode === 'copy' ? '另存副本' : '新建工程';
    const value = mode === 'new' ? '' : p().title + (mode === 'copy' ? ' · 副本' : '');
    form(
      title,
      field(
        '工程名称',
        raw('projectName', value, 'autofocus placeholder="例如　月下人狼 15D 猫村" maxlength="120"')
      ) +
        (mode === 'new' && p().cast.length
          ? '<label class="inline">沿用当前阵容、差分和布景<input id="reuse" type="checkbox"></label>'
          : '') +
        empty(
          mode === 'new'
            ? '默认创建空工程。沿用素材时会清空身份、剧本和所有对局信息。'
            : '工程保存在本机 Workspace/projects 内。'
        ),
      cancel + ok(),
      async () => {
        const name = get('#projectName');
        if (!name) throw new Error('请填写工程名称。');
        if (mode === 'rename') {
          change(project => {
            project.title = name;
          });
          close();
        } else {
          const next = new Editor(
            mode === 'copy' ? structuredClone(p()) : $('#reuse')?.checked ? newSeason(p(), name) : blank(name)
          );
          next.project.title = name;
          next.generation++;
          await activate(next, mode === 'copy');
          await saved();
        }
      }
    );
    $('#projectName').onkeydown = e => {
      if (!e.isComposing && e.key === 'Enter') d.querySelector('[data-action=confirm]').click();
    };
  }
  async function projects() {
    const rows = await listProjects();
    const item = r =>
      '<div class="project-record"><button data-open="' +
      h(r.id) +
      '">' +
      icon('file') +
      '<span><b>' +
      h(r.title) +
      '</b><small>' +
      (r.broken ? '无法读取' : h(new Date(r.updated).toLocaleString('zh-CN')) + '　' + r.count + ' 段') +
      '</small></span></button>' +
      (r.revision > 1 || r.broken
        ? '<button data-backup="' +
          h(r.id) +
          '" title="打开上一版，另存为独立工程">' +
          icon('undo') +
          '恢复上一版</button>'
        : '') +
      '</div>';
    dialog(
      '本地工程',
      '<div class="action-grid">' +
        btn('new', 'plus', '新建工程', 'outline') +
        btn('open-file', 'folder', '打开 JSON / ZIP', 'outline') +
        btn('copy-project', 'copy', '另存副本', 'outline') +
        btn('download', 'share', '下载 JSON', 'outline') +
        btn('psd', 'image', '导入 PSD 模板', 'outline') +
        '<a class="template" href="/templates/人狼演出模板.psd" download>下载示例 PSD ↗</a>' +
        '</div>' +
        btn('package', 'share', '备份工程与素材 · ZIP', 'primary wide') +
        '<h3>最近保存</h3><div class="project-list">' +
        (rows.map(item).join('') || empty('编辑后会自动保存在这里。')) +
        '</div>' +
        '<h3>原始工程</h3>' +
        btn('example', 'book', '4984 村 · 15D 猫听狂示例', 'outline wide') +
        empty('示例以副本打开。JSON 只记录相对路径，换电脑请备份 ZIP，包含所有频道、身份、立绘差分和配乐。'),
      '<a target="_blank" rel="noopener" href="/index.html">打开旧版工作台 ↗</a><span class="spacer"></span>' +
        btn('rename', 'edit', '修改工程名', 'outline')
    );
    d.querySelectorAll('[data-open],[data-backup]').forEach(
      button =>
        (button.onclick = async () => {
          try {
            const { open, backup } = button.dataset;
            if (open === doc().id && !doc().dirty) {
              close();
              return;
            }
            await activate(await openProject(open || backup, !!backup));
          } catch (e) {
            message(e);
          }
        })
    );
  }
  async function withPackage(title, run) {
    const controller = (activity.controller = new AbortController());
    dialog(
      title,
      '<div id="encoding"><progress max="1" value="0"></progress><p>正在准备工程…</p></div>',
      btn('abort', null, '取消', 'outline')
    );
    $('[data-action="abort"]').onclick = () => controller.abort();
    const progress = (n, count) => {
      $('#encoding progress').value = count ? n / count : 1;
      $('#encoding p').textContent = '素材 ' + n + ' / ' + count;
    };
    try {
      await run({ signal: controller.signal, progress });
      close();
    } catch (error) {
      if (error.name === 'AbortError') {
        close();
        toast('已取消。');
      } else {
        dialog(title, empty(error.message || '工程包处理失败。'), btn('close', null, '关闭', 'outline'));
      }
    } finally {
      activity.controller = null;
    }
  }
  async function packageProject() {
    const name = exportFileStem(p().title) + '.jinrou.zip';
    const handle = window.showSaveFilePicker
      ? await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description: 'Replay 工程与全部素材', accept: { 'application/zip': ['.zip'] } }],
        })
      : null;
    await withPackage('备份工程与素材', async options => {
      const sink = await handle?.createWritable();
      try {
        const blob = await packProject(p(), { ...options, sink });
        options.signal.throwIfAborted();
        if (sink) await sink.close();
        else download(blob, name, 'application/zip');
      } catch (e) {
        await sink?.abort().catch(() => {});
        throw e;
      }
      toast('已备份工程与全部关联素材。');
    });
  }
  async function chooseProject() {
    const [f] = await choose('.json,.zip');
    if (!f) return;
    if (/\.zip$/i.test(f.name)) {
      return withPackage('打开工程包', async options => {
        const project = await unpackProject(f, {
          ...options,
          install: (blob, path, signal) => {
            const file = new File([blob], path.split('/').at(-1), { type: blob.type });
            return upload(file, blob.type.split('/')[0], signal);
          },
        });
        await activate(new Editor(project));
        toast('已导入素材并打开工程副本。');
      });
    }
    if (f.size > 24 * 1024 * 1024) throw new Error('JSON 超过 24 MB，请确认文件类型。');
    const data = JSON.parse(await f.text());
    const project = data.version === 1 ? fromLegacy(data) : data.project || data;
    await activate(new Editor(project));
    toast(data.version === 1 ? '已转换旧工程，原文件未修改。' : '已打开工程副本。');
  }
  async function loadExample() {
    const next = await example();
    if (!next) throw new Error('尚未恢复 4984 村。请在仓库中运行 npm run sample。');
    await activate(next);
  }
  function importScript() {
    form(
      '导入剧本',
      '<div class="inline"><span>粘贴文字记录，或选择本地文件</span><div>' +
        btn('syntax', 'book', '填入示例', 'quiet') +
        btn('text-file', 'folder', '选文件', 'quiet') +
        '</div></div>' +
        writeText(
          'scriptRaw',
          '',
          'autofocus spellcheck="false" placeholder="第2天的白天到来了。&#10;小林：占卜师CO，青木○。&#10;青木：早上好！"'
        ) +
        '<div class="inline"><select id="insertAt"><option value="after">插入当前段之后</option><option value="end">追加到末尾</option><option value="new">作为新工程打开</option></select><span id="parseStats"></span></div>' +
        '<div id="parsed"></div><details><summary>频道、流程与投票写法</summary><pre>' +
        h(exampleScript) +
        '</pre></details>',
      cancel + ok('确认导入'),
      async () => {
        const { result, at, project } = parse();
        if (!result.clips.length) throw new Error('没有识别到片段。');
        if (result.cast.length > 30) throw new Error('识别出超过 30 名角色，请检查是否有被当作姓名的文字。');
        if (at === 'new') {
          const next = new Editor({ ...project, cast: result.cast, clips: result.clips });
          next.generation++;
          await activate(next);
        } else {
          change(project => {
            project.cast = result.cast;
            project.clips.splice(at, 0, ...result.clips);
            doc().view = 'all';
            return result.clips[0].id;
          });
          showTab('script');
          close();
        }
        toast('已导入 ' + result.clips.length + ' 段，可按视点预览。');
      },
      'wide-dialog'
    );
    const parse = () => {
      const mode = $('#insertAt').value;
      const project = mode === 'new' ? blank('导入的村庄') : p();
      const at =
        mode === 'new' ? 'new' : mode === 'after' && doc().entry ? doc().entry.index + 1 : project.clips.length;
      const result = parseScript($('#scriptRaw').value, {
        ...project,
        clips: project.clips.slice(0, at === 'new' ? 0 : at),
      });
      return { result, at, project };
    };
    const preview = () => {
      $('#error').hidden = true;
      $('#parsed').textContent = $('#parseStats').textContent = '';
      if (!get('#scriptRaw')) return;
      try {
        const { result: r, project } = parse();
        $('#parseStats').textContent =
          r.clips.length + ' 段 · 新增 ' + (r.cast.length - project.cast.length) + ' 人';
        $('#parsed').innerHTML =
          '<p>' +
          h(
            r.cast
              .slice(project.cast.length)
              .map(ch => ch.name)
              .join('、')
          ) +
          '</p>' +
          (r.warnings.length ? '<div class="warning">' + r.warnings.map(h).join('<br>') + '</div>' : '') +
          '<small>' +
          ['public', 'shared', 'wolf']
            .map((k, i) => ['公开', '共有', '人狼'][i] + ' ' + r.clips.filter(c => c.channel === k).length)
            .join('　') +
          '</small>';
      } catch (e) {
        message(e);
      }
    };
    $('#scriptRaw').oninput = $('#insertAt').onchange = preview;
    $('[data-action="syntax"]').onclick = () => {
      if (get('#scriptRaw')) {
        d.querySelector('details').open = true;
        d.querySelector('details').scrollIntoView();
        return;
      }
      $('#scriptRaw').value = exampleScript;
      preview();
    };
    $('[data-action="text-file"]').onclick = () =>
      file(
        async files => {
          $('#scriptRaw').value = (await Promise.all(files.map(f => f.text()))).join('\n');
          preview();
        },
        true,
        '.txt,.md,.log,.tsv'
      );
  }
  return {
    projects,
    rename: () => newProject('rename'),
    new: () => newProject(),
    'copy-project': () => newProject('copy'),
    package: packageProject,
    'open-file': chooseProject,
    example: loadExample,
    download: () => download(JSON.stringify(p(), null, 2), p().title + '.jinrou.json', 'application/json'),
    import: importScript,
  };
}
