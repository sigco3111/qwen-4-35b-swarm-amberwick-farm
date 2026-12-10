// ---------------------------------------------------------------------------
// index.js - the life facade.
//
// core calls init / update / resetDaily / setQuality and reads minimapDots.
// farmer routes E through the interactables that each subsystem registered
// itself.  hud draws the dots and listens to egg:collected / milked / petted /
// fish:caught / honey:collected / animal:sound.
//
// Every subsystem is stepped inside its own try/catch: six agents write six
// modules and one of them throwing must not blank the others.  Failures are
// collected in Life.errors (and window.DBG.life.errors) instead of the console.
// Owner: life.
// ---------------------------------------------------------------------------
import { D, load, onBus, myInteractableList, syncInteractables, drainBus } from './deps.js';
import { Contacts, setSunDir } from './vox.js';
import * as Chickens from './chickens.js';
import * as Cows from './cows.js';
import * as Dog from './dog.js';
import * as Flock from './flock.js';
import * as Wildlife from './wildlife.js';
import * as Crows from './crows.js';
import * as Hives from './hives.js';
import * as Fishing from './fishing.js';
import { P } from './places.js';

/** [{name, mod}] - the order they are stepped in */
const SUBS = [
  ['chickens', Chickens], ['cows', Cows], ['dog', Dog], ['flock', Flock],
  ['wildlife', Wildlife], ['crows', Crows], ['hives', Hives], ['fishing', Fishing],
];

/** the dot pool hud reads: [{x, z, kind}], rebuilt once a second */
export const minimapDots = [];
const DOTS = [];
for (let i = 0; i < 200; i++) DOTS.push({ x: 0, z: 0, kind: '' });

export const errors = [];
const myInteractables = myInteractableList();
const dead = {};
let contacts = null;
let ready = false;
let dotTimer = 0;
let pushTimer = 0;

// ------------------------------------------------------- the wheat pushers --
/**
 * Life.pushers - the animals that bend the standing wheat (crops reads this).
 * A REUSED array of plain objects, never re-allocated: { x, z, r, s } where r
 * is the reach in metres and s the strength of the bend.  Capped at 12 and
 * sorted biggest first, so if crops only folds in eight it keeps the cows and
 * the horses.  Animals standing in a planted field always win a slot; the rest
 * fill in by distance from the player.  The dog is NOT here - crops already
 * pushes around S.dog.pos itself.
 */
export const pushers = [];
for (let i = 0; i < 12; i++) pushers.push({ x: 0, z: 0, r: 0, s: 0 });
/** [list, radius, strength] - the big animals first */
const PUSH_SRC = [
  [() => Flock.horses, 1.7, 1.25],
  [() => Cows.cows, 1.5, 1.15],
  [() => Flock.sheep, 1.05, 0.85],
  [() => Chickens.chickens, 0.5, 0.5],
  [() => Wildlife.rabbits, 0.45, 0.4],
];
const _cand = [];
for (let i = 0; i < 40; i++) _cand.push({ x: 0, z: 0, r: 0, s: 0, w: 0 });

function inField(x, z) {
  const C = D.Crops;
  if (!C || typeof C.fieldAt !== 'function') return false;
  return !!C.fieldAt(x, z);
}

function rebuildPushers() {
  const pp = D.S.player.pos;
  let n = 0;
  for (let k = 0; k < PUSH_SRC.length; k++) {
    const src = PUSH_SRC[k][0]();
    const r = PUSH_SRC[k][1], s = PUSH_SRC[k][2];
    if (!src) continue;
    for (let i = 0; i < src.length && n < _cand.length; i++) {
      const a = src[i];
      if (!a || a.x === undefined) continue;
      const dx = a.x - pp.x, dz = a.z - pp.z;
      const d2 = dx * dx + dz * dz;
      const inF = inField(a.x, a.z);
      // an animal in a planted field always earns a slot; anything else only
      // when it is close enough that the bend would be seen
      if (!inF && d2 > 1225) continue;            // 35 m
      const c = _cand[n++];
      c.x = a.x; c.z = a.z; c.r = r; c.s = s;
      // a field animal beats everything else; then the big ones; then the near ones
      c.w = (inF ? 1e6 : 0) + s * 1000 - Math.sqrt(d2);
    }
  }
  // insertion sort, biggest weight first (n is at most 40, usually under 25)
  for (let i = 1; i < n; i++) {
    const c = _cand[i];
    let j = i - 1;
    while (j >= 0 && _cand[j].w < c.w) { _cand[j + 1] = _cand[j]; j--; }
    _cand[j + 1] = c;
  }
  const m = n < pushers.length ? n : pushers.length;
  for (let i = 0; i < m; i++) {
    const p = pushers[i], c = _cand[i];
    p.x = c.x; p.z = c.z; p.r = c.r; p.s = c.s;
  }
  pushers.length = m;
}

function fail(name, e) {
  dead[name] = true;
  if (errors.length < 24) errors.push(name + ': ' + (e && e.message ? e.message : String(e)));
}

// ------------------------------------------------------------------- events --
function bindEvents() {
  onBus('time:slept', () => { resetDaily(); });
  onBus('item:bought', (p) => {
    const id = p && p.id;
    if (id === 'hives') { try { Hives.onBought(); } catch (e) { fail('hives', e); } }
    if (id === 'scarecrow') { try { Crows.onScarecrow(); } catch (e) { fail('crows', e); } }
    if (id === 'rod') { try { Fishing.onRod(); } catch (e) { fail('fishing', e); } }
  });
}

// -------------------------------------------------------------------- init ---
export function init(scene) {
  load();                                   // async: stubs answer until the real modules land
  contacts = new Contacts(scene, 96);
  for (let i = 0; i < SUBS.length; i++) {
    const s = SUBS[i];
    try { s[1].init(scene, contacts); } catch (e) { fail(s[0], e); }
  }
  bindEvents();
  ready = true;
  // a save may have been read before life booted (main.js boots life last)
  if (pending) { const p = pending; pending = null; try { applySave(p); } catch (e) { fail('save', e); } }
}

// ------------------------------------------------------------------ update ---
/**
 * DESIGN 24.2 #3, the light fall-off ACROSS the animals.  land exports
 * `World.sunDirection(t, out)` (round 5); life reads it four times a second and
 * hands it to vox.js, which every animal uses to warm the sun-facing side of
 * the herd and cool the far side.  It is albedo, not a light: the brief said to
 * fix the dark coats with albedo instead of asking land for more.
 */
const _sunOut = { x: 0.45, y: 0.19, z: -0.87 };
let sunTimer = 0;
function refreshSun(dt) {
  sunTimer -= dt;
  if (sunTimer > 0) return;
  sunTimer = 0.25;
  const W = D.World;
  if (W && typeof W.sunDirection === 'function') {
    try { W.sunDirection(D.S.t, _sunOut); setSunDir(_sunOut.x, _sunOut.y, _sunOut.z); } catch (e) { /* keep the last good one */ }
  }
}

export function update(dt, el) {
  if (!ready) return;
  refreshSun(dt);
  for (let i = 0; i < SUBS.length; i++) {
    const s = SUBS[i];
    if (dead[s[0]]) continue;
    try { s[1].update(dt, el); } catch (e) { fail(s[0], e); }
  }
  dotTimer -= dt;
  if (dotTimer <= 0) {
    dotTimer = 1;
    rebuildDots(); syncInteractables(); drainBus();
    // another module may still be half-written: keep trying until everything lands
    if (!D.ready) load();
  }
  // the pushers only have to be right to within a step of an animal's walk
  pushTimer -= dt;
  if (pushTimer <= 0) { pushTimer = 0.1; rebuildPushers(); }
}

function rebuildDots() {
  let n = 0;
  for (let i = 0; i < SUBS.length; i++) {
    const s = SUBS[i];
    if (dead[s[0]] || !s[1].writeDots) continue;
    try { n = s[1].writeDots(DOTS, n); } catch (e) { fail(s[0], e); }
  }
  if (minimapDots.length < DOTS.length) {
    for (let i = minimapDots.length; i < DOTS.length; i++) minimapDots.push({ x: 0, z: 0, kind: '' });
  }
  for (let i = 0; i < n; i++) {
    const a = minimapDots[i], b = DOTS[i];
    a.x = b.x; a.z = b.z; a.kind = b.kind;
  }
  minimapDots.length = n;
}

// ------------------------------------------------------------------- daily ---
function each(fn) {
  for (let i = 0; i < SUBS.length; i++) {
    const s = SUBS[i];
    if (dead[s[0]] || !s[1][fn]) continue;
    try { s[1][fn](); } catch (e) { fail(s[0], e); }
  }
}
export function resetDaily() { each('resetDaily'); }
export function setQuality(q) { each2(q); }
function each2(q) {
  for (let i = 0; i < SUBS.length; i++) {
    const s = SUBS[i];
    if (dead[s[0]] || !s[1].setQuality) continue;
    try { s[1].setQuality(q); } catch (e) { fail(s[0], e); }
  }
}

/**
 * animals move out of a machine's way (DESIGN 20.6: Life.dodge).
 * farmer calls it as dodge(pos, radius) with a Vector3; the old signature
 * dodge(x, z, r) still works.  Animals inside the radius are moved out of it
 * and set running away from the machine, so nothing is ever run over.
 */
export function dodge(a, b, c) {
  let x, z, r;
  if (a && typeof a === 'object') { x = a.x; z = a.z; r = (typeof b === 'number' ? b : 3); }
  else { x = a; z = b; r = (typeof c === 'number' ? c : 3); }
  if (!(r > 0)) r = 3;
  for (let i = 0; i < SUBS.length; i++) {
    const s = SUBS[i];
    if (dead[s[0]] || !s[1].dodge) continue;
    try { s[1].dodge(x, z, r); } catch (e) { fail(s[0], e); }
  }
}

/**
 * core saves the animals' daily state with everything else (b71, round 4;
 * completed and proved in round 7 against PROMPT 13 "animals' daily state,
 * everything").  Still small on purpose - about 700 bytes of JSON for a whole
 * day of the farm:
 *
 *   { v: 3, day,
 *     milked: [0|1 x5],            which cows have been milked today
 *     cows:   [[x,z,milked,yaw] x5],   and where each of them is grazing
 *     hens:   [[x,z,inCoop] x10],  which hens are in the coop and which are out
 *     eggs:   [[x,z,tint,nest,day]..], which eggs are on the ground and where
 *     nests:  [0|1 x5],            which of the five straw nests holds an egg
 *     honey:  { fill:[f,f,f], t }, the hives' honey count and their fill timer
 *     dog:    { x, z, state, petDay, pets },
 *     crows:  { next, field, patch, wasWorking },
 *     fish:   { today, rod } }
 *
 * `milked` is kept at the top level as well as inside `cows` so a round-4 save
 * (v2, no `cows`) still loads.  Safe to call before init() and after a newGame.
 */
export function serialize() {
  const milked = [];
  for (let i = 0; i < Cows.cows.length; i++) milked.push(Cows.cows[i].milkedToday ? 1 : 0);
  return {
    v: 3, day: D.S.day, milked: milked,
    cows: ready ? Cows.cowState() : [],
    hens: ready ? Chickens.henState() : [],
    eggs: ready ? Chickens.eggState() : [],
    nests: nestState(),
    honey: Hives.fillState(),
    dog: Dog.dogState(),
    crows: Crows.crowState(),
    fish: Fishing.fishState(),
  };
}

/** which of the five straw nests holds an egg (derived, so it can never drift) */
function nestState() {
  const out = [];
  for (let i = 0; i < 5; i++) out.push(0);
  if (!ready) return out;
  const eggs = Chickens.eggState();
  for (let k = 0; k < eggs.length; k++) {
    const n = eggs[k][3] | 0;
    if (n >= 0 && n < out.length) out[n] = 1;
  }
  return out;
}

/** a deserialize() that lands before init() is kept and applied by init() */
let pending = null;

export function deserialize(data) {
  if (!data) return;
  if (!ready) { pending = data; return; }
  applySave(data);
}

function applySave(data) {
  if (!data) return;
  // v2 saves carry `milked` only; v3 carries the whole cow record
  if (data.cows && data.cows.length) Cows.setCows(data.cows);
  else if (data.milked) for (let i = 0; i < Cows.cows.length; i++) Cows.cows[i].milkedToday = !!data.milked[i];
  if (data.hens) Chickens.setHens(data.hens);
  if (data.honey) Hives.setFill(data.honey);
  if (data.eggs) Chickens.setEggs(data.eggs);
  if (data.dog) Dog.setDog(data.dog);
  if (data.crows) Crows.setCrows(data.crows);
  if (data.fish) Fishing.setFish(data.fish);
}

/**
 * ROUND 11 (A1, DESIGN 29.5): `Life.insectProbe()` -> `{minDist, maxPx, count,
 * inField}`, which core passes through as `DBG.insects()`.  Null until the
 * wildlife subsystem is really up (it is stepped in its own try/catch, so a
 * failure there must not throw here).
 */
export function insectProbe() {
  if (dead.wildlife || !Wildlife.insectProbe) return null;
  try { return Wildlife.insectProbe(); } catch (e) { return null; }
}

export function startFishing() {
  if (dead.fishing) return false;
  return !!Fishing.start();
}

/** one click or space during the fishing mini-game (farmer may route it here) */
export function click() {
  if (dead.fishing) return;
  Fishing.click();
}

/** test hooks (window.DBG.life.*) */
export function dbgDeps() {
  const ids = [];
  for (let i = 0; i < D.S.interactables.length; i++) ids.push(D.S.interactables[i].id);
  const coreState = (typeof window !== 'undefined' && window.DBG) ? window.DBG.State : null;
  return {
    ready: D.ready, missing: D.missing.slice(0),
    mine: myInteractables.length, inS: ids.join(','),
    stateIsCore: D.State === coreState,
    hasAdd: typeof (D.State && D.State.addInteractable),
    sIsCoreS: D.S === ((window.DBG && window.DBG.S) || null),
    stateKeys: Object.keys(D.State || {}).length,
    stateSSame: !!(D.State && D.State.S === D.S),
    coreKeys: Object.keys(coreState || {}).length,
  };
}
export function layEggs() { Chickens.layNow(); }
export function eggCount() { return Chickens.eggCount(); }
export function crowsNow(want, px, pz) { Crows.debugSpawn(want, px, pz); }
export function crowInfo() { return Crows.debugInfo(); }

/** the stable object the HUD draws the fishing bar from */
export const fishing = Fishing.state;

export const Life = {
  init, update, resetDaily, setQuality, dodge, serialize, deserialize, startFishing, click,
  insectProbe,
  minimapDots, pushers, fishing, errors, layEggs, eggCount, crowsNow, crowInfo, dbgDeps,
  get dotCount() { return minimapDots.length; },
  dogs: Dog.bramble,
  cows: Cows.cows,
  chickens: Chickens.chickens,
  hives: Hives.hives,
  pasture: P.pasture,
  /** the subsystems, for the console: window.DBG.life.subs.Flock.ducks */
  subs: { Chickens, Cows, Dog, Flock, Wildlife, Crows, Hives, Fishing },
};

export { Chickens, Cows, Dog, Flock, Wildlife, Crows, Hives, Fishing };
