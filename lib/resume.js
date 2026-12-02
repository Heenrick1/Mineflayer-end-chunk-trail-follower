'use strict';
// Lets the bot pick a trail up again after a restart, a kick, a lobby round trip or a reconnect: the follower saves a
// small state file while it flies, and on the next arrival on the main server decides whether to use it.
const fs = require('fs');
const path = require('path');

const DEFAULTS = { enabled: true, maxAgeMinutes: 30, saveEverySec: 5, arriveRadius: 150, file: '' };

function resolveOptions(user) {
  const o = { ...DEFAULTS, ...(user || {}) };
  for (const k of ['maxAgeMinutes', 'saveEverySec', 'arriveRadius']) if (!(o[k] > 0)) o[k] = DEFAULTS[k];
  return o;
}

function createResumeStore(file) {
  return {
    file,
    save(state) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state));
        fs.renameSync(tmp, file);
        return true;
      } catch (e) { return false; }
    },
    load() {
      try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return s && s.version === 1 ? s : null; } catch (e) { return null; }
    },
    clear() { try { fs.unlinkSync(file); } catch (e) { /* none */ } },
  };
}

/**
 * Decide what to do with a saved state when we arrive on the main server.
 * @param state  saved state: { version, savedAt (ms), dimension, position:{x,y,z}, heading (radians|null), brain }
 * @param now    { dimension, pos:{x,z}, now (ms) }
 * @returns {{ok:boolean, reason:string, distance?:number, target?:{x,z}, near?:boolean}}
 */
function planResume(state, cur, opts) {
  const o = resolveOptions(opts);
  if (!o.enabled) return { ok: false, reason: 'resume is switched off' };
  if (!state || !state.position) return { ok: false, reason: 'nothing saved' };
  const ageMs = (cur.now || Date.now()) - state.savedAt;
  if (!(ageMs >= 0) || ageMs > o.maxAgeMinutes * 60000) return { ok: false, reason: `saved state is too old (${Math.round(ageMs / 60000)} min, limit ${o.maxAgeMinutes})` };
  if (state.dimension !== cur.dimension) return { ok: false, reason: `saved in ${state.dimension}, now in ${cur.dimension}` };
  const distance = Math.hypot(state.position.x - cur.pos.x, state.position.z - cur.pos.z);
  return { ok: true, reason: 'ok', distance, target: { x: state.position.x, z: state.position.z }, near: distance <= o.arriveRadius };
}

// Where to aim while flying back: the spot we left, pushed a bit along the old heading so we arrive already on course.
function returnTarget(state, lead = 100) {
  const h = typeof state.heading === 'number' ? state.heading : null;
  const p = state.position;
  return h === null ? { x: p.x, z: p.z } : { x: p.x + Math.cos(h) * lead, z: p.z + Math.sin(h) * lead };
}

module.exports = { createResumeStore, planResume, returnTarget, resolveOptions, DEFAULTS };
