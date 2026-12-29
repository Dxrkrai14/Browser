'use strict';
// A profile owns everything about one user of the browser: cookies and cache (its own engine
// session), history, bookmarks, permissions and settings. Nothing outside this object holds user data,
// so running several profiles later means creating several of these.
const { session, safeStorage, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Settings } = require('./store/settings');
const { openDatabase } = require('./store/database');
const { History } = require('./store/history');
const { Bookmarks } = require('./store/bookmarks');
const { SessionStore } = require('./store/session-store');
const { Favicons } = require('./favicons');
const { Permissions } = require('./permissions');
const { Widgets } = require('./widgets');
const { Downloads } = require('./downloads');
const { serveInternalPages } = require('./internal-pages');
const { Vault } = require('./passwords/vault');
const { Blocker } = require('./privacy/blocker');
const { Guard } = require('./privacy/guard');
const { BlockStats } = require('./privacy/stats');
const { SiteRules, siteOf } = require('./privacy/site-rules');

let privateCount = 0;

class Profile {
  constructor(dir, tabOf, normal = null) {
    if (normal) {
      Object.assign(this, { dir: normal.dir, private: true, settings: normal.settings, bookmarks: normal.bookmarks, blocker: normal.blocker, vault: normal.vault, sessions: null, db: openDatabase(':memory:') });
      this.rules = new SiteRules(this.db, normal.rules); this.open(session.fromPartition(`private-${++privateCount}`), tabOf); this.favicons.parent = normal.favicons; return;
    }
    this.dir = dir; this.private = false;
    fs.mkdirSync(dir, { recursive: true });
    this.settings = new Settings(path.join(dir, 'settings.json'));
    this.db = openDatabase(path.join(dir, 'library.sqlite'));
    this.bookmarks = new Bookmarks(this.db);
    this.sessions = new SessionStore(path.join(dir, 'session.json'));
    this.blocker = new Blocker(path.join(dir, 'Blocking'), this.settings);
    this.rules = new SiteRules(this.db); this.vault = new Vault(path.join(dir, 'passwords.vault'), safeStorage);
    this.open(session.fromPath(path.join(dir, 'Web')), tabOf);
    this.history.prune(this.settings.get('history.keepDays')); this.stats.prune(this.settings.get('history.keepDays'));
  }
  /** The parts a private window has its own copy of. */
  open(ses, tabOf) {
    this.session = ses; ses.setUserAgent(plainUserAgent()); ses.setSpellCheckerEnabled(this.settings.get('typing.spellcheck'));
    this.history = new History(this.db); this.stats = new BlockStats(this.db);
    this.favicons = new Favicons(this.db, ses); this.permissions = new Permissions(this.db, ses, this.settings); this.downloads = new Downloads(this); this.widgets ??= new Widgets(this.db, this.settings, (url, o) => net.fetch(url, o));
    this.guard = new Guard({ session: ses, settings: this.settings, blocker: this.blocker, rules: this.rules, stats: this.stats, tabOf });
    serveInternalPages(ses); this.blocker.serve(ses);
  }

  async clearData({ from = 0, history, cookies, cache, downloads, permissions }) {
    if (history) { this.history.clear(from); this.stats.clear(from); }
    if (downloads) this.downloads.clearList(from);
    if (permissions) this.permissions.clear();
    // The engine can't delete cookies or cache by date, so the settings page says these are always cleared in full.
    if (cookies) await this.session.clearStorageData({ storages: ['cookies', 'filesystem', 'indexdb', 'localstorage', 'serviceworkers', 'cachestorage'] }); if (cookies) await this.afterClear?.(); // that also stopped extensions' background parts
    if (cache) { await this.session.clearCache(); await this.session.clearCodeCaches({}); await this.session.clearHostResolverCache(); }
  }
  async clearSite(origin) {
    await this.session.clearStorageData({ origin });
    const host = new URL(origin).hostname;
    for (const c of await this.session.cookies.get({})) {
      const domain = c.domain.replace(/^\./, '');
      if (host === domain || host.endsWith('.' + domain)) {
        await this.session.cookies.remove(`${c.secure ? 'https' : 'http'}://${domain}${c.path}`, c.name);
      }
    }
  }
  async close() {
    this.afterClear = null; this.downloads.stopAll(); this.blocker.close();
    const wipe = Object.fromEntries(this.settings.get('privacy.clearOnExit').map((k) => [k, true]));
    await this.clearData(wipe).catch((e) => console.error('Clearing on exit failed:', e.message)); if (wipe.history) this.sessions.saveNow([]);
    this.stats.flush(); this.session.flushStorageData();
    await this.session.cookies.flushStore().catch(() => {});
    this.db.close();
  }
  /** Sites that keep cookies, for the settings page. */
  async cookieSites() {
    const sites = new Map(); for (const c of await this.session.cookies.get({})) { const host = c.domain.replace(/^\./, ''); const site = siteOf(`https://${host}/`) || host; sites.set(site, (sites.get(site) || 0) + 1); }
    return [...sites].map(([site, n]) => ({ site, n })).sort((a, b) => a.site.localeCompare(b.site));
  }
  async removeCookies(site) {
    for (const c of await this.session.cookies.get({})) { const host = c.domain.replace(/^\./, ''); if ((siteOf(`https://${host}/`) || host) === site) await this.session.cookies.remove(`${c.secure ? 'https' : 'http'}://${host}${c.path}`, c.name); }
    for (const p of ['https', 'http']) for (const h of [site, `www.${site}`]) await this.session.clearStorageData({ origin: `${p}://${h}` });
  }
}

/** Private windows: everything lives in memory and is gone when the last one closes. Bookmarks and settings are the normal ones. */
class PrivateProfile extends Profile {
  constructor(normal, tabOf) { super(null, tabOf, normal); }
  async close() {
    this.downloads.stopAll(); this.guard.close();
    await this.session.clearStorageData().catch(() => {}); await this.session.clearCache().catch(() => {}); await this.session.closeAllConnections().catch(() => {});
    this.stats.dropAll(); this.db.close();
  }
}

/** Same user agent as Chrome with this engine version: sites stay compatible and the browser doesn't stand out. */
function plainUserAgent() {
  const os = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`;
}
module.exports = { Profile, PrivateProfile, plainUserAgent };
