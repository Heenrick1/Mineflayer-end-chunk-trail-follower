'use strict';
// Ties everything together on a live bot: chunk detection -> trail brain -> elytra flight, plus logging of what it finds.
const fs = require('fs');
const path = require('path');
const { createTrailBrain } = require('./trail');
const { createFlight } = require('./flight');

const CONTROL_MS = 250;   // flight control rate
const DECIDE_MS = 1000;   // trail decision rate
const LOGIN_WAIT_MS = 12000; // start flying this long after arriving even if the server never asked us to log in

function createFollower({ conn, detector, config, log, notify }) {
  const brain = createTrailBrain(config.trail || {});
  const flight = createFlight(() => conn.getBot(), config.flight || {}, log);
  let enabled = config.autostart !== false;
  let timer = null;
  let lastDecideAt = 0;
  let desired = null;
  let lastDecision = null;
  let arrivedAt = 0;
  let authed = () => true;
  const recent = [];
  const dataDir = detector.dataRoot;
  const eventsFile = path.join(dataDir, 'events.jsonl');

  function save(ev) {
    const line = { at: new Date().toISOString(), dimension: detector.dimension(), ...ev };
    recent.push(line);
    if (recent.length > 200) recent.shift();
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.appendFileSync(eventsFile, JSON.stringify(line) + '\n'); } catch (e) { /* ignore */ }
    return line;
  }

  function onBrainEvent(ev) {
    const d = detector.dimension();
    switch (ev.type) {
      case 'trailFound': log(`🧭 trail spotted near ${ev.x}, ${ev.z} - heading for ${ev.towardX}, ${ev.towardZ}.`); break;
      case 'trailGap': log(`🧭 trail has a hole at ${ev.x}, ${ev.z} - flying on to find the rest.`); break;
      case 'trailResumed': log(`🧭 back on the trail at ${ev.x}, ${ev.z}.`); break;
      case 'trailEnd':
        log(`🏁 trail ENDED at ${ev.x}, ${ev.z} (${d}) after ~${ev.followedBlocks} blocks. Trails often end at a base: worth a look.`);
        notify(`🏁 Trail ended at **${ev.x}, ${ev.z}** (${d}) after ~${ev.followedBlocks} blocks. Possible base nearby.`);
        break;
      case 'denseArea':
        log(`🏠 lots of old chunks all around ${ev.x}, ${ev.z} (${d}): ${ev.trailChunks}/${ev.classified} chunks are old. Possible base area.`);
        notify(`🏠 Old chunks in every direction around **${ev.x}, ${ev.z}** (${d}). Possible base area.`);
        break;
      default: break;
    }
    save(ev);
  }

  function onBase(info) {
    const what = (info.reasons && info.reasons.length)
      ? info.reasons.map((r) => (r.finder === 'storage' ? r.label : `${r.finder.replace(/^list(\d)$/, 'block list $1')}: ${r.label}`)).join('; ')
      : Object.entries(info.counts).map(([k, v]) => `${v} ${k}`).join(', ');
    const y = info.y != null ? `, Y ${info.y}` : '';
    log(`🏠 POSSIBLE BASE at ${info.x}${y}, ${info.z} (${info.dimension}, chunk ${info.chunkX},${info.chunkZ}): ${what}. Saved to ${detector.baseFile || 'memory only'}${detector.chunkDataDir ? ' (chunk data in ' + detector.chunkDataDir + ')' : ''}.`);
    notify(`🏠 Possible base at **${info.x}, ${info.z}** (${info.dimension}): ${what}`);
    save({ type: 'base', ...info });
  }

  // Classified chunks in a square around the bot (fast even when the saved data has millions of chunks).
  function nearbyChunks(pos) {
    const t = detector.tracker();
    const r = Math.ceil((brain.options.scanRadius || 160) / 16) + 1;
    const bx = Math.floor(pos.x / 16), bz = Math.floor(pos.z / 16);
    const out = [];
    for (let x = bx - r; x <= bx + r; x++) {
      for (let z = bz - r; z <= bz + r; z++) {
        const type = t.known(x, z);
        if (type) out.push({ x, z, type });
      }
    }
    return out;
  }

  function control() {
    const bot = conn.getBot();
    if (!enabled || !bot || !bot.entity || !conn.isOnMainServer()) { arrivedAt = 0; return; }
    if (!arrivedAt) arrivedAt = Date.now();
    if (!authed() && Date.now() - arrivedAt < LOGIN_WAIT_MS) return;
    flight.setDimension(detector.dimension());
    const pos = bot.entity.position;
    if (Date.now() - lastDecideAt >= DECIDE_MS) {
      lastDecideAt = Date.now();
      const cur = desired !== null ? desired : Math.atan2(-Math.cos(bot.entity.yaw), -Math.sin(bot.entity.yaw));
      try {
        lastDecision = brain.step({ pos, heading: cur, chunks: nearbyChunks(pos) });
        desired = lastDecision.heading;
      } catch (e) { log(`trail logic error: ${e.message}`); }
      for (const ev of brain.drainEvents()) onBrainEvent(ev);
    }
    try { flight.tick(desired); } catch (e) { log(`flight error: ${e.message}`); }
  }

  detector.onRecord(() => {});

  return {
    start() { if (!timer) timer = setInterval(control, CONTROL_MS); },
    stopLoop() { if (timer) { clearInterval(timer); timer = null; } },
    onBot(bot, autoLogin) {
      flight.detach();
      authed = () => autoLogin.isAuthed();
      bot.once('spawn', () => flight.attach());
      bot.on('death', () => { flight.reset(); desired = null; });
      bot.on('respawn', () => { arrivedAt = 0; });
    },
    onBase,
    pause() { enabled = false; flight.stop(); log('⏸️ paused. Type "resume" to carry on.'); },
    resume() { enabled = true; flight.reset(); log('▶️ resumed.'); },
    setHeading(deg) { brain.setScanHeading(deg); desired = deg * Math.PI / 180; log(`scan heading set to ${deg}° (0 = east/+X, 90 = south/+Z, 180 = west, 270 = north).`); },
    isBusy: () => flight.isFlying(),
    status() {
      const bot = conn.getBot();
      const p = bot && bot.entity ? bot.entity.position : null;
      return {
        enabled,
        onMainServer: conn.isOnMainServer(),
        dimension: detector.dimension(),
        position: p ? { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) } : null,
        mode: brain.mode(),
        decision: lastDecision,
        headingDeg: desired === null ? null : Math.round(((desired * 180 / Math.PI) + 360) % 360),
        flight: flight.status(),
        chunksKnown: detector.tracker().size(),
        visitedTrailChunks: brain.visitedCount(),
        bases: detector.bases().length,
      };
    },
    nearbyChunks,
    recentEvents: () => recent.slice(-50),
  };
}

module.exports = { createFollower };
