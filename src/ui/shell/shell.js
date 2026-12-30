import { $, h, icon, favicon, iconButton } from '/lib/dom.js';
const { run, on } = window.browser;
const input = $('#input'), address = $('#address'), tabsEl = $('#tabs'), barEl = $('#bar');
let state = null, editing = false, closing = 0, rows = 0, selected = 0, typed = '', texts = [], drag = null;

// ---- toolbar
const nav = { back: iconButton('arrow-left', 'Back (Alt+Left)', () => run('action', 'back')), forward: iconButton('arrow-right', 'Forward (Alt+Right)', () => run('action', 'forward')),
  reload: iconButton('rotate-cw', 'Reload (Ctrl+R)', () => run(state.loading ? 'stop' : 'action', 'reload')), home: iconButton('house', 'Home (Alt+Home)', () => run('action', 'home')) };
$('#new').append(iconButton('plus', 'New tab (Ctrl+T)', () => run('action', 'new-tab')));
const star = iconButton('star', 'Bookmark this page (Ctrl+D)', () => run('panel.bookmark', below(star, 'right'))); $('#star').append(star);
const downloads = iconButton('download', 'Downloads', () => run('panel.downloads', below(downloads, 'right')), { id: 'downloads-button' });
const menu = iconButton('ellipsis-vertical', 'Menu', () => { const r = menu.getBoundingClientRect(); run('menu.main', { x: r.left, y: r.bottom + 4 }); }, { id: 'menu-button', 'aria-haspopup': 'menu' });
const act = (name, label, id) => iconButton(name, label, () => run('action', id));
const ITEMS = { ...nav, address, downloads, 'new-tab': act('plus', 'New tab', 'new-tab'), find: act('search', 'Find in page', 'find'), print: act('printer', 'Print', 'print'), bookmarks: act('bookmark', 'Bookmarks', 'bookmarks'), history: act('clock', 'History', 'history'), protection: act('shield-check', 'Ad and tracker blocking', 'protection'), passwords: act('key-round', 'Passwords', 'passwords'), extensions: act('puzzle', 'Extensions', 'extensions'), screenshot: act('crop', 'Take a screenshot', 'screenshot'), 'split-view': act('columns-2', 'Split view', 'split-view'), pip: act('picture-in-picture-2', 'Pop out video', 'pip'), performance: act('gauge', 'Performance', 'performance'), 'search-tabs': act('layers', 'Search tabs', 'search-tabs'), 'full-screen': act('maximize', 'Full screen', 'full-screen') };
const toolbar = $('#toolbar'), who = $('#who'); toolbar.append(menu); who.onclick = () => run('profiles.menu', { x: who.getBoundingClientRect().left, y: who.getBoundingClientRect().bottom + 6 });
/** Put the buttons in the order chosen in Settings. The update notice, badges and menu always close the row. */
let order = ''; function arrange(list) { const key = list.join(); if (key === order) return; order = key; const had = document.activeElement === input; for (const [k, el] of Object.entries(ITEMS)) if (!list.includes(k)) el.remove(); const first = $('#offer'); for (const k of list) toolbar.insertBefore(ITEMS[k], first); if (had) input.focus(); }
const login = iconButton('key-round', 'Saved logins for this site', () => run('panel.logins', below(login, 'right'))); $('#login').append(login); const reader = iconButton('book-open', 'Reader view', () => run('reader.toggle')); $('#reader').append(reader); const shield = $('#shield'); shield.onclick = () => run('panel.shield', below(shield, 'right')); $('#private').append(icon('hat-glasses', 16), 'Private');
$('#update').onclick = () => run('update.install'); $('#site').onclick = () => run('panel.site', below($('#site'), 'left')); $('#zoom').onclick = () => run('action', 'zoom-reset'); $('#revive').onclick = () => run('action', 'reload');
$('#offer').onclick = () => run('extension.add');
/** One button for each extension that has one. Kept in place between redraws, so a click is never lost. */
const extras = new Map(); function drawExtensions(list) {
  const ids = new Set(list.map((x) => x.id)); for (const [id, el] of extras) if (!ids.has(id)) { el.remove(); extras.delete(id); }
  list.forEach((x, i) => { let b = extras.get(x.id); if (!b) { b = h('button', { class: 'icon-button extension', type: 'button', onclick: () => run('extension.press', x.id, below(b, 'right')), oncontextmenu: (e) => { e.preventDefault(); const p = below(b, 'left'); run('extension.menu', x.id, { x: p.x, y: p.y }); } }, h('span', { class: 'pic' }), h('span', { class: 'badge' })); extras.set(x.id, b); }
    const key = JSON.stringify(x); if (b.key !== key) { b.key = key; b.title = x.title; b.setAttribute('aria-label', x.text ? `${x.title}, ${x.text}` : x.title); b.classList.toggle('off', !x.enabled); $('.pic', b).replaceChildren(x.icon ? h('img', { src: x.icon, alt: '', draggable: 'false' }) : icon('puzzle')); const n = $('.badge', b); n.hidden = !x.text; n.textContent = x.text; n.style.background = x.color; n.style.color = x.ink || (x.color ? '#fff' : ''); }
    if ($('#extensions').children[i] !== b) $('#extensions').insertBefore(b, $('#extensions').children[i] || null); });
}
function below(el, align) { const r = el.getBoundingClientRect(); return { x: align === 'right' ? r.right : r.left, y: r.bottom + 6, align }; }

// ---- address bar
function show() {
  if (editing) return; input.value = state.url; const shown = $('#shown'); const text = state.display; shown.replaceChildren();
  if (/^https?:/.test(state.url)) { const cut = text.search(/[/?#]/); shown.append(h('b', {}, cut < 0 ? text : text.slice(0, cut)), cut < 0 ? '' : text.slice(cut)); } else shown.append(text);
}
function edit(onoff) { editing = onoff; address.classList.toggle('editing', onoff); if (!onoff) { rows = 0; show(); } }
input.addEventListener('focus', () => { clearTimeout(closing); edit(true); setTimeout(() => input.select()); });
input.addEventListener('blur', () => { edit(false); closing = setTimeout(() => run('omnibox.close'), 120); }); // leaves time for a click on a suggestion
let keyed = 0; // how many times the text has been changed
input.addEventListener('input', async (e) => { keyed++;
  typed = input.value; selected = 0; const asked = typed; const r = address.getBoundingClientRect();
  const res = await run('omnibox.query', typed, { x: r.left, y: r.bottom + 4, width: r.width }); if (input.value !== asked) return;
  rows = res.rows; texts = res.texts || [];
  const adding = e.inputType?.startsWith('insert') && !e.isComposing && input.selectionStart === asked.length;
  if (adding && res.complete && res.complete.length > asked.length) { input.value = asked + res.complete.slice(asked.length); input.setSelectionRange(asked.length, input.value.length); }
});
input.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows) { e.preventDefault(); selected = (selected + (e.key === 'ArrowDown' ? 1 : -1) + rows) % rows; input.value = selected ? texts[selected] : typed; run('omnibox.select', selected); }
  else if (e.key === 'Escape') { if (rows) { rows = 0; run('omnibox.close'); } else { edit(false); run('focus.page'); } }
  else if (e.key === 'Enter') { e.preventDefault(); go(e.altKey || e.ctrlKey); }
});
address.addEventListener('submit', (e) => { e.preventDefault(); });
async function go(newTab) {
  const text = input.value; const before = keyed; const useRow = rows > 0 && (selected > 0 || text === typed || input.selectionStart < text.length); rows = 0;
  await (useRow ? run('omnibox.pick', selected, { newTab, text }) : run('omnibox.submit', text, { newTab })); if (keyed === before) input.blur(); // unless something new is already being typed
}

// ---- tabs
const tabEls = new Map(); let shownId = null;
tabsEl.addEventListener('wheel', (e) => { if (!state.side) tabsEl.scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
/** Where a tab or group tag sits in the strip, ignoring any drag. Screen positions (getBoundingClientRect) can be a
 *  few mouse moves old while something is being dragged, so a drop is worked out from this plus how far the mouse went. */
const middle = (el) => (state.side ? el.offsetTop + el.offsetHeight / 2 : el.offsetLeft + el.offsetWidth / 2);
const start = (el) => (state.side ? el.offsetTop : el.offsetLeft);
/** Follow the mouse until the button is let go, wherever it is. Element capture alone isn't enough: it's lost if the page takes focus. */
function track(el, e, follow, end) {
  const stop = new AbortController(); const on = (type, fn) => addEventListener(type, (x) => { if (x.pointerId === e.pointerId) fn(x); }, { capture: true, signal: stop.signal }); const finish = (x, cancelled) => { stop.abort(); end(x, cancelled); };
  el.setPointerCapture(e.pointerId); on('pointermove', (x) => { if (x.buttons & 1) { if (!el.hasPointerCapture(x.pointerId)) el.setPointerCapture(x.pointerId); follow(x); } else finish(x, false); }); // let go somewhere we couldn't see
  on('pointerup', (x) => { follow(x); finish(x, false); }); on('pointercancel', (x) => finish(x, true)); // a quick release can come before the last move
}
function makeTab(id) {
  const el = h('div', { class: 'tab', role: 'tab', tabindex: '-1', onauxclick: (e) => { if (e.button === 1) run('tab.close', id); }, oncontextmenu: (e) => { e.preventDefault(); run('tab.menu', id); } });
  const lead = h('span', { class: 'lead' }), title = h('span', { class: 'title' });
  const small = (name, label, onclick, o = {}) => h('span', { class: `icon-button ${o.class || ''}`, title: label, onclick }, icon(name, o.size || 16)); // not buttons: a tab is one control. Ctrl+W, Delete and its menu do the same
  const sound = small('volume-2', 'Mute tab', (e) => { e.stopPropagation(); run('tab.mute', id); }); const close = small('x', 'Close tab', (e) => { e.stopPropagation(); run('tab.close', id); }, { class: 'close', size: 14 });
  const lock = h('span', { class: 'lock', title: 'Locked' }, icon('lock', 12)); el.append(lead, title, sound, lock, close);
  el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  el.addEventListener('pointerdown', (e) => { if (e.button !== 0 || e.target.closest('.icon-button')) return; run('tab.activate', id); drag = { id, el, at: state.side ? e.clientY : e.clientX, moved: false }; track(el, e, follow, (_x, cancelled) => { if (!cancelled) drop(); else if (drag?.el === el) { drag = null; el.classList.remove('dragging'); el.style.translate = ''; } }); });
  const follow = (e) => {
    if (drag?.el !== el) return; const d = (state.side ? e.clientY : e.clientX) - drag.at; if (!drag.moved && Math.abs(d) < 6) return; drag.moved = true; drag.by = d; el.classList.add('dragging'); el.style.translate = state.side ? `0 ${d}px` : `${d}px`;
  };
  const drop = () => {
    if (drag?.el !== el) return; const { moved, by } = drag; drag = null; el.classList.remove('dragging');
    if (moved) { const c = middle(el) + by; el.style.translate = ''; const to = [...tabsEl.querySelectorAll('.tab')].filter((x) => x !== el && middle(x.hidden ? chips.get(x.dataset.group).el : x) < c).length; run('tab.move', id, to); }
  };
  return { el, lead, title, sound, close, key: '' };
}
// A group's name tag: click to fold it, right-click to edit, drag to move the whole group.
const chips = new Map();
function makeChip(id) {
  const name = h('span'); const el = h('div', { class: 'chip', role: 'button', tabindex: '-1', oncontextmenu: (e) => { e.preventDefault(); editGroup(id); } }, name); let at = null, moved = false, by = 0; const pos = (e) => (state.side ? e.clientY : e.clientX);
  el.addEventListener('pointerdown', (e) => { if (e.button === 0) { at = pos(e); moved = false; track(el, e, follow, end); } });
  const follow = (e) => { if (at === null) return; const d = pos(e) - at; if (!moved && Math.abs(d) < 6) return; moved = true; by = d; for (const x of [el, ...tabsEl.querySelectorAll(`.tab[data-group="${id}"]`)]) { x.style.translate = state.side ? `0 ${d}px` : `${d}px`; x.classList.add('dragging'); } };
  const end = (e, cancel) => { if (at === null) return; at = null; const c = start(el) + by; for (const x of [el, ...tabsEl.querySelectorAll(`.tab[data-group="${id}"]`)]) { x.style.translate = ''; x.classList.remove('dragging'); } if (cancel) return; const g = state.groups.find((x) => x.id === id); if (!moved) { run('group.collapse', id, !g.collapsed); return; }
    run('group.move', id, [...tabsEl.querySelectorAll('.tab')].filter((x) => x.dataset.group !== id && middle(x.hidden ? chips.get(x.dataset.group).el : x) < c).length); };
  return { el, name };
}
// Arrow keys move between tabs, Home and End jump, Delete closes.
tabsEl.addEventListener('keydown', (e) => { const open = [...tabsEl.querySelectorAll('.tab')].filter((x) => !x.hidden); const i = open.indexOf(document.activeElement); if (i < 0) return; const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: open.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); open[(to + open.length) % open.length].focus(); } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run('tab.activate', Number(document.activeElement.dataset.id)); } else if (e.key === 'Delete') { const next = open[i + 1] || open[i - 1]; run('tab.close', Number(document.activeElement.dataset.id)); next?.focus(); } });

// ---- two tabs side by side: which half is in use, and the bar between them
const divider = $('#divider'), ring = $('#ring'); let pulling = null;
function drawSplit(s) {
  divider.hidden = ring.hidden = !s.split; if (!s.split) return; const w = $('#page').clientWidth - 8; const left = Math.round(w * (pulling ?? s.split.ratio)); divider.style.left = `${left}px`; divider.setAttribute('aria-valuenow', String(Math.round(s.split.ratio * 100))); const first = s.activeId === s.split.left; ring.style.left = `${first ? 0 : left + 8}px`; ring.style.width = `${first ? left : w - left}px`;
}
divider.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; const box = $('#page').getBoundingClientRect(); const at = (x) => Math.max(.2, Math.min(.8, (x.clientX - box.left - 4) / (box.width - 8))); let queued = false; track(divider, e, (x) => { pulling = at(x); if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (pulling !== null) run('split.ratio', pulling); }); } }, (_x, cancelled) => { const r = pulling; pulling = null; if (!cancelled && r !== null) run('split.ratio', r); }); });
divider.addEventListener('dblclick', () => run('split.ratio', .5)); divider.addEventListener('keydown', (e) => { const d = { ArrowLeft: -.05, ArrowRight: .05 }[e.key]; if (d) { e.preventDefault(); run('split.ratio', state.split.ratio + d); } });
new ResizeObserver(() => { if (state) drawSplit(state); }).observe($('#page'));
function editGroup(id) { const c = chips.get(id); if (c) run('panel.group', id, below(c.el, 'left')); }
const PAGE_ICON = { newtab: 'plus', settings: 'settings', history: 'clock', bookmarks: 'bookmark', downloads: 'download', protection: 'shield', passwords: 'key-round', extensions: 'puzzle', reader: 'book-open', performance: 'gauge' };
function drawTabs() {
  const ids = new Set(state.tabs.map((t) => t.id)); for (const [id, t] of tabEls) if (!ids.has(id)) { t.el.remove(); tabEls.delete(id); }
  const groups = new Map((state.groups || []).map((g) => [g.id, g])); for (const [id, c] of chips) if (!groups.has(id)) { c.el.remove(); chips.delete(id); }
  let at = 0; let last = null; const put = (el) => { if (tabsEl.children[at] !== el) tabsEl.insertBefore(el, tabsEl.children[at] || null); at++; };
  state.tabs.forEach((t) => {
    let v = tabEls.get(t.id); if (!v) { v = makeTab(t.id); v.el.dataset.id = t.id; tabEls.set(t.id, v); } const g = groups.get(t.group);
    if (g && last !== g.id) { let c = chips.get(g.id); if (!c) { c = makeChip(g.id); chips.set(g.id, c); } c.name.textContent = g.name; c.el.className = `chip c-${g.color}${g.name ? '' : ' unnamed'}`; const n = state.tabs.filter((x) => x.group === g.id).length; c.el.dataset.count = g.collapsed ? n : ''; c.el.title = `${g.name || 'Group'}: ${n} ${n === 1 ? 'tab' : 'tabs'}. Click to ${g.collapsed ? 'open' : 'fold'}, right-click to edit`; c.el.setAttribute('aria-expanded', String(!g.collapsed)); put(c.el); }
    last = t.group; put(v.el); v.el.hidden = !!g?.collapsed; v.el.dataset.group = t.group || ''; for (const k of [...v.el.classList]) if (k.startsWith('c-')) v.el.classList.remove(k); if (g) v.el.classList.add(`c-${g.color}`); v.el.classList.toggle('grouped', !!g); v.el.classList.toggle('pinned', t.pinned); v.el.classList.toggle('locked', t.locked);
    const key = `${t.loading}|${t.favicon}|${t.page}`; if (key !== v.key) { v.key = key; v.lead.replaceChildren(t.loading ? h('span', { class: 'spinner' }) : t.page ? h('span', { class: 'favicon' }, icon(PAGE_ICON[t.page], 15)) : favicon(t.favicon)); }
    if (v.title.textContent !== t.title) { v.title.textContent = t.title; v.el.title = t.title; }
    v.el.setAttribute('aria-selected', t.id === state.activeId); v.el.tabIndex = t.id === state.activeId ? 0 : -1; const half = !!state.split && [state.split.left, state.split.right].includes(t.id); v.el.classList.toggle('split', half); const said = [t.title, t.pinned && 'pinned', t.locked && 'locked', t.audible && !t.muted && 'playing sound', t.muted && 'muted', half && 'in split view'].filter(Boolean).join(', '); if (v.said !== said) { v.said = said; v.el.setAttribute('aria-label', said); } v.el.classList.toggle('asleep', t.asleep);
    v.sound.hidden = !(t.audible || t.muted); if (v.muted !== t.muted) { v.muted = t.muted; v.sound.replaceChildren(icon(t.muted ? 'volume-x' : 'volume-2', 14)); v.sound.title = t.muted ? 'Unmute tab' : 'Mute tab'; }
  });
  tight(); if (shownId !== state.activeId) { shownId = state.activeId; tabEls.get(shownId)?.el.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }
}
const tight = () => tabsEl.classList.toggle('tight', !!state && !state.side && tabsEl.clientWidth / state.tabs.filter((t) => !t.pinned).length < 90);

// ---- bookmarks bar
let barKey = '';
function drawBar() {
  barEl.hidden = !state.bar; const key = JSON.stringify(state.bar); if (!state.bar || key === barKey) return; barKey = key;
  barEl.replaceChildren(...(state.bar.length ? state.bar.map((b) => {
    const el = h('button', { type: 'button', title: b.title, onclick: (e) => run('bar.open', b.id, below(el, 'left'), e.ctrlKey), onauxclick: (e) => { if (e.button === 1 && !b.folder) run('bar.open', b.id, below(el, 'left'), true); }, oncontextmenu: (e) => { e.preventDefault(); run('menu.bookmark', b.id); } }, favicon(b.favicon, b.folder ? 'folder' : 'globe'), h('span', { class: 't' }, b.title)); return el;
  }) : [h('p', {}, 'Press Ctrl+D on any page to keep it here.')]));
}

// ---- everything else
const SITE = { secure: ['lock', '', 'Connection is encrypted'], insecure: ['shield-exclamation-point', 'Not secure', 'Connection is not encrypted'], broken: ['triangle-exclamation-point', 'Not private', 'Certificate problem'], harmful: ['triangle-exclamation-point', 'Harmful', 'This site was blocked'], nohttps: ['shield-exclamation-point', 'No encryption', 'This site has no secure version'], internal: ['settings', '', 'Part of the browser'], none: ['search', '', 'Page information'] };
function draw(s) {
  state = s; drawTabs(); drawBar(); show();
  arrange(s.toolbar); nav.back.disabled = !s.canBack; nav.forward.disabled = !s.canForward;
  who.hidden = !s.who; if (s.who) { who.textContent = [...s.who.name][0].toUpperCase(); who.title = `Profile: ${s.who.name}`; who.style.background = s.who.color; }
  document.body.classList.toggle('compact', s.compact); if (s.compact) { const t = s.tabs[0]?.title || ''; $('#drag').textContent = /^https?:/.test(s.url) ? `${s.display}  ${t}` : t; } // a website always shows its address
  $('#links').hidden = !s.linkBar || s.compact; document.body.classList.toggle('material', s.material);
  nav.reload.replaceChildren(icon(s.loading ? 'x' : 'rotate-cw')); nav.reload.title = s.loading ? 'Stop' : 'Reload (Ctrl+R)';
  const [ic, text, label] = s.page === 'newtab' ? SITE.none : SITE[s.security]; const site = $('#site'); site.replaceChildren(icon(ic, 15), ...(text ? [text] : [])); site.title = label; site.setAttribute('aria-label', label); site.className = ['insecure', 'broken', 'harmful', 'nohttps'].includes(s.security) ? 'warn' : ''; site.disabled = s.page === 'newtab';
  star.classList.toggle('on', s.bookmarked); star.hidden = !s.canBookmark || !s.star; star.title = s.bookmarked ? 'Edit bookmark (Ctrl+D)' : 'Bookmark this page (Ctrl+D)';
  shield.hidden = !s.shield || (!s.showShield && !s.shield.popups); if (s.shield) { const { on, count, popups } = s.shield; const text = popups ? (popups === 1 ? 'Pop-up blocked' : `${popups} pop-ups blocked`) : count ? String(count) : ''; shield.replaceChildren(icon(on ? 'shield' : 'shield-off', 15), ...(text ? [text] : [])); shield.className = popups ? 'note' : on ? '' : 'off'; shield.title = on ? `${count} blocked on this page` : 'Blocking is off here'; shield.setAttribute('aria-label', shield.title); }
  drawExtensions(s.extensions); const offer = $('#offer'); offer.hidden = !s.offer; if (s.offer) { offer.textContent = s.offer.busy ? 'Adding' : s.offer.have ? 'Added' : 'Add to this browser'; offer.disabled = s.offer.busy; }
  reader.hidden = !s.reader; reader.classList.toggle('on', s.reader === 'on'); reader.title = s.reader === 'on' ? 'Leave reader view' : 'Reader view'; reader.setAttribute('aria-pressed', String(s.reader === 'on')); drawSplit(s);
  login.hidden = !s.login; $('#update').hidden = !s.update; $('#private').hidden = !s.private;
  const z = $('#zoom'); z.hidden = s.zoom === 100; z.textContent = `${s.zoom}%`;
  downloads.hidden = !s.hasDownloads; downloads.querySelector('progress')?.remove(); if (s.downloads.active) { const p = h('progress', { 'aria-label': 'Download progress' }); p.value = s.downloads.progress; downloads.append(p); }
  document.body.classList.toggle('side', s.side); document.body.classList.toggle('maximized', s.maximized); $('#crashed').hidden = !s.crashed; document.body.classList.toggle('fullscreen', s.fullscreen);
}
on('edit-group', editGroup); on('locked', (id) => { const e = tabEls.get(id)?.el; e?.animate([{ translate: '0' }, { translate: '-3px' }, { translate: '3px' }, { translate: '0' }], { duration: 180, iterations: 2 }); });
on('link', (url) => { $('#links').textContent = url; });
const grip = $('#resize'); grip.addEventListener('pointerdown', (e) => { grip.setPointerCapture(e.pointerId); const move = (m) => document.documentElement.style.setProperty('--side', `${Math.max(160, Math.min(420, m.clientX))}px`); const up = (m) => { grip.removeEventListener('pointermove', move); run('sidebar.width', m.clientX); }; grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up, { once: true }); });
on('state', draw); on('focus-address', () => { input.focus(); input.select(); });
const sendInset = () => { tight(); const r = $('#page').getBoundingClientRect(); if (!state?.fullscreen) run('inset', { top: r.top, left: r.left, right: innerWidth - r.right, bottom: innerHeight - r.bottom }); };
new ResizeObserver(sendInset).observe($('#page')); addEventListener('resize', tight);
draw(await run('ready'));

// A blinking caret redraws the window twice a second for ever. After ten quiet seconds it holds still.
let quiet; const stir = () => { input.classList.remove('still'); clearTimeout(quiet); quiet = setTimeout(() => input.classList.add('still'), 10000); }; for (const t of ['focus', 'input', 'keydown', 'pointerdown']) input.addEventListener(t, stir);
