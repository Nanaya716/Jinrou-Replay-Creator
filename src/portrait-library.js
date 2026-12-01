import { imageAsset } from './village-kit.js';
import { makePortraitExpression } from './portrait-layout.js';

const aliasLookup = new Map();

export function setPortraitAliases(rows) {
  aliasLookup.clear();
  const aliases = Array.isArray(rows) ? rows.filter(row => Array.isArray(row) && typeof row[0] === 'string'
    && Array.isArray(row[1]) && row[1].every(name => typeof name === 'string')) : [];
  for (const [canonical, names] of aliases) {
    for (const name of [canonical, ...names]) aliasLookup.set(name.toLowerCase(), canonical);
  }
  return aliases;
}

export function normalizeCharacterName(rawName = '') {
  return String(rawName || '')
    .trim()
    .replace(/^(?:备用|\d+[-_.\s]*)/u, '')
    .replace(/\s*[（(][^）)]*(?:主持|GM|旁白|系统)[^）)]*[）)]\s*$/iu, '')
    .trim();
}

export function canonicalCharacterKey(rawName = '') {
  const trimmed = String(rawName || '').trim();
  if (!trimmed) return '';
  const direct = aliasLookup.get(trimmed.toLowerCase());
  if (direct) return direct;
  const normalized = normalizeCharacterName(trimmed);
  return aliasLookup.get(normalized.toLowerCase()) || normalized;
}

export function cleanExpressionLabel(filename = '') {
  const base = String(filename || '').replace(/\.[^.]+$/u, '').trim();
  if (!base) return '默认';
  if (base === '原始表情' || base === 'なつみ' || base === '五島') return '默认';
  const numbered = base.match(/^\d+[-_](.+)$/u);
  if (numbered) return numbered[1].trim();
  if (base.startsWith('bea_')) {
    const part = base.replace(/^bea_[a-z0-9_]+\.bup\.bmp/iu, '').replace(/^デフォ/u, '默认');
    return part || '默认';
  }
  if (/^(?:ri1|kei1)_/iu.test(base)) {
    const part = base.replace(/^(?:ri1|kei1)_/iu, '').replace(/_0$/u, '');
    return part
      .replace(/^Def/iu, '默认 ')
      .replace(/^Majime/iu, '认真 ')
      .replace(/^Komaru/iu, '困扰 ')
      .replace(/^Ikari/iu, '愤怒 ')
      .replace(/^Niko/iu, '微笑 ')
      .replace(/^Niyari/iu, '得意 ')
      .replace(/^Warai/iu, '大笑 ')
      .trim() || '默认';
  }
  if (base.startsWith('凛')) {
    return base.replace(/^凛/u, '').replace(/コート/u, '').replace(/\(遠\)$/u, '').trim() || '默认';
  }
  if (base.startsWith('なつみ')) {
    return base.replace(/^なつみ/u, '').trim() || '默认';
  }
  if (base.startsWith('五島')) {
    return base.replace(/^五島/u, '').trim() || '默认';
  }
  return base.replace(/^表情[-_]/u, '表情 ');
}

export function pickDefaultPortraitFile(files = []) {
  if (!files.length) return '';
  const patterns = [
    /^原始表情\./iu,
    /^01[-_]/u,
    /デフォ[1１]\./iu,
    /^(?:ri1_DefA1_0|kei1_Def1_0)\./iu,
    /01a\(遠\)\./iu,
    /^(?:Ace-01-01|June-01-05|IN01AX|SA01AX|sa01bl|SUZ_ASA_40000100|Rantaro \(1\)|なつみ|五島)\./iu,
  ];
  for (const regex of patterns) {
    const found = files.find(file => regex.test(typeof file === 'string' ? file : file.name));
    if (found) return typeof found === 'string' ? found : found.name;
  }
  const first = files[0];
  return typeof first === 'string' ? first : first.name;
}

export function matchPortraitFolder(characterName, catalog = []) {
  if (!characterName || !Array.isArray(catalog) || !catalog.length) return null;
  const key = canonicalCharacterKey(characterName);
  if (!key) return null;
  return catalog.find(entry =>
    canonicalCharacterKey(entry.name) === key ||
    canonicalCharacterKey(entry.folder) === key ||
    (entry.aliases || []).some(alias => canonicalCharacterKey(alias) === key)
  ) || null;
}

export function selectCuratedPortraitFiles(entry, maxExpressions = 16) {
  const files = entry?.files || [];
  if (!files.length) return [];
  const defaultName = entry.defaultFile || pickDefaultPortraitFile(files);
  const defaultItem = files.find(item => item.name === defaultName) || files[0];
  const rest = files.filter(item => item !== defaultItem);
  if (files.length <= maxExpressions) return [defaultItem, ...rest];
  const step = rest.length / Math.max(1, maxExpressions - 1);
  const picked = [defaultItem];
  for (let i = 0; i < maxExpressions - 1; i++) {
    const candidate = rest[Math.min(rest.length - 1, Math.floor(i * step))];
    if (candidate && !picked.includes(candidate)) picked.push(candidate);
  }
  return picked;
}

export function applyLibraryPortraitsToCharacter(project, characterId, entry, { maxExpressions = 16, selectedPaths = null } = {}) {
  const person = project.characters.find(item => item.id === characterId);
  if (!person || !entry?.files?.length) return 0;
  const items = Array.isArray(selectedPaths) && selectedPaths.length
    ? entry.files.filter(file => selectedPaths.includes(file.path || file.url || file.src))
    : selectCuratedPortraitFiles(entry, maxExpressions);
  if (!items.length) return 0;
  const existingAssets = new Set(person.expressions.map(exp => exp.assetId));
  let added = 0;
  for (const file of items) {
    if (person.expressions.length >= 200) break;
    const fileSrc = file.path || file.url || file.src;
    if (!fileSrc) continue;
    const label = cleanExpressionLabel(file.name);
    const assetName = `${person.name} · ${label}`;
    const assetId = imageAsset(project, fileSrc, assetName);
    if (existingAssets.has(assetId)) continue;
    const expression = makePortraitExpression(project, assetId, label);
    person.expressions.push(expression);
    existingAssets.add(assetId);
    if (!person.portraitId) {
      person.portraitId = assetId;
      person.defaultExpressionId = expression.id;
    }
    added++;
  }
  return added;
}

export function autoMatchProjectPortraits(project, catalog = [], { maxExpressions = 14 } = {}) {
  let matchedCharacters = 0, addedExpressions = 0;
  for (const person of project.characters) {
    const entry = matchPortraitFolder(person.name, catalog);
    if (!entry) continue;
    const count = applyLibraryPortraitsToCharacter(project, person.id, entry, { maxExpressions });
    if (count > 0 || person.portraitId) matchedCharacters++;
    addedExpressions += count;
  }
  return { matchedCharacters, addedExpressions };
}
