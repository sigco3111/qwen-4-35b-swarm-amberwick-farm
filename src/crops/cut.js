// cut.js - owner: crops
// The swing. cutArc() is the one farmer calls on every left click; mowSegment() is the same thing
// as a thick line for the machines; harvestAllRipe() is the Big Harvest bell; pickAt() is the E on
// the pumpkin patch. All four end in the same place: aCut = 1 for the touched range only (one
// partial buffer upload), grain queued to settle into loose piles, 6-14 bits launched per clump,
// golden ears rolled at 1/400 (1/220 with x4), stats bumped and `crop:cut` emitted.

import * as THREE from 'three';
import { dep } from './deps.js';
import { fields, queryBox, goldenRate, markAttr } from './fields.js';
import { cropGeometry } from './meshes.js';
import * as bits from './bits.js';
import * as loose from './loose.js';

let NOW = 0;
export function setNow(t) { NOW = t; }

// The camera, written every frame by index.js. The Big Harvest bell uses it to decide WHERE the
// airborne bits go: 28 400 clumps cannot all throw bits into a 24 000 slot pool, and a bit 300 m
// away is culled by the bit LOD anyway, so the burst is concentrated within BIT_BURST of the
// camera and the rest of the valley is carried by the stubble, the soil decal and the piles.
let CAMX = 0, CAMZ = 0;
const BIT_BURST = 62;
export function setCam(x, z) { CAMX = x; CAMZ = z; }

// the kind of bit a crop throws: 0 grain, 1 straw, 2 seed, 3 husk
const KIND = { wheat: 0, barley: 0, sunflower: 2, corn: 0, pumpkin: 3, lavender: 2 };

let accCount = 0, accGolden = 0, accValue = 0, accField = null;
let lastMowEmit = -9;

function pumpkinsPerClump() {
  const h = (dep.CROPS && dep.CROPS.pumpkin && dep.CROPS.pumpkin.height) || 0.55;
  const g = cropGeometry('pumpkin', h);
  return (g && g.userData && g.userData.pumpkins) || 2;
}

// A cut throws a burst of grain, straw and husk out of the head height (0.6-1.1 m) with enough
// speed and enough air (DRAG 1.9 in bits.js) that the arc lasts 0.5-1.2 s: the player sees the
// burst for most of a second, not a sixth of one.
function spawnBits(x, y, z, kindBase, fx, fz, nb) {
  for (let k = 0; k < nb; k++) {
    const a = Math.random() * 6.2831853;
    const sp = 0.55 + Math.random() * 1.75;
    const push = 0.7 + Math.random() * 1.7;
    const r = Math.random();
    const kk = r < 0.5 ? kindBase : (r < 0.78 ? 1 : 3);
    bits.spawn(
      x + (Math.random() - 0.5) * 0.20,
      y + 0.55 + Math.random() * 0.60,
      z + (Math.random() - 0.5) * 0.20,
      Math.cos(a) * sp + fx * push,
      1.5 + Math.random() * 2.3,
      Math.sin(a) * sp + fz * push,
      y, kk, 0.020 + Math.random() * 0.030, NOW);
  }
}

/**
 * Kill one clump. Returns 1 when a golden ear, 0 otherwise, -1 when it was already dead.
 * `pileOn` defaults to true; the Big Harvest bell passes false for most clumps because 28 400
 * queued piles overflow the pool and the ring then overwrites the field the player is standing in.
 */
/* ROUND 11 (A7): the bit, pile and flight colours follow the crop being cut. One string compare a
   clump, no allocation, and the palette is written once per field boundary inside a batch. */
let CURCROP = '';

function kill(f, i, rate, fx, fz, yieldOn, nb, pileOn) {
  if (!f.aliveArr[i]) return -1;
  if (f.crop !== CURCROP) {
    CURCROP = f.crop;
    bits.setPalette(f.crop);
    loose.setPalette(f.crop);
  }
  f.aliveArr[i] = 0;
  f.cut[i] = 1;
  f.cutT[i] = NOW;
  f.regrowT[i] = -1;
  f.alive--; f.cutCount++;
  const gold = (f.groll[i] / 255) < rate ? 1 : 0;
  const x = f.pos[i * 3], y = f.pos[i * 3 + 1], z = f.pos[i * 3 + 2];
  accCount++;
  accField = f;
  if (gold) {
    accGolden++;
    const price = (dep.CROPS[f.crop] && dep.CROPS[f.crop].price) || 1;
    accValue += 9 * price;      // the extra nine times of a ten times golden ear
  }
  if (yieldOn && pileOn !== false) {
    // ROUND 6 (b92): the swing direction goes with the pile so the settled mound is laid along the
    // swath - the windrow line. `harvestAllRipe` passes 0,0 and gets a random angle.
    loose.queuePile(x, z, 1, gold, KIND[f.crop] || 0, NOW + 0.32 + Math.random() * 0.16, fx, fz);
  }
  // The soil decal is stamped for EVERY cut, including `{ yield: false }` (the tractor and the
  // combine keep the grain). That was the bug behind "the mown strip is hard to read from the
  // air": a machine swath queued no piles, so it got no decal at all. DESIGN 21.2 / farmer.
  loose.carpetAt(x, z, 1);
  /* ROUND 16 (T3): the straw floor of this clump - four stubble blades on the row, fourteen
     settled grain specks and the dark mulch quad at the foot of the standing wall. It is written
     on the same frame, so a swath reads as straw the instant the blade lands. */
  loose.settleScatter(x, z, f.rows === 'z' ? 1 : 0, gold);
  if (nb > 0) spawnBits(x, y, z, KIND[f.crop] || 0, fx, fz, nb);
  return gold;
}

function finish(count, golden, value, pos, extra, emitIt) {
  bits.flush();
  loose.flushPiles();
  loose.flushCarpet();
  if (count > 0 && emitIt !== false) {
    const st = dep.State;
    if (st && typeof st.bumpStat === 'function') {
      st.bumpStat('cut', count);
      if (golden > 0) {
        st.bumpStat('golden', golden);
        if (value > 0 && typeof st.bumpStat === 'function') st.bumpStat('goldenValue', value);
      }
    }
    const payload = { count, golden, pos, value, field: accField ? accField.id : null };
    if (extra) for (const k in extra) payload[k] = extra[k];
    dep.emit('crop:cut', payload);
  }
}

/**
 * The scythe swing. Kills every alive clump inside the arc and returns
 * { count, golden, value, pos, field }. `value` is the EXTRA money the golden ears are worth.
 */
export function cutArc(origin, fwd, radius, halfAngle, opts) {
  const out = { count: 0, golden: 0, value: 0, pos: null, field: null };
  if (!origin) return out;
  const r = Math.max(0.2, radius || 2.3);
  const ha = halfAngle === undefined ? 0.9 : halfAngle;
  const cosA = Math.cos(Math.max(0, Math.min(Math.PI, ha)));
  let fx = 0, fz = -1;
  if (fwd) {
    const l = Math.hypot(fwd.x || 0, fwd.z || 0);
    if (l > 1e-5) { fx = (fwd.x || 0) / l; fz = (fwd.z || 0) / l; }
  }
  const yieldOn = !opts || opts.yield !== false;
  const rate = goldenRate();
  accCount = 0; accGolden = 0; accValue = 0; accField = null;
  bits.beginBatch();
  const r2 = r * r;
  for (let fi = 0; fi < fields.length; fi++) {
    const f = fields[fi];
    if (!f.planted || f.alive <= 0) continue;
    if (origin.x + r < f.x0 - 1 || origin.x - r > f.x1 + 1) continue;
    if (origin.z + r < f.z0 - 1 || origin.z - r > f.z1 + 1) continue;
    const n = queryBox(f, origin.x - r, origin.z - r, origin.x + r, origin.z + r);
    let lo = -1, hi = -1;
    for (let k = 0; k < n; k++) {
      const i = f.qbuf[k];
      if (!f.aliveArr[i]) continue;
      const dx = f.pos[i * 3] - origin.x, dz = f.pos[i * 3 + 2] - origin.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      if (d2 > 0.09) {
        const inv = 1 / Math.sqrt(d2);
        if ((dx * fx + dz * fz) * inv < cosA) continue;
      }
      kill(f, i, rate, fx, fz, yieldOn, 30 + ((Math.random() * 26) | 0));
      if (lo < 0 || i < lo) lo = i;
      if (hi < 0 || i > hi) hi = i;
    }
    if (lo >= 0) markAttr(f, 'aCut', lo, hi);
  }
  out.count = accCount; out.golden = accGolden; out.value = accValue;
  out.pos = new THREE.Vector3(origin.x || 0, origin.y || 0, origin.z || 0);
  out.field = accField ? accField.id : null;
  finish(out.count, out.golden, out.value, out.pos);
  return out;
}

/** A thick line version of the arc, for the tractor and the combine header. */
export function mowSegment(ax, az, bx, bz, width, opts) {
  // A machine mows a little past the bar (a real cutter does) so the mown line is never thinner
  // than the bar and the jittered clump grid cannot leave an uncut tooth inside the swath.
  const half = Math.max(0.35, (width || 3) * 0.5) + 0.20;
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const len2 = len * len;
  let fx = 1, fz = 0;
  if (len > 1e-5) { fx = dx / len; fz = dz / len; }
  const yieldOn = !opts || opts.yield !== false;
  const rate = goldenRate();
  accCount = 0; accGolden = 0; accValue = 0; accField = null;
  bits.beginBatch();
  const x0 = Math.min(ax, bx) - half - 1, x1 = Math.max(ax, bx) + half + 1;
  const z0 = Math.min(az, bz) - half - 1, z1 = Math.max(az, bz) + half + 1;
  const h2 = half * half;
  for (let fi = 0; fi < fields.length; fi++) {
    const f = fields[fi];
    if (!f.planted || f.alive <= 0) continue;
    if (x1 < f.x0 - 1 || x0 > f.x1 + 1 || z1 < f.z0 - 1 || z0 > f.z1 + 1) continue;
    const n = queryBox(f, x0, z0, x1, z1);
    let lo = -1, hi = -1;
    for (let k = 0; k < n; k++) {
      const i = f.qbuf[k];
      if (!f.aliveArr[i]) continue;
      const px = f.pos[i * 3] - ax, pz = f.pos[i * 3 + 2] - az;
      let t = len2 > 1e-6 ? (px * dx + pz * dz) / len2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const ex = px - dx * t, ez = pz - dz * t;
      if (ex * ex + ez * ez > h2) continue;
      // A machine mow throws far fewer bits than a swing: `accCount` resets every call, so the old
      // "first 220 get 16" ladder meant a 60-clump frame ALWAYS paid the 16-bit rate (0.23 ms).
      // 6 bits for the first 80 clumps of a call and 2 after keeps it near 0.06 ms and still puts
      // a visible spray in front of the cutter bar.
      kill(f, i, rate, fx, fz, yieldOn, accCount < 80 ? 6 : 2);
      if (lo < 0 || i < lo) lo = i;
      if (hi < 0 || i > hi) hi = i;
    }
    if (lo >= 0) markAttr(f, 'aCut', lo, hi);
  }
  const count = accCount;
  // machines mow every frame: only tell audio/hud about it a few times a second
  const emit = count > 0 && NOW - lastMowEmit > 0.18;
  if (emit) lastMowEmit = NOW;
  finish(count, accGolden, accValue, new THREE.Vector3((ax + bx) * 0.5, 0, (az + bz) * 0.5), { machine: true }, emit);
  return count;
}

/**
 * The Big Harvest bell (DESIGN 21.4): EVERY ripe clump of EVERY open field falls in one press.
 *
 * The carpet is three things stacked, and each one is inside the budget:
 *   1. the STUBBLE - every cut clump becomes a short wide pale straw stub (shader.js), so the
 *      whole valley changes colour in one frame;
 *   2. the SOIL DECAL - `kill()` stamps `loose.carpetAt` for every clump, so a dark earth band
 *      grows under every cut cell however it was cut;
 *   3. the BITS and the PILES - the airborne golden burst and the settled golden piles.
 *
 * Only (3) is scarce. 28 400 clumps cannot all throw bits into a 24 000 slot pool, and a bit
 * 300 m away is culled by the bit LOD anyway, so the burst is concentrated within BIT_BURST of
 * the camera (where it is actually seen as a golden rain) and the far fields are carried by the
 * stubble, the decal and the piles. `spawned` is hard-capped so the pool can never overflow.
 */
export function harvestAllRipe() {
  const rate = goldenRate();
  accCount = 0; accGolden = 0; accValue = 0; accField = null;
  bits.beginBatch();
  const BURST_CAP = 17000;            // hard cap on airborne bits for the whole bell
  const b2 = BIT_BURST * BIT_BURST;
  let spawned = 0;
  for (let fi = 0; fi < fields.length; fi++) {
    const f = fields[fi];
    if (!f.planted || f.alive <= 0) continue;
    let lo = -1, hi = -1;
    for (let i = 0; i < f.total; i++) {
      if (!f.aliveArr[i]) continue;
      if (f.growth[i] < 0.6) continue;
      const dx = f.pos[i * 3] - CAMX, dz = f.pos[i * 3 + 2] - CAMZ;
      const near = dx * dx + dz * dz < b2;
      let nb = 0;
      if (near && spawned < BURST_CAP) {
        nb = spawned < 2500 ? 6 : (spawned < 7000 ? 4 : 2);
        if (spawned + nb > BURST_CAP) nb = BURST_CAP - spawned;
        spawned += nb;
      }
      // A settled pile for every clump near the camera (so `gatherAt` works where the player is)
      // and only every fourth clump beyond it. 28 400 queues overflow the 6 000 slot pool even
      // after merging, and a wrapped ring then overwrites the field the player is standing in -
      // that was the "I cut the whole valley and there is nothing to pick up" bug.
      kill(f, i, rate, 0, 0, true, nb, near || (i & 3) === 0);
      if (lo < 0 || i < lo) lo = i;
      if (hi < 0 || i > hi) hi = i;
    }
    if (lo >= 0) markAttr(f, 'aCut', lo, hi);
  }
  const count = accCount;
  const pos = new THREE.Vector3(0, 0, 0);
  finish(count, accGolden, accValue, pos, { bell: true });
  if (count > 0) dep.State.bumpStat && dep.State.bumpStat('bigHarvests', 1);
  return count;
}

/** E on the pumpkin patch: pumpkins are picked, not cut. */
export function pickAt(point, radius) {
  const out = { pumpkin: 0, count: 0, pos: null };
  if (!point) return out;
  const r = Math.max(0.5, radius || 2.6);
  const r2 = r * r;
  const per = pumpkinsPerClump();
  for (let fi = 0; fi < fields.length; fi++) {
    const f = fields[fi];
    if (!f.planted || f.crop !== 'pumpkin' || f.alive <= 0) continue;
    if (point.x + r < f.x0 - 1 || point.x - r > f.x1 + 1) continue;
    if (point.z + r < f.z0 - 1 || point.z - r > f.z1 + 1) continue;
    const n = queryBox(f, point.x - r, point.z - r, point.x + r, point.z + r);
    let lo = -1, hi = -1;
    for (let k = 0; k < n; k++) {
      const i = f.qbuf[k];
      if (!f.aliveArr[i]) continue;
      const dx = f.pos[i * 3] - point.x, dz = f.pos[i * 3 + 2] - point.z;
      if (dx * dx + dz * dz > r2) continue;
      f.aliveArr[i] = 0;
      f.cut[i] = 1;                 // the shader hides the fruit (aRole 2) and keeps the vine
      f.cutT[i] = NOW;
      f.regrowT[i] = -1;
      f.alive--; f.cutCount++;
      out.count++; out.pumpkin += per;
      if (lo < 0 || i < lo) lo = i;
      if (hi < 0 || i > hi) hi = i;
    }
    if (lo >= 0) markAttr(f, 'aCut', lo, hi);
  }
  out.pos = new THREE.Vector3(point.x || 0, point.y || 0, point.z || 0);
  if (out.count > 0) {
    const st = dep.State;
    if (st && typeof st.bumpStat === 'function') st.bumpStat('pumpkins', out.pumpkin);
    dep.emit('crop:pick', { pumpkin: out.pumpkin, count: out.count, pos: out.pos });
  }
  return out;
}
