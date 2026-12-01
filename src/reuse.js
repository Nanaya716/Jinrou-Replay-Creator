import { uid, validateProject } from './model.js';
import { typefaces } from './fonts.js';
import { rosterDefinition } from './roster.js';

export function importPresets(target, source, prefabIds, characterIds) {
  if (!Array.isArray(prefabIds) || !Array.isArray(characterIds)) throw new Error('请选择要导入的预制体或角色');
  const staged = { ...target, assets: [...target.assets], fonts: [...(target.fonts || [])], prefabs: [...target.prefabs], characters: [...target.characters] };
  const assetsById = new Map(source.assets.map(asset => [asset.id, asset]));
  const fontsById = new Map((source.fonts || []).map(font => [font.id, font]));
  const fontSources = new Map(staged.fonts.map(font => [font.src, font.id]));
  const importedFonts = new Map();
  const importedAssets = new Map();
  const importedCharacters = new Map();
  const media = new Map();
  for (const asset of staged.assets) {
    if (!media.has(asset.type)) media.set(asset.type, new Map());
    media.get(asset.type).set(asset.src, asset.id);
  }

  function assetId(id) {
    if (!id) return '';
    if (importedAssets.has(id)) return importedAssets.get(id);
    const asset = assetsById.get(id);
    if (!asset) throw new Error(`导入失败：引用的素材 ${id} 不存在`);
    if (!media.has(asset.type)) media.set(asset.type, new Map());
    const sameType = media.get(asset.type);
    let mapped = sameType.get(asset.src);
    if (!mapped) {
      mapped = uid();
      staged.assets.push({ ...asset, id: mapped });
      sameType.set(asset.src, mapped);
    }
    importedAssets.set(id, mapped);
    return mapped;
  }

  function selected(items, ids, label) {
    return [...new Set(ids)].map(id => {
      const item = items.find(candidate => candidate.id === id);
      if (!item) throw new Error(`导入失败：所选${label} ${id} 不存在`);
      return item;
    });
  }

  function fontId(id) {
    if (!id || Object.hasOwn(typefaces, id)) return id;
    if (importedFonts.has(id)) return importedFonts.get(id);
    const font = fontsById.get(id);
    if (!font) throw new Error(`导入失败：引用的字体 ${id} 不存在`);
    let mapped = fontSources.get(font.src);
    if (!mapped) {
      mapped = uid();
      staged.fonts.push({ ...font, id: mapped });
      fontSources.set(font.src, mapped);
    }
    importedFonts.set(id, mapped);
    return mapped;
  }

  function characterId(id) {
    if (!id) return '';
    if (importedCharacters.has(id)) return importedCharacters.get(id);
    const original = source.characters.find(item => item.id === id);
    if (!original) throw new Error(`导入失败：引用的角色 ${id} 不存在`);
    const copy = structuredClone(original);
    copy.id = uid();
    copy.portraitId = assetId(original.portraitId);
    copy.nameplateId = assetId(original.nameplateId);
    const portrait = staged.layers.find(layer => layer.type === 'portrait' && !layer.clipId);
    for (const expression of copy.expressions) {
      const previousId = expression.id;
      expression.id = uid(); expression.assetId = assetId(expression.assetId);
      if (expression.framing?.originX !== undefined && portrait) expression.framing.originX = portrait.x + portrait.w / 2;
      if (copy.defaultExpressionId === previousId) copy.defaultExpressionId = expression.id;
    }
    importedCharacters.set(id, copy.id); staged.characters.push(copy);
    return copy.id;
  }

  const prefabs = selected(source.prefabs, prefabIds, '预制体').map(original => {
    const copy = structuredClone(original);
    copy.id = uid();
    const noteGroups = new Map();
    copy.layers = copy.layers.map(layer => {
      const roster = rosterDefinition(source, layer);
      if (roster) layer.roster = structuredClone(roster);
      layer.id = uid();
      if (layer.note) {
        if (!noteGroups.has(layer.note.groupId)) noteGroups.set(layer.note.groupId, uid());
        layer.note.groupId = noteGroups.get(layer.note.groupId);
      }
      if (layer.assetId) layer.assetId = assetId(layer.assetId);
      for (const frame of layer.psdTextFrames || []) frame.assetId = assetId(frame.assetId);
      if (layer.type === 'image' && layer.rosterCount) {
        for (const image of layer.rosterCount.images) image.assetId = assetId(image.assetId);
      }
      if (layer.roster) {
        for (const state of ['alive', 'executed', 'killed']) layer.roster[state] = assetId(layer.roster[state]);
        if (layer.roster.characterId) layer.roster.characterId = characterId(layer.roster.characterId);
        layer.roster.changes = [];
      }
      if (layer.fontFamily) layer.fontFamily = fontId(layer.fontFamily);
      for (const span of layer.rich || []) if (span.fontFamily) span.fontFamily = fontId(span.fontFamily);
      return layer;
    });
    staged.prefabs.push(copy);
    return copy.id;
  });
  selected(source.characters, characterIds, '角色').forEach(original => characterId(original.id));

  validateProject(staged);
  target.assets = staged.assets;
  target.fonts = staged.fonts;
  target.prefabs = staged.prefabs;
  target.characters = staged.characters;
  return { prefabs, characters: [...importedCharacters.values()] };
}
