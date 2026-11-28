'use strict';
// Reads the raw chunk sections out of a map_chunk packet, keeping the palettes in the EXACT order the server wrote them.
//
// Why our own reader: new chunk detection (see newchunks.js) looks at the order of each section's palette, which a
// normal chunk loader is free to reorder or rebuild. This reader keeps every palette as it came off the wire.
//
// Wire format of one section (1.18+):
//   int16  non-air block count
//   int16  fluid count                       (26.1+ only)
//   blocks paletted container (4096 entries)
//   biomes paletted container (64 entries)
// A paletted container is:
//   u8 bitsPerEntry
//   bits == 0      -> varint single value
//   indirect       -> varint paletteLength, paletteLength varints
//   direct         -> nothing (values are global ids)
//   varint longCount                         (before 1.21.5 only; 1.21.5+ computes it)
//   longCount x int64 packed values (entries never straddle two longs)

const BLOCK_VOLUME = 4096;
const BIOME_VOLUME = 64;
const MAX_INDIRECT_BLOCK_BITS = 8;
const MAX_INDIRECT_BIOME_BITS = 3;

class Reader {
  constructor(buf) { this.buf = buf; this.off = 0; }
  left() { return this.buf.length - this.off; }
  u8() { if (this.off >= this.buf.length) throw new Error('chunk data ended early'); return this.buf[this.off++]; }
  i16() { if (this.off + 2 > this.buf.length) throw new Error('chunk data ended early'); const v = this.buf.readInt16BE(this.off); this.off += 2; return v; }
  varint() {
    let result = 0, shift = 0, b;
    do {
      b = this.u8();
      result |= (b & 0x7f) << shift;
      shift += 7;
      if (shift > 35) throw new Error('varint too long');
    } while (b & 0x80);
    return result | 0;
  }
  longs(n) {
    if (this.off + n * 8 > this.buf.length) throw new Error('chunk data ended early');
    const out = new Array(n);
    for (let i = 0; i < n; i++) { out[i] = this.buf.readBigUInt64BE(this.off); this.off += 8; }
    return out;
  }
}

/**
 * Read one paletted container.
 * @returns {{bits:number, kind:'single'|'indirect'|'direct', palette:number[]|null, values:Int32Array}}
 *   palette: the ids in wire order (single: [value], direct: null)
 *   values:  the global id at every index (decoded through the palette)
 */
function readContainer(r, volume, maxIndirectBits, opts) {
  const bits = r.u8();
  if (bits === 0) {
    const v = r.varint();
    if (!opts.noSizePrefix) r.varint(); // old formats wrote an (empty) long array length
    const values = new Int32Array(volume).fill(v);
    return { bits, kind: 'single', palette: [v], values };
  }
  let palette = null;
  const kind = bits <= maxIndirectBits ? 'indirect' : 'direct';
  if (kind === 'indirect') {
    const len = r.varint();
    if (len < 0 || len > 4096) throw new Error(`bad palette length ${len}`);
    palette = new Array(len);
    for (let i = 0; i < len; i++) palette[i] = r.varint();
  }
  // Vanilla packs with at least 4 bits for indirect block palettes, but the longs follow the bits it SENT.
  const perLong = Math.floor(64 / bits);
  const expected = Math.ceil(volume / perLong);
  const count = opts.noSizePrefix ? expected : r.varint();
  const longs = r.longs(count);
  const values = new Int32Array(volume);
  const mask = (1n << BigInt(bits)) - 1n;
  const b = BigInt(bits);
  for (let i = 0; i < volume; i++) {
    const li = Math.floor(i / perLong);
    if (li >= longs.length) break;
    const idx = Number((longs[li] >> (BigInt(i % perLong) * b)) & mask);
    values[i] = palette ? (idx < palette.length ? palette[idx] : -1) : idx;
  }
  return { bits, kind, palette, values };
}

/**
 * Parse every section of a chunk column.
 * @param {Buffer} data   packet.chunkData
 * @param {object} opts   { sectionCount, noSizePrefix, hasFluidCount }
 * @returns {Array<{blockCount:number, blocks:object, biomes:object}>}
 */
function readSections(data, opts) {
  const r = new Reader(data);
  const sections = [];
  const max = opts.sectionCount || 64;
  while (sections.length < max && r.left() > 0) {
    const blockCount = r.i16();
    if (opts.hasFluidCount) r.i16();
    const blocks = readContainer(r, BLOCK_VOLUME, MAX_INDIRECT_BLOCK_BITS, opts);
    const biomes = readContainer(r, BIOME_VOLUME, MAX_INDIRECT_BIOME_BITS, opts);
    sections.push({ blockCount, blocks, biomes });
  }
  return sections;
}

/** Wire-format options for a minecraft-data version object (registry.version). */
function formatFor(version) {
  const ge = (v) => { try { return version['>='](v); } catch (e) { return false; } };
  return { noSizePrefix: ge('1.21.5'), hasFluidCount: ge('26.1') };
}

// Section block index -> local coords (vanilla order: y, then z, then x).
const blockIndex = (x, y, z) => (y << 8) | (z << 4) | x;

module.exports = { readSections, readContainer, formatFor, blockIndex, Reader, BLOCK_VOLUME, BIOME_VOLUME };
