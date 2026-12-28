import { $, h, favicon, iconButton, run } from '/lib/dom.js';
const DAY = 864e5; const f = { query: '', host: '', range: 'all', date: '' }; const picked = new Set(); let last = null, lastDay = '', serial = 0;
const midnight = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const range = () => { const t = midnight(); if (f.date) { const [y, m, d] = f.date.split('-').map(Number); return { from: new Date(y, m - 1, d).getTime(), to: new Date(y, m - 1, d + 1).getTime() }; } return { all: {}, today: { from: t }, week: { from: t - 6 * DAY }, month: { from: t - 29 * DAY } }[f.range]; };
const dayName = (at) => { const n = Math.round((midnight() - midnight(new Date(at))) / DAY); return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : new Date(at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
const list = h('div'), more = h('button', { class: 'button', type: 'button', hidden: true, onclick: () => load(true) }, 'Show older');
const remove = h('button', { class: 'button danger', type: 'button', hidden: true, onclick: async () => { await run('history.remove', [...picked]); load(); } });
const site = h('button', { class: 'button', type: 'button', hidden: true, onclick: () => { f.host = ''; load(); } }), forget = h('button', { class: 'button danger', type: 'button', hidden: true, onclick: async () => { await run('history.removeHost', f.host); f.host = ''; load(); } });
const count = () => { remove.hidden = !picked.size; remove.textContent = `Delete ${picked.size} selected`; };
function item(v) {
  const c = h('input', { type: 'checkbox', 'aria-label': `Select ${v.title || v.url}`, onchange: () => { if (c.checked) picked.add(v.id); else picked.delete(v.id); count(); } }); const open = (e) => run('open', v.url, { newTab: e.ctrlKey || e.button === 1 });
  const el = h('div', { class: 'item' }, c, h('time', {}, new Date(v.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })), favicon(v.favicon), h('button', { class: 'link title', type: 'button', title: v.url, onclick: open, onauxclick: (e) => { if (e.button === 1) open(e); } }, v.title || v.url),
    h('button', { class: 'link url', type: 'button', title: `Only show ${v.host}`, onclick: () => { f.host = v.host; load(); } }, v.host), h('span', { class: 'tools' }, iconButton('x', 'Delete from history', async () => { await run('history.remove', [v.id]); picked.delete(v.id); count(); el.remove(); })));
  return el;
}
async function load(append = false) {
  const mine = ++serial; if (!append) { last = null; lastDay = ''; picked.clear(); count(); } const rows = await run('history.list', { query: f.query, host: f.host, before: last, limit: 150, ...range() }); if (mine !== serial) return; if (!append) list.replaceChildren();
  for (const v of rows) { const d = dayName(v.at); if (d !== lastDay) { list.append(h('h2', { class: 'day' }, d)); lastDay = d; } list.append(item(v)); last = { id: v.id, at: v.at }; }
  more.hidden = rows.length < 150; site.hidden = forget.hidden = !f.host; site.textContent = `${f.host}  ×`; forget.textContent = `Delete everything from ${f.host}`;
  if (!list.children.length) list.append(h('p', { class: 'empty' }, f.query || f.host || f.date || f.range !== 'all' ? 'No visits match. Try a different word or date.' : 'Pages you visit will be listed here. They’re stored only on this computer.'));
}
let timer; const date = h('input', { class: 'field wide', type: 'date', 'aria-label': 'Visits on a date', onchange: () => { f.date = date.value; mark(); load(); } });
const RANGES = [['all', 'All history'], ['today', 'Today'], ['week', 'Last 7 days'], ['month', 'Last 30 days']]; const nav = h('nav', { 'aria-label': 'When' }, RANGES.map(([id, t]) => h('button', { type: 'button', 'data-id': id, onclick: () => { f.range = id; f.date = date.value = ''; mark(); load(); } }, t))); const mark = () => [...nav.children].forEach((b) => b.setAttribute('aria-current', String(!f.date && b.dataset.id === f.range)));
$('#app').append(h('aside', { id: 'side' }, h('h1', {}, 'History'), h('input', { class: 'field', type: 'search', placeholder: 'Search history', 'aria-label': 'Search history', oninput: (e) => { clearTimeout(timer); timer = setTimeout(() => { f.query = e.target.value; load(); }, 120); } }), nav, h('p'), date), h('main', {}, h('div', { class: 'bar' }, remove, site, forget), list, h('p', {}, more)));
mark(); load();
