'use strict';
// Where a new window goes: always on the screen of the window it came from.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
/** Keep a box inside a screen's usable area, making it smaller if it has to be. */
const inside = (b, area) => { const width = Math.round(Math.min(b.width, area.width)), height = Math.round(Math.min(b.height, area.height)); return { x: Math.round(clamp(b.x, area.x, area.x + area.width - width)), y: Math.round(clamp(b.y, area.y, area.y + area.height - height)), width, height }; };
/** A normal new window: a step down and right of the last one, or in the middle of the screen if that one fills it. */
const beside = (now, normal, area, maximized) => inside(maximized ? { ...normal, x: area.x + (area.width - normal.width) / 2, y: area.y + (area.height - normal.height) / 2 } : { ...normal, x: now.x + 28, y: now.y + 28 }, area);
/** An extension's little window: where it asks to be if that's on this screen, otherwise over the middle of the window it came from. */
function popup(want, now, area) {
  const n = (v) => (Number.isFinite(v) ? Math.round(v) : null); const width = clamp(n(want.width) ?? 480, 160, area.width), height = clamp(n(want.height) ?? 600, 100, area.height);
  const x = n(want.left), y = n(want.top); const here = (x === null || (x > area.x - width && x < area.x + area.width)) && (y === null || (y > area.y - height && y < area.y + area.height));
  return inside({ x: here && x !== null ? x : now.x + (now.width - width) / 2, y: here && y !== null ? y : now.y + (now.height - height) / 2, width, height }, area);
}
module.exports = { inside, beside, popup };
