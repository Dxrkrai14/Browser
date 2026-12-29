import { $, h, icon, favicon, iconButton, downloadRow, tagField } from '/lib/dom.js';
const { run, on } = window.browser; const panel = $('#panel'); let kind = null, forced = null;
const measure = () => { if (kind) { const r = panel.getBoundingClientRect(); const n = Math.max(panel.scrollHeight, r.height); run('overlay.size', { width: Math.ceil(r.width) + 32, height: Math.ceil(n) + 18 }); } };
new ResizeObserver(measure).observe(panel);
const close = () => run('overlay.close'); const button = (t, onclick, cls = '', type = 'button') => h('button', { class: `button ${cls}`, type, onclick }, t);
const guard = (p) => p.catch((e) => { panel.querySelector('.error')?.remove(); panel.append(h('p', { class: 'error', role: 'alert' }, e.message)); });
const TYPE = { search: 'search', go: 'globe', history: 'clock', bookmark: 'star', tab: 'panel-top' };
const ASK = { camera: 'camera', microphone: 'mic', geolocation: 'map-pin', notifications: 'bell', 'clipboard-read': 'clipboard' };

const PANELS = {
  suggest({ rows, selected }) {
    panel.setAttribute('role', 'listbox');
    return rows.map((r, i) => h('div', { class: 'row', role: 'option', 'aria-selected': String(i === selected), onpointerdown: (e) => { if (e.button < 2) { e.preventDefault(); run('omnibox.pick', i, { newTab: e.ctrlKey || e.button === 1 }); } } },
      ['search', 'tab'].includes(r.type) || !r.favicon ? h('span', { class: 'favicon' }, icon(TYPE[r.type], 15)) : favicon(r.favicon), h('span', { class: 'title' }, r.title), h('span', { class: 'detail' }, r.detail)));
  },
  permission({ promptId, origin, names, labels }) {
    const box = h('input', { type: 'checkbox', checked: true }); const answer = (allow) => run('prompt.answer', promptId, { allow, remember: names.length > 0 && box.checked });
    let host = origin; try { host = new URL(origin).host; } catch { /* already words */ }
    return [h('h2', {}, host), h('span', { class: 'muted' }, 'wants to'), h('ul', { class: 'asks' }, labels.map((l, i) => h('li', {}, icon(ASK[names[i]] || 'external-link', 18), l))), names.length ? h('label', { class: 'check' }, box, 'Remember for this site') : null, h('div', { class: 'actions' }, button('Don’t allow', () => answer(false)), button('Allow', () => answer(true), 'primary'))];
  },
  login({ promptId, host, realm, proxy }) {
    const user = h('input', { class: 'field', autocomplete: 'off' }), password = h('input', { class: 'field', type: 'password' }); setTimeout(() => user.focus(), 30);
    return h('form', { onsubmit: (e) => { e.preventDefault(); run('prompt.answer', promptId, { user: user.value, password: password.value }); } }, h('h2', {}, `Sign in to ${host}`), h('p', { class: 'muted' }, proxy ? 'Your network’s proxy is asking for this.' : realm ? `The site says: “${realm}”` : 'The site is asking for this.'),
      h('label', { class: 'stack' }, 'User name', user), h('label', { class: 'stack' }, 'Password', password), h('div', { class: 'actions' }, button('Cancel', () => run('prompt.answer', promptId, null)), button('Sign in', null, 'primary', 'submit')));
  },
  bookmark({ bookmark: b, fresh, folders, tags }) {
    const labels = tagField(b.tags || '', tags);
    const title = h('input', { class: 'field', value: b.title }); const parent = h('select', { class: 'field' }, folders.map((f) => h('option', { value: String(f.id) }, `${'\u2003'.repeat(f.depth)}${f.title}`))); parent.value = String(b.parent); setTimeout(() => title.select(), 30);
    return h('form', { onsubmit: (e) => { e.preventDefault(); guard((async () => { await run('bookmarks.update', b.id, { title: title.value.trim() || b.url, tags: labels.value() }); if (Number(parent.value) !== b.parent) await run('bookmarks.move', b.id, Number(parent.value)); close(); })()); } },
      h('h2', {}, fresh ? 'Bookmark added' : 'Edit bookmark'), h('p'), h('label', { class: 'stack' }, 'Name', title), h('label', { class: 'stack' }, 'Folder', parent), labels.el, h('div', { class: 'actions' }, button('Remove', () => { run('bookmarks.remove', b.id); close(); }, 'danger left'), button('Done', null, 'primary', 'submit')));
  },
  site({ security, host, page, cert, host2, permissions, canClear }) {
    const text = { secure: ['Connection is encrypted', 'Others on your network can’t read or change what you send to this site.'], insecure: ['Connection isn’t encrypted', 'Anyone on the network between you and this site can read what you send. Don’t enter passwords or card numbers.'], internal: ['Part of the browser', 'This page comes from the browser itself, not the internet.'], none: ['No connection details', 'This page wasn’t loaded over the web.'],
      harmful: ['Blocked: harmful site', `${host2} is on a list of sites that spread malware or scams.`], nohttps: ['No secure version', `${host2} can only be opened without encryption. Don’t enter passwords or card numbers there.`],
      broken: ['Certificate can’t be trusted', `${cert?.host} sent a certificate from “${cert?.issuer || 'an unknown issuer'}” (${cert?.error}).`] }[security];
    return [h('h2', {}, host || 'This page'), h('p', {}, h('strong', {}, text[0]), h('br'), h('span', { class: 'muted' }, text[1])), ...permissions.map((p) => { const s = h('select', { class: 'field', 'aria-label': p.label, onchange: () => run('site.permission', p.name, { allow: true, block: false, ask: null }[s.value]) }, h('option', { value: 'allow' }, 'Allow'), h('option', { value: 'block' }, 'Block'), h('option', { value: 'ask' }, 'Ask')); s.value = p.allow ? 'allow' : 'block'; return h('div', { class: 'perm' }, h('span', {}, p.label[0].toUpperCase() + p.label.slice(1)), s); }),
      h('div', { class: 'actions' }, canClear && !['broken', 'harmful', 'nohttps'].includes(security) ? button('Clear cookies and site data', () => guard(run('site.clear'))) : null, security === 'broken' ? button('Open anyway until I quit', () => run('site.trust'), 'danger') : null, ['harmful', 'nohttps'].includes(security) ? button('Open anyway', () => run('site.openAnyway'), 'danger') : null)];
  },
  shield({ site, everywhere, on, third, cookies, count, hosts, popups, popupsAllowed }) {
    const flip = (label, note, value, rule) => { const c = h('input', { type: 'checkbox', checked: value, onchange: () => guard(run('shield.set', rule, c.checked)) }); return h('label', { class: 'flip' }, h('span', {}, h('strong', {}, label), h('span', { class: 'muted small' }, note)), c); };
    return [h('h2', {}, site), h('p', { class: 'muted' }, !everywhere ? 'Blocking is turned off for every site in Settings.' : on ? `${count} ${count === 1 ? 'request' : 'requests'} blocked on this page` : 'Blocking is off for this site'),
      hosts.length ? h('ul', { class: 'hosts' }, hosts.map(([name, n]) => h('li', {}, h('span', {}, name), h('span', { class: 'muted' }, n)))) : null,
      popups.length ? h('div', { class: 'popups' }, h('strong', {}, 'Pop-ups held back'), popups.slice(-4).map((u, i) => h('div', { class: 'perm' }, h('span', { class: 'cut', title: u }, u.replace(/^https?:\/\//, '')), button('Open', () => run('shield.popup', Math.max(0, popups.length - 4) + i))))) : null,
      everywhere ? flip('Block ads and trackers', 'Turn off if this site doesn’t work', on, 'blocking') : null, third ? flip('Allow third-party cookies', 'Some sign-in and payment steps need them', cookies, 'cookies') : null, flip('Allow pop-ups', 'On this site only', popupsAllowed, 'popups'),
      h('div', { class: 'actions' }, button('Blocking details', () => run('action', 'protection')))];
  },
  logins({ rows, fresh, locked, host }) {
    panel.className = 'tabs'; const pick = (fn) => ({ onpointerdown: (e) => { if (e.button === 0) { e.preventDefault(); fn(); } }, onkeydown: (e) => { if (e.key === 'Enter') fn(); }, tabindex: '0' }); // pointerdown: the page's field loses focus on a full click
    return [...rows.map((r) => h('div', { class: 'row login', role: 'button', ...pick(() => run('login.pick', r.id)) }, h('span', { class: 'favicon' }, icon('key-round', 15)), h('span', { class: 'title' }, r.username || 'No user name'), h('span', { class: 'detail' }, r.exact ? '' : `Saved for ${r.host}`))),
      fresh ? h('div', { class: 'row', role: 'button', ...pick(() => run('login.suggest')) }, h('span', { class: 'favicon' }, icon('refresh-cw', 15)), h('span', { class: 'title' }, 'Use a strong password')) : null, locked ? h('div', { class: 'row', role: 'button', ...pick(() => run('login.manage')) }, h('span', { class: 'favicon' }, icon('lock', 15)), h('span', { class: 'title' }, 'Unlock your passwords')) : null,
      !rows.length && !fresh && !locked ? h('p', { class: 'muted' }, `No login saved for ${host}.`) : null, h('div', { class: 'row muted small', role: 'button', ...pick(() => run('login.manage')) }, 'Manage passwords')];
  },
  'save-login'({ promptId, host, username, users, update, length }) {
    const user = h('input', { class: 'field', value: username || users[0] || '', autocomplete: 'off' }); if (users.length) user.setAttribute('list', 'users'); const answer = (a) => run('prompt.answer', promptId, a);
    return h('form', { onsubmit: (e) => { e.preventDefault(); answer({ username: user.value }); } }, h('h2', {}, update ? 'Update password?' : 'Save password?'), h('p', { class: 'muted' }, host), h('label', { class: 'stack' }, 'User name', user), users.length ? h('datalist', { id: 'users' }, users.map((u) => h('option', { value: u }))) : null, h('label', { class: 'stack' }, 'Password', h('input', { class: 'field', value: '•'.repeat(Math.min(24, length)), disabled: true })),
      h('div', { class: 'actions' }, update ? null : h('button', { class: 'button left', type: 'button', onclick: () => answer({ never: true }) }, 'Never here'), button('Not now', () => answer(null)), button(update ? 'Update' : 'Save', null, 'primary', 'submit')));
  },
  extension({ promptId, name, icon: pic, words, lacking = [], update, more }) {
    const answer = (a) => run('prompt.answer', promptId, a); return [h('div', { class: 'who' }, pic ? h('img', { src: pic, alt: '', width: '32', height: '32' }) : icon('puzzle', 28), h('h2', {}, update ? `Update ${name}?` : more ? `${name} wants to do more` : `Add ${name}?`)),
      words.length ? h('p', { class: 'muted' }, more ? 'It would also be able to:' : 'It will be able to:') : h('p', { class: 'muted' }, 'It doesn’t ask for access to any site.'), h('ul', { class: 'can' }, words.map((w) => h('li', {}, w))), lacking.length ? h('p', { class: 'muted' }, `This browser doesn’t have ${lacking.join(', ')}, so parts of it may not work.`) : null,
      h('div', { class: 'actions' }, button(more ? 'Don’t allow' : 'Cancel', () => answer(false)), button(update ? 'Update' : more ? 'Allow' : 'Add extension', () => answer(true), 'primary'))];
  },
  note({ text }) { setTimeout(() => { if (kind === 'note') close(); }, 4500); return [h('p', { role: 'status', class: 'said' }, text)]; },
  screenshot({ whole }) { const b = (name, label, what) => h('button', { type: 'button', onclick: () => run('shot.take', what) }, icon(name, 16), label); setTimeout(() => panel.querySelector('button')?.focus(), 30); return [h('h2', {}, 'Take a screenshot'), h('div', { class: 'list pics' }, b('monitor', 'What you can see', 'visible'), whole ? b('scroll-text', 'The whole page', 'whole') : null, b('crop', 'Choose an area', 'area'))]; },
  area({ image }) {
    panel.className = 'area'; const box = h('div', { class: 'pick' }), hint = h('p', {}, 'Drag to choose an area. Esc cancels.'); let from = null; const at = (e) => ({ x: Math.max(0, Math.min(innerWidth, e.clientX)), y: Math.max(0, Math.min(innerHeight, e.clientY)) }); const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }); box.hidden = true;
    const cover = h('div', { class: 'cover', onpointerdown: (e) => { from = at(e); hint.hidden = true; e.currentTarget.setPointerCapture(e.pointerId); }, onpointermove: (e) => { if (!from) return; const r = rect(from, at(e)); box.hidden = false; Object.assign(box.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` }); }, onpointerup: (e) => { if (!from) return; const r = rect(from, at(e)); from = null; if (r.width < 4 || r.height < 4) { box.hidden = true; hint.hidden = false; } else run('shot.area', r); } }); return [h('img', { src: image, alt: '' }), cover, box, hint];
  },
  shot({ preview, width, height, size, cut }) {
    const said = h('p', { class: 'muted', role: 'status' }, cut ? `${size}. The page is very long, so the end was left off.` : size); const row = h('div', { class: 'actions' }); const copy = button('Copy', () => guard(run('shot.copy').then(() => { said.textContent = 'Copied'; }))); row.append(copy, button('Save', (e) => { e.target.disabled = true; guard(run('shot.save').then((f) => { said.textContent = `Saved as ${f.split(/[\\/]/).at(-1)}`; e.target.replaceWith(button('Show in folder', () => run('shot.show'))); })); }, 'primary')); return [h('img', { class: 'preview', src: preview, width: String(width), height: String(height), alt: 'The screenshot' }), said, row];
  },
  group({ group: g, colors, count }) {
    const name = h('input', { class: 'field', value: g.name, placeholder: 'Name this group', 'aria-label': 'Group name', maxlength: '60', oninput: () => run('group.edit', g.id, { name: name.value }), onkeydown: (e) => { if (e.key === 'Enter') close(); } }); setTimeout(() => name.select(), 30); const act = (what) => () => run('group.act', g.id, what);
    const dots = colors.map((c) => h('button', { type: 'button', class: `dot c-${c}`, title: c[0].toUpperCase() + c.slice(1), 'aria-label': `${c} colour`, 'aria-pressed': String(c === g.color), onclick: (e) => { run('group.edit', g.id, { color: c }); dots.forEach((d) => d.setAttribute('aria-pressed', String(d === e.currentTarget))); } }));
    return [name, h('div', { class: 'dots' }, dots), h('div', { class: 'list' }, h('button', { type: 'button', onclick: act('add') }, 'New tab in this group'), h('button', { type: 'button', onclick: act('ungroup') }, 'Ungroup'), h('button', { type: 'button', onclick: act('close') }, count === 1 ? 'Close its tab' : `Close all ${count} tabs`))];
  },
  tabs({ rows, closed, duplicates }) {
    panel.className = 'tabs'; let at = 0; const list = h('div', { role: 'listbox' }); let shown = [];
    const field = h('input', { placeholder: 'Search tabs', 'aria-label': 'Search tabs', oninput: () => { at = 0; draw(); }, onkeydown: (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; mark(); } } else if (e.key === 'Enter') shown[at]?.go(); } });
    const mark = () => [...list.querySelectorAll('.row')].forEach((r, i) => { r.setAttribute('aria-selected', String(i === at)); if (i === at) r.scrollIntoView({ block: 'nearest' }); });
    const row = (r, go, extra) => { shown.push({ go }); return h('div', { class: 'row', role: 'option', onclick: go }, favicon(r.favicon), h('span', { class: 'title' }, r.title), r.groupName ? h('span', { class: `tag c-${r.color}` }, r.groupName) : null, h('span', { class: 'detail' }, r.here ? 'This tab' : r.other ? `${r.url} (other window)` : r.url), extra); };
    const draw = () => { shown = []; const words = field.value.toLowerCase().split(/\s+/).filter(Boolean); const fits = (r) => words.every((w) => `${r.title} ${r.url} ${r.groupName || ''}`.toLowerCase().includes(w));
      const open = rows.filter(fits).map((r) => row(r, () => run('tabs.go', r.id), r.locked ? null : iconButton('x', `Close ${r.title}`, async (e) => { e.stopPropagation(); await run('tabs.close', r.id); rows = rows.filter((x) => x !== r); draw(); }, { size: 13 }))); const gone = closed.filter(fits).map((r) => row(r, () => run('tabs.reopen', r.n)));
      list.replaceChildren(...(open.length || gone.length ? [...open, ...(gone.length ? [h('h3', {}, 'Recently closed'), ...gone] : [])] : [h('p', { class: 'muted' }, 'No tab matches.')])); mark(); };
    draw(); setTimeout(() => field.focus(), 30); return [h('div', { class: 'top' }, icon('search', 15), field, duplicates ? button(`Close ${duplicates} duplicate${duplicates === 1 ? '' : 's'}`, () => run('tabs.dedupe')) : null), list];
  },
  find() {
    panel.className = 'find'; const count = h('output'); let last = '';
    const go = (o) => { run('find.query', field.value, o); if (!field.value) count.textContent = ''; last = field.value; };
    const field = h('input', { 'aria-label': 'Find in page', placeholder: 'Find in page', oninput: () => go({}), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go({ next: field.value === last, back: e.shiftKey }); } } }); setTimeout(() => field.focus(), 30);
    return [field, count, iconButton('chevron-up', 'Previous', () => go({ next: true, back: true })), iconButton('chevron-down', 'Next', () => go({ next: true })), iconButton('x', 'Close', close)];
  },
  downloads(list) {
    const act = (id, a) => guard(run('downloads.act', id, a)); return [h('h2', {}, 'Downloads'), list.length ? h('ul', {}, list.map((d) => downloadRow(d, act, true))) : h('p', { class: 'muted' }, 'Files you download will appear here.'), h('div', { class: 'actions' }, button('Show all downloads', () => { run('action', 'downloads'); }))];
  },
};
function show({ kind: k, data, width }) { kind = k; forced = width; panel.className = 'pad'; if (k === 'suggest') panel.className = ''; panel.removeAttribute('role'); panel.style.width = forced ? `${forced}px` : ''; panel.replaceChildren(...[PANELS[k](data)].flat().filter(Boolean)); panel.hidden = false; panel.scrollTop = 0; requestAnimationFrame(measure); measure(); }
on('show', show); on('hide', () => { kind = null; panel.hidden = true; panel.replaceChildren(); });
on('select', (i) => [...panel.children].forEach((r, n) => r.setAttribute('aria-selected', String(n === i))));
on('find-result', ({ at, of }) => { const o = $('output'); if (o) o.textContent = of ? `${at} of ${of}` : 'No match'; });
on('downloads', async () => { if (kind === 'downloads') { const list = (await run('downloads.list')).slice(0, 6); if (kind === 'downloads') { panel.replaceChildren(...PANELS.downloads(list)); } } });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !['permission', 'login', 'save-login', 'extension'].includes(kind)) close(); });
