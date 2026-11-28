'use strict';
// Elytra flight, taken from Mineflayer-Elytra-Mapper (lib/mapper.js, MIT, see LICENSE.elytra-mapper) and cut down to
// what a trail follower needs: take off, open the elytra, keep a firework boost going, hold a cruise altitude band,
// steer to a heading, recover from stalls, swap in a fresh elytra before one breaks.
//
// How it flies (same as the mapper, which was tested on 6b6t):
//   1. get airborne: jump (default) or walk off an edge,
//   2. bot.elytraFly() -> the real start_fall_flying packet; we also set entity.elytraFlying like a vanilla client does,
//   3. bot.fireworkRocketDuration = N while gliding -> prismarine-physics applies the vanilla firework boost
//      ("client" boost, no rocket used), or "rockets" mode really uses firework rockets from the inventory,
//   4. steer with the look direction only (yaw = heading, pitch = altitude control).
// mineflayer-elytrafly is NOT used: the mapper found its instant-fly sends the deploy from the ground, which 6b6t rejects.
const { checkLaunchPath } = require('./launch-check');
const { attachInfiniteElytra } = require('./infinite-elytra');

const DEFAULTS = {
  takeoff: 'jump',            // 'jump' (jump, open at the top of the jump, boost up) or 'walkoff' (walk off an edge, mapper style)
  boost: 'client',            // 'client' (mapper style, no rockets used) or 'rockets' (uses firework rockets from the inventory)
  cruiseSpeed: 20,            // blocks per second to cruise at (the boost is only topped up below this)
  cruise: {                   // altitude band per dimension [min, max]
    the_end: [280, 330],
    overworld: [360, 450],
    the_nether: [140, 200],
  },
  infiniteElytra: false,      // the mapper's infinite elytra trick (servers can patch it; falls back by itself)
  swapAtDurability: 12,       // put on a fresh elytra from the inventory when the worn one has this little durability left
  lowElytraCommand: '',       // sent once when the LAST elytra is about to break (e.g. "/home base"); empty = just warn
  maxLaunchFailures: 5,       // stop trying after this many failed take-offs in a row
};

// Tunables from the mapper (see its comments for the reasons behind each number).
const BOOST_TICKS = 25;
const BOOST_REFRESH_AT = 3;
const GOVERN_BOOST_TICKS = 8;
const PITCH_UP = 0.12;
const PITCH_LEVEL = 0.05;
const PITCH_DOWN = -0.15;
const STALL_SPEED = 0.25;
const PITCH_STALL_RECOVER = -0.35;
const TAKEOFF_PITCH = 0.6;      // jump take-off: climb away from the ground steeply under a full boost
const TAKEOFF_CLIMB = 20;       // blocks above the take-off point before normal steering takes over
const TAKEOFF_MAX_MS = 6000;
const LAUNCH_TIMEOUT_MS = 12000;
const MIN_LAUNCH_DROP = 30;
const DEPLOY_CONFIRM_MS = 6000;
const ROCKET_COOLDOWN_MS = 1200;

function createFlight(getBot, opts = {}, log = () => {}) {
  const o = { ...DEFAULTS, ...opts, cruise: { ...DEFAULTS.cruise, ...(opts.cruise || {}) } };
  let state = 'ground';          // ground | launch | deploy | takeoff | flying | falling | stopped
  let stateSince = Date.now();
  let launchAttemptAt = 0;
  let lastDeployAt = 0;
  let takeoffFrom = null;
  let launchFailures = 0;
  let lastError = null;
  let lastRocketAt = 0;
  let warnedLast = false;
  let ie = null;
  let heading = null;            // math angle (atan2(dz, dx)) to fly
  let dimension = 'the_end';

  const setState = (s) => { if (s !== state) { state = s; stateSince = Date.now(); } };
  const inState = (ms) => Date.now() - stateSince >= ms;
  const bot = () => getBot();

  function torsoItem() {
    const b = bot();
    try { return b.inventory.slots[b.getEquipmentDestSlot('torso')]; } catch (e) { return null; }
  }
  function hasElytraEquipped() { const it = torsoItem(); return !!(it && it.name === 'elytra'); }
  function durabilityLeft(it) {
    if (!it || it.name !== 'elytra') return null;
    const maxD = it.maxDurability || 432;
    return Math.max(0, maxD - (typeof it.durabilityUsed === 'number' ? it.durabilityUsed : 0));
  }
  function spareElytras() {
    const b = bot();
    try { return b.inventory.items().filter((it) => it && it.name === 'elytra' && (durabilityLeft(it) || 0) > o.swapAtDurability); } catch (e) { return []; }
  }
  function isGliding() { const b = bot(); try { return !!(b && b.entity && b.entity.elytraFlying); } catch (e) { return false; } }
  function cruiseBand() { return o.cruise[dimension] || o.cruise.the_end; }

  function lookHeading(pitch) {
    const b = bot();
    if (!b || heading === null) return;
    const yaw = Math.atan2(-Math.cos(heading), -Math.sin(heading)); // mineflayer yaw from a math heading
    try { b.look(yaw, pitch, false); } catch (e) { /* not spawned */ }
  }

  // Keep the boost going: full kick while climbing or stalled, gentle pulses at cruise, none above the speed cap.
  function topUpBoost(force) {
    const b = bot();
    if (!b || !isGliding()) return;
    const v = b.entity.velocity;
    const horiz = Math.hypot(v.x, v.z);
    const climbing = b.entity.position.y < cruiseBand()[0];
    if (!force && !climbing && horiz >= o.cruiseSpeed / 20) return;
    if ((b.fireworkRocketDuration || 0) > BOOST_REFRESH_AT) return;
    if (o.boost === 'rockets') { useRocket(); return; }
    b.fireworkRocketDuration = (force || climbing || horiz < STALL_SPEED) ? BOOST_TICKS : GOVERN_BOOST_TICKS;
  }

  function useRocket() {
    const b = bot();
    if (Date.now() - lastRocketAt < ROCKET_COOLDOWN_MS) return;
    lastRocketAt = Date.now();
    const rocket = b.inventory.items().find((it) => it.name === 'firework_rocket');
    if (!rocket) { if (!useRocket.warned) { useRocket.warned = true; log('⚠️ no firework rockets left in the inventory (flight.boost is "rockets").'); } return; }
    useRocket.warned = false;
    const held = b.heldItem;
    const go = () => { try { b.activateItem(); } catch (e) { /* ignore */ } };
    if (held && held.name === 'firework_rocket') go();
    else b.equip(rocket, 'hand').then(go).catch(() => {});
  }

  // Pitch from the altitude band, with the mapper's stall recovery.
  function steer() {
    const b = bot();
    const pos = b.entity.position;
    const [minY, maxY] = cruiseBand();
    const v = b.entity.velocity;
    const stalled = Math.hypot(v.x, v.z) < STALL_SPEED;
    const pitch = stalled ? PITCH_STALL_RECOVER
      : pos.y < minY ? PITCH_UP
        : pos.y > maxY ? PITCH_DOWN
          : PITCH_LEVEL;
    lookHeading(pitch);
  }

  // Swap in a fresh elytra before the worn one breaks. Vanilla keeps you gliding through the swap; if the server drops
  // the glide anyway, the deploy logic opens it again.
  let swapping = false;
  function maybeSwapElytra() {
    if (swapping) return;
    const left = durabilityLeft(torsoItem());
    if (left === null || left > o.swapAtDurability) return;
    const spares = spareElytras();
    if (!spares.length) {
      if (!warnedLast) {
        warnedLast = true;
        log(`⚠️ last elytra is almost broken (${left} durability left) and there is no spare in the inventory.`);
        if (o.lowElytraCommand) { try { bot().chat(o.lowElytraCommand); log(`sent "${o.lowElytraCommand}"`); } catch (e) { /* ignore */ } }
      }
      return;
    }
    spares.sort((a, b) => durabilityLeft(b) - durabilityLeft(a));
    swapping = true;
    bot().equip(spares[0], 'torso')
      .then(() => log(`🪽 swapped in a fresh elytra (${durabilityLeft(spares[0])} durability, ${spares.length - 1} spare(s) left).`))
      .catch((e) => log(`⚠️ elytra swap failed: ${e.message}`))
      .finally(() => { swapping = false; });
  }

  async function equipAnyElytra() {
    const spares = spareElytras();
    if (!spares.length) return false;
    spares.sort((a, b) => durabilityLeft(b) - durabilityLeft(a));
    try { await bot().equip(spares[0], 'torso'); return true; } catch (e) { lastError = e.message; return false; }
  }

  function failLaunch(why) {
    launchFailures++;
    log(`⚠️ take-off failed (${launchFailures}/${o.maxLaunchFailures}): ${why}`);
    try { bot().clearControlStates(); } catch (e) { /* ignore */ }
    if (launchFailures >= o.maxLaunchFailures) {
      log('🛑 too many failed take-offs in a row, flight stopped. Move the bot somewhere open (or set flight.takeoff) and restart.');
      setState('stopped');
    } else setState('ground');
  }

  function tryDeploy() {
    const b = bot();
    if (b.entity.onGround || Date.now() - lastDeployAt < 800) return;
    lastDeployAt = Date.now();
    b.elytraFly()
      .then(() => { try { if (b.entity) b.entity.elytraFlying = true; } catch (e) { /* ignore */ } })
      .catch((e) => { lastError = `elytraFly: ${e.message}`; });
  }

  /** Call often (every 250 ms or so). `wantHeading` = math angle to fly, or null to just keep going. */
  function tick(wantHeading) {
    const b = bot();
    if (!b || !b.entity || !b.physicsEnabled || state === 'stopped') return;
    if (typeof wantHeading === 'number') heading = wantHeading;
    if (heading === null) heading = Math.atan2(-Math.cos(b.entity.yaw), -Math.sin(b.entity.yaw)); // whatever way we face
    const pos = b.entity.position;

    if (state !== 'falling' && !hasElytraEquipped() && !isGliding()) {
      if (b.entity.onGround) {
        if (!swapping) {
          swapping = true;
          equipAnyElytra().then((ok) => { if (!ok && state !== 'stopped') { log('🛑 no elytra to wear. Put elytras in the bot\'s inventory and restart.'); setState('stopped'); } })
            .finally(() => { swapping = false; });
        }
        return;
      }
      setState('falling');
    }

    switch (state) {
      case 'ground': {
        if (!b.entity.onGround) { setState('deploy'); return; }
        launchAttemptAt = Date.now();
        takeoffFrom = { x: pos.x, y: pos.y, z: pos.z };
        try { b.setControlState('sneak', false); } catch (e) { /* ignore */ }
        if (o.takeoff === 'walkoff') {
          const chk = checkLaunchPath((p) => b.blockAt(p), pos, Math.cos(heading), Math.sin(heading), { minDrop: MIN_LAUNCH_DROP });
          if (!chk.ok) {
            failLaunch(chk.reason === 'blocked' ? `heading blocked by ${chk.block} ${chk.at} block(s) ahead` : `drop too short (${chk.drop} blocks down to ${chk.landing}, needs ${MIN_LAUNCH_DROP}+)`);
            return;
          }
          log(`🪽 launching: walking off the edge at Y${Math.round(pos.y)}.`);
        } else {
          log(`🪽 launching: jump take-off at ${Math.round(pos.x)},${Math.round(pos.y)},${Math.round(pos.z)}.`);
        }
        setState('launch');
        return;
      }
      case 'launch': {
        if (o.takeoff === 'walkoff') {
          if (!b.entity.onGround && b.entity.velocity.y < -0.15) { b.clearControlStates(); setState('deploy'); return; }
          lookHeading(0);
          b.setControlState('forward', true);
          b.setControlState('sprint', true);
        } else {
          lookHeading(0);
          if (b.entity.onGround) { b.setControlState('jump', true); }
          else {
            b.setControlState('jump', false);
            if (b.entity.velocity.y < 0.1) { setState('deploy'); tryDeploy(); return; } // top of the jump
          }
        }
        if (Date.now() - launchAttemptAt >= LAUNCH_TIMEOUT_MS) failLaunch(o.takeoff === 'walkoff' ? 'never left the edge' : 'could not get off the ground');
        return;
      }
      case 'deploy': {
        if (isGliding()) {
          launchFailures = 0;
          log(`🪽 gliding at Y${Math.round(pos.y)}, boost on.`);
          setState(o.takeoff === 'jump' && takeoffFrom && pos.y < takeoffFrom.y + TAKEOFF_CLIMB ? 'takeoff' : 'flying');
          topUpBoost(true);
          return;
        }
        if (b.entity.onGround) { failLaunch(`landed before the elytra opened (${lastError || 'the server did not start the glide'})`); return; }
        tryDeploy();
        if (inState(DEPLOY_CONFIRM_MS)) failLaunch(`deploy not confirmed by the server (${lastError || 'no gliding flag'})`);
        return;
      }
      case 'takeoff': {
        if (!isGliding()) { setState(b.entity.onGround ? 'ground' : 'deploy'); return; }
        lookHeading(TAKEOFF_PITCH);
        topUpBoost(true);
        if ((takeoffFrom && pos.y >= takeoffFrom.y + TAKEOFF_CLIMB) || inState(TAKEOFF_MAX_MS)) setState('flying');
        return;
      }
      case 'flying': {
        if (!isGliding()) {
          if (b.entity.onGround) { log(`landed at ${Math.round(pos.x)},${Math.round(pos.y)},${Math.round(pos.z)} - taking off again.`); b.clearControlStates(); setState('ground'); }
          else setState('deploy'); // still airborne: open it again
          return;
        }
        maybeSwapElytra();
        topUpBoost(false);
        steer();
        return;
      }
      case 'falling': {
        if (hasElytraEquipped() && !b.entity.onGround) { setState('deploy'); return; }
        if (b.entity.onGround) setState('ground');
        return;
      }
    }
  }

  function attach() {
    const b = bot();
    if (o.infiniteElytra && b && !ie) {
      try { ie = attachInfiniteElytra(b, { log }); log('infinite elytra: on'); } catch (e) { log(`⚠️ infinite elytra failed to start: ${e.message}`); }
    }
  }
  function detach() { if (ie) { try { ie.detach(); } catch (e) { /* ignore */ } ie = null; } }

  return {
    tick,
    attach,
    detach,
    setDimension(d) { dimension = d; },
    state: () => state,
    isFlying: () => state === 'flying' || state === 'takeoff',
    reset() { setState('ground'); launchFailures = 0; warnedLast = false; heading = null; },
    stop() { setState('stopped'); try { bot().clearControlStates(); } catch (e) { /* ignore */ } },
    status() {
      const b = bot();
      const it = torsoItem();
      return {
        state,
        gliding: isGliding(),
        elytraDurability: durabilityLeft(it),
        spareElytras: spareElytras().length,
        speed: b && b.entity ? Math.round(Math.hypot(b.entity.velocity.x, b.entity.velocity.z) * 20 * 10) / 10 : 0,
        infiniteElytra: ie ? ie.stats() : null,
      };
    },
  };
}

module.exports = { createFlight, DEFAULTS };
