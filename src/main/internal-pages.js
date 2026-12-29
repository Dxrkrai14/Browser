'use strict';
// browser:// serves the browser's own pages from the app bundle. Only static files: user data reaches a
// page through the checked command channel in commands.js, never through an address.
const fs = require('node:fs/promises');
const path = require('node:path');
const { scheme } = require('../shared/brand');
const UI = path.join(__dirname, '..', 'ui');
const PAGES = new Set(['newtab', 'settings', 'history', 'bookmarks', 'downloads', 'protection', 'passwords', 'extensions', 'reader', 'performance']);
const SHELL = new Set(['shell', 'overlay', 'hint']); // the window's own interface; never opens in a tab
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
};
function serveInternalPages(ses, { shell = false } = {}) {
  ses.protocol.handle(scheme, async (request) => {
    const { host, pathname } = new URL(request.url);
    if (!PAGES.has(host) && !(shell && SHELL.has(host))) return new Response('Not found', { status: 404 });
    const file = pathname === '/' ? path.join(UI, SHELL.has(host) ? 'shell' : 'pages', `${host}.html`) : path.join(UI, path.normalize(decodeURIComponent(pathname)));
    const type = TYPES[path.extname(file)];
    if (!file.startsWith(UI + path.sep) || !type) return new Response('Not found', { status: 404 });
    try { return new Response(await fs.readFile(file), { headers: { ...HEADERS, 'Content-Type': type, ...(host === 'reader' ? { 'Content-Security-Policy': HEADERS['Content-Security-Policy'].replace("img-src 'self' data:", "img-src 'self' data: https: http:") } : {}) } }); } catch { return new Response('Not found', { status: 404 }); }
  });
}
module.exports = { serveInternalPages, PAGES };
