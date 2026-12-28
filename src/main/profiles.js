'use strict';
// Each profile is a separate copy of the browser with its own data folder: its own cookies, history,
// bookmarks, passwords, settings and windows. Nothing is shared, so nothing can leak between them.
const fs = require('node:fs'); const path = require('node:path'); const { spawn } = require('node:child_process');
const { readJson, writeJson } = require('./store/json-file');
const COLORS = ['#3B6FD4', '#2E8B57', '#B5542D', '#8A4FBF', '#C23B6B', '#2B8A9E', '#8A7420', '#5C6670'];
const MAIN = 'main'; const ID = /^[a-z0-9]{1,24}$/;

/** Which profile a command line asks for. Anything malformed means the main one. */
function profileFromArgs(args) { const a = args.find((x) => x.startsWith('--profile=')); const id = a ? a.slice(10) : MAIN; return ID.test(id) ? id : MAIN; }
const folderOf = (base, id) => (id === MAIN ? base : path.join(base, 'Others', id));
/** The folder to use, or null when that profile doesn't exist. */
function profileFolder(base, id) { return id === MAIN || readJson(path.join(base, 'profiles.json'), { list: [] }).list?.some((p) => p.id === id) ? folderOf(base, id) : null; }

class Profiles {
  constructor(app, { base = app.profileBase, id = app.profileId || MAIN, launch = null } = {}) {
    this.app = app; this.base = base; this.id = id; this.file = path.join(base, 'profiles.json'); this.launch = launch; this.read(); this.pid = path.join(folderOf(base, id), 'running.pid');
    try { fs.writeFileSync(this.pid, String(process.pid)); } catch { /* only used to spot other running profiles */ }
  }
  /** Read afresh every time it matters: another profile may have changed it. */
  read() {
    const saved = readJson(this.file, null); const list = Array.isArray(saved?.list) ? saved.list.filter((p) => p && (p.id === MAIN || ID.test(p.id)) && typeof p.name === 'string') : [];
    if (!list.some((p) => p.id === MAIN)) list.unshift({ id: MAIN, name: 'Main', color: COLORS[0] }); this.list = list; return list;
  }
  write() { writeJson(this.file, { list: this.list }); }
  get current() { return this.list.find((p) => p.id === this.id) || this.list[0]; }
  badge() { return this.list.length > 1 ? { name: this.current.name, color: this.current.color } : null; }
  running(id) { if (id === this.id) return true; try { process.kill(Number(fs.readFileSync(path.join(folderOf(this.base, id), 'running.pid'), 'utf8')), 0); return true; } catch (e) { return e.code === 'EPERM'; } }
  othersRunning() { return this.read().some((p) => p.id !== this.id && this.running(p.id)); }
  view() { return this.read().map((p) => ({ ...p, current: p.id === this.id, running: this.running(p.id), main: p.id === MAIN })); }

  check(name, id) { const n = String(name).trim().slice(0, 40); if (!n) throw new Error('Give the profile a name'); if (this.list.some((p) => p.id !== id && p.name.toLowerCase() === n.toLowerCase())) throw new Error('Another profile already has that name'); return n; }
  create(name) { this.read(); if (this.list.length >= 20) throw new Error('That’s the most profiles you can have'); const n = this.check(name); const id = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); fs.mkdirSync(folderOf(this.base, id), { recursive: true }); this.list.push({ id, name: n, color: COLORS[this.list.length % COLORS.length] }); this.write(); return id; }
  update(id, { name, color }) { this.read(); const p = this.list.find((x) => x.id === id); if (!p) throw new Error('That profile no longer exists'); if (name !== undefined) p.name = this.check(name, id); if (color !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('That isn’t a colour'); p.color = color; } this.write(); }
  remove(id) {
    this.read(); if (id === MAIN) throw new Error('The main profile can’t be deleted'); if (!this.list.some((p) => p.id === id)) return; if (this.running(id)) throw new Error('Close that profile’s windows first');
    fs.rmSync(folderOf(this.base, id), { recursive: true, force: true, maxRetries: 3 }); this.list = this.list.filter((p) => p.id !== id); this.write();
  }
  open(id) {
    if (!this.read().some((p) => p.id === id)) throw new Error('That profile no longer exists'); const args = [...(this.app.isPackaged ? [] : [this.app.getAppPath()]), ...(id === MAIN ? [] : [`--profile=${id}`])];
    if (this.launch) { this.launch(args); return; } spawn(process.execPath, args, { detached: true, stdio: 'ignore' }).on('error', (e) => console.error('Profile not opened:', e.message)).unref();
  }
  close() { try { fs.unlinkSync(this.pid); } catch { /* already gone */ } }

  menu(window) {
    const b = window.browser; const others = this.read().filter((p) => p.id !== this.id);
    return [{ label: others.length ? `Profile: ${this.current.name}` : 'Profiles', submenu: [...others.map((p) => ({ label: `Open ${p.name.replace(/&/g, '&&')}`, click: () => this.open(p.id) })), ...(others.length ? [{ type: 'separator' }] : []), { label: 'Manage profiles', click: () => b.openInternal(window, 'settings', '#profiles') }] }];
  }
}
module.exports = { Profiles, profileFromArgs, profileFolder, MAIN };
