// ---------------------------------------------------------------------------
// flock.js - the rest of the animals: seven sheep on the west slope, six ducks
// on the pond, two horses in the paddock and one cat asleep on the barn roof.
// One InstancedMesh per body part per species (sheep 4, ducks 2, horses 5,
// cat 3) - sixteen draw calls for sixteen animals.
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D } from './deps.js';
import { buildVox, Rig, QuadPool, ringTexture, rr, clamp, yawFor, turnTo, tone, INK } from './vox.js';
import { P } from './places.js';
import { groundY, resolveSolid, pickTarget, moveToward, faceTravel, animalSound } from './herd.js';

const SHEEP_N = 7, DUCK_N = 6, HORSE_N = 2;
export const sheep = [], ducks = [], horses = [];
const cat = { x: P.barnRoof.x, y: P.barnRoof.y, z: P.barnRoof.z, yaw: 0.6, state: 'sleep', t: 0, ph: 0, hop: 0, hx: 0, hy: 0, hz: 0, tx: 0, tz: 0, moving: 0, slot: -1 };
let sRig = null, dRigs = null, wakePool = null, hRig = null, cRig = null, contacts = null;
let baaAt = -9, quackAt = -9;
/** round 9: the live duck wake rings, three slots per duck (fixed pool) */
const wakes = [];
/**
 * round 9: the wake ring's life and its two sizes, in metres.
 * ROUND 11 (task 5): "the ducks' wake <= 3 px glitter".  Round 9's ring grew to
 * 0.95 m at alpha 0.26, which at 15 m is a 32 px circle - a blob on land's water,
 * exactly what his A4 row forbids.  The ring is now 0.14 -> 0.40 m at 0.15: at
 * 20 m that is a 10 px circle whose BRIGHT ANNULUS (the ringTexture peaks at 66 %
 * of the radius, so the lit band is ~24 % of the diameter) is 2-3 px of glitter,
 * and at 10 m - arm's length on the jetty - 5 px.  One place to change.
 *
 * ROUND 12 (W8): the round-11 ring was 0.14 -> 0.40 m at 0.15, which is correct
 * at 20 m and INVISIBLE at 4 m - the brief asks for "a wake" on the duck at 3-6 m,
 * and `farm-094006-61821-02.png` had none.  The ring is now 0.18 -> 0.58 m at
 * 0.19 and **elongated astern along the duck's own heading** (sx 0.85 x, sz 1.5 z,
 * yaw = the duck's yaw) with the drop point alternating 0.15 m left and right of
 * the stern, so three live rings read as a zig-zag V wake instead of three
 * concentric circles.  At 5 m that is a 60 px wake; at 20 m the bright annulus is
 * still 4-5 px of glitter, so land's A4 "no blob over 4 px" survives.
 */
const WAKE_LIFE = 1.5, WAKE_S0 = 0.16, WAKE_S1 = 0.48;
/* ROUND 14 (L3): 0.19 -> 0.14 and the ring is a little smaller. On the new water (farm-130423-208-02
   at (1100,435) and (980,490)) the wake read as two clean white ellipse outlines - brighter than
   the fish splash next to it. A wake on a pond is a pale smear, not a hoop. */
const WAKE_ALPHA = 0.14;

// ---------------------------------------------------------------- geometry --
/**
 * Round 6 (b97): a sheep is a CLOUD, not a box - twenty cubes of four off-whites
 * with per-cube jitter, a few of them deliberately hanging out so the fleece has
 * a shaggy silhouette and no flat side, a light top, a shaded belly and the
 * darkest tone underneath.  Round 5 had fourteen cubes all within 6 % of each
 * other, which after tone mapping is one flat cream mass.  The legs now have a
 * knee and a cloven hoof.
 */
/**
 * Round 6: the fleece ladder is deliberately DARKER than a real sheep's white.
 * Measured: a 0xf4 albedo renders at lum 230+ at golden hour and the ACES curve
 * has already flattened everything above it, so fourteen "different" creams
 * came out as one flat mass (shots/farm-050647-79508-01).  Starting the ladder
 * at 0xe2d8c2 and running it down to 0x8e8168 puts the whole fleece inside the
 * part of the curve that still separates.
 */
const SHEEP_T = { hi: 0xe2d8c2, mid: 0xcec2a8, low: 0xb0a288, under: 0x8e8168 };
function sheepBody() {
  return buildVox(v => {
    // the core, four slabs so the fleece is not one box
    v.cube(0, 0.62, 0.02, 0.58, 0.52, 0.82, SHEEP_T.mid, { jitter: 0.05 });
    v.cube(0, 0.75, -0.24, 0.48, 0.34, 0.40, SHEEP_T.hi, { jitter: 0.06 });
    v.cube(0, 0.70, 0.32, 0.52, 0.38, 0.32, SHEEP_T.mid, { jitter: 0.06 });
    v.cube(0, 0.44, 0.02, 0.46, 0.24, 0.66, SHEEP_T.low, { jitter: 0.05 });    // shaded belly
    v.cube(0, 0.33, 0.04, 0.36, 0.14, 0.50, SHEEP_T.under, { jitter: 0.05 });  // darkest underside
    // the fleece: nineteen SMALL tufts (0.12 - 0.24 across) so the silhouette is
    // shaggy instead of "a box with four flaps", two of them hanging out
    v.cube(0.30, 0.60, 0.02, 0.17, 0.34, 0.52, SHEEP_T.mid, { jitter: 0.11 });
    v.cube(-0.30, 0.60, 0.02, 0.17, 0.34, 0.52, SHEEP_T.mid, { jitter: 0.11 });
    v.cube(0.24, 0.42, -0.20, 0.15, 0.22, 0.26, SHEEP_T.low, { jitter: 0.13 });
    v.cube(-0.24, 0.44, 0.22, 0.15, 0.20, 0.24, SHEEP_T.low, { jitter: 0.13 });
    v.cube(0.14, 0.86, 0.04, 0.24, 0.18, 0.34, SHEEP_T.hi, { jitter: 0.10 });
    v.cube(-0.13, 0.84, -0.12, 0.22, 0.16, 0.30, SHEEP_T.hi, { jitter: 0.10 });
    v.cube(0.09, 0.78, 0.28, 0.20, 0.16, 0.24, SHEEP_T.mid, { jitter: 0.10 });
    v.cube(0.18, 0.72, -0.34, 0.16, 0.20, 0.14, SHEEP_T.hi, { jitter: 0.11 });
    v.cube(-0.18, 0.68, 0.30, 0.16, 0.20, 0.16, SHEEP_T.mid, { jitter: 0.11 });
    v.cube(0.36, 0.74, -0.10, 0.12, 0.16, 0.18, SHEEP_T.hi, { jitter: 0.15 });
    v.cube(-0.36, 0.64, 0.20, 0.11, 0.14, 0.16, SHEEP_T.mid, { jitter: 0.15 });
    v.cube(0.34, 0.50, 0.26, 0.12, 0.14, 0.16, SHEEP_T.low, { jitter: 0.15 });
    v.cube(-0.33, 0.52, -0.22, 0.11, 0.13, 0.15, SHEEP_T.low, { jitter: 0.15 });
    v.cube(0.02, 0.90, -0.22, 0.18, 0.12, 0.16, SHEEP_T.hi, { jitter: 0.12 });
    v.cube(-0.06, 0.88, 0.16, 0.16, 0.12, 0.16, SHEEP_T.hi, { jitter: 0.12 });
    v.cube(0.20, 0.34, 0.10, 0.13, 0.14, 0.20, SHEEP_T.under, { jitter: 0.12 });
    v.cube(-0.19, 0.35, -0.08, 0.12, 0.13, 0.18, SHEEP_T.under, { jitter: 0.12 });
    v.cube(0, 0.66, 0.52, 0.12, 0.16, 0.10, SHEEP_T.mid, { jitter: 0.06 });    // dock
    v.cube(0, 0.80, 0.46, 0.16, 0.14, 0.12, SHEEP_T.mid, { jitter: 0.08 });
  });
}
function sheepHead() {
  return buildVox(v => {
    v.cube(0, -0.06, -0.14, 0.26, 0.32, 0.30, 0x3c352d);          // dark face, no neck
    v.cube(0, -0.14, -0.24, 0.19, 0.16, 0.16, 0x544a3b);          // a lighter muzzle
    v.cube(0, 0.14, -0.02, 0.30, 0.22, 0.28, SHEEP_T.hi, { jitter: 0.07 }); // woolly topknot
    v.cube(0, 0.21, -0.10, 0.20, 0.14, 0.16, 0xf2ebd8, { jitter: 0.08 });
    v.cube(0.19, 0.00, -0.06, 0.15, 0.07, 0.10, 0x3c352d);        // ears
    v.cube(-0.19, 0.00, -0.06, 0.15, 0.07, 0.10, 0x3c352d);
    v.cube(0.09, -0.02, -0.29, 0.05, 0.05, 0.04, INK);
    v.cube(-0.09, -0.02, -0.29, 0.05, 0.05, 0.04, INK);
  });
}
function sheepLeg() {
  return buildVox(v => {
    for (const s of [1, -1]) {
      const x = s * 0.18;
      v.cube(x, -0.16, 0, 0.125, 0.32, 0.135, 0x3c352d);          // thigh
      v.cube(x, -0.32, -0.005, 0.135, 0.10, 0.145, 0x352f2a);     // the knee
      v.cube(x, -0.40, 0, 0.10, 0.14, 0.11, 0x484036);            // cannon
      v.cube(x, -0.48, -0.01, 0.135, 0.08, 0.155, INK);           // cloven hoof
    }
  });
}

/**
 * Round 6 (b97): two baked ducks.  Round 5 had the right colours but the body
 * was one 0.26 x 0.19 x 0.40 box; now it is a breast, a tapered rear, a raised
 * curled tail and folded wing slabs with a dark trailing edge, over a five-step
 * ladder (light breast, mid flank, dark rear, darkest at the waterline).
 *
 * ROUND 8 (b123, DESIGN 26.8): "a duck - a white body with a green head and an
 * orange bill that reads on the water".  Round 7's drake was a TAN body with a
 * green head and a YELLOW bill, which on land's dark teal water is a brown box
 * with a green top.  Variant 0 is now the colour a player draws when he says
 * "duck": a white body (0xefe8d6, inside the #2c2a28..#f4ecd8 window), a
 * bottle-green head, an ORANGE bill and an orange foot, with a white collar
 * ring so the head does not melt into the body.  Variant 1 stays the brown
 * female so the six are not six photocopies.
 *
 * ROUND 12 (W8, DESIGN 30.1): **"a white box with a green head" is a fail.**
 * The round-11 pond shot (`farm-092908-49111-01.png` at (470,365) and (390,420))
 * and my own re-shoot at 3.4 m (`farm-094006-61821-02.png`) showed why: the body
 * was one 0.26 m cube whose four ladder steps sat inside 34 % of each other, the
 * head was bolted straight onto the barrel with NO NECK, the tail pointed DOWN
 * (rx +0.62 drives the +Z tip below the body line), the feet were at the waterline
 * where the water hides them, and the wake was 0.14-0.40 m at alpha 0.15 - which
 * at 5 m is 4-11 px of nothing.  Four changes, all here:
 *
 *   1. **a neck** - a slab in the head mesh, so it dips with the head, running
 *      from the collar down into the breast;
 *   2. **the ladder opened to a 54 % spread** (1.00 / 0.86 / 0.70 / 0.52 of the
 *      base, the same move that fixed the hen in round 8) plus a DARK SADDLE and
 *      a dark waterline band, so the flank is three values and not one;
 *   3. **the tail curls UP** (rx -0.55 then -1.00) with a dark tip, and the feet
 *      ride 0.02 m ABOVE the waterline astern so they read as paddling orange;
 *   4. **the bill is 0.17 m long with a dark nail and a mouth line**, and the
 *      drake carries a blue-purple SPECULUM on the wing's trailing edge.
 */
/**
 * ROUND 13 (F14).  The orchestrator's pond frame (`farm-120459-36155-01.png`,
 * the three birds at px 420-560, 410-480) is "white/grey boxes with green
 * heads": the drake's body was `0xefe8d6`, a near-white albedo on dark water,
 * so the duck was the brightest object in the frame and its ladder collapsed.
 * A real mallard drake is GREY-BROWN vermiculated, not white - the white is a
 * narrow collar ring and the undertail.  So: body down to a warm grey-brown,
 * the ladder inverted the same way as the hen's (DARK saddle and croup, MID
 * flank and folded wing, LIGHT breast), the collar ring narrowed and dimmed,
 * and the feet kept bright orange so they and the wake are the only light
 * marks at the waterline.  The duck must never be the brightest thing on the
 * water: against land's blue-green surface at golden hour these albedos render
 * mid, and the glitter band stays brighter.
 */
const DUCKS = [
  { body: 0x9a8c74, head: 0x2b5f36, collar: 0xcfc4ae, bill: 0xe8912e, spec: 0x46549a, k: [0.94, 0.84, 0.72] },
  { body: 0x7d5f3e, head: 0x6f5236, collar: 0x9c7f56, bill: 0xe48e34, spec: 0x6b5a3c, k: [0.92, 0.82, 0.70] },
];
const DUCK_VARIANT = [0, 1, 0, 0, 1, 0];
function duckLadder(V) {
  return {
    back: tone(V.body, 0.62),      // saddle, croup, spine - the DARK top line
    up: tone(V.body, 0.80),        // the body slab
    mid: tone(V.body, 0.80),       // flank and folded wing
    lite: V.body,                  // breast - the LIGHT step
    low: tone(V.body, 0.50),       // waterline band
    under: tone(V.body, 0.38),     // darkest
  };
}
function duckBody(V) {
  const T = duckLadder(V);
  return buildVox(v => {
    // ---- the profile: a ROUND narrow breast, the widest point at the middle,
    // and a back line that RISES to the tail.  Round 11 had three slabs of
    // nearly the same width at nearly the same height, which is a box from
    // every angle - the top line and the bottom line were both flat.
    v.cube(0, 0.150, -0.155, 0.200, 0.205, 0.165, T.lite, { jitter: 0.04 });  // breast, narrow, LIGHT
    v.cube(0, 0.238, -0.150, 0.148, 0.072, 0.150, T.lite, { jitter: 0.04 });  // the breast cap
    v.cube(0, 0.160, 0.010, 0.258, 0.195, 0.250, T.back, { jitter: 0.04 });   // the body, widest, DARK
    v.cube(0, 0.190, 0.185, 0.178, 0.175, 0.170, T.back, { jitter: 0.04 });   // rear, narrower
    v.cube(0, 0.258, 0.170, 0.138, 0.072, 0.160, T.back, { jitter: 0.04 });   // the croup, the rise
    // ---- the value steps: a dark spine, a dark waterline, shaded flanks ----
    v.cube(0, 0.282, 0.020, 0.082, 0.030, 0.300, T.back, { jitter: 0.04 });   // the spine line
    v.cube(0, 0.062, 0.020, 0.226, 0.085, 0.300, T.low, { jitter: 0.04 });    // the dark waterline
    v.cube(0.130, 0.150, 0.010, 0.026, 0.120, 0.230, T.low, { jitter: 0.03 }); // flank shade R
    v.cube(-0.130, 0.150, 0.010, 0.026, 0.120, 0.230, T.low, { jitter: 0.03 });// flank shade L
    // ---- the tail: two slabs curling UP and back, the tip the darkest ----
    v.cube(0, 0.252, 0.250, 0.130, 0.065, 0.150, T.mid, { rx: -0.55, jitter: 0.03 });
    v.cube(0, 0.322, 0.312, 0.095, 0.050, 0.130, T.low, { rx: -1.00, jitter: 0.03 });
    // ---- the feet: orange, astern, ABOVE the waterline so they read (F14) ----
    v.cube(0.076, 0.022, 0.170, 0.100, 0.030, 0.200, V.bill);
    v.cube(-0.076, 0.022, 0.170, 0.100, 0.030, 0.200, V.bill);
    v.cube(0.076, 0.016, 0.268, 0.080, 0.022, 0.056, tone(V.bill, 0.86));     // the toes
    v.cube(-0.076, 0.016, 0.268, 0.080, 0.022, 0.056, tone(V.bill, 0.86));
  });
}
function duckHead(V) {
  return buildVox(v => {
    // ---- the NECK: it lives in the head mesh so the head dip carries it ----
    v.cube(0, -0.055, 0.005, 0.098, 0.170, 0.115, V.head);
    v.cube(0, -0.020, -0.010, 0.112, 0.070, 0.130, tone(V.head, 1.06));
    v.cube(0, 0.010, -0.010, 0.132, 0.042, 0.145, V.collar);        // the white collar ring
    // ---- the head ----
    v.cube(0, 0.055, -0.020, 0.122, 0.130, 0.132, V.head);
    v.cube(0, 0.140, -0.050, 0.152, 0.140, 0.162, tone(V.head, 1.10));
    // ---- the BILL: 0.17 m of orange, a dark nail, and a mouth line under it ----
    v.cube(0, 0.070, -0.180, 0.112, 0.044, 0.170, V.bill);
    v.cube(0, 0.038, -0.185, 0.098, 0.016, 0.155, tone(V.bill, 0.58));   // the mouth line
    v.cube(0, 0.062, -0.268, 0.086, 0.034, 0.052, tone(V.bill, 0.72));   // the nail
    v.cube(0.076, 0.130, -0.075, 0.028, 0.028, 0.028, INK);
    v.cube(-0.076, 0.130, -0.075, 0.028, 0.028, 0.028, INK);
  });
}
/** one wing, so the two can be flapped in opposite directions (round 3) */
function duckWing(side, V) {
  const T = duckLadder(V);
  return buildVox(v => {
    // ROUND 12 (W8): the folded wing IS the duck's flank - it hangs down the
    // side for 0.24 m while paddling - so round 11 painting it `T.mid` over a
    // `T.under` trailing edge turned the whole side of the bird grey.  The slab
    // is now the lit `T.up`, the coverts the brightest step, and only the thin
    // trailing edge and the speculum go dark.
    v.cube(side * 0.145, 0.005, 0.01, 0.19, 0.055, 0.26, T.mid, { jitter: 0.03 });  // the slab, MID flank
    v.cube(side * 0.155, 0.048, 0.00, 0.16, 0.032, 0.22, T.lite, { jitter: 0.03 }); // light coverts
    v.cube(side * 0.240, -0.004, 0.055, 0.098, 0.044, 0.170, T.low, { jitter: 0.03 }); // trailing edge
    // the SPECULUM: the mallard's blue-purple wing patch, the one mark that says
    // "duck" from behind at 5 m when the head is turned away
    v.cube(side * 0.236, 0.022, 0.060, 0.066, 0.018, 0.086, V.spec, { jitter: 0.02 });
  });
}

/**
 * Round 6 (b97): the horse.  Round 5 was four cubes in a row - a van on legs.
 * Now the barrel tapers (a deep chest, a girth, a rounded croup), the back line
 * is dark and the belly light, the neck is two tapered slabs, the legs have a
 * knee and a hoof, and the coat is a five-step ladder.  The mane, the forelock,
 * the tail and the hooves stay separate UNTINTED meshes so a black horse keeps
 * a readable edge.
 */
const HB = 0x83562f;
const HT = { up: tone(HB, 0.94), mid: tone(HB, 0.82), low: tone(HB, 0.70), under: tone(HB, 0.58) };
const HDARK = 0x40332a, HCREAM = 0xdccfb4;
function horseBody() {
  return buildVox(v => {
    v.cube(0, 1.06, -0.62, 0.60, 0.72, 0.46, HT.up);                // chest, deep
    v.cube(0, 1.04, 0.02, 0.66, 0.74, 0.72, HT.up);                 // girth
    v.cube(0, 1.08, 0.64, 0.64, 0.76, 0.48, HT.mid);                // croup, rounded
    v.cube(0, 1.44, 0.02, 0.56, 0.14, 1.42, HDARK);                 // the dark back line
    v.cube(0, 1.18, -0.34, 0.66, 0.34, 0.34, HDARK);                // withers
    v.cube(0, 0.74, 0.02, 0.54, 0.30, 1.06, HT.low);                // belly
    v.cube(0, 0.62, 0.04, 0.42, 0.14, 0.80, HT.under);              // underline
    v.cube(0.335, 1.06, 0.06, 0.04, 0.42, 0.62, HT.mid);            // flank shade R
    v.cube(-0.335, 1.06, 0.06, 0.04, 0.42, 0.62, HT.mid);           // and L
    v.cube(0, 1.10, 0.88, 0.34, 0.42, 0.10, HT.mid);                // the dock
  });
}
function horseHead() {
  return buildVox(v => {
    v.cube(0, 0.20, -0.20, 0.30, 0.58, 0.40, HT.up, { rx: -0.6 });  // the neck
    v.cube(0, 0.10, -0.10, 0.24, 0.30, 0.30, HT.mid, { rx: -0.6 }); // its underside
    v.cube(0, 0.44, -0.52, 0.26, 0.28, 0.44, HT.up);                // the head
    v.cube(0, 0.38, -0.72, 0.18, 0.20, 0.22, HT.mid);               // the muzzle, tapered
    v.cube(0, 0.36, -0.83, 0.14, 0.15, 0.10, HCREAM);
    v.cube(0, 0.40, -0.70, 0.09, 0.24, 0.06, HCREAM);               // the blaze
    v.cube(0.06, 0.30, -0.83, 0.045, 0.05, 0.04, INK);              // nostril R
    v.cube(-0.06, 0.30, -0.83, 0.045, 0.05, 0.04, INK);             // nostril L
    v.cube(0.115, 0.62, -0.44, 0.07, 0.17, 0.07, HT.mid);           // ear R
    v.cube(-0.115, 0.62, -0.44, 0.07, 0.17, 0.07, HT.mid);          // ear L
    v.cube(0.135, 0.48, -0.56, 0.05, 0.05, 0.045, INK);
    v.cube(-0.135, 0.48, -0.56, 0.05, 0.05, 0.045, INK);
  });
}
/** the mane and forelock: dark against the coat, never tinted with it */
function horseMane() {
  return buildVox(v => {
    v.cube(0, 0.26, -0.02, 0.13, 0.56, 0.26, HDARK, { rx: -0.6, jitter: 0.06 });
    v.cube(0, 0.62, -0.50, 0.17, 0.13, 0.17, HDARK, { jitter: 0.06 });
    v.cube(0, 0.50, -0.34, 0.14, 0.17, 0.15, 0x3c312a, { jitter: 0.06 });
  });
}
function horseLeg() {
  return buildVox(v => {
    for (const s of [1, -1]) {
      const x = s * 0.22;
      v.cube(x, -0.24, 0, 0.19, 0.50, 0.21, HT.mid);                // forearm
      v.cube(x, -0.52, -0.01, 0.20, 0.14, 0.22, HT.low);            // the KNEE
      v.cube(x, -0.70, 0, 0.145, 0.28, 0.16, HT.low);               // cannon
      v.cube(x, -0.88, 0, 0.175, 0.18, 0.195, HCREAM);              // cream sock
    }
  });
}
function horseHoof() {
  return buildVox(v => {
    v.cube(0.22, -1.00, -0.015, 0.19, 0.15, 0.22, INK);
    v.cube(-0.22, -1.00, -0.015, 0.19, 0.15, 0.22, INK);
  });
}
function horseTail() {
  return buildVox(v => {
    v.cube(0, -0.30, 0.05, 0.16, 0.62, 0.16, HDARK, { rx: 0.12, jitter: 0.05 });
    v.cube(0, -0.66, 0.10, 0.19, 0.20, 0.19, 0x3c312a, { rx: 0.12, jitter: 0.05 });
  });
}

/** the cat: a loaf with a tapered body, stripes, a chest and a curled tail */
const CB = 0x8d7c6a;
const CT = { up: tone(CB, 0.95), mid: tone(CB, 0.84), low: tone(CB, 0.72), under: tone(CB, 0.60) };
function catBody() {
  return buildVox(v => {
    v.cube(0, 0.10, -0.10, 0.18, 0.18, 0.16, CT.up);                // chest, higher
    v.cube(0, 0.09, 0.04, 0.19, 0.17, 0.24, CT.mid);                // the loaf
    v.cube(0, 0.11, 0.20, 0.16, 0.15, 0.16, CT.low);                // haunches
    v.cube(0, 0.155, -0.02, 0.15, 0.06, 0.30, CT.up);               // the light spine
    v.cube(0.055, 0.178, 0.02, 0.05, 0.032, 0.09, tone(CB, 0.62));  // a stripe
    v.cube(-0.050, 0.180, 0.10, 0.05, 0.032, 0.08, tone(CB, 0.62));
    v.cube(0, 0.035, 0.02, 0.15, 0.06, 0.26, CT.under);             // the dark underside
    v.cube(0.075, 0.02, -0.08, 0.05, 0.06, 0.10, CT.low);           // front paw
    v.cube(-0.075, 0.02, -0.08, 0.05, 0.06, 0.10, CT.low);
  });
}
function catHead() {
  return buildVox(v => {
    v.cube(0, 0.02, -0.03, 0.15, 0.13, 0.14, CT.up);
    v.cube(0, -0.02, -0.10, 0.10, 0.08, 0.08, CT.mid);              // the muzzle
    v.cube(0.052, 0.115, -0.03, 0.05, 0.09, 0.04, CT.low, { rz: 0.18 });   // pointed ear
    v.cube(-0.052, 0.115, -0.03, 0.05, 0.09, 0.04, CT.low, { rz: -0.18 });
    v.cube(0.052, 0.105, -0.045, 0.026, 0.05, 0.02, 0xe0a0a0, { rz: 0.18 }); // inner ear
    v.cube(-0.052, 0.105, -0.045, 0.026, 0.05, 0.02, 0xe0a0a0, { rz: -0.18 });
    v.cube(0.04, 0.03, -0.10, 0.035, 0.014, 0.02, INK);
    v.cube(-0.04, 0.03, -0.10, 0.035, 0.014, 0.02, INK);
    v.cube(0, -0.03, -0.13, 0.04, 0.025, 0.025, 0xe0a0a0);          // nose
    v.cube(0, -0.06, -0.06, 0.11, 0.05, 0.07, HCREAM);              // chest
  });
}
function catTail() {
  return buildVox(v => {
    v.cube(0, 0.02, 0.13, 0.055, 0.055, 0.26, CT.mid, { rx: -0.2 });
    v.cube(0, 0.10, 0.24, 0.05, 0.11, 0.06, CT.low);
    v.cube(0, 0.17, 0.25, 0.045, 0.06, 0.05, tone(CB, 0.62));       // a dark tip
  });
}

// ------------------------------------------------------------- shared bits --
function wander(a, dt, rect, speed, pmin, pmax, minD) {
  a.t -= dt;
  a.moving = 0;
  if (a.state === 'idle') {
    if (a.t <= 0) { pickTarget(a, rect, minD); a.state = 'walk'; }
  } else if (moveToward(a, dt, speed)) {
    a.state = 'idle'; a.t = rr(pmin, pmax);
  } else faceTravel(a, dt, 3.2);
}

// -------------------------------------------------------------------- init --
export function init(scene, contactPool) {
  contacts = contactPool;
  const sl = sheepLeg();
  sRig = new Rig(scene, [
    { geo: sheepBody(), name: 'sheep-body' },
    { geo: sheepHead(), name: 'sheep-head' },
    { geo: sl, name: 'sheep-legF' },
    { geo: sl, name: 'sheep-legB' },
  ], SHEEP_N);
  const R = P.sheepSlope;
  for (let i = 0; i < SHEEP_N; i++) {
    const a = {
      x: rr(R.x0 + 2, R.x1 - 2), z: rr(R.z0 + 2, R.z1 - 2), y: 0, yaw: rr(0, 6.28),
      tx: 0, tz: 0, state: 'idle', t: rr(0.5, 6), ph: rr(0, 6.28), graze: 1,
      baa: rr(8, 30), moving: 0, sc: rr(0.85, 1.1), seed: rr(0, 9),
      tint: 0, w: rr(0.95, 1.05),
      slot: contacts ? contacts.slot() : -1,
    };
    a.tx = a.x; a.tz = a.z;
    sheep.push(a);
    sRig.tint(i, a.w, a.w * 0.995, a.w * 0.985);
  }

  dRigs = [];
  for (let k = 0; k < DUCKS.length; k++) {
    dRigs.push(new Rig(scene, [
      { geo: duckBody(DUCKS[k]), name: 'duck-body' + k },
      { geo: duckHead(DUCKS[k]), name: 'duck-head' + k },
      { geo: duckWing(1, DUCKS[k]), name: 'duck-wingR' + k },
      { geo: duckWing(-1, DUCKS[k]), name: 'duck-wingL' + k },
    ], DUCK_N));
  }
  /**
   * ROUND 9 (b141): the wake is a RING, in the one ring language.
   *
   * Round 8 trailing a soft foam ELLIPSE (discTexture) astern each duck read as
   * a smudge painted on the water, and on land's new blue-green surface with its
   * depth bands and glitter a smudge is worse than nothing.  Now every paddling
   * duck drops a small wake ring astern every ~1.1 s: the SAME ringTexture() as
   * the fish ripples and the bobber (vox.js), additive, renderOrder 6 (land's
   * pond is 3, his splash rings 5, the fish ripple 7 - so the wake sits under
   * the fish ripple and above everything of his), 0.34 m across at birth, 0.95 m
   * at the end of a 1.5 s life, alpha never over 0.26.  Three slots per duck so
   * three rings are ever alive at once.
   */
  {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({
      color: 0xeaf6f8, map: ringTexture(), transparent: true, opacity: WAKE_ALPHA,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    wakePool = new QuadPool(scene, DUCK_N * 3, g, m, 6);
    wakePool.mesh.name = 'life-duck-wake';
    for (let i = 0; i < DUCK_N * 3; i++) { wakePool.hide(i); wakes.push({ on: false, t: 0, x: 0, z: 0, d: 0, yaw: 0 }); }
  }
  for (let i = 0; i < DUCK_N; i++) {
    const ang = rr(0, 6.28), rad = rr(3, 13);
    const a = {
      cx: P.pond.x + Math.cos(ang) * rad * 0.6, cz: P.pond.z + Math.sin(ang) * rad * 0.6,
      r: rr(2.5, 6.5), ang: rr(0, 6.28), w: rr(0.18, 0.42) * (Math.random() < 0.5 ? -1 : 1),
      x: 0, z: 0, y: P.pond.y, yaw: 0, ph: rr(0, 6.28),
      dive: 0, diveT: rr(6, 26), quack: rr(10, 40), sc: rr(0.9, 1.1), seed: rr(0, 9),
      tint: 0,
      // round 3: paddle, dive, and TAKE OFF when something comes onto the water
      state: 'paddle', t: 0, cool: rr(2, 8), dx: 0, dz: 1, flap: 0,
      // round 9: the wake-ring clock (three slots per duck)
      wakeT: rr(0, 1.1), wakeI: 0,
    };
    a.vi = DUCK_VARIANT[i];
    ducks.push(a);
  }

  const hl = horseLeg(), hh = horseHoof();
  hRig = new Rig(scene, [
    { geo: horseBody(), name: 'horse-body' },
    { geo: horseHead(), name: 'horse-head' },
    { geo: hl, name: 'horse-legF' },
    { geo: hl, name: 'horse-legB' },
    { geo: hh, name: 'horse-hoofF', noTint: true },
    { geo: hh, name: 'horse-hoofB', noTint: true },
    { geo: horseMane(), name: 'horse-mane', noTint: true },
    { geo: horseTail(), name: 'horse-tail', noTint: true },
  ], HORSE_N);
  // brown and "black": the black coat is tinted 0.78, not 0.55, because a
  // 0.55 multiplier on a 0x7d5230 base is a 0.08 linear albedo and the whole
  // horse rendered as a silhouette at golden hour (shots/farm-041257-05)
  const coats = [[1, 1, 1], [0.78, 0.76, 0.74]];
  const Q = P.paddock;
  for (let i = 0; i < HORSE_N; i++) {
    const a = {
      cx: Q.cx + (i === 0 ? -4 : 4), cz: Q.cz + (i === 0 ? 2 : -2),
      r: rr(3.5, 5.5), ang: rr(0, 6.28), w: (i === 0 ? 1 : -1) * rr(0.30, 0.44),
      x: 0, z: 0, y: 0, yaw: 0, ph: rr(0, 6.28), head: 0,
      headT: rr(3, 9), moving: 1, sc: rr(0.95, 1.08), seed: rr(0, 9),
      tint: 0, coat: coats[i],
      slot: contacts ? contacts.slot() : -1,
    };
    horses.push(a);
    hRig.tint(i, coats[i][0], coats[i][1], coats[i][2]);
  }

  cRig = new Rig(scene, [
    { geo: catBody(), name: 'cat-body' },
    { geo: catHead(), name: 'cat-head' },
    { geo: catTail(), name: 'cat-tail' },
  ], 1);
  cat.slot = contacts ? contacts.slot() : -1;
  placeCat();
}

/**
 * Round 7 (b123): the cat SLEEPS ON THE SHOP STALL'S AWNING, in the sun, where
 * the yard looks straight at him.  `World.catSpot` still wins if land ever
 * points it somewhere a camera can see - but as of round 6 it is the barn ridge
 * at (14, 6.45, -14) and three rounds of close-ups have all ended up inside the
 * roof, so life now defaults to `P.shopAwning` (21.6, 2.80, 8.5) and only uses
 * `World.catSpot` when it is BOTH set and within 40 m of the shop.
 */
function placeCat() {
  const cs = D.World && D.World.catSpot;
  const near = cs && typeof cs.x === 'number' &&
    (cs.x - P.shop.x) * (cs.x - P.shop.x) + (cs.z - P.shop.z) * (cs.z - P.shop.z) < 1600;
  if (near) {
    cat.x = cs.x; cat.y = cs.y; cat.z = cs.z;
  } else {
    cat.x = P.shopAwning.x; cat.y = P.shopAwning.y; cat.z = P.shopAwning.z;
  }
  cat.yaw = Math.PI;                 // facing south, out over the yard
  cat.state = 'sleep'; cat.t = 0; cat.moving = 0;
}

// ------------------------------------------------------------------ update --
export function update(dt, elapsed) {
  if (!sRig || !dRigs) return;
  updateSheep(dt, elapsed);
  updateDucks(dt, elapsed);
  updateHorses(dt, elapsed);
  updateCat(dt, elapsed);
  if (contacts) contacts.flush();
}

function updateSheep(dt, elapsed) {
  const R = P.sheepSlope;
  for (let i = 0; i < SHEEP_N; i++) {
    const a = sheep[i];
    wander(a, dt, R, 0.5, 3, 9, 2.5);
    a.y = groundY(a.x, a.z);
    resolveSolid(a, 0.4);
    a.y = groundY(a.x, a.z);
    a.graze += ((a.state === 'idle' ? 1 : 0.15) - a.graze) * Math.min(1, dt * 2.5);
    a.baa -= dt;
    if (a.baa <= 0) {
      a.baa = rr(12, 34);
      if (elapsed - baaAt > 2.5) { baaAt = elapsed; animalSound('sheep', 'sheep', a.x, a.y + 0.7, a.z, 0); }
    }
    // Round 6 (b97): the sheep HOPS.  A sheep's walk is a bound - all four feet
    // leave the ground together - so the whole body lifts on a sine and the legs
    // swing as one, instead of the two-mesh shuffle every other animal uses.
    const ph = a.ph += dt * (a.moving ? 6.4 : 0.9);
    const hop = a.moving ? Math.abs(Math.sin(ph)) * 0.075 : Math.sin(ph) * 0.010;
    const bob = hop;
    const b = sRig.body(a.x, a.y + bob, a.z, a.yaw, a.sc);
    sRig.part(0, i, b, 0, 0, 0, a.moving ? Math.sin(ph) * 0.06 : 0, 0, 0, 1, 1, 1);
    const g = a.graze;
    const hj = sRig.joint(b, 0, (0.80 - g * 0.36) * a.sc, (-0.44 - g * 0.10) * a.sc,
      -g * 0.72 + Math.sin(ph * 0.7) * 0.05 + (a.moving ? Math.sin(ph) * 0.10 : 0),
      Math.sin(ph * 0.35 + a.seed) * 0.18 * (1 - g), 0);
    sRig.part(1, i, hj, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    // the legs bound together: they swing as a pair and tuck under the hop
    const sw = (a.moving ? Math.sin(ph) * 0.34 : 0) + hop * 1.6;
    const jf = sRig.joint(b, 0, 0.46 * a.sc, -0.24 * a.sc, sw, 0, 0);
    sRig.part(2, i, jf, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    const jb = sRig.joint(b, 0, 0.46 * a.sc, 0.28 * a.sc, -sw * 0.7, 0, 0);
    sRig.part(3, i, jb, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    if (a.tint > elapsed) { sRig.tintS(i, a.yaw, a.w, a.w * 0.995, a.w * 0.985); a.tint = elapsed + 0.3; }
    if (contacts) contacts.set(a.slot, a.x, a.y + 0.04, a.z, 1.05 * a.sc, 1.3 * a.sc, a.yaw);
  }
  sRig.flush();
}

/**
 * Ducks (DESIGN 11: "paddle, dive"; round 3 adds "and take off").  They circle
 * the pond, dip their heads, and when the player - or a machine - comes within
 * 8 m of the water they run across the surface flapping for a second and a half
 * and lift clear, then settle again.  A duck that never reacts to anything is
 * scenery.
 */
function updateDucks(dt, elapsed) {
  const wy = (D.World.waterY !== undefined ? D.World.waterY : P.pond.y);
  const p = D.S.player.pos;
  const veh = !!D.S.player.inVehicle;
  for (let i = 0; i < DUCK_N; i++) {
    const a = ducks[i];
    const px = a.x - p.x, pz = a.z - p.z;
    const near = (px * px + pz * pz) < (veh ? 144 : 64);      // 12 m in a machine
    a.cool -= dt;
    // ROUND 13 (F14) photo probe: a held duck paddles in place, head up, no
    // take-off and no dive, so its value ladder can be photographed at a set
    // distance.  Set only by duckPhotoCam(); nothing in the game sets it.
    if (a.hold) { a.state = 'paddle'; a.w = 0; a.dive = 0; }
    if (a.state === 'paddle') {
      a.ang += a.w * dt;
      a.x = a.cx + Math.cos(a.ang) * a.r;
      a.z = a.cz + Math.sin(a.ang) * a.r;
      if (near && !a.hold && a.cool <= 0) {
        a.state = 'fly'; a.t = 0;
        const d = Math.sqrt(px * px + pz * pz) || 1;
        a.dx = px / d; a.dz = pz / d;
        a.yaw = yawFor(a.dx, a.dz);
        a.cool = rr(9, 18);
        if (elapsed - quackAt > 1.5) { quackAt = elapsed; animalSound('duck', 'duck', a.x, a.y + 0.2, a.z, 0); }
      }
    } else if (a.state === 'fly') {
      a.t += dt;
      const k = Math.min(1, a.t / 1.6);
      a.x += a.dx * 4.2 * dt; a.z += a.dz * 4.2 * dt;
      // stay on the water, and out of land's shore reeds (r < 20, API.md round 3)
      const dx = a.x - P.pond.x, dz = a.z - P.pond.z;
      const dd = Math.sqrt(dx * dx + dz * dz);
      if (dd > 19) { a.dx = -dx / dd; a.dz = -dz / dd; a.yaw = yawFor(a.dx, a.dz); }
      a.yaw = turnTo(a.yaw, yawFor(a.dx, a.dz), 6, dt);
      if (a.t > 1.6) { a.state = 'settle'; a.t = 0; a.cx = a.x - a.dx * 4; a.cz = a.z - a.dz * 4; a.r = 3; a.ang = Math.atan2(-a.dz, -a.dx); }
    } else {                                    // settle back down
      a.t += dt;
      if (a.t > 1.1) { a.state = 'paddle'; a.cool = rr(4, 9); }
    }
    // keep them on the water
    const dx = a.x - P.pond.x, dz = a.z - P.pond.z;
    const dd = Math.sqrt(dx * dx + dz * dz);
    if (dd > P.pond.r - 5 && a.state === 'paddle') { a.w = -a.w; a.ang += Math.PI; }
    if (a.state === 'paddle') {
      a.yaw = yawFor(-Math.sin(a.ang) * Math.sign(a.w), Math.cos(a.ang) * Math.sign(a.w));
    }
    a.diveT -= dt;
    // ROUND 9 (b141): the head dip is the duck's signature move and round 8 left
    // it once every 9-30 s per duck, so a camera parked on the pond for ten
    // seconds saw none.  Now every 5-12 s, and the quack comes with it.
    if (a.diveT <= 0 && a.state === 'paddle' && !a.hold) { a.diveT = rr(5, 12); a.dive = 1; if (elapsed - quackAt > 2.2) { quackAt = elapsed; animalSound('duck', 'duck', a.x, a.y + 0.2, a.z, 0); } }
    a.dive = Math.max(0, a.dive - dt * 1.1);
    a.y = wy;
    const dip = Math.sin(a.dive * Math.PI);
    // ROUND 9: the wake ring astern.  A paddling duck drops one every ~1.1 s;
    // the pool is fixed (three slots a duck) and never allocates.
    if (a.state === 'paddle' && !a.hold && wakePool) {
      a.wakeT -= dt;
      if (a.wakeT <= 0) {
        a.wakeT = rr(0.85, 1.45);
        const wi = (a.wakeI = (a.wakeI + 1) % 3) + i * 3;
        const w = wakes[wi];
        w.on = true; w.t = 0; w.yaw = a.yaw;
        // ROUND 12 (W8): astern AND 0.15 m to one side, alternating, so three
        // live rings zig-zag into a V wake instead of stacking as one circle.
        // The duck faces (-sin yaw, -cos yaw), so behind is +sin, +cos and the
        // right-hand side is (cos yaw, -sin yaw).
        const side = (a.wakeI === 1) ? 0.15 : (a.wakeI === 2 ? -0.15 : 0);
        w.x = a.x + Math.sin(a.yaw) * 0.46 + Math.cos(a.yaw) * side;
        w.z = a.z + Math.cos(a.yaw) * 0.46 - Math.sin(a.yaw) * side;
      }
    }
    const fly = a.state === 'fly' ? Math.sin(Math.min(1, a.t / 1.6) * Math.PI) : 0;
    const settle = a.state === 'settle' ? 1 - Math.min(1, a.t / 1.1) : 0;
    const ph = a.ph += dt * (a.state === 'fly' ? 26 : 3);
    const bob = Math.sin(elapsed * 1.7 + a.seed) * 0.012;
    const lift = fly * 0.42 + settle * 0.12;
    const R = dRigs[a.vi];
    const b = R.bodyE(a.x, wy + 0.02 + bob - dip * 0.05 + lift, a.z,
      -dip * 0.75 - fly * 0.35, a.yaw, Math.sin(ph) * (a.state === 'fly' ? 0.16 : 0.05), a.sc);
    R.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    const hj = R.joint(b, 0, 0.26 * a.sc, -0.12 * a.sc, -0.1 - dip * 0.5 - fly * 0.3, Math.sin(ph * 0.6) * 0.2, 0);
    R.part(1, i, hj, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    // the wings: FOLDED against the body while paddling (round 5: held flat
    // they made every duck look like a parked aeroplane), a hard beat while
    // running and lifting.  The two meshes roll in opposite senses so both
    // tips rise together.
    const amp = a.state === 'fly' ? 0.95 : (a.state === 'settle' ? 0.4 : 0.12);
    const fw = Math.sin(ph) * amp;
    const fold = a.state === 'fly' ? -0.10 : (a.state === 'settle' ? -0.55 : -1.02);
    const wr = fold + fw;
    R.part(2, i, b, 0.08 * a.sc, 0.20 * a.sc, 0.02 * a.sc, 0, 0, wr, 1, 1, 1);
    R.part(3, i, b, -0.08 * a.sc, 0.20 * a.sc, 0.02 * a.sc, 0, 0, -wr, 1, 1, 1);
    // DESIGN 24.2 #3
    if (a.tint > elapsed) { R.tintS(i, a.yaw, 1, 1, 1); a.tint = elapsed + 0.3; }
  }
  // ROUND 9 (b141): age the wake rings - grow, fade, retire.  One loop over a
  // fixed pool, no allocation, and the rings are in the fish-ripple language.
  if (wakePool) {
    for (let k = 0; k < wakes.length; k++) {
      const w = wakes[k];
      if (!w.on) continue;
      w.t += dt / WAKE_LIFE;
      if (w.t >= 1) { w.on = false; wakePool.hide(k); continue; }
      const g = 1 - (1 - w.t) * (1 - w.t);
      const s = WAKE_S0 + (WAKE_S1 - WAKE_S0) * g;
      // ROUND 12 (W8): elongated along the duck's heading (1.5 x 0.85) so the
      // ring reads as a wake trailing astern and not as a painted circle
      wakePool.set(k, w.x, wy + 0.012, w.z, s * 0.85, s * 1.5, w.yaw || 0, 0);
      const f = (1 - w.t) * (1 - w.t);
      wakePool.tint(k, f, f, f);
    }
    wakePool.flush();
  }
  for (let k = 0; k < dRigs.length; k++) dRigs[k].flush();
}

function updateHorses(dt, elapsed) {
  for (let i = 0; i < HORSE_N; i++) {
    const a = horses[i];
    a.ang += a.w * dt;
    a.x = a.cx + Math.cos(a.ang) * a.r;
    a.z = a.cz + Math.sin(a.ang) * a.r;
    const s = Math.sign(a.w);
    a.yaw = yawFor(-Math.sin(a.ang) * s, Math.cos(a.ang) * s);
    a.y = groundY(a.x, a.z);
    resolveSolid(a, 0.8);
    a.headT -= dt;
    if (a.headT <= 0) { a.headT = rr(4, 12); a.head = Math.random() < 0.5 ? 1 : 0; }
    const ph = a.ph += dt * 5.4;
    const bob = Math.abs(Math.sin(ph)) * 0.035;
    const b = hRig.body(a.x, a.y + bob, a.z, a.yaw, a.sc);
    hRig.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    const hj = hRig.joint(b, 0, 1.36 * a.sc, -0.66 * a.sc, a.head * 0.42 + Math.sin(ph * 0.5) * 0.05, Math.sin(ph * 0.25 + a.seed) * 0.12, 0);
    hRig.part(1, i, hj, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    const sw = Math.sin(ph) * 0.55;
    const jf = hRig.joint(b, 0, 1.0 * a.sc, -0.44 * a.sc, sw, 0, 0);
    const jb = hRig.joint(b, 0, 1.0 * a.sc, 0.52 * a.sc, -sw, 0, 0);
    hRig.part(2, i, jf, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    hRig.part(3, i, jb, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    hRig.part(4, i, jf, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    hRig.part(5, i, jb, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    hRig.part(6, i, hj, 0, 0, 0, 0, 0, 0, 1, 1, 1);           // the mane rides the head
    const tj = hRig.joint(b, 0, 1.30 * a.sc, 0.84 * a.sc, 0.1 + Math.sin(ph) * 0.1, Math.sin(elapsed * 3.1 + a.seed) * 0.45, 0);
    hRig.part(7, i, tj, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    // DESIGN 24.2 #3
    if (a.tint > elapsed) { hRig.tintS(i, a.yaw, a.coat[0], a.coat[1], a.coat[2]); a.tint = elapsed + 0.3; }
    if (contacts) contacts.set(a.slot, a.x, a.y + 0.05, a.z, 1.1 * a.sc, 1.9 * a.sc, a.yaw);
  }
  hRig.flush();
}

function updateCat(dt, elapsed) {
  const p = D.S.player.pos;
  const dx = p.x - cat.x, dz = p.z - cat.z;
  const d2 = dx * dx + dz * dz;
  if (cat.state === 'sleep') {
    if (d2 < 6.25) {                       // 2.5 m: he wakes and hops down
      cat.state = 'hop';
      cat.hx = cat.x; cat.hy = cat.y; cat.hz = cat.z;
      cat.t = 0;
      cat.tx = cat.x + (Math.random() < 0.5 ? -1.4 : 1.4);
      cat.tz = cat.z + 1.6;
      cat.yaw = yawFor(cat.tx - cat.x, cat.tz - cat.z);
    }
  } else if (cat.state === 'hop') {
    cat.t += dt / 0.75;
    if (cat.t >= 1) {
      cat.t = 1; cat.state = 'ground'; cat.y = groundY(cat.tx, cat.tz);
      cat.x = cat.tx; cat.z = cat.tz; cat.t = rr(1, 3);
    } else {
      const k = cat.t;
      cat.x = cat.hx + (cat.tx - cat.hx) * k;
      cat.z = cat.hz + (cat.tz - cat.hz) * k;
      // round 7: he drops 2.8 m off the shop awning now, not 6.5 m off a barn
      // ridge, so the arc is scaled to the drop instead of being a fixed 1.6 m
      const drop = Math.max(0, cat.hy - groundY(cat.tx, cat.tz));
      cat.y = cat.hy + (groundY(cat.tx, cat.tz) - cat.hy) * k
        + Math.sin(k * Math.PI) * (0.55 + Math.min(1.5, drop * 0.42));
    }
  } else {
    // on the ground: a lazy wander near the barn
    cat.t -= dt;
    cat.moving = 0;
    if (cat.state === 'ground') {
      if (cat.t <= 0) {
        cat.tx = clamp(cat.x + rr(-6, 6), P.barn.x - 14, P.barn.x + 14);
        cat.tz = clamp(cat.z + rr(-6, 8), P.barn.z - 10, P.barn.z + 16);
        cat.state = 'walk';
      }
    }
    if (cat.state === 'walk') {
      const ddx = cat.tx - cat.x, ddz = cat.tz - cat.z;
      const dist = Math.sqrt(ddx * ddx + ddz * ddz);
      if (dist < 0.2) { cat.state = 'ground'; cat.t = rr(3, 9); }
      else {
        const step = Math.min(dist, 0.7 * dt);
        cat.x += ddx / dist * step; cat.z += ddz / dist * step;
        cat.yaw = yawFor(ddx, ddz); cat.moving = 1;
      }
    }
    cat.y = groundY(cat.x, cat.z);
    resolveSolid(cat, 0.2);
    cat.y = groundY(cat.x, cat.z);
  }

  const ph = cat.ph += dt * (cat.moving ? 9 : 1.4);
  const breathe = cat.state === 'sleep' ? Math.sin(elapsed * 1.3) * 0.012 : 0;
  const b = cRig.body(cat.x, cat.y + breathe, cat.z, cat.yaw, 1);
  cRig.part(0, 0, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  const awake = cat.state === 'sleep' ? 0 : 1;
  const hj = cRig.joint(b, 0, 0.13, -0.15, -0.25 * (1 - awake) - cat.moving * 0.1, Math.sin(ph * 0.4) * 0.25 * awake, 0);
  cRig.part(1, 0, hj, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  const tj = cRig.joint(b, 0, 0.10, 0.16, -0.1, Math.sin(elapsed * (cat.state === 'sleep' ? 1.1 : 4.5)) * (cat.state === 'sleep' ? 0.25 : 0.6), 0);
  cRig.part(2, 0, tj, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  if (contacts && cat.state !== 'sleep') contacts.set(cat.slot, cat.x, cat.y + 0.03, cat.z, 0.4, 0.5, cat.yaw);
  else if (contacts) contacts.hide(cat.slot);
  cRig.flush();
}

export function resetDaily() {
  placeCat();
  for (let i = 0; i < SHEEP_N; i++) sheep[i].baa = rr(6, 26);
}

export function setQuality() {}

export function dodge(x, z, r) {
  const r2 = r * r;
  for (let i = 0; i < SHEEP_N; i++) {
    const a = sheep[i];
    const dx = a.x - x, dz = a.z - z;
    const q = dx * dx + dz * dz;
    if (q > r2 || q < 1e-6) continue;
    const d = Math.sqrt(q);
    a.x += dx / d * (r - d) * 0.6; a.z += dz / d * (r - d) * 0.6;
    a.tx = a.x + dx / d * 4; a.tz = a.z + dz / d * 4;
    a.state = 'walk'; a.t = rr(2, 5);
  }
  for (let i = 0; i < HORSE_N; i++) {
    const a = horses[i];
    const dx = a.x - x, dz = a.z - z;
    const q = dx * dx + dz * dz;
    if (q > r2 || q < 1e-6) continue;
    const d = Math.sqrt(q);
    a.cx += dx / d * 3; a.cz += dz / d * 3;
  }
}

export function writeDots(dots, i) {
  for (let k = 0; k < SHEEP_N; k++) { const q = dots[i++]; q.x = sheep[k].x; q.z = sheep[k].z; q.kind = 'sheep'; }
  for (let k = 0; k < DUCK_N; k++) { const q = dots[i++]; q.x = ducks[k].x; q.z = ducks[k].z; q.kind = 'duck'; }
  for (let k = 0; k < HORSE_N; k++) { const q = dots[i++]; q.x = horses[k].x; q.z = horses[k].z; q.kind = 'horse'; }
  const q = dots[i++]; q.x = cat.x; q.z = cat.z; q.kind = 'cat';
  return i;
}

/**
 * ROUND 13 (F14) photo probe.  `duckHoldAll(on)` freezes or releases every
 * duck; `duckPhotoCam(i, dist)` freezes duck i and parks the free camera on
 * the SUN side of it at `dist` metres, 0.55 m above the waterline, looking at
 * its flank.  Test hooks; nothing in the game calls them.
 */
export function duckHoldAll(on) {
  for (let i = 0; i < DUCK_N; i++) ducks[i].hold = !!on;
  return on;
}
export function duckPhotoCam(i, dist, tx, tz) {
  const a = ducks[i];
  const g = (typeof window !== 'undefined') ? window.DBG : null;
  if (!a || !g || typeof g.cam !== 'function') return null;
  a.hold = true; a.state = 'paddle'; a.w = 0; a.dive = 0;
  // optional staging so a composite frame (duck + ripple + fish jump) can be
  // built in one shot; the pond is open, this is only for the photo probe
  if (typeof tx === 'number' && typeof tz === 'number') {
    a.x = tx; a.z = tz; a.cx = tx; a.cz = tz; a.r = 0; a.ang = 0;
  }
  let sx = 0.45, sz = -0.87;
  const W = D.World;
  if (W && typeof W.sunDirection === 'function') {
    const o = { x: sx, z: sz };
    try { W.sunDirection(D.S.t, o); if (isFinite(o.x)) { sx = o.x; sz = o.z; } } catch (e) { /* keep the guess */ }
  }
  const rx = Math.cos(a.yaw), rz = -Math.sin(a.yaw);
  const s = (rx * sx + rz * sz) >= 0 ? 1 : -1;
  const wy = (D.World.waterY !== undefined ? D.World.waterY : P.pond.y);
  const cx = a.x + rx * s * dist, cz = a.z + rz * s * dist;
  const cy = wy + 0.55;
  const dx = a.x - cx, dz = a.z - cz;
  const hd = Math.sqrt(dx * dx + dz * dz) || 1;
  g.cam(cx, cy, cz, Math.atan2(-dx, -dz), Math.atan2(wy + 0.16 - cy, hd));
  return { x: +a.x.toFixed(2), z: +a.z.toFixed(2), vi: a.vi, sun: [+sx.toFixed(2), +sz.toFixed(2)] };
}
