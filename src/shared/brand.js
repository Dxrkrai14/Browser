'use strict';
// Windows needs some name for an installed program, so this is a plain word. Nothing in the
// interface shows it. Changing it here and in package.json renames the program.
module.exports = Object.freeze({
  name: 'Browser',
  scheme: 'browser',                 // browser://settings, browser://history ...
  stubScheme: 'browser-stub',        // harmless stand-ins for blocked scripts
  dataFolder: 'CustomBrowser',       // inside %APPDATA%
  oldDataFolder: 'Keel', oldScheme: 'keel', // version 0.1.0; its data is carried over once
  appId: 'browser.keel.desktop',     // never shown; must stay the same so new versions replace old ones
});
