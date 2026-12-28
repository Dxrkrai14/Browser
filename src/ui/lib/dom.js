import { ICONS } from './icons.js';
/** h('button', {class:'x', onclick:fn}, 'text', child) — text is always text, never markup. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
export function icon(name, size = 16) {
  const NS = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': size > 20 ? 1.6 : 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, v);
  for (const [tag, attrs] of ICONS[name]) { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); svg.append(n); }
  return svg;
}
export const favicon = (src, fallback = 'globe') => (src ? h('img', { src, alt: '', class: 'favicon', width: '16', height: '16', draggable: 'false' }) : h('span', { class: 'favicon' }, icon(fallback, 15)));
export const iconButton = (name, label, onclick, props = {}) => h('button', { class: 'icon-button', type: 'button', title: label, 'aria-label': label, onclick, ...props }, icon(name, props.size || 16));
export const $ = (s, root = document) => root.querySelector(s);
export function bytes(n) { if (!(n > 0)) return '0 B'; const i = Math.min(4, Math.floor(Math.log10(n) / 3)); return `${(n / 1000 ** i).toFixed(i > 1 && n / 1000 ** i < 100 ? 1 : 0)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`; }
export function toast(text, bad = false) {
  document.querySelector('.toast')?.remove(); const t = h('div', { class: `toast${bad ? ' bad' : ''}`, role: 'status' }, text); document.body.append(t); setTimeout(() => t.remove(), bad ? 7000 : 3500);
}
/** Run a command and show any failure where the person can see it. */
export async function run(...args) { try { return await window.browser.run(...args); } catch (e) { toast(e.message, true); throw e; } }
/** A box for tags, with the ones already in use underneath to click. */
export function tagField(value, known = []) {
  const input = h('input', { class: 'field', value: value.split(',').join(', '), placeholder: 'work, recipes', autocomplete: 'off', oninput: () => draw() }); const row = h('div', { class: 'tags' }); const now = () => input.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  const draw = () => { const have = now(); row.replaceChildren(...known.slice(0, 16).map((t) => h('button', { type: 'button', class: 'tag', 'aria-pressed': String(have.includes(t)), onclick: () => { const v = now(); input.value = (v.includes(t) ? v.filter((x) => x !== t) : [...v, t]).join(', '); draw(); input.focus(); } }, t))); }; draw();
  return { el: h('div', {}, h('label', { class: 'stack' }, 'Tags, separated by commas', input), row), value: () => input.value };
}
export function downloadRow(d, act, compact = false) {
  const live = ['active', 'paused', 'stalled'].includes(d.state);
  const left = d.speed > 0 && d.total ? Math.ceil((d.total - d.received) / d.speed) : 0;
  const size = d.total ? `${bytes(d.received)} of ${bytes(d.total)}` : bytes(d.received);
  const text = { active: `${size}, ${bytes(d.speed)}/s${left ? `, ${left > 90 ? `${Math.round(left / 60)} min` : `${left} s`} left` : ''}`, paused: `Paused at ${size}`, stalled: `Connection lost at ${size}`, completed: d.missing ? 'Moved or deleted' : bytes(d.received), cancelled: 'Cancelled', interrupted: 'Didn’t finish' }[d.state] || d.state;
  const bar = live ? h('progress', { 'aria-label': 'Progress' }) : null; if (bar && d.total) { bar.max = d.total; bar.value = d.received; }
  const b = (i, l, a) => iconButton(i, l, () => act(d.id, a)); const ok = d.state === 'completed' && !d.missing;
  return h('li', { class: 'download' }, icon({ documents: 'file-text', pictures: 'image', music: 'headphones', videos: 'film', archives: 'file-archive', programs: 'app-window' }[d.kind] || 'file', 18),
    h('div', { class: 'grow' }, ok ? h('button', { class: 'link name', type: 'button', onclick: () => act(d.id, 'open') }, d.name) : h('span', { class: 'name' }, d.name), h('span', { class: 'muted small' }, text), bar),
    live && d.state === 'active' && b('pause', 'Pause', 'pause'), live && d.state !== 'active' && b('play', 'Resume', 'resume'), live && b('x', 'Cancel', 'cancel'),
    ok && b('folder-open', 'Show in folder', 'show'), !live && !ok && b('rotate-cw', 'Download again', 'retry'), !live && !compact && b('x', 'Remove from list', 'forget'));
}
// Appearance settings arrive as CSS variables and apply to every part of the interface.
let applied = []; async function look() { const vars = await window.browser.run('look').catch(() => ({})); const s = document.documentElement.style; for (const k of applied) if (!(k in vars)) s.removeProperty(k); for (const [k, v] of Object.entries(vars)) s.setProperty(k, v); applied = Object.keys(vars); }
window.browser.on('look', look); look();
