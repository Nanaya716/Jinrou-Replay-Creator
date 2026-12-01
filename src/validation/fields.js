import { typefaces } from '../fonts.js';

const reserved = new Set(['__proto__', 'prototype', 'constructor']);

export function fail(path, message) {
  throw new Error(`工程格式无效：${path} ${message}`);
}

export function object(value, path, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(path, '应为对象');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${path}.${key}`, '是不支持的字段');
}

export function string(value, path, max = 200, empty = true) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) fail(path, `应为${empty ? '' : '非空'}文字（最多 ${max} 字符）`);
}

export function identifier(value, path, empty = false) {
  string(value, path, 120, empty);
  if ((value && reserved.has(value)) || /[\u0000-\u001f\u007f]/u.test(value)) fail(path, '含有无效标识');
}

export function name(value, path) {
  string(value, path, 200, false);
  if (reserved.has(value)) fail(path, '不可使用此名称');
}

export function number(value, path, min, max, integer = false) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    fail(path, `应为 ${min} 至 ${max} 的${integer ? '整数' : '数值'}`);
  }
}

export function list(value, path, max) {
  if (!Array.isArray(value) || value.length > max) fail(path, `应为数组（最多 ${max} 项）`);
}

export function indexById(items, path) {
  const records = new Map();
  for (const item of items) {
    if (!item || typeof item !== 'object') fail(path, '数组元素应为对象');
    identifier(item.id, `${path}.id`);
    if (records.has(item.id)) fail(`${path}.id`, '不可重复');
    records.set(item.id, item);
  }
  return records;
}

export function reference(value, path, ids, empty = true) {
  identifier(value, path, empty);
  if (value && !ids.has(value)) fail(path, '引用的项目不存在');
}

export function imageReference(id, path, assets, message, empty = true) {
  reference(id, path, assets, empty);
  if (id && assets.get(id).type !== 'image') fail(path, message);
}

export function validateBounds(box, path) {
  for (const key of ['x', 'y']) number(box[key], path + '.' + key, -32_768, 32_768);
  for (const key of ['w', 'h']) number(box[key], path + '.' + key, 1, 32_768);
}

export function knownFont(id, fonts) {
  return typeof id === 'string' && (Object.hasOwn(typefaces, id) || fonts.has(id));
}

export function color(value, path) {
  string(value, path, 100, false);
  if (!/^(?:#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})|[a-z]+|(?:rgba?|hsla?)\([\d\s.,%+\-/]+\))$/i.test(value)) fail(path, '应为有效颜色');
}

export function validateRich(value, path, text, fontIds) {
  if (value === undefined) return;
  list(value, path, 20000);
  if (typeof text !== 'string') fail(path, '需要对应的正文');
  let end = 0;
  for (const span of value) {
    object(span, path, ['start', 'end', 'bold', 'italic', 'underline', 'color', 'fontFamily', 'fontSize']);
    number(span.start, path, end, text.length, true);
    number(span.end, path, span.start + 1, text.length, true);
    for (const key of ['bold', 'italic', 'underline']) if (span[key] !== undefined && typeof span[key] !== 'boolean') fail(path, '文字样式无效');
    if (span.fontSize !== undefined) number(span.fontSize, path, 6, 600);
    if (span.fontFamily !== undefined && !knownFont(span.fontFamily, fontIds)) fail(path, '字体无效');
    if (span.color !== undefined) color(span.color, path);
    end = span.end;
  }
}
