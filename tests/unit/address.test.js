'use strict';
const test = require('node:test'); const assert = require('node:assert/strict'); const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const { parseInput, display, rank } = require('../../src/main/address'); const { Settings } = require('../../src/main/store/settings');
const settings = new Settings(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'k-')), 's.json')); const p = (s) => parseInput(s, settings);
test('addresses', () => {
  for (const [input, url] of [['example.com', 'https://example.com/'], ['Example.com/a b'.replace(' b', ''), 'https://example.com/a'], ['http://example.com', 'http://example.com/'], ['localhost:3000/x', 'http://localhost:3000/x'], ['192.168.1.1', 'http://192.168.1.1/'], ['8.8.8.8', 'https://8.8.8.8/'], ['[::1]:80', 'http://[::1]/'], ['myserver:8080', 'https://myserver:8080/'], ['browser://settings', 'browser://settings'], ['münchen.de', 'https://xn--mnchen-3ya.de/'], ['C:\\Users\\a b.html', 'file:///C:/Users/a%20b.html'], ['example.com?q=1', 'https://example.com/?q=1']]) { const r = p(input); assert.equal(r.kind, 'url', input); assert.equal(r.url, url, input); }
});
test('searches', () => {
  for (const s of ['tide times', 'what is 1.5', 'e coli', 'b vitamins', 'hello', '3.14', 'user@example.com', 'javascript:alert(1)', 'c++', '$& $1', 'why?']) { const r = p(s); assert.equal(r.kind, 'search', s); assert.equal(r.url, `https://www.google.com/search?q=${encodeURIComponent(s)}`); }
  assert.equal(p('@d red  boats').url, 'https://duckduckgo.com/?q=red%20%20boats');
});
test('shown address', () => {
  assert.equal(display('https://www.example.com/'), 'example.com'); assert.equal(display('https://e.com/caf%C3%A9'), 'e.com/café'); assert.equal(display('https://e.com/%20%20paypal.com'), 'e.com/%20%20paypal.com'); assert.equal(display('https://e.com/%E2%80%AEmoc'), 'e.com/%E2%80%AEmoc'); assert.equal(display('https://xn--pple-43d.com/'), 'xn--pple-43d.com'); assert.equal(display('browser://newtab/'), '');
});
test('ranking prefers typed, matching starts', () => { const now = Date.now(); const r = rank([{ url: 'https://x.com/news', visits: 30, last_visit: now }, { url: 'https://news.com/', visits: 2, typed: 1, last_visit: now }], 'news', now); assert.equal(r[0].url, 'https://news.com/'); });
