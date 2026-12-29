'use strict';
// Every user setting, its default, and the rule that a new value must pass.
// Settings that are not listed here cannot be written, whoever asks.
const oneOf = (...v) => (x) => v.includes(x);
const bool = (x) => typeof x === 'boolean';
const text = (max) => (x) => typeof x === 'string' && x.length <= max;
const isHttp = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

const engine = (e) => !!e && typeof e === 'object'
  && /^[a-z0-9-]{1,40}$/.test(e.id)
  && typeof e.name === 'string' && e.name.trim().length > 0 && e.name.length <= 60
  && /^[^\s]{0,12}$/.test(e.shortcut)
  && typeof e.url === 'string' && e.url.includes('%s') && isHttp(e.url.replace('%s', 'x'));

const ENGINES = [
  { id: 'google', name: 'Google', shortcut: '@g', url: 'https://www.google.com/search?q=%s' },
  { id: 'bing', name: 'Bing', shortcut: '@b', url: 'https://www.bing.com/search?q=%s' },
  { id: 'duckduckgo', name: 'DuckDuckGo', shortcut: '@d', url: 'https://duckduckgo.com/?q=%s' },
  { id: 'brave', name: 'Brave Search', shortcut: '@br', url: 'https://search.brave.com/search?q=%s' },
  { id: 'startpage', name: 'Startpage', shortcut: '@s', url: 'https://www.startpage.com/sp/search?query=%s' },
  { id: 'ecosia', name: 'Ecosia', shortcut: '@e', url: 'https://www.ecosia.org/search?q=%s' },
];

const TOOLBAR = ['back', 'forward', 'reload', 'home', 'address', 'new-tab', 'find', 'print', 'search-tabs', 'passwords', 'extensions', 'screenshot', 'split-view', 'pip', 'performance', 'bookmarks', 'history', 'protection', 'full-screen', 'downloads'];
const KEYS = /^(?:(?:Ctrl|Alt|Shift)\+){0,3}(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Left|Right|Up|Down|Home|End|PageUp|PageDown|Insert|Delete|Tab|Space|Plus|[-=[\]\\;',./`#])$/;
const GESTURE = /^[LRUD]{1,4}$/;
const hex = (x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
const COLOR_KEYS = new Set(['frame', 'surface', 'ink']);
const colors = (x) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.entries(x).every(([m, c]) => ['light', 'dark'].includes(m) && !!c && typeof c === 'object' && Object.entries(c).every(([k, v]) => COLOR_KEYS.has(k) && hex(v)));
const theme = (t) => !!t && typeof t.name === 'string' && t.name.trim().length > 0 && t.name.length <= 60 && !!t.values && typeof t.values === 'object' && Object.entries(t.values).every(([k, v]) => /^appearance\./.test(k) && Object.hasOwn(SETTINGS, k) && SETTINGS[k].valid(v));
const whole = (min, max) => (x) => Number.isInteger(x) && x >= min && x <= max;

const { KINDS } = require('./file-kinds');
const WIDGETS = ['clock', 'weather', 'todo', 'notes'];
const place = (p) => p === null || (!!p && typeof p.name === 'string' && p.name.length > 0 && p.name.length <= 80 && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && Object.keys(p).length === 3);

const SETTINGS = {
  'startup.mode': { default: 'newtab', valid: oneOf('newtab', 'restore', 'home') },
  'home.url': { default: '', valid: (x) => x === '' || isHttp(x) },
  'appearance.theme': { default: 'system', valid: oneOf('system', 'light', 'dark') },
  'appearance.tabs': { default: 'top', valid: oneOf('top', 'side') },
  'appearance.accent': { default: '', valid: (x) => x === '' || x === 'system' || /^#[0-9a-f]{6}$/i.test(x) },
  'appearance.colors': { default: {}, valid: colors },
  'appearance.corner': { default: 8, valid: whole(0, 16) },
  'appearance.font': { default: '', valid: (x) => typeof x === 'string' && /^[\p{L}\p{N} _-]{0,60}$/u.test(x) },
  'appearance.textSize': { default: 100, valid: whole(80, 140) },
  'appearance.density': { default: 'standard', valid: oneOf('compact', 'standard', 'spacious') },
  'appearance.css': { default: '', valid: text(100000) },
  'appearance.material': { default: 'none', valid: oneOf('none', 'mica', 'acrylic') }, // see-through frame, Windows 11 only
  'themes.saved': { default: [], valid: (x) => Array.isArray(x) && x.length <= 50 && x.every(theme) && new Set(x.map((t) => t.name)).size === x.length },
  'search.headStart': { default: false, valid: bool }, // connect to an address while it's still being typed
  'tabs.spareMemory': { default: true, valid: bool }, // sleep tabs sooner when the computer is short of memory
  'tabs.share': { default: false, valid: bool }, // one process for all tabs of a site; read at start by index.js
  'tabs.sleepAfter': { default: 30, valid: whole(0, 1440) }, // minutes unused before a tab sleeps; 0 is never
  'tabs.neverSleep': { default: [], valid: (x) => Array.isArray(x) && x.length <= 200 && x.every((s) => typeof s === 'string' && /^[^\s/]{1,200}$/.test(s)) },
  'layout.sidebar': { default: 232, valid: whole(160, 420) },
  'layout.toolbar': { default: ['back', 'forward', 'reload', 'address', 'downloads'], valid: (x) => Array.isArray(x) && x.includes('address') && x.every((i) => TOOLBAR.includes(i)) && new Set(x).size === x.length },
  'layout.star': { default: true, valid: bool },
  'layout.shield': { default: true, valid: bool },
  'layout.links': { default: 'bubble', valid: oneOf('bubble', 'bar', 'off') },
  'newtab.background': { default: '', valid: (x) => x === '' || x === 'image' || hex(x) },
  'shortcuts.keys': { default: {}, valid: (x) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.entries(x).every(([k, v]) => /^[a-z0-9-]{1,40}$/.test(k) && Array.isArray(v) && v.length <= 4 && v.every((s) => typeof s === 'string' && KEYS.test(s))) },
  'gestures.on': { default: false, valid: bool },
  'gestures.map': { default: { L: 'back', R: 'forward', U: 'new-tab', DR: 'close-tab', UD: 'reload', DU: 'reopen-tab' }, valid: (x) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.entries(x).length <= 40 && Object.entries(x).every(([k, v]) => GESTURE.test(k) && /^[a-z0-9-]{1,40}$/.test(v)) },
  'menu.hidden': { default: [], valid: (x) => Array.isArray(x) && x.length < 60 && x.every((i) => /^[a-z-]{1,40}$/.test(i)) },
  'newtab.show': { default: 'all', valid: oneOf('all', 'sites', 'blank') },
  'reader.look': { default: { size: 19, width: 66, font: 'serif', paper: 'auto' }, valid: (x) => !!x && whole(13, 34)(x.size) && whole(40, 110)(x.width) && oneOf('serif', 'sans')(x.font) && oneOf('auto', 'light', 'sepia', 'dark')(x.paper) && Object.keys(x).length === 4 },
  'newtab.widgets': { default: [], valid: (x) => Array.isArray(x) && x.every((w) => WIDGETS.includes(w)) && new Set(x).size === x.length },
  'clock.hours': { default: 'system', valid: oneOf('system', '12', '24') },
  'weather.place': { default: null, valid: place },
  'weather.unit': { default: 'c', valid: oneOf('c', 'f') },
  'search.engine': { default: 'google', valid: text(40) },
  'search.engines': {
    default: ENGINES,
    valid: (x) => Array.isArray(x) && x.length > 0 && x.length <= 100 && x.every(engine)
      && new Set(x.map((e) => e.id)).size === x.length
      && new Set(x.filter((e) => e.shortcut).map((e) => e.shortcut)).size === x.filter((e) => e.shortcut).length,
  },
  'updates.auto': { default: true, valid: bool },
  // Off by default: the engine downloads its dictionaries from a Google server the first time.
  'typing.spellcheck': { default: false, valid: bool },
  'blocking.on': { default: true, valid: bool },
  'blocking.hide': { default: true, valid: bool },          // hide empty advert spaces
  'blocking.popups': { default: true, valid: bool },
  'blocking.update': { default: true, valid: bool },
  'blocking.lists': { default: {}, valid: (x) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.entries(x).length < 200 && Object.entries(x).every(([k, v]) => /^[a-z0-9-]{1,40}$/.test(k) && bool(v)) },
  'blocking.custom': { default: [], valid: (x) => Array.isArray(x) && x.length <= 50 && x.every((l) => l && typeof l.url === 'string' && l.url.length < 2000 && isHttp(l.url)) && new Set(x.map((l) => l.url)).size === x.length },
  'blocking.rules': { default: '', valid: text(500000) },
  'privacy.cookies': { default: 'third', valid: oneOf('all', 'third') }, // which cookies are accepted: all, or none from third parties
  'privacy.cleanLinks': { default: true, valid: bool },
  'privacy.gpc': { default: true, valid: bool },
  'privacy.fingerprint': { default: false, valid: bool },
  'privacy.webrtc': { default: 'public', valid: oneOf('normal', 'public', 'proxy') },
  'privacy.clearOnExit': { default: [], valid: (x) => Array.isArray(x) && x.every(oneOf('history', 'cookies', 'cache', 'downloads')) },
  'passwords.offer': { default: true, valid: bool },
  'passwords.never': { default: [], valid: (x) => Array.isArray(x) && x.length <= 2000 && x.every((h) => typeof h === 'string' && h.length <= 300) },
  'passwords.lockAfter': { default: 15, valid: whole(0, 1440) }, // minutes; only with a master password
  'permissions.block': { default: [], valid: (x) => Array.isArray(x) && x.length < 20 && x.every((n) => /^[a-z-]{1,40}$/.test(n)) },
  'security.https': { default: 'upgrade', valid: oneOf('off', 'upgrade', 'only') },
  'security.dns': { default: 'system', valid: oneOf('system', 'cloudflare', 'quad9', 'mullvad', 'custom') },
  'security.dnsUrl': { default: '', valid: (x) => x === '' || (typeof x === 'string' && x.length < 500 && x.startsWith('https://') && isHttp(x.replace('{?dns}', ''))) },
  'bookmarks.bar': { default: 'newtab', valid: oneOf('always', 'newtab', 'never') },
  'history.record': { default: true, valid: bool },
  'history.keepDays': { default: 0, valid: (x) => Number.isInteger(x) && x >= 0 && x <= 3650 },
  'downloads.folder': { default: '', valid: text(1000) },
  'downloads.sort': { default: false, valid: bool }, // a folder for each type of file
  'downloads.folders': { default: {}, valid: (x) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.entries(x).every(([k, v]) => Object.hasOwn(KINDS, k) && text(1000)(v) && v.length > 0) },
  'downloads.ask': { default: false, valid: bool },
};
module.exports = { SETTINGS, TOOLBAR };
