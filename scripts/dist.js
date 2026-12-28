'use strict';
// Builds the Windows installer. On Windows this is plain electron-builder. Elsewhere, the uninstaller is
// extracted with electron-builder's own JavaScript reader (the path it takes on macOS) instead of Wine.
const { build, Platform, Arch } = require('electron-builder');
if (process.platform !== 'win32') {
  const { createRequire } = require('node:module');
  const lib = createRequire(require.resolve('app-builder-lib'));
  lib('./util/macosVersion').isMacOsCatalina = () => true;
}
build({ targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never' }).then((f) => { check(); console.log(f.join('\n')); }).catch( (e) => { console.error(e); process.exit(1); });

/** Load every shipped package from inside the finished app, so a file left out by mistake stops the build. */
function check() {
  const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const { execFileSync } = require('node:child_process'); const asar = require('@electron/asar');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'package-check-')); asar.extractAll(path.join(__dirname, '../dist/win-unpacked/resources/app.asar'), dir);
  const names = Object.keys(require('../package.json').dependencies); execFileSync(process.execPath, ['-e', `for (const n of ${JSON.stringify(names)}) require(n); require('./src/main/privacy/compile.js')`], { cwd: dir, stdio: 'inherit' }); fs.rmSync(dir, { recursive: true, force: true }); console.log(`Checked ${names.length} packages inside the app`);
}
