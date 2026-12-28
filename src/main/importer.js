'use strict';
// Reads bookmarks and history straight from another browser's own files. It only ever reads: databases are
// copied to a temporary folder first, so the other browser's data can't be changed or locked.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { DatabaseSync } = require('node:sqlite');
const { BAR } = require('./store/bookmarks');
const EPOCH_1601 = 11644473600000; // Chromium counts microseconds from 1601
const fromChromium = (us) => Math.round(Number(us) / 1000) - EPOCH_1601; const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function places(env = process.env, platform = process.platform, home = os.homedir()) {
  const L = env.LOCALAPPDATA || '', A = env.APPDATA || '', C = path.join(home, '.config');
  return platform === 'win32' ? [
    ['Chrome', 'chromium', path.join(L, 'Google/Chrome/User Data')], ['Edge', 'chromium', path.join(L, 'Microsoft/Edge/User Data')], ['Brave', 'chromium', path.join(L, 'BraveSoftware/Brave-Browser/User Data')],
    ['Vivaldi', 'chromium', path.join(L, 'Vivaldi/User Data')], ['Opera', 'chromium', path.join(A, 'Opera Software/Opera Stable')], ['Opera GX', 'chromium', path.join(A, 'Opera Software/Opera GX Stable')], ['Chromium', 'chromium', path.join(L, 'Chromium/User Data')], ['Firefox', 'firefox', path.join(A, 'Mozilla/Firefox')],
  ] : [['Chrome', 'chromium', path.join(C, 'google-chrome')], ['Edge', 'chromium', path.join(C, 'microsoft-edge')], ['Brave', 'chromium', path.join(C, 'BraveSoftware/Brave-Browser')], ['Vivaldi', 'chromium', path.join(C, 'vivaldi')], ['Chromium', 'chromium', path.join(C, 'chromium')], ['Firefox', 'firefox', path.join(home, '.mozilla/firefox')]];
}

/** Every browser profile that has something to import. */
function find(where = places()) {
  const out = []; const has = (dir, f) => fs.existsSync(path.join(dir, f));
  for (const [browser, kind, root] of where) {
    let dirs = []; try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { continue; }
    if (kind === 'chromium') {
      const names = read(path.join(root, 'Local State'))?.profile?.info_cache || {}; const list = has(root, 'Bookmarks') || has(root, 'History') ? [''] : dirs.filter((d) => d === 'Default' || /^Profile \d+$/.test(d));
      for (const d of list) { const dir = path.join(root, d); const bookmarks = has(dir, 'Bookmarks'), history = has(dir, 'History'); if (bookmarks || history) out.push({ browser, kind, dir, profile: list.length > 1 ? names[d]?.name || d : '', bookmarks, history }); }
    } else {
      const ini = (() => { try { return fs.readFileSync(path.join(root, 'profiles.ini'), 'utf8'); } catch { return ''; } })();
      const found = ini.split(/^\[/m).filter((s) => /^Profile/i.test(s)).map((s) => { const v = (k) => new RegExp(`^${k}=(.*)$`, 'mi').exec(s)?.[1].trim(); return { name: v('Name') || '', dir: v('IsRelative') === '0' ? v('Path') : path.join(root, v('Path') || '') }; }).filter((p) => p.dir && has(p.dir, 'places.sqlite'));
      for (const p of found) out.push({ browser, kind, dir: p.dir, profile: found.length > 1 ? p.name : '', bookmarks: true, history: true });
    }
  }
  return out.map((s, id) => ({ id, ...s }));
}

/** Open a private copy of a database, with any changes the other browser hasn't folded in yet. */
function withCopy(file, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-import-')); const copy = path.join(dir, 'copy');
  try {
    try { fs.copyFileSync(file, copy); } catch (e) { throw new Error(e.code === 'ENOENT' ? 'There is no history to import.' : 'The other browser is using its files. Close it completely, then try again.'); }
    for (const s of ['-wal', '-journal']) try { fs.copyFileSync(file + s, copy + s); } catch { /* usually absent */ }
    const db = new DatabaseSync(copy); try { return fn(db); } catch (e) { throw new Error(/malformed|not a database/.test(e.message) ? 'The other browser’s files couldn’t be read. Close it completely, then try again.' : e.message); } finally { db.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** @returns {{bar:object[], other:object[]}} trees of {title,url,added} and {title,children} */
function readBookmarks({ kind, dir }) {
  if (kind === 'chromium') {
    const roots = read(path.join(dir, 'Bookmarks'))?.roots; if (!roots) throw new Error('The bookmarks file couldn’t be read.');
    const walk = (n) => (n.type === 'folder' ? { title: n.name, added: fromChromium(n.date_added || 0), children: (n.children || []).map(walk) } : { title: n.name || n.url, url: String(n.url || ''), added: Math.max(0, fromChromium(n.date_added || 0)) });
    const kids = (r) => (r?.children || []).map(walk); const mobile = kids(roots.synced); return { bar: kids(roots.bookmark_bar), other: [...kids(roots.other), ...(mobile.length ? [{ title: 'Mobile bookmarks', added: Date.now(), children: mobile }] : [])] };
  }
  return withCopy(path.join(dir, 'places.sqlite'), (db) => {
    const rows = db.prepare('SELECT b.id, b.type, b.parent, b.title, b.guid, b.dateAdded at, p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id=b.fk ORDER BY b.parent, b.position').all(); const by = new Map(); for (const r of rows) by.set(r.parent, [...(by.get(r.parent) || []), r]);
    const tags = new Map(); const tagRoot = rows.find((x) => x.guid === 'tags________'); // Firefox keeps each tag as a hidden folder of addresses
    for (const t of (tagRoot && by.get(tagRoot.id)) || []) for (const r of by.get(t.id) || []) if (r.url && t.title) tags.set(r.url, [...(tags.get(r.url) || []), t.title]);
    const kids = (id) => (by.get(id) || []).filter((r) => r.type === 2 || (r.type === 1 && r.url && !r.url.startsWith('place:'))).map((r) => (r.type === 2 ? { title: r.title || 'Folder', added: Math.round(r.at / 1000), children: kids(r.id) } : { title: r.title || r.url, url: r.url, added: Math.round(r.at / 1000), tags: tags.get(r.url) }));
    const root = (g) => { const r = rows.find((x) => x.guid === g); return r ? kids(r.id) : []; }; const mobile = root('mobile______'); return { bar: root('toolbar_____'), other: [...root('menu________'), ...root('unfiled_____'), ...(mobile.length ? [{ title: 'Mobile bookmarks', added: Date.now(), children: mobile }] : [])] };
  });
}
/** Newest visits first, as {url,title,at,typed}. */
function readHistory({ kind, dir }, limit = 100000) {
  if (kind === 'chromium') return withCopy(path.join(dir, 'History'), (db) => readBig(db, 'SELECT u.url, u.title, v.visit_time t, (v.transition & 255)=1 typed FROM visits v JOIN urls u ON u.id=v.url WHERE u.hidden=0 ORDER BY v.visit_time DESC LIMIT ?', limit, fromChromium));
  return withCopy(path.join(dir, 'places.sqlite'), (db) => readBig(db, 'SELECT p.url, p.title, v.visit_date t, v.visit_type=2 typed FROM moz_historyvisits v JOIN moz_places p ON p.id=v.place_id WHERE p.hidden=0 ORDER BY v.visit_date DESC LIMIT ?', limit, (us) => Math.round(Number(us) / 1000)));
}
// Times in microseconds since 1601 are larger than ordinary JavaScript numbers can hold exactly.
function readBig(db, sql, limit, time) { const q = db.prepare(sql); q.setReadBigInts(true); return q.all(limit).map((r) => ({ url: r.url, title: r.title || '', at: time(r.t), typed: Number(r.typed) === 1 })); }

/** Bring the chosen things into a profile. */
async function bring(source, want, profile) {
  const done = { bookmarks: 0, history: 0, folder: '' };
  if (want.bookmarks) {
    const { bar, other } = readBookmarks(source); const b = profile.bookmarks; const name = `From ${source.browser}${source.profile ? ` (${source.profile})` : ''}`;
    if (bar.length && !b.children(BAR).length) { done.bookmarks += b.addTree(bar, BAR); if (other.length) { done.bookmarks += b.importTree(other, name); done.folder = name; } } else if (bar.length || other.length) { done.bookmarks += b.importTree([...(bar.length ? [{ title: 'Bookmarks bar', added: Date.now(), children: bar }] : []), ...other], name); done.folder = name; }
  }
  if (want.history) { const rows = readHistory(source); for (let i = 0; i < rows.length; i += 4000) { done.history += profile.history.importVisits(rows.slice(i, i + 4000)); await new Promise((r) => setImmediate(r)); } profile.history.prune(profile.settings.get('history.keepDays')); }
  return done;
}
module.exports = { places, find, readBookmarks, readHistory, bring };
