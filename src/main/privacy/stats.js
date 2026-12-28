'use strict';
const { transaction } = require('../store/database');
const DAY = 864e5; const today = (at = Date.now()) => Math.floor(at / DAY);
// Typical sizes in bytes. A blocked request's real size can't be known, so savings are always shown as an estimate.
const SIZE = { script: 45000, image: 25000, media: 400000, sub_frame: 60000, subFrame: 60000, stylesheet: 15000, font: 30000, xhr: 4000 };

/** Counts of what was blocked. Per-site counts are browsing data, so they are cleared with history; totals name no sites. */
class BlockStats {
  constructor(db) { this.db = db; this.pending = new Map(); this.totals = { ad: 0, tracker: 0, threat: 0, bytes: 0 }; this.timer = null; }
  add(site, host, kind, type) {
    const key = `${today()}|${site}|${host}|${kind}`; this.pending.set(key, (this.pending.get(key) || 0) + 1); this.totals[kind]++; this.totals.bytes += SIZE[type] || 2000;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 2000);
  }
  flush() {
    clearTimeout(this.timer); this.timer = null; if (!this.pending.size) return; const rows = [...this.pending]; this.pending.clear(); const t = this.totals; this.totals = { ad: 0, tracker: 0, threat: 0, bytes: 0 };
    transaction(this.db, () => {
      const row = this.db.prepare('INSERT INTO blocked VALUES(?,?,?,?,?) ON CONFLICT(day,site,host,kind) DO UPDATE SET n=n+excluded.n'); for (const [k, n] of rows) { const [day, site, host, kind] = k.split('|'); row.run(Number(day), site, host, kind, n); }
      const total = this.db.prepare('INSERT INTO blocked_totals VALUES(?,?) ON CONFLICT(name) DO UPDATE SET n=n+excluded.n'); for (const [k, n] of Object.entries(t)) if (n) total.run(k, n);
    });
  }
  summary() {
    this.flush(); const totals = { ad: 0, tracker: 0, threat: 0, bytes: 0, ...Object.fromEntries(this.db.prepare('SELECT * FROM blocked_totals').all().map((r) => [r.name, r.n])) }; const from = today() - 29; const days = Object.fromEntries(this.db.prepare('SELECT day, SUM(n) n FROM blocked WHERE day>=? GROUP BY day').all(from).map((r) => [r.day, r.n]));
    return { totals, days: Array.from({ length: 30 }, (_, i) => ({ at: (from + i) * DAY, n: days[from + i] || 0 })),
      hosts: this.db.prepare('SELECT host, MIN(kind) kind, SUM(n) n FROM blocked GROUP BY host ORDER BY n DESC, host LIMIT 12').all(),
      sites: this.db.prepare("SELECT site, SUM(n) n, SUM(CASE kind WHEN 'ad' THEN n ELSE 0 END) ads, SUM(CASE kind WHEN 'tracker' THEN n ELSE 0 END) trackers FROM blocked WHERE site<>'' GROUP BY site ORDER BY n DESC, site LIMIT 12").all() };
  }
  clear(from = 0) { this.flush(); this.db.prepare('DELETE FROM blocked WHERE day>=?').run(from ? today(from) : 0); }
  prune(days) { if (days > 0) this.db.prepare('DELETE FROM blocked WHERE day<?').run(today() - days); }
  forget(site) { this.flush(); this.db.prepare('DELETE FROM blocked WHERE site=?').run(site); }
  dropAll() { clearTimeout(this.timer); this.pending.clear(); }
  reset() { this.flush(); this.db.exec('DELETE FROM blocked; DELETE FROM blocked_totals'); }
}
module.exports = { BlockStats };
