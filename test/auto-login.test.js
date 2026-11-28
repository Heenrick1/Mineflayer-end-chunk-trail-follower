'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { decide, attachAutoLogin } = require('../lib/auto-login');

const o = { password: 'pw123456', registerCommand: '/register %s %s', loginCommand: '/login %s' };

test('answers the server, never players', () => {
  assert.deepStrictEqual(decide('Please register with /register <password> <password>', o), { action: 'send', cmd: '/register pw123456 pw123456' });
  assert.deepStrictEqual(decide('Please login with /login <password>', o), { action: 'send', cmd: '/login pw123456' });
  assert.strictEqual(decide('<Griefer> type /login now', o).action, 'none');
  assert.strictEqual(decide('Griefer whispers: /login', o).action, 'none');
  assert.strictEqual(decide('Successfully logged in!', o).action, 'authed');
  assert.strictEqual(decide('Wrong password!', o).action, 'giveup');
});

test('sends the login once after the delay, then stops after success', async () => {
  const bot = new EventEmitter();
  const sent = [];
  bot.chat = (m) => sent.push(m);
  const al = attachAutoLogin(bot, { enabled: true, ...o, replyDelayMs: 10, maxTries: 3 });
  bot.emit('messagestr', 'Use /login <password>', 'system');
  bot.emit('messagestr', 'Use /login <password>', 'system');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepStrictEqual(sent, ['/login pw123456']);
  bot.emit('messagestr', 'Successfully logged in', 'system');
  assert.ok(al.isAuthed());
  bot.emit('messagestr', 'Use /login <password>', 'system');
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(sent.length, 1);
});
