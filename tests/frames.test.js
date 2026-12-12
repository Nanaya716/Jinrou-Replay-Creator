import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank, clip, compile } from '../studio/engine.js';
import { frameState } from '../studio/frames.js';
import { createMp4FrameCapture } from '../src/video-colour.js';

test('滚动露字、停顿、引用淡出、身份揭晓使用实际原版画面缓存', () => {
  const p = blank();
  p.clips = [
    clip('say', {
      text: '甲乙',
      speed: 2,
      hold: 7,
      quote: { text: '上一句', name: '' },
      cues: [{ at: 1, pause: 0.5, face: 'next' }],
    }),
    clip('reveal', { cards: true, duration: 12 }),
  ];
  const [a, b] = compile(p).entries;
  const key = i => frameState(p, a, i).key;
  assert.notEqual(key(5), key(6));
  assert.notEqual(key(14), key(15));
  assert.equal(key(15), key(28));
  assert.notEqual(key(29), key(30));
  assert.equal(key(104), key(105));
  assert.notEqual(key(a.end - 1), key(a.end - 2));
  assert.notEqual(frameState(p, b, 0).key, frameState(p, b, 60).key);
});
test('只对稳定帧复用 NV12 数据，首帧始终读取，不跳帧', t => {
  const prior = globalThis.VideoFrame;
  globalThis.VideoFrame = class {
    constructor(data, meta) {
      this.y = data[0];
      this.time = meta.timestamp;
    }
  };
  t.after(() => {
    if (prior) globalThis.VideoFrame = prior;
    else delete globalThis.VideoFrame;
  });
  let reads = 0;
  const canvas = {
    width: 2,
    height: 2,
    getContext: () => ({ getImageData: () => ({ data: new Uint8Array(16).fill(++reads * 64) }) }),
  };
  const capture = createMp4FrameCapture(canvas);
  const a = capture(0, 1 / 30, true),
    b = capture(1 / 30, 1 / 30, true),
    c = capture(2 / 30, 1 / 30, false);
  assert.equal(a.y, b.y);
  assert.notEqual(a.y, c.y);
  assert.equal(reads, 2);
  assert.deepEqual([a.time, b.time, c.time], [0, 33333, 66667]);
});
test('只转换字幕带与全画面 NV12 转换逐字节相同', t => {
  const prior = globalThis.VideoFrame;
  globalThis.VideoFrame = class {
    constructor(bytes) {
      this.bytes = bytes.slice();
    }
  };
  t.after(() => {
    if (prior) globalThis.VideoFrame = prior;
    else delete globalThis.VideoFrame;
  });
  const width = 96,
    height = 54,
    rgba = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => i % 233);
  const canvas = {
    width,
    height,
    getContext: () => ({
      getImageData: (x, y, w, h) => ({ data: rgba.slice(4 * y * width, 4 * (y + h) * width) }),
    }),
  };
  const fast = createMp4FrameCapture(canvas),
    reference = createMp4FrameCapture(canvas);
  fast(0, 1 / 30);
  for (const y of [42, 30, 20, 52, 0, 5]) {
    for (let i = 4 * width * y; i < rgba.length; i += 3) rgba[i] = 255 - rgba[i];
    assert.deepEqual(fast(y, 1 / 30, false, y).bytes, reference(y, 1 / 30).bytes);
  }
});
