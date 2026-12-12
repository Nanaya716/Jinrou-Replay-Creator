import { uid } from './engine.js';
import { fromLegacy } from './importer.js';
import { Editor } from './edit.js';

const base = '/api/studio/';
async function request(path, options = {}) {
  const res = await fetch(base + path, {
    ...options,
    headers: { 'X-Studio': '2', 'Content-Type': 'application/json' },
  });
  if (res.status === 204) return null;
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || '无法访问本地工程。');
  return body;
}
export const listProjects = () => request('projects');
export async function openProject(id, backup = false) {
  const item = await request('projects?id=' + encodeURIComponent(id) + (backup ? '&backup' : ''));
  const doc = new Editor(item.project, backup ? uid() : item.id, backup ? 0 : item.revision);
  if (backup) {
    doc.project.title += ' · 恢复';
    doc.generation++;
  }
  return doc;
}
export async function example() {
  const raw = await request('example');
  if (!raw) return null;
  const doc = new Editor(fromLegacy(raw));
  // Show a representative daytime exchange on first opening. Playback and export still include the prologue.
  const e =
    doc.plan.entries.find(e => !e.night && e.clip.result && e.board.length >= 4) ||
    doc.plan.entries.find(e => !e.night && e.clip.speaker);
  if (e) doc.select(e.clip.id);
  return doc;
}

export function save(doc) {
  if (doc.inflight) return doc.inflight.then(() => (doc.dirty ? save(doc) : undefined));
  // A second Save without an edit must not displace the last useful recovery copy.
  if (doc.revision && !doc.dirty) return Promise.resolve();
  const generation = doc.generation;
  doc.inflight = request('projects?id=' + doc.id, {
    method: 'POST',
    body: JSON.stringify({ project: doc.project, revision: doc.revision }),
  })
    .then(meta => {
      doc.revision = meta.revision;
      doc.saved = generation;
      return meta;
    })
    .finally(() => {
      doc.inflight = null;
    });
  return doc.inflight;
}

export function download(text, name, mime = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type: mime + ';charset=utf-8' }));
  a.download = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-');
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function choose(accept, multiple = false) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}
