'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTrailBrain } = require('../lib/trail');
const { createResumeStore, planResume, returnTarget, resolveOptions } = require('../lib/resume');

function world() {
  const m = new Map();
  for (let cx = 175; cx < 250; cx++) for (let cz = -10; cz <= 40; cz++) m.set(`${cx},${cz}`, Math.abs(cz - 12) <= 3 && cx * 16 >= 3000 ? 'old' : 'new');
  return m;
}
const visible = (m, pos, r = 160) => [...m].filter(([k]) => { const [x, z] = k.split(',').map(Number); return Math.hypot(x * 16 + 8 - pos.x, z * 16 + 8 - pos.z) <= r; });
function fly(brain, m, pos, heading, steps) {
  for (let i = 0; i < steps; i++) {
    const d = brain.step({ pos, heading, chunks: visible(m, pos), now: i * 1000 });
    heading = d.heading;
    pos = { x: pos.x + Math.cos(heading) * 20, z: pos.z + Math.sin(heading) * 20 };
  }
  return { pos, heading };
}

const NOW = 1_800_000_000_000;
const state = (over = {}) => ({ version: 1, savedAt: NOW - 5 * 60000, dimension: 'the_end', position: { x: 3500, y: 300, z: 200 }, heading: 0, brain: {}, ...over });

test('a fresh state from the same dimension is resumed, with the distance', () => {
  const p = planResume(state(), { dimension: 'the_end', pos: { x: 0, z: 0 }, now: NOW }, {});
  assert.strictEqual(p.ok, true);
  assert.ok(Math.abs(p.distance - Math.hypot(3500, 200)) < 1e-6);
  assert.strictEqual(p.near, false);
  assert.strictEqual(planResume(state(), { dimension: 'the_end', pos: { x: 3400, z: 180 }, now: NOW }, {}).near, true);
});

test('stale, wrong-dimension, missing and switched-off states are ignored', () => {
  const cur = { dimension: 'the_end', pos: { x: 0, z: 0 }, now: NOW };
  assert.strictEqual(planResume(state({ savedAt: NOW - 31 * 60000 }), cur, {}).ok, false);
  assert.strictEqual(planResume(state({ savedAt: NOW - 31 * 60000 }), cur, { maxAgeMinutes: 60 }).ok, true);
  assert.match(planResume(state({ dimension: 'overworld' }), cur, {}).reason, /overworld/);
  assert.strictEqual(planResume(null, cur, {}).ok, false);
  assert.strictEqual(planResume(state(), cur, { enabled: false }).ok, false);
  assert.strictEqual(planResume(state({ savedAt: NOW + 60000 }), cur, {}).ok, false); // clock went backwards
});

test('the return target is the saved spot pushed along the old heading', () => {
  assert.deepStrictEqual(returnTarget(state({ heading: 0 }), 100), { x: 3600, z: 200 });
  assert.deepStrictEqual(returnTarget(state({ heading: null })), { x: 3500, z: 200 });
});

test('bad option values fall back to the defaults', () => {
  const o = resolveOptions({ maxAgeMinutes: -5, arriveRadius: 'x' });
  assert.strictEqual(o.maxAgeMinutes, 30); assert.strictEqual(o.arriveRadius, 150); assert.strictEqual(o.enabled, true);
});

test('the store saves, loads and clears; garbage files read as nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'res-'));
  const st = createResumeStore(path.join(dir, 'a', 'resume-state.json'));
  assert.strictEqual(st.load(), null);
  assert.strictEqual(st.save(state()), true);
  assert.deepStrictEqual(st.load(), state());
  fs.writeFileSync(st.file, '{not json');
  assert.strictEqual(st.load(), null);
  st.save(state()); st.clear();
  assert.strictEqual(st.load(), null);
});

test('a brain restored from saved state carries on along the trail like the original', () => {
  const m = world();
  const a = createTrailBrain({ scanHeadingDeg: 90, ignoreSpawnRadius: 100 });
  const mid = fly(a, m, { x: 3100, z: 50 }, Math.PI / 2, 30);
  const saved = JSON.parse(JSON.stringify(a.exportState())); // through JSON like the real file
  assert.strictEqual(saved.mode, 'follow');
  // a new process: fresh brain, import, and fly on from the same spot
  const b = createTrailBrain({ scanHeadingDeg: 90, ignoreSpawnRadius: 100 });
  b.importState(saved, 0);
  assert.strictEqual(b.mode(), 'follow');
  assert.strictEqual(b.visitedCount(), a.visitedCount());
  const da = a.step({ pos: mid.pos, heading: mid.heading, chunks: visible(m, mid.pos), now: 100000 });
  const db = b.step({ pos: mid.pos, heading: mid.heading, chunks: visible(m, mid.pos), now: 100000 });
  assert.strictEqual(db.mode, da.mode);
  assert.ok(Math.abs(db.heading - da.heading) < 1e-9);
  // without the saved state a brain would start scanning, not following
  const c = createTrailBrain({ scanHeadingDeg: 90, ignoreSpawnRadius: 100 });
  assert.strictEqual(c.mode(), 'scan');
});

test('importState ignores junk', () => {
  const b = createTrailBrain({});
  b.importState(null);
  b.importState({ mode: 'bogus', points: [1, 'x', { x: 1, z: 2 }], crumbs: 5, visited: [1, '3,4'], approachTarget: { x: 'a' } });
  assert.strictEqual(b.mode(), 'scan');
  assert.strictEqual(b.visitedCount(), 1);
});
