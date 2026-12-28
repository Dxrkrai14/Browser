'use strict';
const { EventEmitter } = require('node:events');
const HOUR = 36e5; const FIRST = 45000; // never compete with startup

/**
 * New versions come from this project's GitHub releases, over HTTPS, and must match the checksum
 * published with them. They are downloaded quietly and installed when the browser is next closed, or
 * straight away if the person asks. Nothing about the person or their browsing is sent.
 */
class Updater extends EventEmitter {
  /** @param make creates the electron-updater object; null where updating isn't possible (running from source). */
  constructor(settings, make) {
    super(); this.settings = settings; this.make = make; this.engine = null; this.state = { status: make ? 'idle' : 'unavailable', version: '', percent: 0, problem: '', checkedAt: 0 };
    if (!make) return;
    this.timers = [setTimeout(() => this.auto(), FIRST), setInterval(() => this.auto(), 6 * HOUR)]; for (const t of this.timers) t.unref?.();
  }
  set(change) { Object.assign(this.state, change); this.emit('change', this.state); }
  auto() { if (this.settings.get('updates.auto')) return this.check(); return null; }
  start() {
    const e = this.make(); e.autoDownload = true; e.autoInstallOnAppQuit = true; e.allowDowngrade = false; e.allowPrerelease = false; e.disableWebInstaller = true; e.logger = { info() {}, debug() {}, warn() {}, error: (m) => console.error('Updater:', String(m).split('\n')[0]) };
    e.on('update-available', (i) => this.set({ status: 'downloading', version: i.version, percent: 0 }));
    e.on('update-not-available', () => this.set({ status: 'current', checkedAt: Date.now() }));
    e.on('download-progress', (p) => { const percent = Math.floor(p.percent); if (percent !== this.state.percent) this.set({ percent }); });
    e.on('update-downloaded', (i) => this.set({ status: 'ready', version: i.version, checkedAt: Date.now() }));
    e.on('error', (err) => this.set({ status: 'failed', problem: explain(err) }));
    return e;
  }
  async check() {
    if (!this.make || ['checking', 'downloading', 'ready'].includes(this.state.status)) return;
    this.set({ status: 'checking', problem: '' });
    try { this.engine ||= this.start(); await this.engine.checkForUpdates(); } catch (err) { this.set({ status: 'failed', problem: explain(err) }); }
  }
  /** Install now and reopen. The installer waits for the browser to finish closing. */
  install() { if (this.state.status === 'ready') this.engine.quitAndInstall(true, true); }
  /** The installer closes every running copy, so it must not start while another profile is open. */
  allowOnQuit(yes) { if (this.engine) this.engine.autoInstallOnAppQuit = yes; }
  close() { for (const t of this.timers || []) clearTimeout(t); }
}
function explain(err) {
  const m = String(err?.message || err);
  if (/ERR_(INTERNET|NAME|CONN|ADDRESS|NETWORK|TIMED)|ENOTFOUND|ECONN|ETIMEDOUT/.test(m)) return 'GitHub couldn’t be reached. It will try again later.';
  if (/sha512|checksum/i.test(m)) return 'The download was damaged or altered, so it was thrown away.';
  if (/404|No published versions|latest\.yml/i.test(m)) return 'No published version was found.';
  const line = m.split('\n')[0].slice(0, 160); console.error('Updater:', line); return `Something went wrong. It will try again later. (${line})`;
}
/** The real one: Windows, installed copies only. */
function windowsUpdater({ app }) { return process.platform === 'win32' && app.isPackaged ? () => { const { NsisUpdater } = require('electron-updater'); return new NsisUpdater(); } : null; }
module.exports = { Updater, windowsUpdater };
