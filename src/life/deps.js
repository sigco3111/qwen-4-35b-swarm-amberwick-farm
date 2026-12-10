// ---------------------------------------------------------------------------
// deps.js - every cross-module dependency the life module needs, with a
// harmless local stub for anything that is not there yet (CLAUDE.md rule 3).
//
// The six agents write six modules at the same time, so `life` must load and
// run even when `world/index.js`, `state.js` or `bus.js` does not exist.  All
// of them are therefore pulled in with a dynamic import inside load(); until
// one arrives the stub below answers, and the moment it does arrive every
// registry (interactables, bus listeners) is replayed into the real module.
//
// Call sites must never cache these objects: always go through D.S, D.World,
// D.Bus, D.State, D.Audio, D.Crops so a late swap is picked up for free.
// ---------------------------------------------------------------------------
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** the DESIGN section 2 shape, good enough to run on without core */
function stubState() {
  return {
    version: 1, started: false, paused: false, photo: false, test: false,
    quality: 'high', volume: 0.8, musicOn: true, sensitivity: 1, fps: 0, showFps: false,
    day: 1, t: 0.635, dayLength: 300, phase: 'golden',
    money: 0, xp: 0, level: 1, skillPoints: 0,
    skills: {}, owns: { scythe: true }, upgrades: {}, fieldsOpen: { home: true },
    sack: { grain: 0, cap: 200, items: {} },
    stats: { cut: 0, golden: 0, earned: 0, sales: 0, eggs: 0, milk: 0, honey: 0, fish: 0, pumpkins: 0, seeds: 0, koi: 0, bigHarvests: 0 },
    goals: {}, milestones: {}, orders: [],
    weather: { kind: 'clear', intensity: 0, next: 90 },
    wind: { x: 0.8, z: 0.35, strength: 0.55, gust: 0 },
    rainGrowth: 1, indoors: false,
    player: { pos: V(0, 1.7, 18), yaw: Math.PI, pitch: 0, fwd: V(0, 0, -1), speed: 0, onGround: true, inVehicle: null, view: 'fp', viewMachines: 'chase', swinging: 0, gathering: false },
    machines: { tractor: null, combine: null },
    dog: { name: 'Bramble', pos: V(-14, 0, 17), state: 'follow' },
    cowNames: ['Daisy', 'Clover', 'Mabel', 'Rosie', 'Bella'],
    interactables: [],
    time: { lastSleepDay: 1, dayReport: null },
  };
}

const stubBus = {
  emit() {}, on() { return function () {}; }, once() { return function () {}; },
};

function stubWorld() {
  return {
    groundAt() { return 0; },
    collide() {},
    isIndoor() { return false; },
    spawn: { x: 0, z: 18, yaw: Math.PI },
    sellPoint: { pos: V(3, 0, 5), radius: 4 },
    sleepPoint: { pos: V(-20, 0, -14) },
    shopPoint: { pos: V(21, 0, 9) },
    fishPoint: { pos: V(-72, 0, 112) },
    debugSolids: [],
    waterY: -0.3,
  };
}

function stubCrops() {
  return { fieldAt() { return null; }, fieldPct() { return 0; }, mowSegment() { return 0; }, fields: [] };
}

/** DESIGN section 5 GOODS - the fallback price table, only used until data.js lands */
const stubData = {
  GOODS: {
    egg: { price: 25 }, milk: { price: 90 }, honey: { price: 120 }, pumpkin: { price: 9 },
    seed: { price: 6 }, fish_perch: { price: 30 }, fish_trout: { price: 60 },
    fish_carp: { price: 90 }, fish_koi: { price: 400 },
  },
  CROPS: {},
};

const STUB_WORLD = stubWorld();
const STUB_CROPS = stubCrops();

export const D = {
  ready: false,
  missing: [],
  S: stubState(),
  Bus: stubBus,
  State: {
    addItem() { return 0; },
    bumpStat() {},
    addInteractable(o) { D.S.interactables.push(o); return o; },
    removeInteractable(o) { const i = D.S.interactables.indexOf(o); if (i >= 0) D.S.interactables.splice(i, 1); },
    addMoney() {}, spend() { return false; }, canAfford() { return false; },
  },
  Audio: { play() {}, setWind() {}, setBirds() {}, setCrickets() {} },
  World: STUB_WORLD,
  Crops: STUB_CROPS,
  Data: stubData,
  Input: null,
  /**
   * ROUND 11 (A1): `Farmer.camera` is the one camera that matters for "how big is
   * that bee on the screen", and DESIGN 29.5 makes `Life.insectProbe()` the
   * contract for it.  Read lazily through D so a late swap is picked up, and
   * never cached.  Farmer does not import life, so this cannot cycle.
   */
  Farmer: null,
};

/** price of a good, from core's table when it is there */
export function priceOf(kind) {
  const g = D.Data.GOODS && D.Data.GOODS[kind];
  return g && g.price ? g.price : 0;
}

// ---------- registries that have to survive a late module swap ----------
const myInteractables = [];
const busQueue = [];

export function regInteractable(o) {
  myInteractables.push(o);
  D.State.addInteractable(o);
  return o;
}
export function unregInteractable(o) {
  const i = myInteractables.indexOf(o);
  if (i >= 0) myInteractables.splice(i, 1);
  D.State.removeInteractable(o);
}
export function dropInteractables() {
  for (let i = 0; i < myInteractables.length; i++) D.State.removeInteractable(myInteractables[i]);
  myInteractables.length = 0;
}
export function myInteractableList() { return myInteractables; }

/** on(name, fn) that keeps working when bus.js arrives later */
export function onBus(name, fn) {
  if (D.Bus === stubBus) busQueue.push([name, fn]);
  else return D.Bus.on(name, fn);
  return function () {};
}

let tries = 0;
const MAX_TRIES = 400;

/**
 * Pull in the real modules.  Safe to call every second: it stops as soon as
 * everything is there.  Never throws.
 */
export async function load() {
  if (D.ready || tries >= MAX_TRIES) return;
  tries++;
  const had = { state: D.State, bus: D.Bus, world: D.World, crops: D.Crops };
  D.missing.length = 0;
  try { const m = await import('../state.js'); if (m && m.S) D.S = m.S; if (m && m.State) D.State = m.State; else if (m && m.addItem) D.State = m; } catch (e) { D.missing.push('state'); }
  try { const m = await import('../bus.js'); if (m && (m.emit || m.on)) D.Bus = m; } catch (e) { D.missing.push('bus'); }
  try { const m = await import('../audio.js'); if (m && m.Audio) D.Audio = m.Audio; else if (m && m.play) D.Audio = m; } catch (e) { D.missing.push('audio'); }
  try { const m = await import('../data.js'); if (m && (m.GOODS || m.CROPS)) D.Data = m; } catch (e) { D.missing.push('data'); }
  try { const m = await import('../world/index.js'); if (m && m.World) D.World = m.World; } catch (e) { D.missing.push('world'); }
  try { const m = await import('../crops/index.js'); if (m && m.Crops) D.Crops = m.Crops; } catch (e) { D.missing.push('crops'); }
  try { const m = await import('../input.js'); if (m && m.Input) D.Input = m.Input; } catch (e) { D.missing.push('input'); }
  // round 11: the camera, for insectProbe().  Dynamic on purpose - crops awaits
  // life at import time, so life must never await farmer back at import time.
  try { const m = await import('../farmer/index.js'); if (m && m.Farmer) D.Farmer = m.Farmer; } catch (e) { /* the stub answers */ }

  // replay anything registered against a stub into the real module
  if (D.State !== had.state) for (let i = 0; i < myInteractables.length; i++) D.State.addInteractable(myInteractables[i]);
  if (D.Bus !== had.bus && busQueue.length) {
    for (let i = 0; i < busQueue.length; i++) D.Bus.on(busQueue[i][0], busQueue[i][1]);
    busQueue.length = 0;
  }
  D.ready = D.missing.length === 0;
}

/**
 * Make sure every interactable life owns is really in S.interactables.
 * Called once a second from index.update: the modules land at different times
 * and a registration made against a stub must not be lost.  Safe to call any
 * number of times (it only adds what is missing).
 */
export function syncInteractables() {
  const arr = D.S.interactables;
  if (!arr) return;
  for (let i = 0; i < myInteractables.length; i++) {
    const o = myInteractables[i];
    let found = false;
    for (let k = 0; k < arr.length; k++) {
      if (arr[k] === o || (arr[k] && arr[k].id === o.id)) { found = true; break; }
    }
    if (found) continue;
    if (D.State && typeof D.State.addInteractable === 'function') {
      try { D.State.addInteractable(o); } catch (e) { /* fall through to the direct push */ }
    }
    let still = false;
    for (let k = 0; k < arr.length; k++) if (arr[k] === o || (arr[k] && arr[k].id === o.id)) { still = true; break; }
    if (!still) arr.push(o);
  }
}

/** drain the bus queue once the real bus is in place (idempotent) */
export function drainBus() {
  if (!busQueue.length) return;
  if (!D.Bus || D.Bus === stubBus || typeof D.Bus.on !== 'function') return;
  for (let i = 0; i < busQueue.length; i++) {
    try { D.Bus.on(busQueue[i][0], busQueue[i][1]); } catch (e) { /* ignore */ }
  }
  busQueue.length = 0;
}

/** true once the real world module is driving groundAt / collide */
export function hasWorld() { return D.World !== STUB_WORLD; }
/** true once the real crops module is there (fieldAt, mowSegment) */
export function hasCrops() { return D.Crops !== STUB_CROPS; }
