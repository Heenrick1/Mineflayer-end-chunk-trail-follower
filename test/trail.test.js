'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createTrailBrain, clusterEnds } = require('../lib/trail');

// A 7-chunk wide band of old chunks running east along z = 200 from x = 3000, new chunks around it.
function world(fromX, toX) {
  const m = new Map();
  for (let cx = Math.floor(2800 / 16); cx < Math.floor(4000 / 16); cx++) {
    for (let cz = -10; cz <= 40; cz++) {
      const onTrail = cx * 16 >= fromX && cx * 16 <= toX && Math.abs(cz - 12) <= 3;
      m.set(`${cx},${cz}`, onTrail ? 'old' : 'new');
    }
  }
  return m;
}
const visible = (m, pos, r = 160) => [...m].filter(([k]) => { const [x, z] = k.split(',').map(Number); return Math.hypot(x * 16 + 8 - pos.x, z * 16 + 8 - pos.z) <= r; });

function fly(brain, m, pos, heading, steps, speed = 20) {
  const log = [];
  for (let i = 0; i < steps; i++) {
    const d = brain.step({ pos, heading, chunks: visible(m, pos) });
    heading = d.heading;
    pos = { x: pos.x + Math.cos(heading) * speed, z: pos.z + Math.sin(heading) * speed };
    log.push({ ...d, pos, events: brain.drainEvents() });
  }
  return { pos, heading, log };
}

test('finds a trail while scanning and follows it away from spawn', () => {
  const m = world(3000, 3700);
  const brain = createTrailBrain({ scanHeadingDeg: 90, ignoreSpawnRadius: 100 });
  // start south-west of the trail start, scanning south... no wait: start north of it, heading south (+Z)
  const r = fly(brain, m, { x: 3100, z: 50 }, Math.PI / 2, 60);
  const types = r.log.flatMap((l) => l.events.map((e) => e.type));
  assert.ok(types.includes('trailFound'), 'should spot the trail');
  const followed = r.log.filter((l) => l.mode === 'follow');
  assert.ok(followed.length > 10, 'should spend time following');
  // following means flying east (+X, away from spawn) along z ~ 200
  const mid = followed[Math.floor(followed.length / 2)];
  assert.ok(Math.abs(mid.pos.z - 200) < 80, `should stay on the band, z=${mid.pos.z}`);
  assert.ok(Math.cos(mid.heading) > 0.7, 'should head east');
});

test('reports the end of a trail and goes back to scanning', () => {
  const m = world(3000, 3400);
  const brain = createTrailBrain({ ignoreSpawnRadius: 100, gapBlocks: 200 });
  const r = fly(brain, m, { x: 3050, z: 200 }, 0, 80);
  const ends = r.log.flatMap((l) => l.events).filter((e) => e.type === 'trailEnd');
  assert.strictEqual(ends.length, 1);
  assert.ok(ends[0].x > 3250 && ends[0].x < 3600, `end near the real end, got ${ends[0].x}`);
  assert.strictEqual(r.log[r.log.length - 1].mode, 'scan');
});

test('ignores the old chunks around spawn', () => {
  const m = new Map();
  for (let x = -20; x <= 20; x++) for (let z = -20; z <= 20; z++) m.set(`${x},${z}`, 'old');
  const brain = createTrailBrain({ ignoreSpawnRadius: 15000 });
  const d = brain.step({ pos: { x: 0, z: 0 }, heading: 0, chunks: m });
  assert.strictEqual(d.mode, 'scan');
});

test('cluster ends lie along the long axis', () => {
  const cs = []; for (let x = 0; x < 20; x++) cs.push({ x, z: 5 }, { x, z: 6 });
  const ends = clusterEnds(cs);
  assert.deepStrictEqual(ends.map((e) => e.x).sort((a, b) => a - b), [0, 19]);
});
