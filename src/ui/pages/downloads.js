import { $, h, downloadRow, run } from '/lib/dom.js';
const list = h('ul'); let query = '';
const act = (id, a) => run('downloads.act', id, a).catch(() => {});
async function draw() { const all = await run('downloads.list'); const rows = all.filter((d) => `${d.name} ${d.url}`.toLowerCase().includes(query)); list.replaceChildren(...(rows.length ? rows.map((d) => downloadRow(d, act)) : [h('li', { class: 'empty' }, all.length ? 'No download matches.' : 'Files you download will be listed here.')])); }
$('#app').append(h('aside', { id: 'side' }, h('h1', {}, 'Downloads'), h('input', { class: 'field', type: 'search', placeholder: 'Search downloads', 'aria-label': 'Search downloads', oninput: (e) => { query = e.target.value.toLowerCase(); draw(); } }), h('button', { class: 'button', type: 'button', onclick: () => run('downloads.clear').then(draw) }, 'Clear list')), h('main', {}, list));
window.browser.on('downloads', draw); draw();
