'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { attachAutoLogin } = require('../lib/auto-login');

test('sends /login once per connection, 1 s after the first spawn (mapper style)', async () => {
  const bot = new EventEmitter();
  const sent = [];
  bot.chat = (m) => sent.push(m);
  attachAutoLogin(bot, { enabled: true, password: 'pw123456', delayMs: 10 });
  bot.emit('spawn');
  bot.emit('spawn'); // a second spawn (respawn, server switch) does not send it again
  await new Promise((r) => setTimeout(r, 30));
  assert.deepStrictEqual(sent, ['/login pw123456']);
});

test('never registers and ignores chat', async () => {
  const bot = new EventEmitter();
  const sent = [];
  bot.chat = (m) => sent.push(m);
  attachAutoLogin(bot, { enabled: true, password: 'pw123456', delayMs: 10 });
  bot.emit('messagestr', 'Please /register <password> <password>', 'system');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepStrictEqual(sent, []);
});
