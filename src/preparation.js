import { uid } from './model.js';
import { applyVillageSkin, clearVillageSkin, addVillagePlayer, removeVillagePlayer, layoutVillageRoster, villageCharacter, setVillageNoteWidth, villageNoteWidth } from './village-kit.js';
import { assetURL } from './media/source.js';
import { openAvatarEditor, createAvatarSources } from './avatar-editor.js';
import { openPortraitEditor } from './portrait-editor.js';
import { makePortraitExpression } from './portrait-layout.js';
import { checkMediaFiles, readMediaFile } from './local-files.js';
import { ensureReplyLayers } from './replies.js';
import { scrubField } from './number-field.js';
import { SKIN_PARTS, suggestedPsdParts, defaultPsdCharacters, applyPsdImport, applyPsdReplyLayout } from './psd-template.js';
import { applyLibraryPortraitsToCharacter, autoMatchProjectPortraits, matchPortraitFolder, setPortraitAliases } from './portrait-library.js';
import { applyJinrouLog } from './script-import.js';
import { availableNightImage } from './scenery.js';

export const PREP_REGIONS = [['roster-area', '生存表区域'], ['portrait', '立绘区域'], ['speaker', '姓名文字区域'], ['subtitle', '台词区域'], ['note-body', '笔记文字区域'], ['day', '日期区域']];
export const PSD_TEMPLATE_URL = '/assets/village-final/templates/人狼演出模板.psd';

export function addCharacterPortraits(project, characterId, assetIds) {
  const person = project.characters.find(item => item.id === characterId);
  if (!person) throw new Error('人物已删除。');
  for (const assetId of assetIds) {
    const asset = project.assets.find(item => item.id === assetId && item.type === 'image');
    if (!asset) throw new Error('立绘图片不存在。');
  }
  if (person.expressions.length + assetIds.length > 200) throw new Error('每个人物最多200张立绘，请减少选择。');
  for (const assetId of assetIds) {
    const entry = makePortraitExpression(project, assetId);
    person.expressions.push(entry);
    if (!person.portraitId) { person.portraitId = assetId; person.defaultExpressionId = entry.id; }
  }
}

const node = (tag, className = '', text = '') => {
  const el = document.createElement(tag); el.className = className; if (text) el.textContent = text; return el;
};
function button(label, fn, primary = false, extraClass = '') {
  const cls = [primary ? 'prep-button prep-primary' : 'prep-button', extraClass].filter(Boolean).join(' ');
  const el = node('button', cls, label); el.type = 'button'; el.addEventListener('click', fn); return el;
}
function field(label, input) {
  const el = node('label', 'prep-field');
  el.append(node('span', '', label), input);
  return input.type === 'number' ? scrubField(el, input) : el;
}
function input(value, key, fn, type = 'text') {
  const el = node('input', 'prep-input'); el.type = type; el.value = String(value); el.dataset.prepField = key;
  el.addEventListener('change', () => fn(type === 'number' ? el.valueAsNumber : el.value)); return el;
}
function select(options, value, fn) {
  const el = node('select', 'prep-input'); for (const [id, label] of options) { const option = node('option', '', label); option.value = id; el.append(option); }
  el.value = value; el.addEventListener('change', () => fn(el.value)); return el;
}
function picture(src, label = '') { const img = node('img', 'prep-thumb'); img.src = assetURL(src); img.alt = label; return img; }

export async function fetchPortraitCatalog() {
  const response = await fetch('/api/portrait-library');
  if (!response.ok) throw new Error('读取内置立绘库失败。');
  const data = await response.json();
  setPortraitAliases(data.aliases);
  return data.characters || [];
}

export async function openPortraitLibraryDialog(ctx, characterId = '') {
  const session = ctx.getSession?.();
  let catalog;
  try {
    catalog = await fetchPortraitCatalog();
  } catch (error) {
    ctx.notify(error.message);
    return;
  }
  if (!catalog.length) {
    ctx.notify('请先在 Workspace/assets/立绘搜集 中放入按人物分组的图片。');
    return;
  }
  const p = ctx.getProject();
  const character = p.characters.find(c => c.id === characterId) || p.characters[0];
  const matched = character ? matchPortraitFolder(character.name, catalog) : null;
  let activeFolderId = matched?.id || catalog[0].id;
  const dialog = node('dialog', 'prep-psd s-library-dialog');
  const close = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove());

  function draw() {
    const entry = catalog.find(item => item.id === activeFolderId) || catalog[0];
    const header = node('h2', '', character ? `为「${character.name}」从立绘搜集库导入` : '浏览内置立绘搜集库');
    const sub = node('p', 'prep-hint', `立绘搜集目录共 ${catalog.length} 位角色 · 当前文件夹：${entry.folder}（${entry.count} 张差分）`);
    const folderSelect = select(catalog.map(item => [item.id, `${item.name}（${item.folder} · ${item.count}张）`]), activeFolderId, val => {
      activeFolderId = val;
      draw();
    });
    const grid = node('div', 's-library-grid');
    const selectedPaths = new Set(entry.files.slice(0, 14).map(f => f.path));
    const countLabel = node('span', 'prep-hint', `已勾选 ${selectedPaths.size} 张立绘`);

    for (const file of entry.files) {
      const card = node('label', 's-library-card');
      const box = node('input');
      box.type = 'checkbox';
      box.checked = selectedPaths.has(file.path);
      card.classList.toggle('is-selected', box.checked);
      box.addEventListener('change', () => {
        if (box.checked) selectedPaths.add(file.path);
        else selectedPaths.delete(file.path);
        card.classList.toggle('is-selected', box.checked);
        countLabel.textContent = `已勾选 ${selectedPaths.size} 张立绘`;
      });
      const img = picture(file.path, file.label);
      img.loading = 'lazy';
      card.append(box, img, node('span', '', file.label));
      grid.append(card);
    }

    const toolbar = node('div', 'prep-start-actions');
    toolbar.append(
      button('精选前 14 张', () => {
        selectedPaths.clear();
        entry.files.slice(0, 14).forEach(f => selectedPaths.add(f.path));
        grid.querySelectorAll('input[type="checkbox"]').forEach((cb, idx) => {
          cb.checked = idx < 14;
          cb.closest('.s-library-card')?.classList.toggle('is-selected', cb.checked);
        });
        countLabel.textContent = `已勾选 ${selectedPaths.size} 张立绘`;
      }),
      button('全选本夹', () => {
        selectedPaths.clear();
        entry.files.slice(0, 200).forEach(f => selectedPaths.add(f.path));
        grid.querySelectorAll('input[type="checkbox"]').forEach((cb, idx) => {
          cb.checked = idx < 200;
          cb.closest('.s-library-card')?.classList.toggle('is-selected', cb.checked);
        });
        countLabel.textContent = `已勾选 ${selectedPaths.size} 张立绘`;
      }),
      button('清空勾选', () => {
        selectedPaths.clear();
        grid.querySelectorAll('input[type="checkbox"]').forEach(cb => {
          cb.checked = false;
          cb.closest('.s-library-card')?.classList.toggle('is-selected', false);
        });
        countLabel.textContent = '已勾选 0 张立绘';
      }),
      countLabel
    );

    const content = node('div', 'prep-psd-content');
    content.append(field('选择立绘库角色目录', folderSelect), toolbar, grid);

    const actions = node('div', 'prep-dialog-actions');
    actions.append(
      button('取消', close),
      button('全员自动匹配立绘库', () => {
        if (session !== ctx.getSession?.()) { close(); return; }
        let summary = { matchedCharacters: 0, addedExpressions: 0 };
        if (ctx.commit('全员匹配内置立绘库', target => {
          summary = autoMatchProjectPortraits(target, catalog, { maxExpressions: 14 });
        }) !== false) {
          close();
          ctx.preview?.();
          ctx.notify(`已为 ${summary.matchedCharacters} 位角色自动匹配 ${summary.addedExpressions} 张立绘与差分。`);
        }
      }),
      button(character ? `导入到「${character.name}」` : '新建角色并导入', () => {
        if (session !== ctx.getSession?.()) { close(); return; }
        if (!selectedPaths.size) { ctx.notify('请至少勾选一张立绘图片。'); return; }
        let addedCount = 0;
        if (ctx.commit('从立绘库导入表情', target => {
          let targetCharId = character?.id;
          if (!targetCharId) {
            const player = addVillagePlayer(target, { name: entry.name });
            targetCharId = player.roster.characterId;
          }
          addedCount = applyLibraryPortraitsToCharacter(target, targetCharId, entry, { selectedPaths: [...selectedPaths] });
        }) !== false) {
          close();
          ctx.preview?.();
          ctx.notify(`已导入 ${addedCount} 张立绘差分。`);
        }
      }, true)
    );
    dialog.replaceChildren(header, sub, content, actions);
  }

  draw();
  document.body.append(dialog);
  dialog.showModal();
}

export function createPreparation(ctx) {
  let step = 'home', selected = '', busy = false, editing = false;
  let templateAvailable;
  let regionId = 'village-final-portrait';
  const startLabel = () => project().clips.length ? '返回对局脚本' : '开始编写发言';
  const project = () => ctx.getProject();
  const status = text => ctx.notify(text);
  const commit = (label, fn, keepControls = false) => {
    editing = true;
    let ok;
    try { ok = ctx.commit(label, fn); } finally { editing = false; }
    if (!keepControls || ok === false) render();
    return ok;
  };
  function fileButton(label, accept, fn, multiple = false) {
    const picker = node('input'); picker.type = 'file'; picker.accept = accept; picker.multiple = multiple; picker.hidden = true;
    picker.addEventListener('change', async () => {
      const files = [...(picker.files || [])]; if (!files.length) return;
      const session = ctx.getSession(); busy = true; render();
      try { await fn(files, session); } catch (error) { status(error.message); }
      finally { busy = false; picker.value = ''; render(); }
    });
    const row = node('div', 'prep-file'); row.append(button(label, () => picker.click()), picker); return row;
  }
  function checkSession(session) { if (session !== ctx.getSession()) throw new Error('工程已切换，请重新导入。'); }
  async function readImages(files, session) {
    checkSession(session); checkMediaFiles(project(), files);
    const assets = await Promise.all(files.map(file => readMediaFile(file, 'image')));
    checkSession(session); return assets;
  }
  function addImage(p, src, name) { const id = uid(); p.assets.push({ id, type: 'image', name, src }); return id; }
  async function readPsd(file, session, scope = 'scene') {
    if (file.size > 64 * 1024 * 1024) throw new Error('PSD需小于64 MiB。');
    busy = scope === 'reply' ? '正在读取引用框…' : '正在读取 PSD。首次生成日期和人数字形可能需要约一分钟。';
    render();
    const response = await fetch('/api/import-psd', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Replay-Import': '1', 'X-Replay-Import-Scope': scope }, body: file });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'PSD读取失败');
    checkSession(session);
    return result;
  }
  async function loadSampleReplayLog() {
    const session = ctx.getSession();
    busy = '正在读取工作区示例与立绘库…';
    render();
    try {
      const [sampleRes, portraitCatalog, nightImage] = await Promise.all([
        fetch('/api/sample-replay'),
        fetchPortraitCatalog().catch(() => []),
        availableNightImage(),
      ]);
      if (!sampleRes.ok) throw new Error('未能读取示例 Replay 日志。');
      const sample = await sampleRes.json();
      checkSession(session);
      if (!sample.days?.length) throw new Error('未找到可用的示例 Replay 日志文件。');
      const fullLog = sample.days.map(d => d.content).join('\n\n');
      let summary;
      if (commit('载入工作区示例对局', p => {
        if (p.layers.every(l => l.hidden || !l.assetId)) applyVillageSkin(p);
        p.title = '人狼对局 Replay';
        summary = applyJinrouLog(p, fullLog, {
          portraitCatalog, nightImage,
          autoCreateCharacters: true,
          includeNightChannels: true,
          syncPublicNotes: true,
          autoPauses: true,
        });
      }) !== false) {
        busy = false;
        ctx.start();
        status(`已载入示例对局：${summary.addedClips} 段脚本、${summary.createdCharacters} 位角色、${summary.voteRounds} 轮投票、${summary.replyCount} 张引用卡。`);
      }
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      render();
    }
  }
  function home(body) {
    body.className += ' prep-start';
    body.append(node('h1', '', '工程与素材'));
    const layout = node('div', 'prep-start-layout'), controls = node('div', 'prep-start-controls');
    const files = node('section', 'prep-action-card'), fileActions = node('div', 'prep-start-actions');
    fileActions.append(button(startLabel(), ctx.start, true), button('打开工程…', ctx.openProject));
    files.append(node('h2', '', '工程文件'), fileActions);
    const artwork = node('section', 'prep-action-card'), artActions = node('div', 'prep-start-actions');
    const upload = fileButton('选择布景 PSD…', '.psd', async ([file], session) => openPsd(await readPsd(file, session), file.name, session));
    const useBuiltin = button('使用内置布景模板', async () => {
      const session = ctx.getSession(); busy = true; render();
      try {
        const response = await fetch(PSD_TEMPLATE_URL);
        if (!response.ok) throw new Error('工作区模板读取失败，请确认 PSD 文件已放入 Workspace。');
        const file = await response.blob(); checkSession(session);
        openPsd(await readPsd(file, session), '人狼演出模板.psd', session);
      } catch (error) { status(error.message); }
      finally { busy = false; render(); }
    });
    const download = node('a', 'prep-download', '下载布景模板 PSD'); download.href = PSD_TEMPLATE_URL; download.download = '人狼演出模板.psd';
    artActions.append(upload);
    artwork.append(node('h2', '', '导入布景'), node('p', 'prep-hint', '从 PSD 读取背景、边框和名单头像。'), artActions);
    templateAvailable ??= fetch(PSD_TEMPLATE_URL, { method: 'HEAD' }).then(response => response.ok).catch(() => false);
    void templateAvailable.then(available => {
      if (!available || !artwork.isConnected) return;
      artActions.append(useBuiltin);
      artwork.append(download);
    });

    const logSection = node('section', 'prep-action-card'), logActions = node('div', 'prep-start-actions');
    logActions.append(
      button('导入人狼 Log (.md / 文本)…', () => {
        if (ctx.openLogImport) ctx.openLogImport();
      }),
      button('载入工作区示例', loadSampleReplayLog)
    );
    logSection.append(
      node('h2', '', '从人狼 Log 快速制作'),
      node('p', 'prep-hint', '识别多日人狼 Log 中的发言、引用、投票、处刑和夜间讨论，并匹配工作区立绘。'),
      logActions
    );

    controls.append(files, artwork, logSection);
    const example = node('figure', 'prep-template-example');
    const preview = node('img'); preview.alt = '乡间村道';
    example.append(preview, node('figcaption', '', '内置布景背景'));
    layout.append(controls); body.append(layout);
    preview.addEventListener('load', () => { if (layout.isConnected) layout.append(example); }, { once: true });
    preview.src = '/assets/village-final/background.png';
  }
  function skin(body) {
    body.append(node('h2', '', '边框与背景'));
    const layoutActions = node('div', 'prep-part-actions');
    layoutActions.append(button('使用内置边框', () => commit('选择内置边框', applyVillageSkin)), button('清空装饰', () => commit('清空布景装饰', clearVillageSkin)));
    body.append(layoutActions, node('h3', '', '从 PSD 更新'));
    const psdActions = node('div', 'prep-part-actions');
    psdActions.append(fileButton('从 PSD 提取图层…', '.psd', async (files, session) => {
      openPsd(await readPsd(files[0], session), files[0].name, session);
    }));
    psdActions.append(fileButton('从 PSD 更新引用框…', '.psd', async ([file], session) => {
      const document = await readPsd(file, session, 'reply');
      const panelId = suggestedPsdParts(document).replyPanel;
      if (!panelId) throw new Error('请在 PSD 中保留一个可见的「引用框」图层，再更新引用框。');
      const panel = document.layers.find(layer => layer.id === panelId);
      if (commit('从 PSD 更新引用框', p => applyPsdReplyLayout(p, document, panel)) !== false) status('已更新引用框图片与排版。');
    }));
    const images = node('div', 'prep-part-actions');
    body.append(psdActions, node('h3', '', '替换单张图片'), images);
    for (const [key, label] of SKIN_PARTS) {
      if (key !== 'replyPanel' && !project().layers.some(layer => layer.id === 'village-final-' + key)) continue;
      images.append(fileButton('更换' + label + '…', 'image/png,image/jpeg,image/webp', async (files, session) => {
        const [asset] = await readImages(files, session); if (!asset) return;
        commit('更换' + label, p => {
          const layer = key === 'replyPanel' ? ensureReplyLayers(p).find(item => item.replyPart === 'panel') : p.layers.find(item => item.id === 'village-final-' + key);
          p.assets.push(asset); layer.assetId = asset.id; layer.hidden = false;
        });
      }));
    }
  }
  async function addFromFiles(files, session) {
    if (project().layers.filter(layer => layer.roster).length + files.length > 30) throw new Error('本局最多30人，请分批选择。');
    const assets = await readImages(files, session);
    const prepared = [];
    for (const asset of assets) {
      const avatar = await createAvatarSources(asset.src); checkSession(session); prepared.push({ asset, avatar });
    }
    commit('导入本局人物', p => {
      if (p.layers.filter(layer => layer.roster).length + prepared.length > 30) throw new Error('本局最多30人，请分批选择。');
      p.assets.push(...assets);
      for (const item of prepared) {
        const name = item.asset.name.replace(/\.[^.]+$/, '').slice(0, 120) || '新人物';
        selected = addVillagePlayer(p, { name,
          aliveId: addImage(p, item.avatar.aliveSrc, name + '头像'), deadId: addImage(p, item.avatar.deadSrc, name + '退场') }).id;
      }
    });
  }
  function people(body, portraits = false) {
    body.append(node('h2', '', portraits ? '立绘与差分' : '本局人物'), node('p', 'prep-hint', portraits ? '每次可为一人选多张图，首次导入的第一张是默认立绘；也可一键从内置立绘搜集库匹配。' : '选头像修改姓名或取景。人物立绘在「立绘与差分」中添加。'));
    if (!portraits) body.append(fileButton('批量选择人物头像…', 'image/png,image/jpeg,image/webp', addFromFiles, true),
      button('添加空人物', () => commit('添加本局人物', p => { selected = addVillagePlayer(p, { name: `人物 ${p.characters.length + 1}` }).id; })),
      button('从内置立绘库添加人物…', () => void openPortraitLibraryDialog(ctx, '')));
    if (portraits && project().characters.length) {
      body.append(button('全员自动匹配立绘搜集库', async () => {
        const session = ctx.getSession();
        try {
          const catalog = await fetchPortraitCatalog();
          checkSession(session);
          let summary = { matchedCharacters: 0, addedExpressions: 0 };
          if (commit('全员匹配内置立绘库', p => {
            summary = autoMatchProjectPortraits(p, catalog, { maxExpressions: 14 });
          }) !== false) {
            status(`已为 ${summary.matchedCharacters} 位角色自动匹配 ${summary.addedExpressions} 张立绘差分。`);
          }
        } catch (error) { status(error.message); }
      }));
    }
    const players = project().layers.filter(layer => layer.roster), chosen = players.find(item => item.id === selected) || players[0];
    const list = node('div', 'prep-people');
    for (const player of players) {
      const el = button('', () => { selected = player.id; ctx.preview(); }); el.classList.toggle('is-selected', chosen?.id === player.id);
      const char = villageCharacter(project(), player);
      const asset = project().assets.find(item => item.id === (player.roster.alive || char?.portraitId)); if (asset) el.append(picture(asset.src));
      el.append(node('span', '', player.name)); list.append(el);
    }
    body.append(list);
    if (chosen) {
      const character = villageCharacter(project(), chosen);
      body.append(field('本局显示姓名', input(chosen.name, 'person-name', value => { if (value.trim()) commit('修改本局姓名', p => {
        p.layers.find(item => item.id === chosen.id).name = value; const current = p.characters.find(item => item.id === character?.id); if (current) current.name = value;
      }); })));
      if (portraits && character) {
        body.append(
          fileButton('批量导入这个人物的立绘…', 'image/png,image/jpeg,image/webp', async (files, session) => {
            if (character.expressions.length + files.length > 200) throw new Error('每个人物最多200张立绘，请减少选择。');
            const assets = await readImages(files, session); if (!assets.length) return;
            commit('批量导入人物立绘', p => { p.assets.push(...assets); addCharacterPortraits(p, character.id, assets.map(asset => asset.id)); });
          }, true),
          button('从内置立绘搜集库选择…', () => void openPortraitLibraryDialog(ctx, character.id))
        );
      }
      if (portraits && character && (character.portraitId || character.expressions.length)) {
        const current = character.expressions.find(item => item.id === character.defaultExpressionId && item.assetId === character.portraitId)?.id || '';
        if (character.expressions.length > 1 || (!current && character.expressions.length)) {
          const options = character.expressions.map(item => [item.id, item.name]);
          if (!current) options.unshift(['', character.portraitId ? '当前默认图' : '未设置']);
          body.append(field('默认立绘', select(options, current, value => {
            if (value) commit('更改默认立绘', p => {
              const person = p.characters.find(item => item.id === character.id), entry = person.expressions.find(item => item.id === value);
              person.portraitId = entry.assetId; person.defaultExpressionId = entry.id;
            });
          })));
        }
        body.append(button('调整基础比例与差分…', () => openPortraitEditor(ctx, character.id)));
      }
      if (!portraits && character) body.append(button('调整头像取景…', () => {
        const session = ctx.getSession();
        try { openAvatarEditor({ project: project(), assetId: chosen.roster.alive || character.portraitId, onError: error => status(error.message), onSave: avatar => {
          checkSession(session); commit('调整头像取景', p => {
            const layer = p.layers.find(item => item.id === chosen.id); if (!layer) throw new Error('人物已删除');
            const alive = addImage(p, avatar.aliveSrc, layer.name + '头像'), dead = addImage(p, avatar.deadSrc, layer.name + '退场');
            Object.assign(layer.roster, { alive, executed: dead, killed: dead }); layer.assetId = alive;
          });
        } }); } catch (error) { status(error.message); }
      }));
      const reorder = delta => commit('调整名单顺序', p => {
        const current = p.layers.find(item => item.id === chosen.id), all = p.layers.filter(item => item.roster), index = all.indexOf(current), other = all[index + delta];
        if (!other) return; const a = p.layers.indexOf(current), b = p.layers.indexOf(other); [p.layers[a], p.layers[b]] = [p.layers[b], p.layers[a]]; layoutVillageRoster(p);
      });
      if (!portraits) body.append(button('上移', () => reorder(-1)), button('下移', () => reorder(1)), button('移出本局名单', () => commit('移出本局名单', p => removeVillagePlayer(p, chosen.id))));
    } else body.append(node('p', 'prep-hint', '本局还没有人物。可以添加头像或空人物，也可以先写旁白。'));
    body.append(button(startLabel(), ctx.start, true), button(portraits ? '调整画面排版' : '配置人物立绘', () => { step = portraits ? 'review' : 'portraits'; ctx.preview(); }));
  }
  function review(body) {
    const p = project();
    body.append(node('h2', '', '画面排版'), node('p', 'prep-hint', '在预览中拖动区域，拖右下角调整大小。也可以在这里输入像素坐标。'));
    const regions = PREP_REGIONS.map(([key, label]) => ['village-final-' + key, label])
      .concat(p.layers.filter(layer => layer.replyPart).map(layer => [layer.id, layer.name]))
      .concat(p.layers.filter(l => l.note?.groupId === 'village-final-notes' && l.type === 'text' && l.id !== 'village-final-note-body').map(l => [l.id, l.name]))
      .filter(([id]) => p.layers.some(l => l.id === id));
    if (!regions.some(([id]) => id === regionId)) regionId = regions[0]?.[0];
    if (!regionId) return;
    const regionSelect = select(regions, regionId, id => { regionId = id; render(); });
    body.append(field('调整区域', regionSelect));
    const selectedLayer = p.layers.find(l => l.id === regionId);
    const editBox = (target, id, box) => {
      Object.assign(target.layers.find(l => l.id === id), box);
      if (id === 'village-final-roster-area') layoutVillageRoster(target);
    };
    const values = node('div', 'prep-coordinates');
    const outlines = new Map();
    const showBox = (outline, box) => Object.assign(outline.style, { left: box.x / p.width * 100 + '%', top: box.y / p.height * 100 + '%',
      width: box.w / p.width * 100 + '%', height: box.h / p.height * 100 + '%' });
    const syncFields = box => {
      for (const key of ['x', 'y', 'w', 'h']) values.querySelector(`[data-prep-field="region-${key}"]`).value = String(box[key]);
    };
    const syncBoxes = target => {
      for (const layer of target.layers) if (outlines.has(layer.id)) showBox(outlines.get(layer.id), layer);
      syncFields(target.layers.find(layer => layer.id === regionId));
    };
    for (const [key, title] of [['x','左'],['y','上'],['w','宽'],['h','高']]) {
      const position = input(selectedLayer[key], 'region-' + key, value => {
        if (Number.isFinite(value)) {
          if (commit('调整区域', target => editBox(target, regionId, { [key]: value }), true)) syncBoxes(project());
        } else syncBoxes(project());
      }, 'number');
      position.min = key === 'w' || key === 'h' ? '1' : '-32768';
      position.max = '32768';
      position.addEventListener('scrubpreview', () => ctx.previewNumeric(target => {
        editBox(target, regionId, { [key]: position.valueAsNumber });
        syncBoxes(target);
      }));
      position.addEventListener('scrubend', event => {
        ctx.clearNumericPreview();
        if (!event.detail.commit) syncBoxes(project());
      });
      values.append(field(title, position));
    }
    body.append(values);
    for (const [id, label] of regions) {
      const outline = node('div', 'prep-canvas-box'), tag = node('span', 'prep-box-label', label), grip = node('span', 'prep-box-grip');
      outline.classList.toggle('active', regionId === id);
      outlines.set(id, outline);
      showBox(outline, p.layers.find(l => l.id === id)); outline.append(tag, grip); ctx.overlay.append(outline);
      outline.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault(); regionId = id; regionSelect.value = id;
        for (const item of ctx.overlay.children) item.classList.toggle('active', item === outline);
        const layer = project().layers.find(l => l.id === id);
        syncFields(layer);
        const rect = ctx.overlay.getBoundingClientRect(), resize = e.target === grip;
        outline.setPointerCapture(e.pointerId);
        let next;
        const move = evt => {
          if (evt.pointerId !== e.pointerId) return;
          const dx = Math.round((evt.clientX - e.clientX) * p.width / rect.width), dy = Math.round((evt.clientY - e.clientY) * p.height / rect.height);
          next = { x: layer.x, y: layer.y, w: layer.w, h: layer.h };
          if (resize) { next.w = Math.max(8, layer.w + dx); next.h = Math.max(8, layer.h + dy); }
          else { next.x += dx; next.y += dy; }
          showBox(outline, next); syncFields(next); ctx.previewBox(target => editBox(target, id, next));
        };
        const finish = evt => {
          if (evt.pointerId !== e.pointerId) return;
          outline.onpointermove = outline.onpointerup = outline.onpointercancel = null;
          if (next && evt.type === 'pointerup') commit('调整' + label, target => editBox(target, id, next));
          else ctx.preview();
        };
        outline.onpointermove = move; outline.onpointerup = outline.onpointercancel = finish;
      });
    }
    const width = input(villageNoteWidth(p), 'note-width', value => commit('调整笔记板宽度', target => setVillageNoteWidth(target, Number(value))), 'range');
    width.min = '440'; width.max = '1400'; width.value = String(villageNoteWidth(p));
    width.addEventListener('input', () => ctx.previewBox(target => { setVillageNoteWidth(target, width.valueAsNumber); syncBoxes(target); }));
    body.append(field('笔记板宽度', width));
  }
  function openPsd(result, filename, session) {
    const dialog = node('dialog', 'prep-psd'), choices = suggestedPsdParts(result), panel = node('div', 'prep-psd-content');
    dialog.append(node('h2', '', '确认这一局，开始编写'), node('p', 'prep-hint prep-psd-filename', filename + ' · ' + result.width + ' × ' + result.height));
    const sources = result.layers.filter(item => item.src && !item.channel);
    const enlarge = layer => {
      const viewer = node('dialog', 'prep-preview-large');
      viewer.append(node('h2', '', layer.name), picture(layer.previewSrc || layer.src, layer.name),
        node('p', 'prep-hint', '按实际内容放大查看；导入仍保留原始尺寸和位置。'), button('关闭', () => viewer.close()));
      viewer.addEventListener('close', () => viewer.remove()); document.body.append(viewer); viewer.showModal();
    };
    const detected = SKIN_PARTS.filter(([key]) => choices[key]).map(([, label]) => label);
    const candidates = result.characters || [];
    const hasPeople = project().layers.some(layer => layer.roster);
    const summary = node('div', 'prep-import-summary');
    for (const [value, label] of [[detected.length, '布景组件'], [candidates.length, '位人物']]) {
      const stat = node('div'); stat.append(node('strong', '', String(value)), node('span', '', label)); summary.append(stat);
    }
    panel.append(summary, node('p', 'prep-hint', hasPeople ? '默认保留现有名单和立绘。要追加人物，请展开下方列表。' : '勾选人物只会加入名单和头像。需要立绘时，可在「立绘与差分」按人物导入。'));
    const components = node('details', 'prep-import-options');
    components.open = !detected.length;
    components.append(node('summary', '', '检查布景组件'), node('p', 'prep-hint', detected.length ? '已按层名选中：' + detected.join('、') + '。' : '未找到能唯一匹配的布景层，请选择对应组件。'));
    for (const [key, label] of SKIN_PARTS) {
      const thumb = node('div', 'prep-psd-preview'), warning = node('p', 'prep-warning');
      const update = value => {
        choices[key] = value; thumb.replaceChildren(); const layer = sources.find(item => item.id === value);
        if (layer) {
          const zoom = button('', () => enlarge(layer)); zoom.className = 'prep-preview-zoom';
          zoom.title = '点击放大查看'; zoom.setAttribute('aria-label', '放大查看' + layer.name);
          zoom.append(picture(layer.previewSrc || layer.src, layer.name)); thumb.append(zoom);
        }
        warning.textContent = (layer?.warnings || []).join(' ');
      };
      const value = choices[key] || '';
      components.append(field(label, select([['', '不使用'], ...sources.map(item => [item.id, `${item.visible ? '' : '[隐藏] '}${item.kind === 'group' ? '[整组] ' : ''}${item.name} (${item.w}×${item.h})`])], value, update)), thumb, warning); update(value);
    }
    panel.append(components);
    const peopleOptions = node('details', 'prep-import-options');
    const peopleSummary = node('summary', '', `本局人物 · 已选 ${candidates.length} 人`);
    peopleOptions.append(peopleSummary, node('p', 'prep-hint', '默认全选，取消不参加本局的人物。全部取消时只使用画面。'));
    const checked = defaultPsdCharacters(result);
    for (const candidate of candidates) {
      const row = node('label', 'prep-candidate'), checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.checked = true; checkbox.addEventListener('change', () => {
        checkbox.checked ? checked.add(candidate.id) : checked.delete(candidate.id);
        peopleSummary.textContent = `本局人物 · 已选 ${checked.size} 人`;
      });
      row.append(checkbox, picture(candidate.avatarSrc, candidate.name), node('span', '', candidate.name)); peopleOptions.append(row);
    }
    if (hasPeople) peopleOptions.append(node('p', 'prep-warning', '另加人物会把所有勾选项加入本局，包括同名人物。'), button('另加勾选人物并返回脚本', () => importSelection(true, false)));
    panel.append(peopleOptions);
    const message = node('p', 'prep-hint'); message.setAttribute('role', 'status');
    if (result.warnings?.length) {
      const warnings = node('details', 'prep-import-options prep-import-warnings');
      warnings.append(node('summary', '', `导入提示 · ${result.warnings.length} 项`));
      for (const warning of result.warnings) warnings.append(node('p', 'prep-warning', warning));
      panel.append(warnings);
    }
    let importing = false, closed = false;
    const close = () => dialog.close(); dialog.addEventListener('close', () => { closed = true; dialog.remove(); });
    const importSelection = async (start, artworkOnly = false) => {
      if (importing) return;
      importing = true; apply.disabled = adjust.disabled = true;
      message.textContent = '正在准备本局素材…';
      const controls = [...panel.querySelectorAll('input,select')]; controls.forEach(control => { control.disabled = true; });
      try {
        checkSession(session);
        const candidates = artworkOnly ? [] : (result.characters || []).filter(item => checked.has(item.id)), prepared = [];
        if (project().layers.filter(layer => layer.roster).length + candidates.length > 30) throw new Error('加入后超过30人，请取消部分人物后再导入。');
        for (const candidate of candidates) {
          const deadSrc = candidate.deadSrc || (await createAvatarSources(candidate.avatarSrc)).deadSrc;
          checkSession(session); if (closed) return;
          prepared.push({ ...candidate, deadSrc });
        }
        if (closed) return;
        if (commit('导入PSD素材与人物', p => {
          const ids = applyPsdImport(p, result, choices, prepared);
          if (ids.length) selected = ids[0];
        }) !== false) {
          close(); step = prepared.length ? 'portraits' : 'review';
          if (start) ctx.start(); else ctx.preview();
          status(`已导入素材${prepared.length ? `及${prepared.length}位人物` : ''}。`);
        } else message.textContent = '未能导入，请检查提示后重试。';
      } catch (error) { message.textContent = error.message; }
      finally { importing = false; apply.disabled = adjust.disabled = false; controls.forEach(control => { control.disabled = false; }); }
    };
    const apply = button(hasPeople ? '仅更新画面并返回脚本' : project().clips.length ? '应用并返回脚本' : '导入并开始编写', () => importSelection(true, hasPeople), true);
    const adjust = button(hasPeople ? '仅更新画面后继续调整' : '导入后继续调整', () => importSelection(false, hasPeople));
    const actions = node('div', 'prep-dialog-actions'); actions.append(button('取消', close), adjust, apply);
    dialog.append(panel, message, actions); document.body.append(dialog); dialog.showModal();
  }
  function render() {
    if (editing) return;
    ctx.overlay.replaceChildren();
    const open = new Set([...ctx.root.querySelectorAll('details[open]')].map(d => d.querySelector('summary')?.textContent));
    const focused = document.activeElement, key = focused?.dataset.prepField, scroll = ctx.root.scrollTop;
    ctx.root.dataset.preparationStep = step;
    const nav = node('div', 'prep-nav'); nav.append(node('h2', '', project().clips.length ? '本局设置' : '准备本局'));
    for (const [id, label] of [['home', '素材与开局'], ['skin', '边框与背景'], ['people', '本局人物'], ['portraits', '立绘与差分'], ['review', '画面排版']]) {
      const tab = button(label, () => { step = id; ctx.preview(); });
      if (id === step) tab.setAttribute('aria-current', 'step');
      nav.append(tab);
    }
    nav.append(node('p', 'prep-nav-note', `${project().layers.filter(layer => layer.roster).length} 位玩家，${project().clips.length} 段脚本`));
    if (step !== 'home') nav.append(button(startLabel(), ctx.start, true));
    ctx.nav.replaceChildren(nav);
    const body = node('div', 'prep-body');
    if (busy) {
      const message = node('p', 'prep-busy', typeof busy === 'string' ? busy : '正在读取素材，请稍候…');
      message.setAttribute('role', 'status');
      body.append(message);
    }
    else if (step === 'home') home(body); else if (step === 'skin') skin(body); else if (step === 'people') people(body); else if (step === 'portraits') people(body, true); else review(body);
    ctx.root.replaceChildren(body);
    for (const d of ctx.root.querySelectorAll('details')) if (open.has(d.querySelector('summary')?.textContent)) d.open = true;
    if (key) ctx.root.querySelector(`[data-prep-field="${key}"]`)?.focus({ preventScroll: true });
    ctx.root.scrollTop = scroll;
  }
  return { render, reviewing: () => step === 'review', selectedCharacterId: () => villageCharacter(project(), project().layers.find(layer => layer.id === selected) || project().layers.find(layer => layer.roster))?.id || '',
    reset() { step = 'home'; selected = ''; render(); }, setStep(value) { step = value; render(); } };
}
