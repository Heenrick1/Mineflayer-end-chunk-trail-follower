'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readSections } = require('../lib/chunk-reader');
const { createBaseFinder, DEFAULT_LISTS } = require('../lib/basefinder');
const { createBaseStore } = require('../lib/base-store');
const { createDetector } = require('../lib/detector');
const { writeSection, stateOf, biomeOf, names, registry } = require('./helpers');

const N = names();
const FMT = { noSizePrefix: true, hasFluidCount: false };

// Builds sections: `fill` maps "sectionIndex" -> array of [localX, localY, localZ, blockName]; everything else is air.
function chunk(sectionCount, fill, base = 'air') {
  const parts = [];
  for (let i = 0; i < sectionCount; i++) {
    const blocks = fill[i] || [];
    const biomes = { single: biomeOf('plains') };
    if (!blocks.length) { parts.push(writeSection({ blockCount: 0, blocks: { single: stateOf(base) }, biomes })); continue; }
    const palette = [stateOf(base)];
    const values = new Array(4096).fill(0);
    for (const [x, y, z, name] of blocks) {
      let pi = palette.indexOf(stateOf(name));
      if (pi < 0) { palette.push(stateOf(name)); pi = palette.length - 1; }
      values[(y << 8) | (z << 4) | x] = pi;
    }
    parts.push(writeSection({ blockCount: blocks.length, blocks: { palette, values }, biomes }));
  }
  return readSections(Buffer.concat(parts), { ...FMT, sectionCount });
}
const scan = (opts, sections, dimension, minY) => createBaseFinder(opts, N).scan(sections, { minY, dimension, chunkX: 2, chunkZ: -3 });
const finders = (r) => r.map((x) => x.finder).sort();

test('an empty chunk and plain terrain flag nothing', () => {
  assert.deepStrictEqual(scan({}, chunk(24, { 5: [[1, 1, 1, 'stone'], [2, 2, 2, 'dirt']] }), 'overworld', -64), []);
});

test('nether portal blocks are an open portal', () => {
  const r = scan({}, chunk(24, { 6: [[4, 2, 5, 'nether_portal'], [4, 3, 5, 'nether_portal']] }), 'overworld', -64);
  assert.deepStrictEqual(finders(r), ['portal']);
  assert.strictEqual(r[0].count, 2);
  assert.strictEqual(r[0].x, 2 * 16 + 4); assert.strictEqual(r[0].z, -3 * 16 + 5); assert.strictEqual(r[0].y, -64 + 6 * 16 + 2);
});

test('portal finder can be switched off and have a higher threshold', () => {
  const s = chunk(24, { 6: [[4, 2, 5, 'nether_portal']] });
  assert.deepStrictEqual(scan({ portals: false }, s, 'overworld', -64), []);
  assert.deepStrictEqual(scan({ portalMin: 2 }, s, 'overworld', -64), []);
});

test('sky build: player blocks above skyY count, natural peak blocks do not', () => {
  // section 22 of an overworld chunk starts at y = -64 + 352 = 288
  assert.deepStrictEqual(finders(scan({}, chunk(24, { 22: [[0, 0, 0, 'oak_planks'], [1, 0, 0, 'oak_planks'], [2, 0, 0, 'glass']] }), 'overworld', -64)), ['sky']);
  assert.deepStrictEqual(scan({}, chunk(24, { 22: [[0, 0, 0, 'snow_block'], [1, 0, 0, 'stone'], [2, 0, 0, 'packed_ice']] }), 'overworld', -64), []);
  assert.deepStrictEqual(scan({ skyMin: 5 }, chunk(24, { 22: [[0, 0, 0, 'oak_planks'], [1, 0, 0, 'oak_planks'], [2, 0, 0, 'glass']] }), 'overworld', -64), []);
});

test('bedrock: natural floor is fine, bedrock above it is not (Overworld and Nether)', () => {
  assert.deepStrictEqual(scan({}, chunk(24, { 0: [[0, 0, 0, 'bedrock'], [1, 3, 1, 'bedrock']] }), 'overworld', -64), []);
  assert.deepStrictEqual(finders(scan({}, chunk(24, { 3: [[0, 0, 0, 'bedrock']] }), 'overworld', -64)), ['bedrock']);
  assert.deepStrictEqual(scan({}, chunk(16, { 0: [[0, 2, 0, 'bedrock']], 7: [[0, 11, 0, 'bedrock']] }), 'the_nether', 0), []); // floor and roof (y 123)
  assert.deepStrictEqual(finders(scan({}, chunk(16, { 4: [[0, 0, 0, 'bedrock']] }), 'the_nether', 0)), ['bedrock']); // y 64 in the middle of the Nether
});

test('nether roof: blocks above y 128 are flagged except mushrooms', () => {
  const blocks = [[0, 0, 0, 'cobblestone'], [1, 0, 0, 'cobblestone'], [2, 0, 0, 'cobblestone']];
  assert.deepStrictEqual(finders(scan({}, chunk(16, { 8: blocks }), 'the_nether', 0)), ['netherRoof']);
  assert.deepStrictEqual(scan({}, chunk(16, { 8: [[0, 0, 0, 'red_mushroom'], [1, 0, 0, 'brown_mushroom'], [2, 0, 0, 'netherrack']] }), 'the_nether', 0), []);
});

test('spawner: flagged alone, not when the chunk has its natural structure blocks', () => {
  const lonely = chunk(24, { 6: [[3, 3, 3, 'spawner'], [3, 2, 3, 'oak_planks']] });
  const r = scan({}, lonely, 'overworld', -64);
  assert.deepStrictEqual(finders(r), ['spawner']);
  assert.strictEqual(r[0].count, 1);
  assert.deepStrictEqual(scan({}, chunk(24, { 6: [[3, 3, 3, 'spawner'], [3, 2, 3, 'mossy_cobblestone']] }), 'overworld', -64), []);
  assert.deepStrictEqual(scan({}, chunk(16, { 4: [[3, 3, 3, 'spawner'], [4, 3, 3, 'nether_brick_fence']] }), 'the_nether', 0), []);
  assert.deepStrictEqual(finders(scan({}, chunk(16, { 4: [[3, 3, 3, 'spawner'], [4, 3, 3, 'mossy_cobblestone']] }), 'the_nether', 0)), ['spawner']);
});

test('bubble columns need bubbleMin of them', () => {
  const b = (n) => chunk(24, { 6: Array.from({ length: n }, (_, i) => [1, i, 1, 'bubble_column']) });
  assert.deepStrictEqual(scan({}, b(2), 'overworld', -64), []);
  assert.deepStrictEqual(finders(scan({}, b(3), 'overworld', -64)), ['bubble']);
});

test('block lists: counted per list with each list\'s own minimum', () => {
  // list 3 needs 4: three of them are not enough, four are
  const three = chunk(24, { 6: [[0, 0, 0, 'crafting_table'], [1, 0, 0, 'ender_chest'], [2, 0, 0, 'diamond_block']] });
  assert.deepStrictEqual(scan({}, three, 'overworld', -64), []);
  const four = chunk(24, { 6: [[0, 0, 0, 'crafting_table'], [1, 0, 0, 'ender_chest'], [2, 0, 0, 'diamond_block'], [3, 0, 0, 'brewing_stand']] });
  const r = scan({}, four, 'overworld', -64);
  assert.deepStrictEqual(finders(r), ['list3']);
  assert.strictEqual(r[0].count, 4);
  // a single beacon is in list 1 (min 1)
  assert.deepStrictEqual(finders(scan({}, chunk(24, { 6: [[0, 0, 0, 'beacon']] }), 'overworld', -64)), ['list1']);
});

test('block lists can be changed, switched off, and list 7 is your own', () => {
  const s = chunk(24, { 6: [[0, 0, 0, 'beacon']] });
  assert.deepStrictEqual(scan({ lists: { 1: { enabled: false } } }, s, 'overworld', -64), []);
  assert.deepStrictEqual(scan({ lists: { 1: { blocks: ['glowstone'] } } }, s, 'overworld', -64), []);
  const own = chunk(24, { 6: [[0, 0, 0, 'glowstone'], [1, 0, 0, 'glowstone']] });
  assert.deepStrictEqual(scan({}, own, 'overworld', -64), []);
  assert.deepStrictEqual(finders(scan({ lists: { 7: { enabled: true, min: 2, blocks: ['glowstone'] } } }, own, 'overworld', -64)), ['list7']);
});

test('default lists only hold block names that are real in 1.21.11 (the rest are skipped silently)', () => {
  const real = new Set(Object.values(registry.blocksByName).map((b) => b.name));
  const known = Object.values(DEFAULT_LISTS).flatMap((l) => l.blocks).filter((b) => real.has(b));
  assert.ok(known.length > 300, `only ${known.length} known blocks`);
  for (const must of ['beacon', 'crafter', 'copper_chest', 'ender_chest', 'red_bed']) assert.ok(Object.values(DEFAULT_LISTS).some((l) => l.blocks.includes(must)) && real.has(must), must);
});

test('enabled:false turns the whole finder off', () => {
  assert.deepStrictEqual(scan({ enabled: false }, chunk(24, { 6: [[4, 2, 5, 'nether_portal']] }), 'overworld', -64), []);
});

test('the store saves chunks, never lists one twice (also across runs) and logs once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bases-'));
  const file = path.join(dir, 'sub', 'base-chunks.json');
  const logFile = path.join(dir, 'findings.log');
  const info = { dimension: 'the_end', chunkX: 10, chunkZ: -4, x: 170, z: -60, y: 70, score: 0, counts: { 'portal: nether_portal': 2 }, reasons: [{ finder: 'portal', label: 'nether_portal', count: 2 }], at: '2026-12-02T10:00:00.000Z' };
  let st = createBaseStore({ file, logFile });
  assert.strictEqual(st.add(info), true);
  assert.strictEqual(st.add(info), false);
  st = createBaseStore({ file, logFile }); // next run
  assert.strictEqual(st.size(), 1);
  assert.strictEqual(st.add({ ...info, at: '2026-12-03T10:00:00.000Z' }), false);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).chunks;
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(saved[0].firstFound, '2026-12-02T10:00:00.000Z');
  assert.strictEqual(saved[0].lastSeen, '2026-12-03T10:00:00.000Z');
  assert.strictEqual(saved[0].timesSeen, 3);
  assert.deepStrictEqual([saved[0].dimension, saved[0].chunkX, saved[0].chunkZ], ['the_end', 10, -4]);
  const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /the_end.*chunk 10,-4.*X 170 Z -60 Y 70.*portal: nether_portal/);
});

test('detector: a map_chunk with a nether portal is reported once, saved, and not reported after a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'det-'));
  const handlers = {};
  const bot = {
    registry: Object.assign(registry, { version: registry.version }),
    game: { dimension: 'minecraft:overworld', height: 384, minY: -64 },
    once() {}, on() {},
    _client: { on: (ev, fn) => { handlers[ev] = fn; } },
  };
  const chunkData = () => {
    const parts = [];
    for (let i = 0; i < 24; i++) {
      const biomes = { single: biomeOf('plains') };
      if (i === 6) {
        const values = new Array(4096).fill(0); values[0] = 1;
        parts.push(writeSection({ blockCount: 1, blocks: { palette: [stateOf('air'), stateOf('nether_portal')], values }, biomes }));
      } else parts.push(writeSection({ blockCount: 0, blocks: { single: stateOf('air') }, biomes }));
    }
    return Buffer.concat(parts);
  };
  const run = () => {
    const found = [];
    const det = createDetector({ dataDir: dir, serverName: 'test', options: {}, bases: { minScore: 8 }, baseFinder: {}, save: false, log: () => {}, onBase: (i) => found.push(i) });
    det.attach(bot);
    handlers.map_chunk({ x: 7, z: 9, chunkData: chunkData(), blockEntities: [] });
    return { det, found };
  };
  const a = run();
  assert.strictEqual(a.found.length, 1);
  assert.strictEqual(a.found[0].chunkX, 7);
  assert.strictEqual(a.found[0].reasons[0].finder, 'portal');
  assert.ok(fs.existsSync(a.det.baseFile));
  const b = run();
  assert.strictEqual(b.found.length, 0, 'known chunk is not announced again');
  assert.strictEqual(b.det.bases().length, 1);
});

test('detector saves the real chunk data of a flagged chunk, and it reads back identical', () => {
  const { readSavedChunk, chunkFile } = require('../lib/chunk-save');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-'));
  const handlers = {};
  const bot = { registry, game: { dimension: 'minecraft:overworld', height: 384, minY: -64 }, once() {}, on() {}, _client: { on: (ev, fn) => { handlers[ev] = fn; } } };
  const parts = [];
  for (let i = 0; i < 24; i++) {
    const biomes = { single: biomeOf('plains') };
    if (i === 6) { const values = new Array(4096).fill(0); values[5] = 1; parts.push(writeSection({ blockCount: 1, blocks: { palette: [stateOf('air'), stateOf('nether_portal')], values }, biomes })); }
    else parts.push(writeSection({ blockCount: 0, blocks: { single: stateOf('air') }, biomes }));
  }
  const chunkData = Buffer.concat(parts);
  const make = (bases) => { const det = createDetector({ dataDir: dir, serverName: 'cd', options: {}, bases, baseFinder: {}, save: false, log: () => {}, onBase: () => {} }); det.attach(bot); return det; };
  const det = make({ minScore: 8 });
  handlers.map_chunk({ x: -5, z: 12, chunkData, blockEntities: [{ x: -78, y: 40, z: 200, type: 1 }] });
  const file = chunkFile(det.chunkDataDir, 'overworld', -5, 12);
  assert.ok(fs.existsSync(file));
  assert.ok(fs.statSync(file).size < chunkData.length, 'gzip file is smaller than the raw data');
  const { meta, sections } = readSavedChunk(file);
  assert.deepStrictEqual([meta.dimension, meta.chunkX, meta.chunkZ, meta.minY], ['overworld', -5, 12, -64]);
  assert.strictEqual(meta.reasons[0].finder, 'portal');
  assert.deepStrictEqual(meta.blockEntities, [[-78, 40, 200, 1]]);
  assert.strictEqual(sections.length, 24);
  assert.strictEqual(N.block(sections[6].blocks.values[5]), 'nether_portal');
  // chunks that are NOT flagged are not saved
  handlers.map_chunk({ x: 1, z: 1, chunkData: Buffer.concat(Array.from({ length: 24 }, () => writeSection({ blockCount: 0, blocks: { single: stateOf('air') }, biomes: { single: biomeOf('plains') } }))), blockEntities: [] });
  assert.deepStrictEqual(fs.readdirSync(det.chunkDataDir), ['overworld_-5_12.json.gz']);
});

test('bases.saveChunkData: false saves no chunk files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd2-'));
  const handlers = {};
  const bot = { registry, game: { dimension: 'minecraft:overworld', height: 384, minY: -64 }, once() {}, on() {}, _client: { on: (ev, fn) => { handlers[ev] = fn; } } };
  const parts = [];
  for (let i = 0; i < 24; i++) {
    const biomes = { single: biomeOf('plains') };
    if (i === 6) { const values = new Array(4096).fill(0); values[5] = 1; parts.push(writeSection({ blockCount: 1, blocks: { palette: [stateOf('air'), stateOf('nether_portal')], values }, biomes })); }
    else parts.push(writeSection({ blockCount: 0, blocks: { single: stateOf('air') }, biomes }));
  }
  const det = createDetector({ dataDir: dir, serverName: 'cd', options: {}, bases: { minScore: 8, saveChunkData: false }, baseFinder: {}, save: false, log: () => {}, onBase: () => {} });
  det.attach(bot);
  handlers.map_chunk({ x: 3, z: 3, chunkData: Buffer.concat(parts), blockEntities: [] });
  assert.strictEqual(det.chunkDataDir, null);
  assert.strictEqual(det.bases().length, 1);
  assert.ok(!fs.existsSync(path.join(det.dataRoot, 'base-chunk-data')));
});
