# Browser

A private, configurable web browser for Windows, built on Chromium through Electron.

## Run from source
Needs Node.js 22 or newer.

    npm install
    npm start

On Windows, double-click `start.cmd` to do both.

## Test
    npm test            # unit tests, then the real application driven end to end
The end-to-end tests also need `openssl` and `ffmpeg` on the path. Set `SHOTS=<folder>` to save screenshots (Linux, ImageMagick).

## Build the installer
    npm run dist        # dist/Browser-Setup-<version>.exe

## Folders
    src/main       application: windows, tabs, commands, permissions, downloads
      store        history, bookmarks, settings, saved session
    src/ui         interface
      shell        toolbar, tabs, panels
      pages        new tab, settings, history, bookmarks, downloads
      lib          colours, shared parts, icons
    src/preload    the one bridge between the browser's pages and the application
    src/shared     name, settings and their defaults
    tests          unit and end to end
    build          icon, Windows registration
    docs           architecture and decisions, roadmap

Your data is kept in `%APPDATA%\CustomBrowser`. Set `BROWSER_DATA` to use another folder.

Icons: Lucide (ISC).
