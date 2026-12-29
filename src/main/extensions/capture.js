'use strict';
// Lets an extension hear or record a tab. It's given a ticket, good once and for 30 seconds. The extension page that
// uses it gets a stream from the engine that no other page can open.
const { randomBytes } = require('node:crypto'); const { webContents } = require('electron');
// Runs in an extension's hidden ("offscreen") page, which the engine gives no preload script. Its requests for a tab
// wait in a list that the browser collects from.
const HELPER = `(()=>{const K=Symbol.for('browser.tab-capture');if(globalThis[K])return;const waiting=new Map();const queue=[];let wake=null,n=0;
Object.defineProperty(globalThis,K,{value:{next:()=>new Promise((r)=>{if(queue.length)r(queue.shift());else wake=r}),answer:(k,ok,v)=>{const w=waiting.get(k);waiting.delete(k);if(w)ok?w[0](v):w[1](new Error(v))}}});
const M=MediaDevices.prototype,real=M.getUserMedia,isTab=(k)=>k?.mandatory?.chromeMediaSource==='tab';const swap=(id)=>new Promise((a,b)=>{const k=++n;waiting.set(k,[a,b]);const q=[k,String(id)];if(wake){const w=wake;wake=null;w(q)}else queue.push(q)});
const open=async(d,c)=>{const own=await swap((isTab(c.audio)?c.audio:c.video).mandatory.chromeMediaSourceId);const o={...c};for(const k of ['audio','video'])if(isTab(c[k]))o[k]={...c[k],mandatory:{...c[k].mandatory,chromeMediaSourceId:own}};return real.call(d,o)};
M.getUserMedia=function getUserMedia(c){return isTab(c?.audio)||isTab(c?.video)?open(this,c):real.call(this,c)};
const N=Navigator.prototype,was=N.webkitGetUserMedia;if(was)N.webkitGetUserMedia=function(c,ok,no){if(isTab(c?.audio)||isTab(c?.video))open(navigator.mediaDevices,c).then(ok,no);else was.call(this,c,ok,no)}})()`;

class Capture {
  constructor(extensions) { this.x = extensions; this.tickets = new Map(); this.passes = new Map(); this.live = new Map(); this.fitted = new WeakMap(); }
  hidden(id) { return webContents.getAllWebContents().filter((c) => c.getType() === 'remote' && c.session === this.x.profile.session && c.getURL().startsWith(`chrome-extension://${id}/`)); }
  /** Called once an extension has opened its hidden page, before it's told that the page is ready. */
  async fit(id) { for (const wc of this.hidden(id)) { const f = wc.mainFrame; if (this.fitted.get(wc) === f) continue; await f.executeJavaScript(HELPER); this.fitted.set(wc, f); this.serve(id, wc, f); } }
  async serve(id, wc, frame) {
    const K = "globalThis[Symbol.for('browser.tab-capture')]";
    try { for (;;) { const [k, ticket] = await frame.executeJavaScript(`${K}.next()`); let ok = true, v; try { v = this.redeem({ id, frame, wc }, ticket); } catch (e) { ok = false; v = e.message; } await frame.executeJavaScript(`${K}.answer(${Number(k)},${ok},${JSON.stringify(v)})`); } } catch { /* the page has gone */ }
  }
  ticket(ext, tab) { for (const [k, v] of this.tickets) if (v.until < Date.now()) this.tickets.delete(k); const id = randomBytes(18).toString('base64url'); this.tickets.set(id, { ext, tab, until: Date.now() + 30000 }); return id; }
  redeem(c, id) {
    const t = this.tickets.get(id); this.tickets.delete(id); if (!t || t.ext !== c.id || t.until < Date.now() || !c.frame) throw new Error('Error starting tab capture');
    const to = c.wc || webContents.fromFrame(c.frame); if (!to || !t.tab.wc || t.tab.wc.isDestroyed() || c.frame !== to.mainFrame) throw new Error('Error starting tab capture');
    this.passes.set(`${t.tab.wc.id} chrome-extension://${c.id}`, Date.now() + 5000); if (!this.live.has(c.id)) this.live.set(c.id, new Map()); const mine = this.live.get(c.id); mine.set(t.tab.id, { tab: t.tab, to }); to.once('destroyed', () => { if (mine.get(t.tab.id)?.to === to) mine.delete(t.tab.id); });
    return t.tab.wc.getMediaSourceId(to);
  }
  /** Asked by the permission handler, which hears of the tab that's captured and who wants it. */
  allows(wc, who) { const k = `${wc?.id} ${String(who).replace(/\/$/, '')}`; const ok = (this.passes.get(k) || 0) > Date.now(); this.passes.delete(k); return ok; }
  list(ext) { return [...(this.live.get(ext)?.values() || [])].filter((l) => l.tab.wc?.isBeingCaptured()).map((l) => ({ tabId: this.x.api.tabId(l.tab), status: 'active', fullscreen: false })); }
}
module.exports = { Capture };
