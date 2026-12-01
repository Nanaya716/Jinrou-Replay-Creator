import { abort, cancellable, createAudioMixer, SAMPLE_RATE } from './audio-mix.js';
import { exportFileStem, planExport } from './export-range.js';
import { validateProject } from './model.js';
import { uiMessages } from './i18n.js';
import { createRenderer } from './render.js';
import { writeAvcColourMetadata } from './avc-colour.js';
import { createMp4FrameCapture, MP4_VIDEO_COLOUR_SPACE } from './video-colour.js';

const bitsPerPixel = { standard: 0.1, high: 0.2, custom: null };
const qualityLabels = uiMessages('zh').export.qualities;
export const MP4_QUALITIES = Object.fromEntries(Object.keys(bitsPerPixel).map(id => [id, qualityLabels[id]]));
export const MP4_RESOLUTIONS = {
  original: null,
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '1440p': [2560, 1440],
  '2160p': [3840, 2160],
};

export function mp4VideoSettings(project, { preset = 'high', resolution = 'original', bitrateMbps } = {}) {
  if (!Object.hasOwn(bitsPerPixel, preset)) throw new Error(uiMessages().export.errors.quality);
  const custom = preset === 'custom';
  if (custom && !Object.hasOwn(MP4_RESOLUTIONS, resolution)) throw new Error(uiMessages().export.errors.resolution);
  const bounds = custom ? MP4_RESOLUTIONS[resolution] : null;
  const longEdge = Math.max(project.width, project.height), shortEdge = Math.min(project.width, project.height);
  const scale = bounds ? Math.min(bounds[0] / longEdge, bounds[1] / shortEdge) : 1;
  // H.264 needs even dimensions. Pad the raster without changing the project's proportions.
  const width = Math.ceil(project.width * scale / 2 - 1e-9) * 2;
  const height = Math.ceil(project.height * scale / 2 - 1e-9) * 2;
  const bitrate = custom ? Math.round(bitrateMbps * 1_000_000)
    : Math.max(1_000_000, Math.round(width * height * project.fps * bitsPerPixel[preset]));
  if (!Number.isSafeInteger(bitrate) || bitrate < 100_000) throw new Error(uiMessages().export.errors.bitrate);
  return { width, height, scale, bitrate };
}

export function canSaveMp4() {
  return typeof globalThis.showSaveFilePicker === 'function' && typeof globalThis.VideoEncoder === 'function'
    && typeof globalThis.VideoFrame === 'function';
}

export async function exportMp4(project, onProgress = () => {}, signal, range) {
  const messages = uiMessages().export;
  const progressText = messages.progress;
  abort(signal);
  validateProject(project);
  const { project: output, startFrame, endFrame, suffix } = planExport(project, range);
  const frames = endFrame - startFrame, { fps } = output;
  if (!frames) throw new Error(uiMessages().export.errors.noFrames);
  if (!canSaveMp4()) throw new Error(uiMessages().export.errors.mp4Disk);
  const settings = mp4VideoSettings(output, range?.mp4);
  const { width, height, bitrate } = settings;
  const filename = `${exportFileStem(output.title)}${suffix || ' - 完整版'}.mp4`;
  const handle = await globalThis.showSaveFilePicker({ suggestedName: filename,
    types: [{ description: messages.mp4FileType, accept: { 'video/mp4': ['.mp4'] } }] });
  abort(signal);

  const { AudioBufferSource, Mp4OutputFormat, Output, Quality, StreamTarget, VideoSample, VideoSampleSource, canEncodeAudio, canEncodeVideo } =
    await import('./vendor/mediabunny/mediabunny.js');
  // A bitrate-only encoder can starve the first detailed frame after a static shot.
  // Mediabunny tries constant QP first and uses the preset bitrate as a fallback.
  const preset = range?.mp4?.preset ?? 'high';
  const quality = new Quality(preset === 'custom' ? { bitrate } : { quantizer: preset === 'high' ? 18 : 24, bitrate });
  const audioBitrate = 192_000;
  let progress = 0;
  const mixer = createAudioMixer(output, startFrame / fps, Math.round(frames * SAMPLE_RATE / fps), signal,
    asset => onProgress(progress, progressText.readAudio(asset.name)));
  if (!await canEncodeVideo('avc', { width, height, quality, frameRate: fps })) {
    throw new Error(uiMessages().export.errors.mp4Codec);
  }
  if (mixer && !await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SAMPLE_RATE, bitrate: audioBitrate })) {
    throw new Error(uiMessages().export.errors.aac);
  }
  abort(signal);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const capture = createMp4FrameCapture(canvas);
  const renderer = createRenderer(canvas, settings);
  let stream, movie, saved = false;
  try {
    // Commit the destination file only after encoding and muxing succeed.
    stream = await handle.createWritable();
    const target = new StreamTarget(new WritableStream({ write: chunk => stream.write(chunk) }), { chunked: true });
    movie = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
    const video = new VideoSampleSource({ codec: 'avc', quality, keyFrameInterval: 2, onEncodedPacket(packet, metadata) {
      if (metadata?.decoderConfig) metadata.decoderConfig.colorSpace ??= MP4_VIDEO_COLOUR_SPACE;
      writeAvcColourMetadata(packet, metadata);
    } });
    movie.addVideoTrack(video, { frameRate: fps });
    const audio = mixer && new AudioBufferSource({ codec: 'aac', bitrate: audioBitrate });
    if (audio) movie.addAudioTrack(audio);
    await movie.start();
    if (document.fonts?.ready) await cancellable(document.fonts.ready, signal);

    let previousFrame;
    for (let first = 0; first < frames; first += fps) {
      abort(signal);
      const last = Math.min(frames, first + fps);
      if (audio) {
        const start = Math.round(first * SAMPLE_RATE / fps), count = Math.round(last * SAMPLE_RATE / fps) - start;
        const buffer = await mixer.render(start, count);
        await audio.add(buffer || new AudioBuffer({ numberOfChannels: 2, length: count, sampleRate: SAMPLE_RATE }));
      }
      for (let frame = first; frame < last; frame++) {
        abort(signal);
        const { frame: currentFrame } = await cancellable(renderer.draw(output, (startFrame + frame) / fps), signal);
        const cut = !previousFrame || previousFrame.clip !== currentFrame.clip || previousFrame.expressionId !== currentFrame.expressionId;
        previousFrame = currentFrame;
        const timestamp = frame / fps, duration = 1 / fps;
        const nativeFrame = capture(timestamp, duration);
        let sample;
        try {
          sample = new VideoSample(nativeFrame, { timestamp, duration });
          await video.add(sample, cut ? { keyFrame: true } : undefined);
        } finally {
          if (sample) sample.close();
          else nativeFrame.close();
        }
      }
      progress = 0.99 * last / frames;
      onProgress(progress, progressText.mp4Frames(last, frames));
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    abort(signal);
    onProgress(0.99, progressText.mp4Finishing);
    await movie.finalize();
    abort(signal);
    await stream.close();
    saved = true;
    onProgress(1, progressText.mp4Saved);
    return { filename: handle.name || filename };
  } finally {
    renderer.dispose();
    if (!saved) {
      if (movie && movie.state !== 'finalized') await movie.cancel().catch(() => {});
      if (stream) await stream.abort().catch(() => {});
    }
  }
}
