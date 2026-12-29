'use strict';
const { parseInput, display, rank, internalPage } = require('./address');

/** Suggestions while typing. Everything comes from this computer: keystrokes are never sent anywhere. */
class Omnibox {
  constructor(window) { this.window = window; this.rows = []; }
  query(text, anchor) {
    const { profile, browser } = this.window; const input = text.trim();
    if (!input) { this.close(); return { rows: 0, complete: null }; }
    const target = parseInput(input, profile.settings); const words = input.toLowerCase().split(/\s+/).slice(0, 6);
    const seen = new Map();
    for (const h of profile.history.match(words)) seen.set(h.url, h);
    for (const b of profile.bookmarks.search(words, 30)) seen.set(b.url, { last_visit: b.added, ...seen.get(b.url), url: b.url, title: b.title, bookmark: true });
    const ranked = rank([...seen.values()], input);
    const row = (r) => ({ type: r.bookmark ? 'bookmark' : 'history', url: r.url, title: r.title || display(r.url), detail: display(r.url), favicon: profile.favicons.get(r.url) });

    const first = target.kind === 'search' ? { type: 'search', url: target.url, title: target.terms, detail: target.engine.id === profile.settings.engine().id ? 'Search' : `Search with ${target.engine.name}` }
      : { type: 'go', url: target.url, title: internalPage(target.url) ? target.url : display(target.url) || target.url, detail: 'Go to this address', info: { guessed: target.guessed, terms: input } };
    const rows = [first];
    // Finish a site name as it's typed, but only to somewhere already visited or bookmarked.
    let complete = null;
    if (!/[\s/:]/.test(input)) {
      const hit = ranked.find((r) => r.bare.startsWith(input.toLowerCase()));
      if (hit) {
        complete = hit.bare.split(/[/?#]/)[0];
        const url = new URL(hit.url).origin + '/'; const known = ranked.find((r) => r.url === url);
        rows[0] = { type: 'go', url, title: complete, detail: known?.title || 'Go to this address', favicon: profile.favicons.get(url) };
        if (first.type === 'search') rows.push(first);
        if (profile.settings.get('search.headStart') && !profile.private && url.startsWith('https:') && this.warmed !== url) { this.warmed = url; profile.session.preconnect({ url, numSockets: 1 }); }
      }
    }
    for (const w of browser.windows.filter((x) => x.profile === profile)) for (const t of w.tabs) {
      if (t === this.window.active || rows.length > 3) continue;
      const hay = `${t.title} ${t.url}`.toLowerCase();
      if (/^https?:/.test(t.url) && words.every((x) => hay.includes(x))) rows.push({ type: 'tab', tabId: t.id, url: t.url, title: t.title || t.url, detail: 'Switch to this tab', favicon: t.favicon });
    }
    const have = new Set(rows.filter((r) => r.type !== 'tab').map((r) => r.url));
    for (const r of ranked) { if (rows.length >= 8) break; if (!have.has(r.url)) { rows.push(row(r)); have.add(r.url); } }
    this.rows = rows;
    this.window.showOverlay('suggest', { rows: rows.map(({ info, ...r }) => r), selected: 0 }, anchor, { focus: false, sticky: true });
    return { rows: rows.length, complete, texts: rows.map((r) => (r.type === 'search' ? r.title : display(r.url) || r.url)) };
  }
  select(i) { this.window.sendOverlay('select', i); }
  pick(i, { newTab = false, text = null } = {}) {
    const r = this.rows[i]; if (!r) { if (text !== null) this.submit(text, { newTab }); return; } this.close(); const { window } = this;
    if (r.type === 'tab' && !newTab) { window.browser.showTab(r.tabId); return; }
    this.open(r.url, { typed: r.type !== 'search', ...r.info }, newTab);
  }
  /** Enter was pressed. `text` is what the address bar holds. */
  submit(text, opts = {}) {
    this.close(); const t = parseInput(text, this.window.profile.settings);
    this.open(t.url, { typed: t.kind === 'url', guessed: t.guessed, terms: text.trim() }, opts.newTab);
  }
  open(url, load, newTab) {
    const { window } = this;
    if (newTab || !window.active) window.addTab({ url, load }); else { window.active.load(url, load); window.active.wc.focus(); }
  }
  close() { this.rows = []; this.window.hideOverlay('suggest'); }
}
module.exports = { Omnibox };
