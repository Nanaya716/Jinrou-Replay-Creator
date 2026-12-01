// Compare revisions in the same transaction so a second tab cannot overwrite a newer draft.
export async function openDraft() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('jinrou-replay-studio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('draft');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.onversionchange = () => db.close();
  // Older desktop builds check this marker before restoring a draft.
  // Set it without discarding a replay saved by an earlier version.
  await new Promise((resolve, reject) => {
    const tx = db.transaction('draft', 'readwrite'), store = tx.objectStore('draft');
    const request = store.get('edition');
    request.onsuccess = () => {
      if (request.result !== 'standalone-village-20261117') {
        store.put('standalone-village-20261117', 'edition');
      }
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('初始化草稿失败'));
  });
  const key = 'replay';
  const read = recordKey => new Promise((resolve, reject) => {
    const store = db.transaction('draft').objectStore('draft');
    const request = store.get(recordKey);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const initial = await read(key);
  let revision = initial?.revision ?? 0;
  return {
    project: initial?.project,
    write(project) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction('draft', 'readwrite');
        const store = tx.objectStore('draft');
        const check = store.get(key);
        let conflict = false;
        check.onsuccess = () => {
          if ((check.result?.revision ?? 0) !== revision) { conflict = true; tx.abort(); return; }
          store.put({ revision: revision + 1, project }, key);
        };
        tx.oncomplete = () => { revision++; resolve(); };
        tx.onabort = () => reject(conflict ? new Error('另一标签页已更新草稿，请保存工程文件后刷新。') : tx.error || new Error('本地草稿写入失败'));
      });
    },
  };
}
