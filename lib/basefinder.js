'use strict';
// Base / build finder: a port of the block-based finders of Trouser Streak's BaseFinder module (etianl/Trouser-Streak).
// It looks at the blocks of ONE freshly loaded chunk (already decoded by chunk-reader.js) and says why that chunk looks
// like something a player built:
//   portal        a nether portal block (an open portal)
//   bubble        bubble columns (water elevators)
//   sky           player blocks higher than terrain can naturally reach (Overworld, above `skyY`)
//   bedrock       bedrock where the world can not generate it (Overworld above the floor, Nether between floor and roof)
//   spawner       a mob spawner with none of the blocks of the structure it would naturally be in (dungeon, mineshaft...)
//   netherRoof    player blocks on top of the Nether roof (Y 128 and up)
//   list1..list7  "unusual block" lists: a chunk with at least `min` blocks from a list is flagged
// The entity based finders of the original (item frames, villagers, boats, ...) are NOT ported: the bot only sees
// chunk data here, not entities. Everything is configurable under `baseFinder` in config.json.

// Blocks that mean nothing for the sky/roof finders (the original skips these too), plus things peaks are made of.
const COMMON_NATURAL = new Set(['air', 'cave_air', 'void_air', 'stone', 'deepslate', 'dirt', 'grass_block', 'water', 'sand', 'gravel', 'bedrock', 'netherrack', 'lava']);
const SKY_NATURAL = new Set([...COMMON_NATURAL, 'snow', 'snow_block', 'powder_snow', 'ice', 'packed_ice', 'blue_ice', 'calcite', 'tuff', 'granite', 'andesite', 'diorite', 'dripstone_block', 'coarse_dirt', 'podzol', 'moss_block', 'cobblestone', 'mossy_cobblestone']);
const ROOF_NATURAL = new Set([...COMMON_NATURAL, 'red_mushroom', 'brown_mushroom']);
// Blocks that come with a natural spawner (original: dungeon, mineshaft, stronghold, ancient city... / fortress, bastion).
const SPAWNER_COMPANIONS = {
  overworld: ['mossy_cobblestone', 'cobweb', 'stone_brick_stairs', 'budding_amethyst'],
  the_nether: ['nether_brick_fence', 'chain', 'iron_chain'],
};

const W = (prefix, pieces) => pieces.split(' ').map((p) => `${prefix}_${p}`);
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped'];
const COPPERS = ['copper_block', 'cut_copper', 'cut_copper_slab', 'cut_copper_stairs', 'copper_bulb', 'chiseled_copper', 'copper_door', 'copper_grate', 'copper_trapdoor', 'copper_bars', 'copper_chain', 'copper_lantern', 'copper_chest', 'lightning_rod'];
const oxidised = (stages) => COPPERS.flatMap((c) => stages.flatMap((s) => [s === '' ? c : `${s}_${c}`, s === '' ? `waxed_${c}` : `waxed_${s}_${c}`]));

// Default lists, like the original's "Block List #1..#7". Names that do not exist in this Minecraft version are ignored.
const DEFAULT_LISTS = {
  1: { min: 1, blocks: [
    'crafter', 'spruce_sapling', 'birch_sapling', 'bamboo_sapling', 'chiseled_bookshelf',
    ...W('cherry', 'button door fence_gate planks pressure_plate stairs wood trapdoor slab sign wall_sign hanging_sign wall_hanging_sign'),
    ...W('mangrove', 'planks button door fence fence_gate stairs slab trapdoor sign wall_sign hanging_sign wall_hanging_sign'),
    ...W('bamboo', 'block button door fence_gate mosaic mosaic_slab mosaic_stairs planks pressure_plate slab stairs trapdoor'),
    'birch_door', 'birch_fence_gate', 'birch_button', 'acacia_button', 'dark_oak_button', 'polished_blackstone_button', 'spruce_button',
    ...COLORS.filter((c) => c !== 'white' && c !== 'red').flatMap((c) => [`${c}_concrete`]),
    ...COLORS.map((c) => `${c}_concrete_powder`),
    'purple_terracotta', 'magenta_terracotta', 'pink_terracotta',
    'magenta_glazed_terracotta', 'pink_glazed_terracotta', 'gray_glazed_terracotta', 'blue_glazed_terracotta', 'brown_glazed_terracotta', 'green_glazed_terracotta',
    ...oxidised(['', 'exposed', 'weathered', 'oxidized']),
    'soul_torch', 'soul_wall_torch', 'wither_rose', 'potted_wither_rose', 'potted_azalea', 'potted_fern', 'potted_mangrove_propagule',
    'potted_cherry_sapling', 'potted_acacia_sapling', 'potted_oak_sapling', 'potted_warped_fungus', 'potted_warped_roots', 'potted_crimson_fungus', 'potted_crimson_roots',
    'cake', 'candle_cake', ...COLORS.map((c) => `${c}_candle_cake`), ...COLORS.map((c) => `${c}_candle`),
    'smooth_red_sandstone', 'chiseled_red_sandstone', 'cut_red_sandstone', 'smooth_red_sandstone_slab', 'smooth_red_sandstone_stairs', 'cut_red_sandstone_slab', 'red_sandstone_slab', 'red_sandstone_stairs', 'red_sandstone_wall',
    'andesite_stairs', 'andesite_slab', 'andesite_wall', 'polished_andesite_slab', 'polished_andesite_stairs', 'polished_granite_slab', 'polished_granite_stairs', 'polished_diorite_slab', 'polished_diorite_stairs',
    'tuff_slab', 'tuff_stairs', 'tuff_wall', 'tuff_brick_slab', 'tuff_brick_stairs', 'tuff_brick_wall',
    'cracked_nether_bricks', 'chiseled_nether_bricks', 'red_nether_bricks', 'nether_brick_slab', 'nether_brick_wall', 'red_nether_brick_slab', 'red_nether_brick_stairs', 'red_nether_brick_wall',
    ...['orange', 'light_blue', 'yellow', 'lime', 'pink', 'cyan', 'purple', 'blue', 'green', 'red'].map((c) => `${c}_stained_glass`),
    ...W('crimson', 'pressure_plate button door fence fence_gate planks sign wall_sign slab stairs trapdoor hanging_sign wall_hanging_sign'),
    ...W('warped', 'pressure_plate button door fence fence_gate planks sign wall_sign slab stairs trapdoor hanging_sign wall_hanging_sign'),
    ...['oak', 'spruce', 'acacia', 'birch', 'dark_oak', 'jungle'].flatMap((w) => [`${w}_sign`, `${w}_wall_sign`, `${w}_hanging_sign`, `${w}_wall_hanging_sign`]),
    'scaffolding', 'slime_block', 'sponge', 'tinted_glass',
    'chiseled_quartz_block', 'quartz_pillar', 'quartz_bricks', 'quartz_stairs', 'ochre_froglight', 'pearlescent_froglight', 'verdant_froglight', 'petrified_oak_slab',
    'stripped_bamboo_block', 'stripped_cherry_log', 'stripped_cherry_wood', 'stripped_acacia_wood', 'birch_wood', 'stripped_birch_log', 'stripped_birch_wood',
    'crimson_hyphae', 'stripped_crimson_hyphae', 'stripped_crimson_stem', 'dark_oak_wood', 'stripped_dark_oak_log', 'stripped_dark_oak_wood',
    'stripped_jungle_log', 'stripped_jungle_wood', 'stripped_mangrove_log', 'stripped_mangrove_wood', 'warped_hyphae', 'stripped_warped_hyphae', 'stripped_warped_stem',
    'shulker_box', ...COLORS.map((c) => `${c}_shulker_box`),
    'lava_cauldron', 'powder_snow_cauldron', 'activator_rail', 'beacon', 'beehive', 'repeating_command_block', 'command_block', 'chain_command_block',
    'emerald_block', 'iron_block', 'netherite_block', 'raw_gold_block', 'conduit', 'daylight_detector', 'detector_rail', 'dried_kelp_block', 'dropper', 'enchanting_table',
    'piglin_head', 'piglin_wall_head', 'creeper_head', 'creeper_wall_head', 'dragon_head', 'dragon_wall_head', 'player_head', 'player_wall_head', 'zombie_head', 'zombie_wall_head',
    'skeleton_wall_skull', 'wither_skeleton_skull', 'wither_skeleton_wall_skull', 'heavy_core',
    'honey_block', 'honeycomb_block', 'jukebox', 'lodestone', 'observer', 'powered_rail', 'heavy_weighted_pressure_plate', 'light_weighted_pressure_plate',
    'polished_blackstone_pressure_plate', 'birch_pressure_plate', 'jungle_pressure_plate', 'dark_oak_pressure_plate', 'mangrove_pressure_plate', 'crimson_pressure_plate', 'warped_pressure_plate',
    'respawn_anchor', 'calibrated_sculk_sensor', 'sniffer_egg',
    'resin_bricks', 'resin_brick_slab', 'resin_brick_wall', 'resin_brick_stairs', 'chiseled_resin_bricks', 'potted_closed_eyeblossom', 'potted_open_eyeblossom', 'potted_pale_oak_sapling',
    ...W('pale_oak', 'sapling button door fence_gate planks pressure_plate hanging_sign sign wall_sign wall_hanging_sign slab stairs trapdoor wood'), 'stripped_pale_oak_wood',
    'copper_golem_statue', 'waxed_copper_golem_statue', 'copper_torch', 'copper_wall_torch',
    ...WOODS.map((w) => `${w}_shelf`),
    ...COLORS.filter((c) => c !== 'white').map((c) => `${c}_wool_stairs`), ...COLORS.map((c) => `${c}_wool_slab`),
  ] },
  2: { min: 6, blocks: ['spruce_wall_sign', 'polished_diorite', 'note_block', 'mangrove_wood', 'weathered_copper'] },
  3: { min: 4, blocks: ['crafting_table', 'brewing_stand', 'ender_chest', 'smooth_quartz', 'redstone_block', 'diamond_block', 'brown_stained_glass'] },
  4: { min: 2, blocks: ['oak_wall_sign', 'trapped_chest', 'iron_trapdoor', 'lapis_block'] },
  5: { min: 12, blocks: ['quartz_block', 'furnace', ...COLORS.map((c) => `${c}_bed`)] },
  6: { min: 12, blocks: ['redstone_torch', 'hopper'] },
  7: { min: 1, blocks: [] }, // your own list: put block names in baseFinder.lists["7"].blocks
};

const DEFAULTS = {
  enabled: true,
  portals: true, portalMin: 1,
  bubbleColumns: true, bubbleMin: 3,
  skyBuild: true, skyY: 260, skyMin: 3,
  bedrock: true, bedrockOffset: 4, bedrockMin: 1,
  spawners: true,
  netherRoof: true, roofMin: 3,
  lists: {},
};

function resolveOptions(user) {
  const o = { ...DEFAULTS, ...(user || {}) };
  const lists = {};
  for (const n of Object.keys(DEFAULT_LISTS)) {
    const u = (o.lists && (o.lists[n] || o.lists[`list${n}`])) || {};
    lists[n] = {
      enabled: u.enabled !== undefined ? !!u.enabled : n !== '7',
      min: Number.isFinite(u.min) ? u.min : DEFAULT_LISTS[n].min,
      blocks: Array.isArray(u.blocks) ? u.blocks : DEFAULT_LISTS[n].blocks,
    };
  }
  o.lists = lists;
  return o;
}

/**
 * @param {object} userOptions  config.baseFinder
 * @param {{block:(id:number)=>string}} names  state id -> block name (detector.createNames)
 */
function createBaseFinder(userOptions, names) {
  const o = resolveOptions(userOptions);
  const listOf = new Map(); // block name -> [list numbers]
  for (const [n, l] of Object.entries(o.lists)) {
    if (!l.enabled) continue;
    for (const b of l.blocks) { const k = String(b).replace(/^minecraft:/, ''); if (!listOf.has(k)) listOf.set(k, []); listOf.get(k).push(n); }
  }
  const companions = new Map(); // dimension -> Set of names
  for (const [d, arr] of Object.entries(SPAWNER_COMPANIONS)) companions.set(d, new Set(arr));
  const infoCache = new Map();
  function info(id) {
    let i = infoCache.get(id);
    if (i) return i;
    const name = names.block(id);
    i = {
      name,
      portal: o.portals && name === 'nether_portal',
      bubble: o.bubbleColumns && name === 'bubble_column',
      bedrock: o.bedrock && name === 'bedrock',
      spawner: o.spawners && name === 'spawner',
      lists: listOf.get(name) || null,
      skyBlock: o.skyBuild && !SKY_NATURAL.has(name),
      roofBlock: o.netherRoof && !ROOF_NATURAL.has(name),
      companion: o.spawners && (SPAWNER_COMPANIONS.overworld.includes(name) || SPAWNER_COMPANIONS.the_nether.includes(name)),
    };
    i.tagged = !!(i.portal || i.bubble || i.bedrock || i.spawner || i.lists || i.companion);
    infoCache.set(id, i);
    return i;
  }

  /**
   * @param sections  from readSections
   * @param ctx {minY, dimension: 'overworld'|'the_nether'|'the_end', chunkX, chunkZ}
   * @returns {Array<{finder:string, label:string, count:number, x:number, y:number, z:number}>}
   */
  function scan(sections, ctx) {
    if (!o.enabled) return [];
    const { minY, dimension: dim, chunkX, chunkZ } = ctx;
    const acc = new Map(); // key -> {finder,label,count,x,y,z}
    const bump = (finder, label, lx, y, lz) => {
      const k = `${finder}|${label}`;
      let a = acc.get(k);
      if (!a) { a = { finder, label, count: 0, x: chunkX * 16 + lx, y, z: chunkZ * 16 + lz }; acc.set(k, a); }
      a.count++;
    };
    let spawners = 0, spawnerAt = null, naturalCompanion = false;
    for (let si = 0; si < sections.length; si++) {
      const s = sections[si];
      if (!s || !s.blocks) continue;
      const y0 = minY + si * 16;
      const skyRange = dim === 'overworld' && o.skyBuild && y0 + 15 > o.skyY;
      const roofRange = dim === 'the_nether' && o.netherRoof && y0 + 15 >= 128;
      const palette = s.blocks.palette;
      if (palette) {
        let any = false;
        for (const id of palette) {
          const i = info(id);
          if (i.tagged || (skyRange && i.skyBlock) || (roofRange && i.roofBlock)) { any = true; break; }
        }
        if (!any) continue;
      }
      const values = s.blocks.values;
      for (let idx = 0; idx < 4096; idx++) {
        const id = values[idx];
        const i = info(id);
        const lx = idx & 15, lz = (idx >> 4) & 15, y = y0 + (idx >> 8);
        if (!i.tagged && !(skyRange && i.skyBlock) && !(roofRange && i.roofBlock)) continue;
        if (i.portal) bump('portal', 'nether_portal', lx, y, lz);
        if (i.bubble) bump('bubble', 'bubble_column', lx, y, lz);
        if (i.bedrock) {
          if ((dim === 'overworld' && y > minY + o.bedrockOffset) || (dim === 'the_nether' && y > minY + o.bedrockOffset && (y < 123 || y > 127))) bump('bedrock', 'unnatural_bedrock', lx, y, lz);
        }
        if (i.spawner) { spawners++; if (!spawnerAt) spawnerAt = { lx, y, lz }; }
        if (i.companion) {
          const set = companions.get(dim);
          if (set && set.has(i.name)) naturalCompanion = true;
        }
        if (skyRange && i.skyBlock && y > o.skyY) bump('sky', 'sky_build', lx, y, lz);
        if (roofRange && i.roofBlock && y >= 128) bump('netherRoof', 'nether_roof_build', lx, y, lz);
        if (i.lists) for (const n of i.lists) bump(`list${n}`, i.name, lx, y, lz);
      }
    }
    const out = [];
    // lists are counted over the whole list, not per block name
    const listTotals = new Map();
    for (const a of acc.values()) {
      if (a.finder.startsWith('list')) {
        let t = listTotals.get(a.finder);
        if (!t) { t = { finder: a.finder, count: 0, parts: [], x: a.x, y: a.y, z: a.z }; listTotals.set(a.finder, t); }
        t.count += a.count; t.parts.push(`${a.count} ${a.label}`);
      }
    }
    for (const t of listTotals.values()) {
      const need = o.lists[t.finder.slice(4)].min;
      if (t.count >= need) out.push({ finder: t.finder, label: t.parts.join(', '), count: t.count, x: t.x, y: t.y, z: t.z });
    }
    const MIN = { portal: o.portalMin, bubble: o.bubbleMin, bedrock: o.bedrockMin, sky: o.skyMin, netherRoof: o.roofMin };
    for (const a of acc.values()) {
      if (a.finder.startsWith('list')) continue;
      if (a.count >= (MIN[a.finder] || 1)) out.push(a);
    }
    if (spawners > 0 && !naturalCompanion && (dim === 'overworld' || dim === 'the_nether' || dim === 'the_end')) {
      out.push({ finder: 'spawner', label: 'unnatural_spawner', count: spawners, x: chunkX * 16 + spawnerAt.lx, y: spawnerAt.y, z: chunkZ * 16 + spawnerAt.lz });
    }
    return out;
  }

  return { scan, options: o };
}

module.exports = { createBaseFinder, resolveOptions, DEFAULTS, DEFAULT_LISTS };
