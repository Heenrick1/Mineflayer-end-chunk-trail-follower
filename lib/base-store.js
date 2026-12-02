'use strict';
// Remembers every chunk where a base was found: one JSON file that is loaded again on the next start, so a chunk is
// only ever listed once ("found again" runs just update its last-seen time). Also appends a readable findings log.
const fs = require('fs');
const path = require('path');

const key = (dim, x, z) => `${dim}:${x},${z}`;

/**
 * @param {object} o { file: path of the JSON file, logFile: path of the text log ('' = none) }
 */
function createBaseStore(o) {
  const file = o.file;
  const logFile = o.logFile || '';
  const byKey = new Map();
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const c of (Array.isArray(data) ? data : data.chunks) || []) {
      if (c && Number.isFinite(c.chunkX) && Number.isFinite(c.chunkZ) && c.dimension) byKey.set(key(c.dimension, c.chunkX, c.chunkZ), c);
    }
  } catch (e) { /* no file yet, or unreadable: start empty */ }

  function writeFile() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, chunks: [...byKey.values()] }, null, 2));
      fs.renameSync(tmp, file);
    } catch (e) { /* disk errors are not fatal */ }
  }

  function appendLog(line) {
    if (!logFile) return;
    try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, line + '\n'); } catch (e) { /* ignore */ }
  }

  return {
    has: (dim, x, z) => byKey.has(key(dim, x, z)),
    get: (dim, x, z) => byKey.get(key(dim, x, z)),
    all: () => [...byKey.values()],
    size: () => byKey.size,
    file,
    /** @returns {boolean} true when this chunk was new to the file */
    add(info) {
      const k = key(info.dimension, info.chunkX, info.chunkZ);
      const now = info.at || new Date().toISOString();
      const old = byKey.get(k);
      if (old) {
        old.lastSeen = now;
        old.timesSeen = (old.timesSeen || 1) + 1;
        writeFile();
        return false;
      }
      byKey.set(k, {
        dimension: info.dimension, chunkX: info.chunkX, chunkZ: info.chunkZ, x: info.x, z: info.z,
        y: info.y === undefined ? null : info.y,
        score: info.score || 0, counts: info.counts || {}, reasons: info.reasons || [],
        firstFound: now, lastSeen: now, timesSeen: 1,
      });
      writeFile();
      const why = (info.reasons && info.reasons.length ? info.reasons.map((r) => r.finder + ': ' + r.label).join('; ') : Object.entries(info.counts || {}).map(([k2, v]) => `${v} ${k2}`).join(', '));
      appendLog(`${now}  ${info.dimension}  chunk ${info.chunkX},${info.chunkZ}  near X ${info.x} Z ${info.z}${info.y != null ? ' Y ' + info.y : ''}  ${why}`);
      return true;
    },
  };
}

module.exports = { createBaseStore };
