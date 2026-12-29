'use strict';
const { EventEmitter } = require('node:events');
const { app, dialog, shell, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { KINDS, kindOf } = require('../shared/file-kinds');

// File types that run code when opened. Opening one always asks first.
const RISKY = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|vbs|vbe|js|jse|wsf|hta|jar|reg|lnk|url|cpl|dll|iso|img|vhd|vhdx|appinstaller|sh|run|deb|rpm|appimage|desktop)$/i;

class Downloads extends EventEmitter {
  constructor(profile) {
    super();
    this.profile = profile; this.db = profile.db; this.live = new Map(); this.expected = new Map(); /* files an extension asked for */ this.unseen = false;
    this.db.prepare("UPDATE downloads SET state='interrupted' WHERE state IN ('active','paused')").run();
    profile.session.on('will-download', (_e, item, wc) => this.start(item, wc));
  }
  folder() { const f = this.profile.settings.get('downloads.folder'); return f && fs.existsSync(f) ? f : app.getPath('downloads'); }
  /** Where a type of file goes: a folder chosen for it, a folder named after it, or the usual one. */
  folderFor(kind) { const own = this.profile.settings.get('downloads.folders')[kind]; if (own && fs.existsSync(own)) return own; return this.profile.settings.get('downloads.sort') && kind !== 'other' ? path.join(this.folder(), KINDS[kind][0]) : this.folder(); }
  freePath(name, type) {
    const safe = path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/[. ]+$/, '') || 'download';
    const { name: base, ext } = path.parse(safe); const folder = this.folderFor(kindOf(safe, type)); const taken = new Set([...this.live.values()].map((d) => d.path));
    for (let i = 0; ; i++) {
      const p = path.join(folder, i ? `${base} (${i})${ext}` : safe);
      if (!taken.has(p) && !fs.existsSync(p)) return p;
    }
  }
  start(item, wc) {
    const first = item.getURLChain()[0]; const want = this.expected.get(first); this.expected.delete(first);
    let target = this.freePath(want?.name || item.getFilename(), item.getMimeType()); const folder = path.dirname(target); const fresh = !fs.existsSync(folder);
    if (fresh) try { fs.mkdirSync(folder, { recursive: true }); } catch { /* the engine reports the write error */ }
    if (this.profile.settings.get('downloads.ask') || want?.ask) {
      const owner = wc && !wc.isDestroyed() ? BrowserWindow.fromWebContents(wc) : null;
      const picked = dialog.showSaveDialogSync(owner || BrowserWindow.getFocusedWindow() || undefined, { defaultPath: target });
      if (!picked) { item.cancel(); want?.started(null); if (fresh) try { fs.rmdirSync(folder); } catch { /* not empty, or never made */ } return; }
      target = picked;
    }
    try { fs.mkdirSync(path.dirname(target), { recursive: true }); } catch { /* the engine reports the write error */ }
    item.setSavePath(target);
    const id = Number(this.db.prepare("INSERT INTO downloads(url,path,state,received,total,at) VALUES(?,?,'active',0,?,?)")
      .run(item.getURL().slice(0, 4096), target, item.getTotalBytes(), Date.now()).lastInsertRowid);
    const d = { id, item, path: target, speed: 0 };
    this.live.set(id, d); this.unseen = true;
    item.on('updated', (_e, state) => { d.stalled = state === 'interrupted'; d.speed = item.isPaused() || d.stalled ? 0 : item.getCurrentBytesPerSecond(); this.changed(); });
    item.once('done', (_e, state) => {
      this.live.delete(id);
      try { this.db.prepare('UPDATE downloads SET state=?, received=?, total=? WHERE id=?').run(state, item.getReceivedBytes(), item.getTotalBytes(), id); } catch { return; }
      this.emit('done', { id, state, path: target }); this.changed();
    });
    this.emit('start', { id, wc }); want?.started(id); this.changed();
  }
  changed() { this.emit('change'); }
  list(limit = 200) {
    return this.db.prepare('SELECT * FROM downloads ORDER BY id DESC LIMIT ?').all(limit).map((r) => {
      const d = this.live.get(r.id); const out = { ...r, name: path.basename(r.path), kind: kindOf(path.basename(r.path)), speed: 0 };
      if (d) Object.assign(out, { state: d.item.isPaused() ? 'paused' : d.stalled ? 'stalled' : 'active', received: d.item.getReceivedBytes(), total: d.item.getTotalBytes(), speed: d.speed });
      else if (r.state === 'completed') out.missing = !fs.existsSync(r.path);
      return out;
    });
  }
  summary() {
    let received = 0, total = 0;
    for (const d of this.live.values()) { received += d.item.getReceivedBytes(); total += d.item.getTotalBytes(); }
    return { active: this.live.size, progress: total ? received / total : 0, unseen: this.unseen };
  }
  async act(id, action, win) {
    const row = this.db.prepare('SELECT * FROM downloads WHERE id=?').get(id); const d = this.live.get(id);
    if (!row) return;
    if (action === 'pause') d?.item.pause();
    else if (action === 'resume') { if (d?.item.canResume()) d.item.resume(); }
    else if (action === 'cancel') d?.item.cancel();
    else if (action === 'retry') { if (!d && /^https?:/.test(row.url)) this.profile.session.downloadURL(row.url); }
    else if (action === 'show') shell.showItemInFolder(row.path);
    else if (action === 'forget') { if (!d) this.db.prepare('DELETE FROM downloads WHERE id=?').run(id); }
    else if (action === 'open' && !d) {
      if (RISKY.test(row.path)) {
        const { response } = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Open this file?',
          message: `“${path.basename(row.path)}” can run programs on your computer.`, detail: `Only open it if you trust where it came from:\n${row.url}` });
        if (response !== 0) return;
      }
      const err = await shell.openPath(row.path);
      if (err) throw new Error(err);
    }
    this.changed();
  }
  clearList(from = 0) {
    const del = this.db.prepare('DELETE FROM downloads WHERE id=?');
    for (const r of this.db.prepare('SELECT id FROM downloads WHERE at>=?').all(from)) if (!this.live.has(r.id)) del.run(r.id);
    this.changed();
  }
  stopAll() { for (const d of this.live.values()) d.item.cancel(); }
}
module.exports = { Downloads, RISKY };
