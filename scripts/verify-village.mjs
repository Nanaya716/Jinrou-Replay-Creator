// Local integration fixture from origin/codex/example-15-player. Never modifies Workspace.
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { fromLegacy } from '../studio/importer.js';
import { atFrame, compile, diagnose, FPS, sample, srt, validate } from '../studio/engine.js';
import { sources } from '../studio/stage.js';
import { planExport } from '../src/export-range.js';
import { timeline } from '../src/model.js';
import { chapters, frameWindow, spanPixels } from '../studio/ruler.js';
import { time } from '../studio/ui.js';

const root = fileURLToPath(new URL('../Workspace/', import.meta.url));
let original;
try {
  original = JSON.parse(await readFile(path.join(root, 'replays/15人听狂村示例工程.json'), 'utf8'));
} catch (err) {
  if (err.code === 'ENOENT') throw new Error('请先运行 npm run sample 恢复示例，再检查。');
  throw err;
}
const p = fromLegacy(original);
assert.deepEqual(validate(JSON.parse(JSON.stringify(p))), p);
assert.equal(p.cast.length, 15);
assert.deepEqual(
  p.clips.map(c => c.id),
  original.clips.map(c => c.id)
);
assert.equal(p.clips.filter(c => c.quote).length, 56);
assert.equal(p.clips.flatMap(c => c.ballots || []).length, 46);
assert.equal(p.cast.flatMap(ch => ch.faces).length, 378);
const legacy = timeline(original);
const all = compile(p);
assert.deepEqual(
  all.entries.map(e => e.end),
  legacy.map(e => Math.ceil((e.end - 1e-9) * FPS))
);
const paths = new Set(original.assets.map(a => a.src));
await Promise.all([...paths].map(file => access(path.join(root, file))));
const results = [];
for (const [view, count] of Object.entries({ public: 316, shared: 345, wolf: 365, all: 394 })) {
  const plan = compile(p, view);
  assert.equal(plan.entries.length, count);
  const old = planExport(original, {
    includeShared: view === 'shared' || view === 'all',
    includeWolves: view === 'wolf' || view === 'all',
  });
  assert.equal(plan.frames, old.endFrame);
  assert.deepEqual(
    plan.entries.map(e => [e.clip.id, e.start]),
    timeline(old.project).map(e => [e.clip.id, Math.max(0, Math.ceil((e.start - 1e-9) * FPS))])
  );
  assert.equal(plan.entries.at(-1).dead.length, 11);
  assert.deepEqual(diagnose(p, view), []);
  const media = new Set(plan.entries.flatMap(e => sources(p, e)));
  for (const path of media) assert(paths.has(path));
  const subtitles = srt(plan, p);
  for (const e of plan.entries) {
    assert(view === 'all' || e.clip.channel === 'public' || e.clip.channel === view);
    assert.equal(atFrame(plan, e.start), e);
    assert.equal(atFrame(plan, e.end - 1), e);
    assert.equal(sample(e, e.end - e.start - 1).text, e.clip.text);
    for (const seconds of [0, 10, 30, 120]) {
      const [a, b] = frameWindow(plan, e.start, seconds);
      assert(spanPixels(e, a, b, 940).w > 0);
    }
  }
  const sections = chapters(plan);
  assert.equal(sections[0].start, 0);
  assert.equal(sections.at(-1).end, plan.frames);
  assert.equal(subtitles.includes('人狼们决定今晚袭击'), view === 'wolf' || view === 'all');
  results.push({ view, clips: count, frames: plan.frames, duration: time(plan.frames, true), media: media.size });
}
console.table(results);
console.log('4984 村校验通过。');
