'use strict';
// What the new tab page's widgets keep: notes, a to-do list, and the last weather report. All of it stays in the
// profile's own database. The weather is the only part that uses the internet, and only once it's switched on.
const { EventEmitter } = require('node:events');
const FRESH = 30 * 60000, STALE = 12 * 36e5; const API = 'https://api.open-meteo.com/v1/forecast', PLACES = 'https://geocoding-api.open-meteo.com/v1/search';
const real = (n) => (Number.isFinite(n) ? n : null); const near = (n) => Math.round(n * 100) / 100; // about a kilometre: all a forecast needs

/** Turn a forecast into the few numbers shown. Anything missing or odd becomes null rather than a wrong number. */
function readForecast(d) {
  const temp = real(d?.current?.temperature_2m); const code = real(d?.current?.weather_code); if (temp === null || code === null) throw new Error('The weather service sent something unexpected');
  const day = (k) => real(d.daily?.[k]?.[0]); return { temp, code, day: d.current.is_day !== 0, high: day('temperature_2m_max'), low: day('temperature_2m_min'), rain: day('precipitation_probability_max') };
}
class Widgets extends EventEmitter {
  constructor(db, settings, fetch) { super(); this.db = db; this.settings = settings; this.fetch = fetch; this.asking = null; }
  _get(name, fallback) { const r = this.db.prepare('SELECT data FROM kept WHERE name=?').get(name); try { return r ? JSON.parse(r.data) : fallback; } catch { return fallback; } }
  _set(name, v) { this.db.prepare('INSERT INTO kept(name,data) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET data=excluded.data').run(name, JSON.stringify(v)); this.emit('change', name); }
  get notes() { return this._get('notes', ''); }
  setNotes(text) { if (text.length > 200000) throw new Error('That note is too long to keep here'); if (text !== this.notes) this._set('notes', text); }

  // Changes are sent one at a time, so two new tabs open at once can't undo each other.
  get todo() { return this._get('todo', []); }
  addTodo(text) { const t = text.trim().slice(0, 500); if (!t) return; const list = this.todo; if (list.length >= 500) throw new Error('The list is full. Clear the finished items first.'); this._set('todo', [...list, { id: Math.max(0, ...list.map((x) => x.id)) + 1, text: t, done: false }]); }
  setTodo(id, { done, text }) { this._set('todo', this.todo.map((x) => (x.id === id ? { ...x, done: done === undefined ? x.done : !!done, text: text?.trim().slice(0, 500) || x.text } : x))); }
  removeTodo(id) { this._set('todo', this.todo.filter((x) => x.id !== id)); }
  clearDone() { this._set('todo', this.todo.filter((x) => !x.done)); }

  async _ask(url, params) { const u = new URL(url); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v); const r = await this.fetch(u.href, { credentials: 'omit', signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error(`the weather service answered ${r.status}`); return r.json(); }
  async findPlace(name) {
    if (!name.trim()) return []; let d; try { d = await this._ask(PLACES, { name: name.trim().slice(0, 100), count: 8, language: 'en', format: 'json' }); } catch { throw new Error('Couldn’t look that place up. Check your connection and try again.'); }
    return (Array.isArray(d?.results) ? d.results : []).filter((p) => typeof p.name === 'string' && real(p.latitude) !== null && real(p.longitude) !== null).map((p) => ({ name: p.name.slice(0, 80), detail: [p.admin1, p.country].filter((x) => typeof x === 'string' && x !== p.name).join(', ').slice(0, 120), lat: near(p.latitude), lon: near(p.longitude) }));
  }
  /** The weather now, at most half an hour old. If it can't be fetched, the last report is used for up to 12 hours. */
  async weather() {
    const place = this.settings.get('weather.place'); if (!place || !this.settings.get('newtab.widgets').includes('weather')) return null; const key = `${place.lat},${place.lon}`; const kept = this._get('weather', null); const mine = kept?.key === key ? kept : null; const age = Date.now() - (mine?.at || 0);
    if (mine && age >= 0 && age < FRESH) return { place: place.name, ...mine.now, at: mine.at };
    try {
      if (this.asking?.key !== key) { const asked = { key, reply: this._ask(API, { latitude: place.lat, longitude: place.lon, current: 'temperature_2m,weather_code,is_day', daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max', forecast_days: 1, timezone: 'auto' }).then(readForecast) }; this.asking = asked; const over = () => { if (this.asking === asked) this.asking = null; }; asked.reply.then(over, over); }
      const now = await this.asking.reply; const at = Date.now(); this.db.prepare("INSERT INTO kept(name,data) VALUES('weather',?) ON CONFLICT(name) DO UPDATE SET data=excluded.data").run(JSON.stringify({ key, at, now })); return { place: place.name, ...now, at };
    } catch (e) { console.error('Weather:', e.message); return mine && age < STALE ? { place: place.name, ...mine.now, at: mine.at, old: true } : { place: place.name, failed: true }; }
  }
}
module.exports = { Widgets, readForecast };
