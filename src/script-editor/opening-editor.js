import { makeOpeningPage, openingDuration, openingStillTime, OPENING_LIMITS, OPENING_ROLE_COLORS } from '../opening.js';
import { fontOptions } from '../font-controls.js';
import { richNoteEditor } from '../rich-notes.js';
import { node, field, number, select } from './controls.js';

const openingPalette = Object.entries(OPENING_ROLE_COLORS).map(([role, color]) => [color, role + '色']);

export function createOpeningEditor({ button, liveNumber, setComposing }, { editClip, render, preview, previewNumeric, textFamily, imageChoice }) {
  const openingSelections = new Map();

  function openingPageIndex(clip) {
    return Math.max(0, clip.opening.pages.findIndex(page => page.id === openingSelections.get(clip.id)?.pageId));
  }

  function renderOpening(clip, p) {
    const id = clip.id;
    const opening = clip.opening;
    const { pages, background, panel } = opening;
    const pageIndex = openingPageIndex(clip);
    const page = pages[pageIndex];
    const state = openingSelections.get(id);
    const text = page.boxes.find(box => box.id === state?.boxId) || page.boxes[0];
    const still = openingStillTime(opening, pageIndex);
    const choosePage = next => {
      openingSelections.set(id, { pageId: pages[next].id });
      render();
      preview(id, { seconds: openingStillTime(opening, next) });
    };
    const save = (label, change, { keepInput = false, live = false, seconds = still } = {}) => {
      const apply = item => {
        change(item.opening);
        item.duration = openingDuration(item.opening);
      };
      if (live) return previewNumeric?.(target => apply(target.clips.find(item => item.id === id)));
      return editClip(id, label, apply, { keepInput, position: { seconds } });
    };
    const changeTextBox = (label, change, options) => save(label, draft => {
      const draftPage = draft.pages.find(item => item.id === page.id);
      change(draftPage.boxes.find(item => item.id === text.id));
    }, options);
    const editBox = (label, key, value, options) => changeTextBox(label, box => { box[key] = value; }, options);
    const editArtwork = (section, key, value, live) => save('调整开幕画面', draft => {
      draft[section][key] = value;
    }, { live });
    const changePages = (label, nextPages, selected) => {
      openingSelections.set(id, { pageId: nextPages[selected].id });
      if (save(label, draft => { draft.pages = nextPages; }, { seconds: openingStillTime({ pages: nextPages }, selected) }) === false) {
        openingSelections.set(id, state);
        render();
      }
    };
    const move = offset => {
      const next = [...pages];
      next.splice(pageIndex + offset, 0, next.splice(pageIndex, 1)[0]);
      changePages('调整开幕页顺序', next, pageIndex + offset);
    };
    const numeric = (label, key, current, min, max, update, multiplier = 1) => field(label,
      liveNumber(current * multiplier, min, max, (value, live) => update(value / multiplier, live), 'opening-' + key));
    const colorField = (label, key, current, update) => {
      const input = node('input', 's-input');
      input.type = /^#[\da-f]{6}$/i.test(current) ? 'color' : 'text';
      input.dataset.simpleField = 'opening-' + key;
      input.value = current;
      input.addEventListener('change', () => update(input.value));
      return field(label, input);
    };
    const geometry = (key, box, update) => node('div', 'note-geometry-grid',
      [['横向 / px', 'x', -32768], ['纵向 / px', 'y', -32768], ['宽 / px', 'w', 1], ['高 / px', 'h', 1]].map(([label, prop, min]) =>
        numeric(label, key + '-' + prop, box[prop], min, 32768, (value, live) => update(prop, value, live))));
    const limitButton = (label, action, icon, disabled) => {
      const control = button(label, action, icon);
      control.disabled = disabled;
      return control;
    };
    const durationInput = number(page.duration, OPENING_LIMITS.minSeconds, OPENING_LIMITS.maxSeconds, value => {
      save('修改开幕页时长', draft => { draft.pages.find(item => item.id === page.id).duration = value; });
    }, 'opening-page-duration');
    durationInput.step = '0.01';
    const pageChoices = pages.map((item, index) => {
      const title = item.boxes[0].text.split('\n', 1)[0].replace(/\s+/g, ' ').trim().slice(0, 20);
      return [String(index), `第 ${index + 1} 页${title ? ' · ' + title : ''}`];
    });
    const writer = richNoteEditor(text, 'opening-text', patch => changeTextBox('修改开幕文字', box => {
      box.text = patch.text;
      if (patch.rich?.length) box.rich = patch.rich;
      else delete box.rich;
    }, { keepInput: true }), {
      layer: text, fonts: fontOptions(p), label: '开幕文字', palette: openingPalette, initialColor: OPENING_ROLE_COLORS.人狼,
      onComposition: setComposing,
      loadFamily: textFamily && (fontFamily => textFamily(p, { fontFamily, fontWeight: text.fontWeight })),
    });
    writer.classList.add('s-opening-rich');
    const editor = node('div', 's-editor s-scene-editor', [
      node('div', 's-preset-grid', [
        field('开幕页', select(pageChoices, String(pageIndex), value => choosePage(Number(value)), 'opening-page')),
        field('本页时长 / 秒', durationInput),
      ]),
      node('div', 's-pause-actions', [
        limitButton('新增页', () => changePages('新增开幕页', [...pages, makeOpeningPage(p)], pages.length), 'plus', pages.length >= OPENING_LIMITS.pages),
        limitButton('上移', () => move(-1), 'arrow-up', pageIndex === 0),
        limitButton('下移', () => move(1), 'arrow-down', pageIndex === pages.length - 1),
        limitButton('移除页', () => changePages('移除开幕页', pages.filter(item => item !== page), Math.min(pageIndex, pages.length - 2)), 'trash', pages.length <= 1),
      ]),
      page.boxes.length > 1 && field('当前文字框', select(page.boxes.map(box => [box.id, box.name]), text.id, boxId => {
        openingSelections.set(id, { pageId: page.id, boxId });
        render();
        preview(id, { seconds: still });
      }, 'opening-box')),
      node('div', 's-field', [node('span', 's-label', text.heading ? '文字（首行为标题）' : '文字'), writer]),
      colorField('文字框默认颜色', 'text-color', text.color, value => editBox('修改开幕文字颜色', 'color', value)),
    ]);
    const textStyle = node('details', 's-opening-text-style', [node('summary', '', '文字位置与样式'),
      geometry('text', text, (key, value, live) => editBox('调整开幕文字位置', key, value, { live })),
      field('字体', select(fontOptions(p), text.fontFamily, value => editBox('修改开幕字体', 'fontFamily', value), 'opening-font')),
      node('div', 'note-geometry-grid', [
        numeric('字号 / px', 'font-size', text.fontSize, 6, 600, (value, live) => editBox('修改开幕字号', 'fontSize', value, { live })),
        numeric('行距 / px', 'line-height', text.lineHeight, 1, 1200, (value, live) => editBox('修改开幕行距', 'lineHeight', value, { live })),
        field('对齐', select([['left', '左对齐'], ['center', '居中'], ['right', '右对齐']], text.textAlign,
          value => editBox('修改开幕对齐', 'textAlign', value), 'opening-text-align')),
        field('字重', select([['400', '常规'], ['600', '半粗'], ['700', '粗体']], text.fontWeight,
          value => editBox('修改开幕字重', 'fontWeight', value), 'opening-font-weight')),
      ]),
    ]);
    const backgroundEdit = (key, value, live) => editArtwork('background', key, value, live);
    const backgroundSettings = node('details', 's-opening-background', [node('summary', '', '开幕背景与位置'),
      imageChoice('背景图', background.assetId, value => backgroundEdit('assetId', value), 'opening-image', '仅底色'),
      geometry('background', background, backgroundEdit),
      node('div', 'note-geometry-grid', [
        colorField('底色', 'background-color', background.color, value => backgroundEdit('color', value)),
        numeric('图片不透明度 / %', 'background-opacity', background.opacity, 0, 100, (value, live) => backgroundEdit('opacity', value, live), 100),
      ]),
    ]);
    const panelEdit = (key, value, live) => editArtwork('panel', key, value, live);
    const frameSettings = node('details', 's-opening-frame', [node('summary', '', '文字框底板与外侧遮罩'),
      geometry('panel', panel, panelEdit),
      node('div', 'note-geometry-grid', [
        colorField('底板颜色', 'panel-color', panel.color, value => panelEdit('color', value)),
        numeric('底板不透明度 / %', 'panel-opacity', panel.opacity, 0, 100, (value, live) => panelEdit('opacity', value, live), 100),
        colorField('边框颜色', 'panel-border-color', panel.borderColor, value => panelEdit('borderColor', value)),
        numeric('边框宽度 / px', 'panel-border', panel.borderWidth, 0, 100, (value, live) => panelEdit('borderWidth', value, live)),
        colorField('外侧遮罩颜色', 'dim-color', panel.dimColor, value => panelEdit('dimColor', value)),
        numeric('遮罩不透明度 / %', 'dim-opacity', panel.dimOpacity, 0, 100, (value, live) => panelEdit('dimOpacity', value, live), 100),
        numeric('圆角 / px', 'panel-radius', panel.radius, 0, 8192, (value, live) => panelEdit('radius', value, live)),
      ]),
    ]);
    editor.append(textStyle, backgroundSettings, frameSettings);
    return editor;
  }

  return {
    render: renderOpening,
    previewTime: clip => openingStillTime(clip.opening, openingPageIndex(clip)),
    reset: () => openingSelections.clear(),
  };
}
