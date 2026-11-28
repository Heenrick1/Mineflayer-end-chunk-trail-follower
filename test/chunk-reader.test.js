'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { readSections } = require('../lib/chunk-reader');
const { writeSection, stateOf, biomeOf, registry } = require('./helpers');

const FMT = { noSizePrefix: true, hasFluidCount: false };

test('reads palettes in wire order and decodes every block', () => {
  const palette = [stateOf('air'), stateOf('end_stone'), stateOf('obsidian')];
  const values = new Array(4096).fill(0).map((_, i) => i % 3);
  const buf = Buffer.concat([
    writeSection({ blockCount: 2730, blocks: { palette, values }, biomes: { palette: [biomeOf('plains'), biomeOf('end_highlands')], values: new Array(64).fill(1) } }),
    writeSection({ blockCount: 0, blocks: { single: stateOf('air') }, biomes: { single: biomeOf('end_highlands') } }),
  ]);
  const s = readSections(buf, { ...FMT, sectionCount: 16 });
  assert.strictEqual(s.length, 2);
  assert.deepStrictEqual(s[0].blocks.palette, palette);
  assert.strictEqual(s[0].blocks.values[4], palette[1]);
  assert.strictEqual(s[0].blocks.values[5], palette[2]);
  assert.deepStrictEqual(s[0].biomes.palette, [biomeOf('plains'), biomeOf('end_highlands')]);
  assert.strictEqual(s[1].blocks.kind, 'single');
  assert.strictEqual(s[1].blockCount, 0);
});

test('agrees with prismarine-chunk on a chunk it wrote', () => {
  const Chunk = require('prismarine-chunk')(registry);
  const { Vec3 } = require('vec3');
  const c = new Chunk({ minY: 0, worldHeight: 256 });
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    c.setBlockStateId(new Vec3(x, 60, z), stateOf('end_stone'));
    if ((x + z) % 5 === 0) c.setBlockStateId(new Vec3(x, 61, z), stateOf('chorus_plant'));
  }
  c.setBlockStateId(new Vec3(3, 62, 7), stateOf('chest'));
  const data = c.dump();
  const s = readSections(data, { ...FMT, sectionCount: 16 });
  assert.strictEqual(s.length, 16);
  const at = (x, y, z) => s[y >> 4].blocks.values[((y & 15) << 8) | (z << 4) | x];
  assert.strictEqual(at(0, 60, 0), stateOf('end_stone'));
  assert.strictEqual(at(5, 61, 0), stateOf('chorus_plant'));
  assert.strictEqual(at(3, 62, 7), stateOf('chest'));
  assert.strictEqual(at(3, 63, 7), stateOf('air'));
});
