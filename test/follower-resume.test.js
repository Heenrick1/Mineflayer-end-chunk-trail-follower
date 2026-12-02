'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFollower } = require('../lib/follower');
const { createResumeStore } = require('../lib/resume');

// A follower on a fake bot: checks that a saved state makes it fly back, then hand over to the trail brain.
function setup(state, resume = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-'));
  if (state) createResumeStore(path.join(dir, 'resume-state.json')).save(state);
  const logs = [];
  const bot = { entity: { position: { x: 0, y: 300, z: 0 }, velocity: { x: 0, y: 0, z: 0 }, yaw: 0, onGround: false }, on() {}, once() {} };
  const conn = { getBot: () => bot, isOnMainServer: () => true };
  const detector = { dataRoot: dir, dimension: () => 'the_end', tracker: () => ({ known: () => null, size: () => 0 }), onRecord() {}, bases: () => [] };
  const f = createFollower({ conn, detector, config: { resume, trail: {}, flight: {} }, log: (m) => logs.push(m), notify() {} });
  return { f, bot, logs, dir };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const saved = (over = {}) => ({ version: 1, savedAt: Date.now() - 60000, dimension: 'the_end', position: { x: 3500, y: 300, z: 0 }, heading: 0, brain: { mode: 'follow', visited: ['1,1'] }, ...over });

test('a fresh saved state sends the bot flying back to it', async () => {
  const { f, logs } = setup(saved());
  f.start();
  await wait(1500);
  f.stopLoop();
  assert.ok(logs.some((l) => /resuming: flying back to 3500, 0/.test(l)), logs.join('\n'));
  assert.strictEqual(f.status().mode, 'returning');
});

test('a stale state is ignored and the bot starts fresh', async () => {
  const { f, logs } = setup(saved({ savedAt: Date.now() - 3 * 3600000 }));
  f.start();
  await wait(1500);
  f.stopLoop();
  assert.ok(logs.some((l) => /not resuming the old trail: saved state is too old/.test(l)));
  assert.notStrictEqual(f.status().mode, 'returning');
});

test('resume can be switched off', async () => {
  const { f, logs } = setup(saved(), { enabled: false });
  f.start();
  await wait(1500);
  f.stopLoop();
  assert.ok(!logs.some((l) => /resuming/.test(l)));
});

test('already near the saved spot: the brain state is restored straight away', async () => {
  const { f, logs } = setup(saved({ position: { x: 20, y: 300, z: 0 } }));
  f.start();
  await wait(1500);
  f.stopLoop();
  assert.ok(logs.some((l) => /back on the old trail/.test(l)), logs.join('\n'));
  assert.notStrictEqual(f.status().mode, 'returning');
});
