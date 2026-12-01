import { validateProject } from '../model.js';
import { checkFontFile, checkProjectFileSize, collectWorkspaceAssets } from '../local-files.js';
import { uiMessages } from '../i18n.js';
import { action, elements } from './dom.js';

const fileTypes = [{ description: 'Replay 工程', accept: { 'application/json': ['.json'] } }];

async function readProject(file) {
  checkProjectFileSize(file);
  const project = validateProject(JSON.parse(await file.text()));
  for (const font of project.fonts || []) await checkFontFile(font);
  return project;
}

export function readSelectedProject(input) {
  const file = input.files[0];
  input.value = '';
  return file ? readProject(file) : null;
}

function showMissingAssets(paths, messages) {
  const report = elements('dialog', 'prep-psd');
  const list = elements('textarea', 'prep-input');
  list.readOnly = true;
  list.rows = Math.min(12, paths.length + 1);
  list.setAttribute('aria-label', messages.missingPaths);
  list.value = paths.join('\n');
  report.setAttribute('aria-label', messages.missingTitle);
  report.append(
    elements('h2', '', messages.missingTitle),
    elements('p', '', messages.restoreFiles),
    list,
    action(messages.close, true, () => report.close()),
  );
  report.addEventListener('close', () => report.remove(), { once: true });
  document.body.append(report);
  report.showModal();
}

async function writeFile(file, blob) {
  const stream = await file.createWritable();
  try {
    await stream.write(blob);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}

function downloadFile(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = elements('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function createProjectFiles({ input, getState, activate, restoredDraft, showDialog, notify }) {
  const nativePicker = window.replayDesktop && typeof window.showSaveFilePicker === 'function'
    && typeof window.showOpenFilePicker === 'function';
  let currentFile = null;
  let saving = false;
  let savedRevision = restoredDraft ? -1 : getState().revision;
  let openRequest = 0;

  async function save(asCopy = false) {
    if (saving) return false;
    saving = true;
    const { project, session, revision } = getState();
    const messages = uiMessages().saveProject;
    try {
      const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
      checkProjectFileSize(blob);
      const name = (project.title.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_') || '工程') + '.jinrou.json';
      let file = null;
      if (nativePicker) {
        file = asCopy ? null : currentFile;
        if (!file) file = await window.showSaveFilePicker({ suggestedName: name, types: fileTypes });
      }
      if (session !== getState().session) return false;
      const missing = await collectWorkspaceAssets([...project.assets, ...(project.fonts || [])], { includePresetFonts: true });
      if (session !== getState().session) return false;
      if (file) {
        await writeFile(file, blob);
        if (session !== getState().session) return false;
        currentFile = file;
        notify(messages.saved(file.name));
      } else {
        downloadFile(name, blob);
        notify(messages.downloaded);
      }
      savedRevision = revision;
      if (missing.length) showMissingAssets(missing, messages);
      return revision === getState().revision;
    } catch (error) {
      if (error.name !== 'AbortError') notify(messages.failed(error.message));
      return false;
    } finally {
      saving = false;
    }
  }

  function replace(project, options = {}, file = null) {
    ++openRequest;
    const apply = () => {
      currentFile = null;
      savedRevision = -1;
      activate(project, options);
      currentFile = file;
      if (file) savedRevision = getState().revision;
    };
    if (getState().revision === savedRevision) {
      apply();
      return;
    }
    const body = showDialog('替换当前工作区？');
    const dialog = body.closest('dialog');
    const actions = elements('div', 'dialog-actions');
    const pending = () => dialog.open && actions.isConnected;
    const saveFirst = async () => {
      if (!await save() || !pending()) return;
      try {
        // Saving to the file being reopened supersedes the snapshot read before the save.
        const sameFile = file && currentFile && await file.isSameEntry(currentFile);
        if (!pending() || getState().revision !== savedRevision) return;
        dialog.close();
        if (!sameFile) apply();
      } catch (error) {
        notify('无法确认工程文件，当前工作区已保留。' + error.message);
      }
    };
    actions.append(
      action('取消', false, () => dialog.close()),
      action('先保存并继续', false, saveFirst),
      action('替换', true, () => { dialog.close(); apply(); }),
    );
    body.append(elements('p', '', '新工程将替换当前草稿。你可以先保存一份工程文件。'), actions);
  }

  async function open() {
    if (!nativePicker) {
      input.click();
      return;
    }
    const request = ++openRequest;
    try {
      const [file] = await window.showOpenFilePicker({ types: fileTypes });
      const project = await readProject(await file.getFile());
      if (request === openRequest) replace(project, {}, file);
    } catch (error) {
      if (request === openRequest && error.name !== 'AbortError') notify('打开失败，当前工程已保留。' + error.message);
    }
  }

  input.onchange = async () => {
    const request = ++openRequest;
    try {
      const project = await readSelectedProject(input);
      if (project && request === openRequest) replace(project);
    } catch (error) {
      if (request === openRequest) notify('打开失败，当前工程已保留。' + error.message);
    }
  };
  return {
    open, save, replace,
    get saving() { return saving; },
    get dirty() { return savedRevision !== getState().revision; },
  };
}
