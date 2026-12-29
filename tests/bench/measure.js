'use strict';
// Times one start of the browser at APP and prints what it used. Started by compare.js.
const { app } = require('electron'); const path = require('node:path');
const at = () => Date.now() - Number(process.env.T0); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const running = require(path.join(process.env.APP, 'src', 'main', 'index.js'));
const mb = () => Math.round(app.getAppMetrics().reduce((n, p) => n + (p.memory.privateBytes ?? p.memory.workingSetSize), 0) / 1024);
const cpu = () => app.getAppMetrics().reduce((n, p) => n + (p.cpu.cumulativeCPUUsage || 0), 0);
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
app.whenReady().then(async () => {
  const out = {}; while (!running.browser?.windows[0]) await wait(1);
  const w = running.browser.windows[0]; await w.ready; out.start = at();
  while (!w.active.wc || w.active.loading) await wait(5);
  if (process.env.WARM) { await wait(7000); app.exit(); return; } // only fills the caches
  await wait(16000); out.memory1 = mb(); const c = cpu(); await wait(15000); out.idle = Number(((cpu() - c) / 0.15).toFixed(2));
  const loads = []; for (let i = 0; i < 8; i++) { const s = performance.now(); const t = w.addTab({ url: `${process.env.SITE}/${i}` }); while (!t.wc || !t.wc.getURL() || t.loading) await wait(1); loads.push(Math.round(performance.now() - s)); }
  out.load = median(loads); await wait(6000); out.memory9 = mb();
  console.log(`MEASURED ${JSON.stringify(out)}`); app.exit();
});
