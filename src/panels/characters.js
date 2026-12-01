import { uid } from '../model.js';
import { openPortraitEditor } from '../portrait-editor.js';
import { autoPortraitFraming, makePortraitExpression, setDefaultPortrait } from '../portrait-layout.js';
import { createAssetThumbnail } from '../thumbnails.js';
import { villageCharacter } from '../village-kit.js';
import { element, field, nameInput, note } from './controls.js';

export function createCharacterPanel(ctx, controls, render) {
  const { icon, button, iconButton, empty, numberInput, assetSelect } = controls;
  let selectedId = '';

  function select(id) {
    const { characters } = ctx.getProject();
    if (typeof id === 'string' && characters.some(person => person.id === id)) selectedId = id;
    if (!characters.some(person => person.id === selectedId)) selectedId = characters[0]?.id || '';
  }

  function addCharacter() {
    const id = uid();
    const name = `新角色 ${ctx.getProject().characters.length + 1}`;
    selectedId = id;
    ctx.commit('创建角色', p => p.characters.push({ id, name, portraitId: '', nameplateId: '', expressions: [] }));
  }

  function deleteCharacter(id) {
    const project = ctx.getProject();
    if (project.clips.some(clip => clip.revealEntries?.some(row => row.characterId === id))) {
      ctx.notify('角色正在身份揭晓中使用，请先从揭晓名单移除。');
      return;
    }
    if (project.clips.some(clip => clip.characterId === id)) {
      ctx.notify('角色正在被发言使用，请先替换这些发言的角色。');
      return;
    }
    selectedId = project.characters.find(person => person.id !== id)?.id || '';
    ctx.commit('删除角色', p => { p.characters = p.characters.filter(person => person.id !== id); });
  }

  function expressionCard(project, expression, mutate) {
    const { id } = expression;
    const prefix = `expression-${id}`;
    const update = (property, value) => mutate('编辑角色表情', (target, p) => {
      const entry = target.expressions.find(item => item.id === id);
      if (!entry) return;
      entry[property] = value;
      if (property === 'assetId') entry.framing = autoPortraitFraming(p);
    });
    const remove = () => mutate('删除角色表情', (target, p) => {
      target.expressions = target.expressions.filter(item => item.id !== id);
      if (target.defaultExpressionId === id) delete target.defaultExpressionId;
      for (const clip of p.clips.filter(clip => clip.characterId === target.id)) {
        if (clip.expressionId === id) clip.expressionId = '';
        for (const cue of clip.cues || []) if (cue.expressionId === id) cue.expressionId = '';
      }
    });
    const asset = project.assets.find(asset => asset.id === expression.assetId);
    return element('div', 'p-expression-card', [
      element('div', 'p-expression-top', [
        createAssetThumbnail(asset, icon('user'), 'p-expression-thumb'),
        field('表情名称', nameInput(expression.name, name => update('name', name), prefix + '-name')),
        iconButton('删除表情 ' + expression.name, remove, 'trash-2', 'p-danger'),
      ]),
      field('表情立绘', assetSelect(expression.assetId, id => update('assetId', id), prefix + '-asset', ['image'], '', true)),
      element('div', 'p-grid-3', [
        field('X 偏移 / px', numberInput(expression.dx ?? 0, n => update('dx', n), prefix + '-dx')),
        field('Y 偏移 / px', numberInput(expression.dy ?? 0, n => update('dy', n), prefix + '-dy')),
        field('缩放 / %', numberInput((expression.scale ?? 1) * 100, n => update('scale', n / 100), prefix + '-scale', { min: 1, max: 2000 })),
      ]),
    ]);
  }

  function editor(content, character, project) {
    const { id, expressions } = character;
    const prefix = 'character-' + id;
    const mutate = (label, action) => ctx.commit(label, p => {
      const target = p.characters.find(person => person.id === id);
      if (target) action(target, p);
    });
    const rename = value => mutate('编辑角色名称', (target, p) => {
      target.name = value;
      for (const layer of p.layers) if (layer.roster && villageCharacter(p, layer)?.id === id) layer.name = value;
    });
    const portrait = project.assets.find(asset => asset.id === character.portraitId);
    const choosePortrait = value => mutate('更换角色立绘', (target, p) => setDefaultPortrait(p, target, value));
    const chooseNameplate = value => mutate('更换角色名牌', target => { target.nameplateId = value; });
    const basics = element('div', 'p-character-base', [
      createAssetThumbnail(portrait, icon('user', 52), 'p-character-preview'),
      element('div', 'p-character-basics', [
        field('角色名称', nameInput(character.name, rename, prefix + '-name')),
        field('默认立绘', assetSelect(character.portraitId, choosePortrait, prefix + '-portrait')),
        field('图片名牌（可选）', assetSelect(character.nameplateId, chooseNameplate, prefix + '-nameplate', ['image'], '使用文字名字')),
      ]),
    ]);
    content.append(
      basics, button('调整基础比例与差分…', () => openPortraitEditor(ctx, id)),
      note('素材需先在「素材」页导入。图片名牌与文字名字共用「角色名牌」图层的位置和尺寸。'),
    );
    function addExpression() {
      const assetId = character.portraitId || ctx.getProject().assets.find(item => item.type === 'image')?.id;
      if (!assetId) { ctx.notify('请先在「素材」中导入至少一张立绘图片。'); return; }
      mutate('创建角色表情', (target, p) => {
        const entry = makePortraitExpression(p, assetId, `表情 ${target.expressions.length + 1}`);
        target.expressions.push(entry);
        if (!target.portraitId) {
          target.portraitId = assetId;
          target.defaultExpressionId = entry.id;
        }
      });
    }
    content.append(element('div', 'p-expression-heading', [
      element('strong', '', `表情 · ${expressions.length}`), button('添加表情', addExpression, 'plus'),
    ]));
    if (!expressions.length) content.append(note('默认立绘可直接使用。为生气、惊讶等表情添加差分，并单独校准位置和大小。'));
    for (const expression of expressions) content.append(expressionCard(project, expression, mutate));
    content.append(
      note('差分偏移和比例叠加在人物基础设置上；缩放围绕底部中心。用「调整基础比例与差分」可拖动并吸附边缘。'),
      button('删除角色', () => deleteCharacter(id), 'trash-2', 'p-danger p-delete-character'),
    );
  }

  function content() {
    const project = ctx.getProject();
    const nav = element('div', 'p-character-nav');
    nav.dataset.pScroll = 'character-nav';
    nav.append(button('创建角色', addCharacter, 'plus', 'p-wide'));
    for (const person of project.characters) {
      const active = selectedId === person.id;
      const asset = project.assets.find(asset => asset.id === person.portraitId);
      const thumb = createAssetThumbnail(asset, icon('user'), 'p-character-thumb');
      const choose = () => { selectedId = person.id; render(); };
      const choice = button(person.name || '未命名角色', choose, thumb, 'p-character-choice' + (active ? ' is-active' : ''));
      choice.setAttribute('aria-pressed', String(active));
      nav.append(choice);
    }
    const panel = element('div', 'p-character-editor');
    panel.dataset.pScroll = 'character-' + selectedId;
    const character = project.characters.find(person => person.id === selectedId);
    if (character) editor(panel, character, project);
    else panel.append(empty('没有角色', '添加角色后可以为他选立绘和表情。', button('添加角色', addCharacter, 'plus', 'p-primary')));
    return element('div', 'p-character-layout', [nav, panel]);
  }

  return { select, content };
}
