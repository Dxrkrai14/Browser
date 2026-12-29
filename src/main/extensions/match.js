'use strict';
// Match patterns, the way extensions name the sites they want: *://*.example.com/*
function parse(p) {
  if (p === '<all_urls>') return { scheme: '<all>', host: '*', path: '/*' }; const m = /^(\*|https?|file|ftp|wss?|chrome-extension):\/\/(\*|(?:\*\.)?[^/*:]+|)(?::(\*|\d+))?(\/.*)$/.exec(p); return m && (m[1] === 'file' || m[2]) ? { scheme: m[1], host: m[2].toLowerCase(), port: m[3], path: m[4] } : null;
}
const glob = (g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
function matches(pattern, url) {
  const p = parse(pattern); let u; try { u = new URL(url); } catch { return false; } if (!p) return false; const s = u.protocol.slice(0, -1);
  if (p.scheme === '<all>' ? !['http', 'https', 'file', 'ftp', 'ws', 'wss'].includes(s) : p.scheme === '*' ? !['http', 'https', 'ws', 'wss'].includes(s) : p.scheme !== s) return false;
  if (p.scheme === '<all>') return true; const h = u.hostname.toLowerCase(); if (s !== 'file' && p.host !== '*' && !(p.host.startsWith('*.') ? h === p.host.slice(2) || h.endsWith(p.host.slice(1)) : h === p.host)) return false;
  if (p.port && p.port !== '*' && p.port !== (u.port || { http: '80', https: '443' }[s])) return false; return glob(p.path).test(u.pathname + u.search);
}
/** Whether everything `inner` covers is also covered by `outer`. Errs towards no. */
function covers(outer, inner) {
  if (outer === inner || outer === '<all_urls>') return true; const o = parse(outer), i = parse(inner); if (!o || !i) return false;
  return (o.scheme === i.scheme || (o.scheme === '*' && ['http', 'https'].includes(i.scheme))) && (o.host === '*' || o.host === i.host || (o.host.startsWith('*.') && (i.host === o.host.slice(2) || i.host.endsWith(o.host.slice(1))))) && (o.path === '/*' || o.path === i.path) && (!o.port || o.port === i.port);
}
module.exports = { parse, matches, covers };
