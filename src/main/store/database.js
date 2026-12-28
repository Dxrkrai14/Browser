'use strict';
const { DatabaseSync } = require('node:sqlite');

// Each entry upgrades the schema by one version. Never edit a released entry; add another.
const MIGRATIONS = [`
  CREATE TABLE urls(id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '',
    host TEXT NOT NULL DEFAULT '', visits INTEGER NOT NULL DEFAULT 0, typed INTEGER NOT NULL DEFAULT 0, last_visit INTEGER NOT NULL);
  CREATE INDEX urls_last ON urls(last_visit DESC);
  CREATE INDEX urls_host ON urls(host);
  CREATE TABLE visits(id INTEGER PRIMARY KEY, url_id INTEGER NOT NULL REFERENCES urls(id) ON DELETE CASCADE, at INTEGER NOT NULL);
  CREATE INDEX visits_at ON visits(at DESC);
  CREATE INDEX visits_url ON visits(url_id);
  CREATE TABLE bookmarks(id INTEGER PRIMARY KEY, parent INTEGER REFERENCES bookmarks(id) ON DELETE CASCADE,
    pos INTEGER NOT NULL, title TEXT NOT NULL, url TEXT, added INTEGER NOT NULL);
  CREATE INDEX bookmarks_parent ON bookmarks(parent, pos);
  CREATE INDEX bookmarks_url ON bookmarks(url);
  INSERT INTO bookmarks(id,parent,pos,title,url,added) VALUES (1,NULL,0,'Bookmarks bar',NULL,0),(2,NULL,1,'Other bookmarks',NULL,0);
  CREATE TABLE favicons(origin TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE TABLE permissions(origin TEXT NOT NULL, name TEXT NOT NULL, allow INTEGER NOT NULL, PRIMARY KEY(origin,name));
  CREATE TABLE downloads(id INTEGER PRIMARY KEY, url TEXT NOT NULL, path TEXT NOT NULL, state TEXT NOT NULL,
    received INTEGER NOT NULL, total INTEGER NOT NULL, at INTEGER NOT NULL);
`, `
  CREATE TABLE blocked(day INTEGER NOT NULL, site TEXT NOT NULL, host TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(day,site,host,kind)) WITHOUT ROWID;
  CREATE TABLE blocked_totals(name TEXT PRIMARY KEY, n INTEGER NOT NULL);
  CREATE TABLE site_rules(site TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(site,name));
`, `
  ALTER TABLE bookmarks ADD COLUMN tags TEXT NOT NULL DEFAULT '';
  CREATE TABLE kept(name TEXT PRIMARY KEY, data TEXT NOT NULL);
`];

function openDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  for (let v = version; v < MIGRATIONS.length; v++) {
    transaction(db, () => { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version=${v + 1}`); });
  }
  return db;
}
function transaction(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const likeArg = (s) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;
module.exports = { MIGRATIONS, openDatabase, transaction, likeArg };
