// index.js - owner: crops
// The one facade the rest of the game talks to (DESIGN.md 4.2). Nothing else is exported.
//
//    Crops.init(scene)                  Crops.update(dt, elapsed, camera)
//    Crops.cutArc(origin, fwd, r, ha)   Crops.mowSegment(ax, az, bx, bz, w, opts)
//    Crops.harvestAllRipe()             Crops.gatherAt(point, radius, dt)
//    Crops.pickAt(point, radius)        Crops.fieldAt / fieldPct / serialize / deserialize
//    Crops.setQuality(q)                Crops.fields
//    Crops.chunkStats()                 ROUND 4: chunks, triangles and clumps per LOD ring (c42)
//
// The `await loadDeps()` below runs once, before main.js gets control: it picks up core's
// state/bus/data and land's World.groundAt when those modules exist and keeps the local fallbacks
// from deps.js when they do not. That is why crops can boot in any order and never throws.

import * as THREE from 'three';
import { dep, loadDeps } from './deps.js';
import { UNI, syncShared, syncLod, syncLight, PUSH_CAP } from './shader.js';
import * as F from './fields.js';
import * as FLOOR from './floor.js';
import * as CHUNKS from './chunks.js';
import * as CUT from './cut.js';
import * as BITS from './bits.js';
import * as LOOSE from './loose.js';

await loadDeps();

let inited = false;
let elapsedRef = 0;
let pctT = 0;
const offs = [];

// life exports `Life.pushers = [{ x, z, r, s }, ...]` (the animals). Read it every frame through a
// guarded lookup so a missing module or a missing export can never throw; until then it stays null
// and only the player, the machines and the dog bend the wheat.
let lifeMod = null;
try { lifeMod = await import('../life/index.js'); } catch (e) { lifeMod = null; }

// ------------------------------------------------------------------ the back-light (b63b)
// The rim needs the sun DIRECTION IN VIEW SPACE (three.js gives the fragment shader a view space
// normal) and a strength that is zero in a storm and at night. Land owns the sun, so crops asks
// for `World.sunDir` and falls back to the same little elevation model until it exists - the
// request is in API.md. Either way this costs one vector transform per frame and nothing else.
const SUN_KEYS = [
  [0.00, -42], [0.16, -22], [0.21, -6], [0.25, 3.5], [0.30, 16], [0.40, 47],
  [0.50, 63], [0.58, 26], [0.635, 11], [0.68, 3], [0.735, -3], [0.80, -11],
  [0.88, -26], [1.00, -42],
];
const _sunW = new THREE.Vector3();
const _sunV = new THREE.Vector3();
// a scratch for land's sunDirection(t, out) - hoisted so syncRim() allocates nothing per frame
const _sunOut = { x: 0, y: 1, z: 0 };

function sunElev(t) {
  t = t - Math.floor(t);
  for (let i = 1; i < SUN_KEYS.length; i++) {
    if (t <= SUN_KEYS[i][0]) {
      const a = SUN_KEYS[i - 1], b = SUN_KEYS[i];
      const k = (t - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * k;
    }
  }
  return SUN_KEYS[SUN_KEYS.length - 1][1];
}

function sunWorld(t, out) {
  const fn = dep.sunDir;
  if (fn) {
    const o = fn(t, _sunOut);
    if (o && typeof o.x === 'number') { out.set(o.x, o.y, o.z); return out; }
  }
  const e = sunElev(t) * Math.PI / 180;
  const u = Math.max(-0.4, Math.min(1.4, (t - Math.floor(t) - 0.25) / 0.51));
  const az = Math.PI * u;
  const ce = Math.cos(e);
  return out.set(Math.cos(az) * ce, Math.sin(e), Math.sin(az) * ce);
}

/* ---------------------------------------------------------------- ROUND 9 (c92) - THE LIGHT RIG
   DESIGN 27.5: `World.lightRig` gains `sunCol, sunInt, ambCol, ambInt, fogCol, fogDensity, wet`;
   land writes them, crops reads them every frame. Land has not published those keys yet this round,
   so `readRig()` takes them when they are there and DERIVES the same seven from the round-5 shape
   of the rig (`sun.hex/intensity`, `hemiSky/hemiGround/hemiIntensity`, `ambient`, `fog`) when they
   are not - the brief's fallback, plus the real rig, so the field obeys the weather today and keeps
   obeying it when land's keys land. Nothing here allocates: `_rig` is reused forever. */
const _rig = {
  sunCol: null, sunInt: 1, ambCol: null, ambInt: 0.4,
  fogCol: null, fogDensity: 0, wet: 0,
};
const _rigOut = {
  sunCol: [1, 1, 1], sunInt: 1, ambCol: [0.4, 0.4, 0.45], ambInt: 0.4,
  fogCol: [0, 0, 0], fogDensity: 0, wet: 0,
};
function hex3(hex, out) {
  if (typeof hex !== `string` || hex.charAt(0) !== `#` || hex.length !== 7) return false;
  const n = parseInt(hex.slice(1), 16);
  out[0] = ((n >> 16) & 255) / 255; out[1] = ((n >> 8) & 255) / 255; out[2] = (n & 255) / 255;
  return true;
}
/** The rig as crops sees it. Never null, never throws, allocates nothing. */
function readRig() {
  const W = dep.W;
  const r = (W && W.lightRig) || null;
  const o = _rigOut;
  o.sunInt = 1; o.ambInt = 0.4; o.wet = 0; o.fogDensity = 0;
  o.sunCol[0] = 1; o.sunCol[1] = 1; o.sunCol[2] = 1;
  o.ambCol[0] = 0.4; o.ambCol[1] = 0.4; o.ambCol[2] = 0.45;
  if (!r) {
    // ROUND 9 diagnostic: the rig is the one thing crops cannot fake, so a missing one is counted
    // and published instead of being silently defaulted (see the report).
    if (typeof window !== `undefined`) {
      window.__CROPS_NORIG = (window.__CROPS_NORIG || 0) + 1;
      window.__CROPS_W = !!dep.W;
      window.__CROPS_RIG = !!(dep.W && dep.W.lightRig);
    }
    return o;
  }
  // --- the seven DESIGN 27.5 keys, when land publishes them
  if (Array.isArray(r.sunCol) && r.sunCol.length >= 3) {
    o.sunCol[0] = r.sunCol[0]; o.sunCol[1] = r.sunCol[1]; o.sunCol[2] = r.sunCol[2];
    o.sunInt = typeof r.sunInt === `number` ? r.sunInt : 1;
  } else if (r.sun && hex3(r.sun.hex, o.sunCol)) {
    o.sunInt = typeof r.sun.intensity === `number` ? r.sun.intensity : 1;
  }
  let ambSet = false;
  if (Array.isArray(r.ambCol) && r.ambCol.length >= 3) {
    o.ambCol[0] = r.ambCol[0]; o.ambCol[1] = r.ambCol[1]; o.ambCol[2] = r.ambCol[2];
    o.ambInt = typeof r.ambInt === `number` ? r.ambInt : 0.4;
    ambSet = true;
  }
  if (!ambSet && r.hemiSky && hex3(r.hemiSky, o.ambCol)) {
    // the round-5 rig has no ambient colour of its own: the hemisphere sky IS the ambient
    o.ambInt = typeof r.hemiIntensity === `number` ? r.hemiIntensity * 0.55 : 0.45;
    if (r.ambient && hex3(r.ambient.hex, _rig.ambCol)) {
      const ai = typeof r.ambient.intensity === `number` ? r.ambient.intensity : 0;
      const w = Math.min(0.6, ai * 0.5);
      o.ambCol[0] += (_rig.ambCol[0] - o.ambCol[0]) * w;
      o.ambCol[1] += (_rig.ambCol[1] - o.ambCol[1]) * w;
      o.ambCol[2] += (_rig.ambCol[2] - o.ambCol[2]) * w;
      o.ambInt += ai * 0.25;
    }
  }
  if (typeof r.fogDensity === `number`) o.fogDensity = r.fogDensity;
  else if (r.fog && typeof r.fog.far === `number` && r.fog.far > r.fog.near) {
    // the round-5 rig publishes a LINEAR fog; express it as a density the way an exp2 fog would
    o.fogDensity = 0.6 / Math.max(20, r.fog.far - r.fog.near);
  }
  if (typeof r.wet === `number`) o.wet = Math.max(0, Math.min(1, r.wet));
  // --- and the wet the state knows about, whichever source is stronger
  const S = dep.S;
  const w = S.weather;
  const inten = w && typeof w.intensity === `number` ? Math.max(0, Math.min(1, w.intensity)) : 0;
  const kind = w ? w.kind : `clear`;
  const byWeather = kind === `storm` ? Math.max(0.55, inten) : (kind === `rain` ? inten * 0.7 : 0);
  const rg = typeof S.rainGrowth === `number` ? (S.rainGrowth - 1) / 1.5 : 0;
  o.wet = Math.max(o.wet, byWeather, Math.max(0, Math.min(1, rg)));
  return o;
}

const _fwd = new THREE.Vector3();

function syncRim(camera, dt) {
  const S = dep.S;
  const w = S.weather;
  const kind = w ? w.kind : 'clear';
  const inten = w && typeof w.intensity === 'number' ? w.intensity : 0;
  // a storm has no sun to rim against; rain takes most of it off; night has none at all
  let on = 1;
  if (kind === 'storm') on = 0;
  else if (kind === 'rain') on = 1 - Math.min(1, inten) * 0.85;
  const elev = sunElev(S.t === undefined ? 0.635 : S.t);
  on *= Math.max(0, Math.min(1, (elev + 3) / 9));
  // golden hour is the warm one; noon is a whiter, weaker rim
  const warm = Math.max(0, Math.min(1, (26 - elev) / 22));
  UNI.rim.value.setRGB(1.0, 0.74 + 0.16 * warm, 0.44 + 0.30 * warm);
  // ROUND 5 (b79): round 4's strength was 0.30 + 0.42*warm = 0.59 at golden hour and the rim was
  // still invisible in a shot, because it was a WASH (dot squared) over the whole head. The shader
  // now cubes it into an EDGE, so it can carry more: 0.55 + 0.75*warm = 1.06 at golden hour.
  UNI.rimOn.value = on * (0.55 + 0.75 * warm);
  if (camera) {
    sunWorld(S.t === undefined ? 0.635 : S.t, _sunW);
    _sunV.copy(_sunW).transformDirection(camera.matrixWorldInverse);
    UNI.sunView.value.copy(_sunV);
    // `sunBack`: how much the camera looks TOWARDS the sun, 0..1. A back-light only reads when the
    // sun is roughly behind the subject, so the rim is strongest looking into it and never fully
    // off looking away from it (the 0.30 floor keeps the sun side of the field glowing either way).
    camera.getWorldDirection(_fwd);
    const d = _fwd.x * _sunW.x + _fwd.y * _sunW.y + _fwd.z * _sunW.z;
    UNI.sunBack.value = 0.30 + 0.70 * Math.max(0, Math.min(1, d));
  }
}

export const Crops = {
  /** the six field records: { id, def, alive, total, cutCount, ... } for the hud and the minimap */
  fields: F.fields,

  init(scene) {
    if (inited) return;
    inited = true;
    // ROUND 13 (F1): the floor probe walks the scene, so it needs the scene handle
    FLOOR.setScene(scene);
    F.init(scene);
    BITS.init(scene);
    LOOSE.init(scene);
    // plant every open field. core emits `field:bought` for each of them after newGame/load and
    // `game:new` / `game:loaded` carry the whole set; planting is idempotent, so do all of them.
    offs.push(dep.on('field:bought', (p) => { if (p && p.id) F.plant(p.id); }));
    offs.push(dep.on('game:new', () => { F.resetAll(); F.plantOpen(); BITS.clear(); LOOSE.clearAll(); }));
    offs.push(dep.on('game:loaded', () => { F.plantOpen(); }));
    offs.push(dep.on('time:slept', () => { F.regrowAll(); BITS.clear(); }));
    offs.push(dep.on('skill:bought', () => { F.refreshGolden(); }));
    Crops.setQuality(dep.S.quality || 'high');
  },

  /** Wind, gusts, pushers, the LOD bands, regrowth, the settle queue and the carpet. Allocates nothing. */
  update(dt, elapsed, camera) {
    elapsedRef = elapsed || 0;
    const S = dep.S;
    const wind = S.wind;
    const ws = wind && typeof wind.strength === 'number' ? wind.strength : 0.55;
    const wg = wind && typeof wind.gust === 'number' ? wind.gust : 0;
    // a slow travelling gust that land can override through S.wind.gust
    const auto = 0.5 + 0.5 * Math.sin(elapsedRef * 0.31) * Math.sin(elapsedRef * 0.117 + 2.1);
    const gust = Math.min(1.7, 0.30 + auto * 0.70 + wg * 0.35 + ws * 0.30);
    syncShared(camera, wind, gust, elapsedRef);
    syncRim(camera, dt);
    // ROUND 9 (c92): the field takes the world's light every frame
    syncLight(readRig());

    // pushers: the farmer, every machine, the dog and (when life exports them) the animals
    let n = 0;
    const P = UNI.push.value;
    const pl = S.player;
    if (pl && pl.pos && n < PUSH_CAP) { P[n].set(pl.pos.x, pl.pos.z, 1.6, 1); n++; }
    const ms = S.machines;
    if (ms) {
      const t = ms.tractor, c = ms.combine;
      if (t && t.pos && n < PUSH_CAP) { P[n].set(t.pos.x, t.pos.z, 2.6, 1.4); n++; }
      if (c && c.pos && n < PUSH_CAP) { P[n].set(c.pos.x, c.pos.z, 2.6, 1.4); n++; }
    }
    if (S.dog && S.dog.pos && n < PUSH_CAP) { P[n].set(S.dog.pos.x, S.dog.pos.z, 0.9, 0.8); n++; }
    const lp = lifeMod && (lifeMod.Life || lifeMod.default) ? (lifeMod.Life || lifeMod.default).pushers : null;
    if (Array.isArray(lp)) {
      for (let i = 0; i < lp.length && n < PUSH_CAP; i++) {
        const a = lp[i];
        if (!a || typeof a.x !== 'number') continue;
        P[n].set(a.x, a.z, a.r || 0.9, a.s || 0.9); n++;
      }
    }
    UNI.pushN.value = n;

    BITS.setTime(elapsedRef);
    if (camera) {
      BITS.setCam(camera.position);
      CUT.setCam(camera.position.x, camera.position.z);
      // ROUND 8 (c82): the floor sheet fades its straw litter out past 34 m, so it needs the camera
      FLOOR.setCam(camera.position.x, camera.position.z);
      // ROUND 4 (c42): the chunk bands. One pass over ~130 chunks, only touching the meshes that
      // changed band, so the frustum - not the vertex shader - decides what is submitted.
      CHUNKS.update(camera.position.x, camera.position.z);
    }
    CUT.setNow(elapsedRef);
    F.updateRegrow(dt, elapsedRef);
    LOOSE.update(elapsedRef);

    // field:pct about once a second, only for the fields that changed
    pctT += dt;
    if (pctT >= 1) {
      pctT = 0;
      const fs = Crops.fields;
      for (let i = 0; i < fs.length; i++) {
        const f = fs[i];
        if (!f.planted) continue;
        if (typeof f.lastPct !== 'number') f.lastPct = -1;
        const p = f.total ? 1 - f.alive / f.total : 0;
        if (Math.abs(p - f.lastPct) > 0.0004) {
          f.lastPct = p;
          dep.emit('field:pct', { id: f.id, pct: p });
        }
      }
    }
  },

  cutArc(origin, fwd, radius, halfAngle, opts) { return CUT.cutArc(origin, fwd, radius, halfAngle, opts); },
  mowSegment(ax, az, bx, bz, width, opts) { return CUT.mowSegment(ax, az, bx, bz, width, opts); },
  harvestAllRipe() { return CUT.harvestAllRipe(); },
  pickAt(point, radius) { return CUT.pickAt(point, radius); },
  /** { grain, bits, gold, n } - a REUSED object, read it and forget it. grain is what to addGrain. */
  gatherAt(point, radius, dt) { return LOOSE.gatherAt(point, radius, dt, elapsedRef); },

  fieldAt(x, z) { return F.fieldAt(x, z); },
  fieldPct(id) { return F.fieldPct(id); },
  serialize() { return F.serialize(); },
  deserialize(d) { return F.deserialize(d); },

  /**
   * ROUND 4 (c42): what the chunker is doing right now. `bands.near/mid/far` count the chunks,
   * the clumps and the triangles of each distance ring, `submitted` is everything the six field
   * billboard meshes add on top, and `cap` is the 1 300 000 the orchestrator set. Core can pass
   * this straight through as `DBG.chunkStats()`.
   */
  chunkStats() { return CHUNKS.stats(); },

  /**
   * ROUND 13 (F1, DESIGN 32.3 #2) - `Crops.floorProbe(x, y, w, h [, lit, crk])`.
   * The floor ALONE: it hides every `crops:` mesh except the `:floor` sheets, calls `DBG.box`, and
   * restores. `lit` / `crk` gate the straw-litter layer and the furrow/chaff/tramline layer so the
   * three layers can be ablated by name. Additive - no existing signature changed. The request in
   * API.md is that core pass this straight through as `DBG.floorProbe`.
   */
  floorProbe(x, y, w, h, lit, crk) { return FLOOR.probe(x, y, w, h, lit, crk); },
  /** ROUND 13 (F1): the two floor ablation gates on their own, for a manual ablation. */
  floorDbg(lit, crk) { return FLOOR.setDbg(lit, crk); },
  /** ROUND 16 (T3): `DBG.grainProbe`'s door - settled stubble / grain / mulch in a radius. */
  settledIn(x, z, r) { return LOOSE.settledIn(x, z, r); },
  /** ROUND 16 (T3): the straw floor's live instance counts. */
  strawCounts() { return LOOSE.counts(); },

  /**
   * ROUND 13 (F3/F13) - the layer ablations. DESIGN 32.1 F13 asks me to "find what draws them by
   * ablation ... and name it", and F1 asks for the same on the floor. Until now the only way to
   * hide one layer was to guess a mesh name in the console, and the shot harness eats quotes, so
   * each layer gets a named method instead of a string argument.
   *
   *   Crops.hideFar(true)      the six far billboard meshes (the 42 m+ band)
   *   Crops.hideTuft(true)     the painted near-tuft cards (inside TUFT_R)
   *   Crops.hideNear(true)     the dense modelled clumps (the near band)
   *   Crops.hideMid(true)      the mid-band clumps
   *   Crops.hideFloor(true)    the mulch sheets
   *   Crops.hideAll(true)      every `crops:` mesh
   *
   * Each returns how many meshes it touched and flips `visible` back when called with `false`.
   * Additive; nothing in the game calls any of them.
   */
  hideLayer(kind, on) {
    const sc = (typeof window !== 'undefined' && window.AMBERWICK) ? window.AMBERWICK.scene : null;
    if (!sc) return -1;
    let n = 0;
    sc.traverse((o) => {
      const nm = o.name;
      if (!nm || nm.indexOf('crops:') !== 0) return;
      // ROUND 13: `endsWith`, not `slice(-n)` - the first draft counted the suffix lengths by eye
      // and was off by one on all five, so every ablation silently matched nothing (found with
      // `dbgLayers()`, which is why that probe exists).
      let hit = false;
      if (kind === 'all') hit = true;
      else if (kind === 'far') hit = nm.endsWith('far');
      else if (kind === 'tuft') hit = nm.endsWith('tuft');
      else if (kind === 'near') hit = nm.endsWith('near');
      else if (kind === 'mid') hit = nm.endsWith('mid');
      else if (kind === 'floor') hit = nm.endsWith('floor');
      if (!hit) return;
      o.visible = !on;
      n++;
    });
    return n;
  },
  /** ROUND 13: what the scene actually holds under `crops:`, for writing an ablation against. */
  dbgLayers() {
    const sc = (typeof window !== 'undefined' && window.AMBERWICK) ? window.AMBERWICK.scene : null;
    const out = { total: 0, far: 0, tuft: 0, near: 0, mid: 0, floor: 0, other: 0, sample: [] };
    if (!sc) return out;
    sc.traverse((o) => {
      const nm = o.name;
      if (!nm || nm.indexOf('crops:') !== 0) return;
      out.total++;
      if (out.sample.length < 8) out.sample.push(nm);
      if (nm.endsWith('far')) out.far++;
      else if (nm.endsWith('tuft')) out.tuft++;
      else if (nm.endsWith('near')) out.near++;
      else if (nm.endsWith('mid')) out.mid++;
      else if (nm.endsWith('floor')) out.floor++;
      else out.other++;
    });
    return out;
  },
  /* ROUND 15 (T6) - THE ROLE GATE core has been asking for since round 14. Its `DBG.headProbe`
     name rule cannot isolate a sunflower head because every crops chunk mesh is named
     `crops:<field>:<n>:near`, so `headProbe(..., 'sunflower')` measured the whole plant and the
     report had to label every "head" number as the plant's. core built the other half in round 14
     (`DBG.headProbe(x,y,w,h,cropId,role)` calls this and clears it to 0 in a `finally`, and reports
     `roleGate:'crops'` once it exists); this is my half.

       Crops.setIsoRole(0)   off - every normal frame. THE ONLY VALUE THE GAME EVER RUNS AT.
       Crops.setIsoRole(1)   head / flower only (the sunflower disc and petals, the cereal ear)
       Crops.setIsoRole(2)   fruit only (the pumpkin gourd)
       Crops.setIsoRole(3)   foliage only (leaves, blades, the vine)

     It writes ONE shared uniform that every crop material's fragment shader reads, and the shader
     discards a fragment whose own `aRole` is not the one asked for. The far billboards carry
     `aRole` 0, so isolating a role also drops them - which is what "the head alone" means. Nothing
     in the game calls this; only a probe does, and a probe clears it. Additive: no existing
     signature changed and the default path costs one compare per fragment. */
  setIsoRole(role) {
    const n = (typeof role === 'number' && isFinite(role)) ? Math.max(0, Math.min(3, role | 0)) : 0;
    UNI.isoRole.value = n;
    return n;
  },
  /** The gate's current value, for a report that has to say what it measured. */
  isoRole() { return UNI.isoRole.value; },

  hideFar(on) { return this.hideLayer('far', on); },
  hideTuft(on) { return this.hideLayer('tuft', on); },
  hideNear(on) { return this.hideLayer('near', on); },
  hideMid(on) { return this.hideLayer('mid', on); },
  hideFloor(on) { return this.hideLayer('floor', on); },
  hideAll(on) { return this.hideLayer('all', on); },

  setQuality(q) {
    F.setQuality(q);
    BITS.setQuality(q);
    LOOSE.setQuality(q);
    // Low quality trades the dense ear for a shorter near ring and a much shorter mid ring; the
    // chunk grid itself never changes (the partition is baked at plant time).
    // ROUND 5 (P1-5): high went 22/46 -> 18/42. Measured from 20 m up over the home field the
    // frame was 1 305 091 triangles against the 1 300 000 cap - 5 091 OVER. These two numbers are
    // what actually decide it (they override the LOD defaults in shader.js at init), and the six
    // far billboard meshes submit all 28 400 clumps = 56 800 triangles on top of every chunk ring.
    const low = q === 'low';
    // ROUND 7 (c71 / row 10): 18 -> 16. The near clump grew (a tent spikelet costs 4 triangles, not
    // 2) and at eye level in Home Wheat the frame measured 1 296 956 of the 1 300 000 cap - 3 044
    // of headroom. 16 m still covers every view the orchestrator probes and takes the worst measured
    // view back to ~1.2 M. `def.clumps` in data.js is core's and is untouched.
    CHUNKS.setLod(low ? 11 : 14, low ? 28 : 42);
    syncLod();
  },
};

export default Crops;