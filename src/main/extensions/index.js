'use strict';
// Installs, loads and updates extensions, and carries messages between them and the browser. They belong to the
// normal profile only: the engine can't run them in private windows.
const { ipcMain, Menu, nativeImage, net, app, dialog } = require('electron'); const path = require('node:path'); const fs = require('node:fs'); const { EventEmitter } = require('node:events');
const { openCrx, unpack, translate, idOfKey, parseManifest } = require('./crx'); const store = require('./store'); const { describe, lacking, wantsMore } = require('./describe'); const { matches } = require('./match'); const { Api, CALLS, cookieOut, cookieUrl, downloadOut, frameOut } = require('./api'); const { Capture } = require('./capture'); const { Rules } = require('./rules'); const { Popup } = require('./popup'); const { readJson, writeJson } = require('../store/json-file');
const DAY = 24 * 36e5; const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Extensions extends EventEmitter {
  constructor(browser) {
    super(); this.browser = browser; this.profile = browser.profile; this.home = path.join(this.profile.dir, 'Extensions'); this.file = path.join(this.home, 'extensions.json'); this.fetch = (u, o) => net.fetch(u, o);
    const saved = readJson(this.file, {}); this.list = Array.isArray(saved.list) ? saved.list : []; this.menuItems = saved.menus || {}; this.gone = saved.gone || []; this.checked = saved.checked || 0; this.actions = new Map(); this.heard = new Map(); this.frames = new Map(); this.errors = new Map(); this.busy = new Set(); this.icons = new Map(); this.popup = null; this.seen = null; this.api = new Api(this); this.menus = new ExtensionMenus(this); this.capture = new Capture(this); this.profile.permissions.mayCapture = (wc, who) => this.capture.allows(wc, who); this.rules = new Rules(this); this.profile.guard.extra = this.rules; this.engine = this.profile.session.extensions; this.workers = new WeakSet();
    this.list = this.list.filter((e) => { try { e.dir = e.source === 'folder' ? e.dir : path.join(this.home, e.id, e.version); e.manifest = this.original(e); return true; } catch (x) { console.error(`Extension ${e.name} can’t be read:`, x.message); return false; } });
  }
  /** The manifest as its developer wrote it. The copy the engine reads may also hold permissions granted later. */
  original(e) { return e.source === 'folder' ? parseManifest(fs.readFileSync(path.join(e.dir, 'manifest.json'))) : JSON.parse(fs.readFileSync(`${e.dir}.json`, 'utf8')); }
  save() { writeJson(this.file, { list: this.list.map(({ manifest, dir, ...e }) => (e.source === 'folder' ? { ...e, dir } : e)), menus: this.menuItems, gone: this.gone, checked: this.checked }); this.emit('change'); }
  get(id) { return this.list.find((e) => e.id === id); }
  text(id, t) { const e = this.get(id); return e && t ? translate(t, e.dir, e.manifest, [app.getLocale(), 'en']) : t || ''; }

  // ---- starting
  async start() {
    this.addListener('change', () => this.tellStore());
    const { session } = this.profile; 
    const answer = async (who, name, json) => { try { const run = Object.hasOwn(CALLS, name) && CALLS[name]; if (!who || !run) throw new Error('Not available'); const value = await run(this.api, who, ...JSON.parse(json)); return JSON.stringify({ value: value ?? null }); } catch (e) { return JSON.stringify({ error: e.message }); } };
    ipcMain.handle('extension', (e, name, json) => answer(this.caller(e), name, json));
    ipcMain.on('extension-listen', (e, name) => { const who = this.caller(e); if (!who || typeof name !== 'string') return; const all = this.frames.get(who.id) || new Map(); this.frames.set(who.id, all); const f = e.senderFrame; const key = `${f.processId}:${f.routingId}`; const had = all.get(key); if (had?.frame === f) had.names.add(name); else all.set(key, { frame: f, names: new Set([name]) }); });
    session.serviceWorkers.on('running-status-changed', ({ runningStatus, versionId }) => {
      if (runningStatus !== 'starting') return; const w = session.serviceWorkers.getWorkerFromVersionID(versionId); const id = /^chrome-extension:\/\/([a-p]{32})\//.exec(w?.scope || '')?.[1]; if (!id || this.workers.has(w)) return; this.workers.add(w);
      w.ipc.handle('extension', (_e, name, json) => answer(this.on(id) ? { id, window: null, tab: null } : null, name, json)); w.ipc.on('extension-listen', (_e, name) => { if (typeof name === 'string') { const h = this.heard.get(id) || new Set(); h.add(name); this.heard.set(id, h); } });
    });
    session.serviceWorkers.on('console-message', (_e, d) => { if (d.level >= 3) this.problem(/^chrome-extension:\/\/([a-p]{32})/.exec(d.sourceUrl || '')?.[1], d.message); });
    session.cookies.on('changed', (_e, cookie, cause, removed) => { for (const id of this.hearing('cookies.onChanged')) if (this.api.has(id, 'cookies') && this.api.reaches(id, cookieUrl(cookie))) this.emitTo(id, 'cookies.onChanged', { cookie: cookieOut(cookie), removed, cause: /^inserted/.test(cause) ? 'explicit' : cause }); });
    const { downloads } = this.profile; const last = new Map(); downloads.on('start', ({ id }) => { const d = downloads.list().find((x) => x.id === id); last.set(id, 'in_progress'); for (const x of this.hearing('downloads.onCreated')) if (d && this.api.has(x, 'downloads')) this.emitTo(x, 'downloads.onCreated', downloadOut(d)); });
    downloads.on('done', ({ id, state }) => { const now = state === 'completed' ? 'complete' : 'interrupted'; for (const x of this.hearing('downloads.onChanged')) if (this.api.has(x, 'downloads')) this.emitTo(x, 'downloads.onChanged', { id, state: { previous: last.get(id) || 'in_progress', current: now } }); last.delete(id); });
    this.profile.afterClear = () => this.reloadAll(); this.sweep(); await Promise.all(this.list.filter((e) => e.on).map((e) => this.load(e, 'startup'))); this.timer = setInterval(() => this.checkSoon(), 36e5); this.timer.unref?.(); setTimeout(() => this.checkSoon(), 60000).unref?.();
  }
  on(id) { return !!this.get(id)?.on && !!this.engine.getExtension(id); }
  /** Who a call comes from, judged by the engine's own record of the frame, never by what the call says. */
  caller(event) { const f = event.senderFrame; if (!f || event.sender.session !== this.profile.session) return null; const id = /^chrome-extension:\/\/([a-p]{32})\//.exec(f.url)?.[1]; if (!id || f.origin !== `chrome-extension://${id}` || !this.on(id)) return null; return { id, frame: f, tab: this.browser.tabOf(event.sender.id), window: this.popup?.wc === event.sender ? this.popup.window : null }; }
  problem(id, message) { if (!this.get(id)) return; const list = this.errors.get(id) || []; const m = String(message).slice(0, 500); if (!list.includes(m)) list.push(m); this.errors.set(id, list.slice(-20)); this.emit('change'); }

  /** @param why 'startup', 'install', 'update' or nothing @param from the version before an update */
  async load(e, why = '', from = '') {
    if (!this.scripts) { this.scripts = true; const { session } = this.profile; const file = path.join(__dirname, '..', '..', 'preload', 'extension.js'); for (const type of ['frame', 'service-worker']) session.registerPreloadScript({ type, filePath: file }); } // costs every page a little, so only once there's an extension
    this.actions.delete(e.id); this.heard.delete(e.id); this.errors.delete(e.id); this.icons.delete(e.id);
    try {
      if (e.source !== 'folder') { const m = { ...e.manifest }; if (e.extra) { m.permissions = [...new Set([...(m.permissions || []), ...e.extra.permissions])]; m.host_permissions = [...new Set([...(m.host_permissions || []), ...e.extra.origins])]; } writeJson(path.join(e.dir, 'manifest.json'), m); }
      this.rules.load(e); const x = await this.engine.loadExtension(e.dir, { allowFileAccess: false }); if (x.id !== e.id) { this.engine.removeExtension(x.id); throw new Error('Its files have changed'); }
      if (e.manifest.background?.service_worker) await Promise.race([this.worker(e.id), wait(8000)]).catch((err) => this.problem(e.id, `Its background part didn’t start: ${err.message}`));
      const name = why === 'startup' ? 'runtime.onStartup' : 'runtime.onInstalled'; for (let n = 0; why && n < 20 && !this.heard.get(e.id)?.has(name); n++) await wait(50); // its background part says what it listens for just after starting
      if (why === 'startup') this.emitTo(e.id, name); else if (why) this.emitTo(e.id, name, { reason: why, ...(from ? { previousVersion: from } : {}) });
    } catch (err) { console.error(`Extension ${e.name}:`, err.message); this.problem(e.id, err.message); }
    this.browser.refresh(); this.emit('change');
  }
  unload(id) { if (this.popup?.id === id) this.popup.close(); if (this.engine.getExtension(id)) this.engine.removeExtension(id); this.rules.unload(id); this.heard.delete(id); this.frames.delete(id); this.actions.delete(id); this.browser.refresh(); }
  async reload(id) { const e = this.get(id); this.unload(id); if (e?.on) { if (e.source === 'folder') { e.manifest = this.original(e); e.version = String(e.manifest.version); e.name = this.text(id, e.manifest.name); } await this.load(e); } }
  async reloadAll() { for (const e of this.list) if (e.on) await this.reload(e.id); }
  /** Permissions granted later reach the engine once it's started again, when nothing of it is open. */
  applySoon(id) { clearInterval(this.applying); let n = 0; this.applying = setInterval(() => { if (this.popup?.id === id && ++n < 600) return; clearInterval(this.applying); this.reload(id); }, 1000); this.applying.unref?.(); }

  // ---- messages to extensions
  /** Its background worker, started if it was asleep. Asking while it's already starting fails, so that's tried again. */
  async worker(id, tries = 6) { for (let n = 1; ; n++) try { return await this.profile.session.serviceWorkers.startWorkerForScope(`chrome-extension://${id}/`); } catch (e) { if (n >= tries || !this.engine.getExtension(id)) throw e; await wait(150 * n); } }
  hearing(name) { if (!this.list.length) return []; return this.list.filter((e) => this.on(e.id) && (this.heard.get(e.id)?.has(name) || [...(this.frames.get(e.id)?.values() || [])].some((f) => f.names.has(name)))).map((e) => e.id); }
  emitTo(id, name, ...args) {
    if (!this.on(id)) return; const json = JSON.stringify(args); const all = this.frames.get(id);
    for (const [k, f] of all || []) { let live = false; try { live = !f.frame.isDestroyed() && f.frame.url.startsWith(`chrome-extension://${id}/`); } catch { /* gone */ } if (!live) all.delete(k); else if (f.names.has(name)) f.frame.send('extension-event', name, json); }
    if (this.heard.get(id)?.has(name)) this.worker(id).then((w) => w.send('extension-event', name, json)).catch((e) => this.problem(id, `Its background part didn’t wake: ${e.message}`));
  }
  tell(name, ...args) { for (const id of this.hearing(name)) this.emitTo(id, name, ...args); }
  /** Compare tabs with the last time and report what changed. Called whenever a window redraws. */
  sync() {
    if (!this.list.length) return;
    const { api } = this; const NAMES = ['tabs.onCreated', 'tabs.onUpdated', 'tabs.onActivated', 'tabs.onRemoved', 'tabs.onMoved']; if (!NAMES.some((n) => this.hearing(n).length)) { this.seen = null; return; }
    const now = new Map(api.tabs().map((t) => [t.id, { t, id: api.tabId(t), window: t.window.win.id, index: t.window.tabs.indexOf(t), active: t.window.active === t, status: t.loading ? 'loading' : 'complete', url: t.url, title: t.tabState().title, favIconUrl: t.favicon || '', pinned: t.pinned, audible: !!t.wc?.isCurrentlyAudible(), muted: !!t.wc?.isAudioMuted(), discarded: !t.view }])); const was = this.seen; this.seen = now; if (!was) return;
    for (const [k, o] of was) if (now.get(k)?.id !== o.id) this.tell('tabs.onRemoved', o.id, { windowId: o.window, isWindowClosing: !api.windows().some((w) => w.win.id === o.window) });
    for (const [k, n] of now) {
      const o = was.get(k); if (!o || o.id !== n.id) { for (const id of this.hearing('tabs.onCreated')) this.emitTo(id, 'tabs.onCreated', api.tabInfo(n.t, id)); } if (n.active && !(o?.active && o.id === n.id)) this.tell('tabs.onActivated', { tabId: n.id, windowId: n.window }); if (!o || o.id !== n.id) continue; if (o.window === n.window && o.index !== n.index && was.size === now.size) this.tell('tabs.onMoved', n.id, { windowId: n.window, fromIndex: o.index, toIndex: n.index });
      const d = {}; for (const f of ['status', 'url', 'title', 'favIconUrl', 'pinned', 'audible', 'discarded']) if (o[f] !== n[f]) d[f] = n[f]; if (o.muted !== n.muted) d.mutedInfo = { muted: n.muted }; if (d.url && !d.status && n.status === 'loading') d.status = 'loading'; if (!Object.keys(d).length) continue;
      for (const id of this.hearing('tabs.onUpdated')) { const info = api.tabInfo(n.t, id); const mine = { ...d }; if (!('url' in info)) { delete mine.url; delete mine.title; delete mine.favIconUrl; } if (Object.keys(mine).length) this.emitTo(id, 'tabs.onUpdated', n.id, mine, info); }
    }
  }
  /** Report a tab's page loads to extensions that may see them. */
  watch(tab) {
    if (tab.profile !== this.profile) return; const { wc } = tab; const frame = (pid, rid) => { try { return wc.mainFrame.framesInSubtree.find((f) => f.processId === pid && f.routingId === rid); } catch { return null; } };
    const say = (name, d) => { for (const id of this.hearing(`webNavigation.${name}`)) if (this.api.has(id, 'webNavigation')) this.emitTo(id, `webNavigation.${name}`, { tabId: wc.id, timeStamp: Date.now(), documentLifecycle: 'active', processId: -1, ...d }); }; const top = (url) => ({ frameId: 0, parentFrameId: -1, frameType: 'outermost_frame', url }); const out = (pid, rid, url) => { const f = frame(pid, rid); return { ...(f ? frameOut(f, wc) : { frameId: -1, parentFrameId: -1 }), url }; };
    wc.on('did-start-navigation', (e) => { if (!e.isSameDocument) say('onBeforeNavigate', e.isMainFrame ? top(e.url) : { ...(e.frame ? frameOut(e.frame, wc) : {}), url: e.url }); });
    wc.on('did-frame-navigate', (_e, url, _c, _t, main, pid, rid) => { if (main) for (const [id, t] of this.api.touched) if (t.tab === tab.id && !url.startsWith(`${t.origin}/`)) this.api.touched.delete(id); say('onCommitted', { ...(main ? top(url) : out(pid, rid, url)), transitionType: main ? 'link' : 'auto_subframe', transitionQualifiers: [] }); });
    wc.on('dom-ready', () => say('onDOMContentLoaded', top(wc.getURL()))); wc.on('did-frame-finish-load', (_e, main, pid, rid) => { const f = main ? null : frame(pid, rid); if (main || f) say('onCompleted', main ? top(wc.getURL()) : frameOut(f, wc)); }); wc.on('did-fail-load', (_e, _code, error, url, main, pid, rid) => say('onErrorOccurred', { ...(main ? top(url) : out(pid, rid, url)), error: `net::${error}` }));
    let before = ''; wc.on('did-navigate', (_e, u) => { before = u; }); wc.on('did-navigate-in-page', (_e, url, main, pid, rid) => { const hash = main && before.split('#')[0] === url.split('#')[0] && before !== url; if (main) before = url; say(hash ? 'onReferenceFragmentUpdated' : 'onHistoryStateUpdated', { ...(main ? top(url) : out(pid, rid, url)), transitionType: 'link', transitionQualifiers: [] }); });
  }

  // ---- buttons, menus and shortcuts
  picture(file) { try { return nativeImage.createFromPath(file); } catch { return nativeImage.createEmpty(); } }
  iconFile(id) { const e = this.get(id); const m = e.manifest; const a = m.action?.default_icon; const set = a && typeof a === 'object' && Object.keys(a).length ? a : m.icons || {}; const pick = typeof a === 'string' ? a : Object.entries({ ...m.icons, ...set }).sort((x, y) => x[0] - y[0]).find(([s]) => s >= 32)?.[1] || Object.values(set).at(-1); if (typeof pick !== 'string') return ''; const f = path.join(e.dir, path.normalize(pick)); return f.startsWith(e.dir + path.sep) ? f : ''; }
  icon(id) { if (!this.icons.has(id)) { const i = this.get(id) ? this.picture(this.iconFile(id)) : null; this.icons.set(id, i && !i.isEmpty() ? i.resize({ height: 32, quality: 'best' }).toDataURL() : ''); } return this.icons.get(id); }
  /** What the toolbar shows for a window's current tab. */
  buttons(window) { if (window.profile !== this.profile) return []; return this.list.filter((e) => e.shown !== false && this.on(e.id) && this.api.action(e.id).on).map((e) => { const a = this.api.getAction(e.id, window.active); return { id: e.id, title: a.title || e.name, icon: a.icon || this.icon(e.id), text: a.text, color: a.color, ink: a.ink, enabled: a.enabled }; }); }
  press(window, id, anchor) {
    if (!this.on(id) || window.profile !== this.profile || !window.active) return; const tab = window.active; const a = this.api.getAction(id, tab); const open = this.popup; if (open) { open.close(); if (open.id === id) return; } if (this.shut?.id === id && Date.now() - this.shut.at < 250) return; if (!a.enabled) return; this.api.touch(id, tab);
    if (!a.popup) { this.emitTo(id, 'action.onClicked', this.api.tabInfo(tab, id)); return; } window.hideOverlay(); const p = new Popup(window, this.profile.session, new URL(a.popup, `chrome-extension://${id}/`).href, anchor || { x: window.win.getContentBounds().width - 44, y: window.inset.top }, () => { if (this.popup === p) { this.popup = null; this.shut = { id, at: Date.now() }; } }); p.id = id; this.popup = p;
  }
  options(window, id) { const e = this.get(id); const p = e?.manifest.options_ui?.page || e?.manifest.options_page; if (p && this.on(id)) { const url = new URL(p, `chrome-extension://${id}/`).href; const open = window.tabs.find((t) => t.url === url); if (open) window.activate(open); else window.addTab({ url, after: window.active }); } }
  hasOptions(e) { return !!(e.manifest.options_ui?.page || e.manifest.options_page); }
  buttonMenu(window, id, at) { const e = this.get(id); if (!e) return; const own = this.menus.build(id, ['action', 'all'], window.active, {}); Menu.buildFromTemplate([{ label: e.name.replace(/&/g, '&&'), enabled: false }, { type: 'separator' }, ...own, ...(own.length ? [{ type: 'separator' }] : []), { label: 'Options', visible: this.hasOptions(e), click: () => this.options(window, id) }, { label: 'Hide this button', click: () => { e.shown = false; this.save(); this.browser.refresh(); } }, { label: 'Manage extensions', click: () => this.browser.openInternal(window, 'extensions') }]).popup({ window: window.win, x: Math.round(at.x), y: Math.round(at.y) }); }
  /** Shortcuts an extension asks for, unless the browser or another extension already uses them. */
  commands(id) { const taken = new Set(this.browser.actions.list().flatMap((a) => a.keys.map((k) => k.toLowerCase()))); const out = []; for (const e of this.list) { if (!this.on(e.id) && e.id !== id) continue; for (const [name, d] of Object.entries(e.manifest.commands || {})) { const raw = typeof d.suggested_key === 'string' ? d.suggested_key : d.suggested_key?.windows || d.suggested_key?.default || ''; const key = raw.replace(/\s/g, '').replace('Command', 'Ctrl').replace('MacCtrl', 'Ctrl').replace(/Comma$/, ',').replace(/Period$/, '.'); const order = key && [...['Ctrl', 'Alt', 'Shift'].filter((k) => key.split('+').includes(k)), key.split('+').at(-1)].join('+'); const free = !!order && !taken.has(order.toLowerCase()); if (free) taken.add(order.toLowerCase()); if (e.id === id || id === null) out.push({ id: e.id, name, description: this.text(e.id, d.description) || (name === '_execute_action' ? 'Press its button' : name), key: free ? order : '', wanted: order }); } } return out; }
  key(chord, window) { if (!chord || window.profile !== this.profile || !this.list.length) return false; const k = this.commands(null).find((x) => x.key && x.key.toLowerCase() === chord.toLowerCase()); if (!k) return false; if (k.name === '_execute_action') this.press(window, k.id, null); else { this.api.touch(k.id, window.active); this.emitTo(k.id, 'commands.onCommand', k.name, window.active ? this.api.tabInfo(window.active, k.id) : null); } return true; }

  // ---- installing and updating
  async ask(window, data) { return !!(await window.prompt(window.active, 'extension', data, false)); }
  /** Fetch, check and unpack a package into a temporary folder. */
  async fetchPackage(id) { const crx = openCrx(await store.download(id, this.fetch)); if (crx.id !== id) throw new Error('The store sent a different extension, so nothing was installed.'); return this.unpackNew(crx); }
  unpackNew(crx) { const dir = path.join(this.home, `new-${crx.id}-${Date.now()}`); try { const manifest = unpack(crx, dir); if (manifest.manifest_version !== 3) throw new Error('This extension is made for older browsers and no longer works in any current one.'); if (manifest.theme) throw new Error('That’s a theme for Chrome. Themes for this browser are under Settings, Appearance.'); if (!/^[\d.]{1,40}$/.test(manifest.version)) throw new Error('That extension has no proper version number.'); return { id: crx.id, dir, manifest }; } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; } }
  async install(window, id) { if (this.get(id)) throw new Error(`${this.get(id).name} is already installed.`); if (this.busy.has(id)) return null; this.busy.add(id); this.emit('change'); this.browser.refresh(); try { return await this.finish(window, await this.fetchPackage(id), 'store'); } finally { this.busy.delete(id); this.emit('change'); this.browser.refresh(); } }
  async installFile(window, file) { return this.finish(window, this.unpackNew(openCrx(fs.readFileSync(file))), 'file'); }
  async finish(window, { id, dir, manifest }, source) {
    try { if (this.get(id)) throw new Error('That extension is already installed.'); const say = (t) => translate(t, dir, manifest, [app.getLocale(), 'en']); const name = say(manifest.name).slice(0, 100); const best = Object.entries(manifest.icons || {}).sort((a, b) => b[0] - a[0])[0]?.[1]; const file = best && path.join(dir, path.normalize(best)); const icon = file?.startsWith(dir + path.sep) ? this.picture(file) : null;
      const yes = await this.ask(window, { name, icon: icon && !icon.isEmpty() ? icon.resize({ height: 64, quality: 'best' }).toDataURL() : '', words: describe(manifest), lacking: lacking(manifest) }); if (!yes) { fs.rmSync(dir, { recursive: true, force: true }); return null; }
      const e = { id, version: manifest.version, name, description: say(manifest.description).slice(0, 500), source, on: true, installed: Date.now() }; this.place(e, dir, manifest); this.gone = this.gone.filter((g) => g !== id); this.list.push(e); this.save(); await this.load(e, 'install'); return name;
    } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  }
  place(e, from, manifest) { e.dir = path.join(this.home, e.id, manifest.version); e.manifest = manifest; e.version = manifest.version; fs.rmSync(e.dir, { recursive: true, force: true }); fs.mkdirSync(path.dirname(e.dir), { recursive: true }); fs.renameSync(from, e.dir); writeJson(`${e.dir}.json`, manifest); }
  /** Use an extension someone is writing, straight from its folder. */
  async addFolder(window, dir) { const manifest = parseManifest(fs.readFileSync(path.join(dir, 'manifest.json'))); if (manifest.manifest_version !== 3) throw new Error('Only manifest version 3 works in current browsers.'); const say = (t) => translate(t, dir, manifest, [app.getLocale(), 'en']); const name = say(manifest.name); if (!(await this.ask(window, { name, icon: '', words: describe(manifest), lacking: lacking(manifest) }))) return null; const id = manifest.key ? idOfKey(Buffer.from(manifest.key, 'base64')) : (await this.engine.loadExtension(dir)).id; if (this.get(id)) { throw new Error('That extension is already installed.'); } if (this.engine.getExtension(id)) this.engine.removeExtension(id); const e = { id, version: String(manifest.version), name, description: say(manifest.description || ''), source: 'folder', dir, manifest, on: true, installed: Date.now() }; this.list.push(e); this.save(); await this.load(e, 'install'); return name; }
  async setOn(id, on) { const e = this.get(id); if (!e || e.on === on) return; e.on = on; this.save(); if (on) await this.load(e); else this.unload(id); this.emit('change'); }
  async remove(id) {
    const e = this.get(id); if (!e) return; this.unload(id); this.list = this.list.filter((x) => x !== e); delete this.menuItems[id]; this.rules.forget(id); this.gone.push(id); this.save(); await this.profile.session.clearStorageData({ origin: `chrome-extension://${id}` }).catch(() => {}); this.sweep(); this.browser.refresh();
  }
  /** Delete what removed extensions left behind. The engine may keep some files busy until the next start. */
  sweep() {
    const left = new Set(); const drop = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 1 }); return !fs.existsSync(p); } catch { return false; } }; const web = this.profile.session.storagePath;
    for (const id of this.gone) for (const p of [path.join(this.home, id), ...(web ? ['Local Extension Settings', 'Sync Extension Settings'].map((d) => path.join(web, d, id)) : [])]) if (!drop(p)) left.add(id); if (this.gone.length !== left.size) { this.gone = [...left]; writeJson(this.file, { ...readJson(this.file, {}), gone: this.gone }); }
    let names = []; try { names = fs.readdirSync(this.home); } catch { return; } for (const n of names) if (n.startsWith('new-') && !this.busy.size) drop(path.join(this.home, n)); for (const e of this.list) if (e.source !== 'folder') for (const n of fs.readdirSync(path.join(this.home, e.id))) if (![e.version, `${e.version}.json`].includes(n)) drop(path.join(this.home, e.id, n));
  }
  checkSoon() { if (Date.now() - this.checked > DAY && this.list.some((e) => e.source === 'store')) this.update().catch((e) => console.error('Extension updates:', e.message)); }
  /** Bring store extensions up to date. One that wants more than before waits until the person agrees. */
  async update() {
    const mine = this.list.filter((e) => e.source === 'store'); if (!mine.length) return 0; const found = await store.newer(mine, this.fetch); this.checked = Date.now(); let n = 0;
    for (const [id, version] of found) { const e = this.get(id); if (!e || this.busy.has(id) || e.waiting?.version === version) continue; this.busy.add(id); try { const p = await this.fetchPackage(id); if (store.compare(p.manifest.version, e.version) <= 0) { fs.rmSync(p.dir, { recursive: true, force: true }); continue; } if (wantsMore(e.manifest, p.manifest)) { fs.rmSync(p.dir, { recursive: true, force: true }); e.waiting = { version: p.manifest.version, words: describe(p.manifest) }; continue; } await this.swap(e, p); n++; } catch (x) { console.error(`Updating ${e.name}:`, x.message); } finally { this.busy.delete(id); } }
    this.save(); return n;
  }
  async swap(e, p) { while (this.popup?.id === e.id) await wait(1000); this.unload(e.id); const old = e.version; this.place(e, p.dir, p.manifest); delete e.waiting; e.name = this.text(e.id, p.manifest.name).slice(0, 100); e.description = this.text(e.id, p.manifest.description).slice(0, 500); this.save(); if (e.on) await this.load(e, 'update', old); this.sweep(); }
  async agree(window, id) { const e = this.get(id); if (!e?.waiting) return; const p = await this.fetchPackage(id); if (!(await this.ask(window, { name: e.name, icon: this.icon(id), update: true, words: describe(p.manifest), lacking: lacking(p.manifest) }))) { fs.rmSync(p.dir, { recursive: true, force: true }); return; } await this.swap(e, p); }

  /** For the store page: which extension it's about and whether it's here already. */
  offer(window) { if (window.profile !== this.profile) return null; const id = store.idFrom(window.active?.url || ''); if (!id || !/\/detail\//.test(window.active.url)) return null; return { id, have: !!this.get(id), busy: this.busy.has(id) }; }
  /** The store greys out its own button in other browsers, so a working one takes its place (preload/bridge.js). */
  storeState(tab) { const o = tab.window && tab.window.active === tab && this.offer(tab.window); return o ? { id: o.id, have: o.have, busy: o.busy } : null; }
  tellStore() { for (const t of this.api.tabs()) if (t.wc && !t.wc.isDestroyed() && t.url.startsWith('https://chromewebstore.google.com/')) t.wc.send('store-changed'); }
  async add(window) { const o = this.offer(window); if (o?.have) this.browser.openInternal(window, 'extensions'); else if (o) try { await this.install(window, o.id); } catch (e) { dialog.showMessageBox(window.win, { type: 'warning', message: 'The extension wasn’t added.', detail: e.message, buttons: ['OK'] }); } }
  page() { return this.list.map((e) => ({ id: e.id, name: e.name, description: e.description, version: e.version, source: e.source, folder: e.source === 'folder' ? e.dir : '', on: e.on, running: this.on(e.id), shown: e.shown !== false, button: !!e.manifest.action, options: this.hasOptions(e), icon: this.icon(e.id), words: describe({ ...e.manifest, permissions: [...(e.manifest.permissions || []), ...(e.extra?.permissions || [])], host_permissions: [...(e.manifest.host_permissions || []), ...(e.extra?.origins || [])] }), lacking: lacking(e.manifest), waiting: e.waiting || null, errors: this.errors.get(e.id) || [], keys: this.commands(e.id).map(({ description, key, wanted }) => ({ description, key, wanted })) })).sort((a, b) => a.name.localeCompare(b.name)); }
}

/** Items extensions add to right-click menus. Kept between starts, since extensions add them only once. */
class ExtensionMenus {
  constructor(x) { this.x = x; }
  of(id) { return (this.x.menuItems[id] ||= []); }
  clean(p) { const list = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string').slice(0, 200) : undefined); return { type: ['normal', 'checkbox', 'radio', 'separator'].includes(p.type) ? p.type : 'normal', title: String(p.title ?? '').slice(0, 500), checked: !!p.checked, enabled: p.enabled !== false, visible: p.visible !== false, contexts: list(p.contexts) || ['page'], documentUrlPatterns: list(p.documentUrlPatterns), targetUrlPatterns: list(p.targetUrlPatterns), parentId: p.parentId }; }
  create(id, p) { const all = this.of(id); if (all.some((m) => m.id === p.id)) throw new Error(`Cannot create item with duplicate id ${p.id}`); if (p.parentId !== undefined && !all.some((m) => m.id === p.parentId)) throw new Error(`Cannot find menu item with id ${p.parentId}`); if (all.length >= 1000) throw new Error('Too many menu items'); all.push({ id: p.id, ...this.clean(p) }); this.keep(); }
  update(id, item, p) { const m = this.of(id).find((x) => x.id === item); if (!m) throw new Error(`Cannot find menu item with id ${item}`); Object.assign(m, this.clean({ ...m, ...p })); this.keep(); }
  remove(id, item) { const gone = new Set([item]); for (let n = 0; n !== gone.size;) { n = gone.size; for (const m of this.of(id)) if (gone.has(m.parentId)) gone.add(m.id); } this.x.menuItems[id] = this.of(id).filter((m) => !gone.has(m.id)); this.keep(); }
  clear(id) { this.x.menuItems[id] = []; this.keep(); }
  keep() { clearTimeout(this.timer); this.timer = setTimeout(() => this.x.save(), 500); }
  /** @param contexts what was right-clicked @param p details of the click */
  build(id, contexts, tab, p) {
    const e = this.x.get(id); if (!e || !tab) return []; const page = tab.url; const all = this.of(id); const target = p.linkURL || p.srcURL || ''; const fits = (m) => m.visible && m.contexts.some((c) => contexts.includes(c)) && (!m.documentUrlPatterns || m.documentUrlPatterns.some((u) => matches(u, page))) && (!m.targetUrlPatterns || !target || m.targetUrlPatterns.some((u) => matches(u, target)));
    const items = (parent) => all.filter((m) => m.parentId === parent && fits(m)).map((m) => { if (m.type === 'separator') return { type: 'separator' }; const sub = items(m.id); return { label: m.title.replace(/%s/g, (p.selectionText || '').trim().slice(0, 40)).replace(/&/g, '&&'), enabled: m.enabled, ...(sub.length ? { submenu: sub } : { type: m.type, checked: m.type === 'normal' ? undefined : m.checked, click: () => this.click(id, m, tab, p, page) }) }; });
    const top = items(undefined); return contexts.includes('action') || top.length < 2 ? top : [{ label: e.name.replace(/&/g, '&&'), submenu: top }];
  }
  click(id, m, tab, p, page) { const before = m.checked; if (m.type === 'checkbox') m.checked = !m.checked; if (m.type === 'radio') { for (const o of this.of(id)) if (o.type === 'radio' && o.parentId === m.parentId) o.checked = o === m; } if (m.type !== 'normal') this.keep(); this.x.api.touch(id, tab); this.x.emitTo(id, 'contextMenus.onClicked', { menuItemId: m.id, ...(m.parentId !== undefined ? { parentMenuItemId: m.parentId } : {}), editable: !!p.isEditable, pageUrl: page, frameId: 0, ...(p.selectionText ? { selectionText: p.selectionText } : {}), ...(p.linkURL ? { linkUrl: p.linkURL } : {}), ...(p.srcURL ? { srcUrl: p.srcURL, mediaType: p.mediaType } : {}), ...(m.type !== 'normal' ? { checked: m.checked, wasChecked: before } : {}) }, this.x.api.tabInfo(tab, id)); }
  forPage(tab, p) { if (tab.profile !== this.x.profile || !/^https?:/.test(tab.url)) return []; const c = ['all']; if (p.linkURL) c.push('link'); if (['image', 'video', 'audio'].includes(p.mediaType)) c.push(p.mediaType); if (p.isEditable) c.push('editable'); if (p.selectionText?.trim()) c.push('selection'); if (p.frameURL) c.push('frame'); if (c.length === 1) c.push('page'); return this.x.list.filter((e) => this.x.on(e.id)).flatMap((e) => this.build(e.id, c, tab, p)); }
}
module.exports = { Extensions };
