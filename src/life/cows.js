// ---------------------------------------------------------------------------
// cows.js - five named cows in the fenced pasture.  They wander, graze, turn
// their heads to look at you, moo, and you bump into them instead of through
// them.  E milks a cow once a day.  Five InstancedMeshes for all five cows
// (body, head, front legs, back legs, tail) plus one for the milk bucket.
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D, regInteractable } from './deps.js';
import { buildVox, Rig, rr, clamp, yawFor, tone, INK } from './vox.js';
import { P } from './places.js';
import { groundY, resolveSolid, moveToward, faceTravel, animalSound } from './herd.js';

const N = 5;
const PASTURE = P.pasture;
const GATE = P.pastureGate;
const TROUGH = P.trough;
/** a cow keeps this far off the rails, and this far off the gate */
const MARGIN = 1.2;
const GATE_R = 4.0;
const TROUGH_R = 1.9;
/**
 * Round 6 (b97): round 5 baked three coats, but the cow was still a BOX - one
 * 1.02 x 0.92 x 1.72 cube with a darker cube under it - and at 3 m that is a
 * shed with legs.  Now:
 *   - the barrel is FIVE tapered slabs (a high narrow shoulder, a deep mid
 *     barrel, a wider rump, a light back line and a sagging dark belly) plus a
 *     dark brisket under the chest, so the silhouette tapers front to back;
 *   - the legs have a KNEE, a thinner cannon, a fetlock and a hoof;
 *   - the TAIL IS ITS OWN MESH with a tuft, so she can swish it (round 5 baked
 *     it into the body and it could never move);
 *   - every coat is a five-step tone ladder built with `tone()`: light back,
 *     mid flank, dark belly, darkest underline.  The black coat starts at
 *     0x585049 instead of 0x4a4640 so its shadow side is a dark grey and not a
 *     hole - the fix is albedo, not a light request.
 */
const COATS = [
  { back: 0xdcd4c0, patch: 0x3c3833, muzzle: 0xc88a80, horns: 1, k: [0.90, 0.79, 0.68, 0.57] },
  { back: 0x585049, patch: 0xe4dcce, muzzle: 0xa88070, horns: 0, k: [0.92, 0.83, 0.72, 0.60] },
  { back: 0xab7a4c, patch: 0x8a5c36, muzzle: 0xc89a6a, horns: 0, k: [0.90, 0.80, 0.69, 0.58] },
];
/** Daisy and Bella are the horned dairy black-and-white; Clover the brown; Mabel and Rosie the black-and-white */
const COW_COAT = [0, 2, 1, 1, 0];
const FALLBACK_NAMES = ['Daisy', 'Clover', 'Mabel', 'Rosie', 'Bella'];

export const cows = [];
let rigs = null, bucket = null, contacts = null;
let mooAt = -9;

/** the five tones of one coat, light to dark, clamped into the DESIGN window */
function ladder(C) {
  return {
    back: C.back, up: tone(C.back, C.k[0]), mid: tone(C.back, C.k[1]),
    low: tone(C.back, C.k[2]), under: tone(C.back, C.k[3]),
  };
}

/**
 * One patch of hair, as three overlapping cubes instead of one slab: a dark
 * core, a mid rim a little bigger and a thin lighter edge a little bigger
 * again.  `flat` says the patch lies on a horizontal face (the back or the
 * rump) instead of a vertical one, so the three steps grow in the other two
 * axes.  Deterministic - the same offsets every load, no allocation.
 */
function patchRun(v, C, T, x, y, z, h, d, flat) {
  const p = C.patch;
  const dark = tone(p, 0.86), rim = tone(p, 1.16), edge = tone(p, 1.42);
  if (flat) {
    v.cube(x, y, z, h, d * 0.55, d * 0.62, dark, { jitter: 0.05 });
    v.cube(x + h * 0.30, y - 0.012, z + d * 0.10, h * 0.72, d * 0.42, d * 0.86, rim, { jitter: 0.06 });
    v.cube(x - h * 0.26, y - 0.020, z - d * 0.16, h * 0.52, d * 0.34, d * 0.50, edge, { jitter: 0.07 });
  } else {
    v.cube(x, y, z, h * 0.55, d * 0.62, d * 0.58, dark, { jitter: 0.05 });
    v.cube(x, y - d * 0.10, z + d * 0.14, h * 0.42, d * 0.74, d * 0.84, rim, { jitter: 0.06 });
    v.cube(x, y + d * 0.16, z - d * 0.18, h * 0.34, d * 0.46, d * 0.52, edge, { jitter: 0.07 });
  }
}

function cowBody(C) {
  const T = ladder(C);
  return buildVox(v => {
    // ---- the barrel: five tapered slabs, deep in the middle, dark underneath ----
    v.cube(0, 1.20, -0.66, 0.96, 0.84, 0.58, T.back);                  // shoulder, high and narrow
    v.cube(0, 1.06, 0.02, 1.06, 0.98, 0.92, T.back);                   // mid barrel, the deepest
    v.cube(0, 1.14, 0.72, 1.02, 0.90, 0.60, T.up);                     // rump, wider at the hooks
    v.cube(0, 1.52, 0.02, 0.88, 0.14, 1.56, tone(C.back, 1.05));       // the back line, lightest
    v.cube(0.30, 1.50, -0.42, 0.26, 0.14, 0.44, T.up);                 // withers R
    v.cube(-0.30, 1.50, -0.42, 0.26, 0.14, 0.44, T.up);                // withers L
    v.cube(0, 0.68, 0.04, 0.92, 0.32, 1.32, T.low);                    // belly, a step down
    v.cube(0, 0.55, 0.10, 0.78, 0.18, 1.06, T.under);                  // underline, darkest
    v.cube(0, 0.62, -0.50, 0.60, 0.30, 0.46, T.mid);                   // brisket
    // ---- the patch pattern.  ROUND 7 (b123): round 6 painted each patch as ONE
    // flat slab 0.05 thick, so at 3 m a Holstein was a cream brick with two black
    // stickers on it (shots/farm-055813-29988-02.png).  A real patch has an edge
    // that wanders and a value of its own, so every patch is now THREE overlapping
    // cubes at slightly different depths and tones - a dark core, a mid rim and a
    // thin lighter edge - which reads as a patch of hair and not as a decal.
    patchRun(v, C, T, 0.535, 1.06, 0.16, 0.60, 0.82);                  // flank R
    patchRun(v, C, T, -0.535, 0.94, -0.30, 0.50, 0.66);                // flank L
    patchRun(v, C, T, 0.14, 1.585, 0.24, 0.06, 0.70, 1);               // on the back
    patchRun(v, C, T, -0.24, 1.26, -0.945, 0.46, 0.06, 0, 1);          // shoulder
    patchRun(v, C, T, 0.28, 1.30, 1.015, 0.46, 0.06, 0, 1);            // rump
    patchRun(v, C, T, 0.545, 1.30, 0.62, 0.34, 0.40);                  // hip
    v.cube(0, 0.60, 0.60, 0.48, 0.34, 0.54, 0xd8a0a0);                 // udder
    v.cube(0.12, 0.40, 0.60, 0.09, 0.18, 0.09, 0xc89090);              // teat
    v.cube(-0.12, 0.40, 0.60, 0.09, 0.18, 0.09, 0xc89090);             // teat
  });
}

/**
 * The head, in the coordinates of the neck joint at the top of the shoulder.
 * The face TAPERS: a wide poll, a narrower cheek and a small muzzle, so the
 * head is not a cube on a stick.
 */
function cowHead(C) {
  const T = ladder(C);
  return buildVox(v => {
    v.cube(0, -0.10, -0.24, 0.56, 0.66, 0.56, T.up, { rx: 0.10 });     // the neck, thick
    v.cube(0, -0.30, -0.44, 0.44, 0.30, 0.34, T.mid, { rx: 0.10 });    // the neck underside
    v.cube(0, -0.16, -0.62, 0.48, 0.44, 0.46, T.back);                 // poll
    v.cube(0, -0.24, -0.80, 0.38, 0.34, 0.30, T.up);                   // cheek, narrower
    v.cube(0.21, -0.20, -0.62, 0.06, 0.26, 0.26, C.patch);             // a patch on one cheek
    v.cube(0, -0.34, -0.96, 0.28, 0.24, 0.20, C.muzzle);               // muzzle, small
    v.cube(0.07, -0.34, -1.06, 0.06, 0.06, 0.04, INK);                 // nostril R
    v.cube(-0.07, -0.34, -1.06, 0.06, 0.06, 0.04, INK);                // nostril L
    v.cube(0, -0.46, -0.94, 0.22, 0.10, 0.18, tone(C.muzzle, 0.86));   // the jaw / chin
    v.cube(0, -0.14, -0.985, 0.13, 0.30, 0.05, C.patch === C.back ? T.back : C.patch); // blaze
    if (C.horns) {
      v.cube(0.22, 0.02, -0.58, 0.10, 0.11, 0.10, 0xe0d2b0);           // horn R
      v.cube(-0.22, 0.02, -0.58, 0.10, 0.11, 0.10, 0xe0d2b0);          // horn L
      v.cube(0.27, 0.09, -0.58, 0.06, 0.06, 0.06, 0xcfc0a0);
      v.cube(-0.27, 0.09, -0.58, 0.06, 0.06, 0.06, 0xcfc0a0);
    }
    v.cube(0.29, -0.16, -0.46, 0.14, 0.11, 0.18, T.mid);               // ear R
    v.cube(-0.29, -0.16, -0.46, 0.14, 0.11, 0.18, T.mid);              // ear L
    v.cube(0.22, -0.08, -0.72, 0.05, 0.05, 0.04, INK);                 // eye R
    v.cube(-0.22, -0.08, -0.72, 0.05, 0.05, 0.04, INK);                // eye L
    v.cube(0, -0.42, -0.26, 0.40, 0.06, 0.34, 0x8a3a2a);               // bell strap
    v.cube(0, -0.55, -0.28, 0.17, 0.17, 0.15, 0xeec23c);               // bell
  });
}

/**
 * One leg, from the hip down: a thick thigh, a visible KNEE, a thinner cannon,
 * a fetlock and a hoof.  Round 5 was one box and a block.
 */
function cowLeg(C) {
  const T = ladder(C);
  const leg = tone(C.back, 0.94);
  return buildVox(v => {
    for (const s of [1, -1]) {
      const x = s * 0.32;
      v.cube(x, -0.22, 0, 0.28, 0.48, 0.32, leg);                      // thigh
      v.cube(x, -0.48, -0.01, 0.30, 0.16, 0.34, T.mid);                // the knee
      v.cube(x, -0.66, 0, 0.20, 0.30, 0.22, tone(C.back, 0.86));       // cannon, thinner
      v.cube(x, -0.82, 0, 0.22, 0.12, 0.24, T.mid);                    // fetlock
      v.cube(x, -0.92, -0.01, 0.24, 0.14, 0.27, C.hoof || INK);        // hoof
    }
  });
}

/** the tail, its own mesh so it can swish: three cubes and a dark tuft */
function cowTail(C) {
  const T = ladder(C);
  return buildVox(v => {
    v.cube(0, -0.22, 0.02, 0.12, 0.46, 0.12, T.mid, { rx: 0.10 });
    v.cube(0, -0.56, 0.06, 0.10, 0.32, 0.10, T.low, { rx: 0.14 });
    v.cube(0, -0.78, 0.11, 0.20, 0.26, 0.20, C.patch, { rx: 0.14 });   // the tuft
  });
}

function bucketGeo() {
  return buildVox(v => {
    v.cube(0, 0.13, 0, 0.28, 0.26, 0.28, 0x9a958a);
    v.cube(0, 0.26, 0, 0.31, 0.05, 0.31, 0x8a857a);
    v.cube(0, 0.24, 0, 0.24, 0.04, 0.24, 0xf2ecda);               // milk in the bucket
    v.cube(0, 0.42, 0, 0.055, 0.30, 0.055, 0xf4ecd8);             // the stream
    v.cube(0.16, 0.30, 0, 0.03, 0.10, 0.03, 0x6a6560);            // handle
    v.cube(-0.16, 0.30, 0, 0.03, 0.10, 0.03, 0x6a6560);
    v.cube(0, 0.36, 0, 0.32, 0.03, 0.03, 0x6a6560);
  });
}

/**
 * A wander target inside the pasture that is not on the gate and not in the
 * trough.  pickTarget() from herd.js does not know about the fence furniture.
 */
function pickPastureTarget(c, minD) {
  const x0 = PASTURE.x0 + MARGIN, x1 = PASTURE.x1 - MARGIN;
  const z0 = PASTURE.z0 + MARGIN, z1 = PASTURE.z1 - MARGIN;
  for (let i = 0; i < 8; i++) {
    const x = x0 + Math.random() * (x1 - x0);
    const z = z0 + Math.random() * (z1 - z0);
    const dx = x - c.x, dz = z - c.z;
    if (dx * dx + dz * dz < minD * minD) continue;
    const gx = x - GATE.x, gz = z - GATE.z;
    if (gx * gx + gz * gz < (GATE_R + 2) * (GATE_R + 2)) continue;
    const tx = x - TROUGH.x, tz = z - TROUGH.z;
    if (tx * tx + tz * tz < TROUGH_R * TROUGH_R) continue;
    c.tx = x; c.tz = z; return;
  }
  c.tx = (x0 + x1) * 0.5 + rr(-4, 4);
  c.tz = (z0 + z1) * 0.5 + rr(-4, 4);
}

/**
 * The fence is solid: put her back inside the rectangle, and keep her off the
 * gate so five cows never pile up against it while the player walks in.
 */
function keepInPasture(c) {
  const x0 = PASTURE.x0 + MARGIN, x1 = PASTURE.x1 - MARGIN;
  const z0 = PASTURE.z0 + MARGIN, z1 = PASTURE.z1 - MARGIN;
  let out = false;
  if (c.x < x0) { c.x = x0; out = true; } else if (c.x > x1) { c.x = x1; out = true; }
  if (c.z < z0) { c.z = z0; out = true; } else if (c.z > z1) { c.z = z1; out = true; }
  const gx = c.x - GATE.x, gz = c.z - GATE.z;
  const gd2 = gx * gx + gz * gz;
  if (gd2 < GATE_R * GATE_R) {
    const gd = Math.sqrt(gd2);
    if (gd < 1e-3) { c.x = GATE.x; c.z = GATE.z + GATE_R; }
    else { c.x = GATE.x + gx / gd * GATE_R; c.z = GATE.z + gz / gd * GATE_R; }
    out = true;
  }
  if (out) {
    // send her back to the middle of the pasture instead of grinding on the rail
    const mx = (PASTURE.x0 + PASTURE.x1) * 0.5, mz = (PASTURE.z0 + PASTURE.z1) * 0.5;
    c.tx = mx + rr(-8, 8); c.tz = mz + rr(-8, 8);
    if (c.state !== 'walk') { c.state = 'walk'; c.t = rr(4, 9); }
  }
}

function milkCow(c) {
  if (c.milkedToday) return;
  c.milkedToday = true;
  c.milkT = 1.6;
  if (D.Audio && D.Audio.play) { D.Audio.play('milk'); D.Audio.play('pour', { gain: 0.5 }); }
  if (D.State.addItem) D.State.addItem('milk', 1);
  if (D.State.bumpStat) D.State.bumpStat('milk', 1);
  if (D.Bus && D.Bus.emit) D.Bus.emit('milked', { name: c.name, x: c.x, z: c.z });
}

export function init(scene, contactPool) {
  contacts = contactPool;
  rigs = [];
  for (let k = 0; k < COATS.length; k++) {
    const lg = cowLeg(COATS[k]);
    rigs.push(new Rig(scene, [
      { geo: cowBody(COATS[k]), name: 'cow-body' + k },
      { geo: cowHead(COATS[k]), name: 'cow-head' + k },
      { geo: lg, name: 'cow-legF' + k },
      { geo: lg, name: 'cow-legB' + k },
      { geo: cowTail(COATS[k]), name: 'cow-tail' + k },
    ], N));
  }
  bucket = new Rig(scene, [{ geo: bucketGeo(), name: 'bucket' }], N, { shadow: false });

  const names = (D.S.cowNames && D.S.cowNames.length >= N) ? D.S.cowNames : FALLBACK_NAMES;
  for (let i = 0; i < N; i++) {
    const c = {
      name: names[i] || FALLBACK_NAMES[i],
      label: 'Milk ' + (names[i] || FALLBACK_NAMES[i]),
      x: rr(PASTURE.x0 + 5, PASTURE.x1 - 5), z: rr(PASTURE.z0 + 6, PASTURE.z1 - 5), y: 0,
      yaw: rr(0, 6.28), tx: 0, tz: 0, state: 'graze', t: rr(1, 6), ph: rr(0, 6.28),
      graze: 1, look: 0, moo: rr(6, 26), milkedToday: false, milkT: 0,
      moving: 0, sc: rr(0.92, 1.08), seed: rr(0, 10), vi: COW_COAT[i],
      chew: rr(0, 6), swish: rr(0, 6), tint: 0, w: 1,
      vpos: new THREE.Vector3(),
      slot: contacts ? contacts.slot() : -1,
    };
    c.tx = c.x; c.tz = c.z;
    c.vpos.set(c.x, 0, c.z);
    cows.push(c);
    regInteractable({
      id: 'cow:' + c.name.toLowerCase(),
      pos: c.vpos,
      radius: 3.2,
      key: 'E',
      label: () => c.label,
      enabled: () => !c.milkedToday,
      action: () => milkCow(c),
      kind: 'animal',
    });
  }
}

export function update(dt, elapsed) {
  if (!rigs) return;
  const S = D.S;
  const pp = S.player.pos;
  const px = pp.x, pz = pp.z;
  const inVehicle = !!S.player.inVehicle;
  let anyMilk = false;

  for (let i = 0; i < N; i++) {
    const c = cows[i];
    c.t -= dt;
    const dxp = c.x - px, dzp = c.z - pz;
    const d2p = dxp * dxp + dzp * dzp;
    const near = d2p < 144;                       // 12 m: she looks at you

    // ---- wander with pauses ----
    c.moving = 0;
    if (c.state === 'graze') {
      c.graze = Math.min(1, c.graze + dt * 1.6);
      if (c.t <= 0) { pickPastureTarget(c, 4); c.state = 'walk'; c.t = rr(6, 16); }
    } else {
      c.graze = Math.max(0, c.graze - dt * 1.4);
      if (moveToward(c, dt, 0.62)) { c.state = 'graze'; c.t = rr(3, 9); }
      else faceTravel(c, dt, 2.2);
    }

    // ---- look at the player ----
    c.look += ((near ? 1 : 0) - c.look) * Math.min(1, dt * 3.5);

    // ---- moo ----
    c.moo -= dt;
    if (c.moo <= 0) {
      c.moo = rr(16, 30);
      if (elapsed - mooAt > 1.4) { mooAt = elapsed; animalSound('cow', 'moo', c.x, c.y + 1.2, c.z, 0); }
    }

    // ---- ground, solids, the fence, bump the player ----
    c.y = groundY(c.x, c.z);
    resolveSolid(c, 0.9);
    keepInPasture(c);
    c.y = groundY(c.x, c.z);
    if (!inVehicle) {
      // two circles along the body: you cannot walk through her
      const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
      for (let k = 0; k < 2; k++) {
        const lz = k === 0 ? -0.55 : 0.62;
        const bx = c.x + sy * lz, bz = c.z + cy * lz;
        const dx = px - bx, dz = pz - bz;
        const rad = 1.3;
        const d2 = dx * dx + dz * dz;
        if (d2 < rad * rad) {
          const d = Math.sqrt(d2);
          if (d < 1e-4) { pp.x += 0.15; continue; }
          const push = Math.min(0.22, rad - d);
          pp.x += dx / d * push;
          pp.z += dz / d * push;
        }
      }
    }

    // ---- animate ----
    // Round 6 (b97): the cow CHews and SWISHes.  The chew is a fast small
    // oscillation of the head about the neck joint while her muzzle is down;
    // the swish is the tail mesh rolling side to side, twice as fast while she
    // is grazing (a cow swats flies with her tail while she eats).
    const walkPh = c.ph += dt * (c.moving ? 4.4 : 0.9);
    const bob = c.moving ? Math.abs(Math.sin(walkPh)) * 0.024 : Math.sin(walkPh) * 0.007;
    const R = rigs[c.vi];
    const b = R.body(c.x, c.y + bob, c.z, c.yaw, c.sc);
    R.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);

    // head: down to graze, up and round to look at you, and chewing while down
    const lookYaw = clamp((yawFor(px - c.x, pz - c.z) - c.yaw), -1.25, 1.25);
    const g = c.graze * (1 - c.look * 0.85);
    c.chew += dt * (2.2 + g * 5.5);
    const chew = Math.sin(c.chew) * 0.075 * g;
    const hx = 0, hy = 1.36 * c.sc - g * 0.30 + c.look * 0.06, hz = -0.70 * c.sc - g * 0.10;
    const hr = -g * 0.72 - c.look * 0.14 + chew;
    const h = R.joint(b, hx, hy, hz, hr,
      lookYaw * c.look + Math.sin(walkPh * 0.4 + c.seed) * 0.07 + Math.sin(c.chew * 0.5) * 0.05 * g, 0);
    R.part(1, i, h, 0, 0, 0, 0, 0, 0, 1, 1, 1);

    // legs: a swing at the hip, so the knee carries through
    const swing = c.moving ? Math.sin(walkPh) * 0.40 : 0;
    const jf = R.joint(b, 0, 0.98 * c.sc, -0.56 * c.sc, swing, 0, 0);
    R.part(2, i, jf, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    const jb = R.joint(b, 0, 0.98 * c.sc, 0.64 * c.sc, -swing, 0, 0);
    R.part(3, i, jb, 0, 0, 0, 0, 0, 0, 1, 1, 1);

    // the tail: a slow swish, faster while she is eating
    c.swish += dt * (1.1 + g * 1.9);
    const tj = R.joint(b, 0, 1.48 * c.sc, 0.94 * c.sc,
      0.06 + Math.sin(c.swish * 2.1) * 0.10, Math.sin(c.swish) * (0.30 + g * 0.34), 0);
    R.part(4, i, tj, 0, 0, 0, 0, 0, 0, 1, 1, 1);

    // DESIGN 24.2 #3: the sun side of the herd is warmer, the far side cooler
    if (c.tint > elapsed) { R.tintS(i, c.yaw, 1, 1, 1); c.tint = elapsed + 0.25; }

    // milking bucket
    if (c.milkT > 0) {
      anyMilk = true;
      c.milkT -= dt;
      const j = Math.sin(elapsed * 18) * 0.02;
      const sy2 = Math.sin(c.yaw), cy2 = Math.cos(c.yaw);
      const bx = c.x + sy2 * 0.62 * c.sc, bz = c.z + cy2 * 0.62 * c.sc;
      bucket.body(bx, c.y, bz, c.yaw, 1);
      bucket.part(0, i, bucket._b, 0, j, 0, 0, 0, 0, 1, 1, 1);
    } else bucket.hide(i);

    c.vpos.set(c.x, c.y + 1.1, c.z);
    if (contacts) contacts.set(c.slot, c.x, c.y + 0.04, c.z, 1.35 * c.sc, 2.0 * c.sc, c.yaw);
  }

  bucket.setVisible(anyMilk);
  for (let k = 0; k < rigs.length; k++) rigs[k].flush();
  bucket.flush();
  if (contacts) contacts.flush();
}

export function resetDaily() {
  for (let i = 0; i < N; i++) { cows[i].milkedToday = false; cows[i].milkT = 0; }
}

/** five cows are five cows at any quality - nothing to turn down */
export function setQuality() {}

export function dodge(x, z, r) {
  const r2 = r * r;
  for (let i = 0; i < N; i++) {
    const c = cows[i];
    const dx = c.x - x, dz = c.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 > r2 || d2 < 1e-6) continue;
    const d = Math.sqrt(d2);
    c.x += dx / d * (r - d) * 0.5;
    c.z += dz / d * (r - d) * 0.5;
    c.tx = c.x + dx / d * 4; c.tz = c.z + dz / d * 4;
    c.state = 'walk'; c.t = rr(4, 9);
  }
}

export function writeDots(dots, i) {
  for (let k = 0; k < N; k++) {
    const d = dots[i++];
    d.x = cows[k].x; d.z = cows[k].z; d.kind = 'cow';
  }
  return i;
}

// --------------------------------------------------------------- the save ---
/**
 * Round 7 (PROMPT 13, "animals' daily state, everything"): the five cows'
 * MILKED-TODAY flags **and where each of them is grazing**.  The flags were in
 * the save since round 4; the positions were not, so a Continue put all five
 * back at their random spawn points instead of where they had wandered to.
 *   [x, z, milkedToday?1:0, yaw]
 */
export function cowState() {
  const out = [];
  for (let i = 0; i < N; i++) {
    const c = cows[i];
    out.push([Math.round(c.x * 100) / 100, Math.round(c.z * 100) / 100,
      c.milkedToday ? 1 : 0, Math.round(c.yaw * 100) / 100]);
  }
  return out;
}

/** put the five cows back (safe before init(): index.js stashes and re-applies) */
export function setCows(list) {
  if (!list || !list.length || !cows.length) return;
  for (let i = 0; i < N && i < list.length; i++) {
    const s = list[i], c = cows[i];
    if (!s || typeof s[0] !== 'number') continue;
    c.x = s[0]; c.z = s[1];
    if (typeof s[3] === 'number') c.yaw = s[3];
    c.tx = c.x; c.tz = c.z;
    c.y = groundY(c.x, c.z);
    c.vpos.set(c.x, c.y + 1.1, c.z);
    keepInPasture(c);
    if (typeof s[2] === 'number') {
      c.milkedToday = !!s[2];
      c.label = 'Milk ' + c.name;
    }
  }
}

export function cowAt(x, z, r) {
  for (let i = 0; i < N; i++) {
    const dx = cows[i].x - x, dz = cows[i].z - z;
    if (dx * dx + dz * dz < r * r) return cows[i];
  }
  return null;
}
