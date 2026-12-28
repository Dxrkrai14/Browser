'use strict';
// Everything the browser's own pages may ask the main process to do. Each command lists the pages
// allowed to call it; the caller is identified by the engine, not by anything the page says.
const { ipcMain, dialog, shell, app } = require('electron');
const fs = require('node:fs/promises');
const { scheme, name } = require('../shared/brand');
const { parseBookmarksHtml, toBookmarksHtml } = require('./store/bookmarks-html');
const { originOf } = require('./permissions');
const { PAGES } = require('./internal-pages');
const { siteOf } = require('./privacy/site-rules');
const { badRules } = require('./privacy/blocker');
const { LABELS } = require('./permissions');
const { PRESETS } = require('../shared/look');
const { TOOLBAR } = require('../shared/defaults');
const { OPTIONAL } = require('./menus');
const { COLORS } = require('./tab-groups');
const importer = require('./importer');

const str = (v, max = 8192) => { if (typeof v !== 'string' || v.length > max) throw new Error('Invalid text'); return v; };
const int = (v) => { if (!Number.isSafeInteger(v)) throw new Error('Invalid number'); return v; };
const num = (v) => { if (!Number.isFinite(v)) throw new Error('Invalid number'); return v; };
const box = (a) => ({ x: num(a.x), y: num(a.y), width: a.width === undefined ? undefined : num(a.width), align: a.align === 'right' ? 'right' : 'left' });
const icons = (c, rows) => rows.map((r) => ({ ...r, favicon: r.url ? c.profile.favicons.get(r.url) : '' }));
const openable = (u) => { str(u); if (!/^(https?|file|ftp|chrome-extension):/i.test(u) && !PAGES.has(new URL(u).host)) throw new Error('That address can’t be opened from here'); return u; };

const COMMANDS = {
  // --- the window's shell
  look: ['shell overlay hint newtab settings history bookmarks downloads protection', (c) => c.browser.look()],
  ready: ['shell', (c) => c.window.state()],
  'sidebar.width': ['shell', (c, w) => c.profile.settings.set('layout.sidebar', Math.max(160, Math.min(420, Math.round(num(w)))))],
  'profiles.menu': ['shell', (c, a) => c.browser.menus.popup(c.window, c.browser.profiles.menu(c.window)[0].submenu, box(a))],
  inset: ['shell', (c, n) => c.window.setInset({ top: num(n.top), right: num(n.right), bottom: num(n.bottom), left: num(n.left) })],
  action: ['shell overlay', (c, id) => c.browser.actions.run(str(id), c.window)],
  'tab.activate': ['shell', (c, id) => c.window.activate(c.window.tabs.find((t) => t.id === id))],
  'tab.close': ['shell', (c, id) => c.window.closeTab(c.window.tabs.find((t) => t.id === id))],
  'tab.move': ['shell', (c, id, to) => c.window.moveTab(int(id), int(to))],
  'group.move': ['shell', (c, id, to) => c.window.moveGroup(str(id), int(to))],
  'group.collapse': ['shell', (c, id, on) => c.window.collapse(str(id), !!on)],
  'panel.group': ['shell', (c, id, a) => { const g = c.window.groups.find((x) => x.id === id); if (g) c.window.showOverlay('group', { group: g, colors: COLORS, count: c.window.tabs.filter((t) => t.group === id).length }, box(a)); }],
  'group.edit': ['overlay', (c, id, change) => c.window.editGroup(str(id), change || {})],
  'group.act': ['overlay', (c, id, what) => { const w = c.window; const mine = w.tabs.filter((t) => t.group === id); w.hideOverlay(); if (!mine.length) return; if (what === 'add') w.addTab({ after: mine.at(-1) }); if (what === 'ungroup') w.ungroup(mine); if (what === 'close') mine.forEach((t) => w.closeTab(t)); }],
  'tabs.go': ['overlay', (c, id) => { c.window.hideOverlay(); c.browser.showTab(int(id)); }],
  'tabs.close': ['overlay', (c, id) => { const t = c.browser.windows.filter((w) => w.profile === c.profile).flatMap((w) => w.tabs).find((x) => x.id === id); if (t) t.window.closeTab(t); }],
  'tabs.reopen': ['overlay', (c, n) => { const item = c.browser.closed[int(n)]; c.window.hideOverlay(); if (item) c.browser.reopenClosed(c.window, item); }],
  'tabs.dedupe': ['overlay', (c) => { c.window.hideOverlay(); c.browser.closeDuplicates(c.window); }],
  'tab.mute': ['shell', (c, id) => { const t = c.window.tabs.find((x) => x.id === id); if (t?.wc) { t.wc.setAudioMuted(!t.wc.isAudioMuted()); c.window.changed(); } }],
  'tab.menu': ['shell', (c, id) => c.browser.menus.tab(c.window, id)],
  stop: ['shell', (c) => c.window.active?.wc?.stop()],
  'menu.main': ['shell', (c, a) => c.browser.menus.main(c.window, box(a))],
  'menu.bookmark': ['shell', (c, id) => c.browser.menus.bookmark(c.window, int(id))],
  'bar.open': ['shell', (c, id, a, newTab) => { const b = c.profile.bookmarks.get(int(id)); if (!b) return; if (b.url === null) c.browser.menus.folder(c.window, id, box(a)); else c.window.openLink(b.url, !!newTab); }],
  'omnibox.query': ['shell', (c, text, a) => c.window.omnibox.query(str(text), box(a))],
  'omnibox.select': ['shell', (c, i) => c.window.omnibox.select(int(i))],
  'omnibox.pick': ['shell overlay', (c, i, o = {}) => c.window.omnibox.pick(int(i), { newTab: !!o.newTab, text: o.text === undefined ? null : str(o.text) })],
  'omnibox.submit': ['shell', (c, text, o = {}) => c.window.omnibox.submit(str(text), { newTab: !!o.newTab })],
  'omnibox.close': ['shell', (c) => c.window.omnibox.close()],
  'focus.page': ['shell', (c) => c.window.active?.wc?.focus()],
  'panel.site': ['shell', (c, a) => c.browser.sitePanel(c.window, box(a))],
  'panel.bookmark': ['shell', (c, a) => c.browser.bookmarkPage(c.window, box(a))],
  'panel.downloads': ['shell', (c, a) => c.browser.downloadsPanel(c.window, box(a))],
  // --- overlay panels
  'link.size': ['hint', (c, s) => c.window.sizeLink({ width: num(s.width), height: num(s.height) })],
  'link.hide': ['hint', (c) => c.window.hint?.setVisible(false)],
  'overlay.size': ['overlay', (c, s) => c.window.sizeOverlay({ width: num(s.width), height: num(s.height) })],
  'overlay.close': ['overlay', (c) => c.window.hideOverlay()],
  'prompt.answer': ['overlay', (c, id, value) => { const p = c.window.prompts.find((x) => x.id === id); if (p) c.window.settle(p, value); }],
  'find.query': ['overlay', (c, text, o = {}) => {
    const wc = c.window.active?.wc; if (!wc) return; if (!str(text)) { wc.stopFindInPage('clearSelection'); return; }
    wc.findInPage(text, { forward: !o.back, findNext: !o.next, matchCase: false });
  }],
  'site.permission': ['overlay', (c, permission, allow) => { const o = originOf(c.window.active?.url); if (o) c.profile.permissions.set(o, str(permission), allow === null ? null : !!allow); }],
  'site.clear': ['overlay', async (c) => { const t = c.window.active; const o = originOf(t?.url); if (!/^https?:/.test(o)) return; await c.profile.clearSite(o); t.reload(); c.window.hideOverlay(); }],
  'site.trust': ['overlay', (c) => { const t = c.window.active; if (!t?.certError) return; c.browser.trustedCerts.add(t.certError.key); const { url } = t; t.certError = null; c.window.hideOverlay(); t.load(url); }],
  'panel.shield': ['shell', (c, a) => c.browser.shieldPanel(c.window, box(a))],
  'shield.set': ['overlay', (c, rule, value) => { const t = c.window.active; const site = siteOf(t?.url); if (!site) return; const v = { blocking: value ? null : 'off', cookies: value ? 'allow' : null, popups: value ? 'allow' : null }[str(rule)]; if (v === undefined) throw new Error('Unknown rule'); c.profile.rules.set(site, rule, v); c.browser.tell(['protection'], 'settings'); if (rule !== 'popups') { c.window.hideOverlay(); t.reload(); } else c.window.changed(); }],
  'shield.popup': ['overlay', (c, i) => { const t = c.window.active; const [url] = t?.popups.splice(int(i), 1) || []; c.window.hideOverlay(); if (url && /^https?:/.test(url)) c.window.addTab({ url, after: t, openerId: t.id }); }],
  'site.openAnyway': ['overlay', (c) => {
    const t = c.window.active; if (!t) return; c.window.hideOverlay();
    if (t.threat) { const { host, url } = t.threat; t.allowedThreat = host; t.threat = null; t.load(url); } else if (t.needsHttp) { const { host, url } = t.needsHttp; c.profile.guard.http.add(host); t.needsHttp = null; t.load(url); }
  }],
  // --- ad and tracker blocking
  'protection.load': ['protection', (c) => ({ ...c.profile.stats.summary(), on: c.profile.settings.get('blocking.on'), lists: c.profile.blocker.lists(), busy: c.profile.blocker.busy, rules: c.profile.settings.get('blocking.rules'), exceptions: c.profile.rules.list() })],
  'protection.list': ['protection', (c, id, on) => c.profile.settings.set('blocking.lists', { ...c.profile.settings.get('blocking.lists'), [str(id, 40)]: !!on })],
  'protection.addList': ['protection', (c, url) => { const all = c.profile.settings.get('blocking.custom'); const u = new URL(str(url, 2000)).href; if (c.profile.blocker.lists().some((l) => l.url === u)) throw new Error('That list is already here'); c.profile.settings.set('blocking.custom', [...all, { url: u }]); }],
  'protection.removeList': ['protection', (c, url) => c.profile.settings.set('blocking.custom', c.profile.settings.get('blocking.custom').filter((l) => l.url !== url))],
  'protection.update': ['protection', (c) => c.profile.blocker.refresh({ force: true })],
  'protection.rules': ['protection', (c, text) => { c.profile.settings.set('blocking.rules', str(text, 500000)); return badRules(text); }],
  'protection.exception': ['protection', (c, site, rule) => c.profile.rules.set(str(site), str(rule), null)],
  'protection.reset': ['protection', (c) => c.profile.stats.reset()],
  // --- downloads
  'downloads.list': ['downloads overlay', (c) => c.profile.downloads.list()],
  'downloads.act': ['downloads overlay', (c, id, action) => c.profile.downloads.act(int(id), str(action), c.window.win)],
  'downloads.clear': ['downloads', (c) => c.profile.downloads.clearList()],
  // --- bookmarks
  'bookmarks.tree': ['bookmarks overlay', (c) => c.profile.bookmarks.tree()],
  'bookmarks.children': ['bookmarks', (c, id) => icons(c, c.profile.bookmarks.children(int(id)))],
  'bookmarks.search': ['bookmarks', (c, q) => icons(c, c.profile.bookmarks.search(str(q).split(/\s+/).filter(Boolean)))],
  'bookmarks.add': ['bookmarks', (c, b) => c.profile.bookmarks.add({ parent: int(b.parent), title: str(b.title), url: b.url == null ? null : str(b.url) })],
  'bookmarks.update': ['bookmarks overlay', (c, id, b) => c.profile.bookmarks.update(int(id), { title: str(b.title), url: b.url === undefined ? undefined : str(b.url) })],
  'bookmarks.move': ['bookmarks overlay', (c, id, parent, index) => c.profile.bookmarks.move(int(id), int(parent), index ?? Infinity)],
  'bookmarks.remove': ['bookmarks overlay', (c, id) => c.profile.bookmarks.remove(int(id))],
  'bookmarks.import': ['bookmarks settings', async (c) => {
    const { filePaths } = await dialog.showOpenDialog(c.window.win, { title: 'Import bookmarks', filters: [{ name: 'Bookmarks file', extensions: ['html', 'htm'] }], properties: ['openFile'] });
    if (!filePaths[0]) return null; const tree = parseBookmarksHtml(await fs.readFile(filePaths[0], 'utf8'));
    if (!tree.length) throw new Error('No bookmarks were found in that file. Export bookmarks from your other browser as HTML and choose that file.');
    return c.profile.bookmarks.importTree(tree);
  }],
  'import.find': ['settings', () => importer.find().map(({ id, browser, profile, bookmarks, history }) => ({ id, browser, profile, bookmarks, history }))],
  'import.run': ['settings', async (c, id, want) => { const s = importer.find()[int(id)]; if (!s) throw new Error('That browser’s data is no longer there'); return importer.bring(s, { bookmarks: !!want.bookmarks, history: !!want.history }, c.profile); }],
  'bookmarks.export': ['bookmarks settings', async (c) => {
    const { filePath } = await dialog.showSaveDialog(c.window.win, { title: 'Export bookmarks', defaultPath: 'Bookmarks.html' });
    if (!filePath) return false; await fs.writeFile(filePath, toBookmarksHtml(c.profile.bookmarks.tree())); return true;
  }],
  // --- history
  'history.list': ['history', (c, q) => icons(c, c.profile.history.list(q))],
  'history.remove': ['history', (c, ids) => c.profile.history.removeVisits(ids.map(int))],
  'history.removeHost': ['history', (c, host) => { c.profile.history.removeHost(str(host)); const site = siteOf(`https://${host}/`); if (!c.profile.db.prepare('SELECT 1 FROM urls WHERE host=? OR host LIKE ? LIMIT 1').get(site, `%.${site}`)) c.profile.stats.forget(site); }],
  // --- new tab
  'newtab.load': ['newtab', (c) => {
    const s = c.profile.settings; const first = (list) => icons(c, list.filter((b) => b.url));
    return { bookmarks: first(c.profile.bookmarks.children(1)).slice(0, 12), top: icons(c, c.profile.history.top(8)), show: s.get('newtab.show'), background: c.profile.private ? '' : c.browser.background() || s.get('newtab.background').replace('image', ''), private: c.profile.private };
  }],
  'newtab.go': ['newtab', (c, text) => c.window.omnibox.submit(str(text))],
  // --- settings
  'settings.load': ['settings', (c) => ({ values: c.profile.settings.all(), defaults: { engines: require('../shared/defaults').SETTINGS['search.engines'].default }, downloadsFolder: c.profile.downloads.folder(), permissions: c.profile.permissions.list(), permissionNames: Object.entries(LABELS).map(([id, label]) => ({ id, label })), version: app.getVersion(), engine: process.versions.chrome, isDefault: app.isDefaultProtocolClient('https'), profileFolder: c.profile.dir,
    shortcuts: c.browser.actions.list(), presets: PRESETS, toolbar: TOOLBAR, menuItems: OPTIONAL, profiles: c.browser.profiles.view(), windows: process.platform === 'win32' })],
  'settings.set': ['settings', (c, key, value) => c.profile.settings.set(str(key), value)],
  'update.state': ['settings', (c) => c.browser.updater.state],
  'update.check': ['settings', (c) => c.browser.updater.check()],
  'update.install': ['settings shell', (c) => c.browser.installUpdate()],
  'shortcut.capture': ['settings', (c) => c.browser.actions.capture()],
  'shortcut.assign': ['settings', (c, id, key) => c.browser.actions.assign(str(id), str(key))],
  'shortcut.clear': ['settings', (c, id, reset) => c.browser.actions.clear(str(id), !!reset)],
  'theme.apply': ['settings', (c, values) => c.browser.applyTheme(values)],
  'theme.save': ['settings', (c, name) => { const n = str(name, 60).trim(); if (!n) throw new Error('Give the theme a name'); c.browser.saveTheme(n); }],
  'theme.delete': ['settings', (c, name) => c.profile.settings.set('themes.saved', c.profile.settings.get('themes.saved').filter((t) => t.name !== name))],
  'theme.export': ['settings', (c) => c.browser.exportJson(c.window, 'Export theme', 'Theme.json', { kind: 'browser-theme', name: 'My theme', values: c.browser.currentTheme() })],
  'theme.import': ['settings', async (c) => { const d = await c.browser.importJson(c.window, 'Import theme', 'browser-theme'); if (!d) return false; c.browser.addTheme(c.window, d); return true; }],
  'backup.export': ['settings', (c) => c.browser.exportJson(c.window, 'Back up settings', 'Browser settings.json', { kind: 'browser-settings', version: app.getVersion(), values: c.profile.settings.all() })],
  'backup.import': ['settings', async (c) => { const d = await c.browser.importJson(c.window, 'Restore settings', 'browser-settings'); return d ? c.browser.restoreSettings(c.window, d) : null; }],
  'newtab.picture': ['settings', async (c) => { const { filePaths } = await dialog.showOpenDialog(c.window.win, { title: 'Choose a picture', properties: ['openFile'], filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png'] }] }); if (!filePaths[0]) return false; c.browser.setPicture(filePaths[0]); return true; }],
  'profile.create': ['settings', (c, name) => { const id = c.browser.profiles.create(str(name)); c.browser.refresh(); c.browser.profiles.open(id); }],
  'profile.update': ['settings', (c, id, change) => { c.browser.profiles.update(str(id), change); c.browser.refresh(); }],
  'profile.open': ['settings', (c, id) => c.browser.profiles.open(str(id))],
  'profile.delete': ['settings', (c, id) => { c.browser.profiles.remove(str(id)); c.browser.refresh(); }],
  'settings.reset': ['settings', (c) => c.profile.settings.reset()],
  'settings.pickFolder': ['settings', async (c) => { const { filePaths } = await dialog.showOpenDialog(c.window.win, { properties: ['openDirectory', 'createDirectory'], defaultPath: c.profile.downloads.folder() }); if (filePaths[0]) c.profile.settings.set('downloads.folder', filePaths[0]); }],
  'settings.permission': ['settings', (c, origin, permission) => c.profile.permissions.set(str(origin), str(permission), null)],
  'settings.clearData': ['settings', (c, w) => c.profile.clearData({ from: w.hours ? Date.now() - num(w.hours) * 36e5 : 0, history: !!w.history, cookies: !!w.cookies, cache: !!w.cache, downloads: !!w.downloads, permissions: !!w.permissions })],
  'settings.page': ['settings', (c, page) => { if (page === 'protection') c.browser.openInternal(c.window, page); }],
  'cookies.sites': ['settings', (c) => c.profile.cookieSites()],
  'cookies.remove': ['settings', (c, site) => c.profile.removeCookies(str(site))],
  'settings.licences': ['settings', (c) => c.window.addTab({ url: require('node:url').pathToFileURL(app.isPackaged ? require('node:path').join(process.resourcesPath, 'licences.html') : require('node:path').join(__dirname, '../../build/licences.html')).href })],
  'settings.openFolder': ['settings', (c) => shell.openPath(c.profile.dir)],
  'settings.makeDefault': ['settings', async () => { for (const p of ['http', 'https']) app.setAsDefaultProtocolClient(p); if (process.platform === 'win32') await shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(name)}`); return app.isDefaultProtocolClient('https'); }],
  // --- links on internal pages
  open: ['newtab history bookmarks', (c, url, o = {}) => c.window.openLink(openable(url), !!o.newTab)],
};
const table = new Map(Object.entries(COMMANDS).map(([k, [who, run]]) => [k, { who: new Set(who.split(' ')), run }]));

/** Work out which internal page is calling. Anything else, including every website, gets null. */
function identify(browser, event) {
  const frame = event.senderFrame; if (!frame || frame.parent) return null;
  let u; try { u = new URL(frame.url); } catch { return null; }
  if (u.protocol !== `${scheme}:`) return null;
  for (const window of browser.windows) {
    if (window.win.webContents === event.sender) return u.host === 'shell' ? { window, page: 'shell' } : null;
    if (window.hint?.webContents === event.sender) return u.host === 'hint' ? { window, page: 'hint' } : null;
    if (window.overlay.webContents === event.sender) return u.host === 'overlay' ? { window, page: 'overlay' } : null;
    if (window.tabs.some((t) => t.wc === event.sender)) return PAGES.has(u.host) ? { window, page: u.host } : null;
  }
  return null;
}
function registerCommands(browser) {
  // From websites: the only two questions the preload script asks. The page itself can't send these.
  const frameOf = (event) => { const f = event.senderFrame; const tab = f && browser.tabOf(event.sender.id); return tab && /^https?:/.test(f.url) ? { f, guard: tab.profile.guard, top: f.top?.url || f.url } : null; };
  ipcMain.on('page-start', (event, agent) => { try { const x = frameOf(event); event.returnValue = x ? x.guard.pageStart(x.f.url, x.top, !x.f.parent, typeof agent === 'string' ? agent : '') : null; } catch (e) { console.error('Page start:', e); event.returnValue = null; } });
  ipcMain.on('gesture-on', (event) => { event.returnValue = browser.profile.settings.get('gestures.on') && !!browser.tabOf(event.sender.id); });
  ipcMain.on('gesture', (event, path) => { const tab = browser.tabOf(event.sender.id); if (tab && typeof path === 'string' && /^[LRUD]{1,4}$/.test(path)) tab.gesture(path); });
  ipcMain.handle('page-dom', (event, found) => { const x = frameOf(event); return x ? x.guard.pageDom(x.f.url, x.top, found) : ''; });
  ipcMain.handle('command', async (event, id, ...args) => {
    const who = identify(browser, event); const cmd = table.get(id);
    if (!who || !cmd || !cmd.who.has(who.page)) return { error: 'Not allowed' };
    try { return { value: await cmd.run({ browser, profile: who.window.profile, ...who }, ...args) }; } catch (e) { return { error: e.message }; }
  });
}
module.exports = { registerCommands, COMMANDS: table };
