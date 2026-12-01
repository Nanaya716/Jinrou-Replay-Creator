import { FLOW_STAGES, FLOW_PARTS, FONT_LIMITS, MAX_SECONDS } from '../project-format.js';
import { rosterDefinition } from '../roster.js';
import { validateScenePresets } from '../scene-presets.js';
import { authoredClipDuration } from '../timeline.js';
import { validateClip } from './clips.js';
import { color, fail, imageReference, validateBounds, indexById, list, name, number, object, reference, string } from './fields.js';
import { validateAudioCaptionBox, validateLayer, validateLayerClip } from './layers.js';
import { validateMedia } from './media.js';

function validateHeader(project) {
  object(project, 'project', [
    'version', 'title', 'width', 'height', 'fps', 'assets', 'fonts', 'characters', 'layers', 'clips', 'prefabs',
    'organization', 'scenePresets', 'replyLayout', 'flowTemplate', 'audioCaptionBox',
  ]);
  if (project.scenePresets !== undefined) validateScenePresets(project.scenePresets);
  if (project.replyLayout !== undefined) {
    object(project.replyLayout, 'replyLayout', ['panel', 'name', 'body', 'portrait']);
    for (const part of ['panel', 'name', 'body', 'portrait']) {
      const path = `replyLayout.${part}`, box = project.replyLayout[part];
      object(box, path, ['x', 'y', 'w', 'h']);
      validateBounds(box, path);
    }
  }
  if (project.version !== 1) fail('version', '仅支持版本 1');
  string(project.title, 'title', 200, false);
  for (const key of ['width', 'height']) number(project[key], key, 64, 7680, true);
  number(project.fps, 'fps', 1, 120, true);
  for (const [key, limit] of Object.entries({ assets: 5000, characters: 500, layers: 500, clips: 2000, prefabs: 100 })) list(project[key], key, limit);
}

function validateOrganization(groupsByKind, layerIds, assets) {
  object(groupsByKind, 'organization', ['layers', 'assets']);
  for (const kind of ['layers', 'assets']) {
    const groups = groupsByKind[kind];
    list(groups, `organization.${kind}`, 100);
    indexById(groups, `organization.${kind}`);
    const assigned = new Set();
    for (const group of groups) {
      const path = `organization.${kind}`;
      object(group, path, ['id', 'name', 'collapsed', 'members']);
      name(group.name, `${path}.name`);
      if (typeof group.collapsed !== 'boolean') fail(`${path}.collapsed`, '应为布尔值');
      list(group.members, `${path}.members`, kind === 'layers' ? 500 : 5000);
      for (const id of group.members) {
        reference(id, `${path}.members`, kind === 'layers' ? layerIds : assets, false);
        if (assigned.has(id)) fail(`${path}.members`, '成员不可重复分组');
        assigned.add(id);
      }
    }
  }
}

function validateFlowTemplate(template, assets) {
  object(template, 'flowTemplate', FLOW_STAGES);
  for (const [stage, parts] of Object.entries(template)) {
    object(parts, `flowTemplate.${stage}`, FLOW_PARTS);
    for (const [part, region] of Object.entries(parts)) {
      const path = `flowTemplate.${stage}.${part}`, artwork = ['background', 'frame'].includes(part);
      const fields = ['x', 'y', 'w', 'h'];
      if (artwork) fields.push('assetId', 'opacity');
      else if (['title', 'body', 'table'].includes(part)) fields.push('color');
      object(region, path, fields);
      validateBounds(region, path);
      if (artwork) {
        imageReference(region.assetId, `${path}.assetId`, assets, '流程美术必须引用图片', false);
        if (region.opacity !== undefined) number(region.opacity, `${path}.opacity`, 0, 1);
      } else if (region.color !== undefined) color(region.color, `${path}.color`);
    }
  }
}

function validateCharacters(characters, assets) {
  const expressions = new Map();
  for (const character of characters) {
    object(character, 'character', ['id', 'name', 'portraitId', 'nameplateId', 'expressions', 'portraitTransform', 'defaultExpressionId']);
    name(character.name, 'character.name');
    if (character.portraitTransform !== undefined) {
      object(character.portraitTransform, 'character.portraitTransform', ['dx', 'dy', 'scale']);
      for (const key of ['dx', 'dy']) number(character.portraitTransform[key], `character.portraitTransform.${key}`, -32_768, 32_768);
      number(character.portraitTransform.scale, 'character.portraitTransform.scale', 0.01, 20);
    }
    for (const key of ['portraitId', 'nameplateId']) {
      imageReference(character[key], `character.${key}`, assets, '必须引用图片');
    }
    list(character.expressions, 'character.expressions', 200);
    expressions.set(character.id, indexById(character.expressions, 'character.expressions'));
    if (character.defaultExpressionId !== undefined) reference(character.defaultExpressionId, 'character.defaultExpressionId', expressions.get(character.id));
    for (const expression of character.expressions) {
      object(expression, 'expression', ['id', 'name', 'assetId', 'dx', 'dy', 'scale', 'framing']);
      if (expression.framing !== undefined) {
        object(expression.framing, 'expression.framing', ['top', 'originX']);
        number(expression.framing.top, 'expression.framing.top', 0, 0.95);
        if (expression.framing.originX !== undefined) number(expression.framing.originX, 'expression.framing.originX', -32768, 65536);
      }
      name(expression.name, 'expression.name');
      imageReference(expression.assetId, 'expression.assetId', assets, '必须引用图片', false);
      for (const key of ['dx', 'dy']) number(expression[key], `expression.${key}`, -32_768, 32_768);
      number(expression.scale, 'expression.scale', 0.01, 20);
    }
  }
  return expressions;
}

function validatePrefabs(prefabs, refs) {
  const noClipIds = new Set();
  for (const prefab of prefabs) {
    object(prefab, 'prefab', ['id', 'name', 'layers']);
    name(prefab.name, 'prefab.name');
    list(prefab.layers, 'prefab.layers', 500);
    indexById(prefab.layers, 'prefab.layers');
    for (const layer of prefab.layers) {
      validateLayer(layer, 'prefab.layer', refs, noClipIds);
      if (layer.clipId) fail('prefab.layer.clipId', '预制体图层不能绑定发言');
      if (layer.sceneText !== undefined) fail('prefab.layer.sceneText', '预制体须保存演出文字快照');
      if (layer.scenePortrait !== undefined) fail('prefab.layer.scenePortrait', '预制体须保存公布图片快照');
      if (layer.sceneBackground !== undefined) fail('prefab.layer.sceneBackground', '预制体须保存普通背景图层');
      if (layer.nightPart !== undefined) fail('prefab.layer.nightPart', '预制体须保存夜晚镜头快照');
      if (layer.sceneryBase !== undefined) fail('prefab.layer.sceneryBase', '预制体须保存当前布景图片快照');
      if (layer.channelArt !== undefined) fail('prefab.layer.channelArt', '预制体须保存当前频道图片快照');
    }
  }
}

export function validateProject(project) {
  validateHeader(project);
  const assets = indexById(project.assets, 'assets');
  const characters = indexById(project.characters, 'characters');
  const clips = indexById(project.clips, 'clips');
  const layers = indexById(project.layers, 'layers');
  indexById(project.prefabs, 'prefabs');
  if (project.organization !== undefined) validateOrganization(project.organization, layers, assets);

  const fonts = project.fonts === undefined ? [] : project.fonts;
  list(fonts, 'fonts', FONT_LIMITS.count);
  const fontIds = indexById(fonts, 'fonts');
  if (project.audioCaptionBox !== undefined) validateAudioCaptionBox(project.audioCaptionBox, fontIds);
  if (project.flowTemplate !== undefined) validateFlowTemplate(project.flowTemplate, assets);
  validateMedia(project.assets, fonts);
  const expressions = validateCharacters(project.characters, assets);
  const refs = { project, assets, characters, clips, fonts: fontIds, expressions };
  for (const clip of project.clips) validateClip(clip, refs);
  for (const layer of project.layers) {
    validateLayer(layer, 'layer', refs);
    validateLayerClip(layer, clips.get(layer.clipId));
  }
  validatePrefabs(project.prefabs, refs);

  const sceneryBases = project.layers.filter(layer => layer.sceneryBase);
  if (sceneryBases.length > 1) fail('layers.sceneryBase', '仅可有一张布景背景');
  if (sceneryBases.some(layer => rosterDefinition(project, layer))) fail('layers.sceneryBase', '玩家头像不可同时承接布景切换');
  if (!sceneryBases.length && project.clips.some(clip => clip.scenery?.assetId)) fail('clip.scenery.assetId', '切换背景需要全局布景图层');
  // Keep the limit on authored timing so the automatic pauses also work in existing projects.
  if (project.clips.reduce((sum, clip) => sum + authoredClipDuration(clip), 0) > MAX_SECONDS) fail('duration', '工程最长为 12 小时');
  return project;
}
