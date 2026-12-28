'use strict';
// Password files as exported by Chrome, Edge, Brave, Opera, Vivaldi, Firefox, Safari and Bitwarden.
function parseCsv(input) {
  const rows = []; let row = [], cell = '', quoted = false; const s = input.replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]; if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; continue; }
    if (c === '"' && cell === '') quoted = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); } return rows.filter((r) => r.some((x) => x !== ''));
}
const NAMES = { url: ['url', 'login_uri', 'website', 'web site', 'origin', 'hostname'], username: ['username', 'login_username', 'user name', 'user'], password: ['password', 'login_password'], note: ['note', 'notes', 'extra'] };
function readLogins(input) {
  const [head, ...rows] = parseCsv(input); const at = Object.fromEntries(Object.entries(NAMES).map(([k, names]) => [k, (head || []).findIndex((h) => names.includes(h.trim().toLowerCase()))]));
  if (at.url < 0 || at.password < 0) throw new Error('That file doesn’t look like exported passwords. In your other browser, use Export passwords and choose the CSV file it makes.');
  return rows.map((r) => { const v = (k) => (at[k] < 0 ? '' : r[at[k]] || ''); let url = v('url').split(/[\n,]/)[0].trim(); if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`; return { url, username: v('username'), password: v('password'), note: v('note') }; });
}
const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
const writeLogins = (entries) => `name,url,username,password,note\r\n${entries.map((e) => [new URL(e.origin).host, `${e.origin}/`, e.username, e.password, e.note].map(cell).join(',')).join('\r\n')}\r\n`;
module.exports = { parseCsv, readLogins, writeLogins };
