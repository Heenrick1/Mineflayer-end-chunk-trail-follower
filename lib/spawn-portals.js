'use strict';
// Walks through the nether portals of 6b6t's spawn lobbies (2 by default), one after the other.
// Ported from THM-Highway-Updater (SpawnPortals.java): face the nearest portal, hold W, jump over small bumps, stand
// still in the middle of the portal and wait to be moved.
//
// Per portal: wait -> find the portal (the position from config, else the nearest nether_portal block) -> walk into the
// middle of its bottom block -> a server switch (the proxy moving us on) or a sudden jump in position means it worked ->
// next portal. A portal that does nothing for `timeoutSec` is retried, and after `retries` tries it is skipped so the bot
// never gets stuck in the lobby.
//
// One walker per connection: a reconnect always starts again from portal 1, because on 6b6t every new connection lands
// in the first lobby. Server switches on the same connection keep the count.
const { Vec3 } = require('vec3');

const DEFAULTS = {
  count: 2,             // how many portals to walk through (6b6t: 2)
  startDelaySec: 8,     // wait before the first portal (lets the login go through)
  betweenDelaySec: 6,   // wait between portals
  searchRadius: 48,     // look for portal blocks this far away
  timeoutSec: 30,       // give a portal this long to work
  retries: 2,           // tries per portal before skipping it
  teleportDistance: 20, // a position jump this big counts as "went through"
  positions: [],        // optional [[x, y, z], ...] per portal, from F3. Empty = nearest portal
};

function createSpawnPortals(bot, opts = {}, log = () => {}) {
  const o = { ...DEFAULTS, ...opts };
  let through = 0;
  let state = o.count > 0 ? 'wait' : 'done'; // wait | search | walk | done
  let waitUntil = Date.now() + o.startDelaySec * 1000;
  let target = null;
  let walkStart = 0;
  let retries = 0;
  let searchTries = 0;
  let lastPos = null;
  const listeners = [];

  const isPortal = (b) => b && (b.name === 'nether_portal' || b.name === 'portal');

  function stopWalking() { try { bot.setControlState('forward', false); bot.setControlState('jump', false); } catch (e) { /* ignore */ } }

  function finish(msg) {
    stopWalking();
    state = 'done';
    if (msg) log(msg);
    for (const l of listeners) { try { l(); } catch (e) { /* ignore */ } }
  }

  function wentThrough(how) {
    stopWalking();
    through++;
    retries = 0;
    lastPos = null;
    log(`🌀 through lobby portal ${through}/${o.count} (${how}).`);
    if (through >= o.count) finish('🌀 all lobby portals done.');
    else { state = 'wait'; waitUntil = Date.now() + o.betweenDelaySec * 1000; }
  }

  function findPortal() {
    const typed = o.positions[through];
    let p = null;
    if (Array.isArray(typed) && typed.length === 3) {
      const t = new Vec3(typed[0], typed[1], typed[2]);
      p = nearest(t, 3);
      if (!p) {
        if (!bot.blockAt(t)) return null; // not loaded yet
        log(`no portal block near the configured position ${typed.join(' ')}, walking there anyway.`);
        return t;
      }
    }
    if (!p) p = nearest(bot.entity.position.floored(), o.searchRadius);
    if (!p) return null;
    while (isPortal(bot.blockAt(p.offset(0, -1, 0)))) p = p.offset(0, -1, 0); // the bottom block, where you stand
    return p;
  }

  function nearest(center, radius) {
    const ids = ['nether_portal', 'portal'].map((n) => bot.registry.blocksByName[n]).filter(Boolean).map((b) => b.id);
    if (!ids.length) return null;
    const found = bot.findBlocks({ point: center, matching: ids, maxDistance: radius, count: 64 });
    if (!found.length) return null;
    found.sort((a, b) => a.distanceTo(center) - b.distanceTo(center));
    return found[0];
  }

  function aimAndWalk() {
    const pos = bot.entity.position;
    const dx = target.x + 0.5 - pos.x, dz = target.z + 0.5 - pos.z;
    if (dx * dx + dz * dz < 0.3 * 0.3) { stopWalking(); return; } // in the middle: stand still, let it move us
    bot.lookAt(new Vec3(target.x + 0.5, pos.y + 1.62, target.z + 0.5), true).catch(() => {});
    bot.setControlState('forward', true);
    bot.setControlState('jump', !!(bot.entity.isCollidedHorizontally && bot.entity.onGround));
  }

  function tick() {
    if (state === 'done' || !bot.entity) return;
    const now = bot.entity.position.clone();
    if (state === 'wait') {
      if (Date.now() >= waitUntil) state = 'search';
    } else if (state === 'search') {
      target = findPortal();
      if (!target) {
        if (++searchTries > 30) finish(`⚠️ no nether portal within ${o.searchRadius} blocks of the lobby, carrying on without it.`);
        else { state = 'wait'; waitUntil = Date.now() + 1000; } // chunks may still be loading
        return;
      }
      searchTries = 0;
      walkStart = Date.now();
      log(`🌀 lobby portal ${through + 1}/${o.count}: walking to ${target.x} ${target.y} ${target.z}.`);
      state = 'walk';
    } else if (state === 'walk') {
      if (lastPos && now.distanceTo(lastPos) > o.teleportDistance) { wentThrough('teleported'); return; }
      aimAndWalk();
      if (Date.now() - walkStart > o.timeoutSec * 1000) {
        stopWalking();
        if (++retries >= o.retries) {
          log(`⚠️ portal at ${target.x} ${target.y} ${target.z} did nothing, skipping it.`);
          through++;
          retries = 0;
          if (through >= o.count) finish(); else { state = 'wait'; waitUntil = Date.now() + 1000; }
        } else state = 'search';
      }
    }
    lastPos = now;
  }

  return {
    tick,
    finished: () => state === 'done',
    through: () => through,
    /** The proxy moved us to another server (configuration phase ended). If we were walking into a portal, it worked. */
    onServerSwitch() {
      if (state === 'walk') wentThrough('server switch');
      lastPos = null;
    },
    /** The server says we are in the lobby ("enter the server through the portal"): start again from portal 1. */
    backInLobby() {
      if (state !== 'done' || o.count <= 0) return false;
      through = 0; retries = 0; searchTries = 0; lastPos = null;
      state = 'wait'; waitUntil = Date.now() + o.betweenDelaySec * 1000;
      log('🌀 the server says we are in the lobby: walking through the portals again.');
      return true;
    },
    onDone(fn) { listeners.push(fn); },
    stop: stopWalking,
    markDone() { stopWalking(); state = 'done'; },
  };
}

module.exports = { createSpawnPortals, DEFAULTS };
