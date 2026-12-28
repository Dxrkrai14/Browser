'use strict';
// Order and grouping of tabs, kept apart from windows and pages so the rules can be tested on their own.
const COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan'];

/** Pinned tabs come first; a group's tabs stay side by side, where its first tab is. Returns a new list. */
function arrange(tabs) {
  const pinned = tabs.filter((t) => t.pinned); const out = [...pinned]; const placed = new Set(pinned);
  for (const t of tabs) { if (placed.has(t)) continue; for (const m of t.group ? tabs.filter((x) => !x.pinned && x.group === t.group) : [t]) { out.push(m); placed.add(m); } }
  return out;
}
/** Drop `tab` at `to` (counted without it). It joins a group it lands inside and leaves its own when dropped away from it. */
function place(tabs, tab, to) {
  const rest = tabs.filter((t) => t !== tab); const pins = rest.filter((t) => t.pinned).length;
  const at = tab.pinned ? Math.max(0, Math.min(to, pins)) : Math.max(pins, Math.min(to, rest.length)); const before = rest[at - 1]?.group || null, after = rest[at]?.group || null;
  if (!tab.pinned) tab.group = before && before === after ? before : tab.group && (tab.group === before || tab.group === after) ? tab.group : null;
  rest.splice(at, 0, tab); return arrange(rest);
}
/** Move a whole group so it starts at `to` (counted without its own tabs), never splitting another group. */
function placeGroup(tabs, id, to) {
  const mine = tabs.filter((t) => t.group === id); const rest = tabs.filter((t) => t.group !== id); let at = Math.max(rest.filter((t) => t.pinned).length, Math.min(to, rest.length));
  while (at > 0 && at < rest.length && rest[at].group && rest[at].group === rest[at - 1].group) at++;
  rest.splice(at, 0, ...mine); return rest;
}
/** Tabs showing a page another tab already shows. The one worth keeping is locked, pinned, in a group, or used last. */
function duplicates(tabs) {
  const by = new Map(); for (const t of tabs) { if (!/^(https?|file):/.test(t.url)) continue; const k = t.url.replace(/#(?![!/]).*$/, ''); by.set(k, [...(by.get(k) || []), t]); }
  return [...by.values()].filter((l) => l.length > 1).flatMap((l) => { const [, ...extra] = [...l].sort((a, b) => (b.locked - a.locked) || (b.pinned - a.pinned) || (!!b.group - !!a.group) || (b.lastUsed - a.lastUsed)); return extra.filter((t) => !t.locked && !t.pinned); });
}
module.exports = { COLORS, arrange, place, placeGroup, duplicates };
