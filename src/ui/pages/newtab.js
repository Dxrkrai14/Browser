import { $, h, favicon, run } from '/lib/dom.js';
async function draw() {
  const d = await run('newtab.load'); const pic = d.background.startsWith('data:'); document.body.classList.toggle('picture', pic); document.body.style.background = pic ? `center / cover no-repeat fixed url("${d.background}")` : d.background; const kept = $('form input')?.value || ''; if (d.show === 'blank' && !d.private) { $('#app').replaceChildren(); return; }
  const input = h('input', { 'aria-label': 'Search', placeholder: 'Search', value: kept, autocomplete: 'off', spellcheck: 'false' });
  // Bookmarks first, then often visited sites that aren't bookmarked.
  const host = (u) => { try { return new URL(u).host; } catch { return u; } }; const have = new Set(d.bookmarks.map((b) => host(b.url))); const sites = d.private ? [] : [...d.bookmarks, ...d.top.filter((t) => !have.has(t.host))].slice(0, 12);
  const note = d.private ? h('section', { class: 'private' }, h('h1', {}, 'Private window'), h('p', {}, 'Pages you open here aren’t added to history, and cookies are deleted when you close the last private window. Files you download and bookmarks you add are kept.'), h('p', {}, 'This doesn’t hide you from the sites you visit, your internet provider, or whoever runs your network.')) : null;
  const open = (e, b) => { e.preventDefault(); run('open', b.url, { newTab: e.ctrlKey || e.button === 1 }); };
  $('#app').replaceChildren(...[note, d.show === 'all' && h('form', { role: 'search', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) run('newtab.go', input.value); } }, input),
    h('ul', { 'aria-label': 'Sites' }, sites.map((b) => h('li', {}, h('button', { type: 'button', title: b.url, onclick: (e) => open(e, b), onauxclick: (e) => { if (e.button === 1) open(e, b); } }, h('span', { class: 'tile' }, favicon(b.favicon)), h('span', {}, b.title || b.host)))))].filter(Boolean));
}
window.browser.on('settings', draw); window.browser.on('bookmarks', draw); draw();
