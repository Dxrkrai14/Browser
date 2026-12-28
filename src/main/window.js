'use strict';
const { BrowserWindow, WebContentsView, nativeTheme } = require('electron');
const path = require('node:path');
const { Tab } = require('./tab');
const { Omnibox } = require('./omnibox');
const { display, internalPage } = require('./address');
const { textOn } = require('../shared/look');
const { siteOf } = require('./privacy/site-rules');
const { scheme, name } = require('../shared/brand');

const PRELOAD = path.join(__dirname, '..', 'preload', 'bridge.js');
const SHADOW = 16; // transparent margin around overlay panels, for their shadow

/**
 * A browser window: the shell (toolbar and tabs) is the window's own page; each tab is a separate,
 * sandboxed view placed over it; one transparent overlay view on top shows menus and prompts.
 */
class Window {
  constructor(browser, { bounds, maximized = false, profile = browser.profile } = {}) {
    this.browser = browser; this.profile = profile;
    this.tabs = []; this.active = null; this.inset = { top: 84, right: 0, bottom: 0, left: 0 };
    this.pageFullscreen = false; this.overlayState = null; this.prompts = [];
    const web = { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false };
    this.win = new BrowserWindow({
      width: 1280, height: 820, ...bounds, minWidth: 480, minHeight: 320, show: false, title: name, backgroundColor: this.frame().color,
      titleBarStyle: 'hidden', titleBarOverlay: this.frame().bar, icon: path.join(__dirname, '..', 'ui', 'assets', 'icon.png'), webPreferences: web,
    });
    this.setMaterial(); this.win.setMenuBarVisibility(false);
    if (maximized) this.win.maximize();
    this.overlay = new WebContentsView({ webPreferences: web });
    this.overlay.setBackgroundColor('#00000000'); this.overlay.setVisible(false);
    this.win.contentView.addChildView(this.overlay);
    this.omnibox = new Omnibox(this);
    this.win.loadURL(`${scheme}://shell/`); this.overlay.webContents.loadURL(`${scheme}://overlay/`);
    this.ready = new Promise((r) => this.win.webContents.once('did-finish-load', r));
    this.ready.then(() => { if (this.closed) return; this.applyCss(); this.win.show(); this.changed(); if (this.active && internalPage(this.active.url) === 'newtab') this.focusAddress(); });

    for (const wc of [this.win.webContents, this.overlay.webContents]) {
      wc.on('before-input-event', (e, input) => browser.actions.handleReserved(e, input, this));
      wc.on('will-navigate', (e) => e.preventDefault());
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    }
    this.overlay.webContents.on('blur', () => { if (this.overlayState && !this.overlayState.sticky) this.hideOverlay(); });
    for (const ev of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize']) this.win.on(ev, () => { this.layout(); this.changed(); });
    this.win.on('resize', () => { if (this.overlayState && !this.overlayState.sticky) this.hideOverlay(); });
    this.win.on('app-command', (_e, cmd) => { if (cmd === 'browser-backward') this.active?.back(); if (cmd === 'browser-forward') this.active?.forward(); });
    this.win.on('focus', () => { browser.lastWindow = this; });
    this.win.on('close', (e) => browser.windowClosing(this, e));
    this.win.on('closed', () => {
      this.closed = true; for (const p of this.prompts.splice(0)) p.answer(p.fallback);
      for (const t of this.tabs.splice(0)) { const { wc } = t; t.window = null; t.view = null; if (wc && !wc.isDestroyed()) wc.close(); }
      browser.windowClosed(this);
    });
  }
  /** Colours and height for the strip Windows draws its buttons on. */
  frame() {
    const { frame, strip } = this.browser.appearance(); const color = frame[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']; const clear = this.browser.profile.settings.get('appearance.material') !== 'none' && process.platform === 'win32';
    return { color, bar: { color: clear ? '#00000000' : color, symbolColor: textOn(color) === '#000000' ? '#1B1B1B' : '#EDEDED', height: strip } };
  }
  setMaterial() { if (process.platform !== 'win32') return; const m = this.browser.profile.settings.get('appearance.material'); try { this.win.setBackgroundMaterial(m); if (m !== 'none') this.win.setBackgroundColor('#00000000'); } catch { /* Windows 10 */ } }
  themeChanged() {
    const f = this.frame(); if (f.bar.color !== '#00000000') this.win.setBackgroundColor(f.color); this.setMaterial(); try { this.win.setTitleBarOverlay(f.bar); } catch { /* not on this platform */ }
    this.applyCss(); this.layout();
  }
  /** The person's own CSS goes into the window and panels, but never into Settings, so it can always be undone. */
  async applyCss() {
    const css = this.browser.profile.settings.get('appearance.css'); if (this.closed || css === this.css) return; this.css = css;
    for (const wc of [this.win.webContents, this.overlay.webContents]) { const old = this.cssKeys?.get(wc); if (old) wc.removeInsertedCSS(old).catch(() => {}); if (css) wc.insertCSS(css, { cssOrigin: 'author' }).then((k) => (this.cssKeys ||= new Map()).set(wc, k)).catch(() => {}); }
  }

  // ---- where a link leads
  /** A small bubble in the corner, or the status bar. A hidden address is how many scams work, so it's on by default. */
  showLink(url) {
    const how = this.browser.profile.settings.get('layout.links'); const text = url && !url.startsWith('javascript:') ? url.slice(0, 500) : ''; if (how === 'bar') { this.send('link', text); return; } if (how === 'off' || this.closed) return;
    clearTimeout(this.linkTimer); if (!text) { this.linkTimer = setTimeout(() => this.hint?.setVisible(false), 120); return; }
    this.linkTimer = setTimeout(async () => {
      if (!this.hint) { this.hint = new WebContentsView({ webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false } }); this.hint.setBackgroundColor('#00000000'); this.hint.setVisible(false); await this.hint.webContents.loadURL(`${scheme}://hint/`).catch(() => {}); }
      if (this.closed) return; this.win.contentView.addChildView(this.hint); this.hint.webContents.send('event', 'link', text);
    }, 60);
  }
  sizeLink({ width, height }) {
    const v = this.active?.view; if (!v || !this.hint || this.closed) return; const b = v.getBounds(); const w = Math.min(Math.ceil(width), Math.floor(b.width * 0.7)); this.hint.setBounds({ x: b.x, y: b.y + b.height - Math.ceil(height), width: w, height: Math.ceil(height) }); this.hint.setVisible(true);
  }

  // ---- tabs
  addTab({ activate = true, after = null, at = null, adopt = null, ...options } = {}) {
    const tab = new Tab(this, options);
    let i = at ?? this.tabs.length;
    if (after) { i = this.tabs.indexOf(after) + 1; while (this.tabs[i]?.openerId === after.id) i++; }
    this.tabs.splice(i, 0, tab);
    if (adopt) tab.wake(adopt);
    if (activate) this.activate(tab); else if (options.wake) { tab.wake(); this.layout(); }
    this.changed(); return tab;
  }
  attach(tab) {
    if (!tab.view) return;
    this.win.contentView.addChildView(tab.view); this.win.contentView.addChildView(this.overlay); // overlay stays on top
    this.layout();
  }
  activate(tab, { focus = true } = {}) {
    if (this.closed || !tab) return;
    const previous = this.active; if (previous !== tab) { this.showLink(''); this.hideOverlay(); this.stopFind(previous); }
    this.active = tab; tab.wake(); this.attach(tab);
    if (previous && previous !== tab) previous.view?.setVisible(false);
    if (focus) { if (internalPage(tab.url) === 'newtab') this.focusAddress(); else tab.wc.focus(); }
    this.changed(); this.nextPrompt();
  }
  tabGone(tab) {
    const i = this.tabs.indexOf(tab); if (i < 0) return;
    this.tabs.splice(i, 1);
    for (const p of this.prompts.filter((x) => x.tab === tab)) this.settle(p, p.fallback);
    if (!this.tabs.length) { this.win.close(); return; }
    if (this.active === tab) { this.active = null; this.activate(this.tabs.find((t) => t.id === tab.openerId) || this.tabs[Math.min(i, this.tabs.length - 1)]); }
    this.changed();
  }
  closeTab(tab) {
    if (!tab || !this.tabs.includes(tab)) return;
    const snap = tab.snapshot(); if (internalPage(snap.url) !== 'newtab' && !this.profile.private) this.browser.rememberClosed({ ...snap, at: this.tabs.indexOf(tab) });
    tab.close();
  }
  moveTab(id, to) {
    const from = this.tabs.findIndex((t) => t.id === id); if (from < 0) return;
    const [t] = this.tabs.splice(from, 1); this.tabs.splice(Math.max(0, Math.min(to, this.tabs.length)), 0, t); this.changed();
  }
  /** Hand a live tab to another window without reloading it. */
  releaseTab(tab) {
    const i = this.tabs.indexOf(tab); this.tabs.splice(i, 1); if (tab.view) this.win.contentView.removeChildView(tab.view);
    if (this.active === tab) { this.active = null; if (this.tabs.length) this.activate(this.tabs[Math.min(i, this.tabs.length - 1)]); }
    tab.window = null; if (!this.tabs.length) this.win.close(); this.changed();
  }
  receiveTab(tab) { tab.window = this; this.tabs.push(tab); this.activate(tab); }

  // ---- layout
  setInset(inset) { this.inset = inset; this.layout(); }
  layout() {
    if (this.closed) return;
    const { width, height } = this.win.getContentBounds();
    const full = this.pageFullscreen || this.win.isFullScreen(); const n = full ? { top: 0, right: 0, bottom: 0, left: 0 } : this.inset;
    this.hint?.setVisible(false); const view = this.active?.view; if (!view) return;
    view.setBounds({ x: n.left, y: n.top, width: Math.max(0, width - n.left - n.right), height: Math.max(0, height - n.top - n.bottom) });
    view.setBorderRadius(full || this.win.isMaximized() ? 0 : this.browser.appearance().corner);
    view.setVisible(!this.active.crashed);
  }
  setPageFullscreen(on) { this.pageFullscreen = on; this.hideOverlay(); this.layout(); this.changed(); }

  // ---- state for the shell
  changed() {
    this.browser.saveSession(); if (this.pending || this.closed) return; this.pending = true;
    setImmediate(() => { this.pending = false; if (!this.closed) this.send('state', this.state()); });
  }
  state() {
    const t = this.active; const { settings, bookmarks, downloads } = this.profile;
    const url = t ? t.url : ''; const page = internalPage(url); const bar = settings.get('bookmarks.bar'); const nav = t?.wc?.navigationHistory;
    if (t) this.win.setTitle(t.tabState().title);
    const side = settings.get('appearance.tabs') === 'side'; const showBar = bar === 'always' || (bar === 'newtab' && page === 'newtab' && bookmarks.children(1).length > 0);
    return {
      tabs: this.tabs.map((x) => x.tabState()), activeId: t?.id, url: page === 'newtab' ? '' : url, display: display(url), security: t?.security() || 'none', page,
      canBack: !!nav?.canGoBack(), canForward: !!nav?.canGoForward(), loading: !!t?.loading, crashed: !!t?.crashed, bookmarked: !!bookmarks.find(url), canBookmark: /^(https?|file):/.test(url),
      update: this.browser.updater.state.status === 'ready', private: this.profile.private, shield: this.shieldState(t), side, zoom: t?.wc ? Math.round(t.wc.getZoomFactor() * 100) : 100, toolbar: settings.get('layout.toolbar'), star: settings.get('layout.star'), showShield: settings.get('layout.shield'), linkBar: settings.get('layout.links') === 'bar', material: settings.get('appearance.material') !== 'none' && process.platform === 'win32', who: this.browser.profiles.badge(),
      bar: showBar ? bookmarks.children(1).map((b) => ({ id: b.id, title: b.title, folder: b.url === null, favicon: b.url ? this.profile.favicons.get(b.url) : '' })) : null,
      downloads: downloads.summary(), hasDownloads: downloads.live.size > 0 || downloads.unseen, maximized: this.win.isMaximized(), fullscreen: this.win.isFullScreen(),
    };
  }
  shieldState(t) {
    const site = t ? siteOf(t.url) : ''; if (!site || t.failed) return null; const { guard } = this.profile;
    return { on: guard.blocks(site), count: t.shield.count, popups: t.popups.length };
  }
  send(name_, data) { if (!this.closed && !this.win.webContents.isDestroyed()) this.win.webContents.send('event', name_, data); }
  sendOverlay(name_, data) { if (!this.closed && !this.overlay.webContents.isDestroyed()) this.overlay.webContents.send('event', name_, data); }
  openLink(url, newTab = false) { if (newTab || !this.active) this.addTab({ url, activate: false, wake: true, after: this.active, openerId: this.active?.id }); else { this.active.load(url); this.active.wc.focus(); } }
  focusAddress() { this.win.webContents.focus(); this.send('focus-address'); }

  // ---- overlay panels
  /** anchor: {x, y, width?, align?: 'left'|'right'} in window coordinates. */
  showOverlay(kind, data, anchor, { focus = true, sticky = false } = {}) {
    this.overlayState = { kind, anchor, focus, sticky, token: Symbol(kind) }; this.sendOverlay('show', { kind, data, width: anchor.width || null });
  }
  sizeOverlay({ width, height }) {
    const s = this.overlayState; if (!s || this.closed) return;
    const box = this.win.getContentBounds(); const w = Math.min(width, box.width); const h = Math.min(height, box.height - s.anchor.y + SHADOW);
    const left = s.anchor.align === 'right' ? s.anchor.x - w + SHADOW : s.anchor.x - SHADOW;
    this.overlay.setBounds({ x: Math.round(Math.max(-SHADOW, Math.min(left, box.width - w + SHADOW))), y: Math.round(s.anchor.y), width: Math.ceil(w), height: Math.ceil(h) });
    this.overlay.setVisible(true);
    if (s.focus && !s.focused) { s.focused = true; this.overlay.webContents.focus(); }
  }
  hideOverlay(kind = null) {
    const s = this.overlayState; if (!s || (kind && s.kind !== kind)) return;
    this.overlayState = null; if (this.closed) return;
    this.overlay.setVisible(false); this.sendOverlay('hide');
    if (s.kind === 'find') this.stopFind(this.active);
    if (s.focused && this.active?.wc && internalPage(this.active.url) !== 'newtab') this.active.wc.focus();
  }
  stopFind(tab) { if (tab?.wc && !tab.wc.isDestroyed()) tab.wc.stopFindInPage('keepSelection'); }

  // ---- questions that wait for an answer, one at a time, shown only on their own tab
  prompt(tab, kind, data, fallback) {
    return new Promise((answer) => { this.prompts.push({ tab, kind, data, fallback, answer, id: ++this.browser.promptId }); this.nextPrompt(); });
  }
  nextPrompt() {
    const p = this.prompts.find((x) => x.tab === this.active); if (!p || this.overlayState?.promptId === p.id) return;
    if (this.active !== p.tab) return;
    this.showOverlay(p.kind, { ...p.data, promptId: p.id }, { x: this.inset.left + 12, y: this.inset.top - 8 }, { sticky: true }); this.overlayState.promptId = p.id;
  }
  settle(p, value) {
    const i = this.prompts.indexOf(p); if (i < 0) return; this.prompts.splice(i, 1); p.answer(value);
    if (this.overlayState?.promptId === p.id) this.hideOverlay(); this.nextPrompt();
  }
  navigationStarted(tab) {
    for (const p of this.prompts.filter((x) => x.tab === tab && x.kind === 'permission')) this.settle(p, p.fallback);
    if (tab === this.active && this.overlayState && ['find', 'site', 'bookmark', 'shield'].includes(this.overlayState.kind)) this.hideOverlay();
  }
  askLogin(tab, auth) { return this.prompt(tab, 'login', { host: `${auth.host}:${auth.port}`, realm: auth.realm, proxy: auth.isProxy }, null); }

  snapshot() {
    const kept = this.tabs.filter((t) => internalPage(t.url) !== 'newtab' || t === this.active);
    return { bounds: this.win.getNormalBounds(), maximized: this.win.isMaximized(), active: Math.max(0, kept.indexOf(this.active)), tabs: kept.map((t) => t.snapshot()) };
  }
}
module.exports = { Window };
