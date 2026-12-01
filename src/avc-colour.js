const extendedProfiles = new Set([44, 83, 86, 100, 110, 118, 122, 128, 134, 135, 138, 139, 144, 244]);
const primaries = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte431: 11, smpte432: 12 };
const transfers = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 };
const matrices = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };
const bitsFor = (value, count) => Array.from({ length: count }, (_, index) => (value >> (count - index - 1)) & 1);
const invalidSps = () => new Error('无法写入 MP4 的 H.264 色彩信息。');

function updateSps(sps, colour) {
  if ((sps[0] & 31) !== 7) throw invalidSps();
  const bits = [];
  for (let index = 1; index < sps.length; index++) {
    const byte = sps[index];
    if (index > 2 && byte === 3 && sps[index - 1] === 0 && sps[index - 2] === 0) continue;
    bits.push(...bitsFor(byte, 8));
  }
  while (bits.at(-1) === 0) bits.pop();
  let offset = 0;
  function read(count) {
    if (offset + count >= bits.length) throw invalidSps();
    let value = 0;
    for (let index = 0; index < count; index++) value = value * 2 + bits[offset++];
    return value;
  }
  function ue() {
    let zeros = 0;
    while (!read(1)) if (++zeros > 31) throw invalidSps();
    return 2 ** zeros - 1 + read(zeros);
  }

  // Skip the SPS syntax preceding vui_parameters_present_flag (H.264 §7.3.2.1.1).
  const profile = read(8);
  read(16); ue();
  if (extendedProfiles.has(profile)) {
    const chromaFormat = ue();
    if (chromaFormat === 3) read(1);
    ue(); ue(); read(1);
    if (read(1)) {
      const count = chromaFormat === 3 ? 12 : 8;
      for (let list = 0; list < count; list++) {
        if (!read(1)) continue;
        let lastScale = 8, nextScale = 8;
        for (let entry = 0; entry < (list < 6 ? 16 : 64) && nextScale !== 0; entry++) {
          const code = ue();
          const delta = code % 2 ? (code + 1) / 2 : -code / 2;
          nextScale = (lastScale + delta) & 255;
          lastScale = nextScale;
        }
      }
    }
  }
  ue();
  const orderType = ue();
  if (orderType === 0) ue();
  if (orderType === 1) {
    read(1); ue(); ue();
    const cycle = ue();
    for (let index = 0; index < cycle; index++) ue();
  }
  ue(); read(1); ue(); ue();
  if (!read(1)) read(1);
  read(1);
  if (read(1)) { ue(); ue(); ue(); ue(); }
  const vuiStart = offset;
  const hasVui = read(1);

  // Preserve aspect ratio, overscan, and all VUI fields after video_signal_type.
  if (hasVui && read(1) && read(8) === 255) read(32);
  if (hasVui && read(1)) read(1);
  const signalStart = offset;
  const hasSignal = hasVui && read(1);
  const videoFormat = hasSignal ? read(3) : 5;
  const previousRange = hasSignal ? read(1) : 0;
  const previousColour = hasSignal && read(1) ? [read(8), read(8), read(8)] : [2, 2, 2];
  const range = colour.fullRange === undefined ? previousRange : Number(colour.fullRange);
  const codes = colour.codes.map((code, index) => code ?? previousColour[index]);
  const signal = [1, ...bitsFor(videoFormat, 3), range, 1, ...codes.flatMap(code => bitsFor(code, 8))];
  if (hasVui) {
    const length = offset - signalStart;
    if (signal.length === length && signal.every((bit, index) => bit === bits[signalStart + index])) return sps;
    bits.splice(signalStart, length, ...signal);
  } else {
    bits.splice(vuiStart, 1, 1, 0, 0, ...signal, 0, 0, 0, 0, 0, 0);
  }

  const output = [sps[0]];
  for (let index = 0; index < bits.length; index += 8) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit++) byte = byte * 2 + (bits[index + bit] ?? 0);
    if (byte <= 3 && output.at(-1) === 0 && output.at(-2) === 0) output.push(3);
    output.push(byte);
  }
  return Uint8Array.from(output);
}

export function writeAvcColourMetadata(_packet, metadata) {
  const config = metadata?.decoderConfig;
  const { colorSpace, description } = config ?? {};
  if (!description || !colorSpace) return;
  const codes = [primaries[colorSpace.primaries], transfers[colorSpace.transfer], matrices[colorSpace.matrix]];
  const fullRange = typeof colorSpace.fullRange === 'boolean' ? colorSpace.fullRange : undefined;
  if (fullRange === undefined && codes.every(code => code === undefined)) return;

  // A player using the SPS alone must see the same colour metadata as the MP4 colr box.
  // WebCodecs AVC uses an avcC record. Copy its SPS entries and leave PPS and extensions intact.
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  const count = bytes[5] & 31;
  if (bytes[0] !== 1 || !count) throw invalidSps();
  const parts = [bytes.subarray(0, 6)];
  let offset = 6, changed = false;
  for (let index = 0; index < count; index++) {
    const length = bytes[offset] * 256 + bytes[offset + 1];
    offset += 2;
    if (!length || offset + length > bytes.length) throw invalidSps();
    const original = bytes.subarray(offset, offset + length);
    const sps = updateSps(original, { fullRange, codes });
    if (sps.length > 65535) throw invalidSps();
    parts.push(Uint8Array.of(sps.length >> 8, sps.length & 255), sps);
    offset += length;
    changed ||= original !== sps;
  }
  if (!changed) return;
  parts.push(bytes.subarray(offset));
  const updated = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  offset = 0;
  for (const part of parts) {
    updated.set(part, offset);
    offset += part.length;
  }
  config.description = updated;
}
