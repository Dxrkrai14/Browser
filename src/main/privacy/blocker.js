'use strict';
const { EventEmitter } = require('node:events'); const { Worker } = require('node:worker_threads');
const fs = require('node:fs'); const fsp = require('node:fs/promises'); const path = require('node:path'); const zlib = require('node:zlib'); const v8 = require('node:v8'); const crypto = require('node:crypto');
const { net } = require('electron');
const { FiltersEngine, Request, ENGINE_VERSION, parseFilter } = require('@ghostery/adblocker');
const { getDomain } = require('tldts-experimental');
const { stubScheme } = require('../../shared/brand');
const { identify } = require('./compile');
const { LISTS, CLEAN_LINKS } = require('./lists');
const { readJson, writeJson } = require('../store/json-file');

const SHIPPED = path.join(__dirname, 'data'); const DAY = 864e5; const REFRESH = 3 * DAY; const MAX_LIST = 30e6;
const ENV = new Map([['ext_ghostery', true], ['env_chromium', true], ['cap_user_stylesheet', true]]);
const TYPE = { mainFrame: 'main_frame', subFrame: 'sub_frame', xhr: 'xmlhttprequest', cspReport: 'csp_report', webSocket: 'websocket' };

/** One blocking engine shared by every window. What to do with an answer is decided in guard.js. */
class Blocker extends EventEmitter {
  constructor(dir, settings) {
    super(); this.dir = dir; this.settings = settings; this.now = null; this.busy = false; this.again = false; this.token = crypto.randomBytes(12).toString('hex'); // unguessable, so websites can't detect the stand-ins
    fs.mkdirSync(dir, { recursive: true }); this.meta = readJson(path.join(dir, 'lists.json'), {}); // { id: {at, title} }
    settings.on('change', (key) => { if (['blocking.lists', 'blocking.custom', 'blocking.rules', 'privacy.cleanLinks'].includes(key)) this.refresh(); });
    this.timer = setInterval(() => this.refresh(), DAY / 4); this.timer.unref?.(); setTimeout(() => this.refresh(), 15000).unref?.();
  }
  /** The rules are read when first needed, which is before any request to a website, so the window needn't wait for them. */
  ensure() { if (this.now) return this.now; this.now = { engine: null, tracker: new Set(), threat: new Set(), counts: {}, hash: '' }; if (!this.load(path.join(this.dir, 'engine.bin'))) { this.load(path.join(SHIPPED, 'prebuilt.bin')); if (this.customised()) setImmediate(() => this.rebuild()); } return this.now; }
  get engine() { return this.ensure().engine; } get tracker() { return this.ensure().tracker; } get threat() { return this.ensure().threat; } get counts() { return this.ensure().counts; } get hash() { return this.ensure().hash; }
  customised() { const s = this.settings; return !!s.get('blocking.rules').trim() || s.get('blocking.custom').length > 0 || Object.keys(s.get('blocking.lists')).length > 0 || !s.get('privacy.cleanLinks'); }
  load(file) {
    try {
      const d = v8.deserialize(fs.readFileSync(file)); if (d.version !== ENGINE_VERSION) return false;
      const engine = FiltersEngine.deserialize(new Uint8Array(d.engine)); engine.updateEnv(ENV);
      this.now = { engine, tracker: new Set(d.tracker), threat: new Set(d.threat), counts: d.counts, hash: d.hash }; return true;
    } catch (e) { if (e.code !== 'ENOENT') console.error('Filter engine not loaded:', e.message); return false; }
  }

  // ---- lists
  lists() {
    const chosen = this.settings.get('blocking.lists');
    return [...LISTS.map((l) => ({ ...l, enabled: chosen[l.id] ?? l.on })), ...this.settings.get('blocking.custom').map((c) => ({ id: customId(c.url), url: c.url, title: this.meta[customId(c.url)]?.title || c.url, about: c.url, kind: 'ad', enabled: chosen[customId(c.url)] ?? true, custom: true }))]
      .map((l) => ({ ...l, filters: this.counts[l.id] || 0, updated: this.meta[l.id]?.at || 0, problem: this.meta[l.id]?.problem || null }));
  }
  async text(id) {
    try { return await fsp.readFile(path.join(this.dir, `${id}.txt`), 'utf8'); } catch { /* not downloaded yet */ }
    try { return zlib.gunzipSync(await fsp.readFile(path.join(SHIPPED, `${id}.txt.gz`))).toString(); } catch { return null; }
  }
  /** Download whatever is missing or old, then rebuild if anything changed. */
  async refresh({ force = false } = {}) {
    if (this.busy) { this.again = true; return; } this.busy = true; this.emit('change');
    try {
      const auto = this.settings.get('blocking.update');
      for (const l of this.lists().filter((x) => x.enabled)) {
        const m = this.meta[l.id]; const missing = (await this.text(l.id)) === null; const old = Date.now() - (m?.at || 0) > (l.hours ? l.hours * 36e5 : REFRESH) && Date.now() - (m?.tried || 0) > DAY / 8;
        if (!force && !missing && !(auto && old)) continue;
        if (missing && !force && Date.now() - (m?.tried || 0) < 60000) continue;
        const next = { ...m, tried: Date.now() };
        try {
          const res = await net.fetch(l.url, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(60000) }); if (!res.ok) throw new Error(`the server answered ${res.status}`);
          const body = await res.text(); if (body.length > MAX_LIST) throw new Error('the list is too large'); if (/^\s*<(!doctype|html)/i.test(body) || !body.trim()) throw new Error('that address isn’t a filter list');
          await fsp.writeFile(path.join(this.dir, `${l.id}.txt`), body); Object.assign(next, { at: Date.now(), problem: null, title: /^!\s*Title:\s*(.+)$/im.exec(body.slice(0, 4000))?.[1].trim().slice(0, 120) || m?.title });
        } catch (e) { next.problem = e.name === 'TimeoutError' ? 'the server took too long' : /^net::ERR_(CONN|NAME|INTERNET|ADDRESS|NETWORK|TUNNEL|PROXY)/.test(e.message) ? 'the server can’t be reached' : e.message.replace(/^net::/, ''); }
        this.meta[l.id] = next;
      }
      writeJson(path.join(this.dir, 'lists.json'), this.meta); await this.rebuild();
    } catch (e) { console.error('Filter update failed:', e.message); } finally { this.busy = false; this.emit('change'); if (this.again) { this.again = false; this.refresh(); } }
  }
  async rebuild() {
    const sources = []; for (const l of this.lists().filter((x) => x.enabled)) { const text = await this.text(l.id); if (text) sources.push({ id: l.id, kind: l.kind, text }); }
    if (this.settings.get('privacy.cleanLinks')) sources.push({ id: 'clean-links', kind: 'ad', text: CLEAN_LINKS }); if (this.settings.get('blocking.rules').trim()) sources.push({ id: 'mine', kind: 'ad', text: this.settings.get('blocking.rules') });
    const file = path.join(this.dir, 'engine.bin'); if (this.hash === identify(sources)) return;
    const resources = zlib.gunzipSync(await fsp.readFile(path.join(SHIPPED, 'resources.json.gz'))).toString();
    const bytes = await new Promise((done, fail) => { const w = new Worker(path.join(__dirname, 'compile.js'), { workerData: { job: 'compile', sources, resources } }); w.once('message', done); w.once('error', fail); });
    await fsp.writeFile(`${file}.tmp`, bytes); await fsp.rename(`${file}.tmp`, file); if (this.load(file)) this.emit('rebuilt');
  }
  close() { clearInterval(this.timer); }

  // ---- questions
  /** What the lists say about a request: null, or {kind} plus redirect or rewrite. */
  check(url, resourceType, page) {
    if (!this.engine) return null; const type = TYPE[resourceType] || resourceType;
    const r = this.engine.match(Request.fromRawDetails({ url, type, sourceUrl: page || url }));
    if (r.match) { const id = r.filter?.getId(); return { kind: this.threat.has(id) ? 'threat' : this.tracker.has(id) ? 'tracker' : 'ad', redirect: r.redirect ? `${stubScheme}://${this.token}/${encodeURIComponent(r.redirect.filename)}` : null, rule: r.filter?.toString() || '' }; }
    return r.rewrite?.url && r.rewrite.url !== url ? { rewrite: r.rewrite.url } : null;
  }
  /** Serve stand-ins: empty versions of common ad scripts, so pages that wait for them keep working. */
  serve(ses) {
    ses.protocol.handle(stubScheme, (request) => {
      const u = new URL(request.url); let r = null; if (u.host === this.token) { try { r = this.engine.resources.getResource(decodeURIComponent(u.pathname.slice(1))); } catch { /* unknown name */ } }
      const m = r && /^data:([^,]*?)(;base64)?,(.*)$/s.exec(r.dataUrl); if (!m) return new Response(null, { status: 404 });
      return new Response(m[2] ? Buffer.from(m[3], 'base64') : decodeURIComponent(m[3]), { headers: { 'content-type': m[1] || 'text/plain', 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
    });
  }
  csp(url, resourceType) { return this.engine?.getCSPDirectives(Request.fromRawDetails({ url, type: TYPE[resourceType] || resourceType, sourceUrl: url })); }
  /** Styles that hide leftovers, and small scripts that defuse adverts built into a page. */
  page(url) {
    if (!this.engine) return null; const { hostname } = new URL(url);
    const r = this.engine.getCosmeticsFilters({ url, hostname, domain: getDomain(url) || '', getBaseRules: true, getInjectionRules: true, getExtendedRules: false, getRulesFromDOM: false, getRulesFromHostname: true }); return { css: r.styles, scripts: r.scripts };
  }
  dom(url, { classes, ids, hrefs }) {
    if (!this.engine) return ''; const { hostname } = new URL(url);
    return this.engine.getCosmeticsFilters({ url, hostname, domain: getDomain(url) || '', classes, ids, hrefs, getBaseRules: false, getInjectionRules: false, getExtendedRules: false, getRulesFromDOM: true, getRulesFromHostname: false }).styles;
  }
}
const customId = (url) => `custom-${crypto.createHash('sha1').update(url).digest('hex').slice(0, 16)}`;
/** Lines of the user's own rules that can't be understood. */
function badRules(text) { return text.split(/\r?\n/).map((s, i) => ({ s: s.trim(), n: i + 1 })).filter(({ s }) => s && !/^(!|#\s|#$|\[)/.test(s)).filter(({ s }) => { try { return !parseFilter(s); } catch { return true; } }).map(({ s, n }) => ({ line: n, text: s.slice(0, 120) })); }
module.exports = { Blocker, badRules, customId };
