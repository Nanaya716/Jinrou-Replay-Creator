import { skinFromPsd, replaceSkin } from './skin.js';
import { person, uid } from './engine.js';
import { matchPsd, readPsd } from './cast.js';
import { upload } from './media.js';
import { icon } from './icons.js';
import {
  $,
  $$,
  faceLabel,
  avatar,
  btn,
  dialog,
  empty,
  field,
  h,
  img,
  message,
  options,
  people,
  toast,
} from './ui.js';
import { ok, cancel, get, raw, writeText, close, form } from './form.js';

export function castWindows({ doc, p, d, file, change, focus, showTab, activity }) {
  function addCast(asSpeaker = false) {
    form(
      '添加角色',
      field('角色名，每行一人', writeText('names', '', 'autofocus placeholder="姓名 或 姓名｜真实身份"')) +
        empty('可用逗号、顿号或换行分隔。真实身份只显示在揭晓卡。'),
      cancel + ok('加入名单'),
      () => {
        const rows = get('#names')
          .split(/[\n,，、]+/)
          .filter(v => v.trim())
          .map(row => {
            const [name, role] = row.split(/[|｜]/).map(v => v.trim());
            return { ...person(name), role: role || '' };
          });
        if (!rows.length || rows.some(r => !r.name)) throw new Error('请填写角色名。');
        if (rows.length + p().cast.length > 30) throw new Error('名单最多容纳 30 人。');
        const all = [...p().cast, ...rows];
        if (new Set(all.map(ch => ch.name)).size < all.length) throw new Error('有重复的角色名，请先区分。');
        change((project, c) => {
          project.cast.push(...rows);
          if (asSpeaker && c) {
            c.speaker = rows[0].id;
            c.face = '';
            for (const cue of c.cues || []) delete cue.face;
          }
        });
        close();
        if (!asSpeaker) showTab('cast');
        else focus();
      }
    );
  }
  function editPerson(id) {
    const source = p().cast.find(ch => ch.id === id);
    const ch = structuredClone(source);
    const picture = (k, label) =>
      '<div><button class="art" data-picture="' +
      k +
      '">' +
      (ch[k] ? img(ch[k], label) : icon('plus')) +
      '</button><div class="inline">' +
      label +
      '<button data-remove="' +
      k +
      '" title="清除">' +
      icon('close') +
      '</button></div></div>';
    const faces = () =>
      ch.faces
        .map(
          (face, i) =>
            '<div class="asset-face">' +
            img(face.src, face.name) +
            raw('face-' + i, face.name, 'aria-label="差分名称"') +
            '<button data-remove-face="' +
            i +
            '" title="删除差分">' +
            icon('close') +
            '</button></div>'
        )
        .join('');
    function pull() {
      ch.name = get('#personName');
      ch.role = get('#role');
      ch.ending = get('#ending');
      ch.credit = get('#credit');
      for (const k of ['zoom', 'offsetX', 'offsetY']) ch[k] = Number($('#' + k).value);
      ch.faces.forEach((face, i) => {
        face.name = get('#face-' + i) || face.name;
      });
    }
    function draw() {
      const setting = (k, label, initial, min, max, step) =>
        field(
          label,
          raw(k, ch[k] ?? initial, 'type="number" min="' + min + '" max="' + max + '" step="' + step + '"')
        );
      form(
        '编辑角色',
        '<div class="pair">' +
          field('姓名', raw('personName', ch.name)) +
          field('真实身份 · 仅揭晓', raw('role', ch.role)) +
          '</div><div class="pair">' +
          field('结局 · 仅揭晓', raw('ending', ch.ending, 'placeholder="例　第 3 夜遇袭"')) +
          field('扮演者 · 可选', raw('credit', ch.credit)) +
          '</div><div class="art-grid">' +
          picture('avatar', '名单头像') +
          picture('portrait', '默认立绘') +
          '</div>' +
          '<div class="trio">' +
          setting('zoom', '缩放', 1, 0.1, 5, 0.05) +
          setting('offsetX', '水平位置', 0, -1800, 1800, 10) +
          setting('offsetY', '垂直位置', 0, -1080, 1080, 10) +
          '</div>' +
          '<div class="inline"><h3>表情差分 · ' +
          ch.faces.length +
          '</h3>' +
          btn('add-faces', 'plus', '批量导入', 'outline') +
          '</div><div class="asset-faces">' +
          faces() +
          '</div>',
        btn('delete-person', 'delete', '移出名单', 'quiet') + '<span class="spacer"></span>' + cancel + ok('应用'),
        () => {
          pull();
          if (!ch.name || p().cast.some(v => v.id !== id && v.name === ch.name))
            throw new Error('请填写不重复的姓名。');
          if (ch.zoom < 0.1 || ch.zoom > 5 || Math.abs(ch.offsetX) > 1800 || Math.abs(ch.offsetY) > 1080)
            throw new Error('立绘缩放或位置超出范围。');
          change(project => {
            project.cast[project.cast.findIndex(v => v.id === id)] = ch;
          });
          close();
        },
        'wide-dialog'
      );
      d.querySelectorAll('[data-picture]').forEach(
        b =>
          (b.onclick = () =>
            file(async ([f]) => {
              pull();
              ch[b.dataset.picture] = await upload(f);
              draw();
            }))
      );
      d.querySelectorAll('[data-remove]').forEach(
        b =>
          (b.onclick = () => {
            pull();
            ch[b.dataset.remove] = '';
            draw();
          })
      );
      $('[data-action="add-faces"]').onclick = () =>
        file(async files => {
          pull();
          const extra = [];
          for (const f of files)
            extra.push({ id: uid(), name: f.name.replace(/\.[^.]+$/, ''), src: await upload(f) });
          ch.faces.push(...extra);
          draw();
        }, true);
      d.querySelectorAll('[data-remove-face]').forEach(
        b =>
          (b.onclick = () => {
            const index = Number(b.dataset.removeFace),
              key = ch.faces[index].id;
            if (p().clips.some(c => c.face === key || c.cues?.some(cue => cue.face === key)))
              return message(new Error('此差分仍有台词在使用。'));
            pull();
            ch.faces.splice(index, 1);
            draw();
          })
      );
      $('[data-action="delete-person"]').onclick = () => {
        if (
          p().clips.some(
            c => c.speaker === id || c.target === id || c.ballots?.some(b => b.voter === id || b.target === id)
          )
        )
          return message(new Error('此角色仍有发言、投票或退场记录。'));
        change(project => {
          project.cast = project.cast.filter(v => v.id !== id);
        });
        close();
      };
    }
    draw();
  }
  async function batchPictures() {
    if (!p().cast.length) throw new Error('请先添加角色。');
    await file(async files => {
      const cast = p()
        .cast.slice()
        .sort((a, b) => b.name.length - a.name.length);
      const items = files.map(f => {
        const name = f.name.replace(/\.[^.]+$/, '');
        const match = cast.find(c => name.startsWith(c.name));
        const suffix = match ? name.slice(match.name.length).replace(/^[-_ ·]+/, '') : '';
        return {
          f,
          match,
          suffix,
          kind: /头像|avatar/i.test(suffix)
            ? 'avatar'
            : !suffix || /^(默认|立绘|portrait)$/i.test(suffix)
              ? 'portrait'
              : 'face',
        };
      });
      form(
        '批量配图',
        empty('文件名用「姓名」「姓名_头像」「姓名_表情名」。同名素材会更新，可手动改配或跳过。') +
          items
            .map(
              ({ f, match, kind }, i) =>
                '<div class="map-row"><span>' +
                h(f.name) +
                '</span><select id="match' +
                i +
                '">' +
                people(cast, match?.id, '跳过') +
                '</select><select id="kind' +
                i +
                '">' +
                options({ portrait: '立绘', avatar: '头像', face: '差分' }, kind) +
                '</select></div>'
            )
            .join(''),
        cancel + ok('导入已匹配图片'),
        async () => {
          const people = structuredClone(p().cast);
          const used = new Set();
          const pending = items
            .map((it, i) => ({ ...it, ch: people.find(c => c.id === get('#match' + i)), slot: get('#kind' + i) }))
            .filter(it => it.ch);
          if (!pending.length) throw new Error('请分配至少一张图片。');
          activity.importing = true;
          try {
            for (const { ch, slot, f, suffix } of pending) {
              const name = suffix || f.name;
              const key = [ch.id, slot, slot === 'face' ? name : ''].join('/');
              if (used.has(key)) throw new Error('同一角色的素材重复，请调整分配。');
              used.add(key);
              const src = await upload(f);
              if (slot === 'face') {
                const face = ch.faces.find(v => v.name === name);
                if (face) face.src = src;
                else ch.faces.push({ id: uid(), name, src });
              } else ch[slot] = src;
            }
            change(project => {
              project.cast = people;
            });
            close();
            toast('已匹配 ' + used.size + ' 张素材。');
          } finally {
            activity.importing = false;
          }
        },
        'wide-dialog'
      );
    }, true);
  }
  async function psd() {
    await file(
      async ([source]) => {
        dialog('读取 PSD', empty('正在本机读取原版框体、名单、立绘区、对白与笔记板…'));
        const document = await readPsd(source);
        const skin = await skinFromPsd(document);
        const data = matchPsd({ cast: [] }, document);
        const canMerge =
          new Set([...p().cast, ...data.cast].map(ch => ch.name.trim().normalize('NFKC'))).size <= 30;
        form(
          '导入 PSD 模板',
          (skin
            ? '<label class="inline">套用 PSD 框体与完整排版<input id="usePsdSkin" type="checkbox" checked></label>'
            : empty('没有识别到框体，原版画面排版会保留。')) +
            (data.background
              ? '<label class="inline">使用模板的白天背景<input id="usePsdBg" type="checkbox" checked></label>'
              : '') +
            (data.cast.length
              ? '<label class="inline">合并 ' +
                data.cast.length +
                ' 名角色与名单头像<input id="usePsdCast" type="checkbox" ' +
                (canMerge ? 'checked' : 'disabled') +
                '></label>' +
                empty(
                  canMerge
                    ? '同名角色沿用现有立绘、差分和台词。取消勾选可只更换版式。'
                    : '合并后超过 30 人，保留当前名单。'
                ) +
                '<div class="portrait-sample">' +
                data.cast.map(ch => '<div>' + avatar(ch) + '<span>' + h(ch.name) + '</span></div>').join('') +
                '</div>'
              : ''),
          cancel + ok('应用到当前工程'),
          () => {
            const useSkin = $('#usePsdSkin')?.checked,
              bg = $('#usePsdBg')?.checked,
              cast = $('#usePsdCast')?.checked;
            if (!useSkin && !bg && !cast) throw new Error('请至少选择一项。');
            change(project => {
              if (useSkin) replaceSkin(project, skin, source.name);
              if (bg) project.style.day = data.background;
              if (cast) project.cast = matchPsd(project, document).cast;
            });
            close();
            if (cast) showTab('cast');
          },
          'wide-dialog'
        );
      },
      false,
      '.psd'
    );
  }
  function faces() {
    const ch = doc().speaker,
      c = doc().item;
    if (!ch) throw new Error('请选择发言人。');
    const tile = (f, i) =>
      '<button title="' +
      h(f.name) +
      '" class="face-choice' +
      (c.face === f.id ? ' selected' : '') +
      '" data-face="' +
      h(f.id) +
      '">' +
      (img(f.src, f.name) || icon('person')) +
      '<span>' +
      h(i ? faceLabel(f.name, i - 1) : f.name) +
      '</span></button>';
    dialog(
      ch.name + ' · 表情',
      raw('findFace', '', 'type="search" placeholder="搜索差分" autofocus') +
        '<div class="face-grid">' +
        [{ id: '', name: '默认表情', src: ch.portrait || ch.avatar }, ...ch.faces].map(tile).join('') +
        '</div>',
      btn('manage-faces', 'edit', '管理角色与差分', 'outline') + '<span class="spacer"></span>' + cancel,
      'wide-dialog'
    );
    const tiles = $$('.face-choice');
    $('#findFace').oninput = () => {
      for (const b of tiles)
        b.hidden = !(b.textContent + ' ' + b.title).toLowerCase().includes(get('#findFace').toLowerCase());
    };
    $('[data-action="manage-faces"]').onclick = () => editPerson(ch.id);
    tiles.forEach(
      b =>
        (b.onclick = () => {
          change((project, c) => {
            c.face = b.dataset.face;
          });
          close();
        })
    );
  }
  return {
    'add-cast': () => addCast(),
    'new-speaker': () => addCast(true),
    'batch-pictures': batchPictures,
    editPerson,
    psd,
    faces,
  };
}
