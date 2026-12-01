import { typefaces } from '../fonts.js';
import { isWorkspaceMediaPath } from '../media/source.js';
import { mediaTypes } from '../project-format.js';
import { fail, identifier, name, object } from './fields.js';

export function validFontHeader(format, bytes, signature) {
  const signatures = { ttf: ['\0\x01\0\0', 'true'], otf: ['OTTO'], woff: ['wOFF'], woff2: ['wOF2'] };
  const minimum = { ttf: 12, otf: 12, woff: 44, woff2: 48 };
  return bytes >= minimum[format] && signatures[format].includes(signature);
}

export function validateFont(font, path = 'font') {
  object(font, path, ['id', 'name', 'src']);
  identifier(font.id, `${path}.id`);
  if (Object.hasOwn(typefaces, font.id)) fail(`${path}.id`, '不能与内置字体重复');
  name(font.name, `${path}.name`);
  if (!isWorkspaceMediaPath(font.src, 'font')) fail(`${path}.src`, '须为 Workspace 内的字体文件相对路径');
  return font;
}

export function validateMedia(assets, fonts) {
  for (const asset of assets) {
    object(asset, 'asset', ['id', 'name', 'type', 'src']);
    name(asset.name, 'asset.name');
    if (!mediaTypes.includes(asset.type)) fail('asset.type', '是不支持的素材类型');
    if (!isWorkspaceMediaPath(asset.src, asset.type)) fail('asset.src', '须为 Workspace 内的媒体文件相对路径');
  }
  for (const font of fonts) validateFont(font);
}
