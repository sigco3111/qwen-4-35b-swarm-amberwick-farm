// bus.js - tiny event bus (owner: core). DESIGN.md section 3.
//
//   import { on, emit, once, off } from './bus.js';
//   const stop = on('crop:cut', ({ count }) => { ... });   stop() removes it
//   emit('crop:cut', { count: 24, golden: 0 });
//
// Rules kept here:
//  * a listener that throws is caught and pushed into DBG.errors (window.DBG.errors,
//    or `errors` exported below before main.js has built DBG) - it NEVER breaks the emitter
//    and never breaks the other listeners of the same event.
//  * the handler arrays are preallocated and reused; emit() allocates nothing in the
//    common case (no array copy, no closure). Listeners added or removed *during* an
//    emit are handled by a simple generation counter, so the running emit is unaffected.

/** Errors caught inside listeners. main.js mirrors this into window.DBG.errors. */
export const errors = [];

/** name -> { fns: Function[], gen: number } */
const map = new Map();

/**
 * ROUND 11 (A11, DESIGN 29.5). A payload normaliser per event name, registered by main.js:
 * `setPayloadNormaliser('weather:set', p => p)`. Its job is so that ONE event can carry a
 * complete payload no matter WHICH module emits it - `weather:set` is emitted by land's
 * weather cycle and by core's DBG, and from round 11 both must carry `{kind, intensity, bow}`.
 * The normaliser runs once, before any listener, and may return a replacement object or
 * `undefined` to keep the original. It must not throw (a throw is reported and the original
 * payload goes out) and it must not allocate in a hot path - `weather:set` fires a few times
 * a minute, so a small object per emit is fine.
 */
const normalisers = new Map();

/** Register (or clear, with a non-function) the payload normaliser of one event. */
export function setPayloadNormaliser(name, fn) {
  if (typeof fn !== 'function') { normalisers.delete(name); return false; }
  normalisers.set(name, fn);
  return true;
}

/** The normaliser of one event, or undefined (debug / tests). */
export function payloadNormaliser(name) { return normalisers.get(name); }

function entry(name) {
  let e = map.get(name);
  if (e === undefined) { e = { fns: [], gen: 0 }; map.set(name, e); }
  return e;
}

/**
 * Subscribe.
 * @param {string} name event name, e.g. 'crop:cut'
 * @param {(payload:any)=>void} fn
 * @returns {()=>void} unsubscribe (safe to call twice)
 */
export function on(name, fn) {
  if (typeof fn !== 'function') return () => {};
  const e = entry(name);
  e.fns.push(fn);
  let live = true;
  return () => {
    if (!live) return;
    live = false;
    off(name, fn);
  };
}

/** Subscribe once. The handler is removed before it runs. */
export function once(name, fn) {
  if (typeof fn !== 'function') return () => {};
  const wrap = (payload) => { off(name, wrap); fn(payload); };
  return on(name, wrap);
}

/** Remove one listener (or all of them when `fn` is omitted). */
export function off(name, fn) {
  const e = map.get(name);
  if (e === undefined) return;
  if (fn === undefined) { e.fns.length = 0; e.gen++; return; }
  const i = e.fns.indexOf(fn);
  if (i >= 0) { e.fns.splice(i, 1); e.gen++; }
}

/**
 * Fire an event. Never throws.
 * @param {string} name
 * @param {any} [payload] passed by reference - do not mutate it in a listener
 */
export function emit(name, payload) {
  const e = map.get(name);
  if (e === undefined || e.fns.length === 0) return;
  // ROUND 11: fill in whatever the emitter left out (weather:set's `bow`, round 11 A11).
  const norm = normalisers.get(name);
  if (norm) {
    try {
      const filled = norm(payload);
      if (filled !== undefined) payload = filled;
    } catch (err) { report(name, err); }
  }
  const gen = e.gen;
  const fns = e.fns;                 // live array, but we only walk `n` entries
  const n = fns.length;
  for (let i = 0; i < n; i++) {
    if (e.gen !== gen) break;        // someone unsubscribed mid-emit: stop cleanly
    const fn = fns[i];
    if (fn === undefined) continue;
    try { fn(payload); } catch (err) { report(name, err); }
  }
}

/** Record a listener failure. Reported once per (event, message) pair. */
const seen = new Set();
export function report(name, err) {
  const msg = (err && err.message) ? err.message : String(err);
  const key = name + '|' + msg;
  if (!seen.has(key)) {
    seen.add(key);
    errors.push({ where: 'bus:' + name, message: msg, stack: (err && err.stack) || '' });
    // one console.error per unique failure, never a spam loop
    console.error('bus listener for "' + name + '" threw: ' + msg);
  }
}

/** Number of listeners for an event (debug / tests). */
export function count(name) {
  const e = map.get(name);
  return e === undefined ? 0 : e.fns.length;
}

/** Drop every listener (used by a hard reset; keeps the map identity). */
export function clearAll() {
  for (const e of map.values()) { e.fns.length = 0; e.gen++; }
}
