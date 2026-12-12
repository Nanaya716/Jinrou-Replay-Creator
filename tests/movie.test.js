import assert from 'node:assert/strict';
import test from 'node:test';
import { blank, clip, compile, FPS } from '../studio/engine.js';
import { exportRange, movieFilename, renderMovie, videoSettings } from '../studio/movie.js';
import { createMixer, soundSpans, soundWindow } from '../studio/sound.js';

const track = (name, volume = 1) => ({ src: `assets/imported/${name}.wav`, name, volume });
const line = (channel, sound, duration = 2) => clip('say', { channel, sound, duration });
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${actual} to equal ${expected}`);

test('MP4 range uses a half-open interval on the selected view', () => {
  const project = blank('雏见泽/初日');
  project.clips.push(line('public'), line('wolf'));
  const plan = compile(project, 'public');
  assert.equal(exportRange(plan, 4, 6), 2);
  assert.equal(exportRange(plan, plan.frames - 1, plan.frames), 1);
  for (const [start, end] of [
    [0, 0],
    [-1, 1],
    [1, plan.frames + 1],
    [0.5, 2],
    [3, 2],
  ]) {
    assert.throws(() => exportRange(plan, start, end), /导出范围/u);
  }
  assert.equal(movieFilename(project, plan), '雏见泽_初日 - 公开版.mp4');
  assert.equal(movieFilename(project, plan, 4, 6), '雏见泽_初日 - 公开版-frames-5-6.mp4');
});

test('export draws into an even 16:9 AVC raster', () => {
  assert.deepEqual(videoSettings(1080), { width: 1920, height: 1080, bitrate: 12_441_600 });
  const { width, height } = videoSettings(601);
  assert.equal(width * 9, height * 16);
  assert.equal(width % 2, 0);
  assert.equal(height % 2, 0);
  assert.throws(() => videoSettings(NaN), /高度/u);
});

test('each preview and export soundtrack follows its compiled view', () => {
  const project = blank();
  project.music = track('背景音乐', 0.2);
  project.clips.push(
    line('public', track('公开发言')),
    line('shared', track('共有对话')),
    line('wolf', track('密谈')),
    line('public', track('公开回复'))
  );
  const names = view => soundSpans(project, compile(project, view)).voices.map(span => span.asset.name);
  assert.deepEqual(names('public'), ['公开发言', '公开回复']);
  assert.deepEqual(names('wolf'), ['公开发言', '密谈', '公开回复']);
  assert.deepEqual(names('shared'), ['公开发言', '共有对话', '公开回复']);
  assert.deepEqual(names('all'), ['公开发言', '共有对话', '密谈', '公开回复']);

  const {
    music: [music],
    voices,
  } = soundSpans(project, compile(project, 'public'), FPS, 3 * FPS);
  assert.deepEqual(
    voices.map(({ start, end, sourceStart }) => [start, end, sourceStart]),
    [
      [1, 2, 0],
      [2, 3, 2],
    ]
  );
  assert.equal(voices[0].layer.volume, 1);
  assert.equal(music.layer.volume, 0.2);
});

test('cropped music repeats in phase and fades at the exported edges', () => {
  const project = blank();
  project.music = track('晚钟', 0.2);
  project.clips.push(line('public', undefined, 6));
  const {
    music: [music],
  } = soundSpans(project, compile(project), 3 * FPS, 6 * FPS);
  const timing = soundWindow(music, 1.25, 3, 6);
  assert.equal(timing.offset, 0.5);
  assert.equal(timing.points[0].level, 0);
  near(timing.points[1].time, 3.3);
  near(timing.points[1].level, 0.2);
  near(timing.points.at(-2).time, 5.4);
  assert.equal(timing.points.at(-1).level, 0);
  near(soundWindow(music, 1.25, 5.25, 6).offset, 0.25);
});

test('voice seeks to the trimmed offset, stops with the source or clip, and never loops', () => {
  const project = blank();
  project.clips.push(line('public', track('一句台词')));
  const {
    voices: [voice],
  } = soundSpans(project, compile(project), FPS, 2 * FPS);
  const timing = soundWindow(voice, 1.75, 1.5, 2);
  assert.equal(timing.offset, 1.5);
  assert.equal(timing.to, 1.75);
  assert.equal(timing.points.at(-1).level, 0);
  assert.equal(soundWindow(voice, 0.5, 1, 2), undefined);
  assert.equal(soundWindow(voice, 4, 1, 4).to, 2);
});

test('silent or inaudible ranges do not require a decoder or AAC track', () => {
  const project = blank();
  project.music = track('静音背景', 0);
  project.clips.push(line('public', track('范围之外')), line('public', track('静音台词', 0)));
  const soundtrack = soundSpans(project, compile(project), 2 * FPS, 4 * FPS);
  assert.deepEqual(soundtrack, { music: [], voices: [] });
  assert.equal(createMixer(soundtrack), null);
});

test('a missing visible track names the source without requesting the hidden track', async t => {
  const project = blank();
  project.clips.push(line('wolf', track('密谈')), line('public', track('公开声轨')));
  const plan = compile(project, 'public');
  const OfflineContext = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = class {};
  t.after(() => {
    if (OfflineContext) globalThis.OfflineAudioContext = OfflineContext;
    else delete globalThis.OfflineAudioContext;
  });
  const fetchTrack = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }));
  const mixer = createMixer(soundSpans(project, plan));
  await assert.rejects(mixer.render(0, FPS), /无法读取音频「公开声轨」/u);
  assert.deepEqual(
    fetchTrack.mock.calls.map(call => call.arguments[0]),
    ['/assets/imported/' + encodeURIComponent('公开声轨.wav')]
  );
});

test('a cancelled export exits before checking browser capabilities or touching the destination', async () => {
  const project = blank();
  project.clips.push(line('public'));
  const signal = AbortSignal.abort();
  const handle = { createWritable: () => assert.fail('cancelled exports must not open a writable') };
  await assert.rejects(renderMovie(project, compile(project), { signal, handle }), { name: 'AbortError' });
});

test('换曲、静音与下个白天的复原严格跟随视点和裁切范围', () => {
  const p = blank();
  p.music = track('背景');
  p.clips.push(
    clip('day', { day: 1, duration: 2 }),
    clip('night', { day: 1, duration: 1 }),
    clip('say', { channel: 'wolf', duration: 3, score: { ...track('狼'), untilDay: true } }),
    clip('say', { duration: 1 }),
    clip('day', { day: 2, duration: 3 }),
    clip('say', { duration: 3, score: 'stop' }),
    clip('reveal', { duration: 4, score: 'default' })
  );
  const listing = (view, start, end) =>
    soundSpans(p, compile(p, view), start, end).music.map(s => [s.asset.name, s.start, s.end, s.sourceStart]);
  assert.deepEqual(listing('all'), [
    ['背景', 0, 3, 0],
    ['狼', 3, 7, 3],
    ['背景', 7, 10, 7],
    ['背景', 13, 17, 13],
  ]);
  assert.deepEqual(listing('public'), [
    ['背景', 0, 7, 0],
    ['背景', 10, 14, 10],
  ]);
  assert.deepEqual(listing('wolf', 4 * FPS, 8 * FPS), [
    ['狼', 4, 7, 3],
    ['背景', 7, 8, 7],
  ]);
  assert.deepEqual(listing('shared', 7 * FPS, 10 * FPS), []);
});
test('导出剩余时间从编码开始估计，忽略选目录时间、预热与完成阶段', async () => {
  const { remainingTime } = await import('../studio/output-window.js');
  assert.equal(remainingTime(0, 10000), '');
  assert.equal(remainingTime(0.1, 3000), '');
  assert.match(remainingTime(0.5, 70000), /1 分 10 秒/);
  assert.match(remainingTime(0.75, 30000), /10 秒/);
  assert.equal(remainingTime(1, 90000), '');
});
