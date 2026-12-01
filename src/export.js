import { SCRIPT_AUDIO_TRACKS, validateProject, projectVisualLayers } from './model.js';
import { audioLevelPoints } from './audio.js';
import { assetURL } from './media/source.js';
import { audioSpans } from './media/audio-spans.js';
import { createRenderer } from './render.js';
import { layerSignature, resolvedLayers } from './rendering/frame-layers.js';
import { exportFileStem, planExport } from './export-range.js';
import { uiMessages } from './i18n.js';

export const PREMIERE_LIMITS = { frames: 18000, images: 2000, pixels: 2_000_000_000, bytes: 256 * 1024 * 1024 };
const encoder = new TextEncoder();
const xml = value => String(value).replace(/[<>&"']/g, character => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[character]);
const abort = signal => { if (signal?.aborted) throw new DOMException(uiMessages().export.cancelled, 'AbortError'); };

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { blob, filename };
}

export function rasterPlan(project, range) {
  const { project: output, startFrame, endFrame, suffix, label, totalOmitted } = planExport(project, range);
  project = output;
  const frames = endFrame - startFrame;
  if (frames > PREMIERE_LIMITS.frames) throw new Error(uiMessages().export.errors.premiereFrames);
  const tracks = projectVisualLayers(project).filter(layer => !layer.hidden || layer.note?.changes.some(change => change.hidden === false)).map(layer => ({ layer, segments: [] }));
  const background = { layer: { id: '__canvas-background__', name: '画布底色', type: 'text' }, base: true, segments: frames ? [{ start: 0, end: frames, signature: 'canvas-background' }] : [] };
  let imageCount = frames ? 1 : 0;
  for (let frame = 0; frame < frames; frame++) {
    const current = new Map(resolvedLayers(project, (startFrame + frame) / project.fps).filter(layer => layer.type !== 'audio').map(layer => [layer.id, layer]));
    for (const track of tracks) {
      const layer = current.get(track.layer.id);
      if (!layer) continue;
      const signature = layerSignature(layer.stageOpacity ? { ...layer, opacity: 1 } : layer);
      const previous = track.segments.at(-1);
      if (previous && previous.end === frame && previous.signature === signature) {
        previous.end++;
        previous.opacity?.push(layer.opacity);
      }
      else {
        track.segments.push({ start: frame, end: frame + 1, signature, ...(layer.stageOpacity ? { opacity: [layer.opacity] } : {}) });
        imageCount++;
        if (imageCount > PREMIERE_LIMITS.images || imageCount * project.width * project.height > PREMIERE_LIMITS.pixels) {
          throw new Error(uiMessages().export.errors.premierePngLimit);
        }
      }
    }
  }
  return { tracks: [background, ...tracks.filter(track => track.segments.length)], frames, imageCount,
    project, startFrame, endFrame, suffix, label, totalOmitted };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export async function buildZip(entries, signal) {
  abort(signal);
  const parts = [], central = [];
  let offset = 0;
  for (const entry of entries) {
    abort(signal);
    const name = encoder.encode(entry.name);
    const blob = entry.blob instanceof Blob ? entry.blob : new Blob([entry.blob]);
    let checksum = 0xffffffff;
    const reader = blob.stream().getReader();
    try {
      while (true) {
        abort(signal);
        const { value, done } = await reader.read();
        if (done) break;
        for (const byte of value) checksum = crcTable[(checksum ^ byte) & 0xff] ^ (checksum >>> 8);
      }
    } finally { reader.releaseLock(); }
    checksum = (checksum ^ 0xffffffff) >>> 0;
    const header = new Uint8Array(30 + name.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x0800, true);
    view.setUint32(14, checksum, true); view.setUint32(18, blob.size, true); view.setUint32(22, blob.size, true); view.setUint16(26, name.length, true); header.set(name, 30);
    const directory = new Uint8Array(46 + name.length);
    const directoryView = new DataView(directory.buffer);
    directoryView.setUint32(0, 0x02014b50, true); directoryView.setUint16(4, 20, true); directoryView.setUint16(6, 20, true); directoryView.setUint16(8, 0x0800, true);
    directoryView.setUint32(16, checksum, true); directoryView.setUint32(20, blob.size, true); directoryView.setUint32(24, blob.size, true); directoryView.setUint16(28, name.length, true);
    directoryView.setUint32(42, offset, true); directory.set(name, 46);
    parts.push(header, blob); central.push(directory); offset += header.length + blob.size;
  }
  const centralLength = central.reduce((sum, part) => sum + part.length, 0);
  if (offset + centralLength > 0xffffffff || entries.length > 65535) throw new Error(uiMessages().export.errors.zipLimit);
  const end = new Uint8Array(22), view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true); view.setUint16(8, entries.length, true); view.setUint16(10, entries.length, true); view.setUint32(12, centralLength, true); view.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

function extension(asset) {
  const mime = asset.src.match(/^data:([^;,]+)/)?.[1];
  const types = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/x-icon': 'ico', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/webm': 'webm', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov' };
  return types[mime] || asset.name.match(/\.([a-z\d]{1,6})$/i)?.[1] || asset.src.match(/\.([a-z\d]{1,6})$/i)?.[1] || 'bin';
}

async function boundedAsset(asset, remaining, signal) {
  const response = await fetch(assetURL(asset.src), { signal });
  if (!response.ok) throw new Error(uiMessages().export.errors.sourceAsset(asset.name));
  if (Number(response.headers.get('content-length')) > remaining) throw new Error(uiMessages().export.errors.sourceSize);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      abort(signal);
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > remaining) { await reader.cancel(); throw new Error(uiMessages().export.errors.sourceSize); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return new Blob(chunks, { type: response.headers.get('content-type') || 'application/octet-stream' });
}

const rateXML = fps => `<rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`;
function characteristics(project) {
  return `<samplecharacteristics>${rateXML(project.fps)}<width>${project.width}</width><height>${project.height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics>`;
}
function fileXML(id, name, path, frames, project, audio = false) {
  return `<file id="${id}"><name>${xml(name)}</name><pathurl>file://localhost/__JINROU_RELINK__/${xml(path.split('/').map(encodeURIComponent).join('/'))}</pathurl>${rateXML(project.fps)}<duration>${frames}</duration><media>${audio ? '<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>' : `<video>${characteristics(project)}</video>`}</media></file>`;
}

function opacityXML(samples) {
  if (!samples?.some(value => value !== 1)) return '';
  const amount = value => Number((value * 100).toFixed(4));
  const keys = samples.flatMap((value, frame) => {
    const straight = samples[frame - 1] + samples[frame + 1] - 2 * value;
    return Math.abs(straight) < 1e-8 ? [] : [`<keyframe><when>${frame}</when><value>${amount(value)}</value></keyframe>`];
  }).join('');
  return `<filter><enabled>TRUE</enabled><start>0</start><end>${samples.length}</end><effect><name>Opacity</name><effectid>opacity</effectid><effecttype>motion</effecttype><mediatype>video</mediatype><effectcategory>motion</effectcategory><parameter><name>Opacity</name><parameterid>opacity</parameterid><value>${amount(samples[0])}</value><valuemin>0</valuemin><valuemax>100</valuemax>${keys}</parameter></effect></filter>`;
}

function audioGainXML(span, fps, from, to, sourceIn) {
  const { layer } = span;
  const keyed = layer.audioEdit?.fadeIn || layer.audioEdit?.fadeOut;
  let value = layer.volume ?? 1, keys = '';
  if (keyed) {
    const points = audioLevelPoints(span, Math.max(from / fps, span.start), Math.min(to / fps, span.end));
    value = points[0].level;
    const frames = new Map(points.map(({ time, level }) => [sourceIn + Math.round(time * fps) - from, Number(level.toFixed(6))]));
    keys = [...frames].map(([frame, level]) => `<keyframe><when>${frame}</when><value>${level}</value></keyframe>`).join('');
  }
  return `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audio</effecttype><mediatype>audio</mediatype><parameter><parameterid>level</parameterid><name>Level</name><value>${value}</value>${keys}</parameter></effect></filter>`;
}

export function premiereXML(project, plan, sources) {
  project = plan.project ?? project;
  let id = 0;
  const visuals = plan.tracks.filter(track => track.segments.length).map(track => `<track>${track.segments.map(segment => {
    const clipId = ++id;
    const length = segment.end - segment.start;
    return `<clipitem id="clip-${clipId}"><name>${xml(track.layer.name)}</name><duration>${length}</duration>${rateXML(project.fps)}<start>${segment.start}</start><end>${segment.end}</end><in>0</in><out>${length}</out><enabled>TRUE</enabled><alphatype>straight</alphatype><stillframe>TRUE</stillframe>${fileXML(`file-${clipId}`, segment.path.split('/').at(-1), segment.path, length, project)}<sourcetrack><mediatype>video</mediatype><trackindex>1</trackindex></sourcetrack>${opacityXML(segment.opacity)}</clipitem>`;
  }).join('')}<enabled>TRUE</enabled><locked>FALSE</locked></track>`).join('');
  const rangeStart = plan.startFrame ?? 0, rangeEnd = rangeStart + plan.frames;
  const audioTracks = new Map(Object.keys(SCRIPT_AUDIO_TRACKS).map(track => [track, []]));
  for (const span of audioSpans(project)) {
    const { layer, start, end, sourceIn, loopLength } = span;
    const firstFrame = start * project.fps, lastFrame = Math.round(end * project.fps);
    const startFrame = Math.round(firstFrame);
    const fromFrame = Math.max(rangeStart, startFrame), toFrame = Math.min(rangeEnd, lastFrame);
    if (toFrame <= fromFrame) continue;
    const source = sources.get(layer.assetId);
    if (!source) throw new Error(uiMessages().export.errors.audioMissing(layer.name));
    const entries = audioTracks.get(layer.audioTrack) || [];
    const step = loopLength ? Math.max(1, loopLength * project.fps) : lastFrame - startFrame;
    const firstLoop = loopLength ? Math.max(0, Math.floor((fromFrame - firstFrame) / step)) : 0;
    for (let loop = firstLoop; ; loop++) {
      const begin = Math.round(firstFrame + loop * step);
      if (begin >= toFrame) break;
      const from = Math.max(fromFrame, begin);
      const to = loopLength ? Math.min(toFrame, Math.round(firstFrame + (loop + 1) * step)) : toFrame;
      if (to > from) {
        const clipId = ++id;
        const inFrame = Math.round(sourceIn * project.fps) + from - begin, outFrame = inFrame + to - from;
        const mediaFrames = layer.audioEdit?.trim ? Math.max(outFrame, Math.round(layer.audioEdit.trim.duration * project.fps)) : lastFrame - startFrame;
        entries.push({ from, item: `<clipitem id="clip-${clipId}"><name>${xml(layer.name)}</name><duration>${to - from}</duration>${rateXML(project.fps)}<start>${from - rangeStart}</start><end>${to - rangeStart}</end><in>${inFrame}</in><out>${outFrame}</out><enabled>TRUE</enabled>${fileXML(`file-${clipId}`, source.path.split('/').at(-1), source.path, mediaFrames, project, true)}<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>${audioGainXML(span, project.fps, from, to, inFrame)}</clipitem>` });
      }
      if (!loopLength) break;
    }
    audioTracks.set(layer.audioTrack || layer, entries);
  }
  const audio = [...audioTracks.values()].filter(entries => entries.length).map(entries => {
    const clips = entries.sort((a, b) => a.from - b.from).map(entry => entry.item).join('');
    return `<track>${clips}<enabled>TRUE</enabled><locked>FALSE</locked></track>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5"><sequence id="sequence-1"><name>${xml(project.title)}</name><duration>${plan.frames}</duration>${rateXML(project.fps)}<timecode>${rateXML(project.fps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode><media><video><format>${characteristics(project)}</format>${visuals}</video><audio><channelcount>2</channelcount><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>${audio}</audio></media></sequence></xmeml>`;
}

export async function exportPremiere(project, onProgress = () => {}, signal, range) {
  const progressText = uiMessages().export.progress;
  abort(signal);
  validateProject(project);
  onProgress(0, progressText.premiereCheck);
  const plan = rasterPlan(project, range);
  if (!plan.frames) throw new Error(uiMessages().export.errors.noFrames);
  project = plan.project;
  const canvas = document.createElement('canvas'), renderer = createRenderer(canvas);
  const entries = [], sources = new Map();
  let bytes = 0, completed = 0;
  const add = (name, blob) => {
    bytes += blob.size;
    if (bytes > PREMIERE_LIMITS.bytes) throw new Error(uiMessages().export.errors.premiereSize);
    entries.push({ name, blob });
  };
  try {
    for (const [index, asset] of project.assets.entries()) {
      abort(signal);
      onProgress(0.15 * index / Math.max(1, project.assets.length), progressText.collect(asset.name));
      const blob = await boundedAsset(asset, PREMIERE_LIMITS.bytes - bytes, signal);
      const name = exportFileStem(asset.name).replace(/\.[a-z\d]{1,6}$/i, '');
      const path = `media/${String(index + 1).padStart(3, '0')}-${name}.${extension(asset)}`;
      sources.set(asset.id, { path, blob }); add(path, blob);
    }
    const linkedFonts = new Map((project.fonts || []).filter(font => !font.src.startsWith('data:'))
      .map(font => [font.src, font]));
    for (const [path, font] of linkedFonts) {
      abort(signal);
      add('Workspace/' + path, await boundedAsset(font, PREMIERE_LIMITS.bytes - bytes, signal));
    }
    for (const [trackIndex, track] of plan.tracks.entries()) {
      for (const [segmentIndex, segment] of track.segments.entries()) {
        abort(signal);
        await renderer.draw(project, (plan.startFrame + segment.start) / project.fps, false, {
          transparent: !track.base, layerId: track.base ? '__background_only_no_layer__' : track.layer.id,
          straightStageOpacity: Boolean(segment.opacity),
        });
        const blob = await new Promise((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error(uiMessages().export.errors.png)), 'image/png'));
        segment.path = `renders/layer-${String(trackIndex + 1).padStart(3, '0')}-${String(segmentIndex + 1).padStart(5, '0')}.png`;
        add(segment.path, blob);
        onProgress(0.15 + 0.75 * ++completed / Math.max(1, plan.imageCount), progressText.premiereFrames(completed, plan.imageCount));
      }
    }
    add('project.json', new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }));
    add('sequence.xml', new Blob([premiereXML(project, plan, sources)], { type: 'application/xml' }));
    add('README.txt', new Blob([`导出范围：${plan.label}第 ${plan.startFrame + 1}–${plan.endFrame} 帧（${plan.frames} 帧，${project.fps} fps）。序列从 0 开始，画面与音频沿用所选视角的时序。\n此包保留该视角的工程与全部原素材，分段只减少渲染帧和 PNG，不减少源素材体积。\n\n`, `Jinrou Replay Creator — Premiere 分层交换包\n\n1. 完整解压 ZIP，再在 Adobe Premiere Pro 中导入 sequence.xml。\n2. 如果出现“链接媒体 / Locate”窗口，在 renders/ 或 media/ 中找到同名文件，并启用自动关联其他媒体。包内文件名唯一。由于解压位置事先未知，XML 使用 __JINROU_RELINK__ 路径占位符，需要首次手动重链接。请保留文件夹结构。\n\n分层规则与限制\n每个可见编辑器图层各占一条视频轨道，顺序从底到顶与编辑器一致，最底部额外保留画布底色。文字、姓名牌、立绘、裁剪、透明度、绿幕抠像、变换均按工程帧率烘焙成全画幅透明 PNG。连续蒙版字幕在推进期间逐帧烘焙；旧版逐字字幕与表情断句形成定时片段，停顿与静止画面会合并。关键帧运动和视频会逐帧烘焙。这些图层仍可在 Premiere 中单独移动、裁剪、增删，但文字与特效参数不是 Premiere 原生可编辑效果。\n\nmedia/ 保留所有原始素材，可用于在 Premiere 中手动替换烘焙片段。project.json 是该视角的工程副本，可重新导入本制作器。跨机继续编辑时请一并复制原工程的 Workspace，保留相对目录。包内 Workspace/assets/imported/ 另存了此工程导入的外部字体。\n\n音频与视频原声音轨单独保留媒体及图层音量。浏览器与 Premiere 的编解码器、声道映射可能不同，导入后请检查音量、左右声道、字体外观、起止时刻与音画同步。本包未经已安装的 Premiere 实机导入验证。\n\n导出保护上限：${PREMIERE_LIMITS.frames} 时间线帧、${PREMIERE_LIMITS.images} 张 PNG、累计 ${PREMIERE_LIMITS.pixels} 像素、${PREMIERE_LIMITS.bytes / 1024 / 1024} MB 文件。ZIP 使用无压缩条目，不需要安装依赖。帧数或 PNG 触限时可分段导出；全部源素材本身超限时须先减小素材。\n`], { type: 'text/plain;charset=utf-8' }));
    abort(signal); onProgress(0.92, progressText.premiereZip);
    const blob = await buildZip(entries, signal);
    abort(signal); const result = download(blob, `${exportFileStem(project.title)}${plan.suffix}-Premiere.zip`);
    onProgress(1, progressText.premiereSaved); return result;
  } finally { renderer.dispose(); }
}

