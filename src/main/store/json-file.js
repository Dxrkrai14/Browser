'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** Read JSON. A damaged file is kept as *.damaged instead of being overwritten or crashing startup. */
function readJson(file, fallback, reviver) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(raw, reviver); } catch {
    try { fs.renameSync(file, file + '.damaged'); } catch { /* nothing more to do */ }
    return fallback;
  }
}

/** Write to a temporary file, then swap it in, so a crash never leaves half a file. */
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
module.exports = { readJson, writeJson };
