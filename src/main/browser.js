'use strict';
const { beside } = require('./screens');
const { app, dialog, nativeTheme, screen, systemPreferences, nativeImage, powerMonitor } = require('electron');
const path = require('node:path'); const os = require('node:os');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { Profile, PrivateProfile } = require('./profile');
const { Window } = require('./window');
const { Actions } = require('./actions');
const { Updater, windowsUpdater } = require('./updater');
const { Menus } = require('./menus');
const { Extensions } = require('./extensions');
const { Tools } = require('./tools');
const { Autofill } = require('./passwords/autofill');
const { registerCommands } = require('./commands');
const { originOf } = require('./permissions');
const { internalPage, display } = require('./address');
const { COLORS, duplicates } = require('./tab-groups');
const { siteOf } = require('./privacy/site-rules');
const { scheme } = require('../shared/brand');
const { look, THEME_KEYS } = require('../shared/look');
const { SETTINGS } = require('../shared/defaults');
const { Profiles } = require('./profiles');
const PAGE_NAMES = [...require('./internal-pages').PAGES];

/** The application: owns the profile and the windows, and holds what they share. */
class Browser {
  constructor() {
    this.windows = []; this.closed = []; this.trustedCerts = new Set(); this.promptId = 0; this.lastWindow = null; this.restored = false; this.quitting = false;
    this.privateProfile = null; this.tabOf = (id) => { for (const w of this.windows) for (const t of w.tabs) if (t.wc?.id === id) return t; return null; };
    this.profile = new Profile(path.join(app.getPath('userData'), 'Profiles', 'Default'), this.tabOf);
    this.profiles = new Profiles(app); this.autofill = new Autofill(this); this.tools = new Tools(this); this.idleAt = Date.now(); this.extensions = new Extensions(this); this.extensions.on('change', () => this.tell(['extensions'], 'extensions')); this.actions = new Actions(this); this.menus = new Menus(this); registerCommands(this);
    const { settings, bookmarks, blocker } = this.profile; this.setDns();
    nativeTheme.themeSource = settings.get('appearance.theme');
    settings.on('change', (key, value) => {
      if (key === 'appearance.theme') nativeTheme.themeSource = value;
      if (key === 'typing.spellcheck') this.profile.session.setSpellCheckerEnabled(value);
      if (key === 'history.keepDays') { this.profile.history.prune(value); this.profile.stats.prune(value); }
      if (key.startsWith('security.dns')) this.setDns();
      if (key === 'privacy.webrtc') this.windows.forEach((w) => w.tabs.forEach((t) => t.setWebRtc()));
      if (key === 'shortcuts.keys') this.actions.build();
      if (/^(appearance|layout)\./.test(key)) { clearImmediate(this.styling); this.styling = setImmediate(() => this.restyle()); }
      this.refresh(); this.tell(['settings', 'newtab', 'protection'], 'settings');
    });
    nativeTheme.on('updated', () => this.windows.forEach((w) => w.themeChanged())); systemPreferences.on?.('accent-color-changed', () => this.restyle());
    this.profile.widgets.on('change', () => this.tell(['newtab'], 'widgets'));
    bookmarks.on('change', () => { this.refresh(); this.tell(['bookmarks', 'newtab'], 'bookmarks'); });
    blocker.on('change', () => this.tell(['protection'], 'lists')); blocker.on('rebuilt', () => this.tell(['protection'], 'lists'));
    const { vault } = this.profile; vault.on('change', () => { this.windows.forEach((w) => w.tabs.forEach((t) => { if (t.login) t.login.list = vault.match(t.login.origin).map((e) => e.id); })); this.refresh(); this.tell(['passwords'], 'passwords'); });
    for (const ev of ['lock-screen', 'suspend']) powerMonitor.on(ev, () => vault.lock());
    this.attach(this.profile); this.sleeper = setInterval(() => { this.sleepIdle(); this.sleepForMemory(); this.lockIdle(); }, 60000); this.sleeper.unref?.();
    this.updater = new Updater(settings, windowsUpdater({ app })); this.updater.on('change', () => { this.refresh(); this.tell(['settings'], 'update'); });
  }
  /** Connect a profile's downloads and permission questions to the windows showing it. */
  attach(profile) {
    let timer = null; const mine = () => this.windows.filter((w) => w.profile === profile);
    profile.downloads.on('change', () => { if (timer) return; timer = setTimeout(() => { timer = null; for (const w of mine()) { w.changed(); if (w.overlayState?.kind === 'downloads') w.sendOverlay('downloads'); for (const t of w.tabs) if (t.wc && internalPage(t.wc.getURL()) === 'downloads') t.wc.send('event', 'downloads'); } }, 250); });
    profile.permissions.onUse = (wc, names) => { const t = wc && this.tabOf(wc.id); if (t && names.some((n) => ['camera', 'microphone'].includes(n))) t.usesMedia = true; };
    profile.permissions.ask = (wc, question) => {
      const window = mine().find((w) => w.tabs.some((t) => t.wc === wc)); const no = { allow: false, remember: false };
      return window ? window.prompt(window.tabs.find((t) => t.wc === wc), 'permission', question, no) : Promise.resolve(no);
    };
  }
  setDns() {
    const { settings } = this.profile; const pick = settings.get('security.dns'); const url = { cloudflare: 'https://cloudflare-dns.com/dns-query', quad9: 'https://dns.quad9.net/dns-query', mullvad: 'https://dns.mullvad.net/dns-query', custom: settings.get('security.dnsUrl') }[pick];
    // With a chosen service there is no quiet fallback to ordinary DNS.
    app.configureHostResolver(url ? { secureDnsMode: 'secure', secureDnsServers: [url] } : { secureDnsMode: 'automatic' });
  }
  refresh() { this.windows.forEach((w) => w.changed()); }
  tell(pages, event) { for (const w of this.windows) for (const t of w.tabs) if (t.wc && pages.includes(internalPage(t.wc.getURL()))) t.wc.send('event', event); }
  focusedWindow() { return this.windows.find((w) => w.win.isFocused()) || (this.lastWindow && !this.lastWindow.closed ? this.lastWindow : this.windows.at(-1)); }
  /** Everything the appearance settings add up to. Worked out once, until one of them changes. */
  appearance() {
    if (this.cached) return this.cached; let accent = ''; try { accent = `#${systemPreferences.getAccentColor().slice(0, 6)}`; } catch { /* not on this platform */ }
    this.cached = look((k) => this.profile.settings.get(k), accent); return this.cached;
  }
  look() { return this.appearance().vars; }
  restyle() { this.cached = null; this.tell(PAGE_NAMES, 'look'); this.windows.forEach((w) => { w.themeChanged(); w.send('look'); w.sendOverlay('look'); if (w.hint && !w.closed) w.hint.webContents.send('event', 'look'); }); }
  // ---- themes and backups
  currentTheme() { return Object.fromEntries(THEME_KEYS.map((k) => [k, this.profile.settings.get(k)])); }
  applyTheme(values) { const { settings } = this.profile; settings.setMany(Object.fromEntries(THEME_KEYS.map((k) => [k, Object.hasOwn(values, k) ? values[k] : SETTINGS[k].default]))); }
  async exportJson(window, title, file, data) { const { filePath } = await dialog.showSaveDialog(window.win, { title, defaultPath: file, filters: [{ name: 'JSON', extensions: ['json'] }] }); if (!filePath) return false; fs.writeFileSync(filePath, JSON.stringify(data, null, 2)); return true; }
  async importJson(window, title, kind) {
    const { filePaths } = await dialog.showOpenDialog(window.win, { title, properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] }); if (!filePaths[0]) return null; return this.readBackup(filePaths[0], kind);
  }
  readBackup(file, kind) { let d; try { if (fs.statSync(file).size > 5e6) throw new Error(); d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('That file couldn’t be read.'); } if (d?.kind !== kind) throw new Error(kind === 'browser-theme' ? 'That file isn’t a theme.' : 'That file isn’t a settings backup.'); return d; }
  /** CSS from someone else could hide a security warning, so it's never added without asking. */
  acceptCss(window, css) { return !css || dialog.showMessageBoxSync(window.win, { type: 'warning', message: 'This file includes custom CSS.', detail: 'CSS can change or hide any part of the window, including security warnings. Only include it if you trust where the file came from.', buttons: ['Leave it out', 'Include it'], defaultId: 0, cancelId: 0 }) === 1; }
  addTheme(window, d) { const values = Object.fromEntries(Object.entries(d.values || {}).filter(([k]) => THEME_KEYS.includes(k))); if (!this.acceptCss(window, values['appearance.css'])) delete values['appearance.css']; this.saveTheme(String(d.name || 'Imported theme').slice(0, 60), values); this.applyTheme(values); }
  saveTheme(name, values = this.currentTheme()) { const { settings } = this.profile; const list = settings.get('themes.saved').filter((t) => t.name !== name); settings.set('themes.saved', [...list, { name, values }]); }
  restoreSettings(window, d) { const good = {}; for (const [k, v] of Object.entries(d.values || {})) if (Object.hasOwn(SETTINGS, k) && SETTINGS[k].valid(v)) good[k] = v; if (!this.acceptCss(window, good['appearance.css'])) delete good['appearance.css']; if (good['newtab.background'] === 'image' && !this.background()) delete good['newtab.background']; this.profile.settings.setMany(good); return Object.keys(good).length; }

  // ---- new tab picture
  backgroundFile() { return path.join(this.profile.dir, 'background.jpg'); }
  background() { if (this.profile.settings.get('newtab.background') !== 'image') return ''; this.picture ??= (() => { try { return `data:image/jpeg;base64,${fs.readFileSync(this.backgroundFile()).toString('base64')}`; } catch { return ''; } })(); return this.picture; }
  setPicture(file) { let img = nativeImage.createFromPath(file); if (img.isEmpty()) throw new Error('That picture couldn’t be opened. Use a JPEG or PNG file.'); const { width, height } = img.getSize(); const k = Math.min(1, 2560 / Math.max(width, height)); if (k < 1) img = img.resize({ width: Math.round(width * k), quality: 'best' }); fs.writeFileSync(this.backgroundFile(), img.toJPEG(84)); this.picture = undefined; this.profile.settings.set('newtab.background', 'image'); }
  homeUrl() { return this.profile.settings.get('home.url') || `${scheme}://newtab/`; }

  // ---- windows
  start(urls) {
    const mode = this.profile.settings.get('startup.mode');
    if ((mode === 'restore' || this.profile.sessions.returning) && this.profile.sessions.previous.length) { this.restorePrevious(); urls.forEach((url) => this.windows.at(-1).addTab({ url })); } else this.openWindow({ urls: urls.length ? urls : [mode === 'home' ? this.homeUrl() : `${scheme}://newtab/`] });
  }
  openWindow({ urls = [`${scheme}://newtab/`], ...options } = {}) {
    const near = this.focusedWindow();
    if (!options.bounds && near && !near.compact) { const now = near.win.getBounds(); const full = near.win.isMaximized() || near.win.isFullScreen(); options.bounds = beside(now, near.win.getNormalBounds(), screen.getDisplayMatching(now).workArea, full); options.maximized ??= near.win.isMaximized(); }
    const w = new Window(this, options); w.ready.then(() => setTimeout(() => { if (!w.closed) this.profile.blocker.ensure(); }, 250)); /* ready for the first page */ setTimeout(() => require('node:module').flushCompileCache?.(), 5000).unref?.(); this.windows.push(w); this.lastWindow = w;
    urls.forEach((url, i) => w.addTab({ url, activate: i === 0 })); return w;
  }
  openPrivate(urls) {
    if (!this.privateProfile) { this.privateProfile = new PrivateProfile(this.profile, this.tabOf); this.attach(this.privateProfile); }
    return this.openWindow({ ...(urls ? { urls } : {}), profile: this.privateProfile });
  }
  /** The window to use for things that belong to the normal profile. */
  normalWindow(profile = this.profile) { const ok = (w) => w && !w.closed && !w.compact && w.profile === profile; const f = this.focusedWindow(); return ok(f) ? f : ok(this.lastFull) ? this.lastFull : this.windows.findLast(ok) || null; }
  restorePrevious() {
    this.restored = true;
    for (const saved of this.profile.sessions.previous) {
      const b = saved.bounds; const seen = b && screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 20 && b.y < a.y + a.height - 80);
      const w = this.openWindow({ urls: [], maximized: !!saved.maximized, ...(seen ? { bounds: b } : {}) });
      const groups = (Array.isArray(saved.groups) ? saved.groups : []).filter((g) => g && typeof g.id === 'string' && COLORS.includes(g.color)); w.groups = groups.map((g) => ({ id: g.id, name: String(g.name || '').slice(0, 60), color: g.color, collapsed: false })); const known = w.groups; const shut = groups.filter((g) => g.collapsed).map((g) => g.id);
      for (const t of saved.tabs) { w.groups = known; w.addTab({ pinned: !!t.pinned, locked: !!t.locked, group: known.some((g) => g.id === t.group) ? t.group : null,  url: String(t.url), title: String(t.title || ''), favicon: this.profile.favicons.get(t.url), entries: Array.isArray(t.entries) ? t.entries : null, index: t.index | 0, activate: false }); }
      w.groups = known; w.arrange(); w.activate(w.tabs[saved.active] || w.tabs[0]); for (const g of w.groups) if (shut.includes(g.id) && w.active.group !== g.id) g.collapsed = true; w.changed();
    }
  }
  moveToNewWindow(tab) { const { profile } = tab; const from = tab.window; const w = this.openWindow({ urls: [], profile, maximized: false }); from.releaseTab(tab); w.receiveTab(tab); }
  windowClosing(window, event) {
    if (window.compact) return; const small = this.windows.filter((w) => w.compact && w.profile === window.profile); const same = this.windows.filter((w) => !w.compact && w.profile === window.profile).length; if (this.quitting || same > 1) return;
    const n = window.profile.downloads.live.size;
    if (n && dialog.showMessageBoxSync(window.win, { type: 'question', message: n === 1 ? 'A download is still running.' : `${n} downloads are still running.`, detail: 'Closing this window cancels them.', buttons: ['Close anyway', 'Keep browsing'], defaultId: 1, cancelId: 1 }) !== 0) { event.preventDefault(); return; }
    if (this.windows.length - small.length === 1) this.freezeSession(); else if (!window.profile.private) this.profile.sessions.saveNow(this.snapshot());
    for (const w of small) w.win.close(); // extensions' little windows go with the last real one
  }
  windowClosed(window) { this.windows = this.windows.filter((w) => w !== window);
    if (window.profile.private && !this.windows.some((w) => w.profile === window.profile)) { this.privateProfile = null; window.profile.close().catch((e) => console.error(e)); }
    if (!this.quitting) { this.saveSession(); this.extensions.sync(); } }
  showTab(id) { for (const w of this.windows) { const t = w.tabs.find((x) => x.id === id); if (t) { w.win.show(); w.win.focus(); w.activate(t); return; } } }

  // ---- session
  snapshot() { return this.windows.filter((w) => !w.closed && !w.compact && w.tabs.length && !w.profile.private).map((w) => w.snapshot()); }
  saveSession() { if (!this.quitting && this.windows.some((w) => !w.profile.private)) this.profile.sessions.saveSoon(() => (this.quitting ? this.frozen : this.snapshot())); }
  freezeSession() { if (this.quitting) return; this.frozen = this.snapshot(); this.quitting = true; this.updater.allowOnQuit(!this.profiles.othersRunning()); if (this.frozen.length) this.profile.sessions.saveNow(this.frozen); }
  quit() { const full = this.windows.filter((w) => !w.compact); if (full.length <= 1) (full[0] || this.windows[0])?.win.close(); else { this.freezeSession(); app.quit(); } }
  /** Close everything, saving tabs first, and come back as the new version. Tabs are restored even if that isn't the usual setting. */
  installUpdate() {
    if (this.profiles.othersRunning()) { dialog.showMessageBoxSync(this.focusedWindow()?.win, { type: 'info', message: 'Another profile is open.', detail: 'Close its windows first, then choose Restart to update again.', buttons: ['OK'] }); return; }
    const n = this.windows.reduce((sum, w) => (w.profile === this.profile ? Math.max(sum, w.profile.downloads.live.size) : sum), 0); const priv = this.windows.some((w) => w.profile.private);
    if (n || priv) { const r = dialog.showMessageBoxSync(this.focusedWindow()?.win, { type: 'question', message: 'Restart to update now?', detail: [n ? 'Downloads that are still running will be cancelled.' : '', priv ? 'Private windows will be closed and can’t be reopened.' : ''].filter(Boolean).join(' '), buttons: ['Restart now', 'Later'], defaultId: 1, cancelId: 1 }); if (r !== 0) return; }
    this.freezeSession(); this.profile.sessions.markReturn(); this.updater.install();
  }
  rememberClosed(c) { this.closed.push(c); if (this.closed.length > 50) this.closed.shift(); }
  reopenClosed(window, item = this.closed.at(-1)) {
    if (!item || window.profile.private) return; this.closed.splice(this.closed.indexOf(item), 1);
    window.addTab({ url: item.url, title: item.title, entries: item.entries, index: item.index, favicon: this.profile.favicons.get(item.url), at: Math.min(item.at, window.tabs.length) });
  }

  // ---- looking after many tabs
  lockIdle(idle = powerMonitor.getSystemIdleTime()) { const m = this.profile.settings.get('passwords.lockAfter'); if (m && idle > m * 60) this.profile.vault.lock(); }
  loginsPanel(window, anchor) { const t = window.active; if (!this.autofill.live(t)) { this.openInternal(window, 'passwords'); return; } this.autofill.show(t, { ...anchor, width: 320 }); }
  /** Side by side with the tab used just before this one, or a new one. Again to undo. */
  toggleSplit(window) { const t = window.active; if (!t) return; if (window.beside(t)) { window.unsplit(); return; } const other = window.tabs.filter((x) => x !== t && !window.groups.find((g) => g.id === x.group)?.collapsed).sort((a, b) => b.lastUsed - a.lastUsed)[0] || window.addTab({ activate: false, wake: true, after: t }); window.splitWith(other); }
  /** When less than a tenth of memory is free, the tab unused longest goes to sleep, one a minute. */
  sleepForMemory(free = os.freemem() / os.totalmem(), now = Date.now()) { if (free > 0.1 || !this.profile.settings.get('tabs.spareMemory')) return; const t = this.windows.flatMap((w) => w.tabs).filter((x) => now - x.lastUsed > 5 * 60000 && x.canSleep()).sort((a, b) => a.lastUsed - b.lastUsed)[0]; t?.sleep(); }
  sleepIdle(now = Date.now()) { const after = this.profile.settings.get('tabs.sleepAfter'); if (after) for (const w of this.windows) for (const t of w.tabs) if (now - t.lastUsed > after * 60000) t.sleep(); }
  /** Every open tab of this window's profile, most recently used first, and what was closed lately. */
  tabsPanel(window) {
    const mine = this.windows.filter((w) => w.profile === window.profile); const all = mine.flatMap((w) => w.tabs.map((t) => ({ t, w }))).sort((a, b) => b.t.lastUsed - a.t.lastUsed);
    const rows = all.map(({ t, w }) => { const g = w.groups.find((x) => x.id === t.group); return { ...t.tabState(), url: display(t.url), here: w === window && t === window.active, other: w !== window, groupName: g?.name || '', color: g?.color || '' }; });
    window.showOverlay('tabs', { rows, closed: window.profile.private ? [] : this.closed.slice(-8).reverse().map((c) => ({ title: c.title || c.url, url: display(c.url), favicon: this.profile.favicons.get(c.url), n: this.closed.indexOf(c) })), duplicates: duplicates(all.map((x) => x.t)).length }, { x: Math.round(window.win.getContentBounds().width / 2 - 260), y: window.inset.top - 8, width: 520 });
  }
  closeDuplicates(window) { const all = this.windows.filter((w) => w.profile === window.profile).flatMap((w) => w.tabs); for (const t of duplicates(all)) t.window.closeTab(t); }

  // ---- things a window can show
  openInternal(window, page, hash = '') {
    if (window.profile.private && page !== 'downloads') { const w = this.normalWindow(); if (!w) { this.openWindow({ urls: [`${scheme}://${page}/${hash}`] }); return; } w.win.show(); w.win.focus(); window = w; }
    const url = `${scheme}://${page}/${hash}`; const open = window.tabs.find((t) => internalPage(t.url) === page);
    if (open) { window.activate(open); if (hash) open.load(url); } else if (internalPage(window.active?.url) === 'newtab') { window.active.load(url); window.active.wc.focus(); } else window.addTab({ url, after: window.active });
  }
  /** Links and files handed over by Windows or the command line. */
  openExternal(urls) { const w = this.normalWindow(); if (!w) { this.openWindow({ urls }); return; } if (w.win.isMinimized()) w.win.restore(); w.win.show(); w.win.focus(); if (urls.length) urls.forEach((url) => w.addTab({ url })); }
  find(window) { if (!window.active?.wc) return; window.showOverlay('find', {}, { x: window.win.getContentBounds().width - 24, y: window.inset.top - 8, align: 'right' }, { sticky: true }); }
  sitePanel(window, anchor) {
    const t = window.active; const origin = originOf(t?.url); if (!t) return;
    window.showOverlay('site', { security: t.security(), host: /^https?:/.test(origin) ? new URL(origin).host : '', page: internalPage(t.url), cert: t.certError, host2: t.threat?.host || t.needsHttp?.host || '', permissions: origin ? window.profile.permissions.list(origin) : [], canClear: /^https?:/.test(origin) }, anchor);
  }
  bookmarkPage(window, anchor = { x: window.win.getContentBounds().width - 60, y: 76, align: 'right' }) {
    const t = window.active; const { bookmarks } = this.profile; if (!t || !/^(https?|file):/.test(t.url)) return;
    let b = bookmarks.find(t.url); const fresh = !b; if (!b) b = bookmarks.add({ title: t.title || t.url, url: t.url });
    window.showOverlay('bookmark', { bookmark: b, fresh, folders: folderList(bookmarks.tree()), tags: bookmarks.tags().map((t) => t.tag) }, anchor);
  }
  downloadsPanel(window, anchor) { window.profile.downloads.unseen = false; window.showOverlay('downloads', window.profile.downloads.list(6), anchor); window.changed(); }
  shieldPanel(window, anchor) {
    const t = window.active; const site = siteOf(t?.url); if (!site) return; const { guard, rules } = window.profile;
    window.showOverlay('shield', { site, everywhere: guard.on, on: guard.blocks(site), third: guard.cookies === 'third', cookies: rules.get(site, 'cookies') === 'allow', count: t.shield.count, hosts: [...t.shield.hosts].sort((a, b) => b[1] - a[1]).slice(0, 6), popups: t.popups, popupsAllowed: rules.get(site, 'popups') === 'allow' }, anchor);
  }
  async savePage(window) {
    const wc = window.active?.wc; if (!wc || !/^(https?|file):/.test(wc.getURL())) return;
    const title = (wc.getTitle() || 'page').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120);
    const { filePath } = await dialog.showSaveDialog(window.win, { defaultPath: path.join(this.profile.downloads.folder(), `${title}.html`), filters: [{ name: 'Web page', extensions: ['html'] }, { name: 'Web page, single file', extensions: ['mhtml'] }] });
    if (!filePath) return;
    await wc.savePage(filePath, /\.mhtml$/i.test(filePath) ? 'MHTML' : 'HTMLComplete').catch((e) => dialog.showErrorBox('The page couldn’t be saved', e.message));
  }
}
function folderList(tree, depth = 0) { return tree.filter((n) => n.url === null).flatMap((n) => [{ id: n.id, title: n.title, depth }, ...folderList(n.children, depth + 1)]); }

/** Addresses and web files from a command line; every other argument is ignored. */
function urlsFromArgs(args, cwd = process.cwd()) {
  return args.filter((a) => !a.startsWith('-')).map((a) => {
    if (/^(https?|file):\/\//i.test(a)) { try { return new URL(a).href; } catch { return null; } }
    if (/\.(html?|xhtml|svg|pdf|mhtml)$/i.test(a)) { const p = path.resolve(cwd, a); if (fs.existsSync(p)) return pathToFileURL(p).href; }
    return null;
  }).filter(Boolean);
}
module.exports = { Browser, urlsFromArgs };
