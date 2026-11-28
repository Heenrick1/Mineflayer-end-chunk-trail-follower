'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Vec3 } = require('vec3');
const { createSpawnPortals } = require('../lib/spawn-portals');

function fakeBot(portalAt) {
  const bot = {
    entity: { position: new Vec3(0, 64, 0), onGround: true, isCollidedHorizontally: false },
    registry: { blocksByName: { nether_portal: { id: 99 } } },
    controls: {},
    setControlState(k, v) { this.controls[k] = v; },
    lookAt: async () => {},
    blockAt: (p) => ({ name: p.equals(bot.portal) ? 'nether_portal' : 'air' }),
    findBlocks: () => (bot.portal ? [bot.portal.clone()] : []),
    portal: portalAt,
  };
  return bot;
}

test('walks through two lobby portals, then is done', () => {
  const bot = fakeBot(new Vec3(5, 64, 0));
  const logs = [];
  const p = createSpawnPortals(bot, { startDelaySec: 0, betweenDelaySec: 0 }, (m) => logs.push(m));
  let done = false;
  p.onDone(() => { done = true; });
  p.tick(); p.tick(); p.tick();
  assert.strictEqual(bot.controls.forward, true, 'walks to portal 1');
  p.onServerSwitch(); // the proxy moved us to lobby 2
  assert.strictEqual(p.through(), 1);
  assert.strictEqual(p.finished(), false, 'not done after the first portal');
  bot.portal = new Vec3(-3, 70, 8);
  p.tick(); p.tick(); p.tick();
  assert.strictEqual(bot.controls.forward, true, 'walks to portal 2');
  p.onServerSwitch();
  assert.strictEqual(p.through(), 2);
  assert.ok(p.finished() && done);
});

test('a big position jump also counts as going through', () => {
  const bot = fakeBot(new Vec3(5, 64, 0));
  const p = createSpawnPortals(bot, { count: 1, startDelaySec: 0 }, () => {});
  p.tick(); p.tick(); p.tick();
  bot.entity.position = new Vec3(500, 64, 500);
  p.tick();
  assert.ok(p.finished());
});
