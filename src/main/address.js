'use strict';
// Turns what someone types into an address or a search, and addresses into what is shown.
const { scheme } = require('../shared/brand');
const INTERNAL = new RegExp(`^${scheme}://([a-z]+)/?`);

const searchUrl = (engine, q) => engine.url.replace('%s', () => encodeURIComponent(q));
const isPrivateHost = (h) => h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || /^(127|10)\./.test(h)
  || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.startsWith('[');

function tryUrl(s) { try { return new URL(s).href; } catch { return null; } }

/** @returns {{url:string, kind:'url'|'search', guessed?:boolean, engine?:object, terms?:string}} */
function parseInput(raw, settings) {
  const input = raw.trim();
  const search = (terms, engine = settings.engine()) => ({ url: searchUrl(engine, terms), kind: 'search', engine, terms });
  if (!input) return { url: `${scheme}://newtab/`, kind: 'url' };

  const keyword = /^(\S+)\s+(.+)$/s.exec(input);
  if (keyword) {
    const engine = settings.get('search.engines').find((e) => e.shortcut && e.shortcut === keyword[1]);
    if (engine) return search(keyword[2], engine);
  }
  if (/^[a-z]:[\\/]/i.test(input)) return { url: tryUrl('file:///' + input.replace(/\\/g, '/')), kind: 'url' };
  if (/^(https?|file|ftp|chrome-extension|view-source|data|blob):/i.test(input) || INTERNAL.test(input) || input === 'about:blank') {
    const url = tryUrl(input);
    if (url) return { url, kind: 'url' };
  }
  if (/\s/.test(input)) return search(input);

  // host[:port][/path] with no scheme
  const m = /^(\[[0-9a-f:]+\]|[^/?#:@\s]+)(:\d{1,5})?([/?#].*)?$/i.exec(input);
  if (m) {
    const host = m[1].toLowerCase();
    const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
    const dotted = /^[^.]+(\.[^.]+)*\.([a-z]{2,}|xn--[a-z0-9-]+|[^\x00-\x7f]{2,})\.?$/i.test(host);
    const known = host === 'localhost' || ip || (!!m[2] && /^[a-z0-9.-]+$/i.test(host));
    if (known || dotted) {
      const url = tryUrl((isPrivateHost(host) ? 'http://' : 'https://') + input);
      if (url) return { url, kind: 'url', guessed: true };
    }
  }
  return search(input);
}

/** The short form shown while the address bar isn't being edited. */
function display(url) {
  if (!url || url === `${scheme}://newtab/`) return '';
  if (INTERNAL.test(url)) return url.replace(/\/$/, '');
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return safeDecode(url);
    return safeDecode(u.host.replace(/^www\./, '') + (u.pathname === '/' && !u.search && !u.hash ? '' : u.pathname + u.search + u.hash));
  } catch { return url; }
}
// Decode readable characters only: spaces, control and bidi characters could be used to fake an address.
function safeDecode(s) {
  try { const d = decodeURI(s); return /[\s\u0000-\u001f\u007f-\u00a0\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/.test(d) ? s : d; } catch { return s; }
}
const internalPage = (url) => INTERNAL.exec(url || '')?.[1] || null;

/** Rank matches: addresses you type and revisit first, fading with age. */
function rank(rows, input, now = Date.now()) {
  const q = input.toLowerCase();
  return rows.map((r) => {
    const bare = r.url.replace(/^https?:\/\/(www\.)?/, '').toLowerCase();
    const age = (now - (r.last_visit || 0)) / 864e5;
    const freq = Math.log2(1 + (r.visits || 0) + 4 * (r.typed || 0)) * (age < 4 ? 1 : age < 31 ? 0.7 : 0.4);
    return { ...r, bare, score: freq + (bare.startsWith(q) ? 6 : 0) + (r.bookmark ? 2 : 0) - bare.length / 200 };
  }).sort((a, b) => b.score - a.score);
}
module.exports = { parseInput, display, internalPage, searchUrl, rank, isPrivateHost };
