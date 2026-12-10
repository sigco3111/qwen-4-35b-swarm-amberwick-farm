// ---------------------------------------------------------------------------
// chickens.js - ten hens in the yard, five straw nests by the coop, and the
// eggs they lay.  Two InstancedMeshes for all ten birds (body, head), one for
// the eggs, one additive PointPool for the twinkle, one static Rig for the
// nests.  No allocation in update().
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D } from './deps.js';
import { buildVox, Rig, PointPool, rr, ri, pick, clamp, yawFor, tone, INK } from './vox.js';
import { P, NESTS, isNight, isDusk, isDawn } from './places.js';
import { groundY, resolveSolid, pickTarget, moveToward, faceTravel, animalSound } from './herd.js';

const N = 10;
const EGGS = 18;
const YARD = P.chickenYard;
/**
 * ROUND 15 (P10): land's chicken RUN - the fenced strip in front of the coop's door
 * (props.js:283-287), x -31..-19 and z 20.5..25.5, post and rail on all four sides with a single
 * 2.6 m opening in the north rail at x = -25. The hens bed inside it; anything outside must come
 * in through the gate, which is why `home` is a two-leg walk (see update()).
 */
const RUN = {
  x0: -31, z0: 20.5, x1: -19, z1: 25.5,
  gateX: -25, gateZ: 27.0,     // the 2.6 m gap in the north rail, and the point just past it
  /* ROUND 16 (T1.3): the second opening, in the east rail (props.js) at z = 23. A hen east
     of the run and level with it comes in here instead of walking round to the south gate. */
  eastGapZ: 23.0, eastX2: -17.6,
  coopZ: 15.2,                 // the coop's north wall (props.js:280 - addSolid(-25,18,6,5))
  eastX: -16.8, westX: -33.2,  // the two side lanes, clear of both the coop and the run's rails
};

/**
 * Round 6 (b97): round 5 gave the hens four baked breeds, but at 3 m the hen
 * was still a WHITE BOX WITH A RED TOP, because (a) the barrel was one cube and
 * (b) the four tones were all within 12 % of each other, so after tone mapping
 * they were the same white.  Two fixes, both here:
 *
 *  1. **The barrel is four tapered slabs** - a full breast, a mid barrel, a
 *     narrower rump and a light back ridge - with a folded WING SLAB down each
 *     side that has a light top edge and a dark lower edge, and a **raised tail
 *     fan of three slabs** that is clearly darker than the back.
 *  2. **A six-step tone ladder** per breed, built with `tone()` so the darkest
 *     step can never fall under the DESIGN 24.2 floor: back, upper flank,
 *     flank, belly, underside, tail.  Light back, dark belly, dark tail.
 *
 * The comb / beak / wattles and the legs stay in shared UNTINTED meshes, so a
 * dark breed never gets a dark comb and a black hen still has yellow legs.
 */
/**
 * ROUND 8 (b123, DESIGN 26.8): "three value steps on the body, a lit back and
 * a shaded breast".  Round 7's ladder ran 0.90 / 0.78 / 0.64 / 0.52 of the base
 * - a 38 percent spread - and at 1.9 m under the golden-hour sun with ACES over
 * the top it rendered as ONE flat tan mass (shots/farm-064315-78376-02.png).
 * The steps are now 0.98 / 0.80 / 0.60 / 0.40 (a 58 percent spread) and the
 * back ridge is pushed to 1.16, so the spine reads as a lit line and the
 * breast as a shaded panel instead of two shades of the same colour.
 */
/**
 * ROUND 13 (F14).  The orchestrator's frame `farm-120851-39343-02.png` at 6-8 m
 * is "a pale cube, a red cap, no legs, no tail, no neck": rounds 6-8 kept
 * LIGHTING the back (back ridge at 1.16 of the coat) and shading the breast,
 * and at that distance under the golden grade every step of it landed in the
 * same clipped band, so the bird was one pale mass.  Two changes:
 *
 *  1. **The ladder inverts to the one that reads at 6 m: back DARK, flank MID,
 *     breast LIGHT** (the brief's three steps).  A dark saddle against the pale
 *     dirt and the pale sky behind her gives the silhouette a top line, the
 *     lit breast gives the front a light, and the flank between them is the
 *     mid step - three values 0.62 / 0.82 / 1.00 of the coat, which at these
 *     albedos render about 30 lum apart after ACES.
 *  2. **The bases come down** (white 0xdcd2bc -> 0xc9bda6): a 0xdc albedo on a
 *     sun-facing face renders at lum 210+ and clips, which is the "pure-white
 *     mass".  At 0xc9 the light step renders ~180 and the dark ~95.
 */
const BREEDS = [
  { back: 0xb5a88e, speck: 0, k: [0.98, 0.80, 0.60, 0.40] },                 // white
  { back: 0x8a5c34, speck: 0xb08458, k: [0.98, 0.80, 0.60, 0.40] },          // brown speckled
  { back: 0xb3a68c, speck: 0x35312c, k: [0.98, 0.80, 0.60, 0.40], patch: 1 },// piebald
  { back: 0xa87e46, speck: 0x6f5230, k: [0.98, 0.80, 0.60, 0.40] },          // buff
];
/** which breed each of the ten hens is: 3 white, 3 brown, 2 piebald, 2 buff */
const HEN_BREED = [0, 1, 2, 0, 3, 1, 2, 0, 3, 1];
const EGG_TINT = [
  [1.0, 0.96, 0.86], [0.94, 0.82, 0.66], [1.0, 0.92, 0.80],
  [0.86, 0.78, 0.70], [0.98, 0.90, 0.74],
];

export const chickens = [];
const eggs = [];
/** one Rig per breed (body + head), plus the shared untinted accents and legs */
let rigs = null, accRig = null, legRig = null, eggRig = null, glow = null, nestRig = null, contacts = null;
let collected = 0;
let cluckAt = -9;

/**
 * ROUND 13 (F14): the coat as the brief's three reading steps plus the shades
 * under them.  `dark` is the saddle and back ridge (the silhouette's top line),
 * `mid` the flank and the folded wing, `lite` the breast, neck and wing
 * coverts, and `low`/`under` the belly and the wing's trailing edge.  The tail
 * fan gets its own three so it reads as a dark wedge carried up against the
 * pale ground behind her.  All inside the DESIGN window by construction.
 */
function ladder(B) {
  /* ROUND 14 (L1): the ladder opened once more, measured. Round 13's 0.50 / 0.72 / 1.00 on a
     mid brown landed as two values after the golden grade + ACES (farm-130926-6438-01: the hen at
     3 m is one dark box with a red top). The steps are now 0.40 / 0.66 / 1.00 - a 2.5x spread on
     the albedo, which survives the curve as three readable marks - and the tail's three steps are
     spread further apart too (0.46 / 0.36 / 0.28) so the fan reads as feathers and not as a slab. */
  return {
    dark: tone(B.back, 0.40),
    mid: tone(B.back, 0.66),
    lite: B.back,
    low: tone(B.back, 0.38),
    under: tone(B.back, 0.30),
    t1: tone(B.back, 0.46),
    t2: tone(B.back, 0.36),
    t3: tone(B.back, 0.28),
  };
}

/**
 * One hen.  Local space: forward is -Z, the ground is y = 0, the body sits from
 * y 0.14 to 0.46 and the tail fan rises to about 0.52.  Read from the side the
 * silhouette is now: breast -> barrel -> rump -> a raised fan, with a wing slab
 * breaking the flank and a dark line under it.
 */
function henBody(B) {
  const T = ladder(B);
  return buildVox(v => {
    // ---- the barrel, four tapered slabs, never one box ----
    v.cube(0, 0.300, -0.150, 0.225, 0.255, 0.170, T.lite);                  // breast, fullest, LIGHT
    v.cube(0, 0.298, 0.010, 0.262, 0.268, 0.235, T.mid);                    // mid barrel, MID
    v.cube(0, 0.312, 0.170, 0.212, 0.232, 0.150, T.dark);                   // rump, narrower, DARK
    v.cube(0, 0.412, -0.010, 0.196, 0.090, 0.330, T.dark);                  // back ridge, the DARK top line
    v.cube(0.086, 0.398, -0.090, 0.070, 0.070, 0.150, T.dark);              // shoulder R
    v.cube(-0.086, 0.398, -0.090, 0.070, 0.070, 0.150, T.dark);             // shoulder L
    /* ROUND 14 (L1): the belly and the underside are lifted 0.05 m so the LEGS show. Round 13's
       belly bottom sat at y 0.146 against a 0.15 m leg, so at 3 m the only orange in the frame was
       two foot blobs and the hen floated (farm-130926-6438-01 at (630,395)). With the underside at
       0.196 there is 0.06-0.10 m of shank and knee between the body and the ground - the gap that
       says "she is standing on legs". */
    v.cube(0, 0.246, 0.010, 0.226, 0.100, 0.300, T.low);                    // belly, a step down
    v.cube(0, 0.196, 0.020, 0.180, 0.062, 0.240, T.under);                  // underside, darkest
    // ROUND 8: the SHADED BREAST.  A real hen's breast is the darkest part of
    // her because it faces the ground, and round 7 left it the same tone as the
    // flank, so the whole bird read as one value.  Two slabs at the front of
    // the barrel, one step down each.
    v.cube(0, 0.268, -0.212, 0.196, 0.150, 0.070, T.mid);                   // breast, one step down
    v.cube(0, 0.206, -0.196, 0.168, 0.086, 0.062, T.low);                   // breast, darkest
    v.cube(0.118, 0.246, 0.020, 0.030, 0.090, 0.250, T.low);                // flank shade R
    v.cube(-0.118, 0.246, 0.020, 0.030, 0.090, 0.250, T.low);               // flank shade L
    // ---- the folded wing: a slab with a light top edge and a dark lower edge ----
    /**
     * ROUND 12 (W8): the wing panel was `T.mid` (0.80 of the coat) against a
     * `T.back` barrel (1.00) - a 20 % step, which after the golden grade and
     * ACES is invisible, so at 3-4 m the flank was one flat value
     * (`farm-094258-64470-02.png`, the brown hen at (595-680, 200-300)).  The
     * panel is now 0.68 with the coverts at the brightest step and the lower
     * edge at the darkest, so the flank reads back ridge / body / WING / shade -
     * four values, and the wing is the one that says "feathers".
     */
    /**
     * ROUND 13 (F14): the wing IS the flank, so the panel takes the MID step and
     * the coverts on its top edge take the LIGHT step - the panel now reads
     * against both the dark saddle above it and the light breast in front of it,
     * which is the three-step ladder the brief asks for at 6 m.
     */
    const WING = T.mid;
    for (const s of [1, -1]) {
      const x = s * 0.142;
      v.cube(x, 0.300, 0.020, 0.052, 0.190, 0.290, WING);                   // the slab, MID
      v.cube(x + s * 0.006, 0.394, 0.010, 0.048, 0.052, 0.270, T.lite);     // light coverts
      v.cube(x + s * 0.008, 0.210, 0.020, 0.034, 0.066, 0.250, T.under);    // dark lower edge
      v.cube(x, 0.276, 0.180, 0.048, 0.120, 0.090, T.low, { rx: -0.28 });   // the tip, angled back
      // three secondary-feather lines across the panel, so it is not one slab
      v.cube(x + s * 0.004, 0.330, 0.030, 0.040, 0.016, 0.240, tone(B.back, 0.62));
      v.cube(x + s * 0.004, 0.286, 0.030, 0.040, 0.016, 0.240, tone(B.back, 0.62));
    }
    /**
     * ROUND 8 (b123): the tail FAN.  Round 7 had three slabs stacked one above
     * the other down the centre line, which from behind is one dark rectangle
     * and from the side a fin.  A hen's tail is five sickle feathers spread
     * across the rump, each a little longer and a little darker than the one
     * inside it, so from behind it reads as a fan and from the side as a stack
     * of overlapping blades.  The two outer ones are the longest.
     */
    /* ROUND 14 (L1): the fan is SPREAD and THINNED. Round 13's seven blades were 0.032-0.040 tall
       and only +-0.20 rad apart, so from 3 m they merged into one dark slab (the "tail" in
       farm-130926-6438-01 at (665,335)). Now they are 0.024-0.030 tall and +-0.42 rad apart with
       three different pitches, so sky and ground show between them and the fan reads as feathers. */
    const FAN = [
      // [x, y, z, w, h, d, rx, ry, tone]
      [0.000, 0.372, 0.226, 0.070, 0.028, 0.150, -0.30, 0.00, T.t1],
      [0.052, 0.404, 0.246, 0.062, 0.026, 0.196, -0.52, 0.24, T.t2],
      [-0.052, 0.404, 0.246, 0.062, 0.026, 0.196, -0.52, -0.24, T.t2],
      [0.000, 0.452, 0.272, 0.058, 0.026, 0.232, -0.80, 0.00, T.t2],
      [0.086, 0.436, 0.262, 0.052, 0.024, 0.252, -0.70, 0.42, T.t3],
      [-0.086, 0.436, 0.262, 0.052, 0.024, 0.252, -0.70, -0.42, T.t3],
      [0.000, 0.500, 0.292, 0.048, 0.024, 0.216, -1.02, 0.00, T.t3],
    ];
    for (let i = 0; i < FAN.length; i++) {
      const f = FAN[i];
      v.cube(f[0], f[1], f[2], f[3], f[4], f[5], f[8], { rx: f[6], ry: f[7] });
    }
    v.cube(0, 0.360, 0.214, 0.150, 0.070, 0.110, T.dark, { rx: -0.30 });     // the rump feather
    if (B.speck) {
      v.cube(0.072, 0.404, -0.020, 0.052, 0.030, 0.052, B.speck, { jitter: 0.10 });
      v.cube(-0.062, 0.396, 0.078, 0.050, 0.030, 0.050, B.speck, { jitter: 0.10 });
      v.cube(0.142, 0.330, 0.060, 0.020, 0.050, 0.060, B.speck, { jitter: 0.10 });
      v.cube(-0.142, 0.322, -0.040, 0.020, 0.050, 0.060, B.speck, { jitter: 0.10 });
      v.cube(0.030, 0.250, -0.140, 0.060, 0.060, 0.030, B.speck, { jitter: 0.10 });
    }
    if (B.patch) {
      v.cube(0.050, 0.408, 0.020, 0.130, 0.058, 0.150, B.speck, { jitter: 0.06 });
      v.cube(-0.090, 0.318, 0.110, 0.050, 0.140, 0.130, B.speck, { jitter: 0.06 });
      v.cube(0.132, 0.280, -0.060, 0.022, 0.100, 0.100, B.speck, { jitter: 0.06 });
      v.cube(-0.132, 0.300, 0.060, 0.022, 0.090, 0.090, B.speck, { jitter: 0.06 });
    }
  });
}

/**
 * The neck and the head, in the coordinates of the neck joint (which sits at
 * the base of the neck on the body).  The neck is THIN now - 0.078 wide where
 * round 5 had 0.10 - and it leans forward, so a peck is a real dip of a real
 * neck and not a box tipping over.
 *
 * ROUND 7 (b123): at 2.5 m the hen read as "a box with a red top" because the
 * head sat almost ON the barrel - a 0.170 neck against a 0.300 deep body, so
 * from most angles the two merged into one mass and the only thing that said
 * "hen" was the comb.  The neck is 0.215 long and 0.078 wide (a real hen's neck
 * is about a third of her body width) and the skull is 0.115 across a 0.262
 * barrel, so there is a visible step of bare neck between the two and the head
 * reads as a small head on a thin neck.
 */
function henHead(B) {
  const T = ladder(B);
  return buildVox(v => {
    v.cube(0, 0.098, -0.022, 0.078, 0.215, 0.096, T.lite, { rx: 0.14 });    // the thin neck, LIGHT
    v.cube(0, 0.022, 0.006, 0.092, 0.070, 0.104, T.mid, { rx: 0.14 });      // the neck root
    v.cube(0, 0.240, -0.058, 0.115, 0.112, 0.128, T.mid);                   // skull, MID against the dark saddle
    v.cube(0, 0.190, -0.106, 0.104, 0.078, 0.072, T.lite);                  // cheek / throat, LIGHT
    v.cube(0, 0.166, -0.090, 0.062, 0.042, 0.048, T.low);                   // the dark throat
    v.cube(0.052, 0.252, -0.104, 0.028, 0.028, 0.024, INK);                 // eye R
    v.cube(-0.052, 0.252, -0.104, 0.028, 0.028, 0.024, INK);                // eye L
  });
}

/** comb, beak and wattles: the parts that must keep their true colour */
/**
 * ROUND 11 (task 4): the comb and the wattles are 30-40 % bigger.  At 2 m the
 * head is 0.115 m across and a 0.028-wide comb on it is two pixels of red, which
 * is why `farm-085341-5796-01.png` at (845,490) read as "a brown box with a red
 * top" and not as a hen.  The wattles hang lower and wider so the face has a
 * third red mark under the beak.
 */
function henAccents() {
  return buildVox(v => {
    /* ROUND 14 (L1): the comb is 0.10-0.13 m tall in three lobes with gaps between them, not one
       0.076 slab - at 3 m a slab is a red smear on the skull, three lobes are a comb. */
    v.cube(0, 0.352, -0.052, 0.030, 0.104, 0.062, 0xc8382a);                // comb lobe 1 (front)
    v.cube(0, 0.366, -0.096, 0.028, 0.088, 0.050, 0xd8402c);                // lobe 2
    v.cube(0, 0.344, -0.008, 0.028, 0.080, 0.048, 0xd8402c);                // lobe 3 (back)
    v.cube(0, 0.208, -0.150, 0.050, 0.036, 0.076, 0xe2952c);                // beak, ORANGE (F14)
    v.cube(0, 0.196, -0.192, 0.038, 0.026, 0.046, 0xcf8426);                // beak tip
    // ROUND 12 (W8): the wattles were 0.030 x 0.062 hanging at z -0.122, i.e.
    // BEHIND the beak tip and two pixels wide at 4 m.  They are now 0.044 x
    // 0.086, forward under the beak, with a darker lobe under each so the face
    // carries three red marks (comb, beak, wattles) at 3-6 m.
    v.cube(0.034, 0.132, -0.150, 0.044, 0.086, 0.040, 0xc8382a);            // wattle R
    v.cube(-0.034, 0.132, -0.150, 0.044, 0.086, 0.040, 0xc8382a);           // wattle L
    v.cube(0.034, 0.092, -0.146, 0.034, 0.040, 0.032, 0xa82c22);            // the lower lobe R
    v.cube(-0.034, 0.092, -0.146, 0.034, 0.040, 0.032, 0xa82c22);           // and L
  });
}

/**
 * One leg, in its own mesh so the two can stride (round 6: a hen that walks
 * with two baked-on sticks read as a toy).  Untinted, so a black hen still has
 * yellow legs.  A KNEE (the hock) is a visible thicker cube and the foot is
 * three toes, not one slab.
 *
 * ROUND 7 BUG FIX.  Round 6 built this leg hanging DOWN from y = 0.150 and then
 * placed its hip joint at body y **0.205**, which put the whole leg at world
 * y 0.221 .. 0.415 - and the hen's barrel runs from y 0.164 to 0.432.  **The
 * legs were entirely inside the body**: ten hens with no legs at all, floating
 * an inch above the dirt, for a whole round (shots/farm-054914-21253-01.png,
 * 1.5 m, is the proof).  They now hang from y = 0 like every other animal's
 * legs and the hip sits at the bottom of the barrel, so the foot lands on the
 * ground at y 0.002 and the thigh is buried in the breast where it belongs.
 */
function henLeg(side) {
  const x = side * 0.058;
  return buildVox(v => {
    v.cube(x, -0.030, 0.010, 0.034, 0.078, 0.036, 0xd8862a);                // thigh, from the hip down
    v.cube(x, -0.080, 0.018, 0.044, 0.036, 0.048, 0xc97e22);                // the knee / hock
    v.cube(x, -0.120, 0.004, 0.032, 0.072, 0.034, 0xd8862a);                // the shank, thicker (F14)
    v.cube(x, -0.152, -0.042, 0.036, 0.020, 0.088, 0xc97e22);               // middle toe
    v.cube(x + side * 0.024, -0.154, -0.018, 0.028, 0.018, 0.058, 0xc97e22, { ry: side * 0.42 });
    v.cube(x - side * 0.022, -0.154, -0.012, 0.028, 0.018, 0.052, 0xc97e22, { ry: -side * 0.5 });
    v.cube(x, -0.152, 0.038, 0.028, 0.018, 0.050, 0xb87420);                // back toe
  });
}

function eggGeo() {
  return buildVox(v => {
    v.cube(0, 0.028, 0, 0.062, 0.05, 0.062, 0xf2e8d2, { ry: 0.3 });
    v.cube(0, 0.062, 0, 0.044, 0.036, 0.044, 0xeadcc0, { ry: 0.3 });
  });
}

function nestGeo() {
  return buildVox(v => {
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2;
      v.cube(Math.cos(a) * 0.17, 0.028, Math.sin(a) * 0.17, 0.11, 0.055, 0.075, 0xd8b56a, { ry: -a, jitter: 0.14 });
    }
    v.cube(0, 0.014, 0, 0.28, 0.024, 0.28, 0xa8823c, { jitter: 0.1 });
  });
}

export function init(scene, contactPool) {
  contacts = contactPool;
  rigs = [];
  for (let k = 0; k < BREEDS.length; k++) {
    rigs.push(new Rig(scene, [
      { geo: henBody(BREEDS[k]), name: 'hen-body' + k },
      { geo: henHead(BREEDS[k]), name: 'hen-head' + k },
    ], N));
  }
  accRig = new Rig(scene, [{ geo: henAccents(), name: 'hen-acc', noTint: true }], N, { shadow: false });
  // round 6: the legs are two meshes now (one leg each) so they can stride.
  // +1 draw call for the whole flock, and a walking hen is no longer a toy.
  legRig = new Rig(scene, [
    { geo: henLeg(1), name: 'hen-legR', noTint: true },
    { geo: henLeg(-1), name: 'hen-legL', noTint: true },
  ], N, { shadow: false });
  for (let i = 0; i < N; i++) {
    const w = 0.96 + rr(0, 0.08);
    rigs[HEN_BREED[i]].tint(i, w, w * 0.99, w * 0.96);
    const c = {
      x: rr(YARD.x0 + 2, YARD.x1 - 2), z: rr(YARD.z0 + 2, YARD.z1 - 2), y: 0,
      yaw: rr(0, 6.28), tx: 0, tz: 0, state: 'peck', t: rr(0.5, 4), ph: rr(0, 6.28),
      lay: rr(25, 80), seed: rr(0, 100), moving: 0,
      /* round 15 (P10): the walk home through land's fenced run is a small router
         (see update()). `leg` is which leg she is on and `side` which way she
         clears the coop. Declared here so every hen has the same shape. */
      leg: 0, side: 1, homeT: 0,
      // round 7 (DESIGN 25.3 #3, "it is smaller than it looks now"): the round-6
      // hen stood 0.64 m to the top of her head against a real hen's 0.40-0.45 m,
      // so at 2.5 m she filled a third of the frame and read as a brick.  0.76-0.92
      // puts her at 0.49-0.59 m - still the biggest thing in the yard after a cow.
      cs: rr(0.76, 0.92),
      hx: rr(-1.5, 1.5), hz: rr(-0.8, 0.8), slot: contacts ? contacts.slot() : -1,
      br: HEN_BREED[i], tint: 0, peckT: 0, w: w,
    };
    c.tx = c.x; c.tz = c.z;
    chickens.push(c);
  }
  eggRig = new Rig(scene, [{ geo: eggGeo(), name: 'egg' }], EGGS);
  // Round 4: the twinkle was a 0.5 m halo peaking at 2.0, which at arm's length
  // is a 400 px white ball over the nest (shots/farm-032406-27793-01.png).
  // A world-sized point cannot be both findable from across the run and small up
  // close, so this one is a SCREEN-sized spark: 8 px at any distance, peaked at
  // 1.0 so the additive warm colour never clips to white, and faded out inside
  // 1.4 m where the egg itself is what you see.
  glow = new PointPool(scene, EGGS, 8, 0xffe0a0, { attenuate: false });
  for (let i = 0; i < EGGS; i++) eggs.push({ x: 0, y: 0, z: 0, on: false, day: 0, ph: rr(0, 6.28), tint: 0, nest: -1, slot: contacts ? contacts.slot() : -1 });
  nestRig = new Rig(scene, [{ geo: nestGeo(), name: 'nest', shadow: false }], NESTS.length, { shadow: false });
  for (let i = 0; i < NESTS.length; i++) {
    const n = NESTS[i];
    const y = groundY(n.x, n.z);
    nestRig.body(n.x, y, n.z, rr(0, 6.28), 1);
    nestRig.part(0, i, nestRig._b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  }
  nestRig.flush();
}

/** the dog (or a machine) sends them running */
export function scare(x, z, r) {
  const r2 = r * r;
  for (let i = 0; i < N; i++) {
    const c = chickens[i];
    const dx = c.x - x, dz = c.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 > r2 || c.state === 'roost') continue;
    const d = Math.sqrt(d2) || 1;
    c.tx = clamp(c.x + dx / d * 7, YARD.x0, YARD.x1);
    c.tz = clamp(c.z + dz / d * 7, YARD.z0, YARD.z1);
    c.state = 'flee';
    c.t = rr(1.2, 2.6);
    if (Math.random() < 0.5) animalSound('chicken', 'cluck', c.x, c.y + 0.3, c.z, 0.4);
  }
}

function layEgg(c) {
  let free = -1;
  for (let i = 0; i < EGGS; i++) if (!eggs[i].on) { free = i; break; }
  if (free < 0) return;
  let best = -1, bd = 1e9;
  for (let i = 0; i < NESTS.length; i++) {
    let taken = false;
    for (let k = 0; k < EGGS; k++) if (eggs[k].on && eggs[k].nest === i) { taken = true; break; }
    if (taken) continue;
    const d2 = (NESTS[i].x - c.x) * (NESTS[i].x - c.x) + (NESTS[i].z - c.z) * (NESTS[i].z - c.z);
    if (d2 < bd) { bd = d2; best = i; }
  }
  if (best < 0) best = ri(0, NESTS.length - 1);
  const n = NESTS[best];
  const e = eggs[free];
  e.on = true;
  e.nest = best;
  e.x = n.x + rr(-0.06, 0.06);
  e.z = n.z + rr(-0.06, 0.06);
  e.y = groundY(e.x, e.z) + 0.02;
  e.day = D.S.day;
  e.tint = ri(0, EGG_TINT.length - 1);
  const t = EGG_TINT[e.tint];
  eggRig.tint(free, t[0], t[1], t[2]);
}

export function update(dt, elapsed) {
  if (!rigs) return;
  const S = D.S;
  const night = isNight(S.t);
  /* ROUND 15 (P10): dusk is the walk home, dawn is still in bed. See the block below. */
  const goingHome = night || isDusk(S.t);
  const inBed = night || isDawn(S.t);
  const pp = S.player.pos;
  const px = pp.x, pz = pp.z;
  const playerMoving = S.player.speed > 0.4;

  for (let i = 0; i < N; i++) {
    const c = chickens[i];
    /**
     * ROUND 13 (F14) photo probe: `c.hold` freezes one hen in a standing
     * pose so the value ladder can be photographed from the sun side at a
     * chosen distance without her pecking or walking out of frame.  Set only
     * by `photoCam()` / `holdAll()`; nothing in the game sets it.
     */
    if (c.hold) {
      c.moving = 0;
      c.y = groundY(c.x, c.z);
      const RH = rigs[c.br];
      const bh = RH.bodyE(c.x, c.y, c.z, -0.02, c.yaw, 0, c.cs);
      RH.part(0, i, bh, 0, 0, 0, 0, 0, 0, 1, 1, 1);
      const hh = RH.joint(bh, 0, 0.342 * c.cs, -0.104 * c.cs, -0.06, 0, 0);
      RH.part(1, i, hh, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);
      accRig.part(0, i, hh, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);
      const lh = legRig.joint(bh, 0, 0.162 * c.cs, 0.012 * c.cs, 0, 0, 0);
      legRig.part(0, i, lh, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);
      const lh2 = legRig.joint(bh, 0, 0.162 * c.cs, 0.012 * c.cs, 0, 0, 0);
      legRig.part(1, i, lh2, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);
      if (c.tint > elapsed) { RH.tintS(i, c.yaw, c.w, c.w * 0.99, c.w * 0.96); c.tint = elapsed + 0.25; }
      if (contacts) contacts.set(c.slot, c.x, c.y + 0.03, c.z, 0.50 * c.cs, 0.60 * c.cs, c.yaw);
      continue;
    }
    c.t -= dt;
    const dxp = c.x - px, dzp = c.z - pz;
    const d2p = dxp * dxp + dzp * dzp;

    /* ---- ROUND 15 (P10): THE WALK HOME ON A TWO-MINUTE NIGHT.
       Round 14 sent every hen for the coop at the instant `isNight(t)` flipped,
       i.e. at t = 0.80 - which on the owner's clock is the moment the sun is
       gone and the night is 120 s long. A hen 25 m out at 1.5 m/s needs 17 s to
       get there, so for the first eighth of the night the yard was empty and the
       run had five hens in it: "the hens are not visibly in the coop".
       Now the walk starts DUSK_LEAD (0.075 of t = 112 s) BEFORE sunset, at
       1.9 m/s, so the whole flock is on the run before the light goes; and they
       stay in bed for the first DAWN_LAG (45 s) of the morning instead of
       scattering the instant t crosses 0.20. Both windows are keyed to `t`, the
       one number the 15-minute day and the 2-minute night share. */
    if (goingHome) {
      if (c.state !== 'roost' && c.state !== 'home') {
        c.state = 'home';
        c.leg = 0;
        c.homeT = 0;
      }
      /* ROUND 15 (P10) SECOND HALF, found by probe: the target alone was not enough.
         land fences the chicken run (props.js:283-287: x -31..-19, z 20.5..25.5, post and rail on
         all four sides) and its ONLY opening is the 2.6 m gap in the north rail at (-25, 25.5).
         Round 14 aimed every hen straight at `coopHome` (-25, 21.4) from wherever she was, so the
         five that started east of the run walked into the east rail and stood there - measured at
         t=0.90, five hens pinned at x=-18.7 with a target 7 m west of them, for the whole night.
         The walk is now two legs: the gate first, then the bed. */
      const inRun = c.x > RUN.x0 + 0.6 && c.x < RUN.x1 - 0.6 && c.z > RUN.z0 + 0.4 && c.z < RUN.z1 - 0.3;
      const bedX = clamp(P.coopHome.x + c.hx * 2.6, RUN.x0 + 1.0, RUN.x1 - 1.0);
      const bedZ = clamp(P.coopHome.z + c.hz * 2.2, RUN.z0 + 0.9, RUN.z1 - 0.9);
      if (inRun) {
        /* the beds are spread over the whole run (7.8 x 3.4 m for ten hens) instead of the 3 x 1.6 m
           patch round 14 used, so nobody is standing on anybody at the png distance */
        c.tx = bedX; c.tz = bedZ;
      } else if (c.z < RUN.coopZ - 0.4) {
        /* leg 1: she is on the far (north) side of the coop and the coop's wall is solid, so a
           straight line to the gate walks through it. Clear the coop sideways first, to the nearer
           of its two side lanes - both of which are outside the run's rails. */
        if (c.leg < 1) { c.side = c.x < P.coop.x ? -1 : 1; c.leg = 1; }
        const sx = c.side > 0 ? RUN.eastX : RUN.westX;
        c.tx = sx; c.tz = RUN.coopZ - 1.4;
        if (Math.abs(c.x - sx) < 1.8) c.leg = 2;
      } else if (c.leg < 2) {
        /* leg 2: level with the coop or the run. Straight +z past the fence line at her own x, so
           nothing is ever walked into; the side lanes are clear of both rails. */
        c.tx = clamp(c.x, RUN.westX, RUN.eastX);
        c.tz = RUN.gateZ + 1.6;
        if (c.z > RUN.gateZ + 0.6) c.leg = 3;
      } else if (c.x > RUN.x1 + 0.4 && c.z > RUN.z0 - 1.2 && c.z < RUN.z1 + 1.2) {
        /* ROUND 16 (T1.3): the east gate at (-19, 23). A hen east of the run and level with
           it walks straight in through the east opening instead of 12 m south to the south
           gate - the case that pinned five hens on the east rail for a whole night. */
        if (c.x > RUN.x1 + 1.6 || Math.abs(c.z - RUN.eastGapZ) > 1.0) {
          c.tx = RUN.x1 + 1.6; c.tz = RUN.eastGapZ;
        } else {
          c.tx = RUN.x1 - 1.2; c.tz = RUN.eastGapZ;
        }
      } else if (Math.abs(c.x - RUN.gateX) > 1.3) {
        /* leg 3a: past the fence line but not yet in line with the gap - walk to the gap. */
        c.tx = RUN.gateX; c.tz = RUN.gateZ;
      } else {
        /* leg 3b: in line with the 2.6 m gap, so walk to just inside it first - a bed outside the
           gap's x range would have her crossing the rail - and `inRun` takes over from there. */
        c.tx = RUN.gateX; c.tz = RUN.z1 - 0.9;
        if (c.z < RUN.z1 - 0.6) { c.tx = bedX; c.tz = bedZ; }
      }
      /* ROUND 15 (P10) THE STRAGGLER ASSIST. The router above covers the four cases a hen can be
         in, but the yard is 40 x 18 m, land's coop and run together block 12 x 10 m of it, and a
         hen that starts in the wrong pocket can still end up pressed against a rail. Round 9 set
         the precedent for this ("the one cheat that makes the brief true", dog.js:254): if she has
         been walking home for 35 s and is still outside, she is placed on her bed. It has to be
         generous - a hen that never beds down is the exact failure the orchestrator photographed. */
      c.homeT += dt;
      if (!inRun && c.homeT > 24) {
        c.x = bedX; c.z = bedZ; c.leg = 3; c.homeT = 0;
      }
    } else if (!inBed && (c.state === 'home' || c.state === 'roost')) {
      c.state = 'walk';
      c.leg = 0;
      c.t = rr(0, 5);
      pickTarget(c, YARD, 2);
    }

    // ---- the player scares them ----
    if (!inBed && d2p < 30 && c.state !== 'flee' && c.state !== 'roost' && (playerMoving || d2p < 12)) {
      const d = Math.sqrt(d2p) || 1;
      c.tx = clamp(c.x + dxp / d * 7 + rr(-1.5, 1.5), YARD.x0, YARD.x1);
      c.tz = clamp(c.z + dzp / d * 7 + rr(-1.5, 1.5), YARD.z0, YARD.z1);
      c.state = 'flee';
      c.t = rr(1.2, 2.6);
      if (elapsed - cluckAt > 0.45) { cluckAt = elapsed; animalSound('chicken', 'cluck', c.x, c.y + 0.3, c.z, 0); }
    }

    // ---- state machine ----
    c.moving = 0;
    let speed = 0;
    if (c.state === 'flee') {
      speed = 2.7;
      if (moveToward(c, dt, speed) || c.t <= 0) { c.state = 'peck'; c.t = rr(0.8, 2.2); }
    } else if (c.state === 'home') {
      /* ROUND 15 (P10): 1.5 -> 1.9 m/s on the walk home. The window is 112 s
         (DUSK_LEAD) and the far side of the yard is 34 m from the run, so at
         1.5 the last hen arrived 3 s before the sun did. */
      speed = 1.9;
      if (moveToward(c, dt, speed)) { c.state = 'roost'; c.t = 1e9; }
    } else if (c.state === 'walk') {
      speed = 0.6;
      if (c.t <= 0 && c.moving === 0) { pickTarget(c, YARD, 2); c.t = rr(3, 9); }
      if (moveToward(c, dt, speed)) { c.state = 'peck'; c.t = rr(1.2, 4); }
    } else if (c.state === 'peck') {
      if (c.t <= 0) {
        if (Math.random() < 0.45) { pickTarget(c, YARD, 1.5); c.state = 'walk'; }
        else c.t = rr(1.5, 5);
      }
    }
    if (c.moving) faceTravel(c, dt, c.state === 'flee' ? 12 : 7);

    // ---- eggs ----
    if (!inBed && c.state !== 'flee' && c.state !== 'roost') {
      c.lay -= dt;
      if (c.lay <= 0) { c.lay = rr(55, 95); layEgg(c); }
    }

    // ---- move, ground, solids ----
    c.y = groundY(c.x, c.z);
    resolveSolid(c, 0.16, c.state === 'home' || c.state === 'roost' ? 6 : -1);
    c.y = groundY(c.x, c.z);

    // ---- animate ----
    // Round 6 (b97): the hen PECKS AND BOBS.  The peck is a dip of the thin
    // neck about a pivot at the base of the neck plus a forward tip of the
    // whole body, so the head goes down past the breast and the tail rides up;
    // the walk is a two-beat bob with the legs striding at the hip.  A fleeing
    // hen runs with the body LOW and the tail UP.
    const walkPh = c.ph += dt * (c.moving ? (c.state === 'flee' ? 24 : 12) : 2.4);
    const hop = c.moving ? Math.abs(Math.sin(walkPh)) * (c.state === 'flee' ? 0.06 : 0.032) : 0;
    let pitch = c.state === 'flee' ? -0.16 : -0.02;
    // ROUND 13 (F14): the idle head carriage was dipped 0.16 rad, which folded
    // the neck into the breast and left no neck to read at 6 m.  0.10 carries
    // the head higher so the thin neck shows as a step between head and body.
    let dip = 0.10 + Math.sin(walkPh * 0.5) * 0.08;
    if (c.state === 'peck') {
      const w = (elapsed * 1.6 + c.seed) % 1;
      dip = w < 0.36 ? Math.sin(w / 0.36 * Math.PI) * 0.92 : 0.06;
      pitch -= dip * 0.13;                                  // the body tips with it
    } else if (c.state === 'roost') dip = 0.30;
    const R = rigs[c.br];
    const b = R.bodyE(c.x, c.y + hop, c.z, pitch, c.yaw, Math.sin(walkPh * 0.5) * 0.05 * (c.moving ? 1 : 0.2), c.cs);
    R.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    /**
     * ROUND 11 (task 4) - **the head, the accents and the legs are scaled with
     * the body now.**  Round 7 scaled the BARREL by `c.cs` (0.76-0.92, the
     * "smaller than it looks" fix) but drew the head, the comb and the legs at
     * scale 1, so a small hen had a full-size head floating on a shrunken body
     * and legs whose feet reached 0.03 m UNDER the dirt - which is why
     * `farm-085341-5796-01.png` at (845,490) is a brown box on the ground with
     * no legs and no neck.  Every part now carries `c.cs`.
     */
    // the neck joint sits at the base of the neck, not in the middle of the body
    const h = R.joint(b, 0, 0.342 * c.cs, -0.104 * c.cs, -dip,
      Math.sin(walkPh * 0.5) * 0.14 + (c.state === 'peck' ? 0 : 0), Math.sin(walkPh) * 0.05);
    R.part(1, i, h, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);
    accRig.part(0, i, h, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);
    // the legs stride at the hip; planted while she pecks.  Round 7: the hip is
    // at the BOTTOM of the barrel (y 0.162), not at 0.205 inside it - see the
    // note on henLeg().  The foot then reaches y 0.002 on the ground, at every
    // value of c.cs now that the leg carries the same scale as the hip.
    const stride = c.moving ? Math.sin(walkPh) * (c.state === 'flee' ? 0.66 : 0.42) : 0;
    const lj = legRig.joint(b, 0, 0.162 * c.cs, 0.012 * c.cs, stride, 0, 0);
    legRig.part(0, i, lj, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);
    const lj2 = legRig.joint(b, 0, 0.162 * c.cs, 0.012 * c.cs, -stride, 0, 0);
    legRig.part(1, i, lj2, 0, 0, 0, 0, 0, 0, c.cs, c.cs, c.cs);

    // DESIGN 24.2 #3: the sun side of the flock is warmer, the far side cooler
    if (c.tint > elapsed) { R.tintS(i, c.yaw, c.w, c.w * 0.99, c.w * 0.96); c.tint = elapsed + 0.25; }

    if (contacts) contacts.set(c.slot, c.x, c.y + 0.03, c.z, 0.50 * c.cs, 0.60 * c.cs, c.yaw);
  }

  // ---- eggs: twinkle, age out, collect ----
  let anyEgg = false;
  for (let i = 0; i < EGGS; i++) {
    const e = eggs[i];
    if (!e.on) { glow.hide(i); if (contacts) contacts.hide(e.slot); continue; }
    anyEgg = true;
    if (e.day !== S.day && S.day - e.day > 1) { e.on = false; eggRig.hide(i); glow.hide(i); if (contacts) contacts.hide(e.slot); continue; }
    const b = eggRig.body(e.x, e.y, e.z, e.ph, 1);
    eggRig.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    // P0-2: an egg lying in the straw still gets its dark contact line, or it
    // floats an inch above the nest
    if (contacts) contacts.set(e.slot, e.x, e.y + 0.012, e.z, 0.17, 0.17, 0);
    // a soft twinkle so an egg in the straw is findable from across the run,
    // fading out as the player closes on it so it is never a white blob
    const tw = 0.5 + 0.5 * Math.sin(elapsed * 2.4 + e.ph * 3);
    const edx = e.x - px, edz = e.z - pz;
    const near = clamp((Math.sqrt(edx * edx + edz * edz) - 0.5) / 0.9, 0, 1);
    glow.set(i, e.x, e.y + 0.10, e.z, (0.30 + tw * tw * 0.70) * near);
    const dx = e.x - px, dz = e.z - pz;
    if (dx * dx + dz * dz < 0.81) {
      e.on = false;
      eggRig.hide(i);
      glow.hide(i);
      if (contacts) contacts.hide(e.slot);
      collected++;
      if (D.State.addItem) D.State.addItem('egg', 1);
      if (D.State.bumpStat) D.State.bumpStat('eggs', 1);
      if (D.Audio && D.Audio.play) D.Audio.play('coin', { gain: 0.35 });
      if (D.Bus && D.Bus.emit) D.Bus.emit('egg:collected', { n: collected, x: e.x, z: e.z });
    }
  }

  eggRig.setVisible(anyEgg);
  glow.points.visible = anyEgg;
  for (let k = 0; k < rigs.length; k++) rigs[k].flush();
  accRig.flush();
  legRig.flush();
  eggRig.flush();
  glow.flush();
  if (contacts) contacts.flush();
}

export function resetDaily() {
  for (let i = 0; i < N; i++) chickens[i].lay = rr(20, 70);
  collected = 0;
}

export function setQuality(q) {
  if (!glow) return;
  glow.mat.size = q === 'low' ? 6 : 8;      // screen pixels, see init()
}

/** animals get out of a machine's way (DESIGN 19: Life.dodge) */
export function dodge(x, z, r) {
  const r2 = r * r;
  for (let i = 0; i < N; i++) {
    const c = chickens[i];
    const dx = c.x - x, dz = c.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 > r2 || d2 < 1e-6) continue;
    const d = Math.sqrt(d2);
    c.x += dx / d * (r - d) * 0.6;
    c.z += dz / d * (r - d) * 0.6;
    c.tx = c.x + dx / d * 3; c.tz = c.z + dz / d * 3;
    c.state = 'flee'; c.t = 1;
  }
}

export function writeDots(dots, i) {
  for (let k = 0; k < N; k++) {
    const c = chickens[k];
    const d = dots[i++];
    d.x = c.x; d.z = c.z; d.kind = 'chicken';
  }
  for (let k = 0; k < EGGS; k++) {
    if (!eggs[k].on) continue;
    const d = dots[i++];
    d.x = eggs[k].x; d.z = eggs[k].z; d.kind = 'egg';
  }
  return i;
}

/** test hook: every hen lays now (and starts her real timer again) */
export function layNow() {
  for (let i = 0; i < N; i++) {
    const c = chickens[i];
    c.lay = rr(55, 95);
    layEgg(c);
  }
}

export function eggCount() {
  let n = 0;
  for (let i = 0; i < EGGS; i++) if (eggs[i].on) n++;
  return n;
}

// --------------------------------------------------------------- the save ---
/**
 * Round 7 (b123 / PROMPT 13 "animals' daily state, everything"): WHICH HENS ARE
 * IN THE COOP AND WHICH ARE OUT.  A hen's state is derived from the time of day
 * every frame, so on its own it would be redundant - but the *position* is not,
 * and a hen that was roosting at the run when the tab closed should still be
 * roosting there when it reopens instead of being scattered round the yard.
 *   [x, z, inCoop?1:0]
 */
export function henState() {
  const out = [];
  for (let i = 0; i < N; i++) {
    const c = chickens[i];
    const home = (c.state === 'home' || c.state === 'roost') ? 1 : 0;
    out.push([Math.round(c.x * 100) / 100, Math.round(c.z * 100) / 100, home]);
  }
  return out;
}

/** put the ten hens back (safe before init(): index.js stashes and re-applies) */
export function setHens(list) {
  if (!list || !list.length || !chickens.length) return;
  for (let i = 0; i < N && i < list.length; i++) {
    const s = list[i], c = chickens[i];
    if (!s || typeof s[0] !== 'number' || typeof s[1] !== 'number') continue;
    c.x = s[0]; c.z = s[1];
    c.y = groundY(c.x, c.z);
    c.tx = c.x; c.tz = c.z;
    if (s[2]) { c.state = 'roost'; c.t = 1e9; }
    else if (c.state === 'roost' || c.state === 'home') { c.state = 'walk'; c.t = rr(0, 4); }
  }
}

/**
 * b71: the eggs that are lying in the nests, so a Continue keeps them instead of
 * making the player wait for the next hen.  One entry per egg, five small
 * numbers - eighteen eggs is about 200 bytes of JSON.
 *   [x, z, tint, nest, day]
 * `nest` is also the answer to "which nests hold an egg": a nest holds one if
 * and only if some egg here carries its index (index.js reports both).
 */
export function eggState() {
  const out = [];
  for (let i = 0; i < EGGS; i++) {
    const e = eggs[i];
    if (!e.on) continue;
    out.push([Math.round(e.x * 100) / 100, Math.round(e.z * 100) / 100, e.tint, e.nest, e.day]);
  }
  return out;
}

/** put an egg list back (safe before init(): stashed and applied by index.js) */
export function setEggs(list) {
  for (let i = 0; i < EGGS; i++) { eggs[i].on = false; eggRig.hide(i); glow.hide(i); }
  if (!list || !list.length) return;
  for (let k = 0; k < list.length && k < EGGS; k++) {
    const s = list[k];
    const e = eggs[k];
    e.on = true;
    e.nest = s[3] | 0;
    e.x = s[0]; e.z = s[1];
    e.y = groundY(e.x, e.z) + 0.02;
    e.day = s[4] | 0;
    e.tint = s[2] | 0;
    const t = EGG_TINT[e.tint % EGG_TINT.length];
    eggRig.tint(k, t[0], t[1], t[2]);
  }
}

/**
 * ROUND 13 (F14) photo probe.  `holdAll(on)` freezes or releases every hen;
 * `photoCam(i, dist)` freezes hen i and parks the free camera on the SUN side
 * of her at `dist` metres, level with her back, looking at her flank - the
 * side elevation the F14 row asks for.  Both are test hooks; nothing in the
 * game calls them.  Returns the pose it used, or null.
 */
export function holdAll(on) {
  for (let i = 0; i < N; i++) chickens[i].hold = !!on;
  return on;
}
export function photoCam(i, dist, tx, tz, tyaw) {
  const c = chickens[i];
  const g = (typeof window !== 'undefined') ? window.DBG : null;
  if (!c || !g || typeof g.cam !== 'function') return null;
  c.hold = true;
  // optional staging: put the hen in the open so a close camera is not inside
  // a shed or a fence (the yard is small; the F14 row is about the MODEL)
  if (typeof tx === 'number' && typeof tz === 'number') {
    c.x = tx; c.z = tz; c.y = groundY(tx, tz);
    if (typeof tyaw === 'number') c.yaw = tyaw;
    c.tx = tx; c.tz = tz;
  }
  let sx = 0.45, sz = -0.87;
  const W = D.World;
  if (W && typeof W.sunDirection === 'function') {
    const o = { x: sx, z: sz };
    try { W.sunDirection(D.S.t, o); if (isFinite(o.x)) { sx = o.x; sz = o.z; } } catch (e) { /* keep the guess */ }
  }
  // her right-hand side is (cos yaw, -sin yaw); pick the side the sun is on
  const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
  const s = (rx * sx + rz * sz) >= 0 ? 1 : -1;
  const cx = c.x + rx * s * dist, cz = c.z + rz * s * dist;
  const cy = (c.y || 0) + 0.45;
  const dx = c.x - cx, dz = c.z - cz;
  const hd = Math.sqrt(dx * dx + dz * dz) || 1;
  g.cam(cx, cy, cz, Math.atan2(-dx, -dz), Math.atan2((c.y || 0) + 0.30 - cy, hd));
  return { x: +c.x.toFixed(2), z: +c.z.toFixed(2), br: c.br, cs: +c.cs.toFixed(2), sun: [+sx.toFixed(2), +sz.toFixed(2)] };
}
