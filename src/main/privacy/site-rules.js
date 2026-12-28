'use strict';
const { getDomain } = require('tldts-experimental');
/** The name a person would use for a site: shop.example.co.uk and www.example.co.uk are both example.co.uk.
 *  Hosts that belong to many people (github.io, blogspot.com) count each person's address as its own site. */
function siteOf(url) { try { const u = new URL(url); return /^(https?|wss?):$/.test(u.protocol) ? getDomain(u.hostname, { allowPrivateDomains: true }) || u.hostname : ''; } catch { return ''; } }

/** Exceptions for single sites: 'blocking' off, 'cookies' or 'popups' allowed. Private windows read the normal ones but keep their own changes. */
class SiteRules {
  constructor(db, parent = null) { this.db = db; this.parent = parent; this.map = new Map(db.prepare('SELECT * FROM site_rules').all().map((r) => [`${r.site}|${r.name}`, r.value])); }
  get(site, name) { return this.map.get(`${site}|${name}`) ?? this.parent?.get(site, name) ?? null; }
  set(site, name, value) {
    if (!site || !['blocking', 'cookies', 'popups'].includes(name)) throw new Error('Unknown site rule');
    if (value === null && !this.parent) { this.db.prepare('DELETE FROM site_rules WHERE site=? AND name=?').run(site, name); this.map.delete(`${site}|${name}`); return; }
    this.db.prepare('INSERT INTO site_rules VALUES(?,?,?) ON CONFLICT(site,name) DO UPDATE SET value=excluded.value').run(site, name, value ?? 'default'); this.map.set(`${site}|${name}`, value ?? 'default');
  }
  list() { return this.db.prepare("SELECT * FROM site_rules WHERE value<>'default' ORDER BY site,name").all(); }
}
module.exports = { SiteRules, siteOf };
