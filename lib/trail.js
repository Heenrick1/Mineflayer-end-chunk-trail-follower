'use strict';
// The trail-following brain. Pure logic, no mineflayer: give it the bot's position, heading and the chunk verdicts,
// and it says where to fly. (That keeps it testable; follower.js feeds it from the live bot.)
//
// What a "chunk trail" is: where a player flew, the server loaded (and so saved) every chunk in their view distance.
// When we fly over that ground later, those chunks come back as OLD while untouched ground comes back as NEW. So a trail
// is a band of old chunks running through new ones, and it usually leads to (or from) somewhere a player goes a lot: a
// base, a stash, a portal.
//
// Modes:
//   scan    no trail in sight: fly straight along the scan heading and look for one
//   approach a trail was spotted: fly to it
//   follow  a trail is in sight: fly to the farthest trail chunk ahead that is CONNECTED to the trail under us
//   gap     the trail stopped: keep the last heading, then circle to look for it, then fly on a bit more
//   (after a gap with nothing found the trail counts as ended: an event is raised and we go back to scan, turned)
//
// What makes the following steady (each one has a setting, see DEFAULTS):
//   - lock on only to a DENSE cluster (lockMinChunks) seen on several decisions in a row (lockConfirmSteps), so a few
//     scattered old chunks never send the bot off
//   - the heading is blended with the direction the last smoothPoints aim points moved in, so it flies a smooth line
//     along the trail instead of lurching at the farthest chunk
//   - chunks too far off the current heading (maxBendDeg) are not picked while there is still trail AHEAD, so it does
//     not hop onto a crossing trail; but when nothing is ahead any more and a real band (turnMinChunks, a long way
//     out) continues to the side or even back, that is a sharp turn and it is followed
//   - when the trail seems to stop it flies straight for refindAfterSec, then circles for circleSec to find it again,
//     and only then flies straight on for gapBlocks
//   - at a fork it takes the branch on the forkBias side (left / right / none)
//
// Angles: `heading` is the math angle atan2(dz, dx) in radians (0 = +X/east, PI/2 = +Z/south).

const DEFAULTS = {
  trailTypes: ['old', 'beingUpdated', 'oldGeneration'], // which verdicts count as "trail"
  scanRadius: 160,        // blocks: look at chunks this far away (about the server's view distance)
  passRadius: 64,         // blocks: trail chunks this close to us (any direction) count as visited: we flew over them
  backRadius: 96,         // blocks: off-heading chunks this close to where we flew earlier are the trail we came along, not a turn
  turnMinChunks: 6,       // a sharp turn: when nothing is ahead, an off-heading band of at least this many chunks...
  turnMinDistance: 80,    // ...reaching at least this far (blocks) is accepted as the new direction of the trail
  anchorRadius: 3,        // chunks: trail chunks this close to us are "the trail under us"
  gapChunks: 2,           // chunks of new ground allowed inside one trail (holes)
  coneDeg: 60,            // prefer trail ahead within this angle of our heading
  maxBendDeg: 90,         // ...follow a bend up to this angle when nothing is straight ahead; anything further off is ignored
  minLookahead: 40,       // blocks: targets closer than this are ignored (we are basically over them)
  lockMinChunks: 10,      // a cluster needs this many old chunks before scan mode will lock on (filters scattered chunks)
  lockConfirmSteps: 2,    // ...and has to be seen on this many decisions in a row
  smoothPoints: 20,       // heading smoothing: average the direction of the last this-many aim points (0 = off)
  smoothWeight: 0.5,      // how much of the smoothed trail direction goes into the heading (0 = aim at the chunk only, 1 = trail direction only)
  refindAfterSec: 5,      // trail stops: fly straight this long, then circle to look for it
  circleSec: 12,          // ...circle for this long (0 = never circle)
  circleDegPerStep: 30,   // ...turning this much per decision while circling
  forkBias: 'none',       // at a fork take the 'left' or 'right' branch ('none' = the longer one)
  forkBiasWeight: 0.35,   // how strongly forkBias counts
  gapBlocks: 400,         // after the circling, fly on this far (straight from where the trail stopped) before calling it ended
  scanTurnDeg: 90,        // when a trail ends for good, turn the scan heading by this much
  maxTurnDegPerStep: 30,  // smooth steering: at most this much heading change per decision
  ignoreSpawnRadius: 15000,// blocks around 0,0 where trails are ignored (spawn is old chunks in every direction)
  prefer: 'away',         // when a new trail is found: 'away' from spawn, 'toward' spawn, or 'forward' (least turning)
  denseFraction: 0.8,     // "base area": this share of the classified chunks around us is trail...
  denseOctants: 7,        // ...and trail chunks lie in at least this many of the 8 directions
  denseMinChunks: 60,     // ...and there are at least this many classified chunks around us
};

const TAU = Math.PI * 2;
const wrap = (a) => { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; };
const key = (x, z) => `${x},${z}`;

function createTrailBrain(options = {}) {
  const o = { ...DEFAULTS, ...options };
  const trailTypes = new Set(o.trailTypes);
  const visited = new Set();
  let mode = 'scan';
  let scanHeading = typeof o.scanHeadingDeg === 'number' ? o.scanHeadingDeg * Math.PI / 180 : null;
  let gapStart = null;       // where the gap began
  let gapHeading = 0;
  let lastTrailPoint = null; // last spot we were over the trail
  let followedBlocks = 0;
  let lastPos = null;
  let approachTarget = null;
  let gapAt = 0;             // when the gap began (ms)
  let lockCount = 0;         // decisions in a row that saw a dense cluster while scanning
  let points = [];           // recent aim points along the trail (for the smoothed direction)
  let crumbs = [];           // where we flew along this trail (every ~16 blocks)
  const lockMin = typeof options.lockMinChunks === 'number' ? options.lockMinChunks
    : typeof options.minTrailChunks === 'number' ? options.minTrailChunks : DEFAULTS.lockMinChunks; // minTrailChunks = the old name
  const sideSign = o.forkBias === 'right' ? 1 : o.forkBias === 'left' ? -1 : 0;
  const events = [];
  const denseCells = new Set();

  function emit(ev) { events.push(ev); }

  /**
   * One decision.
   * @param {object} s { pos:{x,z}, heading, chunks: Map|iterable of [key,type] or {x,z,type} }
   * @returns {{mode, heading, target, reason}}
   */
  function step(s) {
    const pos = s.pos;
    const now = typeof s.now === 'number' ? s.now : Date.now();
    const cur = typeof s.heading === 'number' ? s.heading : 0;
    if (scanHeading === null) scanHeading = defaultScanHeading(pos, cur);
    if (lastPos && mode === 'follow') followedBlocks += Math.hypot(pos.x - lastPos.x, pos.z - lastPos.z);
    lastPos = { x: pos.x, z: pos.z };

    // Gather the trail chunks around us, and a quick picture of the area for the base-area check.
    const trail = new Map(); // key -> {x,z} chunk coords
    let classified = 0, trailCount = 0;
    const octants = new Set();
    const r2 = o.scanRadius * o.scanRadius;
    for (const c of iterChunks(s.chunks)) {
      const cx = c.x * 16 + 8, cz = c.z * 16 + 8;
      const dx = cx - pos.x, dz = cz - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      classified++;
      if (!trailTypes.has(c.type)) continue;
      if (Math.hypot(cx, cz) < o.ignoreSpawnRadius) continue;
      trailCount++;
      if (d2 > 48 * 48) octants.add(Math.floor((wrap(Math.atan2(dz, dx)) + Math.PI) / (TAU / 8)) % 8);
      trail.set(key(c.x, c.z), { x: c.x, z: c.z });
      // passed it: we flew within passRadius of it. (Judged by where we really flew, not by "behind us": after a sharp
      // turn the new leg of the trail is behind our old heading.)
      if (d2 <= o.passRadius * o.passRadius) visited.add(key(c.x, c.z));
    }

    // Base-area check: old ground in (nearly) every direction around us.
    if (classified >= o.denseMinChunks && trailCount / classified >= o.denseFraction && octants.size >= o.denseOctants) {
      const cell = key(Math.floor(pos.x / 512), Math.floor(pos.z / 512));
      if (!denseCells.has(cell)) {
        denseCells.add(cell);
        emit({ type: 'denseArea', x: Math.round(pos.x), z: Math.round(pos.z), trailChunks: trailCount, classified });
      }
    }

    const bcx = Math.floor(pos.x / 16), bcz = Math.floor(pos.z / 16);
    // The trail under us: trail chunks within anchorRadius.
    const anchors = [];
    for (const c of trail.values()) if (Math.max(Math.abs(c.x - bcx), Math.abs(c.z - bcz)) <= o.anchorRadius) anchors.push(c);

    if (mode === 'follow' || mode === 'gap') {
      const last = crumbs[crumbs.length - 1];
      if (!last || Math.hypot(pos.x - last.x, pos.z - last.z) >= 16) { crumbs.push({ x: pos.x, z: pos.z }); if (crumbs.length > 600) crumbs.shift(); }
    }

    if (mode === 'approach') {
      if (anchors.length) {
        mode = 'follow';
        lastTrailPoint = { x: pos.x, z: pos.z };
      } else {
        const again = findCluster(pos, cur, trail, false, Math.min(lockMin, 4));
        if (again) approachTarget = again;
        if (approachTarget && Math.hypot(approachTarget.x - pos.x, approachTarget.z - pos.z) > 32) return out(cur, approachTarget, 'flying to the trail');
        mode = 'scan'; // it was not really there
        approachTarget = null;
        lockCount = 0;
      }
    }

    if (mode === 'follow' || mode === 'gap') {
      let seeds = anchors;
      if (!seeds.length && lastTrailPoint) {
        // drifted off the band a little: grow from the trail chunks nearest the last point we were on it
        const lx = Math.floor(lastTrailPoint.x / 16), lz = Math.floor(lastTrailPoint.z / 16);
        for (const c of trail.values()) if (Math.max(Math.abs(c.x - lx), Math.abs(c.z - lz)) <= o.anchorRadius + o.gapChunks) seeds.push(c);
      }
      const pick = seeds.length ? pickAhead(pos, cur, trail, seeds) : null;
      if (pick) {
        if (mode === 'gap') emit({ type: 'trailResumed', x: Math.round(pos.x), z: Math.round(pos.z) });
        mode = 'follow';
        gapStart = null;
        if (anchors.length) lastTrailPoint = { x: pos.x, z: pos.z };
        return out(cur, aimAt(pos, pick), 'following the trail');
      }
      if (mode === 'follow') {
        mode = 'gap';
        gapStart = { x: pos.x, z: pos.z };
        gapHeading = cur;
        gapAt = now;
        emit({ type: 'trailGap', x: Math.round(pos.x), z: Math.round(pos.z) });
      }
      // gap: fly on along the last heading, circle to look around, and keep looking for any trail cluster
      const gapAge = (now - gapAt) / 1000;
      const circling = o.circleSec > 0 && gapAge >= o.refindAfterSec && gapAge < o.refindAfterSec + o.circleSec;
      const found = findCluster(pos, cur, trail, !circling, Math.min(lockMin, 4));
      if (found) { mode = 'follow'; gapStart = null; points = []; emit({ type: 'trailResumed', x: Math.round(pos.x), z: Math.round(pos.z) }); return out(cur, found, 'trail continues after a gap'); }
      if (circling) {
        const turn = (sideSign || 1) * o.circleDegPerStep * Math.PI / 180;
        return out(cur, aheadPoint(pos, cur + turn, 200), 'lost the trail, circling to find it again');
      }
      if (Math.hypot(pos.x - gapStart.x, pos.z - gapStart.z) < o.gapBlocks) {
        return out(cur, aheadPoint(pos, gapHeading, 200), 'trail has a hole, flying on to find the rest');
      }
      // ended for good
      emit({ type: 'trailEnd', x: Math.round(gapStart.x), z: Math.round(gapStart.z), followedBlocks: Math.round(followedBlocks) });
      mode = 'scan';
      followedBlocks = 0;
      scanHeading = wrap(gapHeading + (o.scanTurnDeg * Math.PI / 180));
      gapStart = null;
      points = [];
      crumbs = [];
      lockCount = 0;
      return out(cur, aheadPoint(pos, scanHeading, 300), 'trail ended, scanning for a new one');
    }

    // scan mode
    const found = findCluster(pos, cur, trail, false, lockMin);
    if (found) lockCount++; else lockCount = 0;
    if (found && lockCount >= o.lockConfirmSteps) {
      mode = 'approach';
      approachTarget = found;
      followedBlocks = 0;
      lockCount = 0;
      points = [];
      crumbs = [];
      emit({ type: 'trailFound', x: Math.round(pos.x), z: Math.round(pos.z), towardX: Math.round(found.x), towardZ: Math.round(found.z) });
      return out(cur, found, 'found a trail');
    }
    // keep out of the spawn zone while scanning
    let h = scanHeading;
    if (Math.hypot(pos.x, pos.z) < o.ignoreSpawnRadius + 200) h = Math.atan2(pos.z, pos.x) || h;
    return out(cur, aheadPoint(pos, h, 300), 'scanning for a trail');

    function out(curHeading, target, reason) {
      let want = Math.atan2(target.z - pos.z, target.x - pos.x);
      const max = o.maxTurnDegPerStep * Math.PI / 180;
      const d = wrap(want - curHeading);
      if (Math.abs(d) > max) want = wrap(curHeading + Math.sign(d) * max);
      return { mode, heading: want, target: { x: Math.round(target.x), z: Math.round(target.z) }, reason };
    }
  }

  // Smooth steering: remember where we aimed, and blend the aim with the direction those points have been moving in.
  // Returns the aim point (projected ahead along the blended direction).
  function aimAt(pos, pick) {
    if (o.smoothPoints > 0) {
      points.push({ x: pick.x, z: pick.z });
      if (points.length > o.smoothPoints) points.shift();
    }
    if (o.smoothPoints <= 0 || points.length < 6 || o.smoothWeight <= 0) return pick;
    const half = Math.floor(points.length / 2);
    const mean = (arr) => ({ x: arr.reduce((a, p) => a + p.x, 0) / arr.length, z: arr.reduce((a, p) => a + p.z, 0) / arr.length });
    const A = mean(points.slice(0, half)), B = mean(points.slice(half));
    if (Math.hypot(B.x - A.x, B.z - A.z) < 8) return pick; // aim points barely moved: no direction to trust
    const trailDir = Math.atan2(B.z - A.z, B.x - A.x);
    const raw = Math.atan2(pick.z - pos.z, pick.x - pos.x);
    if (Math.abs(wrap(raw - trailDir)) > o.coneDeg * Math.PI / 180) { // the trail turned: forget the old direction at once
      points = [{ x: pick.x, z: pick.z }];
      return pick;
    }
    const w = Math.min(1, o.smoothWeight);
    const h = Math.atan2((1 - w) * Math.sin(raw) + w * Math.sin(trailDir), (1 - w) * Math.cos(raw) + w * Math.cos(trailDir));
    return aheadPoint(pos, h, Math.max(120, Math.hypot(pick.x - pos.x, pick.z - pos.z)));
  }

  // Grow the trail from `seeds` (BFS, holes up to gapChunks) and return the best point ahead, or null.
  function pickAhead(pos, cur, trail, seeds) {
    const reach = bfs(trail, seeds);
    // How big is the piece of not-yet-passed trail each chunk belongs to? A bend or a sharp turn is a real band
    // (many chunks); the leftover edge chunks of the band we just flew along are a small scrap and are not a direction.
    const unvisited = new Map();
    for (const [k, c] of reach) if (!visited.has(k)) unvisited.set(k, c);
    const pieceSize = new Map();
    for (const c of unvisited.values()) {
      const k = key(c.x, c.z);
      if (pieceSize.has(k)) continue;
      const piece = bfs(unvisited, [c]);
      for (const kk of piece.keys()) pieceSize.set(kk, piece.size);
    }
    const bigPiece = (c) => (pieceSize.get(key(c.x, c.z)) || 0) >= o.turnMinChunks;
    // the trail we came along: anything within backRadius of where we flew is that trail, not a new direction
    const old = crumbs;
    const br2 = o.backRadius * o.backRadius;
    const alongOurPath = (cx, cz) => old.some((p) => (p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz) <= br2);
    let best = null, bestScore = -Infinity;
    let wide = null, wideScore = -Infinity;
    let turn = null, turnScore = -Infinity, turnCount = 0, turnFar = 0; // off-heading chunks (a possible sharp turn)
    const cone = o.coneDeg * Math.PI / 180;
    for (const c of reach.values()) {
      if (visited.has(key(c.x, c.z))) continue;
      const cx = c.x * 16 + 8, cz = c.z * 16 + 8;
      const dx = cx - pos.x, dz = cz - pos.z;
      const d = Math.hypot(dx, dz);
      if (d < o.minLookahead) continue;
      const sa = wrap(Math.atan2(dz, dx) - cur); // signed: positive = to the right on the map
      const a = Math.abs(sa);
      if (a <= cone) {
        const sc = d * Math.cos(a) + o.forkBiasWeight * d * sideSign * Math.sin(sa); // fork bias: prefer the left/right branch
        if (sc > bestScore) { bestScore = sc; best = c; }
      } else if (!bigPiece(c) || alongOurPath(cx, cz)) {
        continue; // a scrap beside the trail we are on, or the trail we came along: not a direction
      } else if (a <= o.maxBendDeg * Math.PI / 180) {
        const sc = d * (1 + Math.cos(a)) / 2; // a bend: still follow, but prefer less turning
        if (sc > wideScore) { wideScore = sc; wide = c; }
      } else {
        turnCount++;
        turnFar = Math.max(turnFar, d);
        const sc = d * (1 + Math.cos(a)) / 2;
        if (sc > turnScore) { turnScore = sc; turn = c; }
      }
    }
    let c = best || wide;
    // Nothing ahead any more, but a real band continues off to the side (or even back)? Then the trail turned sharply.
    if (!c && turn && turnCount >= o.turnMinChunks && turnFar >= o.turnMinDistance) c = turn;
    return c ? smooth(c, reach) : null;
  }

  // In scan (or gap) mode: find a trail cluster worth following. Returns a target point or null.
  function findCluster(pos, cur, trail, aheadOnly, minChunks) {
    const seen = new Set();
    let bestTarget = null, bestScore = -Infinity;
    for (const c of trail.values()) {
      const k = key(c.x, c.z);
      if (seen.has(k) || visited.has(k)) continue;
      const comp = bfs(trail, [c]);
      for (const kk of comp.keys()) seen.add(kk);
      const fresh = [...comp.values()].filter((q) => !visited.has(key(q.x, q.z)));
      if (fresh.length < minChunks) continue;
      // the cluster's long axis, then its two ends
      const ends = clusterEnds(fresh);
      for (const end of ends) {
        const ex = end.x * 16 + 8, ez = end.z * 16 + 8;
        const dx = ex - pos.x, dz = ez - pos.z;
        const a = Math.abs(wrap(Math.atan2(dz, dx) - cur));
        if (aheadOnly && a > o.coneDeg * Math.PI / 180) continue;
        let sc;
        if (o.prefer === 'away') sc = Math.hypot(ex, ez) - Math.hypot(pos.x, pos.z);
        else if (o.prefer === 'toward') sc = Math.hypot(pos.x, pos.z) - Math.hypot(ex, ez);
        else sc = -a * 100;
        sc += fresh.length; // bigger clusters win ties
        if (sc > bestScore) { bestScore = sc; bestTarget = smooth(end, comp); }
      }
    }
    return bestTarget;
  }

  function bfs(trail, seeds) {
    const reach = new Map();
    const queue = [];
    for (const s of seeds) { const k = key(s.x, s.z); if (!reach.has(k)) { reach.set(k, s); queue.push(s); } }
    const g = o.gapChunks + 1;
    while (queue.length) {
      const c = queue.shift();
      for (let dx = -g; dx <= g; dx++) {
        for (let dz = -g; dz <= g; dz++) {
          if (!dx && !dz) continue;
          const k = key(c.x + dx, c.z + dz);
          if (reach.has(k)) continue;
          const n = trail.get(k);
          if (n) { reach.set(k, n); queue.push(n); }
        }
      }
    }
    return reach;
  }

  // Average a chunk with its trail neighbours so one odd chunk does not jerk the steering. Returns block coords.
  function smooth(c, set) {
    let sx = 0, sz = 0, n = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (set.has(key(c.x + dx, c.z + dz))) { sx += (c.x + dx) * 16 + 8; sz += (c.z + dz) * 16 + 8; n++; }
      }
    }
    return n ? { x: sx / n, z: sz / n } : { x: c.x * 16 + 8, z: c.z * 16 + 8 };
  }

  return {
    step,
    mode: () => mode,
    drainEvents() { return events.splice(0, events.length); },
    visitedCount: () => visited.size,
    setScanHeading(deg) { scanHeading = deg * Math.PI / 180; if (mode !== 'follow') mode = 'scan'; },
    // Everything the brain needs to carry on a trail after a restart (small and JSON-safe).
    exportState() {
      return {
        mode, scanHeading, approachTarget, gapStart, gapHeading, lastTrailPoint, followedBlocks,
        points: points.slice(-40), crumbs: crumbs.slice(-200), visited: [...visited].slice(-4000),
      };
    },
    importState(st, now = Date.now()) {
      if (!st || typeof st !== 'object') return;
      const num = (v) => (typeof v === 'number' && Number.isFinite(v));
      const pt = (p) => p && num(p.x) && num(p.z);
      if (['scan', 'approach', 'follow', 'gap'].includes(st.mode)) mode = st.mode;
      if (num(st.scanHeading)) scanHeading = st.scanHeading;
      approachTarget = pt(st.approachTarget) ? st.approachTarget : null;
      gapStart = pt(st.gapStart) ? st.gapStart : null;
      if (num(st.gapHeading)) gapHeading = st.gapHeading;
      if (mode === 'gap' && !gapStart) mode = 'scan';
      gapAt = now;
      lastTrailPoint = pt(st.lastTrailPoint) ? st.lastTrailPoint : null;
      if (num(st.followedBlocks)) followedBlocks = st.followedBlocks;
      points = Array.isArray(st.points) ? st.points.filter(pt) : [];
      crumbs = Array.isArray(st.crumbs) ? st.crumbs.filter(pt) : [];
      visited.clear();
      for (const k of Array.isArray(st.visited) ? st.visited : []) if (typeof k === 'string') visited.add(k);
      lockCount = 0; lastPos = null;
    },
    reset() { mode = 'scan'; approachTarget = null; points = []; crumbs = []; lockCount = 0; visited.clear(); gapStart = null; lastTrailPoint = null; followedBlocks = 0; },
    options: o,
  };

  function defaultScanHeading(pos, cur) {
    // away from spawn (radially outward) unless we are right at 0,0
    if (Math.hypot(pos.x, pos.z) > 50) return Math.atan2(pos.z, pos.x);
    return cur;
  }
}

function* iterChunks(chunks) {
  if (!chunks) return;
  for (const e of chunks) {
    if (Array.isArray(e)) {
      const [k, type] = e;
      const i = k.indexOf(',');
      yield { x: Number(k.slice(0, i)), z: Number(k.slice(i + 1)), type };
    } else yield e;
  }
}

function aheadPoint(pos, heading, dist) {
  return { x: pos.x + Math.cos(heading) * dist, z: pos.z + Math.sin(heading) * dist };
}

// The two ends of a cluster along its main axis (principal component of the chunk positions).
function clusterEnds(cs) {
  let mx = 0, mz = 0;
  for (const c of cs) { mx += c.x; mz += c.z; }
  mx /= cs.length; mz /= cs.length;
  let sxx = 0, szz = 0, sxz = 0;
  for (const c of cs) { const dx = c.x - mx, dz = c.z - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
  const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  const ux = Math.cos(ang), uz = Math.sin(ang);
  let lo = null, hi = null, lov = Infinity, hiv = -Infinity;
  for (const c of cs) {
    const v = (c.x - mx) * ux + (c.z - mz) * uz;
    if (v < lov) { lov = v; lo = c; }
    if (v > hiv) { hiv = v; hi = c; }
  }
  return lo === hi ? [lo] : [lo, hi];
}

module.exports = { createTrailBrain, clusterEnds, DEFAULTS, wrap };
