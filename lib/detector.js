'use strict';
// Hooks the chunk tracker (newchunks.js) to a live mineflayer bot: reads every map_chunk / block update packet, keeps the
// verdicts per dimension, saves them to disk like Trouser Streak does, and reports "base-like" chunks (lots of storage).
const fs = require('fs');
const path = require('path');
const { readSections, formatFor, blockIndex } = require('./chunk-reader');
const { createChunkTracker, normDimension, SAVE_FILES } = require('./newchunks');
const { createBaseFinder } = require('./basefinder');
const { createBaseStore } = require('./base-store');
const { saveChunk } = require('./chunk-save');

// Blocks that players place and that hint at a base, with a weight. A chunk whose total reaches
// bases.minScore is reported as a possible base.
const BASE_BLOCK_WEIGHTS = {
  chest: 1, trapped_chest: 1, barrel: 1, ender_chest: 2, hopper: 1, dropper: 1, dispenser: 1,
  furnace: 1, blast_furnace: 1, smoker: 1, brewing_stand: 1, enchanting_table: 2, anvil: 1, beacon: 5,
  crafter: 1, lectern: 1, jukebox: 1, conduit: 3, respawn_anchor: 2, lodestone: 2, decorated_pot: 0,
};
const isShulker = (n) => n === 'shulker_box' || n.endsWith('_shulker_box');
const isBed = (n) => n.endsWith('_bed');
const isSign = (n) => n.endsWith('_sign') || n.endsWith('_hanging_sign') || n.endsWith('wall_sign');
const isBanner = (n) => n.endsWith('_banner');
function baseWeight(name) {
  if (isShulker(name)) return 3;
  if (isBed(name)) return 2;
  if (isSign(name) || isBanner(name)) return 1;
  return BASE_BLOCK_WEIGHTS[name] || 0;
}

function createNames(registry) {
  const blockCache = new Map();
  const fluidCache = new Map();
  const blocks = registry.blocksByStateId || {};
  let stateCount = 0;
  for (const b of Object.values(registry.blocks || {})) stateCount = Math.max(stateCount, (b.maxStateId || 0) + 1);
  const SOURCE_ALWAYS = new Set(['bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass']);
  function block(id) {
    let n = blockCache.get(id);
    if (n === undefined) { const b = blocks[id]; n = b ? b.name : 'unknown'; blockCache.set(id, n); }
    return n;
  }
  function fluid(id) {
    let f = fluidCache.get(id);
    if (f !== undefined) return f;
    const b = blocks[id];
    f = 'none';
    if (b) {
      if (b.name === 'water' || b.name === 'lava') f = id === b.minStateId ? 'source' : 'flowing'; // level 0 = source
      else if (SOURCE_ALWAYS.has(b.name)) f = 'source';
      else if (b.states && b.states.some((s) => s.name === 'waterlogged')) {
        // waterlogged is a boolean property; work out its value for this state id
        try {
          let rest = id - b.minStateId;
          const props = {};
          for (let i = b.states.length - 1; i >= 0; i--) {
            const st = b.states[i];
            const n = st.num_values || (st.values ? st.values.length : 2);
            props[st.name] = rest % n; rest = Math.floor(rest / n);
          }
          if (props.waterlogged === 0) f = 'source'; // boolean values are listed [true, false]
        } catch (e) { /* not important */ }
      }
    }
    fluidCache.set(id, f);
    return f;
  }
  function biome(id) {
    const b = registry.biomes && registry.biomes[id];
    return b ? String(b.name || '').replace('minecraft:', '') : '';
  }
  return { block, biome, fluid, stateCount };
}

/**
 * @param {object} o { dataDir, serverName, options (detection options), bases: { minScore }, log, onBase(base) }
 */
function createDetector(o) {
  const log = o.log || (() => {});
  const perDim = new Map(); // dimension -> tracker
  const loaded = new Set(); // "dim:x,z" chunks the server has us holding right now
  const baseChunks = new Map(); // "dim:x,z" -> base info
  const listeners = [];
  let bot = null;
  let names = null;
  let fmt = null;
  const minScore = (o.bases && o.bases.minScore) || 8;
  const dataRoot = path.join(o.dataDir || './data', sanitize(o.serverName || 'server'));
  const resolveFile = (f, dflt) => (f ? path.resolve(f) : path.join(dataRoot, dflt));
  // every chunk a base was found in, saved to disk and loaded again on the next start
  const store = o.saveBases === false ? null : createBaseStore({
    file: resolveFile(o.bases && o.bases.savedChunksFile, 'base-chunks.json'),
    logFile: resolveFile(o.bases && o.bases.findingsLog, 'findings.log'),
  });
  const chunkDir = resolveFile(o.bases && o.bases.chunkDataDir, 'base-chunk-data');
  const saveData = !(o.bases && o.bases.saveChunkData === false);
  let finder = null; // created once the registry is known (attach)

  function sanitize(s) { return String(s).replace(/[^a-z0-9._-]/gi, '_'); }
  function dim() { return normDimension(bot && bot.game && bot.game.dimension); }
  function dimDir(d) { return path.join(dataRoot, d); }

  function tracker(d) {
    let t = perDim.get(d);
    if (t) return t;
    t = createChunkTracker(o.options || {});
    // load what earlier runs saved, like the original's "Load Saved Chunk Data"
    for (const [type, file] of Object.entries(SAVE_FILES)) {
      const f = path.join(dimDir(d), file);
      try {
        const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
        const list = [];
        for (const line of lines) {
          const m = /^\s*\[?\s*(-?\d+)\s*,\s*(-?\d+)\s*\]?\s*$/.exec(line);
          if (m) list.push({ x: Number(m[1]), z: Number(m[2]), type });
        }
        t.load(list);
      } catch (e) { /* no file yet */ }
    }
    t.onRecord((ev) => {
      if (o.save !== false) {
        try {
          fs.mkdirSync(dimDir(d), { recursive: true });
          fs.appendFileSync(path.join(dimDir(d), SAVE_FILES[ev.type]), `[${ev.x}, ${ev.z}]\n`);
        } catch (e) { /* disk errors are not fatal */ }
      }
      for (const l of listeners) { try { l({ ...ev, dimension: d }); } catch (e) { /* ignore */ } }
    });
    perDim.set(d, t);
    return t;
  }

  function onMapChunk(packet) {
    if (!names) return;
    const d = dim();
    const k = `${d}:${packet.x},${packet.z}`;
    if (loaded.has(k)) return; // the original only looks at chunks that were not loaded yet
    loaded.add(k);
    let sections;
    try {
      const height = (bot.game && bot.game.height) || (d === 'overworld' ? 384 : 256);
      sections = readSections(packet.chunkData, { ...fmt, sectionCount: Math.ceil(height / 16) });
    } catch (e) {
      log(`could not read chunk ${packet.x},${packet.z}: ${e.message}`, 'debug');
      return;
    }
    try { tracker(d).onChunk(packet.x, packet.z, sections, d, names); } catch (e) { log(`detection failed for ${packet.x},${packet.z}: ${e.message}`, 'debug'); }
    try { checkBase(packet, sections, d); } catch (e) { log(`base check failed for ${packet.x},${packet.z}: ${e.message}`, 'debug'); }
  }

  function minYFor(d) { return (bot.game && typeof bot.game.minY === 'number') ? bot.game.minY : (d === 'overworld' ? -64 : 0); }

  // Looks for signs of a base in this chunk: lots of storage (bases.minScore) and the BaseFinder checks (baseFinder.*).
  function checkBase(packet, sections, d) {
    const k = `${d}:${packet.x},${packet.z}`;
    const minY = minYFor(d);
    const storage = storageScore(packet, sections, minY);
    const reasons = finder ? finder.scan(sections, { minY, dimension: d, chunkX: packet.x, chunkZ: packet.z }) : [];
    const storageHit = storage.score >= minScore;
    if (!storageHit && reasons.length === 0) return;
    const counts = storageHit ? { ...storage.counts } : {};
    const all = [];
    if (storageHit) all.push({ finder: 'storage', label: Object.entries(storage.counts).map(([n, v]) => `${v} ${n}`).join(', '), count: storage.score });
    for (const r of reasons) { counts[`${r.finder}: ${r.label}`] = r.count; all.push(r); }
    const first = reasons[0];
    const info = {
      dimension: d, chunkX: packet.x, chunkZ: packet.z, x: first ? first.x : packet.x * 16 + 8, z: first ? first.z : packet.z * 16 + 8,
      y: first ? first.y : null, score: storageHit ? storage.score : 0, counts, reasons: all, at: new Date().toISOString(),
    };
    const known = baseChunks.has(k);
    baseChunks.set(k, info);
    const fresh = store ? store.add(info) : !known;
    if (saveData) {
      // the actual chunk, only for flagged chunks; skipped when its file already exists
      const height = (bot.game && bot.game.height) || (d === 'overworld' ? 384 : 256);
      saveChunk(chunkDir, { dimension: d, chunkX: packet.x, chunkZ: packet.z, minY, height, mcVersion: bot.registry && bot.registry.version && bot.registry.version.minecraftVersion, format: fmt, chunkData: packet.chunkData, blockEntities: packet.blockEntities, reasons: all, at: info.at });
    }
    if (known || !fresh) return; // already reported (this run, or an earlier one)
    try { if (o.onBase) o.onBase(info); } catch (e) { /* ignore */ }
  }

  function storageScore(packet, sections, minY) {
    if (!Array.isArray(packet.blockEntities) || packet.blockEntities.length === 0) return { score: 0, counts: {} };
    let score = 0;
    const counts = {};
    for (const be of packet.blockEntities) {
      const lx = be.x & 15, lz = be.z & 15, y = be.y;
      const si = (y - minY) >> 4;
      const s = sections[si];
      if (!s) continue;
      const name = names.block(s.blocks.values[blockIndex(lx, (y - minY) & 15, lz)]);
      const w = baseWeight(name);
      if (!w) continue;
      score += w;
      const label = isShulker(name) ? 'shulker_box' : isBed(name) ? 'bed' : isSign(name) ? 'sign' : isBanner(name) ? 'banner' : name;
      counts[label] = (counts[label] || 0) + 1;
    }
    return { score, counts };
  }

  function onUnload(packet) {
    loaded.delete(`${dim()}:${packet.chunkX},${packet.chunkZ}`);
  }

  function getState(x, y, z) {
    try {
      const Vec3 = require('vec3').Vec3;
      return bot.world.getBlockStateId(new Vec3(x, y, z));
    } catch (e) { return null; }
  }

  function onBlockChange(packet) {
    if (!names || !packet.location) return;
    const { x, y, z } = packet.location;
    tracker(dim()).onBlockUpdate(x, y, z, packet.type, names, getState, false);
  }

  function onMultiBlockChange(packet) {
    if (!names || !packet.chunkCoordinates || !Array.isArray(packet.records)) return;
    const c = packet.chunkCoordinates;
    const t = tracker(dim());
    for (const rec of packet.records) {
      // record = stateId << 12 | (x << 8 | z << 4 | y)
      const r = BigInt.asUintN(64, BigInt(rec));
      const stateId = Number(r >> 12n);
      const lx = Number((r >> 8n) & 15n), lz = Number((r >> 4n) & 15n), ly = Number(r & 15n);
      t.onBlockUpdate(c.x * 16 + lx, c.y * 16 + ly, c.z * 16 + lz, stateId, names, getState, true);
    }
  }

  function clearLoaded() { loaded.clear(); }

  function attach(b) {
    bot = b;
    loaded.clear();
    const setup = () => {
      names = createNames(bot.registry);
      finder = createBaseFinder(o.baseFinder, names);
      fmt = formatFor(bot.registry.version);
    };
    if (bot.registry) setup();
    bot.once('login', setup);
    bot._client.on('map_chunk', onMapChunk);
    bot._client.on('unload_chunk', onUnload);
    bot._client.on('block_change', onBlockChange);
    bot._client.on('multi_block_change', onMultiBlockChange);
    bot._client.on('respawn', clearLoaded); // dimension change or death: the client drops every chunk
    bot._client.on('start_configuration', clearLoaded);
    bot.on('end', clearLoaded);
  }

  return {
    attach,
    tracker: () => tracker(dim()),
    trackerFor: tracker,
    dimension: dim,
    onRecord(fn) { listeners.push(fn); },
    bases: () => (store ? store.all() : [...baseChunks.values()]),
    baseFile: store ? store.file : null,
    chunkDataDir: saveData ? chunkDir : null,
    dataRoot,
  };
}

module.exports = { createDetector, createNames, baseWeight };
