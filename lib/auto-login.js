'use strict';
// Auto login, taken from Mineflayer-Elytra-Mapper (lib/connection.js, MIT, see LICENSE.elytra-mapper).
//
// How it works (same as the mapper): once per connection, 1 second after the bot first spawns, it types
// `/login <password>`. It never registers (register the account yourself first) and does not read chat, so nothing
// anyone types can make it send the password.

/**
 * @param {object} bot  mineflayer bot
 * @param {object} o    { enabled, password, loginCommand ("/login %s"), delayMs (1000), log }
 */
function attachAutoLogin(bot, o) {
  const log = o.log || (() => {});
  const cmdPattern = o.loginCommand || '/login %s';
  const delayMs = typeof o.delayMs === 'number' ? o.delayMs : 1000;
  let loggedIn = !o.enabled || !o.password; // nothing to do: never hold the bot back
  if (o.enabled && !o.password) log('⚠️ no account.password in config.json, so the bot will not /login.');

  bot.on('spawn', () => {
    if (loggedIn) return;
    loggedIn = true; // once per connection, like the mapper
    setTimeout(() => {
      try { bot.chat(cmdPattern.replace('%s', o.password)); log('🔑 sent /login.'); } catch (e) { /* not connected */ }
    }, delayMs);
  });

  return { isAuthed: () => loggedIn };
}

module.exports = { attachAutoLogin };
