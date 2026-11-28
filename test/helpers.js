'use strict';
// Builds raw chunk data the way a 1.21.5+ server writes it, so the tests can feed exact palettes to the detector.
const registry = require('prismarine-registry')('1.21.11');

function varint(n) {
  const out = [];
  let v = n >>> 0;
  do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v);
  return Buffer.from(out);
}

// container: { palette: [ids], values: index-per-entry (array of palette indexes) } or { single: id }
function writeContainer(c, volume, minBits, maxIndirect) {
  if (c.single !== undefined) return Buffer.concat([Buffer.from([0]), varint(c.single)]);
  let bits = Math.max(minBits, Math.ceil(Math.log2(Math.max(2, c.palette.length))));
  const indirect = bits <= maxIndirect;
  const parts = [Buffer.from([bits])];
  if (indirect) { parts.push(varint(c.palette.length)); for (const id of c.palette) parts.push(varint(id)); }
  const perLong = Math.floor(64 / bits);
  const longs = Math.ceil(volume / perLong);
  const buf = Buffer.alloc(longs * 8);
  for (let l = 0; l < longs; l++) {
    let v = 0n;
    for (let j = 0; j < perLong; j++) {
      const i = l * perLong + j;
      if (i >= volume) break;
      const idx = c.values[i] || 0;
      const val = indirect ? idx : c.palette[idx];
      v |= BigInt(val) << BigInt(j * bits);
    }
    buf.writeBigUInt64BE(v, l * 8);
  }
  parts.push(buf);
  return Buffer.concat(parts);
}

function writeSection(s) {
  const head = Buffer.alloc(2); head.writeInt16BE(s.blockCount, 0);
  return Buffer.concat([head, writeContainer(s.blocks, 4096, 4, 8), writeContainer(s.biomes, 64, 1, 3)]);
}

const stateOf = (name) => registry.blocksByName[name].defaultState;
const biomeOf = (name) => registry.biomesByName[name].id;

// The names resolver the detector uses, backed by the static 1.21.11 data.
function names() {
  const { createNames } = require('../lib/detector');
  return createNames(registry);
}

module.exports = { varint, writeContainer, writeSection, stateOf, biomeOf, names, registry };
