'use strict';
const { Menu, clipboard } = require('electron');
const { searchUrl } = require('./address');
const short = (s, n = 32) => { const t = s.replace(/\s+/g, ' ').trim().replace(/&/g, '&&'); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const SEP = { type: 'separator' };

class Menus {
  constructor(browser) { this.browser = browser; }
  popup(window, items, at) { Menu.buildFromTemplate(items).popup({ window: window.win, ...(at ? { x: Math.round(at.x), y: Math.round(at.y) } : {}) }); }
  item(id, window, extra = {}) {
    const { ACTIONS } = require('./actions'); const a = ACTIONS.find((x) => x.id === id);
    // Accelerators are shown but not registered twice.
    return { label: a.label, id, accelerator: this.browser.actions.hint(id)?.replace('Ctrl', 'CommandOrControl'), registerAccelerator: false, click: () => this.browser.actions.run(id, window), ...extra };
  }

  main(window, at) {
    const b = this.browser; const i = (id, x) => this.item(id, window, x); const zoom = window.active?.wc ? Math.round(window.active.wc.getZoomFactor() * 100) : 100;
    const closed = window.profile.private ? [] : b.closed.slice(-10).reverse().map((c) => ({ label: short(c.title || c.url, 50), click: () => b.reopenClosed(window, c) }));
    this.popup(window, [
      i('new-tab'), i('new-window'), i('private-window'), SEP,
      { label: 'Recently closed', enabled: closed.length > 0, submenu: closed },
      { label: 'Restore previous session', visible: b.profile.sessions.previous.length > 0 && !b.restored, click: () => b.restorePrevious() },
      i('history'), i('bookmarks'), i('downloads'), i('passwords'), i('extensions'), i('protection'), SEP,
      { label: `Zoom (${zoom}%)`, submenu: [i('zoom-in'), i('zoom-out'), i('zoom-reset')] }, i('full-screen'), SEP,
      i('search-tabs'), i('find'), i('print'), i('save-page'), { label: 'Page tools', submenu: [i('reader', { enabled: !!window.active?.readable || !!b.tools.original(window.active?.url) }), i('screenshot'), { ...i('split-view'), label: window.beside(window.active) ? 'Close split view' : 'Split view' }, i('pip')] }, i('performance'), { label: 'Developer', submenu: [i('devtools'), i('view-source')] }, SEP,
      ...b.profiles.menu(window), { label: 'Settings', click: () => b.openInternal(window, 'settings') }, { label: 'Exit', click: () => b.quit() },
    ], at);
  }

  tab(window, id) {
    const t = window.tabs.find((x) => x.id === id); if (!t) return; const b = this.browser; const n = window.tabs.indexOf(t); const spare = (list) => list.filter((x) => !x.pinned && !x.locked);
    const closeAll = (list) => spare(list).forEach((x) => window.closeTab(x)); const others = window.groups.filter((g) => g.id !== t.group); const right = window.tabs.slice(n + 1);
    this.popup(window, [
      this.item('new-tab', window), SEP,
      { label: 'Reload', click: () => { t.wake(); t.reload(); } },
      { label: 'Duplicate', click: () => { const s = t.snapshot(); window.addTab({ ...s, locked: false, favicon: t.favicon, after: t }); } },
      { label: t.wc?.isAudioMuted() ? 'Unmute' : 'Mute', enabled: !!t.wc, click: () => { t.wc.setAudioMuted(!t.wc.isAudioMuted()); window.changed(); } }, SEP,
      { label: t.pinned ? 'Unpin' : 'Pin', click: () => window.pin(t, !t.pinned) },
      { label: t.locked ? 'Unlock' : 'Lock', toolTip: 'A locked tab can’t be closed by accident', click: () => window.lock(t, !t.locked) },
      { label: 'Add to group', submenu: [{ label: 'New group', click: () => window.group([t]) }, ...(others.length ? [SEP] : []), ...others.map((g) => ({ label: g.name.replace(/&/g, '&&') || `Unnamed ${g.color} group`, click: () => window.group([t], g.id) }))] },
      { label: 'Remove from group', visible: !!t.group, click: () => window.ungroup([t]) },
      { label: window.beside(t) ? 'Close split view' : 'Show beside the current tab', enabled: !!window.beside(t) || t !== window.active, click: () => (window.beside(t) ? window.unsplit() : window.splitWith(t)) },
      { label: 'Put to sleep', enabled: t.canSleep(), click: () => t.sleep() },
      { label: 'Move to new window', enabled: window.tabs.length > 1, click: () => b.moveToNewWindow(t) }, SEP,
      { label: 'Close', enabled: !t.locked, click: () => window.closeTab(t) },
      { label: 'Close other tabs', enabled: spare(window.tabs).some((x) => x !== t), click: () => { window.activate(t); closeAll(window.tabs.filter((x) => x !== t)); } },
      { label: 'Close tabs to the right', enabled: spare(right).length > 0, click: () => closeAll(right) },
      this.item('reopen-tab', window, { enabled: b.closed.length > 0 }),
    ]);
  }

  bookmark(window, id) {
    const { bookmarks } = this.browser.profile; const m = bookmarks.get(id); if (!m) return;
    this.popup(window, m.url === null ? [
      { label: `Open all (${bookmarks.children(id).filter((c) => c.url).length})`, click: () => bookmarks.children(id).filter((c) => c.url).forEach((c) => window.addTab({ url: c.url, title: c.title, activate: false })) },
      { label: 'Edit in bookmarks', click: () => this.browser.openInternal(window, 'bookmarks') }, { label: 'Delete folder', click: () => bookmarks.remove(id) },
    ] : [
      { label: 'Open in new tab', click: () => window.addTab({ url: m.url, activate: false, wake: true }) }, { label: 'Open in new window', click: () => this.browser.openWindow({ urls: [m.url], profile: window.profile }) },
      { label: 'Copy address', click: () => clipboard.writeText(m.url) }, SEP,
      { label: 'Edit in bookmarks', click: () => this.browser.openInternal(window, 'bookmarks') }, { label: 'Delete', click: () => bookmarks.remove(id) },
    ]);
  }
  folder(window, id, at) {
    const { bookmarks } = this.browser.profile;
    const items = (f) => { const c = bookmarks.children(f); return c.length ? c.map((x) => (x.url === null ? { label: short(x.title, 50), submenu: items(x.id) } : { label: short(x.title, 50) || x.url, click: (_i, _w, e) => window.openLink(x.url, e.ctrlKey) })) : [{ label: 'Empty', enabled: false }]; };
    this.popup(window, items(id), at);
  }

  page(tab, p) {
    const { window, wc } = tab; const b = this.browser; const items = []; const group = (...x) => { if (x.length) items.push(...(items.length ? [SEP] : []), ...x); };
    const engine = b.profile.settings.engine(); const web = /^https?:/;
    if (p.misspelledWord) group(...(p.dictionarySuggestions.length ? p.dictionarySuggestions.map((s) => ({ label: s, click: () => wc.replaceMisspelling(s) })) : [{ label: 'No suggestions', enabled: false }]),
      { label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
    if (p.linkURL) group({ id: 'link-tab', label: 'Open link in new tab', click: () => window.addTab({ url: p.linkURL, activate: false, wake: true, after: tab, openerId: tab.id }) }, { id: 'link-split', label: 'Open link beside this page', enabled: web.test(p.linkURL), click: () => window.splitWith(window.addTab({ url: p.linkURL, activate: false, wake: true, after: tab, openerId: tab.id })) }, { id: 'link-window', label: 'Open link in new window', click: () => b.openWindow({ urls: [p.linkURL], profile: tab.profile }) }, ...(tab.profile.private ? [] : [{ id: 'link-private', label: 'Open link in private window', enabled: web.test(p.linkURL), click: () => b.openPrivate([p.linkURL]) }]),
      { id: 'link-copy', label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, { id: 'link-save', label: 'Save link', enabled: web.test(p.linkURL), click: () => wc.downloadURL(p.linkURL) });
    if (p.mediaType === 'image') group({ id: 'image-tab', label: 'Open image in new tab', click: () => window.addTab({ url: p.srcURL, after: tab }) }, { id: 'image-save', label: 'Save image', click: () => wc.downloadURL(p.srcURL) },
      { id: 'image-copy', label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) }, { id: 'image-address', label: 'Copy image address', click: () => clipboard.writeText(p.srcURL) });
    if (p.isEditable) group({ role: 'undo', enabled: p.editFlags.canUndo }, { role: 'redo', enabled: p.editFlags.canRedo }, SEP, { role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { id: 'paste-plain', label: 'Paste as plain text', enabled: p.editFlags.canPaste, click: () => wc.pasteAndMatchStyle() }, { role: 'selectAll' });
    else if (p.selectionText.trim()) group({ role: 'copy' }, { id: 'search', label: `Search for “${short(p.selectionText)}”`, click: () => window.addTab({ url: searchUrl(engine, p.selectionText.trim()), after: tab, openerId: tab.id }) });
    if (!items.length) group({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => tab.back() }, { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => tab.forward() }, { label: 'Reload', click: () => tab.reload() }, SEP, this.item('bookmark', window), this.item('save-page', window), this.item('print', window), this.item('view-source', window));
    group(...b.extensions.menus.forPage(tab, p));
    group({ id: 'inspect', label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
    const off = new Set(b.profile.settings.get('menu.hidden')); const kept = items.filter((x) => !off.has(x.id));
    const tidy = kept.filter((x, i) => x.type !== 'separator' || (i > 0 && i < kept.length - 1 && kept[i + 1].type !== 'separator')); if (tidy.length) this.popup(window, tidy);
  }
}
/** Page menu items that can be switched off in Settings. */
const OPTIONAL = [['link-tab', 'Open link in new tab'], ['link-split', 'Open link beside this page'], ['link-window', 'Open link in new window'], ['link-private', 'Open link in private window'], ['link-copy', 'Copy link address'], ['link-save', 'Save link'], ['image-tab', 'Open image in new tab'], ['image-save', 'Save image'], ['image-copy', 'Copy image'], ['image-address', 'Copy image address'], ['paste-plain', 'Paste as plain text'], ['search', 'Search for selected text'], ['bookmark', 'Bookmark this page'], ['save-page', 'Save page as'], ['print', 'Print'], ['view-source', 'View source'], ['inspect', 'Inspect']];
module.exports = { Menus, OPTIONAL };
