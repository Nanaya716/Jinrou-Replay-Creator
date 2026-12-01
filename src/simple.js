import { frameAt, uid, makeLayer, isSceneClip, isLockedStage, scenePreviewTime, scenePresets, setScenePresets, pruneOrganization, timeline } from './model.js';
import { createSpeechEditor, pauseContext } from './script-editor/speech-editor.js';
import { assetURL } from './media/source.js';
import { createScriptList, segmentKind } from './script-editor/script-list.js';
import { fontOptions, fontFileInput, setLayerProperty } from './font-controls.js';
import { noteDefinition, noteState, setNoteState, noteGroups, showNoteGroup, moveNoteGroup, fitNewNoteGroup } from './notes.js';
import { PSD_DATE_GROUP, ROSTER_STATES, rosterDefinition, rosterState, rosterAssetId, rosterAliveCount, rosterCountText, isRosterCount, setRosterState } from './roster.js';
import { removeVillagePlayer, isVillageProject, makeVillageNoteBody, setVillageNoteWidth, villageNoteWidth, villageCharacter, VILLAGE_NOTE_LIMITS } from './village-kit.js';
import { openAvatarEditor } from './avatar-editor.js';
import { openScriptImportDialog } from './script-import-dialog.js';
import { setDefaultPortrait } from './portrait-layout.js';
import { richNoteEditor } from './rich-notes.js';
import { createScriptControls, node, field, select, number } from './script-editor/controls.js';
import { createOpeningEditor } from './script-editor/opening-editor.js';
import { createRevealEditor } from './script-editor/reveal-editor.js';
import { appendBallots, renderVoteEditor, voteSummary } from './script-editor/vote-editor.js';
import { renderExecutionEditor } from './script-editor/execution-editor.js';
import { openTransitionPresetDialog } from './script-editor/transition-presets.js';

const shortText = text => [...text].slice(0, 38).join('').replace(/\s+/g, ' ') || '输入发言…';
const segmentLabel = clip => isSceneClip(clip) ? clip.title || '自定义演出' : shortText(clip.text);
const meaningful = text => /[\p{L}\p{N}]/u.test(text || '');
const sceneElement = layer => layer.sceneText || layer.scenePortrait || layer.nightPart || layer.sceneBackground;
export function createSimple(ctx) {
  let tab = 'speech', activeId = '', rosterId = '', noteId = '', fontLayerId = '';
  let editing = false;
  const textFields = new Set(), folds = new Map();
  const controls = createScriptControls(ctx);
  const { glyph, button, iconButton, textArea, liveNumber } = controls;
  let villageBoxId = 'village-final-note-body';
  let presetDialog = null;
  const project = () => ctx.getProject();
  const selectedClip = () => {
    const p = project(), selection = ctx.getSelection();
    return (selection.type === 'clip' && p.clips.find(c => c.id === selection.ids[0]))
      || p.clips.find(c => c.id === activeId) || frameAt(p, ctx.getTime()).clip || p.clips[0];
  };

  const speechEditor = createSpeechEditor(ctx, controls, {
    editClip, render, preview, selectedClip, addSpeech: add, localImage, imageChoice,
  });
  const scriptList = createScriptList(ctx, controls, {
    selectSpeech(id) {
      tab = 'speech';
      choose(id);
    },
    selectNote(id, layer) {
      villageBoxId = layer.id;
      noteId = noteDefinition(layer).groupId;
      tab = 'notes';
      choose(id);
    },
    expressionFor: speechEditor.expressionFor,
    onPlayingClip(id) {
      const segment = ctx.root.querySelector('.s-segment');
      if (segment) segment.classList.toggle('is-playing', segment.dataset.speechId === id);
    },
  });
  const { updateTime } = scriptList;
  const openingEditor = createOpeningEditor(controls, {
    editClip, render, preview, imageChoice, previewNumeric: ctx.previewNumeric, textFamily: ctx.textFamily,
  });
  const revealEditor = createRevealEditor(controls, {
    editClip, render, preview,
    playFrom(clipId, offset) {
      const start = timeline(project()).find(span => span.clip.id === clipId)?.start ?? 0;
      ctx.seek?.(start + offset);
      ctx.play?.();
    },
  });

  function preview(id, position) {
    activeId = id;
    ctx.previewClip(id, position);
  }

  function commit(label, mutate, { keepInput = false, clipId = '', position } = {}) {
    editing = true;
    let accepted;
    try { accepted = ctx.commit(label, mutate); }
    finally { editing = false; }
    if (accepted === false || !keepInput) render();
    else refreshRows(clipId);
    if (accepted !== false && clipId) preview(clipId, position);
    return accepted;
  }

  function editClip(id, label, mutate, options) {
    return commit(label, p => {
      const clip = p.clips.find(item => item.id === id);
      if (clip) mutate(clip, p);
    }, { ...options, clipId: id });
  }

  function choose(id) {
    activeId = id;
    ctx.select('clip', [id]);
    const clip = project().clips.find(item => item.id === id);
    preview(id, clip?.opening ? { seconds: openingEditor.previewTime(clip) } : undefined);
  }

  function add(before = false) {
    const current = selectedClip();
    if (current) ctx.select('clip', [current.id]);
    ctx.addClip();
    const created = project().clips.find(c => c.id === ctx.getSelection().ids[0]);
    if (!created || created.id === current?.id) return;
    if (before && current) ctx.reorderClip(-1);
    activeId = created.id;
    preview(created.id);
    ctx.root.querySelector('[data-simple-field="speech-text"]')?.focus();
  }

  function openTransitionPresets() {
    presetDialog?.remove();
    ctx.pause?.();
    const session = ctx.getSession?.();
    presetDialog = openTransitionPresetDialog(controls, {
      presets: scenePresets(project()),
      readDefaults: ctx.readDefaultPresets,
      canSaveDefault: Boolean(ctx.writeDefaultPresets),
      onSave(draft, saveDefault) {
        if (session !== ctx.getSession?.()) return true;
        const selected = selectedClip();
        if (commit('修改流程预设', p => setScenePresets(p, draft)) === false) return false;
        if (selected) preview(selected.id);
        let saved = true;
        if (saveDefault) {
          try { saved = ctx.writeDefaultPresets(scenePresets(project())) !== false; }
          catch { saved = false; }
        }
        ctx.notify(saved ? '流程预设已保存。' : '工程预设已保存，本机默认未写入。');
        return true;
      },
    });
  }

  function sceneEditor(clip) {
    if (clip.opening) return openingEditor.render(clip, project());
    if (clip.sceneType === 'reveal') return revealEditor(clip, project());
    if (clip.sceneStyle === 'preset' && clip.sceneType === 'vote') {
      return renderVoteEditor(clip, project(), controls, { editClip, preview, commit, choose, addSpeech: add });
    }
    if (clip.sceneStyle === 'preset' && clip.sceneType === 'execution') {
      return renderExecutionEditor(clip, controls, {
        getProject: project, editClip, preview, commit, notify: ctx.notify, addNightDiscussion: ctx.addNightDiscussion, addSpeech: add,
      });
    }
    if (isVillageProject(project()) && clip.sceneType === 'night' && clip.sceneStyle === 'replay' && !clip.results.some(row => row.shot === 'investigation')) return villageNight(clip);
    const id = clip.id;
    const standalone = clip.presentation === 'standalone';
    const replay = clip.sceneStyle === 'replay';
    const locked = isLockedStage(clip);
    const vote = replay && clip.sceneType === 'vote';
    const night = replay && clip.sceneType === 'night';
    const still = at => ({ seconds: scenePreviewTime(clip, at) });
    const edit = (label, mutate, keepInput = false, seconds) => editClip(id, label, mutate,
      { keepInput, position: standalone ? still(seconds) : undefined });
    const title = textArea(clip.title, value => edit('修改演出标题', item => { item.title = value; }, true), 'scene-title', 1);
    title.maxLength = 200;
    const content = node('div', 's-editor s-scene-editor', [
      locked && node('p', 's-font-note', '固定黑底居中文字与淡入淡出；可修改内容与公布时间。'),
      field(night ? '片段名称' : '画面标题', title),
      field('时长 / 秒', number(clip.duration, 0.1, 43200, value => {
        if (clip.results.some(line => line.at >= value)) { ctx.notify('有公布记录在新时长之外，请先调整出现时间。'); render(); return; }
        if (clip.tallyAt >= value) { ctx.notify('计票时间须早于片段结束。'); render(); return; }
        if (vote && clip.blackoutAt >= value) { ctx.notify('请先把黑场开始时间移到新段末之前。'); render(); return; }
        edit('修改演出时长', item => { item.duration = value; });
      }, 'scene-duration')),
      field(standalone ? '开场文字' : '画面文字', textArea(clip.text, value => edit('修改演出文字', item => { item.text = value; }, true), 'scene-copy', 2)),
    ]);
    if (clip.sceneType === 'vote') {
      const votes = node('section', 's-ballots', [node('h3', '', '逐人记票')]);
      const timing = node('details', 's-vote-timing', [node('summary', '', '计票与黑场时间')]);
      if (replay) {
        votes.append(field('处刑者（标红该行）', textArea(clip.executionTarget || '', value => edit('指定处刑者', item => { item.executionTarget = value; }, true, clip.tallyAt), 'execution-target', 1)),
          node('p', 's-font-note', '标红由作者指定；处刑或复投文字在下方公布里填写。'));
        timing.append(field('第几秒开始黑场', number(clip.blackoutAt ?? clip.duration, 0, clip.duration, value => {
          if (value >= clip.duration || value <= (clip.tallyAt ?? 0) || clip.results.some(result => result.at >= value)) { ctx.notify('黑场须晚于计票和公布、早于段末。'); render(); return; }
          edit('调整投票黑场', item => { item.blackoutAt = value; }, false, value);
        }, 'blackout-at')));
      }
      if (standalone) timing.append(field('第几秒显示票数', number(clip.tallyAt ?? 0, 0, clip.duration, value => {
        if (value >= clip.duration) { ctx.notify('计票时间须早于片段结束。'); render(); return; }
        if (vote && (value >= (clip.blackoutAt ?? clip.duration) || clip.results.some(result => result.at <= value))) { ctx.notify('计票须早于公布和黑场。'); render(); return; }
        edit('修改计票时间', item => { item.tallyAt = value; }, false, value);
      }, 'tally-at')));
      appendBallots(votes, clip, edit, project(), controls);
      if (standalone) votes.append(button('预览计票', () => preview(id, still(clip.tallyAt ?? 0)), 'play'));
      if (timing.children.length > 1) votes.append(timing);
      content.append(votes);
    }
    const rows = node('div', 's-results');
    for (const [i, line] of clip.results.entries()) {
      const legacyReport = night && line.shot === 'investigation';
      if (night) {
        const shots = [['', '夜间消息'], ['victim', '发现死者'], ['black', '黑场']];
        if (legacyReport) shots.push(['investigation', '双人调查报告（旧工程）']);
        rows.append(field('镜头 ' + (i + 1), select(shots,
          line.shot || '', value => edit('更换夜晚镜头', item => {
            const result = item.results[i];
            if (value) result.shot = value;
            else { delete result.shot; result.text ??= ''; }
            if (legacyReport && value !== 'investigation') {
              delete result.rightText;
              delete result.rightAssetId;
            }
          }, false, line.at), 'result-shot-' + i)));
      }
      const black = night && line.shot === 'black';
      rows.append(node('div', 's-result-row', [
        field('第几秒', number(line.at, 0, clip.duration, value => {
          if (value >= clip.duration) { ctx.notify('出现时间须早于片段结束。'); render(); return; }
          if (vote && (value <= (clip.tallyAt ?? 0) || value >= (clip.blackoutAt ?? clip.duration))) { ctx.notify('公布须晚于计票、早于黑场。'); render(); return; }
          edit('调整公布时间', item => { item.results[i].at = value; item.results.sort((a,b) => a.at - b.at); }, false, value);
        }, 'result-at-' + i)),
        !black && field(legacyReport ? '左方报告' : '公布内容', textArea(line.text || '', value => edit({ textEdit: 'result' }, item => { item.results[i].text = value; }, true, line.at), 'result-text-' + i, 2)),
        iconButton('删除第 ' + (i + 1) + ' 条公布', () => edit('删除公布内容', item => item.results.splice(i, 1)), 'trash'),
      ]));
      if (standalone) {
        rows.append(node('div', 's-result-art', [
          !locked && !black && imageChoice(legacyReport ? '左方立绘' : '本幕配图', line.assetId || '', assetId => edit('更换公布配图', item => {
            if (assetId) item.results[i].assetId = assetId; else delete item.results[i].assetId;
          }, false, line.at), 'result-art-' + i, '仅文字', true),
          legacyReport && field('右方报告', textArea(line.rightText || '', value => edit({ textEdit: 'rightReport' }, item => { item.results[i].rightText = value; }, true, line.at), 'result-right-text-' + i, 2)),
          !locked && legacyReport && imageChoice('右方立绘', line.rightAssetId || '', assetId => edit('更换右方立绘', item => {
            if (assetId) item.results[i].rightAssetId = assetId; else delete item.results[i].rightAssetId;
          }, false, line.at), 'result-right-art-' + i, '仅文字', true),
          button('预览这幕', () => preview(id, still(line.at)), 'play'),
        ]));
      }
    }
    rows.append(button('添加定时公布', () => edit('添加定时公布', item => {
      const last = item.results.at(-1);
      const end = vote ? item.blackoutAt ?? item.duration : item.duration;
      let at = last ? Math.max(last.at, Math.min(last.at + 1, Math.floor((end - 0.001) * 10) / 10)) : standalone ? Math.floor(item.duration * 5) / 10 : 0;
      if (vote) at = last ? Math.max(last.at, Math.min(last.at + 1, end - 1 / project().fps)) : ((item.tallyAt ?? 0) + end) / 2;
      item.results.push({ at, text: '' });
    }), 'plus'));
    content.append(rows);
    if (!locked) {
      const media = node('details', 's-scene-media', [node('summary', '', '本段素材与声音')]);
      const input = node('input');
      input.type = 'file'; input.multiple = true; input.accept = 'image/*,video/*,audio/*'; input.hidden = true;
      input.addEventListener('change', async () => {
        const session = ctx.getSession?.();
        const assets = await ctx.importFiles?.(input.files);
        for (const assetId of assets || []) {
          if (session !== ctx.getSession?.() || !project().clips.some(item => item.id === id)) break;
          await ctx.addSceneAsset(assetId, id);
        }
      });
      media.append(field('本段素材', select([['', '从素材箱选择…'], ...project().assets.map(a => [a.id, a.name])], '', assetId => {
        if (assetId) void ctx.addSceneAsset(assetId, id);
      }, 'scene-asset')), button('从电脑添加…', () => input.click(), 'upload'), input);
      for (const layer of project().layers.filter(item => item.clipId === id && !sceneElement(item) && !item.hidden)) {
        media.append(button(layer.name, () => { preview(id, 'start'); ctx.select('layer', [layer.id]); }, layer.type));
      }
      content.append(media);
    }
    if (['vote','night'].includes(clip.sceneType)) content.append(button('更新本段玩家状态', () => setTab('players'), 'users'));
    if (clip.sceneType === 'execution') content.append(button('夜间讨论…', () => ctx.addNightDiscussion?.(id), 'night'));
    content.append(button('接下一句', () => add(), 'plus', 's-add s-next-speech'));
    return content;
  }

  function speech(body) {
    const p = project(), active = selectedClip();
    if (active) activeId = active.id;
    if (!active) {
      body.append(node('div', 's-empty-script', [node('h2', '', '写下第一句'), node('p', 's-guidance', '选择发言者，输入台词，再接下一句。人物和画面可以稍后补充。'),
        button('写第一句', () => add(), 'plus', 's-add s-next-speech'), button('配置本局素材', () => ctx.openPreparation?.('home'), 'settings')]));
      return;
    }
    const content = node('article', 's-segment', [
      node('div', 's-segment-heading', [
        node('h2', '', `第 ${p.clips.indexOf(active) + 1} 段 · ${segmentKind(active)}`),
        node('p', 's-segment-name', isSceneClip(active) ? segmentLabel(active) : p.characters.find(c => c.id === active.characterId)?.name || '旁白'),
      ]),
      isSceneClip(active) ? sceneEditor(active) : speechEditor.render(active),
    ]);
    content.dataset.speechId = active.id;
    body.append(content);
  }

  function layerPropertyEditor(layerId, label) {
    return (key, value, preview = false) => {
      const apply = p => {
        const layer = p.layers.find(item => item.id === layerId);
        if (!layer) return;
        setLayerProperty(layer, key, value);
        if (value === undefined) delete layer[key];
      };
      return preview ? ctx.previewNumeric?.(apply) : commit(label, apply);
    };
  }

  function typography(layer, update, note = false) {
    const key = (prop, common) => note ? 'note-box-' + prop + '-' + layer.id : common || 'font-' + prop;
    const numeric = (label, prop, fallback, min, max, common) => field(label,
      liveNumber(layer[prop] ?? fallback, min, max, (value, preview) => update(prop, value, preview),
        key(prop, common), prop === 'letterSpacing' || prop === 'strokeWidth' ? 0.1 : 1));
    const choice = (label, prop, fallback, options, common) => field(label,
      select(options, layer[prop] ?? fallback, value => update(prop, value), key(prop, common)));
    const color = (label, prop, fallback) => {
      const input = node('input', 's-input'); input.dataset.simpleField = key(prop);
      const value = layer[prop] || fallback;
      input.type = /^#[\da-f]{6}$/i.test(value) ? 'color' : 'text'; input.value = value;
      input.addEventListener('change', () => update(prop, input.value));
      return field(label, input);
    };
    const content = node('div', 's-type-controls');
    const family = node('div', 's-type-family', [field('字体', select(fontOptions(project(), layer),
      layer.psdFontName ? 'psd-source' : layer.fontFamily || 'sans', value => update('fontFamily', value), key('fontFamily', 'font-family')))]);
    if (ctx.importFont) {
      const picker = fontFileInput(ctx, layer.id);
      family.append(button('导入字体…', () => picker.click(), 'upload', 's-import-font'), picker);
    }
    const size = layer.fontSize ?? 32;
    const metrics = node('div', 's-type-metrics', [
      numeric('字号 / px', 'fontSize', size, 6, 600, 'font-size'),
      numeric('字距 / px', 'letterSpacing', 0, -30, 100),
      numeric('行距 / px', 'lineHeight', size * 1.45, 1, 1200),
    ]);
    const more = node('details', 's-type-more', [node('summary', '', '更多文字样式')]);
    more.dataset.foldKey = 'type-more-' + layer.id;
    const metrics2 = node('div', 'note-geometry-grid', [
      choice('字重', 'fontWeight', '400', [['400', '常规'], ['600', '半粗'], ['700', '粗体']]),
      choice('字形', 'fontStyle', 'normal', [['normal', '正体'], ['italic', '斜体']]),
      choice('对齐', 'textAlign', 'left', [['left','左对齐'],['center','居中'],['right','右对齐']]),
      color('文字颜色', 'color', '#ffffff'),
      field('字宽 / %', liveNumber((layer.textScaleX ?? 1) * 100, 10, 1000, (value, preview) => update('textScaleX', value / 100, preview), key('textScaleX'))),
      numeric('描边 / px', 'strokeWidth', 0, 0, 30),
      color('描边颜色', 'strokeColor', '#ffffff'),
    ]);
    if (layer.type === 'text' && noteDefinition(layer) && layer.id !== 'village-final-day') {
      metrics2.append(numeric('段后距 / px', 'paragraphSpacing', 0, 0, 1200));
    }
    more.append(metrics2);
    content.append(family, metrics, more);
    return content;
  }

  function fontSettings(body) {
    const p = project(), layers = p.layers.filter(layer => ['text', 'name', 'subtitle'].includes(layer.type) && !isLockedStage(p.clips.find(clip => clip.id === layer.clipId)));
    if (!layers.length) return;
    const layer = layers.find(item => item.id === fontLayerId) || layers.find(item => item.type === 'subtitle') || layers[0];
    const label = item => item.type === 'text' ? item.name : `${item.name}（${item.clipId ? '指定发言' : '全部发言'}）`;
    const update = layerPropertyEditor(layer.id, '调整文字字体');
    const content = node('div', 's-font-controls', [
      field('要改的文字', select(layers.map(item => [item.id, label(item)]), layer.id, value => { fontLayerId = value; render(); }, 'font-target')),
      typography(layer, update),
    ]);
    if (layer.type === 'subtitle') content.append(field('字幕出现', select([['wipe', '连续蒙版（逐行）'], ['typewriter', '逐字出现（旧版）']], layer.subtitleReveal || 'typewriter', value => update('subtitleReveal', value), 'subtitle-reveal')));
    if (layer.type === 'name') content.append(node('p', 's-font-note', '图片名牌不受字体设置影响。'));
    body.append(node('details', 's-fonts', [node('summary', '', '字体与字幕'), content]));
  }

  function imageChoice(label, value, change, key, blank = '未选择', charactersFirst = false) {
    const p = project(), asset = p.assets.find(a => a.id === value);
    const portraits = charactersFirst ? p.characters.filter(c => p.assets.some(a => a.id === c.portraitId && a.type === 'image')).map(c => [c.portraitId, `${c.name} · 默认立绘`]) : [];
    const thumb = node('div', 's-image-thumb', asset ? [] : [glyph('image')]);
    if (asset) {
      const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; image.loading = 'lazy'; thumb.append(image);
    }
    const controls = node('div', 's-image-controls', [
      field(label, select([...(blank ? [['', blank]] : []), ...portraits, ...p.assets.filter(a => a.type === 'image' && !portraits.some(([id]) => id === a.id)).map(a => [a.id, a.name])], value, change, key)),
    ]);
    if (ctx.importFiles) {
      const picker = node('input');
      picker.type = 'file'; picker.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/x-icon'; picker.hidden = true;
      picker.addEventListener('change', async () => {
        if (!picker.files?.length) return;
        const session = ctx.getSession?.();
        try {
          const ids = await ctx.importFiles(picker.files);
          if (session !== ctx.getSession?.()) return;
          if (ids?.[0]) change(ids[0]);
        } catch (error) { ctx.notify('图片导入失败。' + error.message); }
      });
      controls.append(button('本地图片', () => picker.click(), 'upload', 's-local-image'), picker);
    }
    return node('div', 's-image-choice', [thumb, controls]);
  }

  function rosterStatus(layer, active) {
    const p = project(), definition = rosterDefinition(p, layer), state = rosterState(p, layer, active?.id);
    const explicit = definition.changes.find(item => item.clipId === active?.id)?.state;
    const choices = node('div', 's-roster-states');
    choices.dataset.simpleField = 'roster-state-' + layer.id;
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', `${layer.name}的${active ? '本段状态' : '初始状态'}`);
    for (const [value, label] of ROSTER_STATES) {
      const choice = button(label, () => {
        if ((active ? explicit : state) === value) return;
        commit('修改玩家状态', target => {
          const current = target.layers.find(item => item.id === layer.id);
          if (current) setRosterState(target, current, active?.id || '', value);
        }, { clipId: active?.id });
      });
      choice.dataset.rosterState = value;
      choice.setAttribute('aria-pressed', String(value === state));
      choices.append(choice);
    }
    const content = node('section', 's-roster-status', [node('h3', '', active ? '从本段开始的状态' : '初始状态'), choices]);
    if (active) content.append(node('p', 's-font-note', '点选后从本段开始生效，持续到下一次修改。'));
    if (active && explicit) {
      const reset = button('取消本段状态修改', () => commit('取消本段状态修改', target => {
        const current = target.layers.find(item => item.id === layer.id);
        if (current) setRosterState(target, current, active.id, '');
      }, { clipId: active.id }));
      reset.dataset.simpleField = 'roster-reset-' + layer.id;
      content.append(reset);
    }
    return content;
  }

  function rosterSettings(body, active) {
    if (isVillageProject(project())) return villagePlayers(body, active);
    const p = project(), players = p.layers.filter(layer => rosterDefinition(p, layer));
    const chosen = players.find(layer => layer.id === rosterId) || players[0];
    const content = node('section', 's-roster', [node('div', 's-heading', [node('h2', '', '玩家')])]);
    if (active) content.append(field('生效片段', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), active.id, value => { choose(value); render(); }, 'roster-clip')),
      node('p', 's-font-note', '选人物，再设置他从本段开始的状态。'));
    const grid = node('div', 's-roster-grid');
    for (const layer of players) {
      const state = rosterState(p, layer, active?.id);
      const asset = p.assets.find(a => a.id === rosterAssetId(p, layer, active?.id));
      const tile = button('', () => {
        rosterId = layer.id;
        const fold = ctx.root.querySelector('.s-roster-replace');
        if (fold) fold.open = true;
        folds.set('s-roster-replace', true); render();
      }, '', `s-roster-person${layer.id === chosen?.id ? ' is-selected' : ''}${state === 'alive' ? '' : ' is-dead'}`);
      tile.dataset.simpleField = layer.id;
      tile.title = `${layer.name} · 配置头像`;
      tile.setAttribute('aria-label', tile.title);
      tile.setAttribute('aria-pressed', String(layer.id === chosen?.id));
      if (asset) {
        const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; image.loading = 'lazy'; tile.append(image);
      }
      tile.append(node('span', '', layer.name));
      grid.append(node('div', 's-roster-entry', [tile, node('span', 's-roster-state-label', ROSTER_STATES.find(([id]) => id === state)[1])]));
    }
    content.append(grid);
    if (chosen) {
      const definition = rosterDefinition(p, chosen);
      const update = (label, mutate) => commit(label, target => {
        const current = target.layers.find(item => item.id === chosen.id);
        if (!current) return;
        current.roster ||= structuredClone(rosterDefinition(target, current));
        mutate(current, target);
      });
      const name = textArea(chosen.name, value => { if (value.trim()) update('修改玩家名称', current => { current.name = value; }); }, 'roster-name', 1);
      name.maxLength = 200;
      content.append(rosterStatus(chosen, active));
      const replacements = node('details', 's-roster-replace', [node('summary', '', '姓名与头像图片'),
        field('玩家', select(players.map(layer => [layer.id, layer.name]), chosen.id, value => { rosterId = value; render(); }, 'roster-person')),
        field('名称', name), field('初始状态', select(ROSTER_STATES, definition.initial, value => update('修改初始状态', (current, target) => setRosterState(target, current, '', value)), 'roster-initial')),
      ]);
      const images = node('div', 's-roster-images');
      for (const [state, label] of ROSTER_STATES) images.append(imageChoice(`${label}头像`, definition[state], value => update('更换玩家头像', current => {
        current.roster[state] = value;
        if (state === current.roster.initial) current.assetId = value || current.roster.alive || '';
      }), `roster-image-${state}`, state === 'alive' ? '未选择图片' : '使用生存头像'));
      replacements.append(images);
      if (definition.executed && definition.executed === definition.killed) replacements.append(node('p', 's-font-note', '此玩家目前共用一张退场图；白天、夜晚头像可分别替换。'));
      replacements.append(node('p', 's-font-note', '未设置退场图片时显示生存头像。图片设置用于整局；上方状态按片段切换。'),
        button('移除这位玩家', () => commit('移除玩家头像', target => {
          const current = target.layers.find(item => item.id === chosen.id);
          if (current) setRosterState(target, current, '', 'executed');
          target.layers = target.layers.filter(item => item.id !== chosen.id);
        }), 'trash', 's-danger'));
      content.append(replacements);
    }
    content.append(button('添加玩家头像', () => {
      const layer = makeLayer('image', `玩家 ${players.length + 1}`), last = players.at(-1);
      Object.assign(layer, { x: last ? last.x : 20, y: last ? Math.min(p.height - last.h, last.y + last.h + 8) : 80, w: last?.w || 128, h: last?.h || 78,
        roster: { alive: '', executed: '', killed: '', initial: 'executed', changes: [] } });
      rosterId = layer.id;
      const fold = ctx.root.querySelector('.s-roster-replace');
      if (fold) fold.open = true;
      folds.set('s-roster-replace', true);
      commit('添加玩家头像', target => { target.layers.push(layer); setRosterState(target, layer, '', 'alive'); });
    }, 'plus'));
    const counts = p.layers.filter(layer => layer.type === 'text' && !layer.replyText && !layer.replyPart && !sceneElement(layer));
    if (counts.length) content.append(field('生存人数文字', select([['', '不自动统计'], ...counts.map(layer => [layer.id, layer.name])], counts.find(isRosterCount)?.id || '', value => commit('绑定生存人数', target => {
      for (const layer of target.layers.filter(item => item.type === 'text' && !item.replyText && !item.replyPart && !sceneElement(item))) {
        layer.rosterCount = layer.id === value ? { mode: 'alive' } : false;
        if (layer.rosterCount) layer.text = String(rosterAliveCount(target));
      }
    }), 'roster-count')));
    for (const count of p.layers.filter(isRosterCount)) {
      content.append(field('计算方式', select([['alive', '按当前存活人数'], ['legacy', '按初始数字增减（旧工程）'], ['manual', '手工文字或数字']], count.rosterCount?.mode || 'legacy', value => commit('修改人数计算', target => {
        const current = target.layers.find(item => item.id === count.id);
        if (!current) return;
        const wasAlive = current.rosterCount?.mode === 'alive';
        current.text = rosterCountText(target, current, active?.id);
        current.rosterCount = value === 'legacy' ? true : { mode: value };
        if (value === 'alive' || (value === 'legacy' && wasAlive)) current.text = String(rosterAliveCount(target));
      }), `roster-count-mode-${count.id}`)), field(`${count.name}（${count.rosterCount?.mode === 'manual' ? '手工填写' : '数字自动计算，其他文字保留'}）`, textArea(count.text || '', value => commit('修改人数文字', target => {
        const current = target.layers.find(item => item.id === count.id);
        if (current) current.text = value;
      }, { keepInput: true }), `scene-${count.id}`, 1)), node('p', 's-font-note', `本段显示：${rosterCountText(p, count, active?.id)}`));
    }
    const imageCounts = p.layers.filter(layer => layer.type === 'image' && layer.rosterCount);
    const imageLayers = p.layers.filter(layer => layer.type === 'image' && !sceneElement(layer) && !rosterDefinition(p, layer) && !layer.rosterCount);
    const imageSettings = node('details', 's-roster-count-images', [node('summary', '', '按人数换图片'),
      node('p', 's-font-note', '按当前存活人数选图。没有配图的人数留空，位置和尺寸可在「布景」调整。'),
    ]);
    if (imageLayers.length) imageSettings.append(field('绑定已有图片', select([['', '选择图层…'], ...imageLayers.map(layer => [layer.id, layer.name])], '', value => {
      if (value) commit('绑定人数图片', target => { Object.assign(target.layers.find(layer => layer.id === value), { roster: false, rosterCount: { images: [] } }); });
    }, 'roster-count-image-layer')));
    imageSettings.append(button('添加人数图片', () => commit('添加人数图片', target => {
      const layer = makeLayer('image', '生存人数图片'), text = target.layers.find(isRosterCount);
      if (text) Object.assign(layer, { x: text.x, y: text.y, w: text.w, h: text.h });
      layer.rosterCount = { images: [] };
      target.layers.push(layer);
    }), 'plus'));
    for (const layer of imageCounts) {
      const currentCount = rosterAliveCount(p, active?.id, layer.rosterCount.initial);
      const update = (label, mutate) => commit(label, target => {
        const current = target.layers.find(item => item.id === layer.id);
        if (current?.rosterCount) mutate(current);
      });
      const group = node('div', 's-count-image-group', [node('h3', '', layer.name),
        node('p', 's-font-note', `本段 ${currentCount} 人 · ${rosterAssetId(p, layer, active?.id) ? '已配置图片' : '未配置，本段不显示'}`),
      ]);
      group.dataset.simpleField = layer.id;
      group.tabIndex = -1;
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', layer.name);
      for (const [index, item] of layer.rosterCount.images.entries()) {
        const input = number(item.count, 0, 500, value => {
          if (!Number.isInteger(value) || layer.rosterCount.images.some((other, i) => i !== index && other.count === value)) { ctx.notify('人数须为不重复的整数。'); render(); return; }
          update('修改图片人数', current => { current.rosterCount.images[index].count = value; });
        }, `roster-count-image-number-${layer.id}-${index}`);
        input.step = '1';
        group.append(field('存活人数', input), imageChoice('对应图片', item.assetId, value => update('更换人数图片', current => { current.rosterCount.images[index].assetId = value; }), `roster-count-image-${layer.id}-${index}`, '不显示'),
          button(`移除 ${item.count} 人图片`, () => update('移除人数图片配置', current => { current.rosterCount.images.splice(index, 1); }), 'trash', 's-danger'));
      }
      group.append(button('添加人数配置', () => update('添加人数图片配置', current => {
        const used = new Set(current.rosterCount.images.map(item => item.count));
        let count = currentCount;
        if (used.has(count)) count = Array.from({ length: 501 }, (_, i) => i).find(value => !used.has(value));
        if (count !== undefined) current.rosterCount.images.push({ count, assetId: '' });
      }), 'plus'), button('解除人数图片绑定', () => update('解除人数图片绑定', current => {
        current.assetId = rosterAssetId(p, layer, active?.id);
        current.roster = false;
        delete current.rosterCount;
      }), 'unlink'));
      imageSettings.append(group);
    }
    content.append(imageSettings);
    body.append(content);
    return players;
  }

  function notesSettings(body, active) {
    if (isVillageProject(project())) return villageNotes(body, active);
    const p = project(), clipId = active?.id || '', groups = noteGroups(p, clipId).filter(group => group.title || group.body);
    const visible = groups.filter(group => !group.hidden);
    const content = node('section', 's-notes');
    content.append(node('div', 's-heading', [node('h2', '', '笔记'), button('添加栏目', () => {
      let needsMove = false, addedIds = [];
      const accepted = commit('添加笔记栏目', target => {
        const id = uid(), scale = target.height / 1080;
        const available = noteGroups(target, clipId).filter(group => !group.hidden);
        const chosen = available.find(group => group.id === noteId) || available[0];
        const template = chosen?.title && chosen?.body ? chosen : available.find(group => group.title && group.body);
        const titleH = 44 * scale, bodyH = 96 * scale, y = template?.y ?? 80 * scale;
        const beginsLater = !!clipId && target.clips[0]?.id !== clipId;
        const layers = template ? template.layers.map(layer => ({ ...structuredClone(layer), id: uid() }))
          : [['title', y, titleH, 34], ['body', y + titleH + 8 * scale, bodyH, 30]].map(([part, top, height, size]) => Object.assign(makeLayer('text'), {
            x: target.width * 0.57, y: top, w: target.width * 0.39, h: Math.max(1, height), fontSize: Math.max(6, size * scale),
            fontWeight: part === 'title' ? '600' : '400', note: { part },
          }));
        needsMove = !fitNewNoteGroup(target, layers, clipId);
        addedIds = layers.map(layer => layer.id);
        noteId = id;
        for (const layer of layers) {
          const part = noteDefinition(layer).part;
          const hidden = template ? noteState(target, layer, clipId).hidden : false;
          for (const key of ['clipId', 'start', 'end', 'keyframes', 'roster', 'rosterCount']) delete layer[key];
          if (layer.type === 'image') layer.roster = false;
          if (part !== 'decoration') {
            delete layer.rich;
            layer.text = part === 'title' ? '新栏目' : '';
            layer.name = part === 'title' ? '笔记标题' : '笔记正文';
          }
          layer.hidden = beginsLater || hidden;
          layer.note = { groupId: id, part, changes: beginsLater ? [{ clipId, hidden }] : [] };
          target.layers.push(layer);
        }
      }, { clipId });
      if (accepted !== false && needsMove) {
        ctx.pause?.(); ctx.select('layer', addedIds);
        ctx.notify('当前列已满，拖动蓝色名字摆放新栏目。');
      }
    }, 'plus', 's-add')]));
    if (active) content.append(field('从哪段起更新', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), clipId, value => { choose(value); render(); }, 'notes-clip')));
    const selected = visible.find(group => group.id === noteId) || visible[0];
    for (const [index, group] of visible.entries()) {
      const title = group.title ? noteState(p, group.title, clipId).text : group.body?.name || '栏目';
      const opened = group.id === selected?.id;
      const summary = button('', () => { noteId = group.id; render(); }, '', 's-note-summary');
      summary.append(node('strong', 's-note-title', title || '未命名栏目'));
      summary.setAttribute('aria-expanded', String(opened));
      const entry = node('article', `s-note${opened ? ' is-selected' : ''}`, [summary]);
      entry.dataset.noteId = group.id;
      if (!opened) { content.append(entry); continue; }
      const up = iconButton('栏目上移（整套版式）', () => commit('上移笔记栏目', target => moveNoteGroup(target, group.id, clipId, -1)), 'arrow-up');
      const down = iconButton('栏目下移（整套版式）', () => commit('下移笔记栏目', target => moveNoteGroup(target, group.id, clipId, 1)), 'arrow-down');
      up.disabled = index === 0; down.disabled = index === visible.length - 1;
      const controls = node('div', 's-note-actions', [up, down,
        button('移动整栏', () => { ctx.pause?.(); ctx.select('layer', group.layers.map(layer => layer.id)); }, 'move'),
        iconButton('从此段起移除栏目', () => commit('移除笔记栏目', target => showNoteGroup(target, group.id, clipId, false), { clipId }), 'trash', 's-danger'),
      ]);
      entry.append(controls);
      for (const [part, label] of [['title', '标题'], ['body', '正文']]) {
        const layer = group[part];
        if (!layer) continue;
        entry.append(node('span', 's-label', label), noteBoxEditor(layer, clipId, `scene-${layer.id}`), deleteNoteBoxButton(layer, clipId));
      }
      content.append(entry);
    }
    const hidden = groups.filter(group => group.hidden);
    if (hidden.length) {
      const removed = node('details', 's-note-removed', [node('summary', '', `已移除的栏目（${hidden.length}）`)]);
      for (const group of hidden) {
        const label = group.title ? noteState(p, group.title, clipId).text : group.body?.name;
        removed.append(button(`恢复「${label || '未命名栏目'}」`, () => commit('恢复笔记栏目', target => showNoteGroup(target, group.id, clipId, true), { clipId }), 'plus'));
      }
      content.append(removed);
    }
    body.append(content);
  }

  function scene(body) {
    if (isLockedStage(selectedClip())) {
      body.append(node('p', 's-guidance', '本段使用固定的流程画面。内容在「本段」修改，讨论背景从普通发言段设置。'));
      return;
    }
    if (isVillageProject(project())) return villageScene(body);
    const p = project(), active = selectedClip();
    const text = p.layers.filter(layer => layer.type === 'text' && !isLockedStage(p.clips.find(clip => clip.id === layer.clipId)) && !layer.replyText && !layer.replyPart && !noteDefinition(layer) && !isRosterCount(layer) && (layer.id.startsWith('scene-') || meaningful(layer.text) || textFields.has(layer.id)));
    for (const layer of text) {
      textFields.add(layer.id);
      const input = textArea(layer.text || '', value => commit('修改场景文字', target => {
        const current = target.layers.find(l => l.id === layer.id);
        if (current) current.text = value;
      }, { keepInput: true }), `scene-${layer.id}`, (layer.text || '').includes('\n') ? 4 : 2);
      body.append(field(layer.name, input));
    }
    const roster = p.layers.filter(layer => rosterDefinition(p, layer));
    const images = p.layers.filter(layer => layer.type === 'image' && !sceneElement(layer) && !roster.includes(layer) && !layer.rosterCount && (
      /背景|场景|生存|名单|玩家|头像|人员|成员|background|roster/i.test(layer.name)
      || layer.w * layer.h >= p.width * p.height * 0.7));
    const imageOptions = node('details', 's-scene-images', [node('summary', '', '图片与背景')]);
    for (const layer of images) {
      imageOptions.append(imageChoice(layer.name, layer.assetId, value => commit('更换场景图片', target => {
        const current = target.layers.find(l => l.id === layer.id);
        if (current) current.assetId = value;
      }), `image-${layer.id}`));
    }
    const person = p.characters.find(c => c.id === active?.characterId);
    if (person) {
      imageOptions.append(imageChoice(`${person.name} · 名字图片`, person.nameplateId, value => commit('更换名字图片', target => {
        const current = target.characters.find(c => c.id === person.id);
        if (current) current.nameplateId = value;
      }, { clipId: active.id }), 'name-image', '显示文字名字'));
    }
    if (images.length || person) body.append(imageOptions);
    body.append(node('div', 's-scene-actions', [button('管理角色', ctx.openCharacters, 'users'), button('从工程复用', ctx.openReuse, 'folder')]));
  }

  function localImage(label, assetId, change, key) {
    const asset = project().assets.find(item => item.id === assetId);
    const thumb = node('div', 's-image-thumb');
    if (asset) { const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; thumb.append(image); }
    const picker = node('input');
    picker.type = 'file'; picker.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp'; picker.hidden = true;
    picker.dataset.simpleField = key;
    picker.addEventListener('change', async () => {
      if (!picker.files?.length) return;
      const session = ctx.getSession?.();
      try {
        const ids = await ctx.importFiles(picker.files);
        if (session === ctx.getSession?.() && ids?.[0]) change(ids[0]);
      } catch (error) { ctx.notify('图片读取失败。' + error.message); }
    });
    return node('div', 's-image-choice', [thumb, node('div', 's-image-controls', [node('strong', '', label),
      button('从电脑更换…', () => picker.click(), 'upload', 's-local-image'), picker])]);
  }

  function villageWidth(body) {
    const range = node('input', 's-note-width');
    range.type = 'range'; range.min = String(VILLAGE_NOTE_LIMITS.min); range.max = String(VILLAGE_NOTE_LIMITS.max); range.step = '1';
    range.value = String(villageNoteWidth(project())); range.dataset.simpleField = 'village-note-width';
    const readout = node('span', 's-font-note', `宽度 ${range.value} · 左右拖动调整`);
    range.addEventListener('input', () => { readout.textContent = `宽度 ${range.value}`; ctx.previewVillageNoteWidth?.(range.valueAsNumber); });
    range.addEventListener('blur', () => ctx.clearLayoutPreview?.());
    range.addEventListener('change', () => commit('调整笔记板宽度', p => setVillageNoteWidth(p, range.valueAsNumber)));
    body.append(field('笔记板宽度', range), readout);
  }

  function villageNight(clip) {
    const id = clip.id, p = project(), content = node('div', 's-editor s-village-night');
    const edit = (label, fn, keepInput = false, at = 0) => editClip(id, label, fn, { keepInput, position: { seconds: scenePreviewTime(clip, at) } });
    const repack = item => {
      const victims = item.results.filter(row => row.shot !== 'black');
      victims.forEach((row, index) => { row.at = 4 + index * 3.5; row.shot = 'victim'; });
      const black = 4 + victims.length * 3.5;
      item.results = [...victims, { at: black, shot: 'black', text: '' }]; item.duration = black + 2;
    };
    content.append(node('p', 's-guidance', '固定黑底居中文字与淡入淡出。填死者或平安夜文字；开场、公布与黑场自动衔接。生存表需明确同步。'),
      field('开场文字', textArea(clip.text, value => edit({ textEdit: 'nightOpening' }, item => { item.text = value; }, true), 'scene-copy', 2)));
    clip.results.forEach((row, index) => {
      if (row.shot === 'black') return;
      const matches = p.characters.filter(character => character.portraitId && character.portraitId === row.assetId);
      const person = matches.length === 1 ? matches[0] : null;
      content.append(field('公布人物', select([['', '仅文字 / 平安夜'], ...p.characters.map(character => [character.id, character.name])], person?.id || '', value => edit('选择夜晚人物', (item, target) => {
        const character = target.characters.find(candidate => candidate.id === value), result = item.results[index];
        if (character) { result.assetId = character.portraitId || ''; result.text = `${character.name} 在夜间退场了。`; }
        else { delete result.assetId; result.text = '昨夜无人退场。'; }
      }, false, row.at), `night-person-${index}`)),
      field('公布文字', textArea(row.text || '', value => edit({ textEdit: 'nightResult' }, item => { item.results[index].text = value; }, true, row.at), `result-text-${index}`, 2)),
      button('预览这条公布', () => preview(id, { seconds: scenePreviewTime(clip, row.at) }), 'play'));
      const player = person && p.layers.find(layer => layer.roster && villageCharacter(p, layer)?.id === person.id);
      if (player) content.append(button(`将${player.name}标记为夜晚退场`, () => commit('同步夜晚退场', target => {
        setRosterState(target, target.layers.find(layer => layer.id === player.id), id, 'killed');
      }, { clipId: id }), 'users'));
      content.append(button('删除这条公布', () => edit('删除夜晚公布', item => { item.results.splice(index, 1); repack(item); }), 'trash', 's-danger'));
    });
    content.append(button('添加一位死者', () => edit('添加夜晚公布', item => {
      item.results.splice(Math.max(0, item.results.findIndex(row => row.shot === 'black')), 0, { at: 0, shot: 'victim', text: '选择人物或填写公布文字。' }); repack(item);
    }), 'plus'), button('预览夜晚', () => preview(id, 'start'), 'play'), button('接下一句', () => add(), 'plus', 's-add s-next-speech'));
    return content;
  }

  function villageNotes(body, active) {
    const p = project(), clipId = active?.id || '';
    const boxes = p.layers.filter(item => item.type === 'text' && item.note?.groupId === 'village-final-notes');
    const layer = boxes.find(item => item.id === villageBoxId) || boxes[0];
    if (active) body.append(field('从哪段起更新', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), active.id,
      value => { choose(value); render(); }, 'notes-clip')));
    const add = button('新增文本框', () => commit('新增笔记文本框', target => {
      const panel = target.layers.find(item => item.id === 'village-final-note');
      const box = makeVillageNoteBody(target, panel);
      if (layer) {
        const line = layer.lineHeight || 38, bottom = panel ? panel.y + panel.h : target.height;
        const y = Math.max(boxes[0].y, Math.min(layer.y + Math.max(line * 2, 96), bottom - line * 2));
        let n = boxes.length + 1;
        while (boxes.some(item => item.name === `笔记框 ${n}`)) n++;
        Object.assign(box, { id: uid(), name: `笔记框 ${n}`, x: layer.x, y, w: layer.w,
          h: Math.max(line, Math.min(line * 4, bottom - y)) });
        for (const prop of ['fontSize','fontFamily','fontWeight','fontStyle','color','strokeWidth','strokeColor','letterSpacing','lineHeight','paragraphSpacing','textAlign','textScaleX','textFit']) {
          if (layer[prop] !== undefined) box[prop] = layer[prop]; else delete box[prop];
        }
      }
      if (clipId) { box.hidden = true; setNoteState(target, box, clipId, { hidden: false }); }
      target.layers.push(box);
      target.organization?.layers.find(group => group.members.includes(boxes[0]?.id || panel?.id))?.members.push(box.id);
      villageBoxId = box.id;
    }, { clipId }), 'plus');
    if (!layer) { body.append(add); villageWidth(body); return; }
    const state = noteState(p, layer, clipId);
    body.append(field('文本框', select(boxes.map(item => [item.id, item.name]), layer.id, id => { villageBoxId = id; render(); }, 'note-box')),
      node('div', 's-note-actions', [add, button(state.hidden ? '从本段显示' : '从本段隐藏', () => commit('更改笔记显隐', target => {
        setNoteState(target, target.layers.find(item => item.id === layer.id), clipId, { hidden: !state.hidden });
      }, { clipId })), deleteNoteBoxButton(layer, clipId)]));
    body.append(noteBoxEditor(layer, clipId, 'village-notes'));
    villageWidth(body);
  }

  function deleteNoteBoxButton(layer, clipId) {
    const remove = button('删除文本框（整局）', () => commit('删除笔记文本框', target => {
      target.layers = target.layers.filter(item => item.id !== layer.id);
      pruneOrganization(target);
    }, { clipId }), 'trash', 's-danger');
    remove.title = `删除「${layer.name}」及它在各段的笔记，可撤销`;
    return remove;
  }

  function noteBoxEditor(layer, clipId, editorKey) {
    const p = project();
    const editor = richNoteEditor(noteState(p, layer, clipId), editorKey, patch => commit({ textEdit: 'note' }, target => {
      setNoteState(target, target.layers.find(item => item.id === layer.id), clipId, patch);
    }, { keepInput: true, clipId }), { layer, fonts: fontOptions(p), onComposition: controls.setComposing,
      loadFamily: ctx.textFamily && (fontFamily => ctx.textFamily(p, { fontFamily, fontWeight: layer.fontWeight })) });
    const update = layerPropertyEditor(layer.id, '调整笔记文本框');
    const layout = node('details', 's-note-box-layout', [node('summary', '', '文本框排版（整局）')]);
    layout.dataset.foldKey = layer.id;
    const name = node('input', 's-input'); name.value = layer.name; name.maxLength = 200;
    name.addEventListener('change', () => { if (name.value.trim()) update('name', name.value.trim()); });
    layout.append(field('名称', name));
    const grid = node('div', 'note-geometry-grid');
    for (const [key, label, min, max] of [['x','左',-32768,32768],['y','上',-32768,32768],['w','宽',1,32768],['h','高',1,32768]]) {
      const value = layer[key];
      grid.append(field(label + ' / px', liveNumber(value, min, max, (v, preview) => update(key, v, preview), 'note-box-' + key + '-' + layer.id)));
    }
    layout.append(grid, field('文字超出框时', select([['clip','保持字号和行距，裁切超出部分'], ['shrink','自动缩小以完整显示']],
      layer.textFit || 'clip', v => update('textFit', v === 'clip' ? undefined : v), 'note-fit-' + layer.id)));
    return node('section', 's-box-typography', [node('h3', '', '整框字体与间距'), typography(layer, update, true), editor, layout]);
  }

  function villagePlayers(body, active) {
    const p = project(), players = p.layers.filter(layer => rosterDefinition(p, layer));
    body.append(node('p', 's-guidance', '选头像修改姓名、立绘和头像；退场状态从当前片段开始生效，人数自动统计。'));
    if (active) body.append(field('生效片段', select(p.clips.map((clip, index) => [clip.id, `${index + 1}. ${segmentLabel(clip)}`]), active.id,
      value => { choose(value); render(); }, 'roster-clip')));
    const grid = node('div', 's-roster-grid s-village-players');
    for (const player of players) {
      const state = rosterState(p, player, active?.id), asset = p.assets.find(item => item.id === rosterAssetId(p, player, active?.id));
      const selected = player.id === (players.find(item => item.id === rosterId) || players[0])?.id;
      const tile = button('', () => { rosterId = player.id; render(); }, '', `s-roster-person${selected ? ' is-selected' : ''}`);
      tile.setAttribute('aria-label', `编辑${player.name}`);
      tile.setAttribute('aria-pressed', String(selected));
      if (asset) { const image = node('img'); image.src = assetURL(asset.src); image.alt = ''; tile.append(image); }
      tile.append(node('span', '', player.name));
      grid.append(node('div', 's-roster-entry', [tile, node('span', 's-roster-state-label', ROSTER_STATES.find(([id]) => id === state)[1])]));
    }
    body.append(grid);
    const player = players.find(item => item.id === rosterId) || players[0];
    if (player) {
      const person = villageCharacter(p, player);
      const update = (label, fn, keepInput = false) => commit(label, target => fn(target.layers.find(item => item.id === player.id), villageCharacter(target, player), target), { keepInput });
      const name = textArea(player.name, value => {
        if (value.trim()) update({ textEdit: 'name' }, (layer, character) => { layer.name = value; if (character) character.name = value; }, true);
      }, 'village-player-name', 1); name.maxLength = 120;
      name.addEventListener('blur', () => render());
      body.append(node('h3', 's-village-person-heading', player.name), field('姓名（生存表与发言共用）', name), rosterStatus(player, active));
      const images = node('div', 's-roster-images', [localImage('生存头像', player.roster.alive, value => cropAvatar(player.id, value), 'village-avatar-file')]);
      for (const [state, label] of ROSTER_STATES.slice(1)) images.append(localImage(label + '头像', player.roster[state], value => update('替换退场头像', layer => { layer.roster[state] = value; }), 'village-' + state + '-file'));
      body.append(node('section', 's-roster-portraits', [node('h3', '', '三种状态的头像图片'), images,
        node('p', 's-font-note', '图片设置用于整局。更换生存头像会重新生成两张红X退场图，也可分别更换退场图。')]));
      const extra = node('details', 's-roster-replace', [node('summary', '', '立绘、表情与名单设置')]);
      if (person) extra.append(localImage('发言立绘', person.portraitId, value => update('更换人物立绘', (_layer, character, target) => setDefaultPortrait(target, character, value)), 'village-portrait-file'),
        button('用立绘制作头像…', () => cropAvatar(player.id, person.portraitId), 'users'));
      extra.append(button('管理人物表情…', () => ctx.openCharacters(person?.id), 'users'));
      extra.append(button('从生存表移除此人', () => commit('移除生存表人物', target => {
        removeVillagePlayer(target, player.id);
      }), 'trash', 's-danger'), node('p', 's-font-note', '只移出生存表，已写好的发言和角色仍保留。'));
      body.append(extra);
    }
    if (players.length < 30) body.append(button('添加本局人物…', () => ctx.openPreparation?.(), 'plus'));
  }

  function cropAvatar(playerId, assetId) {
    const session = ctx.getSession?.();
    try {
      openAvatarEditor({ project: project(), assetId, onError: error => ctx.notify(error.message), onSave: ({ aliveSrc, deadSrc }) => {
        if (session !== ctx.getSession?.()) throw new Error('工程已切换，请重新选择头像。');
        const accepted = commit('保存头像取景', target => {
          const player = target.layers.find(item => item.id === playerId);
          if (!player?.roster) throw new Error('此玩家已移除。');
          const alive = uid(), dead = uid();
          target.assets.push({ id: alive, name: player.name + '生存头像', type: 'image', src: aliveSrc }, { id: dead, name: player.name + '退场头像', type: 'image', src: deadSrc });
          Object.assign(player.roster, { alive, executed: dead, killed: dead }); player.assetId = alive;
        });
        if (accepted === false) throw new Error('未保存，请重试。');
      } });
    } catch (error) { ctx.notify(error.message); }
  }

  function villageScene(body) {
    const p = project(), active = selectedClip(), date = p.layers.find(item => item.id === 'village-final-day');
    body.append(node('p', 's-guidance', '框体和文字位置已固定，选人写发言即可制作。'));
    if (date && (!date.hidden || date.note?.groupId !== PSD_DATE_GROUP)) body.append(field('本段起的日期', textArea(noteState(p, date, active?.id).text, value => commit('更新日期', target => {
      setNoteState(target, target.layers.find(item => item.id === date.id), active?.id || '', { text: value });
    }, { keepInput: true, clipId: active?.id }), 'village-day', 1)));
    const background = p.layers.find(item => item.sceneryBase);
    if (background) body.append(localImage('默认背景', background.assetId, value => commit('更换背景', target => { target.layers.find(item => item.id === background.id).assetId = value; }), 'village-background-file'));
    if (active) body.append(button('从本段换背景…', () => ctx.editScenery?.(active.id), 'image'));
    villageWidth(body);
    const subtitle = p.layers.find(item => item.type === 'subtitle');
    if (subtitle) {
      const sizes = [['30', '较小'], ['36', '标准'], ['42', '较大']];
      if (!sizes.some(([size]) => size === String(subtitle.fontSize))) sizes.push([String(subtitle.fontSize), `自定 · ${subtitle.fontSize} px`]);
      body.append(field('台词大小', select(sizes, String(subtitle.fontSize), value => commit('调整台词大小', target => {
        const layer = target.layers.find(item => item.id === subtitle.id);
        if (Math.abs(layer.lineHeight - layer.fontSize * 46 / 36) < 0.01) layer.lineHeight = Number(value) * 46 / 36;
        layer.fontSize = Number(value);
      }), 'village-text-size')));
    }
    body.append(node('p', 's-font-note', '姓名自动跟随发言者，长姓名自动适配；笔记自动换行。更多字库设置放在下方。'));
    fontSettings(body);
  }

  function openScriptImport() {
    openScriptImportDialog({ ctx, active: selectedClip(), commit, choose, node, button, textArea });
  }

  function refreshRows(clipId) {
    for (const row of ctx.root.querySelectorAll('[data-note-id]')) {
      const group = noteGroups(project(), selectedClip()?.id).find(item => item.id === row.dataset.noteId);
      if (group) row.querySelector('.s-note-title').textContent = (group.title ? noteState(project(), group.title, selectedClip()?.id).text : group.body?.name) || '未命名栏目';
    }
    for (const row of ctx.root.querySelectorAll('[data-speech-id]')) {
      const clip = project().clips.find(c => c.id === row.dataset.speechId);
      if (!clip) continue;
      row.querySelector('.s-segment-name').textContent = isSceneClip(clip) ? segmentLabel(clip) : project().characters.find(c => c.id === clip.characterId)?.name || '旁白';
      const total = row.querySelector('.s-vote-total');
      if (total) total.textContent = voteSummary(clip);
      for (const text of row.querySelectorAll('[data-cue-context]')) {
        const cue = clip.cues[Number(text.dataset.cueContext)];
        if (cue) text.textContent = pauseContext(clip, cue);
      }
    }
    const clip = project().clips.find(item => item.id === clipId);
    scriptList.refreshClip(project(), clip, tab === 'notes');
    updateTime();
  }

  function render() {
    if (editing || controls.composing) return;
    const focused = document.activeElement;
    const focus = ctx.root.contains(focused) && focused?.dataset.simpleField ? {
      key: focused.dataset.simpleField, start: focused.selectionStart, end: focused.selectionEnd, scroll: focused.scrollTop,
    } : null;
    const scroll = ctx.root.scrollTop;
    const previousGrid = ctx.root.querySelector('.s-expr-grid');
    const gridScroll = previousGrid?.scrollTop ?? 0;
    for (const details of ctx.root.querySelectorAll('details')) folds.set(details.dataset.foldKey || details.className, details.open);
    ctx.root.classList.add('s-sidebar');
    ctx.root.setAttribute('aria-label', '制作面板');
    const tabs = node('div', 's-tabs');
    tabs.setAttribute('role', 'tablist');
    for (const [id, label] of [['speech', '本段'], ['notes', '笔记'], ['players', '玩家'], ['scene', '画面']]) {
      const choice = button(label, () => setTab(id), '', tab === id ? 'is-active' : '');
      choice.setAttribute('role', 'tab'); choice.setAttribute('aria-selected', String(tab === id)); tabs.append(choice);
    }
    const body = node('div', 's-body');
    if (tab === 'speech') speech(body);
    else if (tab === 'notes') notesSettings(body, selectedClip());
    else if (tab === 'players') rosterSettings(body, selectedClip());
    else scene(body);
    if (!isVillageProject(project()) && !isLockedStage(selectedClip()) && tab !== 'players') fontSettings(body);
    const footer = node('div', 's-footer', [button('管理角色', ctx.openCharacters, 'users')]);
    ctx.root.replaceChildren(tabs, body, ...(tab === 'speech' && !isVillageProject(project()) ? [footer] : []));
    for (const details of ctx.root.querySelectorAll('details')) details.open = folds.get(details.dataset.foldKey || details.className) || false;
    if (focus) {
      const input = [...ctx.root.querySelectorAll('[data-simple-field]')].find(n => n.dataset.simpleField === focus.key);
      if (input) {
        input.focus({ preventScroll: true });
        if (focus.start != null && input.tagName === 'TEXTAREA') input.setSelectionRange(focus.start, focus.end);
        input.scrollTop = focus.scroll;
      }
    }
    ctx.root.scrollTop = scroll;
    const grid = ctx.root.querySelector('.s-expr-grid');
    if (grid && grid.dataset.clipId === previousGrid?.dataset.clipId) grid.scrollTop = gridScroll;
    scriptList.render(selectedClip());
    updateTime();
  }

  function setTab(value, layer) {
    const reply = layer?.replyText || layer?.replyPart;
    const next = reply ? 'speech' : { 本段: 'speech', 对局脚本: 'speech', 发言: 'speech', 笔记: 'notes', 玩家: 'players', 画面: 'scene', 场景: 'scene', talk: 'speech', dialogue: 'speech' }[value] || value;
    if (!['speech', 'notes', 'players', 'scene'].includes(next)) return;
    if (layer && ['text', 'name', 'subtitle'].includes(layer.type)) fontLayerId = layer.id;
    if (layer && noteDefinition(layer)) noteId = noteDefinition(layer).groupId;
    if (layer?.note?.groupId === 'village-final-notes' && layer.type === 'text') villageBoxId = layer.id;
    if (layer && rosterDefinition(project(), layer)) {
      rosterId = layer.id;
      const fold = ctx.root.querySelector('.s-roster-replace');
      if (fold) fold.open = true;
      folds.set('s-roster-replace', true);
    }
    if (layer?.type === 'image' && layer.rosterCount) {
      const fold = ctx.root.querySelector('.s-roster-count-images');
      if (fold) fold.open = true;
      folds.set('s-roster-count-images', true);
    }
    if (reply) {
      const fold = ctx.root.querySelector('.s-reply');
      if (fold) fold.open = true;
      folds.set('s-reply', true);
    }
    tab = next; render();
    if (reply) ctx.root.querySelector(`[data-simple-field="reply-${layer.replyPart === 'name' ? 'speaker' : layer.replyPart === 'portrait' ? 'portrait' : 'text'}"]`)?.focus({ preventScroll: true });
    if (layer?.type === 'image' && layer.rosterCount) [...ctx.root.querySelectorAll('[data-simple-field]')].find(field => field.dataset.simpleField === layer.id)?.focus({ preventScroll: true });
  }

  function reset() {
    scriptList.reset();
    presetDialog?.remove();
    presetDialog = null;
    activeId = '';
    rosterId = '';
    noteId = '';
    fontLayerId = '';
    tab = 'speech';
    speechEditor.reset();
    openingEditor.reset();
    controls.setComposing(false);
    textFields.clear();
    folds.clear();
    render();
  }

  return { render, setTab, updateTime, reset, previewPortrait: speechEditor.previewPortrait, openTransitionPresets, openScriptImport, addSpeech: add };
}
