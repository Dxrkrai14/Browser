import { $, h, icon, favicon, iconButton, run } from '/lib/dom.js';
let d; const app = $('#app'); const line = (...c) => h('p', {}, ...c);

// ---- widgets. Each is made once and kept, so a redraw never loses what's being typed.
const clock = { time: h('time'), date: h('span') }; const sky = h('span', { class: 'sky' }); const head = h('header', {}, clock.time, h('p', { class: 'today' }, clock.date, sky));
let ticking; function tick() {
  clearTimeout(ticking); const now = new Date(); const hour12 = d.hours === 'system' ? undefined : d.hours === '12'; const parts = new Intl.DateTimeFormat(d.region || undefined, { hour: 'numeric', minute: '2-digit', hour12 }).format(now);
  clock.time.textContent = parts; clock.time.dateTime = now.toISOString(); clock.date.textContent = new Intl.DateTimeFormat(d.region || undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now); ticking = setTimeout(tick, 60050 - (now.getTime() % 60000));
}
const SKY = [[0, 'Clear', 'sun'], [2, 'Partly cloudy', 'cloud-sun'], [3, 'Cloudy', 'cloud'], [48, 'Fog', 'cloud-fog'], [57, 'Drizzle', 'cloud-drizzle'], [67, 'Rain', 'cloud-rain'], [77, 'Snow', 'cloud-snow'], [82, 'Showers', 'cloud-rain'], [86, 'Snow showers', 'cloud-snow'], [99, 'Thunderstorm', 'cloud-lightning']];
let asked = 0; async function weather() {
  if (!d.widgets.includes('weather')) return; if (!d.place) { sky.replaceChildren(h('button', { class: 'plain', type: 'button', onclick: () => run('newtab.customise') }, 'Choose a place for the weather')); return; }
  const mine = ++asked; const w = await run('widgets.weather').catch(() => null); if (mine !== asked || !w) return; if (w.failed) { sky.replaceChildren(`Couldn’t get the weather for ${w.place}`); return; }
  const deg = (c) => `${Math.round(d.unit === 'f' ? c * 1.8 + 32 : c)}°`; let [, words, pic] = SKY.find(([max]) => w.code <= max) || SKY.at(-1); if (!w.day) pic = { sun: 'moon', 'cloud-sun': 'cloud-moon' }[pic] || pic;
  const more = [w.high !== null && w.low !== null ? `High ${deg(w.high)}, low ${deg(w.low)}` : '', w.rain !== null ? `${w.rain}% chance of rain` : '', w.old ? `Last checked ${new Date(w.at).toLocaleTimeString(d.region || undefined, { hour: 'numeric', minute: '2-digit' })}` : ''].filter(Boolean).join('. ');
  sky.replaceChildren(icon(pic, 18), h('span', { title: more }, `${deg(w.temp)} ${words.toLowerCase()} in ${w.place}`), w.old ? h('span', { class: 'faint' }, '(old report)') : '', h('button', { class: 'plain faint', type: 'button', title: 'Weather data by Open-Meteo.com, CC BY 4.0', onclick: () => run('open', 'https://open-meteo.com/', { newTab: true }) }, 'Open-Meteo.com'));
}
const text = h('textarea', { 'aria-label': 'Notes', placeholder: 'Write anything', spellcheck: false }); let unsaved = null; const save = () => { if (unsaved === null) return; clearTimeout(unsaved); unsaved = null; run('widgets.notes', text.value).catch(() => {}); };
text.addEventListener('input', () => { clearTimeout(unsaved); unsaved = setTimeout(save, 400); }); text.addEventListener('blur', save); addEventListener('pagehide', save); document.addEventListener('visibilitychange', save);
const items = h('ul', { class: 'todo' }), entry = h('input', { 'aria-label': 'Add something to do', placeholder: 'Add something to do', autocomplete: 'off', maxlength: '500' }), clear = h('button', { class: 'plain faint', type: 'button', onclick: () => run('widgets.todo', 'clear') }, 'Clear finished');
const todo = h('section', { 'aria-label': 'To-do' }, h('h2', {}, 'To-do', clear), items, h('form', { class: 'add', onsubmit: (e) => { e.preventDefault(); const v = entry.value; if (v.trim()) run('widgets.todo', 'add', 0, v).then(() => { entry.value = ''; }, () => {}); } }, entry)); const notes = h('section', { 'aria-label': 'Notes' }, h('h2', {}, 'Notes'), text);
async function kept() {
  if (!d.widgets.some((w) => w === 'todo' || w === 'notes')) return; const k = await run('widgets.kept'); if (unsaved === null && document.activeElement !== text) text.value = k.notes; clear.hidden = !k.todo.some((t) => t.done);
  const focused = items.contains(document.activeElement) ? document.activeElement.dataset.key : ''; items.replaceChildren(...k.todo.map((t) => { const c = h('input', { type: 'checkbox', checked: t.done, 'data-key': `c${t.id}`, onchange: () => run('widgets.todo', 'set', t.id, { done: c.checked }) }); return h('li', { class: t.done ? 'done' : '' }, h('label', {}, c, h('span', {}, t.text)), iconButton('x', `Remove ${t.text}`, () => run('widgets.todo', 'remove', t.id), { size: 14 })); })); if (focused) items.querySelector(`[data-key="${focused}"]`)?.focus();
}

// ---- the page
async function draw() {
  d = await run('newtab.load'); const pic = d.background.startsWith('data:'); document.body.classList.toggle('picture', pic); document.body.style.background = pic ? `center / cover no-repeat fixed url("${d.background}")` : d.background; const old = $('#search'); const typed = old?.value || '', focused = document.activeElement; const has = (w) => d.widgets.includes(w);
  const input = h('input', { id: 'search', 'aria-label': 'Search', placeholder: 'Search', value: typed, autocomplete: 'off', spellcheck: 'false' });
  // Bookmarks first, then often visited sites that aren't bookmarked.
  const host = (u) => { try { return new URL(u).host; } catch { return u; } }; const have = new Set(d.bookmarks.map((b) => host(b.url))); const sites = d.private || d.show === 'blank' ? [] : [...d.bookmarks, ...d.top.filter((t) => !have.has(t.host))].slice(0, 12);
  const note = d.private ? h('section', { class: 'private' }, h('h1', {}, 'Private window'), line('Pages you open here aren’t added to history, and cookies are deleted when you close the last private window. Files you download and bookmarks you add are kept.'), line('This doesn’t hide you from the sites you visit, your internet provider, or whoever runs your network.')) : null;
  const open = (e, b) => { e.preventDefault(); run('open', b.url, { newTab: e.ctrlKey || e.button === 1 }); };
  clock.time.hidden = clock.date.hidden = !has('clock'); sky.hidden = !has('weather'); document.body.classList.toggle('low', has('todo') || has('notes')); document.body.style.color = pic || !d.background ? '' : light(d.background) ? '#1b1b1b' : '#fff';
  app.replaceChildren(...[(has('clock') || has('weather')) && head, note, (d.show === 'all' || (d.private && d.show !== 'sites')) && h('form', { class: 'find', role: 'search', onsubmit: (e) => { e.preventDefault(); if (input.value.trim()) run('newtab.go', input.value); } }, input),
    sites.length && h('ul', { class: 'sites', 'aria-label': 'Sites' }, sites.map((b) => h('li', {}, h('button', { type: 'button', title: b.url, onclick: (e) => open(e, b), onauxclick: (e) => { if (e.button === 1) open(e, b); } }, h('span', { class: 'tile' }, favicon(b.favicon)), h('span', {}, b.title || b.host))))),
    (has('todo') || has('notes')) && h('div', { class: 'desk' }, has('todo') && todo, has('notes') && notes), !d.private && h('div', { id: 'customise' }, iconButton('sliders-horizontal', 'Customise this page', () => run('newtab.customise')))].filter(Boolean));
  if (focused === old) { if (old) input.focus(); } else if (focused !== document.body && focused?.isConnected) focused.focus();
  if (has('clock')) tick(); else clearTimeout(ticking); weather(); kept();
}
const light = (hex) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 140; };
window.browser.on('settings', draw); window.browser.on('bookmarks', draw); window.browser.on('widgets', kept); setInterval(() => { if (!document.hidden) weather(); }, 5 * 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden && d) { if (d.widgets.includes('clock')) tick(); weather(); kept(); } }); draw();
