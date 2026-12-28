'use strict';
const test = require('node:test'); const assert = require('node:assert/strict'); const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path');
const { openDatabase } = require('../../src/main/store/database'); const { History } = require('../../src/main/store/history'); const { Bookmarks } = require('../../src/main/store/bookmarks'); const { Settings } = require('../../src/main/store/settings');
const { parseBookmarksHtml, toBookmarksHtml } = require('../../src/main/store/bookmarks-html');
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'k-')); const DAY = 864e5;
test('history: record, search, delete, prune', () => {
  const db = openDatabase(path.join(dir(), 'a')); const h = new History(db); const now = Date.now();
  h.record('https://a.com/1', { title: 'Boats 100%', at: now - 40 * DAY }); h.record('https://a.com/1', { at: now - DAY, typed: true }); h.record('https://b.com/', { title: 'Tea', at: now }); h.record('browser://settings/'); h.record('file:///x');
  assert.equal(h.list().length, 3); assert.equal(h.list({ query: '100%' }).length, 2); assert.equal(h.list({ query: '1_0' }).length, 0); assert.equal(h.list({ host: 'b.com' }).length, 1); assert.equal(h.match(['boats'])[0].visits, 2);
  assert.equal(h.list({ limit: 2 }).length, 2); assert.equal(h.list({ before: h.list({ limit: 2 }).at(-1).id }).length, 1);
  h.prune(30, now); assert.equal(h.list().length, 2); assert.equal(h.match(['boats'])[0].visits, 1);
  h.removeVisits([h.list()[0].id]); assert.deepEqual(h.list().map((v) => v.host), ['a.com']); h.removeHost('a.com'); assert.equal(db.prepare('SELECT COUNT(*) n FROM visits').get().n, 0);
});
test('forgetting a site forgets its icon, unless bookmarked', () => {
  const db = openDatabase(path.join(dir(), 'a')); const h = new History(db); const b = new Bookmarks(db); const put = (o) => db.prepare('INSERT INTO favicons VALUES(?,?,0)').run(o, 'data:');
  h.record('https://a.com/'); h.record('https://b.com/'); put('https://a.com'); put('https://b.com'); b.add({ title: 'B', url: 'https://b.com/x' }); h.clear(); assert.deepEqual(db.prepare('SELECT origin FROM favicons').all().map((r) => r.origin), ['https://b.com']);
});
test('bookmarks: nesting, order, loops, unsafe addresses', () => {
  const b = new Bookmarks(openDatabase(path.join(dir(), 'a'))); const f = b.add({ title: 'F' }); const g = b.add({ parent: f.id, title: 'G' }); const x = b.add({ title: 'x', url: 'https://x.com/' }); const y = b.add({ title: 'y', url: 'https://y.com/' });
  b.move(y.id, 1, 0); assert.deepEqual(b.children(1).map((c) => c.title), ['y', 'F', 'x']); b.move(x.id, g.id); assert.equal(b.tree()[0].children[1].children[0].children[0].title, 'x');
  assert.throws(() => b.move(f.id, g.id), /inside itself/); assert.throws(() => b.remove(1)); assert.throws(() => b.add({ title: 'j', url: 'javascript:alert(1)' })); assert.throws(() => b.update(y.id, { url: 'javascript:1' })); b.remove(f.id); assert.equal(b.find('https://x.com/'), undefined);
});
test('bookmarks: a Chrome export survives a round trip', () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><H1>Bookmarks</H1><DL><p><DT><H3 ADD_DATE="1700000000" PERSONAL_TOOLBAR_FOLDER="true">Bar</H3><DL><p><DT><A HREF="https://a.com/?x=1&amp;y=2" ADD_DATE="1700000000" ICON="data:image/png;base64,xx">Tom &amp; Jerry &#39;s</A><DT><H3>Inner</H3><DL><p></DL><p><DT><A HREF="javascript:alert(1)">Bad</A></DL><p><DT><A HREF="https://b.com/">B</A></DL><p>`;
  const b = new Bookmarks(openDatabase(path.join(dir(), 'a'))); assert.equal(b.importTree(parseBookmarksHtml(html)), 2); const again = parseBookmarksHtml(toBookmarksHtml(b.tree())); const top = again[1].children[0];
  assert.deepEqual(top.children.map((c) => c.title), ['Bar', 'B']); assert.equal(top.children[0].children[0].url, 'https://a.com/?x=1&y=2'); assert.equal(top.children[0].children[0].title, "Tom & Jerry 's"); assert.equal(top.children[0].children[0].added, 17e11); assert.deepEqual(top.children[0].children[1].children, []);
});
test('settings: checks values, survives damage', () => {
  const file = path.join(dir(), 's.json'); const s = new Settings(file); s.set('appearance.theme', 'dark'); assert.throws(() => s.set('appearance.theme', 'pink')); assert.throws(() => s.set('__proto__', 1)); assert.throws(() => s.set('search.engines', [])); assert.throws(() => s.set('home.url', 'javascript:1'));
  assert.equal(new Settings(file).get('appearance.theme'), 'dark'); fs.writeFileSync(file, '{broken'); assert.equal(new Settings(file).get('appearance.theme'), 'system'); assert.ok(fs.existsSync(file + '.damaged'));
});
