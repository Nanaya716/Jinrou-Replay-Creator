// Exhaustive visual regression against the original compositor, using the author's own fixture.
// No browser, sample modification or network requests are needed after npm run sample.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromLegacy } from '../studio/importer.js';
import { compile, FPS } from '../studio/engine.js';
import { frameState } from '../studio/frames.js';
import { shotAt } from '../studio/classic-stage.js';
import { planExport } from '../src/export-range.js';
import { resolvedLayers } from '../src/rendering/frame-layers.js';

const source = JSON.parse(
  await readFile(new URL('../Workspace/replays/15人听狂村示例工程.json', import.meta.url), 'utf8')
);
const project = fromLegacy(source);

// The adapter resolves visibility, notes and roster state before painting a single shot.
// Compare the actual visible attributes, not these consumed authoring structures.
const inputs = new Set([
  'sourceTime',
  'note',
  'roster',
  'rosterCount',
  'channelArt',
  'psdTextFrames',
  'name',
  'id',
  'clipId',
]);
function compare(left, right, where) {
  assert.equal(left.length, right.length, where);
  for (let i = 0; i < left.length; i++) {
    const a = left[i],
      b = right[i];
    for (const key of Object.keys(a)) {
      if (inputs.has(key) || a[key] === b[key]) continue;
      if (typeof a[key] === 'number' && typeof b[key] === 'number' && Math.abs(a[key] - b[key]) < 1e-7) continue;
      assert.deepEqual(a[key], b[key], where + ' · ' + a.name + ' · ' + key);
    }
    for (const key of Object.keys(b))
      if (!(key in a) && !inputs.has(key)) assert.equal(b[key], undefined, where + ' · ' + b.name + ' · ' + key);
  }
}
const fixed = l => l.type !== 'subtitle';
for (const view of ['shared', 'wolf', 'public', 'all']) {
  const plan = compile(project, view);
  const old = planExport(source, {
    includeWolves: view === 'wolf' || view === 'all',
    includeShared: view === 'shared' || view === 'all',
  });
  assert.equal(old.endFrame, plan.frames);
  let staticFrames = 0,
    subtitles = 0;
  for (const e of plan.entries) {
    let prior, previousKey;
    for (let f = e.start; f < e.end; f++) {
      const where = view + ' / ' + e.index + ' / ' + f;
      const reference = resolvedLayers(old.project, f / FPS);
      const { stage, time, frame } = shotAt(project, e, f - e.start);
      compare(reference, resolvedLayers(stage, time, '', frame), where);
      const next = frameState(project, e, f - e.start);
      if (next.key !== null && previousKey?.key === next.key) {
        compare(reference, prior, where + ' · 静帧复用');
        staticFrames++;
      } else if (next.plate && previousKey?.plate === next.plate && next.top > 0) {
        compare(reference.filter(fixed), prior.filter(fixed), where + ' · 字幕带');
        subtitles++;
      }
      previousKey = next;
      prior = reference;
    }
  }
  console.log(view, plan.frames, 'frames matched,', staticFrames, 'unchanged,', subtitles, 'caption-only');
}
