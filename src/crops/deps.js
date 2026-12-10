// deps.js - owner: crops
// Crops must never hard-crash because another module is missing or was written after us.
// Everything outside src/crops/ is reached through this file: core's S / State / bus / data and
// land's World.groundAt are imported dynamically and, when they are not there yet, local
// fallbacks (copied from DESIGN.md sections 1.3, 2, 3 and 5) are used instead.
// index.js awaits loadDeps() once, at module load, so by the time Crops.init() runs the real
// modules are already wired in and the fallbacks are simply never touched.

import * as THREE from 'three';

// ------------------------------------------------------------------ fallback data
// DESIGN.md 5 - CROPS
export const FB_CROPS = {
  wheat: { name: 'Wheat', price: 1.5, color: '#e8c15a', dark: '#7a6528', height: 1.15, regrow: 210, kind: 'cut' },
  barley: { name: 'Barley', price: 1.1, color: '#e6d79a', dark: '#8a7a45', height: 1.25, regrow: 230, kind: 'cut', whiskers: true },
  sunflower: { name: 'Sunflower', price: 2.5, color: '#f2c022', dark: '#5a4a18', height: 2.1, regrow: 300, kind: 'cut', seed: 'seed' },
  corn: { name: 'Corn', price: 1.6, color: '#d8c85a', dark: '#4f7a2a', height: 2.3, regrow: 320, kind: 'cut' },
  pumpkin: { name: 'Pumpkin', price: 9.0, color: '#e07a1e', dark: '#4f7a2a', height: 0.55, regrow: 360, kind: 'pick' },
  lavender: { name: 'Lavender', price: 3.2, color: '#9a6fc8', dark: '#6a7a4a', height: 0.85, regrow: 260, kind: 'cut' },
};

// DESIGN.md 24.3 - THE FIXED CROP COLOUR TABLE. core writes this same table into data.js this
// round as `CROPS[id].pal` (and `GROUND.pal`); `pal()` below returns core's object whenever it is
// there. This copy exists only so a headless boot with no data.js still gets the round 6 hexes and
// so crops never has to invent one - it is NOT a second source of truth. If the two ever disagree,
// data.js wins and this table is dead code.
/* ROUND 13: this fallback copy is now the ROUND-12 table (API.md "## Round 12 tables"), nine keys,
   so a headless boot with no data.js renders what the live table renders. It is still not a second
   source of truth - data.js wins whenever it is there. */
export const FB_PAL = {
  wheat: { head: '#d8a841', headLit: '#f0c85b', headDark: '#966e2a', stalk: '#b08e4a', stalkBase: '#70572d', leaf: '#8c7c46', soil: '#867650', floor: '#867650', kernel: '#604624' },
  barley: { head: '#e8c66f', headLit: '#f8df8b', headDark: '#ac8c4c', stalk: '#c4aa6e', stalkBase: '#76633d', leaf: '#a09463', soil: '#968863', floor: '#968863', kernel: '#685334' },
  sunflower: { head: '#e8c825', headLit: '#f8df3c', headDark: '#b08d19', stalk: '#6c884c', stalkBase: '#4b6432', leaf: '#61783e', soil: '#827453', floor: '#827453', kernel: '#4c331a' },
  corn: { head: '#c3d667', headLit: '#d8ec89', headDark: '#859c46', stalk: '#82a65a', stalkBase: '#517036', leaf: '#7e9c51', soil: '#8c805a', floor: '#8c805a', kernel: '#556830' },
  pumpkin: { head: '#d67f40', headLit: '#f09648', headDark: '#964c21', stalk: '#707e4e', stalkBase: '#4f5c34', leaf: '#677443', soil: '#9a8d5f', floor: '#9a8d5f', kernel: '#5c381c' },
  lavender: { head: '#926cb4', headLit: '#b08fd6', headDark: '#66437c', stalk: '#748669', stalkBase: '#506047', leaf: '#68785b', soil: '#8c885c', floor: '#8c885c', kernel: '#442c4e' },
};
/** DESIGN.md 24.3 - GROUND.pal, the ground tones floor.js mixes its furrows from. */
export const FB_GROUND_PAL = {
  grass: ['#7d8c3e', '#6f7f34', '#5d6f2c', '#465722', '#374718', '#9a8a48'],
  yard: ['#8a6a45', '#75573a', '#5e4529', '#4e3a22'],
  hills: ['#7a8340', '#6b7434', '#5a6429', '#4f5a26', '#8a7c40'],
};

// DESIGN.md 1.3 - the six fields
export const FB_FIELDS = [
  { id: 'home', name: 'Home Wheat', crop: 'wheat', x0: 34, z0: 8, x1: 88, z1: 56, clumps: 6000, buy: 0, rowAxis: 'x' },
  { id: 'barley', name: 'North Barley', crop: 'barley', x0: -34, z0: -92, x1: 26, z1: -46, clumps: 5400, buy: 1200, rowAxis: 'x' },
  { id: 'sunflower', name: 'Sunflower Rise', crop: 'sunflower', x0: 96, z0: -34, x1: 142, z1: 16, clumps: 3600, buy: 2600, rowAxis: 'z' },
  { id: 'corn', name: 'Stream Corn', crop: 'corn', x0: 44, z0: 74, x1: 96, z1: 120, clumps: 4200, buy: 5000, rowAxis: 'x' },
  { id: 'pumpkin', name: 'Stone Pumpkins', crop: 'pumpkin', x0: -100, z0: 6, x1: -50, z1: 52, clumps: 1400, buy: 7000, rowAxis: 'x' },
  { id: 'lavender', name: 'Ridge Lavender', crop: 'lavender', x0: -124, z0: -96, x1: -62, z1: -50, clumps: 4600, buy: 12000, rowAxis: 'z' },
];

// DESIGN.md 2 - the parts of S that crops reads
function fbState() {
  return {
    version: 1, started: false, paused: false, photo: false, test: false,
    quality: 'high', volume: 0.8, musicOn: true, sensitivity: 1, fps: 0, showFps: false,
    day: 1, t: 0.635, dayLength: 300, phase: 'golden',
    money: 0, xp: 0, level: 1, skillPoints: 0,
    skills: {}, owns: { scythe: true }, upgrades: {},
    fieldsOpen: { home: true },
    sack: { grain: 0, cap: 200, items: {} },
    stats: { cut: 0, golden: 0, earned: 0, sales: 0, eggs: 0, milk: 0, honey: 0, fish: 0, pumpkins: 0, seeds: 0, koi: 0, bigHarvests: 0 },
    goals: {}, milestones: {}, orders: [],
    weather: { kind: 'clear', intensity: 0, next: 90 },
    wind: { x: 0.8, z: 0.35, strength: 0.55, gust: 0 },
    rainGrowth: 1, indoors: false,
    player: {
      pos: new THREE.Vector3(0, 1.7, 18), yaw: Math.PI, pitch: 0, fwd: new THREE.Vector3(0, 0, -1),
      speed: 0, onGround: true, inVehicle: null, view: 'fp', viewMachines: 'chase', swinging: 0, gathering: false,
    },
    machines: { tractor: null, combine: null },
    dog: { name: 'Bramble', pos: new THREE.Vector3(-14, 0, 17), state: 'follow' },
    cowNames: ['Daisy', 'Clover', 'Mabel', 'Rosie', 'Bella'],
    interactables: [],
    time: { lastSleepDay: 1, dayReport: null },
  };
}

// ------------------------------------------------------------------ the dep object
export const dep = {
  S: fbState(),
  CROPS: FB_CROPS,
  FIELDS: FB_FIELDS,
  GOODS: {},
  groundAt(x, z) { return 0; },
  emit(name, payload) { fbBus.emit(name, payload); },
  on(name, fn) { return fbBus.on(name, fn); },
  State: {
    bumpStat(key, n) { const s = dep.S.stats; s[key] = (s[key] || 0) + (n || 0); },
    addGrain(n) { const s = dep.S.sack; const a = Math.max(0, Math.min(s.cap - s.grain, n | 0)); s.grain += a; return a; },
    addItem(kind, n) { const it = dep.S.sack.items; it[kind] = (it[kind] || 0) + n; return n; },
    addMoney(n) { dep.S.money += n; dep.emit('econ:money', { money: dep.S.money, delta: n, reason: 'crops' }); },
    addXp(n) { dep.S.xp += n; },
  },
  core: { state: false, bus: false, data: false, world: false },
  log: [],   // what the fallback bus saw, newest last (only used when core bus.js is missing)
};

// a tiny stand-in bus so the fallback path still works end to end
const fbBus = {
  map: new Map(),
  on(name, fn) {
    let l = this.map.get(name);
    if (!l) { l = []; this.map.set(name, l); }
    l.push(fn);
    return () => { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
  },
  emit(name, payload) {
    if (dep.log.length > 300) dep.log.shift();
    dep.log.push({ name, payload });
    const l = this.map.get(name);
    if (!l) return;
    for (let i = 0; i < l.length; i++) { try { l[i](payload); } catch (e) { console.warn('crops: bus handler threw', e); } }
  },
};

function first(m, names) {
  for (let i = 0; i < names.length; i++) {
    const v = m ? m[names[i]] : undefined;
    if (v !== undefined && v !== null) return v;
  }
  return null;
}

const STATE_FNS = ['bumpStat', 'addGrain', 'addItem', 'addMoney', 'addXp', 'sellAll', 'addInteractable', 'removeInteractable'];

async function safe(promise) { try { await promise; } catch (e) { /* module not there yet - keep the fallback */ } }

// Called once from index.js at module load. Never throws, never rejects.
export async function loadDeps() {
  await safe(import('../state.js').then((m) => {
    dep.core.state = true;
    const S = first(m, ['S', 'state', 'default']);
    if (S && typeof S === 'object' && S.player) dep.S = S;
    const st = first(m, ['State']);
    for (const k of STATE_FNS) {
      if (typeof m[k] === 'function') dep.State[k] = m[k].bind(m);
      else if (st && typeof st[k] === 'function') dep.State[k] = st[k].bind(st);
    }
  }));
  await safe(import('../bus.js').then((m) => {
    if (typeof m.emit === 'function' && typeof m.on === 'function') {
      dep.core.bus = true;
      dep.emit = m.emit.bind(m);
      dep.on = m.on.bind(m);
    }
  }));
  await safe(import('../data.js').then((m) => {
    if (m.CROPS && typeof m.CROPS === 'object') { dep.CROPS = Object.assign({}, FB_CROPS, m.CROPS); dep.core.data = true; }
    if (Array.isArray(m.FIELDS) && m.FIELDS.length) dep.FIELDS = m.FIELDS;
    if (m.GOODS) dep.GOODS = m.GOODS;
    // round 6 (DESIGN 24.3): core's fixed colour tables. `GROUND` may be the table itself or a
    // namespace holding it; both are accepted so a rename in data.js cannot blank the floor.
    if (m.GROUND) dep.GROUND = m.GROUND;
  }));
  await safe(import('../world/index.js').then((m) => {
    const W = first(m, ['World', 'default']) || m;
    // ROUND 9 (DESIGN 27.5, c92): crops reads `World.lightRig` every frame. Keeping the module
    // object here means index.js can poll it with one property access and never re-import.
    if (W) dep.W = W;
    if (W && typeof W.groundAt === 'function') {
      dep.core.world = true;
      const g = W.groundAt.bind(W);
      dep.groundAt = (x, z) => { const y = g(x, z); return Number.isFinite(y) ? y : 0; };
    }
    // round 4 (b63b): the back-light needs the sun DIRECTION. Land owns it; ask for it here and
    // keep the local elevation model in index.js when it is not exported yet (API.md request).
    if (typeof W.sunDirection === 'function') dep.sunDir = W.sunDirection.bind(W);
    else if (typeof W.sunDir === 'function') dep.sunDir = W.sunDir.bind(W);
  }));
  // round 6: the `src/world/suntime.js` fall-through is GONE. `World.sunDirection(t, out)` is
  // exported from src/world/index.js (DESIGN 24.5 #4, asked in rounds 4 and 5) and index.js calls
  // it directly behind a guard, with the little elevation model as the only stub.
  return dep;
}

// ------------------------------------------------------------------ the colour tables (24.3)
/**
 * `CROPS[id].pal` - the ONE source of a crop colour. core writes it in data.js this round; the
 * FB_PAL copy above is used only while data.js has not caught up, and it carries the same hexes.
 * Returns a frozen-ish object with all seven keys so a caller can never read undefined.
 */
/* ROUND 13: the reader used to return SEVEN keys and silently dropped the two core added in the
   round-12 table (`floor` and `kernel`, API.md "## Round 12 tables"). `floor.js` wants `pal.floor`
   for the sheet and `meshes.js`/`tuft.js` want `pal.kernel` for a dark centre, so both are passed
   through now. `soil` and `floor` are the same hex by core's own design, so a caller that has not
   switched yet renders identically - this is additive, nothing changes for the seven old keys.
   The fallbacks for the two new keys are the round-12 hexes walked from the round-6 `soil`/`head`
   they replace, so a headless boot with no data.js still gets a sane tone. */
export function pal(crop) {
  const c = dep.CROPS && dep.CROPS[crop];
  const p = (c && c.pal) || FB_PAL[crop] || FB_PAL.wheat;
  const f = FB_PAL[crop] || FB_PAL.wheat;
  const out = {
    head: p.head || f.head, headLit: p.headLit || f.headLit, headDark: p.headDark || f.headDark,
    stalk: p.stalk || f.stalk, stalkBase: p.stalkBase || f.stalkBase,
    leaf: p.leaf || f.leaf, soil: p.soil || f.soil,
  };
  out.floor = p.floor || f.floor || out.soil;
  out.kernel = p.kernel || f.kernel || out.headDark;
  /* ROUND 13 (C2): core added a tenth key, `straw` - the settled litter a field leaves on its own
     floor. API.md/DESIGN 32 name it as the surface `DBG.floorProbe()` measures together with
     `floor`, and F1 asks that the litter stay within 25 % of the sheet's value, so `floor.js` and
     `tuft.js` walk the litter to it instead of to a constant. Fallback: the round-12 `soil`, which
     is what the litter was walked to before. */
  out.straw = p.straw || f.straw || out.soil;
  return out;
}

/**
 * `GROUND.pal` - the ground tones. core's table (data.js, DESIGN 24.3) spells the third array
 * `hill` and the second `yard`; the fallback spells them `hills` / `yard`. Both are accepted so a
 * rename on either side cannot blank the floor.
 */
export function groundPal() {
  const g = dep.GROUND;
  const src = (g && g.pal) || g || FB_GROUND_PAL;
  return {
    grass: src.grass || FB_GROUND_PAL.grass,
    yard: src.yard || src.dirt || FB_GROUND_PAL.yard,
    hills: src.hill || src.hills || FB_GROUND_PAL.hills,
  };
}
