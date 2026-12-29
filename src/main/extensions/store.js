'use strict';
// The Chrome Web Store: which extension a page is about, and fetching packages from Google's own update service.
const SERVICE = 'https://clients2.google.com/service/update2/crx'; const ID = /^[a-p]{32}$/;
/** The extension id in a store address, or a bare id. */
function idFrom(text) { const t = String(text).trim(); if (ID.test(t)) return t; try { const u = new URL(t); if (!['chromewebstore.google.com', 'chrome.google.com'].includes(u.hostname)) return ''; return u.pathname.split('/').find((x) => ID.test(x)) || ''; } catch { return ''; } }
const x = (id, version) => `id=${id}${version ? `&v=${version}` : ''}&uc`; const base = () => ({ prodversion: process.versions.chrome || '150.0.0.0', acceptformat: 'crx3' });
async function download(id, fetch) {
  const u = new URL(SERVICE); for (const [k, v] of Object.entries({ response: 'redirect', ...base(), x: x(id) })) u.searchParams.set(k, v); let r;
  try { r = await fetch(u.href, { credentials: 'omit', signal: AbortSignal.timeout(120000) }); } catch { throw new Error('Couldn’t reach the Chrome Web Store. Check your connection and try again.'); }
  if (r.status === 204 || r.status === 404) throw new Error('The Chrome Web Store has no extension there for this browser. It may have been removed, or be a theme or app.'); if (!r.ok) throw new Error(`The Chrome Web Store refused the download (${r.status}).`); return Buffer.from(await r.arrayBuffer());
}
/** @param list [{id, version}] @returns Map id → newer version */
async function newer(list, fetch) {
  const out = new Map(); for (let i = 0; i < list.length; i += 20) {
    const u = new URL(SERVICE); u.searchParams.set('response', 'updatecheck'); for (const [k, v] of Object.entries(base())) u.searchParams.set(k, v); for (const e of list.slice(i, i + 20)) u.searchParams.append('x', x(e.id, e.version));
    const r = await fetch(u.href, { credentials: 'omit', signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`The store answered ${r.status}`); const xml = await r.text();
    for (const m of xml.matchAll(/<app\b[^>]*\bappid="([a-p]{32})"[^>]*>([\s\S]*?)<\/app>/g)) { const v = /<updatecheck\b[^>]*\bversion="([\d.]+)"/.exec(m[2])?.[1]; const have = list.find((e) => e.id === m[1])?.version; if (v && have && compare(v, have) > 0) out.set(m[1], v); }
  } return out;
}
function compare(a, b) { const p = String(a).split('.').map(Number), q = String(b).split('.').map(Number); for (let i = 0; i < 4; i++) { const d = (p[i] || 0) - (q[i] || 0); if (d) return d; } return 0; }
module.exports = { idFrom, download, newer, compare };
