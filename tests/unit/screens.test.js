'use strict';
const test = require('node:test'); const assert = require('node:assert/strict'); const { beside, popup } = require('../../src/main/screens');
const main = { x: 0, y: 0, width: 1920, height: 1040 }, second = { x: 1920, y: 0, width: 2560, height: 1400 }, left = { x: -1920, y: 0, width: 1920, height: 1040 };
const on = (b, a) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;
test('a maximised window on another screen opens its new window there, whatever its old position was', () => {
  for (const area of [second, left]) assert.ok(on(beside({ ...area, x: area.x - 8, y: -8 }, { x: 100, y: 100, width: 1280, height: 820 }, area, true), area));
  assert.deepEqual(beside({ x: 2000, y: 50, width: 900, height: 700 }, { x: 2000, y: 50, width: 900, height: 700 }, second, false), { x: 2028, y: 78, width: 900, height: 700 });
});
test('extension pop-ups keep their size and stay on the same screen', () => {
  const now = { x: 1912, y: -8, width: 2576, height: 1416 };
  assert.deepEqual(popup({ width: 400, height: 500 }, now, second), { x: 3000, y: 450, width: 400, height: 500 });
  assert.deepEqual(popup({ width: 400, height: 500, left: 2100, top: 90 }, now, second), { x: 2100, y: 90, width: 400, height: 500 });
  for (const want of [{ left: 760, top: 200 }, { left: -900 }, { left: 9000, top: 9000 }, { width: 99999, height: 99999 }, { left: NaN, top: '5' }, {}]) assert.ok(on(popup(want, now, second), second), JSON.stringify(want));
});
