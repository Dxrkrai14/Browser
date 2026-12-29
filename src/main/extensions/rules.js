'use strict';
// Extensions' own request rules (declarativeNetRequest). The engine's version never runs here, because it hands
// requests to the browser's guard instead, so the guard asks this. Within one extension the highest priority wins;
// between extensions, blocking wins.
const fs = require('node:fs'); const path = require('node:path'); const { matches } = require('./match'); const { split } = require('./describe'); const { readJson, writeJson } = require('../store/json-file');
const TYPES = { mainFrame: 'main_frame', subFrame: 'sub_frame', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font', object: 'object', xhr: 'xmlhttprequest', ping: 'ping', cspReport: 'csp_report', media: 'media', webSocket: 'websocket' }; const RANK = { allow: 5, allowAllRequests: 4, block: 3, upgradeScheme: 2, redirect: 1, modifyHeaders: 0 }; const LIMIT = 30000;
const host = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } }; const inside = (h, list) => { for (let d = h; d; d = d.includes('.') ? d.slice(d.indexOf('.') + 1) : '') if (list.has(d)) return true; return false; };
const { getDomain } = require('tldts-experimental'); const site = (h) => getDomain(h) || h;

/** A filter such as ||example.com^*.js as a regular expression. */
function filterRegex(f, cased) {
  let s = f, head = '', tail = ''; if (s.startsWith('||')) { head = '^[a-z][a-z0-9+.-]*://(?:[^/?#]*\\.)?'; s = s.slice(2); } else if (s.startsWith('|')) { head = '^'; s = s.slice(1); } if (s.endsWith('|')) { tail = '$'; s = s.slice(0, -1); }
  return new RegExp(head + s.replace(/[.+?${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\^/g, '(?:[^a-zA-Z0-9_.%-]|$)') + tail, cased ? '' : 'i');
}
/** The longest whole word an address must contain for the filter to match, used to skip most rules without testing them. */
function wordIn(f) { let best = ''; const s = f.toLowerCase(); for (const m of s.matchAll(/[a-z0-9]{3,}/g)) { const a = s[m.index - 1], z = s[m.index + m[0].length]; if (a === undefined || a === '*' || z === undefined || z === '*') continue; if (m[0].length > best.length) best = m[0]; } return best; }

class Rule {
  constructor(r) {
    const c = r.condition || {}; this.id = r.id; this.action = r.action || {}; this.type = this.action.type; this.priority = r.priority || 1; if (!Number.isInteger(r.id) || r.id < 1) throw new Error('Each rule needs an id of 1 or more'); if (!(this.type in RANK)) throw new Error(`Rule with id ${r.id} has an unknown action`); if (c.urlFilter !== undefined && c.regexFilter !== undefined) throw new Error(`Rule with id ${r.id} can’t have both a urlFilter and a regexFilter`); this.raw = r;
    const set = (...l) => { const v = l.find((x) => Array.isArray(x)); return v ? new Set(v.map((x) => String(x).toLowerCase())) : null; }; this.to = set(c.requestDomains, c.domains && null); this.notTo = set(c.excludedRequestDomains); this.from = set(c.initiatorDomains, c.domains); this.notFrom = set(c.excludedInitiatorDomains, c.excludedDomains); this.types = set(c.resourceTypes); this.notTypes = set(c.excludedResourceTypes); this.methods = set(c.requestMethods); this.notMethods = set(c.excludedRequestMethods); this.party = c.domainType; this.tabs = Array.isArray(c.tabIds) ? new Set(c.tabIds) : null; this.notTabs = Array.isArray(c.excludedTabIds) ? new Set(c.excludedTabIds) : null;
    this.never = !!(c.responseHeaders || c.excludedResponseHeaders); this.filter = c.urlFilter; this.cased = !!c.isUrlFilterCaseSensitive; if (c.regexFilter !== undefined) { try { this.regex = new RegExp(c.regexFilter, this.cased ? '' : 'i'); } catch { throw new Error(`Rule with id ${r.id} has a regexFilter that can’t be read`); } }
  }
  /** @param q {url, host, type, method, from, tab, worker} */
  fits(q, id) {
    if (this.never) return false; if (this.types ? !this.types.has(q.type) : this.notTypes ? this.notTypes.has(q.type) : q.type === 'main_frame') return false; if (this.methods && !this.methods.has(q.method)) return false; if (this.notMethods?.has(q.method)) return false; if (this.tabs && !this.tabs.has(q.tab)) return false; if (this.notTabs?.has(q.tab)) return false;
    if (this.to && !inside(q.host, this.to)) return false; if (this.notTo && inside(q.host, this.notTo)) return false; const from = q.worker ? id : q.from; if (this.from && !inside(from, this.from)) return false; if (this.notFrom && inside(from, this.notFrom)) return false;
    if (this.party) { const third = !!from && site(from) !== site(q.host); if ((this.party === 'thirdParty') !== third) return false; } if (this.filter !== undefined) this.regex ??= filterRegex(this.filter, this.cased); return !this.regex || this.regex.test(q.url);
  }
}
class RuleSet {
  constructor(list) { this.rules = []; for (const r of list) try { this.rules.push(new Rule(r)); } catch (e) { console.error('Extension rule skipped:', e.message); } this.words = new Map(); this.hosts = new Map(); this.rest = []; const put = (m, k, r) => { const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }; for (const r of this.rules) { if (r.never) continue; const w = r.filter && wordIn(r.filter); if (w) put(this.words, w, r); else if (r.to?.size) for (const h of r.to) put(this.hosts, h, r); else this.rest.push(r); } }
  *find(q, id) { for (const r of this.rest) if (r.fits(q, id)) yield r; if (this.words.size) for (const w of q.words) for (const r of this.words.get(w) || []) if (r.fits(q, id)) yield r; if (this.hosts.size) { const seen = new Set(); for (let d = q.host; d; d = d.includes('.') ? d.slice(d.indexOf('.') + 1) : '') for (const r of this.hosts.get(d) || []) if (!seen.has(r)) { seen.add(r); if (r.fits(q, id)) yield r; } } }
}

class Rules {
  /** @param x the extension manager */
  constructor(x) { this.x = x; this.all = new Map(); this.kept = new Map(); }
  file(id) { return path.join(this.x.home, `rules-${id}.json`); }
  load(e) {
    const { names } = split(e.manifest); if (!names.some((n) => /^declarativeNetRequest(WithHostAccess)?$/.test(n))) return; const saved = readJson(this.file(e.id), {}); const known = (e.manifest.declarative_net_request?.rule_resources || []).filter((r) => typeof r?.id === 'string' && typeof r.path === 'string'); const on = Array.isArray(saved.on) && saved.version === e.version ? saved.on.filter((i) => known.some((k) => k.id === i)) : known.filter((k) => k.enabled).map((k) => k.id);
    this.all.set(e.id, { id: e.id, plain: names.includes('declarativeNetRequest'), known, on, off: saved.version === e.version ? saved.off || {} : {}, dynamic: Array.isArray(saved.dynamic) ? saved.dynamic : [], session: this.kept.get(e.id) || [], sets: new Map() }); this.build(e.id);
  }
  unload(id) { this.all.delete(id); } forget(id) { this.unload(id); this.kept.delete(id); try { fs.rmSync(this.file(id), { force: true }); } catch { /* next time */ } }
  build(id, only) {
    const a = this.all.get(id); if (!a) return; if (!only || only === 'dynamic') a.sets.set('dynamic', new RuleSet(a.dynamic)); if (!only || only === 'session') a.sets.set('session', new RuleSet(a.session)); if (only && only !== 'static') return;
    for (const k of a.known) { const key = `static ${k.id}`; if (!a.on.includes(k.id)) { a.sets.delete(key); continue; } if (a.sets.has(key) && only) continue; const { dir } = this.x.get(id); const f = path.join(dir, path.normalize(k.path)); if (!f.startsWith(dir + path.sep)) continue; try { const off = new Set(a.off[k.id] || []); a.sets.set(key, new RuleSet(JSON.parse(fs.readFileSync(f, 'utf8')).filter((r) => !off.has(r.id)))); } catch (e) { this.x.problem(id, `Its rule list ${k.id} can’t be read: ${e.message}`); } }
  }
  save(id) { const a = this.all.get(id); writeJson(this.file(id), { version: this.x.get(id).version, on: a.on, off: a.off, dynamic: a.dynamic }); }
  of(id) { const a = this.all.get(id); if (!a) throw new Error('The “declarativeNetRequest” permission is needed for this'); return a; }
  update(id, kind, { addRules = [], removeRuleIds = [] } = {}) {
    const a = this.of(id); if (!Array.isArray(addRules) || !Array.isArray(removeRuleIds)) throw new Error('Rules must be a list'); const gone = new Set(removeRuleIds); const next = a[kind].filter((r) => !gone.has(r.id)); const ids = new Set(next.map((r) => r.id)); for (const r of addRules) { new Rule(r); if (ids.has(r.id)) throw new Error(`Rule with id ${r.id} does not have a unique ID.`); ids.add(r.id); next.push(r); } // eslint-disable-line no-new
    if (next.length > LIMIT) throw new Error('Rule count exceeded.'); a[kind] = next; if (kind === 'session') this.kept.set(id, next); else this.save(id); this.build(id, kind);
  }
  enable(id, { enableRulesetIds = [], disableRulesetIds = [] } = {}) { const a = this.of(id); for (const i of [...enableRulesetIds, ...disableRulesetIds]) if (!a.known.some((k) => k.id === i)) throw new Error(`Invalid ruleset id: ${i}.`); a.on = [...new Set([...a.on.filter((i) => !disableRulesetIds.includes(i)), ...enableRulesetIds])]; this.save(id); this.build(id, 'static'); }
  single(id, { rulesetId, enableRuleIds = [], disableRuleIds = [] } = {}) { const a = this.of(id); if (!a.known.some((k) => k.id === rulesetId)) throw new Error(`Invalid ruleset id: ${rulesetId}.`); a.off[rulesetId] = [...new Set([...(a.off[rulesetId] || []).filter((i) => !enableRuleIds.includes(i)), ...disableRuleIds])]; this.save(id); a.sets.delete(`static ${rulesetId}`); this.build(id, 'static'); }

  // ---- asked by the guard for each request
  question(d, page) {
    let from = ''; try { from = d.frame?.origin && d.frame.origin !== 'null' ? d.frame.origin : ''; } catch { /* gone */ } const type = TYPES[d.resourceType] || 'other'; const url = d.url.split('#')[0]; const known = d.webContentsId !== undefined; if (type === 'main_frame') from = d.referrer || ''; else if (!from) from = page || d.referrer || '';
    return { url, host: host(url), type, method: d.method.toLowerCase(), from: host(from), fromUrl: from, tab: known ? d.webContentsId : -1, worker: !known && !from, page, words: new Set(url.toLowerCase().match(/[a-z0-9]{3,}/g) || []) };
  }
  /** Every rule of one extension that applies, best first, with those outranked by an "allow" left out. */
  hits(a, q) {
    const list = []; for (const s of a.sets.values()) for (const r of s.find(q, a.id)) list.push(r); if (q.page && q.type !== 'main_frame') { const top = { ...q, url: q.page.split('#')[0], host: host(q.page), type: 'main_frame', method: 'get', from: '', words: new Set(q.page.toLowerCase().match(/[a-z0-9]{3,}/g) || []) }; for (const s of a.sets.values()) for (const r of s.find(top, a.id)) if (r.type === 'allowAllRequests') list.push(r); }
    list.sort((x, y) => y.priority - x.priority || RANK[y.type] - RANK[x.type]); const allow = list.find((r) => r.type.startsWith('allow')); return allow ? list.filter((r) => r.priority > allow.priority) : list;
  }
  /** Changing a request needs permission for the site it goes to and the site it comes from. */
  may(id, q) { const { hosts } = this.x.api.granted(id); const has = (u) => hosts.some((p) => matches(p, u)); return has(q.url) && (q.type === 'main_frame' || !/^https?:/.test(q.fromUrl) || has(q.fromUrl)); }
  target(id, r, url) {
    const x = r.action.redirect || {}; try {
      if (x.extensionPath) return new URL(x.extensionPath, `chrome-extension://${id}/`).href; if (x.url) return /^(https?|data|chrome-extension):/i.test(x.url) ? x.url : null; if (x.regexSubstitution && r.regex) { const m = r.regex.exec(url); const to = m && x.regexSubstitution.replace(/\\(\d|\\)/g, (_a, n) => (n === '\\' ? '\\' : m[n] || '')); return to && /^https?:/i.test(to) ? url.replace(r.regex, () => to) : null; }
      if (x.transform) { const u = new URL(url); const t = x.transform; for (const [k, p] of [['scheme', 'protocol'], ['host', 'hostname'], ['port', 'port'], ['path', 'pathname'], ['query', 'search'], ['fragment', 'hash'], ['username', 'username'], ['password', 'password']]) if (t[k] !== undefined) u[p] = k === 'scheme' ? `${t[k]}:` : t[k]; const q = t.queryTransform; if (q) { for (const k of q.removeParams || []) u.searchParams.delete(k); for (const { key, value, replaceOnly } of q.addOrReplaceParams || []) if (u.searchParams.has(key) || !replaceOnly) u.searchParams.set(key, value); } return /^https?:$/.test(u.protocol) ? u.href : null; }
    } catch { /* not an address */ } return null;
  }
  /** Block or send elsewhere. @returns {cancel}|{redirectURL}|null */
  before(d, page) {
    if (!this.all.size) return null; const q = this.question(d, page); let go = null;
    for (const a of this.all.values()) { const r = this.hits(a, q).find((x) => x.type !== 'modifyHeaders'); if (!r) continue; if (r.type === 'block') { if (a.plain || this.may(a.id, q)) return { cancel: true }; continue; } if (r.type === 'upgradeScheme') { if ((a.plain || this.may(a.id, q)) && q.url.startsWith('http:')) go ||= { redirectURL: q.url.replace(/^http:/, 'https:') }; continue; } if (r.type === 'redirect' && this.may(a.id, q)) { const to = this.target(a.id, r, d.url); if (to && to !== d.url) go ||= { redirectURL: to }; } } return go;
  }
  /** Change headers in place. @param side 'requestHeaders' or 'responseHeaders' @returns whether anything changed */
  headers(d, page, side, h) {
    if (!this.all.size) return false; const q = this.question(d, page); let changed = false; const done = new Map();
    for (const a of this.all.values()) for (const r of this.hits(a, q)) { const list = r.type === 'modifyHeaders' && r.action[side]; if (!Array.isArray(list) || !this.may(a.id, q)) continue; for (const { header, operation, value } of list) { const name = String(header).toLowerCase(); if (!/^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || /[\r\n]/.test(value ?? '')) continue; const before = done.get(name); if (before === 'remove' || (before && operation !== 'append')) continue; done.set(name, operation); const keys = Object.keys(h).filter((k) => k.toLowerCase() === name); const v = String(value ?? '');
      if (operation === 'remove') { for (const k of keys) { delete h[k]; changed = true; } } else if (operation === 'set') { for (const k of keys) delete h[k]; h[header] = side === 'responseHeaders' ? [v] : v; changed = true; } else if (operation === 'append') { const k = keys[0] || header; if (side === 'responseHeaders') h[k] = [...(h[k] || []), v]; else h[k] = h[k] ? `${h[k]}${name === 'cookie' ? '; ' : ', '}${v}` : v; changed = true; } } } return changed;
  }
}
module.exports = { Rules, RuleSet, Rule, filterRegex, wordIn };
