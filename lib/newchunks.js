'use strict';
// New chunk / old chunk detection, ported from Trouser Streak's NewerNewChunks module (a Meteor client addon by etianl,
// https://github.com/etianl/Trouser-Streak). The detection rules below follow the Java original step by step; only the
// Minecraft client classes were replaced with plain data from chunk-reader.js.
//
// Chunk types (same names as the original's save files):
//   new            generated just now by the server, so nobody has been here before        (NewChunkData.txt)
//   old            generated earlier, so a player loaded it before                          (OldChunkData.txt)
//   beingUpdated   old chunk that has not been visited since an old version (<=1.17)        (BeingUpdatedChunkData.txt)
//   oldGeneration  generated in an old Minecraft version (pre 1.17 overworld, pre 1.16
//                  nether, pre 1.13 end)                                                    (OldGenerationChunkData.txt)
//   blockUpdate    a block update was seen there (weak signal, may be old)                  (BlockExploitChunkData.txt)
//
// How the palette trick works, in short: when the server generates a chunk it builds every section's palette in a fixed
// order while placing blocks (air first, then stone, water...), and in the End the biome palette starts with "plains"
// (the default the container was created with). A chunk the server loaded from disk was re-serialised, so its palettes
// come out in a different order and the leftover "plains" is gone. So the palette order tells new from old.

const ORE_BLOCKS = new Set([
  'coal_ore', 'deepslate_coal_ore', 'copper_ore', 'deepslate_copper_ore', 'iron_ore', 'deepslate_iron_ore',
  'gold_ore', 'deepslate_gold_ore', 'lapis_ore', 'deepslate_lapis_ore', 'diamond_ore', 'deepslate_diamond_ore',
  'redstone_ore', 'deepslate_redstone_ore', 'emerald_ore', 'deepslate_emerald_ore',
]);
const DEEPSLATE_BLOCKS = new Set([
  'deepslate', 'deepslate_copper_ore', 'deepslate_iron_ore', 'deepslate_coal_ore', 'deepslate_redstone_ore',
  'deepslate_emerald_ore', 'deepslate_gold_ore', 'deepslate_lapis_ore', 'deepslate_diamond_ore',
]);
const NEW_OVERWORLD_BLOCKS = new Set([
  'deepslate', 'amethyst_block', 'budding_amethyst', 'azalea', 'flowering_azalea', 'big_dripleaf', 'big_dripleaf_stem',
  'small_dripleaf', 'cave_vines', 'cave_vines_plant', 'spore_blossom', 'copper_ore', 'deepslate_copper_ore',
  'deepslate_iron_ore', 'deepslate_coal_ore', 'deepslate_redstone_ore', 'deepslate_emerald_ore', 'deepslate_gold_ore',
  'deepslate_lapis_ore', 'deepslate_diamond_ore', 'glow_lichen', 'raw_copper_block', 'raw_iron_block', 'dripstone_block',
  'moss_block', 'moss_carpet', 'pointed_dripstone', 'smooth_basalt', 'tuff', 'calcite', 'hanging_roots', 'rooted_dirt',
  'azalea_leaves', 'flowering_azalea_leaves', 'powder_snow',
]);
const NEW_NETHER_BLOCKS = new Set([
  'ancient_debris', 'basalt', 'blackstone', 'gilded_blackstone', 'polished_blackstone_bricks', 'crimson_stem',
  'crimson_nylium', 'nether_gold_ore', 'warped_nylium', 'warped_stem', 'twisting_vines', 'weeping_vines', 'bone_block',
  'chain', 'iron_chain', 'obsidian', 'crying_obsidian', 'soul_soil', 'soul_fire',
]);

const TYPES = ['new', 'old', 'beingUpdated', 'oldGeneration', 'blockUpdate'];
const SAVE_FILES = {
  new: 'NewChunkData.txt',
  old: 'OldChunkData.txt',
  beingUpdated: 'BeingUpdatedChunkData.txt',
  oldGeneration: 'OldGenerationChunkData.txt',
  blockUpdate: 'BlockExploitChunkData.txt',
};

const DEFAULT_OPTIONS = {
  paletteExploit: true,          // PaletteExploit
  beingUpdatedDetector: true,    // "Detection for chunks that haven't been explored since <=1.17"
  overworldOldChunksDetector: true,
  netherOldChunksDetector: true,
  endOldChunksDetector: true,
  liquidExploit: false,          // LiquidExploit (off by default, like the original)
  blockUpdateExploit: false,     // BlockUpdateExploit (off by default, like the original)
};

/** 'overworld' | 'the_nether' | 'the_end' from whatever mineflayer reports (bot.game.dimension). */
function normDimension(d) {
  const s = String(d || '').replace('minecraft:', '').toLowerCase();
  if (s.includes('end')) return 'the_end';
  if (s.includes('nether')) return 'the_nether';
  return 'overworld';
}

/**
 * Classify one freshly loaded chunk. A direct port of NewerNewChunks.onReadPacket's ClientboundLevelChunkWithLightPacket
 * branch (everything up to the liquid scan).
 *
 * @param {Array} sections        from chunk-reader.readSections
 * @param {string} dimension      'overworld' | 'the_nether' | 'the_end'
 * @param {object} names          { block(stateId) -> name, biome(id) -> name, stateCount }
 * @param {object} [options]      DEFAULT_OPTIONS overrides
 * @returns {'new'|'old'|'beingUpdated'|'oldGeneration'|null}  null = no verdict (the original records nothing either)
 */
function classifyChunk(sections, dimension, names, options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const END = dimension === 'the_end';
  const NETHER = dimension === 'the_nether';
  const OVERWORLD = !END && !NETHER;
  const blockName = (id) => names.block(id);
  const biomeName = (id) => String(names.biome(id) || '').replace('minecraft:', '');
  const hasOnlyAir = (s) => s.blockCount === 0;

  let isNewChunk = false;
  let isOldGeneration = false;
  let chunkIsBeingUpdated = false;
  let foundAnyOre = false;
  let isNewOverworldGeneration = false;
  let isNewNetherGeneration = false;
  const notEmpty = sections.some((s) => !hasOnlyAir(s));

  // Pre 1.17 overworld: ores but none of the 1.17+ blocks (deepslate, amethyst...) above the old bottom
  if (o.overworldOldChunksDetector && OVERWORLD && notEmpty) {
    const n = Math.min(sections.length, 17);
    for (let i = 0; i < n; i++) {
      const s = sections[i];
      if (hasOnlyAir(s)) continue;
      const v = s.blocks.values;
      for (let idx = 0; idx < 4096; idx++) {
        const name = blockName(v[idx]);
        if (!foundAnyOre && ORE_BLOCKS.has(name)) foundAnyOre = true; // prevents false flags in flat worlds
        const y = idx >> 8;
        if (((y >= 5 && i === 4) || i > 4) && !isNewOverworldGeneration && (NEW_OVERWORLD_BLOCKS.has(name) || DEEPSLATE_BLOCKS.has(name))) {
          isNewOverworldGeneration = true;
        }
      }
    }
    if (foundAnyOre && !isNewOverworldGeneration) isOldGeneration = true;
  }

  // Pre 1.16 nether: none of the nether update blocks in the bottom 8 sections
  if (o.netherOldChunksDetector && NETHER && notEmpty) {
    for (let i = 0; i < Math.min(8, sections.length); i++) {
      const s = sections[i];
      if (hasOnlyAir(s)) continue;
      const v = s.blocks.values;
      for (let idx = 0; idx < 4096 && !isNewNetherGeneration; idx++) {
        if (NEW_NETHER_BLOCKS.has(blockName(v[idx]))) isNewNetherGeneration = true;
      }
    }
    if (!isOldGeneration && !isNewNetherGeneration) isOldGeneration = true;
  }

  // Pre 1.13 end: the bottom section's biome palette still holds the old single "the_end" biome
  if (o.endOldChunksDetector && END && notEmpty && sections[0]) {
    for (const id of paletteOf(sections[0].biomes)) {
      if (biomeName(id) === 'the_end') { isOldGeneration = true; break; }
    }
  }

  if (!o.paletteExploit) return null;

  let firstchunkappearsnew = false;
  let loops = 0;
  let newChunkQuantifier = 0;
  let oldChunkQuantifier = 0;
  const finish = () => {
    if (loops <= 0) return;
    if (o.beingUpdatedDetector && (NETHER || END)) {
      if ((oldChunkQuantifier / loops) * 100 >= 25) chunkIsBeingUpdated = true;
    } else if (OVERWORLD) {
      if ((newChunkQuantifier / loops) * 100 >= 51) isNewChunk = true;
    }
  };
  try {
    for (const section of sections) {
      let isNewSection = 0;
      let isBeingUpdatedSection = 0;
      if (!hasOnlyAir(section)) {
        const c = section.blocks;
        const palette = c.kind === 'direct' ? globalPalette(names.stateCount) : c.palette;
        const blockPaletteLength = palette.length;

        // HashMapPalette (5-8 bits): more palette entries than distinct blocks = a palette built while generating
        if (c.kind === 'indirect' && c.bits >= 5) {
          const bstates = new Set(c.values);
          let bstatesSize = bstates.size;
          if (bstatesSize <= 1) bstatesSize = blockPaletteLength;
          if (bstatesSize < blockPaletteLength) isNewSection = 2;
        }

        for (let i2 = 0; i2 < blockPaletteLength; i2++) {
          const b = blockName(palette[i2]);
          if (i2 === 0 && loops === 0 && b === 'air' && !END) firstchunkappearsnew = true;
          if (i2 === 0 && b === 'air' && OVERWORLD) isNewSection++;
          if (i2 === 1 && (b === 'water' || b === 'stone' || b === 'grass_block' || b === 'snow_block') && OVERWORLD) isNewSection++;
          if (i2 === 2 && (b === 'snow_block' || b === 'dirt' || b === 'powder_snow') && OVERWORLD) isNewSection++;
          if (loops === 4 && b === 'bedrock' && OVERWORLD) {
            if (!chunkIsBeingUpdated && o.beingUpdatedDetector) chunkIsBeingUpdated = true;
          }
          if (b === 'air' && (NETHER || END)) isBeingUpdatedSection++;
        }
        if (isBeingUpdatedSection >= 2) oldChunkQuantifier++;
        if (isNewSection >= 2) newChunkQuantifier++;
      }
      if (END) {
        const bp = paletteOf(section.biomes);
        if (bp.length > 0 && biomeName(bp[0]) === 'plains') isNewChunk = true;
      }
      if (!hasOnlyAir(section)) loops++;
    }
    finish();
  } catch (e) {
    finish();
  }

  if (firstchunkappearsnew) isNewChunk = true;
  const bewlian = END ? isNewChunk : !isOldGeneration;
  if (isNewChunk && !chunkIsBeingUpdated && bewlian) return 'new';
  if (!isNewChunk && !chunkIsBeingUpdated && isOldGeneration) return 'oldGeneration';
  if (chunkIsBeingUpdated) return 'beingUpdated';
  if (!isNewChunk) return 'old';
  return null;
}

// The palette in wire order. A direct (global) palette has no list on the wire; the original then walks the whole
// global palette, so do the same (it is cached and very rare: >256 different blocks in one 16x16x16 section).
function paletteOf(container) {
  if (container.kind === 'direct') {
    // biomes: use the distinct ids actually present
    return [...new Set(container.values)];
  }
  return container.palette || [];
}
let cachedGlobal = null;
function globalPalette(n) {
  const size = Math.max(1, n || 1);
  if (!cachedGlobal || cachedGlobal.length !== size) cachedGlobal = Array.from({ length: size }, (_, i) => i);
  return cachedGlobal;
}

const SEARCH_DIRS = [[1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 0, 1], [0, 1, 0]]; // east, north, west, south, up

/**
 * The tracker: keeps the chunk sets, applies the "first verdict wins" rule of the original, and handles block update
 * packets (LiquidExploit / BlockUpdateExploit).
 *
 * names: { block(id) -> name, biome(id) -> name, fluid(id) -> 'none'|'source'|'flowing', stateCount }
 */
function createChunkTracker(options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const chunks = new Map(); // "x,z" -> type
  const listeners = [];
  const key = (x, z) => `${x},${z}`;

  function known(x, z) { return chunks.get(key(x, z)) || null; }

  function record(x, z, type, why) {
    const k = key(x, z);
    const before = chunks.get(k);
    if (before && !(before === 'blockUpdate' && type === 'new')) return false; // first verdict wins (the liquid exploit may upgrade a block-update chunk)
    chunks.set(k, type);
    for (const l of listeners) { try { l({ x, z, type, why }); } catch (e) { /* listener bugs must not stop detection */ } }
    return true;
  }

  /** A full chunk arrived (map_chunk) that was not loaded before. */
  function onChunk(x, z, sections, dimension, names) {
    if (known(x, z)) return known(x, z);
    const type = classifyChunk(sections, dimension, names, o);
    if (type) { record(x, z, type, 'palette'); return type; }
    if (o.liquidExploit) {
      for (const s of sections) {
        if (s.blockCount === 0) continue;
        for (let i = 0; i < 4096; i++) {
          if (names.fluid(s.blocks.values[i]) === 'flowing') { record(x, z, 'old', 'flowing liquid'); return 'old'; }
        }
      }
    }
    return null;
  }

  /**
   * A block update (block_change or one entry of multi_block_change).
   * getState(x, y, z) -> state id or null; fromMulti: true for multi_block_change entries
   */
  function onBlockUpdate(x, y, z, stateId, names, getState, fromMulti) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const k = known(cx, cz);
    if (!fromMulti && o.blockUpdateExploit && !k) record(cx, cz, 'blockUpdate', 'block update');
    if (!o.liquidExploit) return;
    if (names.fluid(stateId) !== 'flowing') return;
    const now = known(cx, cz);
    if (now && now !== 'blockUpdate') return;
    for (const [dx, dy, dz] of SEARCH_DIRS) {
      let id = null;
      try { id = getState(x + dx, y + dy, z + dz); } catch (e) { id = null; }
      if (id != null && names.fluid(id) === 'source') { record(cx, cz, 'new', 'liquid flowing from a source'); return; }
    }
  }

  return {
    onChunk, onBlockUpdate, known, record,
    onRecord(fn) { listeners.push(fn); },
    entries() { return chunks.entries(); },
    size() { return chunks.size; },
    clear() { chunks.clear(); },
    load(list) { for (const { x, z, type } of list) if (!chunks.has(key(x, z))) chunks.set(key(x, z), type); },
  };
}

module.exports = {
  classifyChunk, createChunkTracker, normDimension, TYPES, SAVE_FILES, DEFAULT_OPTIONS,
  ORE_BLOCKS, NEW_OVERWORLD_BLOCKS, NEW_NETHER_BLOCKS, DEEPSLATE_BLOCKS,
};
