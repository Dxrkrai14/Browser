'use strict';
const { Menu } = require('electron');
// Every keyboard command in one table. `reserved` ones always reach the browser; for the rest the
// website gets the key first, so web apps with their own Ctrl+F or Ctrl+P keep working.
const go = (n) => (b, w) => { const t = n === 9 ? w.tabs.at(-1) : w.tabs[n - 1]; if (t) w.activate(t); };
const step = (d) => (b, w) => { const i = w.tabs.indexOf(w.active); w.activate(w.tabs[(i + d + w.tabs.length) % w.tabs.length]); };

const ACTIONS = [
  { id: 'new-tab', label: 'New tab', keys: ['Ctrl+T'], reserved: true, run: (b, w) => w.addTab() },
  { id: 'new-window', label: 'New window', keys: ['Ctrl+N'], reserved: true, run: (b) => b.openWindow() },
  { id: 'private-window', label: 'New private window', keys: ['Ctrl+Shift+N'], reserved: true, run: (b) => b.openPrivate() },
  { id: 'close-tab', label: 'Close tab', keys: ['Ctrl+W', 'Ctrl+F4'], reserved: true, run: (b, w) => w.closeTab(w.active) },
  { id: 'reopen-tab', label: 'Reopen closed tab', keys: ['Ctrl+Shift+T'], reserved: true, run: (b, w) => b.reopenClosed(w) },
  { id: 'search-tabs', label: 'Search tabs', keys: ['Ctrl+Shift+E'], reserved: true, run: (b, w) => b.tabsPanel(w) },
  { id: 'pin-tab', label: 'Pin or unpin tab', keys: [], run: (b, w) => { if (w.active) w.pin(w.active, !w.active.pinned); } },
  { id: 'lock-tab', label: 'Lock or unlock tab', keys: [], run: (b, w) => { if (w.active) w.lock(w.active, !w.active.locked); } },
  { id: 'group-tab', label: 'New group with this tab', keys: [], run: (b, w) => { if (w.active) w.group([w.active]); } },
  { id: 'sleep-others', label: 'Put other tabs to sleep', keys: [], run: (b, w) => w.tabs.forEach((t) => t.sleep()) },
  { id: 'next-tab', label: 'Next tab', keys: ['Ctrl+Tab', 'Ctrl+PageDown'], reserved: true, run: step(1) },
  { id: 'previous-tab', label: 'Previous tab', keys: ['Ctrl+Shift+Tab', 'Ctrl+PageUp'], reserved: true, run: step(-1) },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: `tab-${n}`, label: n === 9 ? 'Last tab' : `Tab ${n}`, keys: [`Ctrl+${n}`], reserved: true, run: go(n) })),
  { id: 'address', label: 'Go to address bar', keys: ['Ctrl+L', 'Alt+D', 'F6'], reserved: true, run: (b, w) => w.focusAddress() },
  { id: 'full-screen', label: 'Full screen', keys: ['F11'], reserved: true, run: (b, w) => w.win.setFullScreen(!w.win.isFullScreen()) },
  { id: 'back', label: 'Back', keys: ['Alt+Left'], run: (b, w) => w.active?.back() },
  { id: 'forward', label: 'Forward', keys: ['Alt+Right'], run: (b, w) => w.active?.forward() },
  { id: 'reload', label: 'Reload', keys: ['Ctrl+R', 'F5'], run: (b, w) => w.active?.reload() },
  { id: 'hard-reload', label: 'Reload without cache', keys: ['Ctrl+Shift+R', 'Ctrl+F5'], run: (b, w) => w.active?.reload(true) },
  { id: 'home', label: 'Home', keys: ['Alt+Home'], run: (b, w) => w.active?.load(b.homeUrl()) },
  { id: 'find', label: 'Find in page', keys: ['Ctrl+F', 'F3'], run: (b, w) => b.find(w) },
  { id: 'bookmark', label: 'Bookmark this page', keys: ['Ctrl+D'], run: (b, w) => b.bookmarkPage(w) },
  { id: 'bookmarks-bar', label: 'Show or hide bookmarks bar', keys: ['Ctrl+Shift+B'], run: (b) => { const s = b.profile.settings; s.set('bookmarks.bar', s.get('bookmarks.bar') === 'always' ? 'never' : 'always'); } },
  { id: 'bookmarks', label: 'Bookmarks', keys: ['Ctrl+Shift+O'], run: (b, w) => b.openInternal(w, 'bookmarks') },
  { id: 'history', label: 'History', keys: ['Ctrl+H'], run: (b, w) => b.openInternal(w, 'history') },
  { id: 'downloads', label: 'Downloads', keys: ['Ctrl+J'], run: (b, w) => b.openInternal(w, 'downloads') },
  { id: 'passwords', label: 'Passwords', keys: [], run: (b, w) => b.openInternal(w, 'passwords') },
  { id: 'extensions', label: 'Extensions', keys: [], run: (b, w) => b.openInternal(w, 'extensions') },
  { id: 'protection', label: 'Ad and tracker blocking', keys: ['Ctrl+Shift+A'], run: (b, w) => b.openInternal(w, 'protection') },
  { id: 'clear-data', label: 'Clear browsing data', keys: ['Ctrl+Shift+Delete'], run: (b, w) => b.openInternal(w, 'settings', '#privacy') },
  { id: 'zoom-in', label: 'Zoom in', keys: ['Ctrl+=', 'Ctrl+Plus', 'Ctrl+numadd'], run: (b, w) => w.active?.zoom(1) },
  { id: 'zoom-out', label: 'Zoom out', keys: ['Ctrl+-', 'Ctrl+numsub'], run: (b, w) => w.active?.zoom(-1) },
  { id: 'zoom-reset', label: 'Actual size', keys: ['Ctrl+0'], run: (b, w) => w.active?.zoom(0) },
  { id: 'reader', label: 'Reader view', keys: ['F9'], run: (b, w) => b.tools.reader(w) },
  { id: 'screenshot', label: 'Take a screenshot', keys: ['Ctrl+Shift+S'], run: (b, w) => b.tools.choose(w) },
  { id: 'split-view', label: 'Split view', keys: ['Ctrl+Shift+Y'], reserved: true, run: (b, w) => b.toggleSplit(w) },
  { id: 'pip', label: 'Pop out video', keys: [], run: (b, w) => b.tools.pip(w) },
  { id: 'performance', label: 'Performance', keys: ['Shift+F2'], run: (b, w) => b.openInternal(w, 'performance') },
  { id: 'print', label: 'Print', keys: ['Ctrl+P'], run: (b, w) => w.active?.wc?.print({}, () => {}) },
  { id: 'save-page', label: 'Save page as', keys: ['Ctrl+S'], run: (b, w) => b.savePage(w) },
  { id: 'devtools', label: 'Developer tools', keys: ['Ctrl+Shift+I', 'F12'], run: (b, w) => w.active?.wc?.toggleDevTools() },
  { id: 'view-source', label: 'View source', keys: ['Ctrl+U'], run: (b, w) => { const u = w.active?.url; if (/^https?:/.test(u)) w.addTab({ url: `view-source:${u}`, after: w.active }); } },
];
const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));

const NAMES = { arrowleft: 'Left', arrowright: 'Right', arrowup: 'Up', arrowdown: 'Down', ' ': 'Space', '+': 'Plus', pageup: 'PageUp', pagedown: 'PageDown', home: 'Home', end: 'End', insert: 'Insert', delete: 'Delete', tab: 'Tab' };
/** A key press in the form shortcuts are written: Ctrl+Shift+T. Null for a modifier alone or a key that can't be used. */
function chord(i) {
  const k = String(i.key || ''); const digit = /^Digit(\d)$/.exec(i.code || ''); // Shift+1 reports "!", so digits go by position
  const name = digit ? digit[1] : NAMES[k.toLowerCase()] || (/^f\d{1,2}$/i.test(k) || k.length === 1 ? k.toUpperCase() : ''); if (!name) return null;
  return [i.control || i.meta ? 'Ctrl' : '', i.alt ? 'Alt' : '', i.shift ? 'Shift' : '', name].filter(Boolean).join('+');
}
/** Shortcuts need Ctrl or Alt, or a function key, so ordinary typing always works. */
const usable = (c) => !!c && (/^(Ctrl|Alt)\+/.test(c) || /^(Shift\+)?F\d/.test(c)) && !/^(Ctrl\+[ACVXYZ]|Alt\+F4|Alt\+Tab|Ctrl\+Alt\+Delete)$/.test(c);

class Actions {
  constructor(browser) { this.browser = browser; this.capturing = null; this.build(); }
  keys(id) { return this.browser.profile.settings.get('shortcuts.keys')[id] ?? BY_ID.get(id).keys; }
  hint(id) { return this.keys(id)[0]; }
  build() {
    const all = ACTIONS.flatMap((a) => this.keys(a.id).map((k) => [k, a])); this.reserved = new Map(all.filter(([, a]) => a.reserved).map(([k, a]) => [k.toLowerCase(), a]));
    // The menu is never shown on Windows; it exists so the engine routes the remaining shortcuts.
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Browser', submenu: all.map(([k, a]) => ({ label: a.label, accelerator: k.replace('Ctrl', 'CommandOrControl'), acceleratorWorksWhenHidden: true, click: () => this.run(a.id) })) },
      { role: 'editMenu' },
    ]));
  }
  run(id, window = this.browser.focusedWindow()) { if (window && !window.closed) BY_ID.get(id)?.run(this.browser, window); }
  handleReserved(event, input, window) {
    if (input.type !== 'keyDown') return;
    if (this.capturing) { // Settings is asking for a new shortcut
      if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(input.key)) return; event.preventDefault(); const done = this.capturing; this.capturing = null; done(input.key === 'Escape' ? null : chord(input)); return;
    }
    const a = this.reserved.get((chord(input) || '').toLowerCase()); if (!a) { const c = chord(input); if (usable(c) && this.browser.extensions.key(c, window)) event.preventDefault(); return; }
    event.preventDefault(); if (!input.isAutoRepeat || /tab$/.test(a.id)) setImmediate(() => this.run(a.id, window));
  }
  /** The next key press, or null if cancelled or nothing is pressed for a while. */
  capture() { this.capturing?.(null); return new Promise((done) => { const t = setTimeout(() => { if (this.capturing === finish) { this.capturing = null; done(null); } }, 15000); const finish = (c) => { clearTimeout(t); done(c); }; this.capturing = finish; }); }
  /** Give an action a shortcut, taking it from whatever had it. Returns the label of the action that lost it. */
  assign(id, key) {
    if (!BY_ID.has(id)) throw new Error('Unknown action'); if (!usable(key)) throw new Error(key ? `${key} can’t be used. Include Ctrl or Alt, or use a function key.` : 'That key can’t be used as a shortcut.');
    const map = this.browser.profile.settings.get('shortcuts.keys'); let lost = null;
    for (const a of ACTIONS) if (a.id !== id && this.keys(a.id).some((k) => k.toLowerCase() === key.toLowerCase())) { map[a.id] = this.keys(a.id).filter((k) => k.toLowerCase() !== key.toLowerCase()); lost = a.label; }
    map[id] = [key]; this.browser.profile.settings.set('shortcuts.keys', map); return lost;
  }
  clear(id, reset) { const map = this.browser.profile.settings.get('shortcuts.keys'); if (reset) delete map[id]; else if (BY_ID.has(id)) map[id] = []; this.browser.profile.settings.set('shortcuts.keys', map); }
  list() { const own = this.browser.profile.settings.get('shortcuts.keys'); return ACTIONS.map((a) => ({ id: a.id, label: a.label, keys: this.keys(a.id).filter((k) => !/num/.test(k)), changed: Object.hasOwn(own, a.id) })); }
}
module.exports = { Actions, ACTIONS, chord, usable };
