'use strict';
// node tests/bench/compare.js <folder of an older version>: speed and memory, older against this one, taking turns.
const { spawn } = require('node:child_process'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const http = require('node:http');
const exe = require('electron'); const here = path.join(__dirname, '..', '..'); const RUNS = Number(process.env.RUNS || 5);
const apps = { before: path.resolve(process.argv[2]), after: here }; const got = { before: [], after: [] };
const page = `<!DOCTYPE html><title>Page</title><style>body{font:16px sans-serif}</style>${'<p>Some words to lay out on the page, with a <a href="/x">link</a>.</p>'.repeat(400)}<script>let n=0;for(let i=0;i<2e6;i++)n+=i%7;document.title=String(n)</script>`;
const site = http.createServer((_q, r) => { r.setHeader('Content-Type', 'text/html'); r.end(page); });
const run = (name, data, warm) => new Promise((done) => {
  const p = spawn(exe, [path.join(__dirname, 'measure.js')], { env: { ...process.env, APP: apps[name], BROWSER_DATA: data, SITE: `http://localhost:${site.address().port}`, T0: String(Date.now()), WARM: warm ? '1' : '' } });
  let text = ''; p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', () => {}); const stop = setTimeout(() => p.kill(), 120000);
  p.on('exit', () => { clearTimeout(stop); const m = /MEASURED (.*)/.exec(text); if (m) got[name].push(JSON.parse(m[1])); done(); });
});
site.listen(0, async () => {
  const data = Object.fromEntries(Object.keys(apps).map((n) => [n, fs.mkdtempSync(path.join(os.tmpdir(), `bench-${n}-`))]));
  for (const n of Object.keys(apps)) await run(n, data[n], true);
  for (let i = 0; i < RUNS; i++) for (const n of i % 2 ? ['after', 'before'] : ['before', 'after']) await run(n, data[n], false);
  const mid = (n, k) => got[n].map((x) => x[k]).sort((a, b) => a - b)[got[n].length >> 1];
  for (const [k, label] of [['start', 'Start, ms'], ['load', 'Open a page in a new tab, ms'], ['memory1', 'Memory with one tab, MB'], ['memory9', 'Memory with nine tabs, MB'], ['idle', 'Processor use when idle, % of one core']]) console.log(`Checked ${label}: ${mid('before', k)} before, ${mid('after', k)} after (all: ${got.before.map((x) => x[k]).join(' ')} | ${got.after.map((x) => x[k]).join(' ')})`);
  process.exit(0);
});
