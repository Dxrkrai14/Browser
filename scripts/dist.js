'use strict';
// Builds the Windows installer. On Windows this is plain electron-builder. Elsewhere, the uninstaller is
// extracted with electron-builder's own JavaScript reader (the path it takes on macOS) instead of Wine.
const { build, Platform, Arch } = require('electron-builder');
if (process.platform !== 'win32') {
  const { createRequire } = require('node:module');
  const lib = createRequire(require.resolve('app-builder-lib'));
  lib('./util/macosVersion').isMacOsCatalina = () => true;
}
build({ targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never' }).then((f) => console.log(f.join('\n')), (e) => { console.error(e); process.exit(1); });
