'use strict';
// Loads config.json (your own copy of config.example.json), fills in defaults and checks it.
// Secrets can also come from environment variables, so they never have to be typed into a file:
//   MC_USERNAME, MC_PASSWORD, DISCORD_WEBHOOK
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  account: { username: '', auth: 'offline', password: '' },
  server: { host: 'mc.6b6t.org', port: 25565, version: '1.21.11', directConnect: false, viewDistance: 'far' },
  login: { autoLogin: true, loginCommand: '/login %s', delayMs: 1000 },
  connection: {},
  flight: {},
  trail: {},
  detection: {},
  bases: { minScore: 8, discordWebhook: '', savedChunksFile: '', findingsLog: '', saveChunkData: true, chunkDataDir: '' },
  baseFinder: {},
  resume: {},
  web: { enabled: true, host: '127.0.0.1', port: 3000 },
  dataDir: './data',
  logFile: './bot.log',
};

function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], v) : v;
  }
  return out;
}

function loadConfig(file = path.join(process.cwd(), 'config.json')) {
  if (!fs.existsSync(file)) {
    const err = new Error(`No config file at ${file}. Copy config.example.json to config.json and fill in your bot's username (see README step 4).`);
    err.code = 'NO_CONFIG';
    throw err;
  }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    throw new Error(`config.json is not valid JSON: ${e.message}. Check for a missing comma or quote (you can paste it into jsonlint.com).`);
  }
  const cfg = merge(DEFAULTS, raw);
  if (process.env.MC_USERNAME) cfg.account.username = process.env.MC_USERNAME;
  if (process.env.MC_PASSWORD) cfg.account.password = process.env.MC_PASSWORD;
  if (process.env.DISCORD_WEBHOOK) cfg.bases.discordWebhook = process.env.DISCORD_WEBHOOK;

  const problems = [];
  if (!cfg.account.username || cfg.account.username === 'YourBotName') problems.push('account.username is empty: put your bot account\'s name in config.json');
  if (!['offline', 'microsoft'].includes(cfg.account.auth)) problems.push('account.auth must be "offline" or "microsoft"');
  if (cfg.account.auth === 'offline' && cfg.login.autoLogin && !cfg.account.password) problems.push('account.password is empty: put the password this account uses for /login in config.json (register the account yourself first, see README step 5)');
  if (problems.length) throw new Error('config.json problems:\n  - ' + problems.join('\n  - '));
  cfg.file = file;
  return cfg;
}

module.exports = { loadConfig, DEFAULTS, merge };
