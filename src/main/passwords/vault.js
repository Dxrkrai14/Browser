'use strict';
// Saved logins, in one encrypted file. A random 256-bit key encrypts everything, addresses and user names
// included. That key is wrapped by the operating system for this Windows account (DPAPI) and, if the person
// sets a master password, by a key derived from it first. Without the master password the file is then useless
// even to other programs running as the same person.
const crypto = require('node:crypto'); const fs = require('node:fs'); const { EventEmitter } = require('node:events'); const { promisify } = require('node:util');
const { siteOf } = require('../privacy/site-rules'); const scrypt = promisify(crypto.scrypt);
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

function seal(key, data, about) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(about)); const body = Buffer.concat([c.update(data), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64'); }
function open(key, text, about) { const b = Buffer.from(text, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAAD(Buffer.from(about)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]); }
const stretch = (password, salt) => scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64'), 32, COST);

const originOf = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; } };
const text = (v, max) => { if (typeof v !== 'string' || v.length > max) throw new Error('That’s too long to save'); return v; };

class Vault extends EventEmitter {
  /** @param safe Electron's safeStorage, or a stand-in for tests */
  constructor(file, safe) { super(); this.file = file; this.safe = safe; this.key = null; this.entries = null; this.head = null; this.state = 'empty'; this.start(); }
  /** 'empty' nothing saved yet, 'open', 'locked' needs the master password, 'broken' can't be read on this account. */
  start() {
    let raw; try { raw = fs.readFileSync(this.file, 'utf8'); } catch (e) { this.state = e.code === 'ENOENT' ? 'empty' : 'broken'; return; }
    try {
      this.head = JSON.parse(raw); if (this.head.v !== 1) throw new Error('unknown version'); const key = Buffer.from(this.safe.decryptString(Buffer.from(this.head.key, 'base64')), 'base64');
      if (this.head.master) { this.wrapped = key; this.state = 'locked'; } else { this.key = key; this.read(); }
    } catch (e) { console.error('Saved passwords can’t be read:', e.message); this.key = null; this.state = 'broken'; }
  }
  get hasMaster() { return !!this.head?.master; }
  read() { this.entries = JSON.parse(open(this.key, this.head.data, 'entries').toString()); this.state = 'open'; }
  need() { if (this.state === 'empty') this.create(); if (this.state === 'locked') throw new Error('Unlock your passwords first'); if (this.state !== 'open') throw new Error('Saved passwords can’t be read on this Windows account'); }
  create() { if (!this.safe.isEncryptionAvailable()) throw new Error('This computer can’t protect saved passwords'); this.key = crypto.randomBytes(32); this.head = { v: 1, key: this.wrap(this.key) }; this.entries = []; this.state = 'open'; }
  wrap(bytes) { return this.safe.encryptString(bytes.toString('base64')).toString('base64'); }
  write() { this.head.data = seal(this.key, JSON.stringify(this.entries), 'entries'); const tmp = `${this.file}.tmp`; const fd = fs.openSync(tmp, 'w', 0o600); try { fs.writeSync(fd, JSON.stringify(this.head)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(tmp, this.file); this.emit('change'); }

  // ---- master password
  async unlock(password) {
    if (this.state !== 'locked') return true; const k = await stretch(text(password, 1000), this.head.master); if (this.state !== 'locked') return true;
    try { this.key = open(k, this.wrapped.toString('base64'), 'key'); } catch { return false; } this.read(); this.emit('change'); return true;
  }
  lock() { if (this.state !== 'open' || !this.hasMaster) return; this.key.fill(0); this.key = null; this.entries = null; this.wrapped = Buffer.from(this.safe.decryptString(Buffer.from(this.head.key, 'base64')), 'base64'); this.state = 'locked'; this.emit('change'); }
  /** Set, change or (with an empty password) remove the master password. The current one is always checked first. */
  async setMaster(current, next) {
    this.need(); if (this.hasMaster) { const k = await stretch(text(current, 1000), this.head.master); try { open(k, Buffer.from(this.safe.decryptString(Buffer.from(this.head.key, 'base64')), 'base64').toString('base64'), 'key'); } catch { throw new Error('The current master password is wrong'); } }
    const head = { ...this.head }; if (next) { if (next.length < 10) throw new Error('Use at least 10 characters'); head.master = crypto.randomBytes(16).toString('base64'); head.key = this.wrap(Buffer.from(seal(await stretch(text(next, 1000), head.master), this.key, 'key'), 'base64')); } else { delete head.master; head.key = this.wrap(this.key); }
    this.head = head; this.write();
  }
  /** Put an unreadable file aside, never deleting it, and begin again. */
  startAfresh() { if (this.state !== 'broken') return; fs.renameSync(this.file, `${this.file}.unreadable-${Date.now()}`); this.head = null; this.state = 'empty'; this.emit('change'); }

  // ---- entries
  list() { this.need(); return this.entries; }
  get(id) { return this.list().find((e) => e.id === id) || null; }
  /** Logins that may be offered on a page. The exact address first, then others on the same site; an encrypted login is never offered to an unencrypted page. */
  match(url) {
    if (this.state !== 'open') return []; const origin = originOf(url); if (!origin) return []; const site = siteOf(url); const secure = origin.startsWith('https:'); const named = /[a-z]/i.test(site) && site.includes('.');
    return this.entries.filter((e) => e.origin === origin || (secure && named && e.origin.startsWith('https:') && siteOf(e.origin) === site)).map((e) => ({ ...e, exact: e.origin === origin })).sort((a, b) => b.exact - a.exact || b.used - a.used);
  }
  _clean({ url, username = '', password, note = '' }) { const origin = originOf(url); if (!origin) throw new Error('Enter a web address, such as https://example.com'); if (!password) throw new Error('Enter a password'); return { origin, username: text(username, 500).trim(), password: text(password, 2000), note: text(note, 5000) }; }
  /** Add a login, or change the password of the one with the same address and user name. */
  save(login, now = Date.now()) {
    this.need(); const e = this._clean(login); const old = this.entries.find((x) => x.origin === e.origin && x.username === e.username);
    if (old) { if (old.password !== e.password) old.changed = now; Object.assign(old, { password: e.password, note: login.note === undefined ? old.note : e.note, used: now }); } else this.entries.push({ id: crypto.randomUUID(), ...e, created: now, changed: now, used: now });
    this.write(); return old || this.entries.at(-1);
  }
  update(id, login) { const e = this.get(id); if (!e) throw new Error('That login no longer exists'); const n = this._clean({ url: e.origin, ...login }); if (this.entries.some((x) => x.id !== id && x.origin === n.origin && x.username === n.username)) throw new Error('You already have a login with that address and user name'); if (n.password !== e.password) e.changed = Date.now(); Object.assign(e, n); this.write(); }
  touch(id) { const e = this.state === 'open' && this.get(id); if (e && Date.now() - e.used > 60000) { e.used = Date.now(); this.write(); } }
  remove(id) { this.need(); this.entries = this.entries.filter((e) => e.id !== id); this.write(); }
  /** Add many at once. Exact repeats are skipped; where only the password differs, the one already here wins and the other is counted as a conflict. */
  importAll(rows) {
    this.need(); const r = { added: 0, same: 0, different: 0, skipped: 0 }; const at = Date.now(); const have = new Map(this.entries.map((e) => [`${e.origin}\0${e.username}`, e]));
    for (const row of rows) { let e; try { e = this._clean(row); } catch { r.skipped++; continue; } const old = have.get(`${e.origin}\0${e.username}`); if (old) { r[old.password === e.password ? 'same' : 'different']++; continue; } const n = { id: crypto.randomUUID(), ...e, created: at, changed: at, used: 0 }; this.entries.push(n); have.set(`${e.origin}\0${e.username}`, n); r.added++; }
    if (r.added) this.write(); return r;
  }
  /** What's worth changing. Worked out here, on this computer. */
  health() { const by = new Map(); for (const e of this.list()) by.set(e.password, (by.get(e.password) || new Set()).add(siteOf(e.origin) || e.origin)); return new Map(this.entries.map((e) => [e.id, { reused: by.get(e.password).size > 1, weak: weak(e.password) }])); }
}
function weak(p) { if (p.length < 8) return true; const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length; return (p.length < 12 && kinds < 3) || new Set(p).size < 5 || /^(password|qwerty|letmein|welcome|admin|iloveyou|123456|abc123)/i.test(p); }

/** Letters, digits and symbols, leaving out ones that look alike. Every kind is present, as many sites insist. */
function generate(length = 20, symbols = true) {
  const sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', ...(symbols ? ['!#%*+-=?@_'] : [])]; const all = sets.join(''); const n = Math.max(8, Math.min(100, length | 0));
  const out = sets.map((s) => s[crypto.randomInt(s.length)]); while (out.length < n) out.push(all[crypto.randomInt(all.length)]); for (let i = out.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; } return out.join('');
}
module.exports = { Vault, generate, weak, originOf };
