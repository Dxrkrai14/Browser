'use strict';
const { app, protocol, dialog } = require('electron');
const path = require('node:path'); const fs = require('node:fs');
const { name, appId, scheme, dataFolder, oldDataFolder, stubScheme } = require('../shared/brand');
const { plainUserAgent } = require('./profile'); const { setTrueUserAgent } = require('./privacy/identity');
const { serveInternalPages } = require('./internal-pages');
const { Browser, urlsFromArgs } = require('./browser');
const { profileFromArgs, profileFolder, MAIN } = require('./profiles');

app.setName(name);
app.profileBase = process.env.BROWSER_DATA ? path.resolve(process.env.BROWSER_DATA) : ownDataFolder(); app.profileId = profileFromArgs(process.argv);
if (!profileFolder(app.profileBase, app.profileId)) app.profileId = MAIN; // it was deleted
app.setPath('userData', profileFolder(app.profileBase, app.profileId)); app.setAppUserModelId(app.profileId === MAIN ? appId : `${appId}.${app.profileId}`); // separate taskbar button

/** Uses this program's folder, moving version 0.1.0's data into place the first time. */
function ownDataFolder() {
  const base = app.getPath('appData'); const now = path.join(base, dataFolder); const old = path.join(base, oldDataFolder);
  if (fs.existsSync(path.join(old, 'Profiles')) && !fs.existsSync(path.join(now, 'Profiles'))) {
    try { fs.renameSync(old, now); } catch { return old; } // still in use by the old version: move it next time
  }
  return now;
}
setTrueUserAgent(app.userAgentFallback); app.userAgentFallback = plainUserAgent();
app.enableSandbox();
protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false } }, { scheme: stubScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

const running = {};
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv, cwd) => { const urls = urlsFromArgs(argv.slice(1), cwd); if (urls.length) running.browser?.openExternal(urls); else running.browser?.openWindow(); });
  app.whenReady().then(async () => {
    const { defaultSession } = require('electron').session; serveInternalPages(defaultSession, { shell: true });
    defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
    running.browser = new Browser(); await Promise.race([running.browser.extensions.start(), new Promise((r) => setTimeout(r, 6000))]); // so that tabs coming back have their extensions
    running.browser.start(urlsFromArgs(process.argv.slice(app.isPackaged ? 1 : 2)));
  }).catch((e) => { dialog.showErrorBox(`${name} couldn’t start`, e.stack || String(e)); app.exit(1); });
  let done = false;
  app.on('before-quit', () => running.browser?.freezeSession());
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', (e) => { if (done || !running.browser) return; e.preventDefault(); done = true; running.browser.profiles.close(); running.browser.profile.close().finally(() => app.quit()); });
}
module.exports = running;
