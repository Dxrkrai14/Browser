'use strict';
// Runs in extensions' own pages and background workers, never in websites. The engine provides most of chrome.*;
// this adds what it lacks. Every call is checked in the main process, against who the engine says is asking.
const { contextBridge, ipcRenderer } = require('electron'); const worker = process.type === 'service-worker';
if (worker || location.protocol === 'chrome-extension:') {
  const host = { call: (name, json) => ipcRenderer.invoke('extension', name, json), listen: (name) => ipcRenderer.send('extension-listen', name), on: (fn) => { ipcRenderer.on('extension-event', (_e, name, json) => fn(name, json)); } };
  contextBridge.executeInMainWorld({ func: setUp, args: [host, worker] });
}
function setUp(host, worker) {
  const chrome = globalThis.chrome; if (!chrome?.runtime?.id) return; const manifest = chrome.runtime.getManifest(); const names = new Set([...(manifest.permissions || []), ...(manifest.optional_permissions || [])]);
  const events = new Map();
  const spaces = [chrome, globalThis.browser].filter((x, i, a) => x && typeof x === 'object' && x.runtime?.id && a.indexOf(x) === i); // newer engines offer the same features as `browser` too
  class Event {
    constructor(name, fits) { this.name = name; this.list = new Map(); this.fits = fits; events.set(name, this); }
    addListener(fn, filter) { if (!this.list.size) host.listen(this.name); this.list.set(fn, filter); } removeListener(fn) { this.list.delete(fn); } hasListener(fn) { return this.list.has(fn); } hasListeners() { return this.list.size > 0; }
    fire(args) { for (const [fn, filter] of [...this.list]) if (!filter || !this.fits || this.fits(filter, args)) try { fn(...args); } catch (e) { console.error(e); } }
  }
  host.on((name, json) => events.get(name)?.fire(JSON.parse(json)));
  const send = async (name, args) => { const r = JSON.parse(await host.call(name, JSON.stringify(args))); if (r.error) throw new Error(r.error); return r.value === null ? undefined : r.value; };
  /** Works with a callback or a promise, as Chrome's do. */
  const answer = (promise, back) => { if (typeof back !== 'function') return promise; promise.then((v) => back(v), (e) => { try { Object.defineProperty(chrome.runtime, 'lastError', { configurable: true, get: () => ({ message: e.message }) }); } catch { /* the engine keeps its own */ } try { back(); } finally { try { delete chrome.runtime.lastError; } catch { /* as above */ } } }); return undefined; };
  const fn = (name, change = (a) => a) => (...args) => { const back = typeof args.at(-1) === 'function' ? args.pop() : null; return answer((async () => send(name, await change(args)))(), back); };
  const all = (space, list) => Object.fromEntries(list.split(' ').map((k) => [k, fn(`${space}.${k}`)])); const on = (space, list, fits) => Object.fromEntries(list.split(' ').map((k) => [k, new Event(`${space}.${k}`, fits)]));
  const add = (name, api, base = chrome[name]) => { const whole = {}; for (const k of Object.keys(base || {})) if (!(k in api)) whole[k] = base[k]; const value = Object.assign(whole, api); for (const s of spaces) Object.defineProperty(s, name, { value, enumerable: true, configurable: false, writable: false }); }; // fixed, because the engine rebuilds its own chrome.* from time to time

  const png = async (d) => { const c = new OffscreenCanvas(d.width, d.height); c.getContext('2d').putImageData(d, 0, 0); const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return `data:image/png;base64,${btoa(s)}`; };
  const icon = async ([d = {}]) => { const o = { tabId: d.tabId }; if (d.imageData) { const pick = d.imageData.data ? d.imageData : d.imageData[Math.max(...Object.keys(d.imageData).map(Number))]; o.image = await png(pick); } else if (d.path) { const p = typeof d.path === 'string' ? d.path : d.path[Math.max(...Object.keys(d.path).map(Number))]; o.path = new URL(p, worker || String(p).startsWith('/') ? `chrome-extension://${chrome.runtime.id}/` : location.href).pathname; } return [o]; };
  if (manifest.action) add('action', { ...all('action', 'setTitle getTitle setPopup getPopup setBadgeText getBadgeText setBadgeBackgroundColor getBadgeBackgroundColor setBadgeTextColor getBadgeTextColor enable disable isEnabled openPopup getUserSettings'), setIcon: fn('action.setIcon', icon), ...on('action', 'onClicked') });
  add('tabs', { TAB_ID_NONE: -1, ...all('tabs', 'get getCurrent query create update remove duplicate move reload goBack goForward captureVisibleTab'), ...on('tabs', 'onCreated onUpdated onActivated onRemoved onMoved') });
  add('windows', { WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2, ...all('windows', 'get getCurrent getLastFocused getAll create update remove'), ...on('windows', 'onCreated onRemoved onFocusChanged') });
  add('permissions', { ...all('permissions', 'contains getAll request remove'), ...on('permissions', 'onAdded onRemoved') });
  add('commands', { ...all('commands', 'getAll'), ...on('commands', 'onCommand') });
  if (names.has('cookies')) add('cookies', { ...all('cookies', 'get getAll set remove getAllCookieStores'), ...on('cookies', 'onChanged') });
  if (names.has('notifications')) add('notifications', { ...all('notifications', 'create update clear getAll getPermissionLevel'), ...on('notifications', 'onClicked onClosed onButtonClicked') });
  if (names.has('downloads')) add('downloads', { ...all('downloads', 'download search cancel pause resume show'), ...on('downloads', 'onCreated onChanged') });
  if (names.has('declarativeNetRequest') || names.has('declarativeNetRequestWithHostAccess')) add('declarativeNetRequest', all('declarativeNetRequest', 'updateDynamicRules getDynamicRules updateSessionRules getSessionRules updateEnabledRulesets getEnabledRulesets updateStaticRules getDisabledRuleIds getAvailableStaticRuleCount isRegexSupported'));
  if (names.has('tabCapture')) {
    // A stream id is a ticket: the page that uses it swaps it for the engine's own, which works for that page alone.
    const M = globalThis.MediaDevices?.prototype; const real = M?.getUserMedia; const isTab = (k) => k?.mandatory?.chromeMediaSource === 'tab';
    const open = async (devices, c) => { const id = (isTab(c?.audio) ? c.audio : c?.video)?.mandatory?.chromeMediaSourceId; const own = await send('tabCapture.redeem', [id]); const out = { ...c }; for (const k of ['audio', 'video']) if (isTab(c[k])) out[k] = { ...c[k], mandatory: { ...c[k].mandatory, chromeMediaSourceId: own } }; return real.call(devices, out); };
    if (real) M.getUserMedia = function getUserMedia(c) { return isTab(c?.audio) || isTab(c?.video) ? open(this, c) : real.call(this, c); };
    const old = globalThis.Navigator?.prototype; if (old?.webkitGetUserMedia && real) { const was = old.webkitGetUserMedia; old.webkitGetUserMedia = function webkitGetUserMedia(c, ok, no) { if (isTab(c?.audio) || isTab(c?.video)) open(navigator.mediaDevices, c).then(ok, no); else was.call(this, c, ok, no); }; }
    const api = { ...all('tabCapture', 'getMediaStreamId getCapturedTabs'), ...on('tabCapture', 'onStatusChanged') };
    if (!worker) api.capture = (o = {}, back) => { const part = (k) => ({ ...o[`${k}Constraints`], mandatory: { ...o[`${k}Constraints`]?.mandatory, chromeMediaSource: 'tab' } }); return answer((async () => { const id = await send('tabCapture.getMediaStreamId', [{}]); const c = {}; for (const k of ['audio', 'video']) if (o[k]) { c[k] = part(k); c[k].mandatory.chromeMediaSourceId = id; } return open(navigator.mediaDevices, c); })(), back); };
    add('tabCapture', api);
    const hidden = chrome.offscreen; if (hidden?.createDocument) add('offscreen', { createDocument: (o, back) => answer((async () => { await hidden.createDocument(o); await send('offscreen.fit', []); })(), back) });
  }
  if (names.has('identity')) add('identity', { getRedirectURL: (p = '') => `https://${chrome.runtime.id}.chromiumapp.org/${String(p).replace(/^\//, '')}`, ...all('identity', 'launchWebAuthFlow') });
  if (names.has('webNavigation')) {
    const tests = { hostContains: (u, v) => `.${u.hostname}`.includes(v), hostEquals: (u, v) => u.hostname === v, hostPrefix: (u, v) => u.hostname.startsWith(v), hostSuffix: (u, v) => u.hostname.endsWith(v), pathContains: (u, v) => u.pathname.includes(v), pathEquals: (u, v) => u.pathname === v, pathPrefix: (u, v) => u.pathname.startsWith(v), pathSuffix: (u, v) => u.pathname.endsWith(v), queryContains: (u, v) => u.search.slice(1).includes(v), urlContains: (u, v) => u.href.includes(v), urlEquals: (u, v) => u.href === v, urlPrefix: (u, v) => u.href.startsWith(v), urlSuffix: (u, v) => u.href.endsWith(v), urlMatches: (u, v) => new RegExp(v).test(u.href), originAndPathMatches: (u, v) => new RegExp(v).test(u.origin + u.pathname), schemes: (u, v) => v.includes(u.protocol.slice(0, -1)) };
    add('webNavigation', { ...all('webNavigation', 'getFrame getAllFrames'), ...on('webNavigation', 'onBeforeNavigate onCommitted onDOMContentLoaded onCompleted onErrorOccurred onHistoryStateUpdated onReferenceFragmentUpdated onCreatedNavigationTarget', (f, [d]) => !f.url?.length || f.url.some((r) => { let u; try { u = new URL(d.url); } catch { return false; } return Object.entries(r).every(([k, v]) => !tests[k] || tests[k](u, v)); })) });
  }
  if (names.has('contextMenus')) {
    let count = 0; const clicks = new Map(); const api = { ...all('contextMenus', 'update remove removeAll'), ...on('contextMenus', 'onClicked'), ACTION_MENU_TOP_LEVEL_LIMIT: 6 };
    api.create = (p, back) => { const { onclick, ...rest } = p; const id = rest.id ?? `auto-${++count}`; if (onclick) clicks.set(id, onclick); answer(send('contextMenus.create', [{ ...rest, id }]), typeof back === 'function' ? back : () => void chrome.runtime.lastError); return id; }; api.onClicked.addListener((i, t) => clicks.get(i.menuItemId)?.(i, t)); add('contextMenus', api);
  }
  add('extension', { getViews: () => (worker ? [] : [globalThis]), isAllowedIncognitoAccess: (b) => answer(Promise.resolve(false), b), isAllowedFileSchemeAccess: (b) => answer(Promise.resolve(false), b) });
  // Changed in place: the engine reports errors on this very object.
  // It never says that an extension was installed or that the browser started, so those two events are ours as well.
  for (const [k, value] of Object.entries({ ...on('runtime', 'onInstalled onStartup'), openOptionsPage: fn('runtime.openOptionsPage'), setUninstallURL: (_u, b) => answer(Promise.resolve(), b) })) for (const s of spaces) Object.defineProperty(s.runtime, k, { value, configurable: false, enumerable: true, writable: false });
}
