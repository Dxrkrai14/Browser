'use strict';
// Refreshes the filter lists that ship inside the browser. Run before a release: npm run lists
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { LISTS, CLEAN_LINKS } = require('../src/main/privacy/lists'); const { compile } = require('../src/main/privacy/compile');
const out = path.join(__dirname, '../src/main/privacy/data'); fs.mkdirSync(out, { recursive: true });
const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.text(); };
(async () => {
  const sources = [{ id: 'clean-links', kind: 'ad', text: CLEAN_LINKS }];
  for (const l of LISTS.filter((x) => x.on)) { const text = await get(l.url); if (text.length < 5000) throw new Error(`${l.id} looks wrong`); fs.writeFileSync(path.join(out, `${l.id}.txt.gz`), zlib.gzipSync(text, { level: 9 })); sources.push({ ...l, text }); }
  const resources = await get('https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/resources.json'); fs.writeFileSync(path.join(out, 'resources.json.gz'), zlib.gzipSync(resources, { level: 9 }));
  const b = compile({ sources, resources }); fs.writeFileSync(path.join(out, 'prebuilt.bin'), b); console.log('Compiled', (b.length / 1e6).toFixed(1), 'MB');
})().catch((e) => { console.error(e); process.exit(1); });
