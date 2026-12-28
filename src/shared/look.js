'use strict';
// Turns appearance settings into the CSS variables that lib/tokens.css defines. Used by every part of the interface.
const BASE = { light: { frame: '#EDEDED', surface: '#FFFFFF', ink: '#1B1B1B' }, dark: { frame: '#181818', surface: '#242424', ink: '#EDEDED' } };
const HEX = /^#[0-9a-f]{6}$/i;
// Row heights in pixels: window strip, toolbar, tab, field, side-layout toolbar.
const DENSITY = { compact: { strip: 36, tool: 36, tab: 28, field: 30, side: 42 }, standard: { strip: 44, tool: 42, tab: 32, field: 34, side: 48 }, spacious: { strip: 52, tool: 50, tab: 38, field: 40, side: 58 } };
/** The settings that make up a theme. Everything else is behaviour, not looks. */
const THEME_KEYS = ['appearance.colors', 'appearance.accent', 'appearance.corner', 'appearance.font', 'appearance.textSize', 'appearance.density', 'appearance.css'];

const PRESETS = [
  { id: 'neutral', name: 'Neutral', values: {} },
  { id: 'midnight', name: 'Midnight', values: { 'appearance.accent': '#6E8BFF', 'appearance.colors': { light: { frame: '#DFE3F0', surface: '#FBFCFF', ink: '#171C2E' }, dark: { frame: '#0C1020', surface: '#151A2D', ink: '#E4E8F7' } } } },
  { id: 'forest', name: 'Forest', values: { 'appearance.accent': '#4C9A6A', 'appearance.colors': { light: { frame: '#DDE7DF', surface: '#FAFCFA', ink: '#16231B' }, dark: { frame: '#101A14', surface: '#18251D', ink: '#E2ECE5' } } } },
  { id: 'plum', name: 'Plum', values: { 'appearance.accent': '#B565A7', 'appearance.colors': { light: { frame: '#EBDFEA', surface: '#FEFBFE', ink: '#271A27' }, dark: { frame: '#1A101B', surface: '#261827', ink: '#F0E4F0' } } } },
  { id: 'slate', name: 'Slate', values: { 'appearance.accent': '#5B8FA8', 'appearance.corner': 3, 'appearance.colors': { light: { frame: '#D9E0E4', surface: '#F8FAFB', ink: '#182126' }, dark: { frame: '#1B2226', surface: '#262F34', ink: '#E5EBEE' } } } },
  { id: 'contrast', name: 'High contrast', values: { 'appearance.accent': '#1A73E8', 'appearance.colors': { light: { frame: '#FFFFFF', surface: '#FFFFFF', ink: '#000000' }, dark: { frame: '#000000', surface: '#000000', ink: '#FFFFFF' } } } },
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, part) => `#${rgb(a).map((v, i) => Math.round(v * part + rgb(b)[i] * (1 - part)).toString(16).padStart(2, '0')).join('')}`;
/** Black or white, whichever reads better on a colour. */
const textOn = (hex) => { const [r, g, b] = rgb(hex).map((v) => (v / 255) ** 2.2); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? '#000000' : '#FFFFFF'; };
const palette = (colors, mode) => ({ ...BASE[mode], ...(colors?.[mode] || {}) });

/** @returns {{vars:Object<string,string>, frame:{light,dark}}} */
function look(get, systemAccent) {
  const colors = get('appearance.colors'); const l = palette(colors, 'light'), d = palette(colors, 'dark'); const vars = {}; const both = (a, b) => `light-dark(${a}, ${b})`;
  if (colors.light || colors.dark) Object.assign(vars, {
    '--frame': both(l.frame, d.frame), '--surface': both(l.surface, d.surface), '--ink': both(l.ink, d.ink), '--raised': both(l.surface, mix(d.surface, d.ink, 0.95)),
    '--muted': both(mix(l.ink, l.surface, 0.68), mix(d.ink, d.surface, 0.66)), '--line': both(mix(l.ink, l.surface, 0.14), mix(d.ink, d.surface, 0.16)),
  });
  let a = get('appearance.accent'); if (a === 'system') a = systemAccent; if (HEX.test(a || '')) Object.assign(vars, { '--accent': a, '--on-accent': textOn(a) });
  const r = get('appearance.corner'); if (r !== 8) Object.assign(vars, { '--radius': `${r}px`, '--page-corner': `${r}px` });
  const f = get('appearance.font'); if (f) vars['--font'] = `"${f}", "Segoe UI", system-ui, sans-serif`;
  const t = get('appearance.textSize'); if (t !== 100) vars['--scale'] = String(t / 100);
  const n = DENSITY[get('appearance.density')]; if (get('appearance.density') !== 'standard') Object.assign(vars, { '--strip-h': `${n.strip}px`, '--tool-h': `${n.tool}px`, '--tab-h': `${n.tab}px`, '--field-h': `${n.field}px`, '--side-h': `${n.side}px` });
  vars['--side'] = `${get('layout.sidebar')}px`;
  return { vars, frame: { light: l.frame, dark: d.frame }, strip: get('appearance.tabs') === 'side' ? n.side : n.strip, corner: r };
}
module.exports = { look, textOn, THEME_KEYS, PRESETS, HEX, DENSITY };
