'use strict';
// Builds the licences page from what actually ships. Run after changing dependencies: npm run licences
const fs = require('node:fs'); const path = require('node:path'); const { execSync } = require('node:child_process'); const root = path.join(__dirname, '..');
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]); const seen = new Map();
for (const dir of execSync('npm ls --omit=dev --all --parseable', { cwd: root, encoding: 'utf8' }).split(/\r?\n/).slice(1).filter(Boolean)) { const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'))); const f = fs.readdirSync(dir).find((x) => /^(licen[sc]e|copying)/i.test(x)); seen.set(p.name, { name: `${p.name} ${p.version}`, licence: p.license || '', text: f ? fs.readFileSync(path.join(dir, f), 'utf8') : `Licence: ${p.license}` }); }
const extra = [
  ['Electron and Chromium', 'MIT, BSD and others', 'See LICENSE.electron.txt and LICENSES.chromium.html in the program folder.'],
  ['Lucide icons', 'ISC', fs.readFileSync(path.join(root, 'node_modules/lucide-static/LICENSE'), 'utf8')],
  ['EasyList, EasyPrivacy, Cookie Notices, Annoyances', 'GPL-3.0 or CC BY-SA 3.0', 'By the EasyList authors, https://easylist.to/'],
  ['uBlock filters and stand-in scripts', 'GPL-3.0', 'By Raymond Hill and contributors, https://github.com/uBlockOrigin/uAssets and https://github.com/gorhill/uBlock'],
  ['URLhaus filter', 'See source', 'https://gitlab.com/malware-filter/urlhaus-filter, from data by abuse.ch'],
];
const part = (n, l, t) => `<details><summary>${esc(n)} <span>${esc(l)}</span></summary><pre>${esc(t)}</pre></details>`;
fs.writeFileSync(path.join(root, 'build/licences.html'), `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Licences</title><style>:root{color-scheme:light dark}body{font:15px/1.5 "Segoe UI",system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px}summary{padding:8px 0;cursor:pointer}span{opacity:.65}pre{white-space:pre-wrap;font-size:12.5px}</style><h1>Licences</h1><p>This browser is free software under the GNU General Public License, version 3. It comes with no warranty. Source code: <a href="https://github.com/Dxrkrai14/Browser">github.com/Dxrkrai14/Browser</a></p>${part('This browser', 'GPL-3.0', fs.readFileSync(path.join(root, 'LICENSE'), 'utf8'))}<h2>Work by others</h2>${extra.map((x) => part(...x)).join('')}${[...seen.values()].sort((a, b) => a.name.localeCompare(b.name)).map((x) => part(x.name, x.licence, x.text)).join('')}`);
console.log(`${seen.size + extra.length} entries`);
