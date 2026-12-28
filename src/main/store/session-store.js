'use strict';
const fs = require('node:fs');
const { readJson, writeJson } = require('./json-file');
const { scheme, oldScheme } = require('../../shared/brand');
// Open windows and tabs, so they survive a restart or crash.
class SessionStore {
  constructor(file) {
    this.file = file;
    const saved = readJson(file, null, (key, value) => (key === 'url' && typeof value === 'string' && value.startsWith(`${oldScheme}://`) ? scheme + value.slice(oldScheme.length) : value));
    this.previous = saved && Array.isArray(saved.windows) ? saved.windows.filter((w) => Array.isArray(w.tabs) && w.tabs.length) : [];
    this.timer = null;
    // Left by an update that asked to reopen the tabs, once.
    this.flag = `${file}.return`; this.returning = fs.existsSync(this.flag); if (this.returning) try { fs.unlinkSync(this.flag); } catch { /* harmless */ }
  }
  markReturn() { try { fs.writeFileSync(this.flag, ''); } catch { /* tabs can still be restored from the menu */ } }
  saveSoon(snapshot) {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.saveNow(snapshot()); }, 1000);
  }
  saveNow(windows) {
    clearTimeout(this.timer); this.timer = null;
    try { writeJson(this.file, { version: 1, windows }); } catch (e) { console.error('Could not save open tabs:', e.message); }
  }
}
module.exports = { SessionStore };
