import { frameState } from './frames.js';
import { abort, cancellable, SAMPLE_RATE, exportFileStem } from '../src/media/encoding.js';
import { writeAvcColourMetadata } from '../src/avc-colour.js';
import { createMp4FrameCapture, MP4_VIDEO_COLOUR_SPACE } from '../src/video-colour.js';
import { atFrame, FPS } from './engine.js';
import { createMixer, soundSpans } from './sound.js';

export { createPlayer } from './sound.js';

// Give controls and cancellation a turn without tying long exports to background-tab timers.
function yieldToEditor() {
  if (globalThis.scheduler?.yield) return globalThis.scheduler.yield();
  if (typeof MessageChannel !== 'function') return new Promise(resolve => setTimeout(resolve, 0));
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      port2.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

const audioBitrate = 192_000;
const maxDownloadBytes = 192 * 1024 * 1024;
const viewNames = { all: '完整版', public: '公开版', shared: '共有视角', wolf: '人狼视角' };

export function movieFilename(project, plan, start = 0, end = plan.frames) {
  const range = start === 0 && end === plan.frames ? '' : `-frames-${start + 1}-${end}`;
  return `${exportFileStem(project.title.trim())} - ${viewNames[plan.view] ?? 'Replay'}${range}.mp4`;
}

export function videoSettings(height) {
  if (!Number.isSafeInteger(height) || height <= 0 || height > 8192)
    throw new Error('导出高度必须是支持的正整数。');
  // The pair stays exactly 16:9 with even dimensions for AVC.
  const scale = Math.ceil(height / 18);
  const width = scale * 32;
  height = scale * 18;
  return { width, height, bitrate: Math.max(1_000_000, Math.round(width * height * FPS * 0.2)) };
}

export function exportRange(plan, start, end) {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end > plan.frames ||
    start >= end
  ) {
    throw new Error('导出范围必须包含本视角中的至少一帧。');
  }
  return end - start;
}

function downloadMovie(buffer, filename) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([buffer], { type: 'video/mp4' }));
  link.href = url;
  link.download = filename;
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export async function renderMovie(
  project,
  plan,
  { start = 0, end = plan.frames, height = 1080, signal, onProgress = () => {}, handle } = {}
) {
  abort(signal);
  const frames = exportRange(plan, start, end);
  const settings = videoSettings(height);
  if (typeof globalThis.VideoEncoder !== 'function' || typeof globalThis.VideoFrame !== 'function') {
    throw new Error('当前浏览器不支持 MP4 编码。请使用支持 WebCodecs 的浏览器。');
  }
  const soundtrack = soundSpans(project, plan, start, end);
  const hasAudio = Boolean(soundtrack.music.length || soundtrack.voices.length);
  const needsFile = () => new Error('视频超过浏览器直接下载上限，请选择保存位置写入磁盘，或缩短导出范围。');
  if (!handle && ((frames / FPS) * (settings.bitrate + (hasAudio ? audioBitrate : 0))) / 8 > maxDownloadBytes) {
    throw needsFile();
  }

  const filename = movieFilename(project, plan, start, end);
  onProgress(0, '正在检查 MP4 编码器…');
  const [media, { createPainter }] = await cancellable(
    Promise.all([import('../src/vendor/mediabunny/mediabunny.js'), import('./media.js')]),
    signal
  );
  const {
    AudioBufferSource,
    BufferTarget,
    Mp4OutputFormat,
    Output,
    Quality,
    StreamTarget,
    VideoSample,
    VideoSampleSource,
    canEncodeAudio,
    canEncodeVideo,
  } = media;
  const { width, bitrate } = settings;
  const quality = new Quality({ quantizer: 18, bitrate });
  const [videoSupported, audioSupported] = await cancellable(
    Promise.all([
      canEncodeVideo('avc', { width, height: settings.height, frameRate: FPS, quality }),
      !hasAudio || canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SAMPLE_RATE, bitrate: audioBitrate }),
    ]),
    signal
  );
  if (!videoSupported) throw new Error('当前浏览器无法编码此分辨率的 H.264 视频。');
  if (!audioSupported) throw new Error('当前浏览器不支持 AAC 编码。工程含有音轨，请使用支持 AAC 的浏览器导出。');

  let rendered = 0;
  const fraction = () => (0.99 * rendered) / frames;
  const mixer = createMixer(soundtrack, signal, name => onProgress(fraction(), `正在读取音频「${name}」…`));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = settings.height;
  const capture = createMp4FrameCapture(canvas);
  const painter = createPainter(canvas);
  let movie,
    stream,
    saved = false;
  try {
    if (document.fonts?.ready) await cancellable(document.fonts.ready, signal);
    abort(signal);
    let target;
    if (handle) {
      stream = await handle.createWritable();
      abort(signal);
      // Mediabunny can finish its stream while the destination remains uncommitted.
      const writable = new WritableStream({
        write(chunk) {
          abort(signal);
          return stream.write(chunk);
        },
      });
      target = new StreamTarget(writable, { chunked: true });
    } else {
      target = new BufferTarget();
    }
    movie = new Output({ format: new Mp4OutputFormat({ fastStart: handle ? false : 'in-memory' }), target });
    let packetBytes = 0;
    const limitDownload = packet => {
      if (handle) return;
      packetBytes += packet.data.byteLength;
      if (packetBytes > maxDownloadBytes) throw needsFile();
    };
    const video = new VideoSampleSource({
      codec: 'avc',
      quality,
      keyFrameInterval: 2,
      onEncodedPacket(packet, metadata) {
        limitDownload(packet);
        if (metadata?.decoderConfig) metadata.decoderConfig.colorSpace ??= MP4_VIDEO_COLOUR_SPACE;
        writeAvcColourMetadata(packet, metadata);
      },
    });
    movie.addVideoTrack(video, { frameRate: FPS });
    const audio =
      mixer && new AudioBufferSource({ codec: 'aac', bitrate: audioBitrate, onEncodedPacket: limitDownload });
    if (audio) movie.addAudioTrack(audio);
    await movie.start();

    let previous, previousState;
    let lastYield = performance.now();
    for (let first = start; first < end; first += FPS) {
      abort(signal);
      const last = Math.min(first + FPS, end);
      if (audio) {
        const block = await mixer.render(first, last);
        abort(signal);
        await audio.add(block);
      }
      for (let frame = first; frame < last; frame++) {
        abort(signal);
        const entry = previous && frame < previous.end ? previous : atFrame(plan, frame);
        if (!entry) throw new Error(`本视角的时间轴缺少第 ${frame + 1} 帧。`);
        const state = frameState(project, entry, frame - entry.start);
        const unchanged = entry === previous && state.key !== null && state.key === previousState.key;
        const stableTop =
          entry === previous && state.plate && state.plate === previousState.plate
            ? Math.max(0, Math.floor((state.top * settings.height) / 2) * 2)
            : 0;
        if (!unchanged) await cancellable(painter.draw(project, entry, frame - entry.start, false, true), signal);
        previousState = state;
        abort(signal);
        const duration = 1 / FPS;
        const timestamp = (frame - start) / FPS;
        const nativeFrame = capture(timestamp, duration, unchanged, stableTop);
        let sample;
        try {
          sample = new VideoSample(nativeFrame, { timestamp, duration });
          await video.add(sample, entry === previous ? undefined : { keyFrame: true });
        } finally {
          if (sample) sample.close();
          else nativeFrame.close();
        }
        previous = entry;
        rendered++;
        if (performance.now() - lastYield >= 50 || frame === last - 1) {
          onProgress(fraction(), `正在编码第 ${rendered} / ${frames} 帧…`);
          await yieldToEditor();
          lastYield = performance.now();
        }
      }
    }
    abort(signal);
    onProgress(0.99, '正在完成 MP4 文件…');
    abort(signal);
    await movie.finalize();
    abort(signal);
    if (stream) await stream.close();
    else downloadMovie(target.buffer, filename);
    saved = true;
    onProgress(1, '已导出 MP4。');
    return { filename: handle?.name || filename };
  } finally {
    painter.dispose();
    if (!saved) {
      if (movie && movie.state !== 'finalized') await movie.cancel().catch(() => {});
      if (stream) await stream.abort().catch(() => {});
    }
  }
}
