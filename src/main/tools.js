'use strict';
// Things to do with the page being looked at: read it without clutter, picture it, pop its video out; and see what
// each tab costs.
const { app, clipboard, shell, ClipboardItem } = require('electron'); const fs = require('node:fs'); const path = require('node:path'); const { scheme } = require('../shared/brand');
const WORLD = 1717; const WEB = /^https?:/; const lib = (f) => fs.readFileSync(path.join(path.dirname(require.resolve('@mozilla/readability')), f), 'utf8'); const TALLEST = 16000;
const VIDEO = `(async()=>{if(document.pictureInPictureElement){await document.exitPictureInPicture();return 'closed'}const v=[...document.querySelectorAll('video')].filter(v=>v.readyState>0&&!v.disablePictureInPicture).sort((a,b)=>(!b.paused-!a.paused)||(b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight))[0];if(!v)return '';await v.requestPictureInPicture();return 'open'})()`;

class Tools {
  constructor(browser) { this.browser = browser; this.articles = new Map(); }
  note(window, text) { window.showOverlay('note', { text }, { x: Math.round(window.win.getContentBounds().width / 2 - 170), y: window.inset.top + 4, width: 340 }, { focus: false }); }

  // ---- reader view. The article is picked out of the page in a separate script world, then rebuilt from plain parts.
  /** The page an address in reader view stands for. */
  original(url) { try { const u = new URL(url); return u.protocol === `${scheme}:` && u.host === 'reader' ? u.searchParams.get('u') || '' : ''; } catch { return ''; } }
  /** Once a page has settled, and only if it's being looked at. Others are checked when they're opened. */
  lookSoon(tab) { tab.readable = false; tab.looked = false; clearTimeout(tab.lookTimer); if (tab.window?.shows(tab)) tab.lookTimer = setTimeout(() => this.look(tab), 500); }
  async look(tab) { if (tab.looked) return; tab.looked = true; tab.readable = false; const { wc } = tab; if (!wc || !WEB.test(wc.getURL()) || new URL(wc.getURL()).pathname === '/') return; const url = wc.getURL(); try { const yes = await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(()=>{const module={exports:{}};${this.checkCode ||= lib('Readability-readerable.js')};return isProbablyReaderable(document)})()` }]); if (tab.wc === wc && !wc.isDestroyed() && wc.getURL() === url && yes === true) { tab.readable = true; tab.window?.changed(); } } catch { /* the page has gone */ } }
  async reader(window) {
    const tab = window.active; if (!tab?.wc) return; const before = this.original(tab.url); if (before) { if (tab.wc.navigationHistory.canGoBack()) tab.back(); else tab.load(before); return; } const url = tab.url; if (!WEB.test(url)) return;
    let a = null; try { a = await tab.wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(()=>{const module={exports:{}};${this.readCode ||= lib('Readability.js')};const r=new Readability(document.cloneNode(true),{charThreshold:250}).parse();return r&&{title:r.title,byline:r.byline,site:r.siteName,content:r.content,dir:r.dir,lang:r.lang,published:r.publishedTime,length:r.length}})()` }]); } catch (e) { console.error('Reader:', e.message); }
    if (!a || typeof a.content !== 'string' || a.content.length > 5e6) { this.note(window, 'There’s no article to show on this page.'); return; } if (tab.url !== url) return;
    const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : ''); this.articles.delete(url); this.articles.set(url, { url, title: text(a.title, 500), byline: text(a.byline, 300), site: text(a.site, 200) || new URL(url).host, content: a.content, dir: a.dir === 'rtl' ? 'rtl' : '', lang: text(a.lang, 20), published: text(a.published, 60), private: tab.profile.private }); if (this.articles.size > 20) this.articles.delete(this.articles.keys().next().value); tab.load(`${scheme}://reader/?u=${encodeURIComponent(url)}`);
  }
  article(tab) { const url = this.original(tab?.wc?.getURL() || ''); const a = this.articles.get(url); if (a && a.private === tab.profile.private) return a; if (WEB.test(url)) tab.load(url); return null; } // after a restart: just open the page

  // ---- screenshots
  capturable(window) { const t = window.active; return t?.wc && t.view && !t.crashed ? t : null; }
  choose(window) { if (!this.capturable(window)) return; const { width } = window.win.getContentBounds(); window.showOverlay('screenshot', { whole: WEB.test(window.active.url) || /^file:/.test(window.active.url) }, { x: width - 8, y: window.inset.top + 4, align: 'right', width: 250 }); }
  async take(window, what) {
    const t = this.capturable(window); if (!t) return; window.hideOverlay(); await new Promise((r) => setTimeout(r, 120)); let image, cut = false;
    if (what === 'whole') {
      const { nativeImage } = require('electron'); const d = t.wc.debugger; const mine = !d.isAttached(); try { if (mine) d.attach('1.3'); const { cssContentSize: s } = await d.sendCommand('Page.getLayoutMetrics'); const height = Math.min(TALLEST, Math.ceil(s.height)); cut = s.height > TALLEST; const r = await d.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.ceil(s.width), height, scale: 1 } }); image = nativeImage.createFromBuffer(Buffer.from(r.data, 'base64')); } catch (e) { console.error('Screenshot:', e.message); } finally { if (mine && d.isAttached()) d.detach(); }
    } else image = await t.wc.capturePage();
    if (!image || image.isEmpty()) { this.note(window, 'This page couldn’t be captured.'); return; } window.shot = { image, title: t.tabState().title, cut };
    if (what === 'area') { const b = t.view.getBounds(); window.showOverlay('area', { image: image.toDataURL() }, { fill: b, x: b.x, y: b.y }); } else this.result(window);
  }
  area(window, r) { const s = window.shot; const f = window.overlayState?.anchor.fill; if (!s || !f) return; const size = s.image.getSize(); const k = size.width / f.width; const n = (v) => Math.max(0, Math.round((Number(v) || 0) * k)); const x = Math.min(n(r?.x), size.width - 1), y = Math.min(n(r?.y), size.height - 1); const width = Math.min(n(r?.width), size.width - x), height = Math.min(n(r?.height), size.height - y); window.hideOverlay(); if (width < 4 || height < 4) return; s.image = s.image.crop({ x, y, width, height }); this.result(window); }
  result(window) { const { image, cut } = window.shot; const { width, height } = image.getSize(); const small = width > 320 ? image.resize({ width: 320, quality: 'good' }) : image; const c = small.getSize(); window.showOverlay('shot', { preview: (c.height > 260 ? small.crop({ x: 0, y: 0, width: c.width, height: 260 }) : small).toDataURL(), width: c.width, height: Math.min(260, c.height), size: `${width} × ${height}`, cut }, { x: window.win.getContentBounds().width - 8, y: window.inset.top + 4, align: 'right', width: 352 }); }
  async copy(window) { if (window.shot) await clipboard.write([new ClipboardItem({ 'image/png': new Blob([window.shot.image.toPNG()], { type: 'image/png' }) })]); }
  save(window) {
    if (!window.shot) return ''; const folder = window.profile.downloads.folderFor('pictures'); fs.mkdirSync(folder, { recursive: true }); const d = new Date(); const two = (n) => String(n).padStart(2, '0'); const base = `${(window.shot.title || 'Page').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Page'} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    for (let i = 0; i < 1000; i++) { const f = path.join(folder, `${base}${i ? ` (${i})` : ''}.png`); try { fs.writeFileSync(f, window.shot.image.toPNG(), { flag: 'wx' }); window.shot.file = f; return f; } catch (e) { if (e.code !== 'EEXIST') throw new Error('The picture couldn’t be saved there'); } } return '';
  }
  show(window) { if (window.shot?.file) shell.showItemInFolder(window.shot.file); }

  // ---- video in its own little window
  async pip(window) { const { wc } = window.active || {}; if (!wc || !WEB.test(wc.getURL())) return; for (const f of wc.mainFrame.framesInSubtree) { try { if (await f.executeJavaScript(VIDEO, true)) return; } catch { /* no video here, or the site doesn't allow it */ } } this.note(window, 'No video on this page can be popped out. Start it playing first.'); }

  // ---- what each tab costs
  usage() {
    const mine = new Map(), own = new Set(); const pid = (wc) => { try { return wc && !wc.isDestroyed() ? wc.getOSProcessId() : 0; } catch { return 0; } };
    for (const w of this.browser.windows) { own.add(pid(w.win.webContents)).add(pid(w.overlay?.webContents)); for (const t of w.tabs) { const p = pid(t.wc); if (!p) continue; if (!mine.has(p)) mine.set(p, []); const s = t.tabState(); mine.get(p).push({ id: t.id, title: w.profile.private ? 'Private tab' : s.title, favicon: w.profile.private ? '' : s.favicon, here: w.active === t, canSleep: t.canSleep(), locked: t.locked }); } }
    const NAMES = { Browser: 'The browser itself', GPU: 'Graphics', 'Network Service': 'Network', 'Audio Service': 'Sound', 'Storage Service': 'Storage' }; const rows = app.getAppMetrics().map((m) => { const tabs = mine.get(m.pid) || []; return { pid: m.pid, tabs, name: tabs.length ? '' : own.has(m.pid) ? 'Tabs, toolbar and panels' : m.type === 'Tab' ? 'Extensions and helpers' : NAMES[m.name] || NAMES[m.type] || m.name || 'Helper', memory: (m.memory.privateBytes || m.memory.workingSetSize) * 1024, cpu: m.cpu.percentCPUUsage }; }).sort((a, b) => b.memory - a.memory);
    return { rows, asleep: this.browser.windows.reduce((n, w) => n + w.tabs.filter((t) => !t.view).length, 0), total: rows.reduce((n, r) => n + r.memory, 0), cpu: rows.reduce((n, r) => n + r.cpu, 0) };
  }
  find(id) { for (const w of this.browser.windows) for (const t of w.tabs) if (t.id === id) return t; return null; }
}
module.exports = { Tools };
