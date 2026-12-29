'use strict';
// Every request a website makes passes through here once. The engine allows a single listener per
// session, so blocking, cookies, HTTPS and privacy headers are all decided in this one place.
const { scheme } = require('../../shared/brand'); const { siteOf } = require('./site-rules'); const { isPrivateHost } = require('../address');
const { wantsTruth, trueUserAgent } = require('./identity');
const WEB = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };

class Guard {
  /** @param tabOf (webContentsId) => Tab */
  constructor({ session, settings, blocker, rules, stats, tabOf }) {
    Object.assign(this, { session, settings, blocker, rules, stats, tabOf }); this.http = new Set(); // hosts allowed to stay unencrypted until exit
    this.read(); this.onSetting = () => this.read(); settings.on('change', this.onSetting);
    session.webRequest.onBeforeRequest(WEB, (d, done) => done(this.safely(() => { const own = this.before(d); return own.cancel || own.redirectURL ? own : this.extra?.before(d, this.pageOf(d)) || own; }, {}))); // `extra`: extensions' rules, after the browser's own
    session.webRequest.onBeforeSendHeaders(WEB, (d, done) => done(this.safely(() => this.sending(d), {})));
    session.webRequest.onHeadersReceived(WEB, (d, done) => done(this.safely(() => this.received(d), {})));
  }
  close() { this.settings.off('change', this.onSetting); }
  read() { const g = (k) => this.settings.get(k); this.on = g('blocking.on'); this.hide = g('blocking.hide'); this.cookies = g('privacy.cookies'); this.gpc = g('privacy.gpc'); this.https = g('security.https'); this.finger = g('privacy.fingerprint'); }
  // A mistake here must never stop the web from working.
  safely(fn, otherwise) { try { return fn(); } catch (e) { console.error('Request guard:', e); return otherwise; } }

  /** The address of the page a request belongs to. */
  pageOf(d) {
    if (d.resourceType === 'mainFrame') return d.url;
    try { const top = d.frame?.top?.url; if (/^https?:/.test(top || '')) return top; } catch { /* the frame has gone */ }
    const t = this.tabOf(d.webContentsId); const u = t?.wc && !t.wc.isDestroyed() ? t.wc.getURL() : ''; return /^https?:/.test(u) ? u : d.referrer || '';
  }
  blocks(site) { return this.on && this.rules.get(site, 'blocking') !== 'off'; }
  strips(d) { if (this.cookies !== 'third' || d.resourceType === 'mainFrame') return false; if (d.resourceType === 'image' && this.tabOf(d.webContentsId)?.wc?.getURL().startsWith(`${scheme}:`)) return true; /* pictures in reader view */ const site = siteOf(this.pageOf(d)); return !!site && siteOf(d.url) !== site && this.rules.get(site, 'cookies') !== 'allow'; }

  before(d) {
    const main = d.resourceType === 'mainFrame'; const tab = this.tabOf(d.webContentsId);
    if (main && tab) { tab.shield = { count: 0, hosts: new Map() }; const answer = this.encrypt(d, tab); if (answer) return answer; }
    const page = this.pageOf(d); const site = siteOf(page); const host = new URL(d.url).hostname;
    if (main && tab?.allowedThreat === host) return {};
    if (!this.blocks(site)) return {};
    const r = this.blocker.check(d.url, d.resourceType, page); if (!r) return {};
    if (r.rewrite) return d.method === 'GET' ? { redirectURL: r.rewrite } : {};
    // Lists describe what other sites load. Only the harmful-site lists may stop a page someone chose to open.
    if (main) { if (r.kind !== 'threat') return {}; if (tab) tab.threat = { host, url: d.url }; this.count(tab, '', host, r.kind, d.resourceType); return { cancel: true }; }
    this.count(tab, site, host, r.kind, d.resourceType); return r.redirect ? { redirectURL: r.redirect } : { cancel: true };
  }
  count(tab, site, host, kind, type) {
    this.stats.add(site, host, kind, type);
    if (tab?.shield) { tab.shield.count++; tab.shield.hosts.set(host, (tab.shield.hosts.get(host) || 0) + 1); tab.window?.changed(); }
  }

  /** Move http:// pages to https://. When a site can't do it, tab.js decides what happens next. */
  encrypt(d, tab) {
    const u = new URL(d.url); if (u.protocol === 'https:') return null;
    if (this.https === 'off' || u.protocol !== 'http:' || isPrivateHost(u.hostname) || !u.hostname.includes('.') || this.http.has(u.host)) { tab.upgrade = null; return null; }
    if (tab.upgrade?.host === u.host && tab.upgrade.id === d.id) { // the site sent us straight back to http
      if (this.https === 'only') { tab.needsHttp = { host: u.host, url: d.url }; return { cancel: true }; } this.http.add(u.host); tab.upgrade = null; return null;
    }
    tab.upgrade = { host: u.host, id: d.id, url: d.url }; tab.upgradeStarted(); u.protocol = 'https:'; if (u.port === '80') u.port = ''; return { redirectURL: u.href };
  }

  /** The user agent for a page, by its top-level address. */
  agentFor(url) { return wantsTruth(url) ? trueUserAgent() : this.session.getUserAgent(); }
  sending(d) {
    const h = d.requestHeaders; const page = this.pageOf(d);
    if (page) { const truth = wantsTruth(page); const k = Object.keys(h).find((x) => x.toLowerCase() === 'user-agent') || 'User-Agent'; if (truth) h[k] = trueUserAgent(); else if (h[k] === trueUserAgent()) h[k] = this.session.getUserAgent(); } if (this.gpc) h['Sec-GPC'] = '1';
    if (this.strips(d)) for (const k of Object.keys(h)) if (k.toLowerCase() === 'cookie') delete h[k];
    this.extra?.headers(d, page, 'requestHeaders', h); return { requestHeaders: h };
  }
  received(d) {
    let h = d.responseHeaders; let changed = false;
    if (h && this.strips(d)) for (const k of Object.keys(h)) if (k.toLowerCase() === 'set-cookie') { delete h[k]; changed = true; }
    if (h && ['mainFrame', 'subFrame'].includes(d.resourceType) && this.blocks(siteOf(this.pageOf(d)))) { const csp = this.blocker.csp(d.url, d.resourceType); if (csp) { const k = Object.keys(h).find((x) => x.toLowerCase() === 'content-security-policy') || 'Content-Security-Policy'; h[k] = [...(h[k] || []), csp]; changed = true; } }
    if (h && this.extra?.headers(d, this.pageOf(d), 'responseHeaders', h)) changed = true;
    return changed ? { responseHeaders: h } : {};
  }

  /** What to add to a page or frame as it starts. Called by the preload script, answered from what the engine says the frame is. */
  pageStart(frameUrl, topUrl, isTop, agent) {
    const site = siteOf(topUrl); const out = { css: '', scripts: [], watch: false };
    // Rare: the engine still holds the previous page's user agent. Show scripts the one that was really sent.
    const right = this.agentFor(topUrl); if (agent && agent !== right) out.scripts.push(`for(const [k,v] of [['userAgent',${JSON.stringify(right)}],['appVersion',${JSON.stringify(right.replace(/^Mozilla\//, ''))}]])Object.defineProperty(Navigator.prototype,k,{get:()=>v,configurable:true,enumerable:true})`);
    if (this.gpc) out.scripts.push('try{Object.defineProperty(Navigator.prototype,"globalPrivacyControl",{get:()=>true,configurable:true,enumerable:true})}catch{}');
    if (this.finger) out.scripts.push(require('./fingerprint').script(siteOf(frameUrl)));
    if (!isTop && siteOf(frameUrl) !== site && this.cookies === 'third' && this.rules.get(site, 'cookies') !== 'allow') out.scripts.push('try{Object.defineProperty(Document.prototype,"cookie",{get:()=>"",set:()=>{},configurable:true})}catch{}');
    if (this.blocks(site)) { const p = this.blocker.page(frameUrl); if (p) { out.scripts.push(...p.scripts); if (this.hide) { out.css = p.css; out.watch = true; } } }
    return out;
  }
  pageDom(frameUrl, topUrl, found) {
    if (!this.hide || !this.blocks(siteOf(topUrl))) return ''; const clean = (a) => (Array.isArray(a) ? a.slice(0, 3000).filter((x) => typeof x === 'string' && x.length < 500) : []);
    return this.blocker.dom(frameUrl, { classes: clean(found?.classes), ids: clean(found?.ids), hrefs: clean(found?.hrefs) });
  }
}
module.exports = { Guard };
