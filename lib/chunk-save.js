'use strict';
// Saves the raw data of a base chunk: one small gzip file per chunk. The block data is stored exactly as the server sent
// it (already compact, palettes and all), so it can be read again with chunk-reader.js (see readSavedChunk).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readSections } = require('./chunk-reader');

const fileName = (dim, x, z) => `${dim}_${x}_${z}.json.gz`;

function chunkFile(dir, dim, x, z) { return path.join(dir, fileName(dim, x, z)); }

/**
 * @param {string} dir  folder for the files
 * @param {object} c    { dimension, chunkX, chunkZ, minY, height, mcVersion, format:{noSizePrefix,hasFluidCount}, chunkData:Buffer, blockEntities, reasons, at }
 * @returns {string|null} the file written, or null if it already existed / could not be written
 */
function saveChunk(dir, c) {
  const file = chunkFile(dir, c.dimension, c.chunkX, c.chunkZ);
  try {
    if (fs.existsSync(file)) return null;
    fs.mkdirSync(dir, { recursive: true });
    const doc = {
      version: 1, dimension: c.dimension, chunkX: c.chunkX, chunkZ: c.chunkZ, minY: c.minY, height: c.height,
      mcVersion: c.mcVersion, format: c.format || {}, savedAt: c.at || new Date().toISOString(),
      reasons: (c.reasons || []).map((r) => ({ finder: r.finder, label: r.label, count: r.count })),
      // block entities without their NBT: just what and where
      blockEntities: (c.blockEntities || []).map((b) => [b.x, b.y, b.z, b.type !== undefined ? b.type : null]),
      chunkData: Buffer.from(c.chunkData).toString('base64'),
    };
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(doc), { level: 9 }));
    fs.renameSync(tmp, file);
    return file;
  } catch (e) { return null; }
}

/** Reads a saved file back: { meta, sections } where sections are the same objects readSections gives the detector. */
function readSavedChunk(file) {
  const doc = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const data = Buffer.from(doc.chunkData, 'base64');
  const sections = readSections(data, { ...(doc.format || {}), sectionCount: Math.ceil(doc.height / 16) });
  const { chunkData, ...meta } = doc;
  return { meta, sections };
}

module.exports = { saveChunk, readSavedChunk, chunkFile };
