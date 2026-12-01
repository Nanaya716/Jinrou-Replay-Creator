import { assetURL } from './media/source.js';

export const typefaces = {
  sans: { name: '黑体', family: '"Microsoft YaHei", "Noto Sans SC", sans-serif' },
  serif: { name: '宋体', family: '"Times New Roman", SimSun, "Songti SC", serif' },
  oppo: { name: 'OPPO Sans Medium', family: 'ReplayOppoSans, "OPPOSans M", "OPPOSans", sans-serif', file: 'OPPOSans-M.ttf' },
  wenkai: { name: '霞鹜文楷', family: 'ReplayWenKai, KaiTi, serif', file: 'LXGWWenKai-Regular.ttf', bold: 'LXGWWenKai-Bold.ttf' },
  gnosiaDigits: { name: 'Gnosia 数字', family: 'ReplayGnosiaDigits, "Gnosia Digits", "Microsoft YaHei", sans-serif', file: 'GnosiaDigits.ttf' },
  kyokashoNK: { name: 'UD 数字教科书体 NK', family: '"UD Digi Kyokasho NK", KaiTi, serif' },
  kyokashoNP: { name: 'UD 数字教科书体 NP', family: '"UD Digi Kyokasho NP", KaiTi, serif' },
};

const fontLoads = new Map();
let customFontSerial = 0;

export function loadTypeface(layer) {
  const id = layer.fontFamily || 'sans';
  if (!Object.hasOwn(typefaces, id)) throw new Error('工程中找不到字体：' + id);
  const face = typefaces[id];
  if (!face.file) return;
  const bold = face.bold && (layer.fontWeight === 'bold' || Number(layer.fontWeight) >= 600);
  const file = bold ? face.bold : face.file;
  if (!fontLoads.has(file)) {
    const font = new FontFace(face.family.split(',')[0], `url("/assets/fonts/${file}")`, { weight: bold ? '700' : '400' });
    // A fresh workspace uses the system fonts listed after the workspace family.
    fontLoads.set(file, font.load().then(loaded => document.fonts.add(loaded)).catch(() => undefined));
  }
  return fontLoads.get(file);
}

export function createTypefaceLoader() {
  const records = new Map();
  const localFaces = new Map();
  const fontSet = document.fonts;
  let disposed = false;
  function release(record) { if (record.loaded) fontSet.delete(record.loaded); }
  return {
    sync(project) {
      if (disposed) throw new Error('画布已关闭。');
      const sources = new Map((project.fonts || []).map(font => [font.id, font.src]));
      for (const [id, record] of records) if (sources.get(id) !== record.src) {
        release(record); records.delete(id);
      }
    },
    async load(project, layer) {
      if (disposed) throw new Error('画布已关闭。');
      const id = layer.fontFamily || 'sans';
      if (layer.psdFontName) {
        const name = layer.psdFontName;
        if (!localFaces.has(name)) {
          const family = 'ReplayPsdFont' + ++customFontSerial;
          const face = new FontFace(family, 'local(' + JSON.stringify(name) + ')', {
            weight: layer.fontWeight || '400', style: layer.fontStyle || 'normal',
          });
          const promise = face.load().then(loaded => {
            if (!disposed) fontSet.add(loaded);
            return family;
          }).catch(() => null);
          localFaces.set(name, { face, promise });
        }
        const family = await localFaces.get(name).promise;
        if (family) return family + ', sans-serif';
      }
      if (Object.hasOwn(typefaces, id)) {
        await loadTypeface(layer);
        return typefaces[id].family;
      }
      const definition = project.fonts?.find(font => font.id === id);
      if (!definition) throw new Error('工程中找不到字体：' + id);
      let record = records.get(id);
      if (record && record.src !== definition.src) { release(record); records.delete(id); record = null; }
      if (!record) {
        record = { src: definition.src, family: 'ReplayCustomFont' + ++customFontSerial, loaded: null, promise: null };
        const pending = record;
        // Canvas shares document.fonts across renderers; private aliases prevent project IDs from selecting another project's glyphs.
        record.promise = Promise.resolve().then(() => new FontFace(pending.family, `url(${JSON.stringify(assetURL(pending.src))})`).load()).then(face => {
          if (disposed || records.get(id) !== pending) throw new Error('字体加载已取消。');
          fontSet.add(face); pending.loaded = face;
        }).catch(error => {
          if (records.get(id) === pending) { release(pending); records.delete(id); }
          throw new Error('无法加载字体「' + definition.name + '」，请重新导入有效的字体文件。', { cause: error });
        });
        records.set(id, record);
      }
      await record.promise;
      if (disposed || records.get(id) !== record) throw new Error('字体加载已取消。');
      return record.family + ', sans-serif';
    },
    dispose() {
      disposed = true;
      for (const { face } of localFaces.values()) fontSet.delete(face);
      localFaces.clear();
      for (const record of records.values()) release(record);
      records.clear();
    },
  };
}
