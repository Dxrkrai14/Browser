'use strict';
// Electron grants every website permission unless told otherwise. Here nothing sensitive is granted
// without an answer from the user, and answers are remembered per site.
const LABELS = {
  camera: 'use your camera', microphone: 'use your microphone', geolocation: 'know your location',
  notifications: 'show notifications', 'clipboard-read': 'read your clipboard', midi: 'use your MIDI devices',
  'idle-detection': 'know when you are away', 'window-management': 'manage windows on all your displays',
};
// Harmless, and they already need a click or are visible to the user.
const ALWAYS = new Set(['fullscreen', 'pointerLock', 'keyboardLock', 'clipboard-sanitized-write', 'background-sync', 'storage-access', 'top-level-storage-access', 'mediaKeySystem']);
const ALIAS = { midiSysex: 'midi' };

const originOf = (u) => { try { const o = new URL(u).origin; return o === 'null' ? '' : o; } catch { return ''; } };

class Permissions {
  constructor(db, ses, settings) {
    this.db = db; this.settings = settings;
    this.ask = null; // set by Browser: (webContents, {origin, names, labels}) => Promise<{allow, remember}>
    ses.setPermissionRequestHandler((wc, permission, done, details) => {
      this.request(wc, permission, details).then(done, () => done(false));
    });
    ses.setPermissionCheckHandler((_wc, permission, origin, details) => {
      if (ALWAYS.has(permission)) return true;
      const site = originOf(origin || details.requestingUrl);
      const names = this.names(permission, details);
      return !!site && names.length > 0 && names.every((n) => this.saved(site, n) === true);
    });
    ses.setDevicePermissionHandler(() => false); // USB, HID and serial: off until there is a chooser for them
  }
  names(permission, details = {}) {
    if (permission === 'media') {
      const types = details.mediaTypes || (details.mediaType && details.mediaType !== 'unknown' ? [details.mediaType] : ['video', 'audio']);
      return types.map((t) => (t === 'video' ? 'camera' : 'microphone'));
    }
    const name = ALIAS[permission] || permission;
    return LABELS[name] ? [name] : [];
  }
  async request(wc, permission, details) {
    if (ALWAYS.has(permission)) return true;
    if (permission === 'display-capture' && this.mayCapture?.(wc, details.securityOrigin)) return true; // an extension opening the tab it was just given
    if (permission === 'openExternal') {
      const url = details.externalURL || '';
      if (!/^[a-z][a-z0-9+.-]*:/i.test(url) || !this.ask) return false;
      const scheme = url.split(':')[0].toLowerCase();
      const r = await this.ask(wc, { origin: originOf(details.requestingUrl) || 'This page', names: [], labels: [`open a “${scheme}” link in another app`] });
      return r.allow;
    }
    const origin = originOf(details.securityOrigin || details.requestingUrl || wc?.getURL());
    const names = this.names(permission, details);
    if (!origin || !names.length || !this.ask) return false;
    const never = this.settings.get('permissions.block'); const known = names.map((n) => this.saved(origin, n) ?? (never.includes(n) ? false : undefined));
    if (known.includes(false)) return false;
    const open = names.filter((_, i) => known[i] === undefined);
    if (!open.length) { this.onUse?.(wc, names); return true; }
    const { allow, remember } = await this.ask(wc, { origin, names: open, labels: open.map((n) => LABELS[n]) });
    if (allow && this.onUse) this.onUse(wc, names);
    if (remember) for (const n of open) this.set(origin, n, allow);
    return allow;
  }
  saved(origin, name) { const r = this.db.prepare('SELECT allow FROM permissions WHERE origin=? AND name=?').get(origin, name); return r ? !!r.allow : undefined; }
  set(origin, name, allow) {
    if (!LABELS[name]) throw new Error('Unknown permission');
    if (allow === null) this.db.prepare('DELETE FROM permissions WHERE origin=? AND name=?').run(origin, name);
    else this.db.prepare('INSERT INTO permissions VALUES(?,?,?) ON CONFLICT(origin,name) DO UPDATE SET allow=excluded.allow').run(origin, name, allow ? 1 : 0);
  }
  list(origin = null) {
    return this.db.prepare(`SELECT * FROM permissions ${origin ? 'WHERE origin=?' : ''} ORDER BY origin,name`).all(...(origin ? [origin] : []))
      .map((r) => ({ ...r, allow: !!r.allow, label: LABELS[r.name] }));
  }
  clear() { this.db.exec('DELETE FROM permissions'); }
}
module.exports = { Permissions, originOf, LABELS };
