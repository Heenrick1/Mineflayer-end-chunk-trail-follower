#!/usr/bin/env node
'use strict';
// Setup wizard: asks a few questions and writes config.json for you. Run it with `npm run setup`
// (start.bat / start.command run it by themselves the first time).
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const FILE = path.join(__dirname, 'config.json');
const EXAMPLE = path.join(__dirname, 'config.example.json');

// One readline for every question. Hidden questions show * instead of what is typed.
function makeAsker() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  let hidden = false;
  const write = rl._writeToOutput ? rl._writeToOutput.bind(rl) : null;
  if (write) {
    rl._writeToOutput = (str) => {
      if (!hidden || str.startsWith(rl.getPrompt ? rl.getPrompt() : '\u0000')) return write(hidden ? rl.getPrompt() + '*'.repeat(rl.line.length) : str);
      if (str.includes('\n') || str.includes('\r')) return write('\n');
      return write('*'.repeat(str.length ? 1 : 0));
    };
  }
  const lines = [];
  let waiting = null;
  rl.on('line', (l) => { if (waiting) { const w = waiting; waiting = null; w(l); } else lines.push(l); });
  const next = () => new Promise((resolve) => { if (lines.length) resolve(lines.shift()); else waiting = resolve; });
  return {
    async ask(q, def) {
      rl.setPrompt(def !== undefined && def !== '' ? `${q} [${def}]: ` : `${q}: `);
      rl.prompt();
      const a = (await next()).trim();
      return a || def || '';
    },
    async askHidden(q) {
      rl.setPrompt(`${q}: `);
      rl.prompt();
      hidden = true;
      const a = await next();
      hidden = false;
      return a.trim();
    },
    close() { rl.close(); },
  };
}

async function runSetup() {
  console.log('\n=== Trail follower setup ===');
  console.log('Answer the questions and press Enter. Press Enter on its own to keep the [default].\n');
  const q = makeAsker();
  let username = '';
  while (!username) username = await q.ask("Bot account's Minecraft name");
  const premium = (await q.ask('Is it a premium (Microsoft / paid) account? y/n', 'n')).toLowerCase().startsWith('y');

  let password = '';
  if (!premium) {
    console.log('\nThe bot types /login <password> for you. It does NOT register new accounts:');
    console.log('if this account is new, join 6b6t with your normal Minecraft first and type /register <password> <password>.');
    while (!password) password = await q.askHidden('Password of the bot account (hidden)');
  } else {
    console.log('\nPremium account: the first time the bot starts it shows a link and a code. Open the link, enter the code and sign in.');
  }

  const webhook = await q.ask('\nDiscord webhook URL for alerts (optional, Enter to skip)', '');
  q.close();

  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8')); } catch (e) { cfg = {}; }
  cfg.account = { username, auth: premium ? 'microsoft' : 'offline', password };
  cfg.bases = { ...(cfg.bases || {}), discordWebhook: webhook };
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2) + '\n');
  console.log(`\nSaved ${FILE}`);
  console.log('Keep that file private: it holds the password. Run setup again any time to change it (npm run setup).\n');
}

if (require.main === module) {
  runSetup().catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { runSetup, FILE };
