import { typefaces } from '../fonts.js';
import { FONT_LIMITS, mediaTypes } from '../project-format.js';
import { fail, identifier, name, object, string } from './fields.js';

const validatedFontSources = new WeakMap();
const validatedAssetSources = new WeakMap();

// Clones can reuse validation of the same immutable source string.
export function copyMediaRecords(project) {
  const copyRecords = (items, validated) => items.map(item => {
    const copy = { ...item };
    if (validated.has(item)) validated.set(copy, validated.get(item));
    return copy;
  });
  return {
    assets: copyRecords(project.assets, validatedAssetSources),
    fonts: copyRecords(project.fonts || [], validatedFontSources),
  };
}

function safeSource(src, type, path) {
  string(src, path, 50_000_000, false);
  const mime = { image: '(?:png|jpeg|webp|gif|avif|bmp|x-icon)', video: '(?:mp4|webm|ogg|quicktime)', audio: '(?:mpeg|mp3|wav|x-wav|ogg|mp4|aac|flac|webm)' };
  if (src.startsWith('data:')) {
    const pattern = new RegExp(`^data:${type}/${mime[type]};base64,[A-Za-z0-9+/]+={0,2}$`);
    if (!pattern.test(src) || src.slice(src.indexOf(',') + 1).length % 4 !== 0) fail(path, '仅支持 base64 图片、视频或音频');
    return;
  }
  let decoded;
  try { decoded = decodeURIComponent(src); } catch { fail(path, '含有无效 URL 编码'); }
  const extension = {
    image: /\.(?:png|jpe?g|webp|gif|avif|bmp|ico)$/i,
    video: /\.(?:mp4|webm|mov|m4v|ogv)$/i,
    audio: /\.(?:mp3|wav|ogg|m4a|aac|flac|opus|webm)$/i,
  };
  const builtInImage = type === 'image' && decoded.startsWith('assets/') && /\.(?:png|jpe?g|webp)$/i.test(decoded);
  const localVault = /^assets\/imported\/[a-f0-9]{64}\.[a-z0-9]+$/i.test(decoded) && extension[type].test(decoded);
  const projectMedia = builtInImage || localVault || decoded.startsWith('gnosia村素材/');
  const invalidPart = decoded.split('/').some(part => !part || part === '.' || part === '..');
  if (!projectMedia || /[?#]/u.test(src) || /[\\\u0000-\u001f\u007f:%]/u.test(decoded) || invalidPart || !extension[type].test(decoded)) {
    fail(path, '素材须为工程内的媒体、内置图片或导入的媒体数据');
  }
}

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
  string(font.src, `${path}.src`, FONT_LIMITS.sourceLength, false);
  if (validatedFontSources.get(font) === font.src) return font;
  if (/^assets\/imported\/[a-f0-9]{64}\.(ttf|otf|woff2?)$/.test(font.src)) {
    validatedFontSources.set(font, font.src);
    return font;
  }
  const match = /^data:font\/(ttf|otf|woff|woff2);base64,/.exec(font.src);
  if (!match) fail(`${path}.src`, '请选择素材库或工程内嵌的 TTF、OTF、WOFF 或 WOFF2 字体');
  const encoded = font.src.slice(match[0].length);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ||
      (encoded.endsWith('==') && (alphabet.indexOf(encoded.at(-3)) & 15)) ||
      (!encoded.endsWith('==') && encoded.endsWith('=') && (alphabet.indexOf(encoded.at(-2)) & 3))) fail(`${path}.src`, '字体 Base64 数据无效');
  const length = encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
  if (!validFontHeader(match[1], length, atob(encoded.slice(0, 8)).slice(0, 4))) fail(`${path}.src`, '数据不是对应格式的字体');
  validatedFontSources.set(font, font.src);
  return font;
}

export function validateMedia(assets, fonts) {
  let sourceSize = 0;
  for (const asset of assets) {
    object(asset, 'asset', ['id', 'name', 'type', 'src']);
    name(asset.name, 'asset.name');
    if (!mediaTypes.includes(asset.type)) fail('asset.type', '是不支持的素材类型');
    const checked = validatedAssetSources.get(asset);
    if (!checked || checked.type !== asset.type || checked.src !== asset.src) {
      safeSource(asset.src, asset.type, 'asset.src');
      validatedAssetSources.set(asset, { type: asset.type, src: asset.src });
    }
    sourceSize += asset.src.length;
  }
  for (const font of fonts) {
    validateFont(font);
    sourceSize += font.src.length;
  }
  if (sourceSize > FONT_LIMITS.totalSourceLength) fail('assets/fonts', '素材与字体数据总量不能超过 200 MB');
}
