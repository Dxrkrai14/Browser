'use strict';
// node tests/bench/video.js <plain|noblock|extensions|chrome|edge>: memory while a video plays, counted as Task Manager does. Windows only.
const { spawn, execFileSync } = require('node:child_process'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const kind = process.argv[2]; const VIDEO = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LOOK = '(()=>{const v=document.querySelector("video");if(v&&v.paused)v.play().catch(()=>{});return {title:document.title,at:v&&Math.round(v.currentTime),size:v&&v.videoWidth+"x"+v.videoHeight,ahead:v&&v.buffered.length?Math.round(v.buffered.end(v.buffered.length-1)-v.currentTime):0,js:Math.round((performance.memory?.usedJSHeapSize||0)/1048576)}})()';
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'video-')); const other = { chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' }[kind];
const child = other ? spawn(other, [`--user-data-dir=${data}`, '--remote-debugging-port=9333', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,820', VIDEO])
  : spawn(require('electron'), ['--autoplay-policy=no-user-gesture-required', path.join(__dirname, 'video-app.js')], { env: { ...process.env, BROWSER_DATA: data, VIDEO, LOOK, NOBLOCK: kind === 'noblock' ? '1' : '', EXT: kind === 'extensions' ? process.env.EXT : '' } });
child.stdout?.on('data', () => {}); child.stderr?.on('data', () => {});
const ask = async (q) => {
  if (!other) return (await fetch(`http://127.0.0.1:9444/${q}`, { signal: AbortSignal.timeout(20000) })).json().catch((e) => ({ error: e.message })); if (q !== 'state') return {};
  const t = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((x) => x.type === 'page' && /youtube/.test(x.url)); if (!t) return { error: 'no page' };
  const s = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { s.onopen = r; }); const got = new Promise((r) => { s.onmessage = (m) => r(JSON.parse(m.data)); }); s.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: LOOK, returnByValue: true, userGesture: true } })); const r = await got; s.close(); return { page: r.result?.result?.value };
};
const memory = () => {
  const all = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', '$p=@{};Get-CimInstance Win32_PerfFormattedData_PerfProc_Process|%{$p[[int]$_.IDProcess]=[long]$_.WorkingSetPrivate};Get-CimInstance Win32_Process|%{[pscustomobject]@{i=$_.ProcessId;p=$_.ParentProcessId;w=$p[[int]$_.ProcessId];v=[long]$_.PrivatePageCount;c=[string]$_.CommandLine}}|ConvertTo-Json -Compress'], { maxBuffer: 1e8 }).toString());
  const mine = new Set([child.pid]); for (let more = true; more;) { more = false; for (const x of all) if (mine.has(x.p) && !mine.has(x.i)) { mine.add(x.i); more = true; } }
  const list = all.filter((x) => mine.has(x.i) && x.w).map((x) => ({ pid: x.i, mb: Math.round(x.w / 1048576), all: Math.round(x.v / 1048576), type: /--extension-process/.test(x.c) ? 'extension' : /--type=([\w-]+)/.exec(x.c)?.[1] || 'main', sub: /--utility-sub-type=[\w]+\.mojom\.(\w+)/.exec(x.c)?.[1] || '' })).sort((a, b) => b.all - a.all); return { total: list.reduce((n, x) => n + x.mb, 0), all: list.reduce((n, x) => n + x.all, 0), list };
};
const show = async (label, detail) => { const s = await ask('state'); const m = memory(); console.log(`Checked ${kind} ${label}: ${m.total} MB in use, ${m.all} MB reserved ${JSON.stringify(s.page || s)}`); if (detail) for (const x of m.list) console.log(`Checked ${kind}    ${x.mb} / ${x.all} MB ${x.type} ${x.sub} ${(s.who || []).find((w) => w[0] === x.pid)?.slice(2).join(' ') || ''}`); };
(async () => {
  await wait(30000); await ask('state'); await wait(30000); await show('after 1 min', true); await wait(90000); await show('after 2.5 min', true);
  if (!other) { console.log('gc', JSON.stringify(await ask('gc'))); await wait(5000); await show('after a clean-up'); console.log('pressure', JSON.stringify(await ask('pressure'))); await wait(8000); await show('after a harder clean-up', true); await wait(60000); await show('one minute later'); }
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone already */ } process.exit(0);
})().catch((e) => { console.log('Checked failed', e.stack); process.exit(1); });
