'use strict';
const { WebContentsView, dialog } = require('electron');
const path = require('node:path');
const { internalPage, display } = require('./address');
const errorPage = require('./error-page');
const { scheme } = require('../shared/brand');
const { siteOf } = require('./privacy/site-rules');
const { wantsTruth } = require('./privacy/identity');

const ZOOM = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
let nextId = 1;

/** One tab. The page behind it is only created when the tab is first shown, so restored tabs cost almost nothing. */
class Tab {
  constructor(window, { url = `${scheme}://newtab/`, title = '', favicon = '', entries = null, index = 0, openerId = null, load = {}, pinned = false, locked = false, group = null } = {}) {
    this.id = nextId++;
    this.window = window;
    this.profile = window.profile;
    this.view = null;
    this.saved = { url, title, entries, index };
    this.loadInfo = load;
    this.title = title; this.favicon = favicon; this.openerId = openerId;
    this.pinned = pinned; this.locked = locked; this.group = group; this.lastUsed = Date.now(); this.sleeping = false; this.usesMedia = false;
    this.loading = false; this.crashed = false; this.certError = null; this.failed = null;
    this.shield = { count: 0, hosts: new Map() }; this.popups = []; this.lastInput = 0; this.upgrade = null; this.threat = null; this.needsHttp = null; this.allowedThreat = null;
  }
  get wc() { return this.view?.webContents || null; }
  get url() { return this.failed?.url || (this.wc && this.wc.getURL()) || this.saved.url; }
  get webPreferences() {
    return { session: this.profile.session, preload: path.join(__dirname, '..', 'preload', 'bridge.js'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, nodeIntegrationInSubFrames: true /* runs the preload in frames too; Node stays off */, plugins: true, safeDialogs: true, autoplayPolicy: 'document-user-activation-required' };
  }

  /** Create the page. `adopt` is a page the engine already made for window.open(). */
  wake(adopt = null) {
    if (this.view) return;
    this.view = new WebContentsView({ webPreferences: this.webPreferences, ...(adopt ? { webContents: adopt } : {}) });
    this.view.setBackgroundColor('#FFFFFF');
    this.setWebRtc(); this.listen(); if (!adopt || !adopt.isLoadingMainFrame()) this.identify(adopt ? this.saved.url : this.saved.entries?.[this.saved.index]?.url || this.saved.url);
    if (adopt) return;
    const { entries, index, url } = this.saved;
    if (entries?.length) this.wc.navigationHistory.restore({ entries, index: Math.max(0, Math.min(index, entries.length - 1)) }).catch(() => {});
    else this.load(url, this.loadInfo);
  }
  load(url, info = {}) {
    this.loadInfo = info; this.failed = null; this.crashed = false;
    if (!this.view) { this.saved = { url, title: '', entries: null, index: 0 }; this.wake(); this.window.attach(this); return; }
    if (!this.wc.isLoadingMainFrame()) this.identify(url);
    this.wc.loadURL(url).catch(() => {}); // failures arrive through did-fail-load
  }

  setWebRtc() { this.wc?.setWebRTCIPHandlingPolicy({ normal: 'default', public: 'default_public_interface_only', proxy: 'disable_non_proxied_udp' }[this.profile.settings.get('privacy.webrtc')]); }

  /** Have the engine use the right user agent for an address. Only safe between loads: during one, the engine would reload the old page. */
  identify(url) { const { wc } = this; if (!wc || wc.isDestroyed()) return; const agent = this.profile.guard.agentFor(url); if (wc.getUserAgent() !== agent) wc.setUserAgent(agent); }

  // ---- automatic HTTPS
  upgradeStarted() { clearTimeout(this.upgradeTimer); this.upgradeTimer = setTimeout(() => { if (this.upgrade && this.wc && !this.wc.isDestroyed() && this.loading && !this.wc.getURL().startsWith(`https://${this.upgrade.host}`)) this.withoutHttps(); }, 7000); }
  /** The secure version failed. Returns true when the unencrypted one is being opened instead. */
  withoutHttps() {
    clearTimeout(this.upgradeTimer); const { host, url } = this.upgrade; this.upgrade = null;
    if (this.profile.settings.get('security.https') === 'only') { this.needsHttp = { host, url }; return false; }
    this.profile.guard.http.add(host); this.load(url, this.loadInfo); return true;
  }

  // ---- pop-ups
  /** One window per click or key press; anything else is held back and listed under the shield. */
  popupAllowed(url) {
    const { settings, rules, blocker, guard, stats } = this.profile; const page = this.wc.getURL(); const site = siteOf(page);
    if (!site || !settings.get('blocking.popups') || rules.get(site, 'popups') === 'allow') return true;
    const asked = Date.now() - this.lastInput < 5000; this.lastInput = 0; const ad = guard.blocks(site) && /^https?:/.test(url) && siteOf(url) !== site ? blocker.check(url, 'subFrame', page) : null;
    if (asked && !ad?.kind) return true;
    if (ad?.kind) stats.add(site, new URL(url).hostname, ad.kind, 'subFrame');
    this.popups.push(url); if (this.popups.length > 20) this.popups.shift(); this.window.changed(); return false;
  }

  listen() {
    const { wc } = this; const changed = () => this.window?.changed();
    this.window.browser.extensions.watch(this); wc.on('focus', () => { const w = this.window; if (w && w.active !== this && w.shows(this)) w.activate(this, { focus: false }); }); // the other half of a split view
    wc.on('did-start-loading', () => { this.loading = true; changed(); });
    wc.on('did-stop-loading', () => { this.window?.browser.tools.lookSoon(this); this.loading = false; if (/^http/.test(wc.getURL())) this.identify(wc.getURL()); changed(); });
    wc.on('did-start-navigation', (e) => {
      if (e.isMainFrame && !e.isSameDocument) {
        this.readable = false; this.popups = []; this.login = null; this.window?.hideOverlay('logins');
        this.failed = null; if (this.crashed) { this.crashed = false; this.window?.layout(); }
        this.window?.navigationStarted(this); changed(); }
    });
    wc.on('did-navigate', (_e, url) => {
      const nav = wc.navigationHistory; this.title = nav.getEntryAtIndex(nav.getActiveIndex())?.title || ''; // known already when going back or waking up
      this.favicon = this.profile.favicons.get(url); this.certError = null; this.threat = null; this.needsHttp = null; this.upgrade = null; clearTimeout(this.upgradeTimer);
      this.view.setBackgroundColor(internalPage(url) ? '#00000000' : '#FFFFFF');
      this.remember(url); changed();
    });
    wc.on('did-stop-loading', () => { if (this.candidate) this.window?.browser.autofill.settle(this); });
    wc.on('did-navigate-in-page', (_e, url, main) => { if (main) { this.remember(url); changed(); } });
    wc.on('page-title-updated', (_e, title) => { this.title = title; if (!this.failed && !this.profile.private) this.profile.history.setTitle(wc.getURL(), title); changed(); });
    wc.on('page-favicon-updated', async (_e, icons) => {
      const page = wc.getURL(); const data = await this.profile.favicons.load(page, icons);
      if (data && this.wc && !wc.isDestroyed() && wc.getURL() === page) { this.favicon = data; changed(); }
    });
    wc.on('did-fail-load', (_e, code, name, url, main) => {
      if (!main || code === -3) return; // -3: stopped by the user or replaced by another load
      if (this.upgrade && !this.needsHttp && !this.threat && url.startsWith('https:') && new URL(url).host === this.upgrade.host && ![-105, -106, -137].includes(code) && this.withoutHttps()) return;
      if (this.threat && this.threat.url !== url) this.threat = null; if (this.needsHttp && code === -20) url = this.needsHttp.url;
      this.failed = { url, code }; this.favicon = '';
      this.title = display(url);
      wc.executeJavaScript(errorPage.script(errorPage.explain(code, name, url, { engine: this.profile.settings.engine(), ...this.loadInfo, threat: this.threat, needsHttp: this.needsHttp, dns: this.profile.settings.get('security.dns') !== 'system' }))).catch(() => {});
      changed();
    });
    wc.on('certificate-error', (event, url, error, cert, done, isMain) => {
      let host; try { host = new URL(url).host; } catch { host = url; }
      const key = `${host}|${cert.fingerprint}`;
      if (this.window.browser.trustedCerts.has(key)) { event.preventDefault(); done(true); return; }
      if (isMain !== false) this.certError = { key, host, error, issuer: cert.issuerName };
    });
    wc.on('audio-state-changed', changed);
    wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') { this.crashed = true; this.loading = false; this.window?.layout(); changed(); } });
    wc.on('unresponsive', async () => {
      if (this.askingHang || !this.window) return; this.askingHang = true;
      const { response } = await dialog.showMessageBox(this.window.win, { type: 'warning', message: 'This page has stopped responding.', detail: this.title || this.url, buttons: ['Wait', 'Stop the page'], defaultId: 0, cancelId: 0 });
      this.askingHang = false;
      if (response === 1 && this.wc && !wc.isDestroyed()) wc.forcefullyCrashRenderer();
    });
    wc.on('will-prevent-unload', (e) => {
      if (this.sleeping) { this.sleeping = false; return; } // unsaved work: leave the page awake
      const r = dialog.showMessageBoxSync(this.window.win, { type: 'question', message: 'Leave this page?', detail: 'Changes you made may not be saved.', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1 });
      if (r === 0) e.preventDefault();
    });
    // A website may never open the browser's own pages, which can change settings.
    const guard = (e) => { if (e.url?.startsWith(`${scheme}:`) && !wc.getURL().startsWith(`${scheme}:`)) e.preventDefault(); };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    wc.on('will-navigate', (e) => { if (e.isMainFrame !== false && !e.defaultPrevented && !wc.isLoadingMainFrame()) this.identify(e.url); });
    // Sent on to Google's sign-in by another site: ask for that page again with the true user agent. Pop-ups keep their link to the page that opened them.
    wc.on('will-redirect', (e) => {
      if (!e.isMainFrame || e.defaultPrevented || !wantsTruth(e.url) || wc.getUserAgent() === this.profile.guard.agentFor(e.url) || wc.opener) return;
      e.preventDefault(); const { url } = e; setImmediate(() => { if (this.wc && !wc.isDestroyed()) this.load(url, { ...this.loadInfo, typed: false }); });
    }); wc.on('will-frame-navigate', guard);
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (url.startsWith(`${scheme}:`) && !wc.getURL().startsWith(`${scheme}:`)) return { action: 'deny' };
      if (!this.popupAllowed(url)) return { action: 'deny' };
      return {
        action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: { webPreferences: this.webPreferences },
        createWindow: (options) => {
          const tab = this.window.addTab({ url, openerId: this.id, activate: disposition !== 'background-tab', after: this, adopt: options.webContents || null });
          tab.wake(); return tab.wc;
        },
      };
    });
    wc.on('input-event', (_e, input) => { if (['mouseDown', 'mouseUp', 'rawKeyDown', 'keyDown', 'gestureTap', 'touchEnd'].includes(input.type)) this.lastInput = Date.now(); });
    wc.on('zoom-changed', (_e, dir) => this.zoom(dir === 'in' ? 1 : -1));
    wc.on('enter-html-full-screen', () => this.window?.setPageFullscreen(true));
    wc.on('leave-html-full-screen', () => this.window?.setPageFullscreen(false));
    wc.on('update-target-url', (_e, url) => { if (this.window?.active === this) this.window.showLink(url); });
    wc.on('context-menu', (_e, params) => this.window?.browser.menus.page(this, params));
    wc.on('before-input-event', (e, input) => this.window?.browser.actions.handleReserved(e, input, this.window));
    wc.on('found-in-page', (_e, r) => { if (r.finalUpdate) this.window?.sendOverlay('find-result', { at: r.activeMatchOrdinal, of: r.matches }); });
    wc.on('login', (event, _details, auth, done) => { event.preventDefault(); this.window.askLogin(this, auth).then((a) => (a ? done(a.user, a.password) : done())); });
    wc.on('destroyed', () => {
      this.view = null; if (!this.sleeping) { this.window?.tabGone(this); return; }
      this.sleeping = false; this.loading = false; if (this.window?.active === this) { this.wake(); this.window.attach(this); } changed();
    });
  }

  remember(url) {
    if (!this.profile.private && this.profile.settings.get('history.record') && url !== this.lastRemembered) this.profile.history.record(url, { typed: !!this.loadInfo.typed });
    this.lastRemembered = url; this.loadInfo = { ...this.loadInfo, typed: false };
  }
  /** Directions drawn with the right mouse button held. */
  gesture(path) { const id = this.profile.settings.get('gestures.on') && this.profile.settings.get('gestures.map')[path]; if (id && this.window) { this.window.activate(this); this.window.browser.actions.run(id, this.window); } return !!id; }
  zoom(step) {
    if (!this.wc) return;
    const now = this.wc.getZoomFactor(); let next = 1;
    if (step > 0) next = ZOOM.find((z) => z > now + 0.01) || ZOOM.at(-1);
    if (step < 0) next = [...ZOOM].reverse().find((z) => z < now - 0.01) || ZOOM[0];
    this.wc.setZoomFactor(next); this.window.changed();
  }
  back() { this.wc?.navigationHistory.goBack(); }
  forward() { this.wc?.navigationHistory.goForward(); }
  reload(hard = false) { if (this.crashed || !hard) this.wc?.reload(); else this.wc?.reloadIgnoringCache(); }
  close() { if (this.wc && !this.crashed) this.wc.close({ waitForBeforeUnload: true }); else if (this.wc) this.wc.close(); else this.window.tabGone(this); }

  /** Close the page but keep the tab. Its place on the page, form contents and Back list return when it's opened again. */
  canSleep() {
    if (this.window?.compact) return false;
    const { wc } = this; if (!wc || this.sleeping || this.window?.shows(this) || this.loading || this.crashed || this.failed || this.locked || this.usesMedia || !/^https?:/.test(wc.getURL())) return false;
    const host = new URL(wc.getURL()).hostname; return !wc.isCurrentlyAudible() && !wc.isDevToolsOpened() && !this.profile.settings.get('tabs.neverSleep').some((s) => host === s || host.endsWith(`.${s}`));
  }
  sleep() {
    if (!this.canSleep()) return false; const nav = this.wc.navigationHistory; const all = nav.getAllEntries(); const at = nav.getActiveIndex(); const start = Math.max(0, at - 25);
    this.saved = { url: this.wc.getURL(), title: this.title, entries: all.slice(start, at + 25), index: at - start }; this.sleeping = true; this.wc.close({ waitForBeforeUnload: true }); return true;
  }

  /** Enough to bring the tab back later, with its Back and Forward lists. */
  snapshot() { return { ...this.place(), ...(this.pinned ? { pinned: true } : {}), ...(this.locked ? { locked: true } : {}), ...(this.group ? { group: this.group } : {}) }; }
  place() {
    if (!this.wc) return { url: this.saved.url, title: this.title, entries: this.saved.entries?.map(({ url, title }) => ({ url, title })) || null, index: this.saved.index };
    const nav = this.wc.navigationHistory;
    const all = nav.getAllEntries().map(({ url, title }) => ({ url, title })); let index = nav.getActiveIndex();
    const start = Math.max(0, index - 25); const entries = all.slice(start, index + 25); index -= start;
    return { url: this.url, title: this.title, entries: entries.length ? entries : null, index };
  }
  security() {
    const url = this.url;
    if (this.failed && this.threat) return 'harmful'; if (this.failed && this.needsHttp) return 'nohttps'; if (this.certError) return 'broken';
    if (internalPage(url)) return 'internal';
    if (this.failed) return 'none';
    if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(url)) return 'none'; // never leaves this computer
    return url.startsWith('https:') ? 'secure' : url.startsWith('http:') ? 'insecure' : 'none';
  }
  tabState() {
    return { id: this.id, title: this.title || display(this.url) || (internalPage(this.url) === 'newtab' ? 'New tab' : 'Loading'), favicon: this.favicon, page: internalPage(this.url),
      loading: this.loading, audible: !!this.wc?.isCurrentlyAudible(), muted: !!this.wc?.isAudioMuted(), asleep: !this.view, pinned: this.pinned, locked: this.locked, group: this.group };
  }
}
module.exports = { Tab };
