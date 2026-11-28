'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { readSections } = require('../lib/chunk-reader');
const { classifyChunk, createChunkTracker } = require('../lib/newchunks');
const { writeSection, stateOf, biomeOf, names } = require('./helpers');

const FMT = { noSizePrefix: true, hasFluidCount: false, sectionCount: 16 };
const N = names();

// An End chunk: an end stone floor in section 3, everything else air.
function endChunk(biomePaletteFirst) {
  const parts = [];
  for (let i = 0; i < 16; i++) {
    const biomes = biomePaletteFirst ? { palette: [biomeOf(biomePaletteFirst), biomeOf('end_highlands')], values: new Array(64).fill(1) } : { single: biomeOf('end_highlands') };
    if (i === 3) {
      parts.push(writeSection({ blockCount: 256, blocks: { palette: [stateOf('air'), stateOf('end_stone')], values: new Array(4096).fill(0).map((_, k) => (k < 256 ? 1 : 0)) }, biomes }));
    } else parts.push(writeSection({ blockCount: 0, blocks: { single: stateOf('air') }, biomes }));
  }
  return readSections(Buffer.concat(parts), FMT);
}

test('End: a "plains" first in the biome palette means a NEW chunk', () => {
  assert.strictEqual(classifyChunk(endChunk('plains'), 'the_end', N), 'new');
});

test('End: no leftover plains means an OLD chunk', () => {
  assert.strictEqual(classifyChunk(endChunk(null), 'the_end', N), 'old');
});

test('End: the old "the_end" biome in the bottom section means old generation (pre 1.13)', () => {
  const s = endChunk(null);
  s[0].biomes = { kind: 'single', palette: [biomeOf('the_end')], values: new Int32Array(64).fill(biomeOf('the_end')) };
  assert.strictEqual(classifyChunk(s, 'the_end', N), 'oldGeneration');
});

test('End: two air entries in most palettes means "being updated"', () => {
  const s = endChunk(null);
  s[3].blocks.palette = [stateOf('end_stone'), stateOf('air'), stateOf('air')];
  assert.strictEqual(classifyChunk(s, 'the_end', N), 'beingUpdated');
});

test('Overworld: palette starting air, stone, dirt on most sections means NEW', () => {
  const parts = [];
  for (let i = 0; i < 24; i++) {
    parts.push(writeSection({ blockCount: 100, blocks: { palette: [stateOf('air'), stateOf('stone'), stateOf('dirt'), stateOf('deepslate')], values: new Array(4096).fill(0).map((_, k) => k % 4) }, biomes: { single: biomeOf('plains') } }));
  }
  const s = readSections(Buffer.concat(parts), { ...FMT, sectionCount: 24 });
  assert.strictEqual(classifyChunk(s, 'overworld', N), 'new');
});

test('Overworld: palette order of a re-saved chunk means OLD', () => {
  const parts = [];
  for (let i = 0; i < 24; i++) {
    parts.push(writeSection({ blockCount: 100, blocks: { palette: [stateOf('stone'), stateOf('deepslate'), stateOf('air'), stateOf('dirt')], values: new Array(4096).fill(0).map((_, k) => k % 4) }, biomes: { single: biomeOf('plains') } }));
  }
  const s = readSections(Buffer.concat(parts), { ...FMT, sectionCount: 24 });
  assert.strictEqual(classifyChunk(s, 'overworld', N), 'old');
});

test('tracker: the first verdict wins and is reported once', () => {
  const t = createChunkTracker();
  const seen = [];
  t.onRecord((e) => seen.push(e));
  assert.strictEqual(t.onChunk(5, 6, endChunk('plains'), 'the_end', N), 'new');
  assert.strictEqual(t.onChunk(5, 6, endChunk(null), 'the_end', N), 'new');
  assert.strictEqual(seen.length, 1);
  assert.strictEqual(t.known(5, 6), 'new');
});

test('liquid exploit: water flowing from a source marks a NEW chunk', () => {
  const t = createChunkTracker({ liquidExploit: true });
  const water = require('./helpers').registry.blocksByName.water;
  const flowing = water.minStateId + 3;
  const getState = (x, y, z) => (x === 11 && y === 64 && z === 20 ? water.minStateId : stateOf('air'));
  t.onBlockUpdate(10, 64, 20, flowing, N, getState, false);
  assert.strictEqual(t.known(0, 1), 'new');
});
