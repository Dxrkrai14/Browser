'use strict';
// Plays a video in the browser and answers the questions video.js asks over a local port. Started by video.js.
const { app } = require('electron'); const path = require('node:path'); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const running = require(path.join(__dirname, '..', '..', 'src', 'main', 'index.js')); 
app.whenReady().then(async () => {
  while (!running.browser?.windows[0]) await wait(20); const b = running.browser, w = b.windows[0], X = b.extensions; await w.ready; await wait(1500); const notes = [];
  const with_ = (process.env.EXT || '').split(',').filter(Boolean); X.ask = async () => true; for (const id of with_) try { await X.install(w, id); } catch (e) { notes.push(`${id} ${e.message}`); }
  if (process.env.NOBLOCK) b.profile.settings.set('blocking.on', false);
  await wait(1000); for (const t of w.tabs.filter((x) => x !== w.active)) t.close(); w.active.load(process.env.VIDEO); const tab = w.active;
  require('node:http').createServer(async (req, res) => {
    const q = req.url.slice(1); const { wc } = tab; const say = (o) => res.end(JSON.stringify(o));
    try {
      if (q === 'state') say({ notes, page: await wc.executeJavaScript(process.env.LOOK, true), who: app.getAppMetrics().map((p) => [p.pid, p.type, p.name || p.serviceName || '', require('electron').webContents.getAllWebContents().filter((c) => c.getOSProcessId() === p.pid).map((c) => c.getURL().slice(0, 50)).join(' + ')]) });
      else if (q === 'pressure' || q === 'gc') { wc.debugger.attach('1.3'); if (q === 'gc') await wc.debugger.sendCommand('HeapProfiler.collectGarbage'); else await wc.debugger.sendCommand('Memory.simulatePressureNotification', { level: 'critical' }); wc.debugger.detach(); say({ done: q }); }
      else if (q === 'quit') app.exit();
    } catch (e) { say({ error: e.message }); }
  }).listen(9444, '127.0.0.1');
});
