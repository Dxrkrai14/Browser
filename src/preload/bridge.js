'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

// 1. The browser's own pages get one function, checked again in commands.js.
if (location.protocol === 'browser:' && window.top === window) {
  contextBridge.exposeInMainWorld('browser', {
    run: async (name, ...args) => {
      const r = await ipcRenderer.invoke('command', name, ...args);
      if (r.error) throw new Error(r.error);
      return r.value;
    },
    on: (event, fn) => { ipcRenderer.on('event', (_e, name, data) => { if (name === event) fn(data); }); },
    platform: process.platform,
  });
}

// 2. Websites get nothing they can see or call. This only applies the blocker's styles and scripts
//    before the page's own code runs, and hides advert spaces that appear later.
if (location.protocol === 'http:' || location.protocol === 'https:') {
  const plan = ipcRenderer.sendSync('page-start', navigator.userAgent);
  if (plan) {
    if (plan.css) webFrame.insertCSS(plan.css, { cssOrigin: 'user' });
    for (const s of plan.scripts) webFrame.executeJavaScript(`try{${s}\n}catch{}`).catch(() => {});
    if (plan.watch) {
      const seen = new Set(); let queue = { classes: [], ids: [], hrefs: [] }; let timer = 0;
      const note = (list, mark, v) => { if (v && !seen.has(mark + v) && seen.size < 50000) { seen.add(mark + v); queue[list].push(v); } };
      const look = (el) => { note('ids', '#', el.id && String(el.id)); for (const c of el.classList || []) note('classes', '.', c); if (el.localName === 'a') note('hrefs', '>', el.getAttribute('href')); };
      const ask = async () => { timer = 0; const q = queue; if (!q.classes.length && !q.ids.length && !q.hrefs.length) return; queue = { classes: [], ids: [], hrefs: [] }; const css = await ipcRenderer.invoke('page-dom', q).catch(() => ''); if (css) webFrame.insertCSS(css, { cssOrigin: 'user' }); };
      const soon = () => { if (!timer) timer = setTimeout(ask, 60); };
      const start = () => {
        document.querySelectorAll('[id],[class],a[href]').forEach(look); ask();
        new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'attributes') look(m.target); else for (const n of m.addedNodes) if (n.nodeType === 1) { look(n); n.querySelectorAll('[id],[class],a[href]').forEach(look); } } soon(); }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'id'] });
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
    }
  }
}

// 3. Mouse gestures: hold the right button and draw. Only real mouse input counts, never events a page makes up.
if (['http:', 'https:', 'file:', 'browser:'].includes(location.protocol)) {
  const STEP = 28; let g = null; let swallow = false;
  addEventListener('mousedown', (e) => { swallow = false; g = e.isTrusted && e.button === 2 && ipcRenderer.sendSync('gesture-on') ? { x: e.screenX, y: e.screenY, path: '' } : null; }, true);
  addEventListener('mousemove', (e) => {
    if (!g || !e.isTrusted) return; if (!(e.buttons & 2)) { g = null; return; } const dx = e.screenX - g.x, dy = e.screenY - g.y; if (Math.max(Math.abs(dx), Math.abs(dy)) < STEP) return;
    const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : dy > 0 ? 'D' : 'U'; if (d !== g.path.at(-1)) g.path += d; g.x = e.screenX; g.y = e.screenY;
  }, true);
  addEventListener('mouseup', (e) => { if (!g || !e.isTrusted || e.button !== 2) return; const { path } = g; g = null; if (path) { swallow = true; e.preventDefault(); e.stopPropagation(); if (path.length <= 4) ipcRenderer.send('gesture', path); } }, true);
  addEventListener('contextmenu', (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);
}
