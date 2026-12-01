import { uiMessages } from './i18n.js';
import { fetchPortraitCatalog } from './preparation.js';
import { applyJinrouLog, isStructuredJinrouLog } from './script-import.js';
import { availableNightImage } from './scenery.js';

export function openScriptImportDialog({ ctx, active, commit, choose, node, button, textArea }) {
  const messages = uiMessages().scriptImport;
  const session = ctx.getSession?.();
  const dialog = node('dialog', 's-import-script');
  const text = textArea('', () => {}, 'script-paste', 14);
  const examples = ctx.getProject().characters.slice(0, 2).map(person => messages.example(person.name));
  text.maxLength = 1_000_000;
  text.placeholder = [examples.join('\n') || messages.defaultExample, messages.placeholder].join('\n\n');
  const status = node('p', 's-guidance');
  status.setAttribute('role', 'status');
  dialog.addEventListener('close', () => dialog.remove());

  const optionsBar = node('div', 's-import-options');
  const options = {};
  for (const key of ['autoCreateCharacters', 'includeNightChannels', 'syncPublicNotes', 'autoPauses']) {
    const checkbox = Object.assign(node('input'), { type: 'checkbox', checked: true });
    options[key] = true;
    checkbox.onchange = () => { options[key] = checkbox.checked; };
    optionsBar.append(node('label', 's-preset-check', [checkbox, node('span', '', messages[key])]));
  }

  const fileInput = Object.assign(node('input'), {
    type: 'file', accept: '.md,.txt,text/markdown,text/plain', multiple: true, hidden: true,
  });
  fileInput.addEventListener('change', async () => {
    const files = Array.from(fileInput.files || []);
    if (!files.length) return;
    // File order determines clip order. Keep it consistent across editor languages.
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
    files.sort((a, b) => collator.compare(a.name, b.name));
    try {
      const contents = await Promise.all(files.map(file => file.text()));
      text.value = contents.join('\n\n');
      status.textContent = messages.filesRead(files.map(file => file.name));
    } catch (error) {
      status.textContent = messages.fileError(error.message);
    } finally {
      fileInput.value = '';
    }
  });

  async function loadSample() {
    status.textContent = messages.sampleLoading;
    try {
      const response = await fetch('/api/sample-replay');
      if (!response.ok) throw new Error(messages.sampleError);
      const { days } = await response.json();
      if (!days?.length) throw new Error(messages.sampleMissing);
      text.value = days.map(day => day.content).join('\n\n');
      status.textContent = messages.sampleReady(days.map(day => day.name));
    } catch (error) {
      status.textContent = error.message;
    }
  }

  async function insert() {
    const log = text.value;
    const structured = isStructuredJinrouLog(log);
    insertButton.disabled = true;
    try {
      if (!log.trim()) throw new Error(messages.empty);
      const [portraitCatalog, nightImage] = structured
        ? await Promise.all([fetchPortraitCatalog().catch(() => []), options.includeNightChannels ? availableNightImage() : ''])
        : [[], ''];
      if (!dialog.open) return;
      if (session !== ctx.getSession?.()) throw new Error(messages.projectChanged);
      let summary;
      const accepted = commit(structured ? '导入人狼 Log' : '批量写入发言', project => {
        try {
          summary = applyJinrouLog(project, log, {
            ...options, portraitCatalog, nightImage, afterClipId: active?.id, defaultCharacterId: active?.characterId,
          });
        } catch (error) {
          // commit reports errors in the editor. Keep validation feedback visible inside this modal as well.
          status.textContent = error.message;
          throw error;
        }
      });
      if (accepted === false) return;
      dialog.close();
      if (summary.firstClipId) choose(summary.firstClipId);
      if (structured) ctx.notify?.(messages.imported(summary));
    } catch (error) {
      status.textContent = error.message;
    } finally {
      insertButton.disabled = false;
    }
  }

  const toolbar = node('div', 's-import-toolbar', [
    button(messages.files, () => fileInput.click(), 'folder'),
    button(messages.sample, loadSample, 'file'),
    fileInput,
  ]);
  const insertButton = button(messages.insert, insert, 'plus', 's-add');
  const actions = node('div', 'dialog-actions', [button(messages.cancel, () => dialog.close()), insertButton]);
  dialog.append(node('h2', '', messages.title), node('p', 's-guidance', messages.guidance), toolbar, optionsBar, text, status, actions);
  document.body.append(dialog);
  dialog.showModal();
  text.focus();
}
