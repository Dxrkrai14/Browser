'use strict';
const { EventEmitter } = require('node:events');
const { transaction, likeArg } = require('./database');
const BAR = 1, OTHER = 2;
const SAFE_URL = /^(https?|file|ftp|mailto|chrome-extension):/i; // never javascript: or data:

class Bookmarks extends EventEmitter {
  constructor(db) { super(); this.db = db; }
  get(id) { return this.db.prepare('SELECT * FROM bookmarks WHERE id=?').get(id); }
  children(parent) { return this.db.prepare('SELECT * FROM bookmarks WHERE parent IS ? ORDER BY pos,id').all(parent); }
  tree(parent = null) {
    const by = new Map();
    for (const b of this.db.prepare('SELECT * FROM bookmarks ORDER BY pos,id').all()) {
      if (!by.has(b.parent)) by.set(b.parent, []);
      by.get(b.parent).push(b);
    }
    const build = (p) => (by.get(p) || []).map((b) => (b.url === null ? { ...b, children: build(b.id) } : { ...b }));
    return build(parent);
  }
  find(url) { return this.db.prepare('SELECT * FROM bookmarks WHERE url=? LIMIT 1').get(url); }
  search(words, limit = 200) {
    const where = words.map(() => `(url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\')`).join(' AND ') || '1';
    return this.db.prepare(`SELECT * FROM bookmarks WHERE url IS NOT NULL AND ${where} ORDER BY title LIMIT ?`)
      .all(...words.flatMap((w) => [likeArg(w), likeArg(w)]), limit);
  }
  _folder(id) { const f = this.get(id); if (!f || f.url !== null) throw new Error('That folder no longer exists'); return f; }
  _insert({ parent, title, url = null, added = Date.now() }) {
    if (url !== null && !SAFE_URL.test(url)) throw new Error('Only web and file addresses can be bookmarked');
    const { n } = this.db.prepare('SELECT COALESCE(MAX(pos),-1)+1 n FROM bookmarks WHERE parent=?').get(parent);
    return Number(this.db.prepare('INSERT INTO bookmarks(parent,pos,title,url,added) VALUES(?,?,?,?,?)')
      .run(parent, n, String(title || url || 'New folder').slice(0, 1000), url, added).lastInsertRowid);
  }
  add({ parent = BAR, title, url = null }) { this._folder(parent); const id = this._insert({ parent, title, url }); this.emit('change'); return this.get(id); }
  update(id, { title, url }) {
    const b = this.get(id); if (!b || b.parent === null) throw new Error("This item can't be changed");
    if (url !== undefined && b.url !== null && !SAFE_URL.test(url)) throw new Error('Only web and file addresses can be bookmarked');
    this.db.prepare('UPDATE bookmarks SET title=?, url=? WHERE id=?').run(title ?? b.title, b.url === null ? null : (url ?? b.url), id);
    this.emit('change');
  }
  remove(id) {
    const b = this.get(id); if (!b) return; if (b.parent === null) throw new Error("This folder can't be deleted");
    this.db.prepare('DELETE FROM bookmarks WHERE id=?').run(id); this.emit('change');
  }
  /** Put `id` inside `parent` at `index` (counted without the moved item). */
  move(id, parent, index = Infinity) {
    const b = this.get(id); if (!b || b.parent === null) throw new Error("This item can't be moved");
    this._folder(parent);
    for (let p = this.get(parent); p; p = p.parent === null ? null : this.get(p.parent)) if (p.id === id) throw new Error("A folder can't go inside itself");
    transaction(this.db, () => {
      const ids = this.children(parent).map((c) => c.id).filter((c) => c !== id);
      ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
      this.db.prepare('UPDATE bookmarks SET parent=? WHERE id=?').run(parent, id);
      const pos = this.db.prepare('UPDATE bookmarks SET pos=? WHERE id=?');
      ids.forEach((c, i) => pos.run(i, c));
    });
    this.emit('change');
  }
  /** Import a parsed tree (see bookmarks-html.js) into its own folder. */
  importTree(nodes, title = 'Imported bookmarks') { return this.addTree(nodes, null, title); }
  /** Add a tree inside `parent`, or inside a new folder when there is none. */
  addTree(nodes, parent, title) {
    let count = 0;
    transaction(this.db, () => {
      const put = (list, parent) => {
        for (const n of list) {
          if (n.children) put(n.children, this._insert({ parent, title: n.title || 'Folder', added: n.added }));
          else if (SAFE_URL.test(n.url)) { this._insert({ parent, title: n.title, url: n.url, added: n.added }); count++; }
        }
      };
      put(nodes, parent ?? this._insert({ parent: OTHER, title }));
    });
    this.emit('change');
    return count;
  }
}
module.exports = { Bookmarks, BAR, OTHER };
