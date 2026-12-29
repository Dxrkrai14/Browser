'use strict';
// Reads the package format of the Chrome Web Store. A package is only accepted if it was signed with the key that
// its id is made from, so what's installed is what that extension's developer signed.
const crypto = require('node:crypto'); const zlib = require('node:zlib'); const fs = require('node:fs'); const path = require('node:path');
const LIMIT = 300e6, FILES = 20000; const bad = (why) => new Error(`That extension file can’t be used: ${why}`);

const idFrom = (bytes) => [...bytes.subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15))).join('');
const idOfKey = (der) => idFrom(crypto.createHash('sha256').update(der).digest());
/** The few parts of protocol buffers that the header uses: numbered fields holding bytes. */
function fields(buf) {
  const out = []; let at = 0; const varint = () => { let n = 0, k = 1; for (;;) { if (at >= buf.length || k > 2 ** 35) throw bad('its header is damaged.'); const b = buf[at++]; n += (b & 127) * k; if (b < 128) return n; k *= 128; } };
  while (at < buf.length) { const tag = varint(); if (tag % 8 !== 2) throw bad('its header is damaged.'); const n = varint(); if (at + n > buf.length) throw bad('its header is damaged.'); out.push([Math.floor(tag / 8), buf.subarray(at, at + n)]); at += n; }
  return out;
}
/** @returns {{id:string, key:string, zip:Buffer}} */
function openCrx(buf) {
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'Cr24' || buf.readUInt32LE(4) !== 3) throw bad('it isn’t a Chrome extension package.');
  const size = buf.readUInt32LE(8); if (12 + size > buf.length) throw bad('it’s incomplete.'); const header = fields(buf.subarray(12, 12 + size)); const zip = buf.subarray(12 + size);
  const signed = header.find(([n]) => n === 10000)?.[1]; const crxId = signed && fields(signed).find(([n]) => n === 1)?.[1]; if (crxId?.length !== 16) throw bad('it isn’t signed.'); const id = idFrom(crxId);
  const length = Buffer.alloc(4); length.writeUInt32LE(signed.length); const message = [Buffer.from('CRX3 SignedData\0', 'latin1'), length, signed, zip]; let key = null;
  for (const [n, proof] of header) {
    if (n !== 2 && n !== 3) continue; const p = new Map(fields(proof)); const der = p.get(1), sig = p.get(2); if (!der || !sig) throw bad('its signature is damaged.');
    const v = crypto.createVerify('sha256'); for (const m of message) v.update(m); let good = false; try { good = v.verify({ key: der, format: 'der', type: 'spki' }, sig); } catch { /* not a key */ } if (!good) throw bad('its signature doesn’t match its contents.');
    if (idOfKey(der) === id) key = der;
  }
  if (!key) throw bad('it wasn’t signed by its developer.'); return { id, key: key.toString('base64'), zip };
}

/** Every file in a zip as [name, read()], refusing names that would land outside the folder. */
function unzip(buf) {
  let end = buf.length - 22; while (end >= 0 && end > buf.length - 65558 && buf.readUInt32LE(end) !== 0x06054b50) end--; if (end < 0 || buf.readUInt32LE(end) !== 0x06054b50) throw bad('it’s damaged.');
  const count = buf.readUInt16LE(end + 10); let at = buf.readUInt32LE(end + 16), total = 0; const out = []; if (count > FILES || count === 0xffff) throw bad('it has too many files.');
  for (let i = 0; i < count; i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw bad('it’s damaged.'); const flags = buf.readUInt16LE(at + 8), method = buf.readUInt16LE(at + 10), packed = buf.readUInt32LE(at + 20), full = buf.readUInt32LE(at + 24), n = buf.readUInt16LE(at + 28); const name = buf.toString('utf8', at + 46, at + 46 + n); const local = buf.readUInt32LE(at + 42); const type = (buf.readUInt32LE(at + 38) >>> 16) & 0o170000; at += 46 + n + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (name.endsWith('/')) continue; if (flags & 1 || ![0, 8].includes(method)) throw bad('it’s packed in an unknown way.'); if (type === 0o120000) throw bad('it contains links to other files.');
    if (/[\\:*?"<>|\0]/.test(name) || name.startsWith('/') || name.split('/').some((s) => s === '..' || s === '.' || s === '' || /[. ]$/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s))) throw bad(`it contains a file with an unsafe name (${name.slice(0, 60)}).`);
    total += full; if (total > LIMIT) throw bad('it’s too large.');
    out.push([name, () => { if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw bad('it’s damaged.'); const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28); const raw = buf.subarray(from, from + packed); const data = method ? zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, full) }) : raw; if (data.length !== full) throw bad('it’s damaged.'); return data; }]);
  }
  return out;
}
const parseManifest = (raw) => { try { const text = raw.toString('utf8').replace(/^\ufeff/, ''); try { return JSON.parse(text); } catch { return JSON.parse(text.replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : ''))); } } catch { throw bad('its description is damaged.'); } }; // comments are allowed there
/** Unpack into `dir`, which must not exist yet. The key is written into the manifest so the engine gives it the same id. */
function unpack({ zip, key }, dir) {
  const files = unzip(zip); const manifest = parseManifest((files.find(([n]) => n === 'manifest.json') || [0, () => { throw bad('it has no description.'); }])[1]()); manifest.key = key; delete manifest.update_url;
  const made = new Set(); fs.mkdirSync(dir, { recursive: true });
  for (const [name, read] of files) { if (name.startsWith('_metadata/')) continue; const to = path.join(dir, ...name.split('/')); if (!to.startsWith(dir + path.sep)) throw bad('it contains a file with an unsafe name.'); const d = path.dirname(to); if (!made.has(d)) { fs.mkdirSync(d, { recursive: true }); made.add(d); } fs.writeFileSync(to, name === 'manifest.json' ? JSON.stringify(manifest, null, 2) : read()); }
  return manifest;
}
/** A name such as __MSG_appName__ in the person's language, or the extension's own. */
function translate(text, dir, manifest, langs = ['en']) {
  return String(text ?? '').replace(/__MSG_([\w@]+)__/g, (all, k) => { for (const l of [...langs.flatMap((x) => [x.replace('-', '_'), x.split('-')[0]]), manifest.default_locale]) { if (!l || !/^\w+$/.test(l)) continue; try { const m = parseManifest(fs.readFileSync(path.join(dir, '_locales', l, 'messages.json'))); const hit = Object.entries(m).find(([n]) => n.toLowerCase() === k.toLowerCase()); if (hit) return hit[1].message; } catch { /* not in this language */ } } return all; });
}
module.exports = { openCrx, unzip, unpack, translate, idOfKey, parseManifest };
