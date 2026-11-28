#!/usr/bin/env node
'use strict';
// Start here: `npm start` (or `node index.js`). Reads config.json, connects, and follows chunk trails.
const readline = require('readline');
const { loadConfig } = require('./lib/config');
const { createLogger } = require('./lib/logger');
const { createConnection } = require('./lib/connection');
const { createDetector } = require('./lib/detector');
const { attachAutoLogin } = require('./lib/auto-login');
const { createFollower } = require('./lib/follower');
const { startWeb } = require('./lib/web');

let config;
try {
  config = loadConfig(process.argv[2]);
} catch (e) {
  if (e.code === 'NO_CONFIG' && process.stdin.isTTY && !process.argv[2]) {
    // first run: ask the setup questions, then start for real
    require('./setup').runSetup().then(() => {
      const r = require('child_process').spawnSync(process.execPath, [__filename], { stdio: 'inherit' });
      process.exit(r.status || 0);
    }).catch((err) => { console.error(err.message); process.exit(1); });
    return;
  }
  console.error(`\n❌ ${e.message}\n`);
  process.exit(1);
}

const logger = createLogger({ level: config.logLevel || 'info', file: config.logFile, secrets: [config.account.password, config.bases.discordWebhook] });
const log = (m, level) => (level === 'debug' ? logger.debug(m) : logger.line(m));

// Discord webhook (optional): posts trail ends and possible bases.
const notify = (text) => {
  const url = config.bases.discordWebhook;
  if (!url || typeof fetch !== 'function') return;
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text }) })
    .catch((e) => logger.debug(`discord webhook failed: ${e.message}`));
};

const detector = createDetector({
  dataDir: config.dataDir,
  serverName: config.server.host,
  options: config.detection,
  bases: config.bases,
  log,
  onBase: (info) => follower.onBase(info),
});

let follower = null;
const conn = createConnection({
  config: {
    ...config,
    // connection.js reads these names
    account: { ...config.account },
  },
  log,
  hooks: {
    onBot(bot) {
      detector.attach(bot);
      const al = attachAutoLogin(bot, {
        enabled: config.login.autoLogin && config.account.auth === 'offline',
        password: config.account.password,
        loginCommand: config.login.loginCommand,
        replyDelayMs: config.login.replyDelayMs,
        maxTries: config.login.maxTries,
        log,
      });
      follower.onBot(bot, al);
    },
    isBusy: () => follower && follower.isBusy(),
  },
});

follower = createFollower({ conn, detector, config, log, notify });
follower.start();
if (config.web.enabled) startWeb({ host: config.web.host, port: config.web.port, follower, detector, log });
conn.start();

// Commands you can type into the window while it runs.
const rl = readline.createInterface({ input: process.stdin });
const HELP = 'commands: status | pause | resume | heading <degrees> | say <text> | quit';
log(`⌨️  ${HELP}`);
rl.on('line', (line) => {
  const [cmd, ...rest] = line.trim().split(/\s+/);
  switch ((cmd || '').toLowerCase()) {
    case '': return;
    case 'status': console.log(JSON.stringify(follower.status(), null, 2)); return;
    case 'pause': follower.pause(); return;
    case 'resume': follower.resume(); return;
    case 'heading': {
      const d = Number(rest[0]);
      if (!Number.isFinite(d)) { log('usage: heading <degrees>  (0 = east/+X, 90 = south/+Z, 180 = west/-X, 270 = north/-Z)'); return; }
      follower.setHeading(d); return;
    }
    case 'say': { const b = conn.getBot(); if (b) b.chat(rest.join(' ')); return; }
    case 'quit': case 'exit': case 'stop':
      log('bye.'); conn.stop(); logger.close(); setTimeout(() => process.exit(0), 500); return;
    default: log(HELP);
  }
});
process.on('SIGINT', () => { conn.stop(); logger.close(); setTimeout(() => process.exit(0), 300); });
process.on('uncaughtException', (e) => log(`⚠️ unexpected error (the bot keeps running): ${e.stack || e.message}`));
process.on('unhandledRejection', (e) => logger.debug(`unhandled rejection: ${e && e.message}`));
