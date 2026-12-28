'use strict';
const { transaction, likeArg } = require('./database');
const DAY = 864e5;
const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };

class History {
  constructor(db) {
    this.db = db;
    this.upsert = db.prepare(`INSERT INTO urls(url,title,host,visits,typed,last_visit) VALUES(?,?,?,1,?,?)
      ON CONFLICT(url) DO UPDATE SET visits=visits+1, typed=typed+excluded.typed, last_visit=excluded.last_visit,
      title=CASE WHEN excluded.title='' THEN title ELSE excluded.title END RETURNING id`);
    this.addVisit = db.prepare('INSERT INTO visits(url_id,at) VALUES(?,?)');
    this.retitle = db.prepare('UPDATE urls SET title=? WHERE url=?');
  }
  record(url, { title = '', typed = false, at = Date.now() } = {}) {
    if (!/^https?:/.test(url) || url.length > 4096) return;
    transaction(this.db, () => {
      const { id } = this.upsert.get(url, title, hostOf(url), typed ? 1 : 0, at);
      this.addVisit.run(id, at);
    });
  }
  /** Add visits from another browser. Visits already here are skipped, so importing twice does no harm. */
  importVisits(rows) {
    let n = 0; const url = this.db.prepare(`INSERT INTO urls(url,title,host,visits,typed,last_visit) VALUES(?,?,?,0,0,?) ON CONFLICT(url) DO UPDATE SET title=CASE WHEN title='' THEN excluded.title ELSE title END RETURNING id`);
    const visit = this.db.prepare('INSERT INTO visits(url_id,at) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM visits WHERE url_id=? AND at=?)'); const count = this.db.prepare('UPDATE urls SET visits=visits+1, typed=typed+?, last_visit=MAX(last_visit,?) WHERE id=?'); const now = Date.now();
    transaction(this.db, () => { for (const r of rows) { if (!/^https?:/.test(r.url) || r.url.length > 4096 || !(r.at > 0) || r.at > now) continue; const { id } = url.get(r.url, String(r.title || '').slice(0, 1000), hostOf(r.url), r.at); if (visit.run(id, r.at, id, r.at).changes) { count.run(r.typed ? 1 : 0, r.at, id); n++; } } });
    return n;
  }
  setTitle(url, title) { this.retitle.run(title, url); }

  /** Visits, newest first. `before` pages through long histories. */
  list({ query = '', host = '', from = 0, to = Number.MAX_SAFE_INTEGER, before = null, limit = 150 } = {}) {
    const where = ['v.at>=?', 'v.at<?']; const args = [from, to];
    for (const word of query.trim().split(/\s+/).filter(Boolean).slice(0, 8)) {
      where.push(`(u.url LIKE ? ESCAPE '\\' OR u.title LIKE ? ESCAPE '\\')`); args.push(likeArg(word), likeArg(word));
    }
    if (host) { where.push('u.host=?'); args.push(host); }
    if (before) { where.push('(v.at<? OR (v.at=? AND v.id<?))'); args.push(before.at, before.at, before.id); }
    return this.db.prepare(`SELECT v.id, v.at, u.url, u.title, u.host FROM visits v JOIN urls u ON u.id=v.url_id
      WHERE ${where.join(' AND ')} ORDER BY v.at DESC, v.id DESC LIMIT ?`).all(...args, Math.min(limit, 500));
  }
  removeVisits(ids) {
    transaction(this.db, () => {
      const del = this.db.prepare('DELETE FROM visits WHERE id=?');
      for (const id of ids) del.run(id);
      this.tidy();
    });
  }
  clear(from = 0, to = Number.MAX_SAFE_INTEGER) {
    transaction(this.db, () => { this.db.prepare('DELETE FROM visits WHERE at>=? AND at<?').run(from, to); this.tidy(); });
  }
  removeHost(host) { this.db.prepare('DELETE FROM urls WHERE host=?').run(host); this.dropFavicons(); }
  prune(days, now = Date.now()) { if (days > 0) this.clear(0, now - days * DAY); }
  /** Keep the per-address totals true after visits are removed, and forget icons of forgotten sites. */
  tidy() {
    this.db.exec(`DELETE FROM urls WHERE NOT EXISTS(SELECT 1 FROM visits WHERE url_id=urls.id);
      UPDATE urls SET visits=(SELECT COUNT(*) FROM visits WHERE url_id=urls.id), last_visit=(SELECT MAX(at) FROM visits WHERE url_id=urls.id)
        WHERE visits<>(SELECT COUNT(*) FROM visits WHERE url_id=urls.id);`);
    this.dropFavicons();
  }
  dropFavicons() {
    const keep = new Set(this.db.prepare('SELECT DISTINCT host FROM urls').all().map((r) => r.host));
    for (const r of this.db.prepare('SELECT url FROM bookmarks WHERE url IS NOT NULL').all()) keep.add(hostOf(r.url));
    const del = this.db.prepare('DELETE FROM favicons WHERE origin=?');
    for (const { origin } of this.db.prepare('SELECT origin FROM favicons').all()) if (!keep.has(hostOf(origin))) del.run(origin);
  }
  /** Sites used most, one address per site. */
  top(limit = 8) {
    return this.db.prepare(`SELECT url, title, host, SUM(visits) n, MAX(last_visit) last_visit FROM
      (SELECT * FROM urls ORDER BY visits DESC, LENGTH(url)) GROUP BY host ORDER BY n DESC, last_visit DESC LIMIT ?`).all(limit);
  }
  match(words, limit = 60) {
    const where = words.map(() => `(url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\')`).join(' AND ') || '1';
    return this.db.prepare(`SELECT url,title,host,visits,typed,last_visit FROM urls WHERE ${where}
      ORDER BY typed DESC, visits DESC, last_visit DESC LIMIT ?`).all(...words.flatMap((w) => [likeArg(w), likeArg(w)]), limit);
  }
}
module.exports = { History, hostOf };
