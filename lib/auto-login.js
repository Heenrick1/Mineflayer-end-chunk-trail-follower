'use strict';
// Auto login for cracked (offline-mode) servers, ported from THM-Highway-Updater (Autostart.java + ChatFilter.java).
//
// Login is driven by what the server says: a chat line asking to /login is answered with the login command.
// The bot never registers by itself: a line asking to /register only prints a warning (register the account yourself
// with a normal Minecraft client first). Lines from players (public chat "<name> ..." or whispers) are never answered,
// so nobody can make the bot type its password. After a success line it stops listening; after a wrong-password line
// it stops trying (instead of hammering the server with the same bad password).

const WHISPER = /^\s*\w{2,16} whispers(?: to you)?:/i;
const SUCCESS = ['successfully logged in', 'successfully registered', 'login successful', 'you have been logged in',
  'registration successful', 'successful login'];
const WRONG = ['wrong password', 'incorrect password', 'invalid password'];

function isWhisper(line) { return WHISPER.test(line); }
function isPlayerChat(line) { return line.trim().startsWith('<') || isWhisper(line); }

/**
 * Decide what to do with one chat line. Pure function, easy to test.
 * @returns {{action:'none'|'authed'|'giveup'|'needsRegister'|'send', cmd?:string}}
 */
function decide(line, o) {
  const t = String(line).toLowerCase();
  if (isPlayerChat(t)) return { action: 'none' };
  if (SUCCESS.some((s) => t.includes(s))) return { action: 'authed' };
  if (WRONG.some((s) => t.includes(s))) return { action: 'giveup' };
  if (t.includes('/register') && !t.includes('/login')) return { action: 'needsRegister' };
  if (t.includes('/login')) return { action: 'send', cmd: fmt(o.loginCommand, o.password) };
  return { action: 'none' };
}

// Java String.format with %s placeholders
function fmt(pattern, ...args) {
  let i = 0;
  return String(pattern).replace(/%s/g, () => (i < args.length ? args[i++] : ''));
}

/**
 * @param {object} bot  mineflayer bot
 * @param {object} o    { enabled, password, loginCommand, replyDelayMs, maxTries, log }
 */
function attachAutoLogin(bot, o) {
  const log = o.log || (() => {});
  const opts = { loginCommand: '/login %s', replyDelayMs: 1500, maxTries: 3, ...o };
  let authed = !opts.enabled;
  let tries = 0;
  let timer = null;
  let warnedRegister = false;

  function reset() { authed = !opts.enabled; tries = 0; warnedRegister = false; if (timer) { clearTimeout(timer); timer = null; } }

  function onLine(line, position) {
    if (authed) return;
    if (position === 'chat') return; // signed player chat
    const d = decide(line, opts);
    if (d.action === 'needsRegister') {
      if (!warnedRegister) { warnedRegister = true; log('⚠️ the server wants this account to /register. The bot does not register by itself: log in once with your normal Minecraft, type /register <password> <password>, then put that password in config.json (account.password).'); }
      return;
    }
    if (!opts.password) {
      if (d.action === 'send' && !warnedRegister) { warnedRegister = true; log('⚠️ the server asks for /login but account.password in config.json is empty. Put the account\'s password there and restart.'); }
      return;
    }
    if (d.action === 'authed') { authed = true; if (timer) { clearTimeout(timer); timer = null; } log('🔑 logged in.'); return; }
    if (d.action === 'giveup') { tries = opts.maxTries; log('⚠️ the server says the password is wrong. Fix account.password in config.json (it must match what this account registered with).'); return; }
    if (d.action !== 'send' || tries >= opts.maxTries || timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (authed) return;
      tries++;
      log(`🔑 answering the server's login request (try ${tries}/${opts.maxTries}).`);
      try { bot.chat(d.cmd); } catch (e) { /* not connected */ }
    }, opts.replyDelayMs);
  }

  bot.on('messagestr', onLine);
  bot.on('end', reset);
  return { isAuthed: () => authed, reset };
}

module.exports = { attachAutoLogin, decide, isWhisper, isPlayerChat, fmt };
