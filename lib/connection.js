// Resilient connection manager, from Mineflayer-Elytra-Mapper (MIT, see LICENSE.elytra-mapper). Its whole job: keep a
// mineflayer bot alive and ON THE MAIN SERVER, and expose getBot()/isOnMainServer() for the follower.
// Changes for this bot: no mineflayer-elytrafly plugin (the flight never used it), login is done by auto-login.js, and
// the anti-AFK look is skipped while the bot is flying (it would turn the bot off its heading). Handles 6b6t's quirks:
// the proxy-lobby -> portal handoff, the reconfigure (backend-transfer) dance,
// corrupt-chunk parse errors, and rate-limit/captcha/DDoS kicks.
const mineflayer = require('mineflayer');
const { createSpawnPortals } = require('./spawn-portals');

// Reconnect backoff: 15s, doubling to a 5-min cap, but only RESET after the
// connection has actually SURVIVED on the main server for HEALTHY_STABLE_MS.
// Resetting on arrival lets a corrupt-chunk crash loop reset every cycle and
// hammer the 15s floor forever; gating on real survival makes such a loop
// escalate to the cap and self-throttle instead.
// (Both ends are configurable: connection.reconnectBaseSec / reconnectMaxSec.)
const DEFAULT_BASE_RECONNECT_DELAY_MS = 15000;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 300000;
const HEALTHY_STABLE_MS = 90000;

// A recoverable PARSE error (a corrupt chunk a vanilla client tolerates but
// node-minecraft-protocol can't) is NOT fatal — the deserializer re-pipes and
// packets are length-framed, so the socket survives. Log + skip instead of
// disconnecting; the 45s no-packet watchdog still catches a truly dead socket.
const RECOVERABLE_PARSE_RE = /Parse error|array size is abnormally large|Read error for|Chunk size|Deserialization error/i;
// 6b6t connection limiters that explicitly want you to wait — floor the backoff.
const RATE_LIMIT_KICK_RE = /logging in too fast|already online|connected account limit|DDoS Protection|Connection Blocked/i;
const DEFAULT_RATE_LIMIT_MIN_DELAY_MS = 45000;
// Anti-bot / captcha kicks. The mapper NEVER tries to solve these: it stops, tells the operator, and waits.
const CAPTCHA_KICK_RE = /anti[- ]?bot|captcha|prove you.?re (a )?human|verify\./i;
const DEFAULT_CAPTCHA_COOLDOWN_MS = 60 * 60 * 1000;

// Flatten a kick reason (string, JSON string or chat component object) into readable text.
function kickText(reason) {
  const parts = [];
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') { parts.push(v); return; }
    if (typeof v === 'number' || typeof v === 'boolean') { parts.push(String(v)); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') {
      if (v.type !== undefined && v.value !== undefined && Object.keys(v).length <= 2) { walk(v.value); return; } // NBT-style wrapper
      if (v.text !== undefined) walk(v.text);
      if (v.translate !== undefined) parts.push(String(v.translate));
      if (v.with) walk(v.with);
      if (v.extra) walk(v.extra);
      if (v.value !== undefined && v.text === undefined) walk(v.value);
    }
  };
  let v = reason;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { /* plain text */ } }
  walk(v);
  const text = parts.join('').replace(/\u00a7[0-9a-fk-or]/gi, '').replace(/\s+/g, ' ').trim();
  return text || (typeof reason === 'string' ? reason : JSON.stringify(reason));
}

// 'captcha' | 'rate-limit' | 'other'
function classifyKick(text) {
  if (CAPTCHA_KICK_RE.test(text)) return 'captcha';
  if (RATE_LIMIT_KICK_RE.test(text)) return 'rate-limit';
  return 'other';
}

const MOVEMENT_PACKETS = new Set(['position', 'position_look', 'look']);

// hooks: { onBot(bot) after each bot is created, isBusy() true while flying, onKick({reason, kind, retryInSec}), onState(name, detail) }
function createConnection({ config, log, onDeath, onMainServer, hooks = {} }) {
  const cc = config.connection || {};
  const BASE_RECONNECT_DELAY_MS = cc.reconnectBaseSec ? cc.reconnectBaseSec * 1000 : DEFAULT_BASE_RECONNECT_DELAY_MS;
  const MAX_RECONNECT_DELAY_MS = cc.reconnectMaxSec ? cc.reconnectMaxSec * 1000 : DEFAULT_MAX_RECONNECT_DELAY_MS;
  const RATE_LIMIT_MIN_DELAY_MS = cc.rateLimitCooldownSec !== undefined ? cc.rateLimitCooldownSec * 1000 : DEFAULT_RATE_LIMIT_MIN_DELAY_MS;
  // captchaCooldownMin = 0 means: do not reconnect on a captcha kick at all (wait for the operator to restart).
  const CAPTCHA_COOLDOWN_MS = cc.captchaCooldownMin !== undefined ? cc.captchaCooldownMin * 60000 : DEFAULT_CAPTCHA_COOLDOWN_MS;
  const emitState = (name, detail) => { try { if (hooks.onState) hooks.onState(name, detail); } catch (e) { /* a host bug must not break the bot */ } };
  let halted = false;
  let reconnectTimer = null;
  let bot = null;
  let reconnectDelay = BASE_RECONNECT_DELAY_MS;
  let reconnectScheduled = false;
  let manualStop = false;
  let parseSkipCount = 0;
  let lastParseSkipLoggedAt = 0;

  const server = config.server || {};
  const HOST = server.host || 'mc.6b6t.org';
  const PORT = server.port || 25565;
  const VERSION = server.version || '1.21.11';
  const AUTH = (config.account && config.account.auth) || 'offline';
  const USERNAME = config.account && config.account.username;
  const PROFILES = (config.account && config.account.profilesFolder) || './auth_cache';
  // Skip the 6b6t proxy-lobby -> portal dance for a normal server where you
  // spawn straight onto the main world.
  const DIRECT_CONNECT = !!server.directConnect;
  // 6b6t has TWO spawn lobbies, each with a portal: walk through both (server.portals, see spawn-portals.js).
  const PORTALS = server.portals || {};

  function scheduleReconnect(reason) {
    if (reconnectScheduled || manualStop) return;
    reconnectScheduled = true;
    if (halted) return;
    const delay = Math.round(reconnectDelay * (0.9 + Math.random() * 0.2)); // +-10% jitter
    log(`🔌 ${reason} Reconnecting in ${Math.round(delay / 1000)}s...`);
    emitState('reconnecting', { inSec: Math.round(delay / 1000), reason });
    reconnectTimer = setTimeout(launch, delay);
    reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
  }

  function cleanupTimers() {
    if (!bot || !bot.hp) return;
    if (bot.hp.portalHandoffTimeout) clearTimeout(bot.hp.portalHandoffTimeout);
    if (bot.hp.afkInterval) clearInterval(bot.hp.afkInterval);
    if (bot.hp.healthyResetTimer) clearTimeout(bot.hp.healthyResetTimer);
  }

  function launch() {
    reconnectScheduled = false;
    reconnectTimer = null;
    emitState('connecting');
    log('==================================================');
    log(`🚀 Connecting as ${USERNAME} to ${HOST}:${PORT} (${VERSION})`);
    try {
      const opts = { host: HOST, port: PORT, version: VERSION, hideErrors: true, checkTimeoutInterval: 45000 };
      if (server.viewDistance) opts.viewDistance = server.viewDistance; // in chunks; lower = less memory and CPU
      if (AUTH === 'offline') { opts.username = USERNAME; opts.auth = 'offline'; }
      else { opts.auth = 'microsoft'; opts.username = USERNAME; opts.profilesFolder = PROFILES; }
      bot = mineflayer.createBot(opts);
      try { if (hooks.onBot) hooks.onBot(bot); } catch (e) { log(`⚠️ onBot hook failed: ${e.message}`); }
    } catch (err) {
      scheduleReconnect('Failed to init.');
      return;
    }

    const portals = createSpawnPortals(bot, PORTALS, log);
    portals.onDone(() => setTimeout(checkServerLocation, 1500));
    bot.on('physicsTick', () => { if (bot.hp && bot.hp.searchingPortal) portals.tick(); });
    bot.on('messagestr', (msg, position) => {
      if (position === 'chat' || String(msg).trim().startsWith('<')) return; // players can't trigger this
      if (/enter the server through the portal/i.test(msg) && portals.backInLobby()) {
        bot.hp.isOnMainServer = false;
        setTimeout(checkServerLocation, 500);
      }
    });
    bot.hp = { portals, isOnMainServer: false, searchingPortal: false, portalHandoffTimeout: null, afkInterval: null, healthyResetTimer: null, lastPacketAt: Date.now(), expectedDeath: false };

    bot._client.on('packet', () => { if (bot.hp) bot.hp.lastPacketAt = Date.now(); });

    // Don't write movement packets while not in 'play' state (a physics-tick
    // position packet landing mid-reconfigure corrupts the stream and gets kicked).
    const rawWrite = bot._client.write.bind(bot._client);
    bot._client.write = function (name, params) {
      if (MOVEMENT_PACKETS.has(name) && bot._client.state !== 'play') return;
      return rawWrite(name, params);
    };
    bot._client.setMaxListeners(50);

    bot._client.on('start_configuration', () => {
      try { bot.clearControlStates(); } catch (e) {}
      bot.physicsEnabled = false;
    });
    bot._client.on('finish_configuration', () => {
      bot.physicsEnabled = true;
      try { bot._client.removeAllListeners('code_of_conduct'); } catch (e) {}
      if (bot.hp.portalHandoffTimeout) { clearTimeout(bot.hp.portalHandoffTimeout); bot.hp.portalHandoffTimeout = null; }
      portals.onServerSwitch(); // a server switch while walking into a portal = that portal worked
      setTimeout(checkServerLocation, 1500);
    });

    bot.on('death', () => {
      if (!bot.hp.expectedDeath) log('☠️ died unexpectedly (something killed the bot).');
      bot.hp.expectedDeath = false;
      cleanupTimers();
      bot.physicsEnabled = false;
      try { if (onDeath) onDeath(); } catch (e) {}
      setTimeout(() => { try { if (bot) bot.respawn(); } catch (e) {} }, 3000);
    });

    bot.on('spawn', () => {
      setTimeout(checkServerLocation, 1500);
    });

    bot.on('end', () => {
      cleanupTimers();
      try { bot.quit(); } catch (e) {}
      if (!manualStop) scheduleReconnect('Disconnected.');
    });

    bot.on('error', (err) => {
      const msg = String((err && err.message) || err);
      if (RECOVERABLE_PARSE_RE.test(msg)) {
        parseSkipCount++;
        if (Date.now() - lastParseSkipLoggedAt > 60000) {
          lastParseSkipLoggedAt = Date.now();
          log(`🧩 skipped ${parseSkipCount} unparseable packet(s) (corrupt chunk) and stayed connected. Latest: ${msg.slice(0, 120)}`);
          parseSkipCount = 0;
        }
        return; // NOT fatal — the deserializer already re-piped
      }
      log(`Error: ${msg}`);
      try { bot.quit(); } catch (e) {}
      if (!manualStop) scheduleReconnect('Connection error.');
    });

    bot.on('kicked', (reason) => {
      const text = kickText(reason);
      const kind = classifyKick(text);
      log(`Kicked (${kind}): ${text}`);
      let retryInSec = null;
      if (kind === 'rate-limit') reconnectDelay = Math.max(reconnectDelay, RATE_LIMIT_MIN_DELAY_MS);
      if (kind === 'captcha') {
        // Never solved by us. Stop reconnecting for a while, tell the operator, wait out the cooldown.
        if (CAPTCHA_COOLDOWN_MS > 0) {
          reconnectDelay = Math.max(reconnectDelay, CAPTCHA_COOLDOWN_MS);
          retryInSec = Math.round(reconnectDelay / 1000);
          log(`🤖 The server kicked this account with an anti-bot / captcha message. The bot does not try to solve it: a human has to complete it by logging in to this account with a normal Minecraft client. Waiting ${Math.round(reconnectDelay / 60000)} min before reconnecting.`);
        } else {
          halted = true;
          log('🤖 The server kicked this account with an anti-bot / captcha message. The bot does not try to solve it. Complete it by logging in with a normal Minecraft client, then restart the bot (connection.captchaCooldownMin is 0, so it will not reconnect by itself).');
        }
      }
      try { if (hooks.onKick) hooks.onKick({ reason: text, kind, retryInSec }); } catch (e) { /* ignore host errors */ }
      emitState(kind === 'captcha' ? 'captcha' : 'kicked', { reason: text, kind, retryInSec });
      try { bot.quit(); } catch (e) {}
    });
  }

  // Decide whether we're still in the spawn lobbies (walk through the portals) or on the main server (ready to fly).
  // Re-run after every spawn, server switch, and when the portal walk finishes.
  function checkServerLocation() {
    if (!bot || !bot.entity) return;
    const portals = bot.hp.portals;
    // The lobbies are overworld-type worlds; being in the End or the Nether means we are past them.
    const dimName = String((bot.game && bot.game.dimension) || '');
    const inOtherDim = /end|nether/i.test(dimName);
    if (!DIRECT_CONNECT && !inOtherDim && !portals.finished()) {
      bot.hp.isOnMainServer = false;
      bot.physicsEnabled = true;
      if (!bot.hp.searchingPortal) {
        bot.hp.searchingPortal = true;
        const pos = bot.entity.position;
        log(`In the spawn lobby (X:${Math.round(pos.x)}, Z:${Math.round(pos.z)}), lobby portal ${portals.through() + 1} of ${PORTALS.count || 2}...`);
        emitState('lobby');
        if (bot.hp.afkInterval) { clearInterval(bot.hp.afkInterval); bot.hp.afkInterval = null; }
        if (bot.hp.portalHandoffTimeout) clearTimeout(bot.hp.portalHandoffTimeout);
        // backstop: if the whole lobby walk takes far too long, reconnect and start over
        bot.hp.portalHandoffTimeout = setTimeout(() => {
          if (bot && bot.hp && !bot.hp.isOnMainServer) { log('⚠️ Still in the lobby after 4 minutes. Reconnecting...'); try { bot.quit(); } catch (e) {} }
        }, 240000);
      }
      return;
    }
    if (inOtherDim && !portals.finished()) portals.markDone(); // already past the lobbies

    // ON THE MAIN SERVER
    bot.hp.isOnMainServer = true;
    bot.hp.searchingPortal = false;
    bot.physicsEnabled = true;
    if (bot.hp.portalHandoffTimeout) clearTimeout(bot.hp.portalHandoffTimeout);
    // Reset the backoff only after surviving HEALTHY_STABLE_MS on main — see the
    // const's comment. Scoped to THIS connection so a stale timer can't reset it
    // for a different, not-yet-stable one.
    if (bot.hp.healthyResetTimer) clearTimeout(bot.hp.healthyResetTimer);
    const healthyInstance = bot;
    bot.hp.healthyResetTimer = setTimeout(() => {
      if (bot === healthyInstance && bot.hp && bot.hp.isOnMainServer) {
        reconnectDelay = BASE_RECONNECT_DELAY_MS;
        log(`connection stable ${Math.round(HEALTHY_STABLE_MS / 1000)}s — reconnect backoff reset.`);
      }
    }, HEALTHY_STABLE_MS);

    log('✅ On main server.');
    emitState('main');
    try { if (onMainServer) onMainServer(); } catch (e) {}

    // Gentle anti-AFK look, in case the mapper is idle (paused/out of elytra).
    if (bot.hp.afkInterval) clearInterval(bot.hp.afkInterval);
    bot.hp.afkInterval = setInterval(() => {
      try { if (bot.entity && bot.physicsEnabled && !bot.hp.searchingPortal && !(hooks.isBusy && hooks.isBusy())) bot.look(Math.random() * Math.PI * 2, 0); } catch (e) {}
    }, 120000);
  }

  return {
    start() { manualStop = false; halted = false; launch(); },
    stop() {
      manualStop = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      try { cleanupTimers(); if (bot) bot.quit(); } catch (e) {}
      emitState('stopped');
    },
    isHalted: () => halted,
    getBot: () => bot,
    isOnMainServer: () => !!(bot && bot.hp && bot.hp.isOnMainServer),
  };
}

module.exports = { createConnection, kickText, classifyKick };
