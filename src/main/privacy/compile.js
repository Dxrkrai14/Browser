'use strict';
// Turns filter list text into the compact form the blocker loads in a few milliseconds.
// Runs in a worker thread so the interface never freezes, and at build time for the copy that ships.
const v8 = require('node:v8'); const crypto = require('node:crypto');
const { FiltersEngine, parseFilters, ENGINE_VERSION } = require('@ghostery/adblocker');

/** Identifies a set of lists, so an engine is only rebuilt when something really changed. */
function identify(sources) { const h = crypto.createHash('sha1'); for (const s of [...sources].sort((a, b) => (a.id < b.id ? -1 : 1))) h.update(`${s.id}\0${s.text}\0`); return h.digest('hex'); }

/** @param {{sources:{id:string,kind:string,text:string}[], resources:string}} input */
function compile({ sources, resources }) {
  const networkFilters = [], cosmeticFilters = [], preprocessors = []; const ids = { tracker: new Set(), threat: new Set() }; const counts = {};
  for (const { id, kind, text } of sources) {
    const r = parseFilters(text, { enableOptimizations: false }); counts[id] = r.networkFilters.length + r.cosmeticFilters.length;
    for (const f of r.networkFilters) { networkFilters.push(f); if (ids[kind]) ids[kind].add(f.getId()); }
    for (const f of r.cosmeticFilters) cosmeticFilters.push(f);
    preprocessors.push(...r.preprocessors);
  }
  const engine = new FiltersEngine({ networkFilters, cosmeticFilters, preprocessors, config: { enableOptimizations: false, enableCompression: true } });
  engine.updateResources(resources, String(resources.length));
  return v8.serialize({ version: ENGINE_VERSION, engine: engine.serialize(), tracker: Uint32Array.from(ids.tracker), threat: Uint32Array.from(ids.threat), counts, hash: identify(sources) });
}
module.exports = { compile, identify };

const { isMainThread, parentPort, workerData } = require('node:worker_threads');
if (!isMainThread && workerData?.job === 'compile') { const out = compile(workerData); parentPort.postMessage(out); }
