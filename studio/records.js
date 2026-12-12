const roles = { 占卜师: '#2463a8', 灵能者: '#20a2f3', 猫又: '#b6509d', 共有者: '#168464', 猎人: '#3a7644' };
const ink = '#262b26',
  red = '#c93636';

function liveRecord(project, entry) {
  const groups = new Map(),
    rich = [];
  let text = '';
  function append(value, color = ink, bold = false) {
    if (!value) return;
    const start = text.length;
    text += value;
    rich.push({ start, end: text.length, color, ...(bold && { bold }) });
  }
  for (const r of entry.board) {
    const role = r.claim || '其他';
    if (!groups.has(role)) groups.set(role, []);
    groups.get(role).push(r);
  }
  for (const [role, rows] of groups) {
    if (text) append('\n');
    append('【' + role + '】', roles[role] || '#725232', true);
    for (const row of rows) {
      const name = project.cast.find(ch => ch.id === row.id)?.name;
      if (!name) continue;
      append('\n');
      append(name, ink, true);
      if (row.results.length) append('：');
      for (const token of row.results.join('→').split(/([●○])/u)) {
        append(token, token === '●' ? red : token === '○' ? '#2a7a5b' : ink, token === '●' || token === '○');
      }
    }
  }
  return { text, rich };
}

function footer(execution, names) {
  const title = execution ? '处刑：' : '死体：';
  return {
    text: title + (names.length ? '\n' + names.join(' → ') : ''),
    rich: [{ start: 0, end: title.length, color: execution ? ink : red, bold: true }],
  };
}

// Preserve earlier, hand-typeset notes when editing a later event. The first changed
// record (including a deleted or hidden event) starts a new automatically computed run.
function firstChange(p, entries, accepts) {
  if (!p.skin?.records || p.cast.some(ch => ch.classicSceneState && ch.classicSceneState.name !== ch.name))
    return 0;
  const original = p.skin.records.filter(accepts);
  const actual = entries.filter(e => accepts(e.clip));
  const positions = new Map((p.skin.order || []).map((id, i) => [id, i]));
  for (let i = 0; i < Math.max(original.length, actual.length); i++) {
    const old = original[i],
      current = actual[i]?.clip;
    if (
      old &&
      current &&
      ['id', 'speaker', 'claim', 'result', 'target', 'exitKind', 'channel'].every(k => old[k] === current[k])
    )
      continue;
    const afterOld = positions.get(old?.id);
    const next = afterOld === undefined ? undefined : entries.find(e => positions.get(e.clip.id) >= afterOld);
    return Math.min(next?.index ?? Infinity, actual[i]?.index ?? Infinity);
  }
  return Infinity;
}

function track(layer) {
  let state = { text: layer.text || '', hidden: !!layer.hidden, ...(layer.rich ? { rich: layer.rich } : {}) };
  const changes = new Map(layer.note.changes.map(row => [row.clipId, row]));
  return id => {
    const change = changes.get(id);
    if (change) {
      state = { ...state };
      if (change.text !== undefined) {
        state.text = change.text;
        if (change.rich?.length || layer.rich) state.rich = change.rich || [];
        else delete state.rich;
      }
      if (change.hidden !== undefined) state.hidden = change.hidden;
    }
    return { ...state };
  };
}

export function recordsFor(p, entries, base) {
  const records = new WeakMap();
  const byId = new Map(p.cast.map(ch => [ch.id, ch]));
  const boardFrom = firstChange(p, entries, r => r.claim || r.result);
  const deathFrom = firstChange(p, entries, r => r.target !== undefined);
  const notes = base.layers.filter(l => l.note).map(l => [l, track(l)]);
  const executed = [],
    killed = [];
  const automatic = new WeakMap();
  for (const e of entries) {
    const c = e.clip;
    if (c.type === 'death' && byId.has(c.target)) {
      const night = c.exitKind
        ? c.exitKind === 'killed'
        : e.night || /尸体|夜间|襲撃|无残|発見/.test((c.title || '') + c.text);
      (night ? killed : executed).push(byId.get(c.target).name);
    }
    const next = new Map();
    for (const [l, read] of notes) {
      const state = read(c.id);
      if (l.id === 'village-final-day') {
        if (Number(state.text?.match(/\d+/)?.[0]) !== e.day) state.text = '第 ' + e.day + ' 日';
      } else if (l.id === 'village-final-note-body') {
        if (e.index >= boardFrom) {
          if (!automatic.has(e.board)) automatic.set(e.board, liveRecord(p, e));
          Object.assign(state, automatic.get(e.board));
        }
        if (e.note) state.text = (state.text ? state.text + '\n' : '') + e.note;
      } else if (e.index >= deathFrom && ['处刑记录', '死体记录'].includes(l.name)) {
        Object.assign(state, footer(l.name === '处刑记录', l.name === '处刑记录' ? executed : killed));
      }
      next.set(l.id, state);
    }
    records.set(e, next);
  }
  return records;
}
