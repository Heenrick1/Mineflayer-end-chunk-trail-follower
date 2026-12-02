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
    const d = brain.step({ pos, heading, chunks: visible(m, pos), now: i * 1000 });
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

// ---- the "better following" behaviour ----
// A world made of any shape: isOn(blockX, blockZ) says whether a chunk centre is on a trail.
function shapeWorld(isOn) {
  const m = new Map();
  for (let cx = 170; cx < 310; cx++) for (let cz = -40; cz <= 70; cz++) m.set(`${cx},${cz}`, isOn(cx * 16 + 8, cz * 16 + 8) ? 'old' : 'new');
  return m;
}

test('does not lock on to a few scattered old chunks', () => {
  const m = shapeWorld((x, z) => [[3200, 200], [3500, 300], [3300, 120], [3600, 260], [3100, 340]].some(([a, b]) => Math.hypot(x - a, z - b) < 10));
  const brain = createTrailBrain({ scanHeadingDeg: 0, ignoreSpawnRadius: 100 });
  const r = fly(brain, m, { x: 3000, z: 200 }, 0, 40);
  assert.ok(r.log.every((l) => l.mode === 'scan'), 'stays in scan mode');
  assert.strictEqual(r.log.flatMap((l) => l.events).filter((e) => e.type === 'trailFound').length, 0);
});

test('locks on to a dense band, but only after seeing it on several decisions in a row', () => {
  const m = shapeWorld((x, z) => x > 3000 && Math.abs(z - 200) <= 40);
  const brain = createTrailBrain({ scanHeadingDeg: 0, ignoreSpawnRadius: 100, lockConfirmSteps: 3 });
  const r = fly(brain, m, { x: 3010, z: 200 }, 0, 6);
  const idx = r.log.findIndex((l) => l.mode !== 'scan');
  assert.ok(idx >= 2, `locked on at decision ${idx}, not before 3 confirmations`);
});

test('stays on its trail where another trail crosses it', () => {
  const m = shapeWorld((x, z) => (x > 3000 && x < 4400 && Math.abs(z - 200) <= 40) || (Math.abs(x - 3500) <= 40 && z > -300 && z < 700));
  const brain = createTrailBrain({ ignoreSpawnRadius: 100 });
  const r = fly(brain, m, { x: 3050, z: 200 }, 0, 40);
  const after = r.log.filter((l) => l.pos.x > 3560);
  assert.ok(after.length > 5);
  for (const l of after) assert.ok(Math.abs(l.pos.z - 200) < 90, `drifted onto the crossing trail: z=${l.pos.z}`);
});

test('steers smoothly along a curving trail (no big heading jumps, stays near the middle)', () => {
  const centre = (x) => 200 + 300 * Math.sin((x - 3000) / 400);
  const m = shapeWorld((x, z) => x >= 3000 && x <= 4800 && Math.abs(z - centre(x)) <= 56);
  const brain = createTrailBrain({ ignoreSpawnRadius: 100 });
  const r = fly(brain, m, { x: 3050, z: 200 }, 0, 70);
  const f = r.log.filter((l) => l.mode === 'follow');
  assert.ok(f.length > 40);
  let worst = 0, maxOff = 0, prev = null;
  for (const l of f) {
    if (prev !== null) { let d = Math.abs(l.heading - prev); if (d > Math.PI) d = 2 * Math.PI - d; worst = Math.max(worst, d); }
    prev = l.heading;
    maxOff = Math.max(maxOff, Math.abs(l.pos.z - centre(l.pos.x)));
  }
  assert.ok(worst < 0.35, `largest heading change ${worst.toFixed(2)} rad`);
  assert.ok(maxOff < 130, `strayed ${Math.round(maxOff)} blocks from the trail middle`);
});

test('circles to look for the trail when it stops, then reports the end', () => {
  const m = shapeWorld((x, z) => x > 3000 && x < 3500 && Math.abs(z - 200) <= 40);
  const brain = createTrailBrain({ ignoreSpawnRadius: 100, refindAfterSec: 3, circleSec: 8, gapBlocks: 200 });
  const r = fly(brain, m, { x: 3050, z: 200 }, 0, 90);
  const reasons = r.log.map((l) => l.reason);
  assert.ok(reasons.some((x) => x.includes('circling')), 'circles');
  const iCircle = reasons.findIndex((x) => x.includes('circling'));
  const iEnd = r.log.findIndex((l) => l.events.some((e) => e.type === 'trailEnd'));
  assert.ok(iEnd > iCircle, 'only reports the end after circling');
  // circling turns steadily one way
  const circ = r.log.filter((l) => l.reason.includes('circling')).map((l) => l.heading);
  assert.ok(Math.abs(circ[circ.length - 1] - circ[0]) > 1, 'heading actually turns while circling');
});

test('circling is off when circleSec is 0', () => {
  const m = shapeWorld((x, z) => x > 3000 && x < 3500 && Math.abs(z - 200) <= 40);
  const brain = createTrailBrain({ ignoreSpawnRadius: 100, circleSec: 0, gapBlocks: 200 });
  const r = fly(brain, m, { x: 3050, z: 200 }, 0, 60);
  assert.ok(!r.log.some((l) => l.reason.includes('circling')));
});

test('fork bias picks the left or right branch', () => {
  const m = shapeWorld((x, z) => {
    if (x <= 3300) return x > 3000 && Math.abs(z - 200) <= 56;
    if (x > 4300) return false;
    return Math.abs(z - 200 + (x - 3300) * 0.577) <= 56 || Math.abs(z - 200 - (x - 3300) * 0.577) <= 56;
  });
  const run = (forkBias) => fly(createTrailBrain({ ignoreSpawnRadius: 100, forkBias }), m, { x: 3050, z: 200 }, 0, 45).pos;
  assert.ok(run('left').z < 200 - 150, 'left = north (-Z)');
  assert.ok(run('right').z > 200 + 150, 'right = south (+Z)');
});

// ---- sharp turns ----
// East leg along z = 200 up to a corner at x = 3600, then a second leg that leaves at `turnDeg` (clockwise = to the right).
function cornerWorld(turnDeg, legLen = 700) {
  const a = turnDeg * Math.PI / 180;
  const ux = Math.cos(a), uz = Math.sin(a);
  return shapeWorld((x, z) => {
    if (x > 3000 && x <= 3600 && Math.abs(z - 200) <= 40) return true;
    const t = (x - 3600) * ux + (z - 200) * uz;                 // distance along the second leg
    const side = Math.abs(-(x - 3600) * uz + (z - 200) * ux);   // distance from its centre line
    return t > 0 && t < legLen && side <= 40;
  });
}

for (const [name, deg] of [['90', 90], ['-90', -90], ['135', 135], ['-135', -135]]) {
  test(`follows a ${name} degree turn instead of calling the trail ended`, () => {
    const m = cornerWorld(deg);
    const brain = createTrailBrain({ ignoreSpawnRadius: 100 });
    const r = fly(brain, m, { x: 3050, z: 200 }, 0, 75);
    const events = r.log.flatMap((l) => l.events).map((e) => e.type);
    assert.ok(!events.includes('trailEnd'), `ended too early: ${events.join(',')}`);
    // it ends up well along the second leg, close to its centre line
    const a = deg * Math.PI / 180;
    const t = (r.pos.x - 3600) * Math.cos(a) + (r.pos.z - 200) * Math.sin(a);
    const side = Math.abs(-(r.pos.x - 3600) * Math.sin(a) + (r.pos.z - 200) * Math.cos(a));
    assert.ok(t > 350, `only ${Math.round(t)} blocks along the second leg`);
    assert.ok(side < 120, `${Math.round(side)} blocks off the second leg`);
  });
}

test('a crossing trail is still ignored while the trail ahead continues', () => {
  const m = shapeWorld((x, z) => (x > 3000 && x < 4400 && Math.abs(z - 200) <= 40) || (Math.abs(x - 3500) <= 40 && z > 200 && z < 800));
  const brain = createTrailBrain({ ignoreSpawnRadius: 100 });
  const r = fly(brain, m, { x: 3050, z: 200 }, 0, 40);
  assert.ok(r.pos.x > 3800 && Math.abs(r.pos.z - 200) < 90, `ended at ${Math.round(r.pos.x)}, ${Math.round(r.pos.z)}`);
});

test('a trail that just ends beside a few leftover chunks is still reported as ended', () => {
  const m = shapeWorld((x, z) => (x > 3000 && x <= 3500 && Math.abs(z - 200) <= 40) || (Math.hypot(x - 3520, z - 330) < 20));
  const brain = createTrailBrain({ ignoreSpawnRadius: 100, gapBlocks: 200 });
  const r = fly(brain, m, { x: 3050, z: 200 }, 0, 70);
  assert.ok(r.log.flatMap((l) => l.events).some((e) => e.type === 'trailEnd'));
});
