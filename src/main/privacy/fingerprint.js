'use strict';
const crypto = require('node:crypto'); const SECRET = crypto.randomBytes(16); // new every start, so a site can't link two sessions

/** Runs in the page before its own scripts. Makes common measurements less distinctive; it does not make anyone anonymous. */
function protect(seed) {
  const own = (o, k, get) => { try { Object.defineProperty(o, k, { get, configurable: true, enumerable: true }); } catch { /* fixed by the page */ } };
  own(Navigator.prototype, 'hardwareConcurrency', () => 8); if ('deviceMemory' in Navigator.prototype) own(Navigator.prototype, 'deviceMemory', () => 8);
  if (Navigator.prototype.getBattery) try { delete Navigator.prototype.getBattery; } catch { /* ignore */ }
  const noisy = (data) => { let x = seed; for (let i = 0, n = Math.min(64, data.length >> 4); i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; const p = (x % (data.length >> 2)) * 4 + (x >>> 8) % 3; data[p] ^= 1; } };
  const wrap = (proto, name, make) => { const real = proto?.[name]; if (!real) return; const f = make(real); Object.defineProperty(f, 'name', { value: name }); try { Object.defineProperty(proto, name, { value: f, configurable: true, writable: true }); } catch { /* ignore */ } };
  const read = CanvasRenderingContext2D.prototype.getImageData, put = CanvasRenderingContext2D.prototype.putImageData, draw = CanvasRenderingContext2D.prototype.drawImage;
  wrap(CanvasRenderingContext2D.prototype, 'getImageData', (real) => function getImageData(...a) { const d = real.apply(this, a); noisy(d.data); return d; });
  const copy = (c) => { if (!c.width || !c.height || c.width * c.height > 4e6) return c; const n = document.createElement('canvas'); n.width = c.width; n.height = c.height; const g = n.getContext('2d'); draw.call(g, c, 0, 0); const d = read.call(g, 0, 0, n.width, n.height); noisy(d.data); put.call(g, d, 0, 0); return n; };
  for (const m of ['toDataURL', 'toBlob']) wrap(HTMLCanvasElement.prototype, m, (real) => function toData(...a) { let c = this; try { c = copy(this); } catch { /* cross-origin canvas: the real call reports it */ } return real.apply(c, a); });
  for (const G of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) if (G) wrap(G.prototype, 'getParameter', (real) => function getParameter(p) { return p === 37445 ? 'Google Inc.' : p === 37446 ? 'ANGLE (Generic GPU)' : real.call(this, p); });
  wrap(globalThis.AudioBuffer?.prototype, 'getChannelData', (real) => { const done = new WeakSet(); return function getChannelData(...a) { const d = real.apply(this, a); if (!done.has(d)) { done.add(d); for (let i = seed % 97; i < d.length; i += 997) d[i] += 1e-7; } return d; }; });
}
const script = (site) => `(${protect})(${crypto.createHmac('sha256', SECRET).update(site).digest().readUInt32LE(0) || 1})`;
module.exports = { script };
