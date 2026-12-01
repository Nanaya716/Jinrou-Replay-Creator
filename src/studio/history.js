// Snapshots share the project's immutable revision. Only consecutive edits of the
// same field and selection may reuse an undo point, regardless of the UI language.
export class EditHistory {
  #undo = [];
  #redo = [];
  #previousEdit;

  peek(direction) {
    return (direction === 'undo' ? this.#undo : this.#redo).at(-1);
  }

  record(snapshot, action, selectionKey, at = Date.now()) {
    const field = action?.textEdit;
    const previous = this.#previousEdit;
    const merge = field && previous && previous.field === field
      && previous.selectionKey === selectionKey && at - previous.at <= 800;
    if (!merge) {
      this.#undo.push({ ...snapshot, action });
      if (this.#undo.length > 120) this.#undo.shift();
    }
    this.#previousEdit = field ? { field, selectionKey, at } : undefined;
    this.#redo.length = 0;
  }

  step(direction, currentSnapshot) {
    const undoing = direction === 'undo';
    const from = undoing ? this.#undo : this.#redo;
    const to = undoing ? this.#redo : this.#undo;
    const point = from.pop();
    if (point) {
      to.push({ ...currentSnapshot, action: point.action });
      this.#previousEdit = undefined;
    }
    return point;
  }

  updateProjects(update) {
    for (const point of this.#undo) update(point.project);
    for (const point of this.#redo) update(point.project);
  }

  clear() {
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#previousEdit = undefined;
  }
}
