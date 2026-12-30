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

// 4. Logins. Notices login fields and what was typed in them when a form is sent, and fills in a login the person
//    picked. Filling happens only when the main process says so; the page can't ask for it.
if (location.protocol === 'http:' || location.protocol === 'https:') {
  const seen = (el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden'; };
  const isPass = (el) => el instanceof HTMLInputElement && (el.type === 'password' || /(current|new)-password/.test(el.autocomplete)); const TEXT = new Set(['text', 'email', 'tel', '']); const NAMED = /user|email|e-mail|login|account|identifier|member/i;
  const isUser = (el) => el instanceof HTMLInputElement && TEXT.has(el.type) && !/search|otp|one-time|code|captcha/i.test(`${el.name} ${el.id} ${el.autocomplete}`); const saysUser = (el) => isUser(el) && (/username|email/.test(el.autocomplete) || NAMED.test(`${el.name} ${el.id} ${el.placeholder}`) || el.type === 'email');
  const fieldsNear = (el) => { const root = el.form || document; return [...root.querySelectorAll('input')].filter(seen); };
  /** The login form around a field: its password fields and the most likely user name. */
  const formOf = (el) => { const all = fieldsNear(el); const passwords = all.filter(isPass); const at = passwords.length ? all.indexOf(passwords[0]) : all.length; const users = all.slice(0, at).filter(isUser); return { passwords, user: users.findLast(saysUser) || (passwords.length ? users.at(-1) : null) || null }; };
  const role = (el) => { if (isPass(el)) return 'password'; if (!isUser(el)) return ''; const f = formOf(el); return f.user === el && (f.passwords.length || /username/.test(el.autocomplete)) ? 'username' : ''; };
  let last = null;
  addEventListener('focusin', (e) => { const el = e.target; if (!e.isTrusted || !(el instanceof HTMLInputElement)) return; const kind = role(el); if (!kind) return; last = el; const r = el.getBoundingClientRect(); const { passwords } = formOf(el); ipcRenderer.send('login-focus', { kind, fresh: /new-password/.test(el.autocomplete) || (kind === 'password' && passwords.length > 1), rect: { x: r.x, y: r.y, width: r.width, height: r.height } }); }, true);
  addEventListener('focusout', (e) => { if (e.isTrusted && e.target === last) ipcRenderer.send('login-blur'); }, true);
  addEventListener('scroll', () => { if (last) ipcRenderer.send('login-blur'); }, { capture: true, passive: true });
  const note = (el) => {
    const f = el instanceof HTMLInputElement ? formOf(el) : formOf([...document.querySelectorAll('input')].filter((x) => seen(x) && (isPass(x) || saysUser(x)) && x.value).at(-1) || document.createElement('input')); const typed = f.passwords.map((p) => p.value).filter(Boolean);
    const password = typed.length > 1 && typed.at(-1) === typed.at(-2) ? typed.at(-1) : typed.length > 1 ? typed[1] : typed[0] || ''; const username = f.user?.value || ''; if (password || username) ipcRenderer.send('login-sent', { username, password });
  };
  addEventListener('submit', (e) => { const i = e.target instanceof HTMLFormElement && [...e.target.querySelectorAll('input')].find((x) => isPass(x) || saysUser(x)); if (i) note(i); }, true);
  addEventListener('keydown', (e) => { if (e.isTrusted) { if (e.key === 'Enter' && role(e.target)) note(e.target); else if (last && e.key !== 'Tab') ipcRenderer.send('login-blur'); } }, true); // many sites send forms with their own script
  addEventListener('click', (e) => { if (!e.isTrusted || !(e.target instanceof Element)) return; const b = e.target.closest('button,input[type=submit],input[type=button],[role=button],a'); if (b && document.querySelector('input[type=password],input[autocomplete*=username],input[type=email]')) note(b.form ? [...b.form.querySelectorAll('input')].find((x) => isPass(x) || saysUser(x)) || b : b); }, true);
  const put = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); for (const t of ['input', 'change']) el.dispatchEvent(new Event(t, { bubbles: true })); };
  ipcRenderer.on('login-fill', (_e, d) => { const el = last?.isConnected ? last : [...document.querySelectorAll('input')].find((x) => role(x) && seen(x)); if (!el) return; const f = formOf(el); if (d.fresh) { const fresh = f.passwords.filter((p) => /new-password/.test(p.autocomplete)); for (const p of fresh.length ? fresh : f.passwords.slice(f.passwords.length > 2 ? 1 : 0)) put(p, d.password); return; } if (f.user && d.username) put(f.user, d.username); if (f.passwords[0]) put(f.passwords[0], d.password); });
  const asking = () => [...document.querySelectorAll('input[type=password]')].some(seen);
  ipcRenderer.on('login-check', () => ipcRenderer.send('login-state', { asking: asking() }));
  const present = () => { if ([...document.querySelectorAll('input')].some((x) => role(x) && seen(x))) ipcRenderer.send('login-form'); }; addEventListener('DOMContentLoaded', () => { present(); setTimeout(present, 1500); }, { once: true });
}

// 5. The Chrome Web Store greys out its button in any browser but Chrome. A working one takes its place.
if (location.hostname === 'chromewebstore.google.com' && window.top === window) {
  let mine = null, theirs = null, state = null, timer = 0;
  const draw = () => {
    const off = 'button[disabled],button[aria-disabled=true]'; let at = document.querySelector('h1'); while (at && !at.querySelector(off)) at = at.parentElement;
    const found = state && at ? [...at.querySelectorAll(off)].find((b) => b !== mine && b.textContent.trim()) : null;
    if (theirs && theirs !== found) { theirs.style.removeProperty('display'); theirs = null; } if (!found) { mine?.remove(); return; }
    if (!mine) { mine = document.createElement('button'); mine.type = 'button'; mine.id = 'add-to-this-browser'; Object.assign(mine.style, { font: '500 14px/20px "Google Sans", Roboto, Arial, sans-serif', height: '40px', padding: '0 24px', border: '0', borderRadius: '20px', background: '#0b57d0', color: '#fff', cursor: 'pointer', whiteSpace: 'nowrap', flex: 'none' }); mine.addEventListener('click', (e) => { if (e.isTrusted && !state?.busy) ipcRenderer.send('store-add'); }); }
    const words = state.busy ? 'Adding' : state.have ? 'Added. Manage extensions' : 'Add to this browser'; if (mine.textContent !== words) mine.textContent = words; mine.disabled = false; mine.style.opacity = state.busy ? '0.6' : '1';
    if (theirs !== found) { theirs = found; found.style.setProperty('display', 'none', 'important'); } if (mine.previousSibling !== found) found.after(mine);
    // Its “Switch to Chrome to install” notice isn't true here.
    for (const b of document.querySelectorAll('button')) {
      if (b === mine || b === found || !/Chrome/.test(b.textContent) || !(b.compareDocumentPosition(found) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      let s = b, up; while ((up = s.parentElement) && !up.contains(found) && !up.querySelector('h1') && up.querySelectorAll('button').length === 1 && up.textContent.length < 250) s = up;
      if (s !== b) s.style.setProperty('display', 'none', 'important');
    }
  };
  const ask = async () => { timer = 0; state = await ipcRenderer.invoke('store-state').catch(() => null); draw(); }; const soon = () => { if (!timer) timer = setTimeout(ask, 120); };
  ipcRenderer.on('store-changed', soon); addEventListener('DOMContentLoaded', () => { soon(); new MutationObserver(soon).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] }); }, { once: true }); addEventListener('visibilitychange', soon);
}
