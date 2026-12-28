'use strict';
// Connects the vault to web pages. The page's preload script reports login fields and what was typed when a form
// is sent. A password travels the other way only after the person picks it in the browser's own panel, and only to
// the one frame it was offered for, if that frame still shows the same address.
const { generate, originOf } = require('./vault'); const { siteOf } = require('../privacy/site-rules');
const MINUTE = 60000; const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : '');

class Autofill {
  constructor(browser) { this.browser = browser; }
  vault(tab) { return tab.profile.vault; }
  frameOk(frame, tab) { // a login is offered to the page itself, or to a frame of the same site inside it
    let here; try { here = frame.url; } catch { return false; } return !!originOf(here) && (!frame.parent || siteOf(here) === siteOf(tab.wc.getURL()));
  }

  /** A login field was clicked or tabbed into. */
  focused(tab, frame, d) {
    if (!this.frameOk(frame, tab) || tab.window?.active !== tab) return; const v = this.vault(tab); const fresh = d.fresh === true && d.kind === 'password'; const list = v.match(frame.url); const locked = v.state === 'locked';
    tab.login = { frame, origin: originOf(frame.url), list: list.map((e) => e.id) }; tab.window.changed(); if (!list.length && !locked && !fresh) return;
    const r = d.rect || {}; const n = (x) => (Number.isFinite(x) ? x : 0); const z = tab.wc.getZoomFactor(); const b = tab.view.getBounds(); const inside = !frame.parent;
    const anchor = inside ? { x: b.x + n(r.x) * z, y: b.y + (n(r.y) + n(r.height)) * z + 4, above: b.y + n(r.y) * z - 4, width: Math.max(260, Math.min(420, n(r.width) * z)) } : { x: b.x + 12, y: b.y - 8, width: 320 };
    if (anchor.y < b.y - 8 || anchor.y > b.y + b.height) return; this.show(tab, anchor, { fresh }, { focus: false, sticky: true });
  }
  show(tab, anchor, { fresh = false } = {}, how) { const v = this.vault(tab); const l = tab.login; const rows = l.list.map((id) => v.get(id)).filter(Boolean).map((e) => ({ id: e.id, username: e.username, host: new URL(e.origin).host, exact: e.origin === l.origin })); tab.window.showOverlay('logins', { rows, fresh, locked: v.state === 'locked', host: new URL(l.origin).host }, anchor, how); }
  blurred(tab) { setTimeout(() => tab.window?.hideOverlay('logins'), 150); } // leaves time for a click in the panel
  /** Whether the page has a login form: decides if the key shows in the address bar. */
  present(tab, frame) { if (!this.frameOk(frame, tab)) return; tab.login = { frame, origin: originOf(frame.url), list: this.vault(tab).match(frame.url).map((e) => e.id) }; tab.window?.changed(); }
  state(tab) { const l = tab?.login; return l && (l.list.length > 0 || this.vault(tab).state === 'locked') ? { count: l.list.length } : null; }

  live(tab) { const l = tab?.login; if (!l) return null; try { if (l.frame.isDestroyed?.() || originOf(l.frame.url) !== l.origin) return null; } catch { return null; } return l; }
  pick(tab, id) { const l = this.live(tab); if (!l || !l.list.includes(id)) return; const e = this.vault(tab).get(id); if (!e || !this.vault(tab).match(l.frame.url).some((x) => x.id === id)) return; l.frame.send('login-fill', { username: e.username, password: e.password }); if (!tab.profile.private) this.vault(tab).touch(id); tab.window.hideOverlay(); tab.wc.focus(); }
  suggest(tab) { const l = this.live(tab); if (!l) return; const password = generate(20); l.frame.send('login-fill', { password, fresh: true }); tab.window.hideOverlay(); tab.wc.focus(); }

  // ---- offering to save
  /** A form was sent. Held in memory until it's clear the login worked. */
  sent(tab, frame, d) {
    const s = tab.profile.settings; const username = str(d.username, 500).trim(), password = str(d.password, 2000); const origin = this.frameOk(frame, tab) ? originOf(frame.url) : ''; if (!origin) return;
    if (!password) { if (username) tab.lastUser = { site: siteOf(origin), username, at: Date.now() }; return; } // first step of a two-step sign-in
    if (tab.profile.private || !s.get('passwords.offer') || s.get('passwords.never').includes(new URL(origin).host)) return;
    const u = tab.lastUser; tab.candidate = { origin, password, username: username || (u && u.site === siteOf(origin) && Date.now() - u.at < 10 * MINUTE ? u.username : ''), at: Date.now() }; clearTimeout(tab.candidateTimer); tab.candidateTimer = setTimeout(() => this.settle(tab), 2500);
  }
  /** The page moved on or finished loading. If it still asks for a password, the login probably failed. */
  settle(tab) { const c = tab.candidate; if (!c || !tab.wc || tab.wc.isDestroyed()) return; clearTimeout(tab.candidateTimer); if (Date.now() - c.at > MINUTE) { tab.candidate = null; return; } if (tab.wc.isLoadingMainFrame()) { tab.candidateTimer = setTimeout(() => this.settle(tab), 500); return; } tab.candidateTimer = setTimeout(() => { if (tab.candidate === c && tab.wc && !tab.wc.isDestroyed()) tab.wc.mainFrame.send('login-check'); }, 700); }
  checked(tab, stillAsking) { const c = tab.candidate; if (!c) return; tab.candidate = null; if (!stillAsking) this.offer(tab, c); }
  async offer(tab, c) {
    const v = this.vault(tab); if (!tab.window || ['broken', 'locked'].includes(v.state)) return; const mine = v.state === 'open' ? v.list().filter((e) => e.origin === c.origin) : []; const old = mine.find((e) => e.username === c.username);
    if (old?.password === c.password || (!c.username && mine.some((e) => e.password === c.password))) { if (old) v.touch(old.id); return; }
    const host = new URL(c.origin).host; const a = await tab.window.prompt(tab, 'save-login', { host, username: c.username, users: c.username ? [] : mine.map((e) => e.username).filter(Boolean), update: !!old, length: c.password.length }, null); if (!a) return;
    if (a.never) { const s = tab.profile.settings; s.set('passwords.never', [...new Set([...s.get('passwords.never'), host])]); return; } try { v.save({ url: c.origin, username: str(a.username, 500), password: c.password }); } catch (e) { console.error('Login not saved:', e.message); }
  }
}
module.exports = { Autofill };
