'use strict';
const { EventEmitter } = require('node:events');
const { SETTINGS } = require('../../shared/defaults');
const { readJson, writeJson } = require('./json-file');

class Settings extends EventEmitter {
  constructor(file) {
    super();
    this.file = file;
    this.values = {};
    const saved = readJson(file, {});
    for (const [key, spec] of Object.entries(SETTINGS)) {
      if (saved && Object.hasOwn(saved, key) && spec.valid(saved[key])) this.values[key] = saved[key];
    }
    // Before 0.4.0 the Home button was its own switch.
    if (saved?.['home.button'] === true && !this.values['layout.toolbar']) this.values['layout.toolbar'] = ['back', 'forward', 'reload', 'home', 'address', 'downloads'];
  }
  get(key) {
    if (!Object.hasOwn(SETTINGS, key)) throw new Error(`Unknown setting: ${key}`);
    return structuredClone(Object.hasOwn(this.values, key) ? this.values[key] : SETTINGS[key].default);
  }
  all() { return Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, this.get(k)])); }
  set(key, value) {
    if (!Object.hasOwn(SETTINGS, key)) throw new Error(`Unknown setting: ${key}`);
    if (!SETTINGS[key].valid(value)) throw new Error(`That value isn't allowed for ${key}`);
    const before = this.values[key];
    this.values[key] = structuredClone(value);
    try { writeJson(this.file, this.values); } catch (e) { this.values[key] = before; throw e; }
    this.emit('change', key, value);
  }
  /** Change several at once; nothing is saved unless every value is allowed. */
  setMany(values) {
    for (const [k, v] of Object.entries(values)) if (!Object.hasOwn(SETTINGS, k) || !SETTINGS[k].valid(v)) throw new Error(`That value isn't allowed for ${k}`);
    for (const [k, v] of Object.entries(values)) this.values[k] = structuredClone(v);
    writeJson(this.file, this.values); for (const k of Object.keys(values)) this.emit('change', k, this.get(k));
  }
  reset() {
    this.values = {};
    writeJson(this.file, {});
    for (const key of Object.keys(SETTINGS)) this.emit('change', key, this.get(key));
  }
  engine(id = this.get('search.engine')) {
    const list = this.get('search.engines');
    return list.find((e) => e.id === id) || list[0];
  }
}
module.exports = { Settings };
