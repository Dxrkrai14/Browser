'use strict';
const { BrowserWindow, WebContentsView, nativeTheme } = require('electron');
const path = require('node:path');
const { Tab } = require('./tab');
const { Omnibox } = require('./omnibox');
const { display, internalPage } = require('./address');
const { textOn } = require('../shared/look');
const { COLORS, arrange, place, placeGroup } = require('./tab-groups');
const { siteOf } = require('./privacy/site-rules');
const { scheme, name } = require('../shared/brand');

const PRELOAD = path.join(__dirname, '..', 'preload', 'bridge.js');
const CALM = 40; // milliseconds between redraws of the toolbar
const GAP = 8; // between two tabs side by side
const SHADOW = 16; // transparent margin around overlay panels, for their shadow

/**
 * A browser window: the shell (toolbar and tabs) is the window's own page; each tab is a separate,
 * sandboxed view placed over it; one transparent overlay view on top shows menus and prompts.
 */
class Window {
  constructor(browser, { bounds, maximized = false, compact = false, profile = browser.profile } = {}) {
    this.browser = browser; this.profile = profile; this.compact = compact; // compact: an extension's own little window, with a title and one page
    this.tabs = []; this.groups = []; this.active = null; this.inset = { top: 84, right: 0, bottom: 0, left: 0 };
    this.pageFullscreen = false; this.overlayState = null; this.prompts = [];
    const web = { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false };
    this.win = new BrowserWindow({
      width: 1280, height: 820, ...bounds, minWidth: compact ? 160 : 480, minHeight: compact ? 100 : 320, show: false, title: name, backgroundColor: this.frame().color,
      titleBarStyle: 'hidden', titleBarOverlay: this.frame().bar, icon: path.join(__dirname, '..', 'ui', 'assets', 'icon.png'), webPreferences: web,
    });
    this.setMaterial(); this.win.setMenuBarVisibility(false);
    if (maximized) this.win.maximize();
    this.overlay = null; this.hint = null; // made once the shell is up
    this.omnibox = new Omnibox(this);
    this.win.loadURL(`${scheme}://shell/`);
    this.ready = new Promise((r) => this.win.webContents.once('did-finish-load', r));
    this.ready.then(() => { if (this.closed) return; this.win.show(); this.changed(); this.helper('overlay'); this.applyCss(); if (this.active && internalPage(this.active.url) === 'newtab') this.focusAddress(); });

    const shell = this.win.webContents; this.guardUi(shell);
    // Panels and the link bubble are opened by the shell page itself, so all three share one process.
    shell.setWindowOpenHandler(({ url }) => {
      const kind = url === `${scheme}://shell/overlay` ? 'overlay' : url === `${scheme}://shell/hint` ? 'hint' : ''; if (!kind || this[kind] || this.closed) return { action: 'deny' };
      return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: web }, createWindow: (options) => {
        const v = new WebContentsView({ webPreferences: { ...options.webPreferences, ...web }, ...(options.webContents ? { webContents: options.webContents } : {}) }); this[kind] = v; v.setBackgroundColor('#00000000'); v.setVisible(false); this.guardUi(v.webContents, url); v.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); this.win.contentView.addChildView(v); if (kind === 'overlay') this.overlayMade(v.webContents); return v.webContents; } };
    });
    for (const ev of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize']) this.win.on(ev, () => { this.layout(); this.changed(); });
    this.win.on('resize', () => { if (this.overlayState && !this.overlayState.sticky) this.hideOverlay(); });
    this.win.on('app-command', (_e, cmd) => { if (cmd === 'browser-backward') this.active?.back(); if (cmd === 'browser-forward') this.active?.forward(); });
    this.win.on('focus', () => { browser.lastWindow = this; if (!compact) browser.lastFull = this; if (profile === browser.profile) browser.extensions.tell('windows.onFocusChanged', this.win.id); });
    this.win.on('close', (e) => browser.windowClosing(this, e));
    this.win.on('closed', () => {
      this.closed = true; for (const p of this.prompts.splice(0)) p.answer(p.fallback);
      for (const t of this.tabs.splice(0)) { const { wc } = t; t.window = null; t.view = null; if (wc && !wc.isDestroyed()) wc.close(); }
      browser.windowClosed(this);
    });
  }
  guardUi(wc, own = '') { wc.on('before-input-event', (e, input) => this.browser.actions.handleReserved(e, input, this)); wc.on('will-navigate', (e) => { if (!own || e.url !== own) e.preventDefault(); }); }
  helper(kind) { if (!this[kind] && !this.closed) this.win.webContents.executeJavaScript(`void window.open('/${kind}')`, true).catch(() => {}); }
  overlayMade(wc) {
    wc.on('blur', () => { if (this.overlayState && !this.overlayState.sticky) this.hideOverlay(); });
    wc.once('did-finish-load', () => { this.overlayUp = true; this.applyCss(); if (this.overlayState) this.sendOverlay('show', this.overlayState.message); }); // something may have been asked for already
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
    const css = this.browser.profile.settings.get('appearance.css'); if (this.closed || (css === this.css && this.cssUp === !!this.overlayUp)) return; this.css = css; this.cssUp = !!this.overlayUp;
    for (const wc of [this.win.webContents, this.overlay?.webContents].filter(Boolean)) { const old = this.cssKeys?.get(wc); if (old) wc.removeInsertedCSS(old).catch(() => {}); if (css) wc.insertCSS(css, { cssOrigin: 'author' }).then((k) => (this.cssKeys ||= new Map()).set(wc, k)).catch(() => {}); }
  }

  // ---- where a link leads
  /** A small bubble in the corner, or the status bar. A hidden address is how many scams work, so it's on by default. */
  showLink(url) {
    const how = this.browser.profile.settings.get('layout.links'); const text = url && !url.startsWith('javascript:') ? url.slice(0, 500) : ''; if (how === 'bar') { this.send('link', text); return; } if (how === 'off' || this.closed) return;
    clearTimeout(this.linkTimer); if (!text) { this.linkTimer = setTimeout(() => this.hint?.setVisible(false), 120); return; }
    this.linkTimer = setTimeout(async () => {
      if (!this.hint) { this.helper('hint'); for (let n = 0; n < 60 && (!this.hint || this.hint.webContents.isLoading()); n++) await new Promise((r) => setTimeout(r, 15)); if (!this.hint) return; }
      if (this.closed) return; this.win.contentView.addChildView(this.hint); this.hint.webContents.send('event', 'link', text);
    }, 60);
  }
  sizeLink({ width, height }) {
    const v = this.active?.view; if (!v || !this.hint || this.closed) return; const b = v.getBounds(); const w = Math.min(Math.ceil(width), Math.floor(b.width * 0.7)); this.hint.setBounds({ x: b.x, y: b.y + b.height - Math.ceil(height), width: w, height: Math.ceil(height) }); this.hint.setVisible(true);
  }

  // ---- tabs
  addTab({ activate = true, after = null, at = null, adopt = null, ...options } = {}) {
    if (this.compact && this.tabs.length) { const to = this.browser.normalWindow(this.profile) || this.browser.openWindow({ urls: [], profile: this.profile }); if (activate) to.win.show(); return to.addTab({ activate, adopt, ...options }); }
    const tab = new Tab(this, options);
    let i = at ?? this.tabs.length;
    if (after) { i = this.tabs.indexOf(after) + 1; while (this.tabs[i]?.openerId === after.id) i++; }
    this.tabs.splice(i, 0, tab);
    if (after?.group && !options.pinned && !options.group) tab.group = after.group; // links opened from a group stay in it
    this.arrange(); if (adopt) tab.wake(adopt);
    if (activate) this.activate(tab); else if (options.wake) { tab.wake(); this.layout(); }
    this.changed(); return tab;
  }
  attach(tab) {
    if (!tab.view) return;
    this.win.contentView.addChildView(tab.view); if (this.overlay) this.win.contentView.addChildView(this.overlay); // overlay stays on top
    this.layout();
  }
  activate(tab, { focus = true } = {}) {
    if (this.closed || !tab) return;
    const previous = this.active; if (previous !== tab) { this.showLink(''); this.hideOverlay(); this.stopFind(previous); }
    const g = this.groups.find((x) => x.id === tab.group); if (g?.collapsed) g.collapsed = false;
    if (previous) previous.lastUsed = Date.now(); tab.lastUsed = Date.now(); this.active = tab; tab.wake(); const pair = this.beside(tab); if (pair && !pair.view) { pair.wake(); if (pair.view) this.win.contentView.addChildView(pair.view); } this.attach(tab);
    if (previous && previous !== tab && !this.shows(previous)) previous.view?.setVisible(false);
    if (focus) { if (internalPage(tab.url) === 'newtab') this.focusAddress(); else tab.wc.focus(); }
    if (!tab.looked && !tab.loading) this.browser.tools.lookSoon(tab); this.changed(); this.nextPrompt();
  }
  tabGone(tab) {
    const i = this.tabs.indexOf(tab); if (i < 0) return; const pair = this.beside(tab); if (pair) { this.split = null; setImmediate(() => this.layout()); }
    const { group } = tab; this.tabs.splice(i, 1); this.arrange();
    for (const p of this.prompts.filter((x) => x.tab === tab)) this.settle(p, p.fallback);
    if (!this.tabs.length) { this.win.close(); return; }
    if (this.active === tab) { this.active = null; const open = this.tabs.filter((t) => !this.groups.find((x) => x.id === t.group)?.collapsed || t.group === group); const near = this.tabs[Math.min(i, this.tabs.length - 1)]; this.activate(pair || this.tabs.find((t) => t.id === tab.openerId) || (open.includes(near) ? near : open.at(-1)) || near); }
    this.changed();
  }
  closeTab(tab) {
    if (!tab || !this.tabs.includes(tab)) return; if (tab.locked) { this.send('locked', tab.id); return; }
    const snap = tab.snapshot(); if (internalPage(snap.url) !== 'newtab' && !this.profile.private) this.browser.rememberClosed({ ...snap, at: this.tabs.indexOf(tab) });
    tab.close();
  }
  moveTab(id, to) { const t = this.tabs.find((x) => x.id === id); if (!t) return; this.tabs = place(this.tabs, t, to); this.arrange(); this.changed(); }

  // ---- pinning, locking and groups
  arrange() { this.tabs = arrange(this.tabs); this.groups = this.groups.filter((g) => this.tabs.some((t) => t.group === g.id)); }
  pin(tab, on) { tab.pinned = on; if (on) tab.group = null; else this.tabs = [...this.tabs.filter((t) => t !== tab && t.pinned), tab, ...this.tabs.filter((t) => t !== tab && !t.pinned)]; this.arrange(); this.changed(); }
  lock(tab, on) { tab.locked = on; this.changed(); }
  /** Put tabs in a group, making a new one unless `id` names one that's here. */
  group(tabs, id = null, { name = '', color = null, edit = true } = {}) {
    let g = this.groups.find((x) => x.id === id); const fresh = !g;
    if (!g) { const used = this.groups.map((x) => x.color); g = { id: id || `g${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, name, color: color || COLORS.slice(1).find((c) => !used.includes(c)) || 'blue', collapsed: false }; this.groups.push(g); }
    for (const t of tabs) { t.pinned = false; t.group = g.id; } this.arrange(); this.changed(); if (fresh && edit) setTimeout(() => this.send('edit-group', g.id), 60); return g;
  }
  /** One tab steps out to just after its group; a whole group simply dissolves where it is. */
  ungroup(tabs) {
    for (const t of tabs) { const id = t.group; t.group = null; const rest = this.tabs.filter((x) => x !== t); const last = rest.findLastIndex((x) => x.group === id); if (last >= 0 && tabs.length === 1) { rest.splice(last + 1, 0, t); this.tabs = rest; } }
    this.arrange(); this.changed();
  }
  editGroup(id, { name, color }) { const g = this.groups.find((x) => x.id === id); if (!g) return; if (name !== undefined) g.name = String(name).slice(0, 60); if (COLORS.includes(color)) g.color = color; this.changed(); }
  collapse(id, on) {
    const g = this.groups.find((x) => x.id === id); if (!g) return; g.collapsed = on;
    if (on && this.active?.group === id) { const out = this.tabs.filter((t) => !this.groups.find((x) => x.id === t.group)?.collapsed); const i = this.tabs.indexOf(this.active); const next = out.find((t) => this.tabs.indexOf(t) > i) || out.at(-1); if (next) this.activate(next); else this.addTab(); }
    this.changed();
  }
  moveGroup(id, to) { this.tabs = placeGroup(this.tabs, id, to); this.arrange(); this.changed(); }
  /** Hand a live tab to another window without reloading it. */
  releaseTab(tab) {
    if (this.beside(tab)) this.split = null; const i = this.tabs.indexOf(tab); this.tabs.splice(i, 1); tab.group = null; this.arrange(); if (tab.view) this.win.contentView.removeChildView(tab.view);
    if (this.active === tab) { this.active = null; if (this.tabs.length) this.activate(this.tabs[Math.min(i, this.tabs.length - 1)]); }
    tab.window = null; if (!this.tabs.length) this.win.close(); this.changed();
  }
  receiveTab(tab) { tab.window = this; this.tabs.push(tab); this.arrange(); this.activate(tab); }

  // ---- layout
  /** Two tabs side by side. It lasts until one of them closes or it's undone. */
  splitWith(tab) { if (!tab || tab === this.active || !this.tabs.includes(tab) || !this.active) return; const ids = [this.active, tab].sort((a, b) => this.tabs.indexOf(a) - this.tabs.indexOf(b)); this.split = { left: ids[0], right: ids[1], ratio: 0.5 }; tab.wake(); if (tab.view) { this.win.contentView.addChildView(tab.view); if (this.overlay) this.win.contentView.addChildView(this.overlay); } this.hideOverlay(); this.layout(); this.changed(); }
  unsplit() { this.split = null; this.layout(); this.changed(); }
  beside(tab) { const s = this.split; return !s ? null : s.left === tab ? s.right : s.right === tab ? s.left : null; }
  shows(tab) { return this.active === tab || (!!this.active && this.beside(this.active) === tab); }
  setRatio(r) { if (this.split && Number.isFinite(r)) { this.split.ratio = Math.max(0.2, Math.min(0.8, r)); this.layout(); this.changed(); } }
  setInset(inset) { this.inset = inset; this.layout(); }
  layout() {
    if (this.closed) return;
    const { width, height } = this.win.getContentBounds();
    const full = this.pageFullscreen || this.win.isFullScreen(); const n = full ? { top: 0, right: 0, bottom: 0, left: 0 } : this.inset;
    this.hint?.setVisible(false); const view = this.active?.view; if (!view) return;
    const box = { x: n.left, y: n.top, width: Math.max(0, width - n.left - n.right), height: Math.max(0, height - n.top - n.bottom) }; const other = this.pageFullscreen ? null : this.beside(this.active); const corner = full || this.win.isMaximized() ? 0 : this.browser.appearance().corner;
    if (other?.view) { const { left, right, ratio } = this.split; const w = Math.round((box.width - GAP) * ratio); left.view.setBounds({ ...box, width: w }); right.view.setBounds({ ...box, x: box.x + w + GAP, width: Math.max(0, box.width - w - GAP) }); left.view.setBorderRadius(corner); right.view.setBorderRadius(corner); } else { view.setBounds(box); view.setBorderRadius(corner); }
    for (const t of this.tabs) t.view?.setVisible((t === this.active || t === other) && !t.crashed);
  }
  setPageFullscreen(on) { this.pageFullscreen = on; this.hideOverlay(); this.layout(); this.changed(); }

  // ---- state for the shell
  changed() {
    this.browser.saveSession(); if (this.pending || this.closed) return; this.pending = true;
    // The first change shows at once. While a page loads there are dozens a second, so later ones are gathered up.
    const draw = () => this.draw();
    const since = Date.now() - (this.drawn || 0); if (since >= CALM) setImmediate(draw); else setTimeout(draw, CALM - since);
  }
  draw() {
    if (!this.pending) return; this.pending = false; this.drawn = Date.now(); if (this.closed) return; const s = this.state(); const key = JSON.stringify(s); if (key !== this.shown) { this.shown = key; this.send('state', s); } this.browser.extensions.sync();
  }
  state() {
    const t = this.active; const { settings, bookmarks, downloads } = this.profile;
    const article = t ? this.browser.tools.original(t.url) : ''; const url = article || (t ? t.url : ''); const page = article ? 'reader' : internalPage(url); const bar = settings.get('bookmarks.bar'); const nav = t?.wc?.navigationHistory;
    if (t) this.win.setTitle(t.tabState().title);
    const side = !this.compact && settings.get('appearance.tabs') === 'side'; const showBar = !this.compact && (bar === 'always' || (bar === 'newtab' && page === 'newtab' && bookmarks.children(1).length > 0));
    return {
      tabs: this.tabs.map((x) => x.tabState()), groups: this.groups, activeId: t?.id, url: page === 'newtab' ? '' : url, display: display(url), security: t?.security() || 'none', page,
      reader: article ? 'on' : t?.readable ? 'off' : '', split: t && this.beside(t) ? { left: this.split.left.id, right: this.split.right.id, ratio: this.split.ratio } : null, canBack: !!nav?.canGoBack(), canForward: !!nav?.canGoForward(), loading: !!t?.loading, crashed: !!t?.crashed, bookmarked: !!bookmarks.find(url), canBookmark: /^(https?|file):/.test(url),
      update: this.browser.updater.state.status === 'ready', private: this.profile.private, shield: this.shieldState(t), login: this.browser.autofill.state(t), extensions: this.browser.extensions.buttons(this), offer: this.browser.extensions.offer(this), side, zoom: t?.wc ? Math.round(t.wc.getZoomFactor() * 100) : 100, toolbar: settings.get('layout.toolbar'), star: settings.get('layout.star'), showShield: settings.get('layout.shield'), linkBar: settings.get('layout.links') === 'bar', material: settings.get('appearance.material') !== 'none' && process.platform === 'win32', who: this.browser.profiles.badge(),
      bar: showBar ? bookmarks.children(1).map((b) => ({ id: b.id, title: b.title, folder: b.url === null, favicon: b.url ? this.profile.favicons.get(b.url) : '' })) : null,
      downloads: downloads.summary(), hasDownloads: downloads.live.size > 0 || downloads.unseen, compact: this.compact, maximized: this.win.isMaximized(), fullscreen: this.win.isFullScreen(),
    };
  }
  shieldState(t) {
    const site = t ? siteOf(t.url) : ''; if (!site || t.failed) return null; const { guard } = this.profile;
    return { on: guard.blocks(site), count: t.shield.count, popups: t.popups.length };
  }
  /** A message about something on the toolbar, such as a new group, mustn't arrive before the thing itself. */
  send(name_, data) { if (this.pending && (name_ === 'edit-group' || name_ === 'locked' || name_ === 'focus-address')) this.draw(); if (!this.closed && !this.win.webContents.isDestroyed()) this.win.webContents.send('event', name_, data); }
  sendOverlay(name_, data) { if (!this.closed && this.overlayUp && !this.overlay.webContents.isDestroyed()) this.overlay.webContents.send('event', name_, data); }
  openLink(url, newTab = false) { if (newTab || !this.active) this.addTab({ url, activate: false, wake: true, after: this.active, openerId: this.active?.id }); else { this.active.load(url); this.active.wc.focus(); } }
  focusAddress() { this.win.webContents.focus(); this.send('focus-address'); }

  // ---- overlay panels
  /** anchor: {x, y, width?, align?: 'left'|'right'} in window coordinates. */
  showOverlay(kind, data, anchor, { focus = true, sticky = false } = {}) {
    this.overlayState = { kind, anchor, focus, sticky, token: Symbol(kind), message: { kind, data, width: anchor.width || null } }; this.sendOverlay('show', this.overlayState.message);
  }
  sizeOverlay({ width, height }) {
    const s = this.overlayState; if (!s || this.closed) return; if (s.anchor.fill) { this.overlay.setBounds(s.anchor.fill); this.overlay.setVisible(true); if (!s.focused) { s.focused = true; this.overlay.webContents.focus(); } return; }
    const box = this.win.getContentBounds(); const w = Math.min(width, box.width); const h = Math.min(height, box.height - s.anchor.y + SHADOW);
    const left = s.anchor.align === 'right' ? s.anchor.x - w + SHADOW : s.anchor.x - SHADOW;
    let y = s.anchor.y; const whole = Math.min(height, box.height); if (s.anchor.above !== undefined && y + whole - SHADOW > box.height && s.anchor.above - whole + SHADOW > this.inset.top) y = s.anchor.above - whole + SHADOW; // no room below: open upwards
    this.overlay.setBounds({ x: Math.round(Math.max(-SHADOW, Math.min(left, box.width - w + SHADOW))), y: Math.round(y), width: Math.ceil(w), height: Math.ceil(y === s.anchor.y ? h : whole) });
    this.overlay.setVisible(true);
    if (s.focus && !s.focused) { s.focused = true; this.overlay.webContents.focus(); }
  }
  hideOverlay(kind = null) {
    const s = this.overlayState; if (!s || (kind && s.kind !== kind)) return;
    this.overlayState = null; if (this.closed) return;
    this.overlay?.setVisible(false); this.sendOverlay('hide');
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
  navigationStarted(tab) { if (tab === this.active && this.browser.extensions.popup?.window === this) this.browser.extensions.popup.close();
    for (const p of this.prompts.filter((x) => x.tab === tab && x.kind === 'permission')) this.settle(p, p.fallback);
    if (tab === this.active && this.overlayState && ['find', 'site', 'bookmark', 'shield', 'logins'].includes(this.overlayState.kind)) this.hideOverlay();
  }
  askLogin(tab, auth) { return this.prompt(tab, 'login', { host: `${auth.host}:${auth.port}`, realm: auth.realm, proxy: auth.isProxy }, null); }

  snapshot() {
    const kept = this.tabs.filter((t) => internalPage(t.url) !== 'newtab' || t === this.active || t.pinned);
    return { bounds: this.win.getNormalBounds(), maximized: this.win.isMaximized(), active: Math.max(0, kept.indexOf(this.active)), groups: this.groups.map((g) => ({ ...g })), tabs: kept.map((t) => t.snapshot()) };
  }
}
module.exports = { Window };
