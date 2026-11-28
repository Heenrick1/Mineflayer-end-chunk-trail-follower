'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createFlight } = require('../lib/flight');

// Just enough of a mineflayer bot to walk the take-off state machine.
function fakeBot() {
  const elytra = (used) => ({ name: 'elytra', maxDurability: 432, durabilityUsed: used });
  const slots = [];
  slots[6] = elytra(0);
  const bot = {
    physicsEnabled: true,
    fireworkRocketDuration: 0,
    entity: { position: { x: 5000, y: 70, z: 0, offset() { return this; } }, velocity: { x: 0, y: 0, z: 0 }, onGround: true, yaw: 0, elytraFlying: false },
    inventory: { slots, items: () => slots.filter((s, i) => s && i !== 6) },
    getEquipmentDestSlot: () => 6,
    controls: {},
    looks: [],
    setControlState(k, v) { this.controls[k] = v; },
    clearControlStates() { this.controls = {}; },
    look(yaw, pitch) { this.looks.push({ yaw, pitch }); },
    elytraFly: async () => { if (bot.entity.onGround) throw new Error('Unable to fly from ground'); },
    equip: async (item) => { const i = slots.indexOf(item); slots[i] = slots[6]; slots[6] = item; },
    chat() {},
    blockAt: () => null,
  };
  return { bot, elytra };
}

test('jump take-off: ground -> launch -> deploy -> takeoff -> flying', async () => {
  const { bot } = fakeBot();
  const logs = [];
  const f = createFlight(() => bot, {}, (m) => logs.push(m));
  f.setDimension('the_end');
  f.tick(0);
  assert.strictEqual(f.state(), 'launch');
  f.tick(0);
  assert.strictEqual(bot.controls.jump, true);
  bot.entity.onGround = false; bot.entity.velocity.y = 0.05; // top of the jump
  f.tick(0);
  assert.strictEqual(f.state(), 'deploy');
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(bot.entity.elytraFlying, true);
  f.tick(0);
  assert.strictEqual(f.state(), 'takeoff');
  assert.ok(bot.fireworkRocketDuration > 0, 'boost on');
  bot.entity.position.y = 95;
  bot.fireworkRocketDuration = 0;
  bot.entity.velocity = { x: 1.2, y: 0, z: 0 };
  f.tick(0);
  assert.strictEqual(f.state(), 'flying');
  f.tick(0);
  const last = bot.looks[bot.looks.length - 1];
  assert.ok(last.pitch > 0, 'below the cruise band it climbs');
  // heading 0 (east, +X) -> mineflayer yaw -PI/2
  assert.ok(Math.abs(last.yaw + Math.PI / 2) < 1e-9, `yaw for east, got ${last.yaw}`);
});

test('swaps in a spare elytra before the worn one breaks', async () => {
  const { bot, elytra } = fakeBot();
  bot.inventory.slots[6] = elytra(425);
  bot.inventory.slots[20] = elytra(0);
  const logs = [];
  const f = createFlight(() => bot, {}, (m) => logs.push(m));
  bot.entity.onGround = false; bot.entity.elytraFlying = true; bot.entity.velocity = { x: 1, y: 0, z: 0 };
  bot.entity.position.y = 300;
  f.tick(0); // ground -> deploy (airborne)
  f.tick(0); // deploy -> flying
  f.tick(0); // flying: swap
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(bot.inventory.slots[6].durabilityUsed, 0);
  assert.ok(logs.some((l) => l.includes('swapped in a fresh elytra')));
});
