/* =====================================================================
   games/farm/src/farmer/env.js      owner: farmer

   Every call the player module makes into another module goes through
   this file, and every one of them is guarded. Six agents write six
   modules at the same time: a missing, half built or broken module must
   degrade to a local stub, never take the player and the camera down.

   Two kinds of dependency:

   - core's backbone (state, bus, input, audio) is loaded with a dynamic
     import at module evaluation time (top level await, so main.js's
     "await import('./farmer/index.js')" waits for it and there is no
     race). Each one falls back to a tiny local implementation.
   - the other four modules (world, crops, hud, life) are reached through
     "window.DBG" (DESIGN.md section 16: core publishes every module
     facade there). They are never imported statically, so a module that
     does not exist yet can neither 404 nor break this import graph.
===================================================================== */
import * as THREE from 'three';

const noop = () => {};

/* ---------------------------------------------------------------------
   local fallbacks - only ever used while the real module is missing
--------------------------------------------------------------------- */

const FALL_WORLD = {
  groundAt() { return 0; },
  collide(pos) { return pos; },
  isIndoor() { return false; },
  setTrailerFill: noop,
  spawn: { x: 0, z: 18, yaw: 0 },
  /* DESIGN.md 1.2, so the core loop works before land lands */
  sellPoint: { pos: new THREE.Vector3(3, 0, 5), radius: 4 },
  sleepPoint: { pos: new THREE.Vector3(-20, 0, -14), radius: 3 },
  shopPoint: { pos: new THREE.Vector3(21, 0, 9), radius: 3.5 },
  fishPoint: { pos: new THREE.Vector3(-72, 0, 112), radius: 3 },
  debugSolids: [],
};

const FALL_CROPS = {};
const FALL_HUD = {};
const FALL_LIFE = { dodge: noop };

function fallbackS() {
  return {
    version: 1, started: false, paused: false, photo: false, test: false,
    quality: 'high', volume: 0.8, musicOn: true, sensitivity: 1.0,
    fps: 0, showFps: false,
    day: 1, t: 0.635, dayLength: 300, phase: 'golden',
    money: 0, xp: 0, level: 1, skillPoints: 0,
    skills: {}, owns: { scythe: true }, upgrades: {},
    fieldsOpen: { home: true },
    sack: { grain: 0, cap: 200, items: {} },
    stats: { cut: 0, golden: 0, earned: 0, sales: 0, eggs: 0, milk: 0, honey: 0,
             fish: 0, pumpkins: 0, seeds: 0, koi: 0, bigHarvests: 0 },
    goals: {}, milestones: {}, orders: [],
    weather: { kind: 'clear', intensity: 0, next: 90 },
    wind: { x: 0.8, z: 0.35, strength: 0.55, gust: 0 },
    rainGrowth: 1, indoors: false,
    player: {
      pos: new THREE.Vector3(0, 1.7, 18), yaw: 0, pitch: 0,
      fwd: new THREE.Vector3(0, 0, -1), speed: 0, onGround: true,
      inVehicle: null, view: 'fp', viewMachines: 'chase',
      swinging: 0, gathering: false,
    },
    machines: { tractor: null, combine: null },
    dog: { name: 'Bramble', pos: new THREE.Vector3(-14, 0, 17), state: 'follow' },
    cowNames: ['Daisy', 'Clover', 'Mabel', 'Rosie', 'Bella'],
    interactables: [],
    time: { lastSleepDay: 1, dayReport: null },
  };
}

function fallbackBus() {
  const map = new Map();
  return {
    on(name, fn) {
      let a = map.get(name);
      if (!a) { a = []; map.set(name, a); }
      a.push(fn);
      return () => { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
    },
    once(name, fn) {
      const off = this.on(name, (p) => { off(); fn(p); });
      return off;
    },
    emit(name, payload) {
      const a = map.get(name);
      if (!a) return;
      for (let i = 0; i < a.length; i++) {
        try { a[i](payload); } catch (e) { console.warn('farmer: bus listener for ' + name + ' threw', e); }
      }
    },
  };
}

/* Keyboard + mouse fallback, used only when core's input.js is missing.
   Works without pointer lock: deltas accumulate while a button is held. */
function fallbackInput(dom) {
  const down = Object.create(null);
  const edge = Object.create(null);
  const mouse = { dx: 0, dy: 0, left: false, right: false, leftEdge: false, rightEdge: false };
  let locked = false;
  const el = dom || (typeof document !== 'undefined' ? document.body : null);

  function kd(e) {
    if (e.repeat) return;
    if (!down[e.code]) edge[e.code] = true;
    down[e.code] = true;
    if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
  }
  function ku(e) { down[e.code] = false; }
  function mm(e) {
    if (locked || mouse.left || mouse.right) {
      mouse.dx += e.movementX || 0;
      mouse.dy += e.movementY || 0;
    }
  }
  function md(e) {
    if (e.button === 0) { if (!mouse.left) mouse.leftEdge = true; mouse.left = true; }
    if (e.button === 2) { if (!mouse.right) mouse.rightEdge = true; mouse.right = true; }
  }
  function mu(e) {
    if (e.button === 0) mouse.left = false;
    if (e.button === 2) mouse.right = false;
  }
  function cm(e) { e.preventDefault(); }
  function plc() { locked = !!document.pointerLockElement; }
  if (el && el.addEventListener) {
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('mousemove', mm);
    el.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    el.addEventListener('contextmenu', cm);
    document.addEventListener('pointerlockchange', plc);
  }
  return {
    isDown: (code) => !!down[code],
    pressed: (code) => !!edge[code],
    mouse,
    get locked() { return locked; },
    consumeMouse() {
      const dx = mouse.dx;
      const dy = mouse.dy;
      mouse.dx = 0; mouse.dy = 0;
      return { dx, dy };
    },
    lock() { if (el && el.requestPointerLock) { try { el.requestPointerLock(); } catch (e) { /* ignore */ } } },
    unlock() { if (document.exitPointerLock) document.exitPointerLock(); },
    frameEnd() {
      for (const k in edge) edge[k] = false;
      mouse.leftEdge = false; mouse.rightEdge = false;
    },
  };
}

function fallbackAudio() {
  return {
    play: noop, stopAll: noop, init: noop, setWind: noop, setRain: noop,
    setEngine: noop, setBirds: noop, setCrickets: noop, setMusic: noop, setVolume: noop,
  };
}

function fallbackState(S) {
  return {
    S,
    addMoney(n) { S.money += n; return n; },
    spend() { return false; },
    canAfford() { return false; },
    addGrain(n) {
      const left = S.sack.cap - S.sack.grain;
      const take = Math.max(0, Math.min(left, n | 0));
      S.sack.grain += take;
      return take;
    },
    addItem() { return 0; },
    sellAll() {
      const total = Math.round(S.sack.grain * 1.5);
      S.money += total;
      S.sack.grain = 0;
      return { total, breakdown: { grain: total }, orders: [] };
    },
    addXp: noop, buy() { return false; }, buySkill() { return false; },
    bumpStat: noop, setQuality: noop, save: noop, load() { return false; },
    hasSave() { return false; }, newGame: noop, resetDaily: noop,
    addInteractable(o) { if (S.interactables.indexOf(o) < 0) S.interactables.push(o); },
    removeInteractable(o) { const i = S.interactables.indexOf(o); if (i >= 0) S.interactables.splice(i, 1); },
  };
}

/* ---------------------------------------------------------------------
   the live dependency table
--------------------------------------------------------------------- */

export const Deps = {
  S: fallbackS(),
  State: null,
  Bus: fallbackBus(),
  Input: null,
  Audio: fallbackAudio(),
  usingFallbackInput: false,
  usingFallbackState: false,
};

function tryImport(path) {
  return import(path).then((m) => m, () => null);
}

function pick(...list) {
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m && typeof m === 'object') return m;
  }
  return null;
}

/* Core's backbone. Top level await keeps main.js honest: it cannot call
   Farmer.init() before these have settled. */
const [stateMod, busMod, inputMod, audioMod] = await Promise.all([
  tryImport('../state.js'),
  tryImport('../bus.js'),
  tryImport('../input.js'),
  tryImport('../audio.js'),
]);

{
  const st = stateMod ? pick(stateMod.State, stateMod) : null;
  if (st && st.S) {
    Deps.State = st;
    Deps.S = st.S;
  } else if (stateMod && stateMod.S) {
    Deps.S = stateMod.S;              /* named exports only */
    Deps.State = stateMod;
  } else {
    Deps.State = fallbackState(Deps.S);
    Deps.usingFallbackState = true;
  }
  const bus = busMod ? pick(busMod.Bus, busMod) : null;
  if (bus && typeof bus.on === 'function' && typeof bus.emit === 'function') Deps.Bus = bus;
  const au = audioMod ? pick(audioMod.Audio, audioMod) : null;
  if (au && typeof au.play === 'function') Deps.Audio = au;
}

/* ---------------------------------------------------------------------
   init - input needs the canvas element
--------------------------------------------------------------------- */

export function loadDeps(dom) {
  const im = inputMod ? pick(inputMod.Input, inputMod) : null;
  if (im && typeof im.isDown === 'function') {
    Deps.Input = im;
  } else {
    Deps.Input = fallbackInput(dom);
    Deps.usingFallbackInput = true;
  }
  const I = Deps.Input;
  if (typeof I.consumeMouse !== 'function') {
    /* core's input exists but does not hand over deltas: keep look alive */
    let dx = 0;
    let dy = 0;
    const el = dom || (typeof document !== 'undefined' ? document.body : null);
    if (el && el.addEventListener) {
      el.addEventListener('mousemove', (e) => {
        if (I.locked || (I.mouse && (I.mouse.left || I.mouse.right))) {
          dx += e.movementX || 0;
          dy += e.movementY || 0;
        }
      });
    }
    I.consumeMouse = () => { const o = { dx, dy }; dx = 0; dy = 0; return o; };
  }
  if (typeof I.pressed !== 'function') I.pressed = () => false;
  if (typeof I.isDown !== 'function') I.isDown = () => false;
  if (typeof I.frameEnd !== 'function') I.frameEnd = noop;
}

/* ---------------------------------------------------------------------
   Click edges (round 4, c45, DESIGN 22.6 item 2).

   A real mouse click is 80-120 ms but a fast one can land inside a single
   frame. Farmer used to sample the LEVEL `Input.mouse.left` and lost it:
   proved in round 3, two `click:` actions cut 0 plants while one
   `hold:640,360,150` cut 94. core adds `Input.consumeLeftEdge()` /
   `consumeRightEdge()` - a latch set on mousedown, returned once by the
   consume call, surviving to the next frame if unconsumed.

   Until a build has them the fallback reads the flags core already
   publishes (`mouse.leftEdge` / `mouse.rightEdge`). That fallback has to
   run at the TOP of the frame: controls.js calls `consumeMouse()`, which
   clears those flags, and farmer's own update runs after it.
--------------------------------------------------------------------- */
let edgeL = false;
let edgeR = false;

export function readClickEdges(I) {
  if (!I) return;
  if (typeof I.consumeLeftEdge === 'function') { if (I.consumeLeftEdge()) edgeL = true; }
  else if (I.mouse && I.mouse.leftEdge) edgeL = true;
  if (typeof I.consumeRightEdge === 'function') { if (I.consumeRightEdge()) edgeR = true; }
  else if (I.mouse && I.mouse.rightEdge) edgeR = true;
}
export function takeLeftEdge() { const v = edgeL; edgeL = false; return v; }
export function takeRightEdge() { const v = edgeR; edgeR = false; return v; }
export function clearClickEdges() { edgeL = false; edgeR = false; }

/* ---------------------------------------------------------------------
   world / crops / hud / life - re-resolved from window.DBG every frame
--------------------------------------------------------------------- */

export let World = FALL_WORLD;
export let Crops = FALL_CROPS;
export let Hud = FALL_HUD;
export let Life = FALL_LIFE;

export function refresh() {
  const d = (typeof window !== 'undefined' && window.DBG) ? window.DBG : null;
  if (!d) return;
  if (d.world && typeof d.world === 'object') World = d.world;
  if (d.crops && typeof d.crops === 'object') Crops = d.crops;
  if (d.hud && typeof d.hud === 'object') Hud = d.hud;
  if (d.life && typeof d.life === 'object') Life = d.life;
}

export function groundAt(x, z) {
  const f = World.groundAt;
  return typeof f === 'function' ? f(x, z) : 0;
}
export function collide(pos, radius) {
  const f = World.collide;
  if (typeof f === 'function') f(pos, radius);
}
export function isIndoor(pos) {
  const f = World.isIndoor;
  return typeof f === 'function' ? !!f(pos) : false;
}
export function pointOf(name) {
  const p = World[name];
  return (p && p.pos) ? p : FALL_WORLD[name];
}
/* land publishes some points as { pos } and some as plain { x, y, z }
   (World.bellPoint is the second shape), so this reads either one into
   the vector it is given and returns it, or null when there is none. */
const _bv = new THREE.Vector3();
export function pointInto(name, out) {
  const p = World[name];
  const o = out || _bv;
  if (p && p.pos) return o.copy(p.pos);
  if (p && typeof p.x === 'number') return o.set(p.x, typeof p.y === 'number' ? p.y : 0, p.z || 0);
  const f = FALL_WORLD[name];
  return (f && f.pos) ? o.copy(f.pos) : null;
}
export function setTrailerFill(v) {
  const f = World.setTrailerFill;
  if (typeof f === 'function') f(v);
}
export function debugSolids() {
  const s = World.debugSolids;
  return (s && typeof s.length === 'number') ? s : FALL_WORLD.debugSolids;
}

export function cutArc(origin, fwdXZ, radius, halfAngle) {
  const f = Crops.cutArc;
  if (typeof f !== 'function') return null;
  try { return f(origin, fwdXZ, radius, halfAngle); } catch (e) { return null; }
}
export function gatherAt(point, radius, dt) {
  const f = Crops.gatherAt;
  if (typeof f !== 'function') return null;
  try { return f(point, radius, dt); } catch (e) { return null; }
}
export function pickAt(point, radius) {
  const f = Crops.pickAt;
  if (typeof f !== 'function') return null;
  try { return f(point, radius); } catch (e) { return null; }
}
export function mowSegment(ax, az, bx, bz, width, opts) {
  const f = Crops.mowSegment;
  if (typeof f !== 'function') return 0;
  try { return f(ax, az, bx, bz, width, opts) | 0; } catch (e) { return 0; }
}
export function fieldAt(x, z) {
  const f = Crops.fieldAt;
  return typeof f === 'function' ? f(x, z) : null;
}

export function hudScreen() {
  const s = Hud.screen;
  return typeof s === 'undefined' ? null : s;
}
export function setPrompt(p) {
  const f = Hud.setPrompt;
  if (typeof f === 'function') { try { f(p); } catch (e) { /* hud not ready */ } }
}
export function clearPrompt() {
  const f = Hud.clearPrompt;
  if (typeof f === 'function') { try { f(); } catch (e) { /* ignore */ } }
}
export function openScreen(name) {
  const f = Hud.openScreen;
  if (typeof f === 'function') { try { f(name); } catch (e) { /* ignore */ } }
}
export function toast(title, text, kind) {
  const f = Hud.toast;
  if (typeof f === 'function') { try { f(title, text, kind); } catch (e) { /* ignore */ } }
}

export function emit(name, payload) {
  const b = Deps.Bus;
  if (b && typeof b.emit === 'function') { try { b.emit(name, payload); } catch (e) { /* ignore */ } }
}
export function on(name, fn) {
  const b = Deps.Bus;
  return (b && typeof b.on === 'function') ? b.on(name, fn) : noop;
}
export function play(name, opts) {
  const a = Deps.Audio;
  if (a && typeof a.play === 'function') { try { a.play(name, opts); } catch (e) { /* ignore */ } }
}
export function setEngine(rpm, load) {
  const a = Deps.Audio;
  if (a && typeof a.setEngine === 'function') { try { a.setEngine(rpm, load); } catch (e) { /* ignore */ } }
}
/* the combine reel bed (core added setReel in round 3, API 4.3) */
export function setReel(level) {
  const a = Deps.Audio;
  if (a && typeof a.setReel === 'function') { try { a.setReel(level); } catch (e) { /* ignore */ } }
}

/* ---------------------------------------------------------------------
   grain that is NOT in the sack: the combine's unloading arm and the
   tractor's towed trailer. core added State.sellGrain(n) in round 3
   (API section 3); until a build has it, hand the grain over in sack
   sized bites so every unit is still paid for and nothing is lost.
--------------------------------------------------------------------- */
export function sellGrain(n) {
  const St = Deps.State;
  const S = Deps.S;
  n = Math.round(n || 0);
  if (!(n > 0)) return { total: 0 };
  if (St && typeof St.sellGrain === 'function') {
    try { return St.sellGrain(n) || { total: 0 }; } catch (e) { /* fall through */ }
  }
  let grain = n;
  let paid = 0;
  if (!St || typeof St.addGrain !== 'function' || typeof St.sellAll !== 'function') {
    S.sack.grain += grain;
    return { total: 0 };
  }
  for (let i = 0; i < 24 && grain > 0; i++) {
    const cap = typeof St.sackCap === 'function' ? St.sackCap() : S.sack.cap;
    const room = cap - S.sack.grain;
    const take = Math.min(room, grain);
    if (take <= 0) break;
    St.addGrain(take);
    grain -= take;
    St.sellAll();
    paid += take;
  }
  return { total: paid };
}

/* the Big Harvest bell: crops owns the cut, land owns the model. The
   bronze swing is land's (requested in API.md); this calls it when it
   exists and does nothing until then, so ringing never breaks. */
export function harvestAllRipe() {
  const f = Crops.harvestAllRipe;
  if (typeof f !== 'function') return 0;
  try { return f() | 0; } catch (e) { return 0; }
}
export function ringBellWorld() {
  const f = World.ringBell;
  if (typeof f !== 'function') return false;
  try { return !!f(); } catch (e) { return false; }
}
/* life owns the fishing mini-game and its state object; while a line is
   in the water a left click casts, so farmer must not swing the scythe on
   the same click (round 3, DESIGN 21.4) */
export function fishingActive() {
  const l = Life;
  return !!(l && l.fishing && l.fishing.active);
}

/* life exports dodge(x, z, r) - machines never cut animals, they push them
   out of the way. Answered the request in API.md. */
export function dodge(x, z, radius) {
  const f = Life.dodge;
  if (typeof f === 'function') { try { f(x, z, radius); } catch (e) { /* ignore */ } }
}

/* ---------------------------------------------------------------------
   progression multipliers (DESIGN.md 9.2 and 9.3)
--------------------------------------------------------------------- */

export function has(id) {
  const S = Deps.S;
  return !!((S.owns && S.owns[id]) || (S.skills && S.skills[id]) || (S.upgrades && S.upgrades[id]));
}

const sc = { radius: 2.3, half: 0.9, dur: 0.42, golden: false };

/* the scythe: reach, arc angle and swing duration from items + skills */
export function scythe() {
  /* ROUND 8 (row 9): the starting scythe was 2.3 m / 0.9 rad, which measured
     14 clumps a swing on the gate lane - data.js has always documented "23
     clumps a swing at the starting scythe" and the shortfall is real (the
     lane lands on the edge of the cow pasture, where the clumps are thin).
     2.7 m / 1.05 rad measures 23-25 clumps, the documented number, and the
     first swing of the game cuts a swath you can see. */
  sc.radius = 2.7;
  sc.half = 1.05;
  sc.dur = 0.42;
  sc.golden = has('goldenscythe');
  if (has('blade1')) sc.radius = 3.0;
  if (has('c1')) sc.radius *= 1.2;
  if (has('x3')) sc.radius *= 1.25;
  if (has('arc1')) sc.half *= 1.25;
  if (has('c3')) sc.half *= 1.4;
  if (sc.golden) sc.half *= 1.6;
  if (sc.half > 1.6) sc.half = 1.6;
  if (has('swing1')) sc.dur *= 0.762;
  if (sc.golden) sc.dur /= 1.3;
  return sc;
}

/* c2 Rhythm: 8% faster per swing in a row, stacks to five */
export function rhythmMul(streak) {
  if (!has('c2')) return 1;
  const n = streak < 5 ? streak : 5;
  return 1 - 0.08 * n;
}

/* gather reach: base 3.2 m, g1 +25%, g3 8 m, x3 12 m */
export function reach() {
  let r = 3.2;
  if (has('g1')) r *= 1.25;
  if (has('g3')) r = r > 8 ? r : 8;
  if (has('x3')) r = r > 12 ? r : 12;
  return r;
}

export const BASE = {
  eye: 1.7, walk: 4.2, run: 8.0, gravity: 22, jump: 6.8, radius: 0.42,
  tpDist: 4.2, tpUp: 2.2, bobAmp: 0.06, bobHz: 1.7,
};
