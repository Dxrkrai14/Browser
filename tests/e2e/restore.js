'use strict';
// Starts the application with a saved session and a link on the command line.
const { app } = require('electron'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const http = require('node:http'); const assert = require('node:assert/strict');
const data = (process.env.BROWSER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-restore-'))); const dir = path.join(data, 'Profiles/Default'); fs.mkdirSync(dir, { recursive: true }); const H = 'http://localhost:8770';
fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ 'startup.mode': 'restore' }));
fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ version: 1, windows: [{ bounds: { x: 10, y: 10, width: 900, height: 600 }, active: 1, tabs: [{ url: `${H}/a`, title: 'A' }, { url: `${H}/c`, title: 'C', entries: [{ url: `${H}/b`, title: 'B' }, { url: `${H}/c`, title: 'C' }], index: 1 }] }, { bounds: { x: 99999, y: 0, width: 900, height: 600 }, active: 0, tabs: [{ url: `${H}/d`, title: 'D' }] }] }));
process.argv.push(`${H}/link`, '--ignored', 'nonsense');
const running = require('../../src/main/index.js'); const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const until = async (f, w) => { for (let i = 0; i < 150; i++) { if (await f()) return; await wait(40); } throw new Error('Timed out: ' + w); };
app.whenReady().then(async () => {
  http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<title>${q.url.slice(1).toUpperCase()}</title>`); }).listen(8770);
  await until(() => running.browser?.windows.length === 2, 'two windows'); const [one, two] = running.browser.windows;
  await until(() => one.active.title === 'C' && one.active.wc.getURL().endsWith('/c'), 'active tab loaded'); assert.equal(one.tabs[0].view, null, 'the other tab sleeps'); assert.equal(one.tabs[0].title, 'A');
  one.active.back(); await until(() => one.active.title === 'B', 'back list restored'); await until(() => two.active.title === 'LINK', 'command-line link opened'); assert.equal(two.tabs.length, 2); assert.ok(two.win.getBounds().x < 5000, 'window is back on screen');
  running.browser.closed.push({ url: `${H}/z`, title: 'Z', at: 0 }); running.browser.reopenClosed(one); await until(() => one.active.title === 'Z', 'reopen');
  console.log('ok   session, back list, sleeping tabs and command-line link restored'); process.exit(0);
}).catch((e) => { console.log('FAIL restore', e.stack); process.exit(1); });
