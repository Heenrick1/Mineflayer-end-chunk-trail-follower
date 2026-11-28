'use strict';
// Loads config.json (your own copy of config.example.json), fills in defaults and checks it.
// Secrets can also come from environment variables, so they never have to be typed into a file:
//   MC_USERNAME, MC_PASSWORD, DISCORD_WEBHOOK
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULTS = {
  account: { username: '', auth: 'offline', password: '' },
  server: { host: 'mc.6b6t.org', port: 25565, version: '1.21.11', directConnect: false, viewDistance: 'far' },
  login: { autoLogin: true, registerCommand: '/register %s %s', loginCommand: '/login %s', replyDelayMs: 1500, maxTries: 3 },
  connection: {},
  flight: {},
  trail: {},
  detection: {},
  bases: { minScore: 8, discordWebhook: '' },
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

// Random password like THM-Highway-Updater's: no look-alike characters (0/O, 1/l/I).
function generatePassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let pw = '';
  for (let i = 0; i < 14; i++) pw += chars[crypto.randomInt(chars.length)];
  return pw;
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
  if (problems.length) throw new Error('config.json problems:\n  - ' + problems.join('\n  - '));

  // Offline account with auto-login but no password: make one and save it, so the same one is used next time.
  if (cfg.account.auth === 'offline' && cfg.login.autoLogin && !cfg.account.password && !process.env.MC_PASSWORD) {
    cfg.account.password = generatePassword();
    try {
      raw.account = raw.account || {};
      raw.account.password = cfg.account.password;
      fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n');
      cfg.generatedPassword = true;
    } catch (e) { /* could not save: it still works for this run */ }
  }
  cfg.file = file;
  return cfg;
}

module.exports = { loadConfig, DEFAULTS, generatePassword, merge };
