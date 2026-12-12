import { uiMessages } from '../i18n.js';

const encoder = new TextEncoder();
const abort = signal => {
  if (signal?.aborted) throw new DOMException(uiMessages().export.cancelled, 'AbortError');
};
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export async function crc32(blob, signal) {
  let checksum = 0xffffffff;
  const reader = blob.stream().getReader();
  try {
    while (true) {
      abort(signal);
      const { value, done } = await reader.read();
      if (done) break;
      for (let i = 0; i < value.length; i++) checksum = crcTable[(checksum ^ value[i]) & 0xff] ^ (checksum >>> 8);
    }
  } finally {
    reader.releaseLock();
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

// Stored ZIP entries need no compressor for our PNG, MP3 and MP4 assets.
// With a sink, only the current asset and directory records are kept in memory.
export async function buildZip(entries, signal, sink) {
  abort(signal);
  const parts = [],
    central = [];
  const write = async part => {
    if (sink) await sink.write(part);
    else parts.push(part);
  };
  let offset = 0;
  for await (const entry of entries) {
    abort(signal);
    const name = encoder.encode(entry.name);
    const blob = entry.blob instanceof Blob ? entry.blob : new Blob([entry.blob]);
    if (name.length > 65535 || offset + 30 + name.length + blob.size > 0xffffffff)
      throw new Error(uiMessages().export.errors.zipLimit);
    const checksum = await crc32(blob, signal);
    const header = new Uint8Array(30 + name.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint32(14, checksum, true);
    view.setUint32(18, blob.size, true);
    view.setUint32(22, blob.size, true);
    view.setUint16(26, name.length, true);
    header.set(name, 30);
    const directory = new Uint8Array(46 + name.length);
    const directoryView = new DataView(directory.buffer);
    directoryView.setUint32(0, 0x02014b50, true);
    directoryView.setUint16(4, 20, true);
    directoryView.setUint16(6, 20, true);
    directoryView.setUint16(8, 0x0800, true);
    directoryView.setUint32(16, checksum, true);
    directoryView.setUint32(20, blob.size, true);
    directoryView.setUint32(24, blob.size, true);
    directoryView.setUint16(28, name.length, true);
    directoryView.setUint32(42, offset, true);
    directory.set(name, 46);
    await write(header);
    await write(blob);
    central.push(directory);
    offset += header.length + blob.size;
  }
  const centralLength = central.reduce((sum, part) => sum + part.length, 0);
  if (offset + centralLength > 0xffffffff || central.length > 65535)
    throw new Error(uiMessages().export.errors.zipLimit);
  const end = new Uint8Array(22),
    view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, central.length, true);
  view.setUint16(10, central.length, true);
  view.setUint32(12, centralLength, true);
  view.setUint32(16, offset, true);
  abort(signal);
  await write(new Blob([...central, end]));
  if (!sink) return new Blob(parts, { type: 'application/zip' });
}
