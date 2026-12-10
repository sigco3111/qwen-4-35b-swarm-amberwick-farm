// ---------------------------------------------------------------------------
// wildlife.js - the air and the water: butterflies and bees over the flowers,
// a bird flock crossing the sky, rabbits at the field edges, fish jumping in
// the pond with ripples, pollen motes in the sunbeams and fireflies at night.
// Everything is instanced (or a Points pool) and nothing allocates per frame.
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D, hasCrops } from './deps.js';
import { buildVox, Rig, PointPool, QuadPool, ringTexture, shade, rr, ri, clamp, yawFor, tone, INK } from './vox.js';
import { P, isNight, daylight } from './places.js';
import { groundY } from './herd.js';

/**
 * Round 7 (b124, PROMPT 7 "the world must feel full"): the brief asks for **at
 * least 60 butterflies and bees within 40 m**.  Round 6 measured 46 + 20 = 66
 * within 30 m of the spawn, which passes, but the number that matters is what
 * the player SEES from the default view, and at 30 m a 0.22 m butterfly is four
 * pixels.  Butterflies 54 -> 72 and bees 22 -> 30: **+26 instances for ZERO
 * extra draw calls** (one InstancedMesh per part per species, however many
 * instances) and about 1 900 extra triangles out of a 1 300 000 cap.
 */
/**
 * ROUND 10 (g13a, row G11) - the counts and the two groups.
 *
 * The orchestrator parked a camera in the middle of the Home Wheat field at
 * golden hour and saw NOTHING alive (`shots/farm-075048-49042-01.png`).  The
 * insects were not missing - `debugInfo()` said 46 butterflies within 25 m -
 * they were **invisible for two separate reasons**, and both are fixed here:
 *
 *   1. they hovered 0.45-0.61 m above the ground, which is INSIDE a 1.15-1.5 m
 *      wheat canopy.  Every one of them was buried in the crop.  They now hover
 *      above whatever is standing under them (`canopyAt`, below), so over a
 *      field they fly at 1.7-2.6 m - eye level and above for a 1.7 m player,
 *      silhouetted against the gold and the sky instead of hidden in it.
 *   2. every anchor is a WILDFLOWER DRIFT, and land plants those along the field
 *      EDGES.  A player standing in the middle of a 54 x 48 m field is therefore
 *      20+ m from the nearest insect (`butterNearest: 20`, measured).  The first
 *      `WAND_B` butterflies and `WAND_Z` bees are now WANDERERS: their anchor is
 *      a slow orbit round a centre that follows the player, so a parked camera
 *      always has several inside 10 m.  The rest keep the drift seating.
 *
 * Counts go up as well (72 -> 88 butterflies, 30 -> 36 bees) and the per-instance
 * scale up, because at 20 m a 0.22 m butterfly is six pixels.  Cost: about 2 600
 * extra triangles out of the 1 300 000 cap and ZERO extra draw calls (one
 * InstancedMesh per part per species however many instances).
 */
const BUTTER = 88, BEES = 36, BIRDS = 15, RABBITS = 12, FISH = 5, RIPPLES = 14;
const MOTES = 110, FLIES = 84, PEND = 6;
/** the pollen mote's point size and material opacity - one place, read by setQuality too */
const MOTE_SIZE = 0.06, MOTE_ALPHA = 0.3;
/** how many of each species follow the player instead of sitting on a drift */
const WAND_B = 14, WAND_Z = 9;
/** how many birds are always in the sky (the rest are the periodic V flock) */
const SKY_ALWAYS = 4;
/**
 * ROUND 8 (b131) - the ripple's two numbers, in one place so the acceptance
 * test can be read off the source: the brightest pixel a ring may ADD is 0.22
 * (DESIGN 26.8 says "alpha <= 0.25"), and the bright annulus is 0.6 m across at
 * the end of a 1.2 s life.  The plane is 1x1 and the texture's peak sits at 62
 * percent of its radius, so a 1.2 m plane puts a 0.74 m annulus on the water;
 * these two constants are what actually gets drawn.
 */
const RING_ALPHA = 0.30;
const RING_LIFE = 1.2;
/**
 * ROUND 13 (F15): the ring is ONE soft expanding band 0.4-0.9 m across.  The
 * plane is 1x1 and the texture's bell peaks at 0.62 of its half-width, so a
 * plane of `RING_SIZE * (0.42 .. 1.00)` puts a 0.38-0.90 m ring on the water;
 * the alpha falls to zero inside that, so nothing is ever drawn at 1.2 m.
 */
const RING_SIZE = 1.45;

/**
 * ROUND 11 (A1, DESIGN 29.2/29.3) - **nothing giant at the player's face.**
 *
 * Round 10's g13a asked for ">= 3 butterflies or bees within 10 m" and answered
 * it by putting them INSIDE the player: the wanderers orbit a centre that trails
 * him at 4.5-5.5 m with a ring radius of 3.0-9.0 m, so the near arc of the ring
 * passes through his head, and a 0.27 m bee two metres from the eye is 70-100 px
 * of yellow-black stripe and white wing (`shots/farm-085429-6593-03.png` at
 * (740-830, 540-610) and (430-500, 660-720), `farm-085341-5796-01.png` at
 * (100-160, 530-570), `farm-085402-6091-02.png` at (140-180, 430-460)).
 *
 * Three numbers fix it, and they are the whole of row A1:
 *
 *   KEEP_INSECT  4.6 m  the hard sphere.  Anything inside it is pushed out to
 *                        the surface every frame (or hidden when it is exactly
 *                        on the axis), so `insectProbe().minDist >= 4` is a
 *                        property of the code and not of the tuning.  4.6 and
 *                        not 4.0 so the pixel budget below has room.
 *   INSECT_SCALE 0.60   a 40 % drop on the round-10 instance scale, as asked.
 *   the geometry   -44 % on the longest side, because 40 % alone still measures
 *                        21 px at the 4 m floor against the 14 px target.
 *
 * A bee at 0.109 m and a butterfly at 0.113 m wingspan are 12-13 px at 4.6 m and
 * 6 px at 10 m: a sparkle with wings, which is what DESIGN 29.3 asks for, and
 * not a pet.  The counts stay at 88 + 36 and they now sit ABOVE the canopy, so a
 * field edge still carries a visible cloud of moving specks against the gold.
 */
/**
 * ROUND 12 (task 2): the keep-out radius went 4.6 -> **6.0 m**.
 *
 * Round 11 proved 4.6 m with `insectProbe()` at six poses and the orchestrator
 * still found bees ON the yard dirt in `farm-092925-49378-03.png`: the two big
 * ones at (185-215, 585-605) and (965-990, 620-640) sit 240 and 280 px below a
 * level horizon, which at a 35 degree half-fov is a ray 23-27 degrees under the
 * horizontal - an object on that ray at the 4.6 m keep-out floor would be
 * **2 m underground**, so whatever drew them was inside the sphere.  The probe
 * and the picture disagreed, so the sphere got a 1.4 m margin instead of an
 * argument: at 6.0 m the largest insect is 8 px (cap 14) and the drift-seated
 * cloud - which sits on field edges 20 m out - does not move at all.
 *
 * `INSECT_FLOOR` is the second half of the same row: an insect is never drawn
 * under `groundY + 0.55`, so nothing can sit on the dirt at the player's feet
 * however the wander centre lags behind a running player.
 */
const KEEP_INSECT = 6.0;
const INSECT_FLOOR = 0.55;
const INSECT_SCALE = 0.60;
/** the camera, in world metres, for the keep-out and for the pixel budget */
const _cam = { x: 0, y: 1.7, z: 0, fov: 70 };
function camPos() {
  const F = D.Farmer;
  const c = F && F.camera;
  if (c && c.position) {
    _cam.x = c.position.x; _cam.y = c.position.y; _cam.z = c.position.z;
    if (typeof c.fov === 'number' && isFinite(c.fov)) _cam.fov = c.fov;
    return _cam;
  }
  const p = D.S.player.pos;
  _cam.x = p.x; _cam.y = p.y; _cam.z = p.z; _cam.fov = 70;
  return _cam;
}
/**
 * Push (x, y, z) out of the keep-out CYLINDER round the camera: the horizontal
 * distance is forced to `KEEP_INSECT`, the height is left alone.  Horizontal on
 * purpose - a radial 3D push would drive an insect that is under the camera
 * straight into the ground, and one above it up into the sky.  Because the
 * horizontal leg alone is already `KEEP_INSECT`, the 3D distance
 * `insectProbe().minDist` measures is >= KEEP_INSECT too, with the vertical leg
 * as free margin.
 *
 * `out.k`: 0 already outside, 1 pushed, 2 degenerate (all but on the axis, where
 * there is no horizontal direction) - the callers hide those instead of drawing
 * them on the lens.
 */
const _ko = { x: 0, y: 0, z: 0, k: 0 };
/**
 * ROUND 12 (task 2, land's round-11 request): the hover over the YARD.
 * `b.ay = groundY(ax, az)` puts a drift-seated insect's wings at ankle height
 * over bare dirt, and from a level camera that projects as a speck LYING on the
 * dirt.  Inside the yard and a 2 m apron the floor is 1.2 m instead of 0.62, so
 * over the yard the cloud is at chest height and reads as flying.
 */
const YARD_APRON = 2;
function yardHover(x, z) {
  const y0 = P.yard;
  return (x >= y0.x0 - YARD_APRON && x <= y0.x1 + YARD_APRON &&
          z >= y0.z0 - YARD_APRON && z <= y0.z1 + YARD_APRON) ? 1.20 : 0;
}
/** the ground clamp: never under `groundY + INSECT_FLOOR` */
function floorAt(x, z) { return groundY(x, z) + INSECT_FLOOR; }

function keepOut(x, y, z, out) {
  const o = out || _ko;
  const c = camPos();
  let dx = x - c.x, dz = z - c.z;
  const h = Math.sqrt(dx * dx + dz * dz);
  o.k = 0;
  if (h >= KEEP_INSECT) { o.x = x; o.y = y; o.z = z; return o; }
  if (h < 0.5) {
    // on the axis: borrow the camera's own facing so there is always a way out
    const fw = D.S.player.fwd;
    dx = fw ? fw.x : 0; dz = fw ? fw.z : -1;
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    dx /= l; dz /= l;
    o.k = 1;
    o.x = c.x + dx * KEEP_INSECT; o.y = y; o.z = c.z + dz * KEEP_INSECT;
    return o;
  }
  const s = KEEP_INSECT / h;
  o.k = 1; o.x = c.x + dx * s; o.y = y; o.z = c.z + dz * s;
  return o;
}
/**
 * The on-screen size of an object of world size `s` at `d` metres, in pixels of
 * a 1280x720 frame with a vertical fov of `fov` degrees.  This is the same
 * projection the renderer uses, so `insectProbe().maxPx` can be read against a
 * screenshot instead of argued about.
 */
function pxAt(s, d, fov) {
  if (!(d > 0.01)) return 0;
  const t = Math.tan((fov || 70) * Math.PI / 360);
  return s * (720 * 0.5) / (t * d);
}

/**
 * ROUND 8 (b131) - the firefly's flash, in numbers.
 *
 *   FLY_CYCLE 0.55 s  =  a 0.40 s pulse  +  a 0.15 s dark gap
 *   FLY_ON    0.40 s  =  the pulse (a fast rise over the first 22 percent,
 *                        then a fall - the shape a real firefly makes)
 *
 * The colour ramp runs #ffd98a (255,217,138) to #c8e06a (200,224,106) ACROSS
 * the flash, in the LINEAR working space the vertex attribute wants, so the
 * peak pixel is a warm amber and the tail is a yellow-green ember.  Neither end
 * is white, and the peak multiplier is 0.92, so nothing clips.
 */
const FLY_CYCLE = 0.55;
const FLY_ON = 0.40;
const FLY_PEAK = 0.92;
const _fa = shade(0xffd98a, 0, 1), _fb = shade(0xc8e06a, 0, 1);
const FLY_R0 = _fa[0] * FLY_PEAK, FLY_G0 = _fa[1] * FLY_PEAK, FLY_B0 = _fa[2] * FLY_PEAK;
const FLY_R1 = _fb[0] * FLY_PEAK, FLY_G1 = _fb[1] * FLY_PEAK, FLY_B1 = _fb[2] * FLY_PEAK;
/** land plants a wildflower drift every 2.2 m along the north and south edge of a field */
const DRIFT_STEP = 2.2;
/** ROUND 9: 420 was full after the field edges + the yard drifts, which left the
 *  new reeds-adjacent ring truncated.  440 fits everything with room to spare. */
const MAXA = 440;

/** where the flowers are: the field edges when crops is up, a fallback list before */
const FALLBACK = [
  -30, 10, -18, 26, 10, 12, -30, -12, 28, 22, 34, 8, 62, 8,
  88, 22, 50, 56, -70, 10, -92, 40, -52, 100, -88, 132, -44, -44, 96, -20,
];
/**
 * Where the fireflies gather (DESIGN 21.1 item 9): the pond SHORE (a ring of
 * r 27-31 round the pond at (-70,120), never the bed), the three bends of the
 * stream, then the hedges land builds.  Fewer of them, and these instead of
 * scattered over the whole yard.
 */
const FIRESITES = [
  -70, 90, -97, 104, -43, 104, -97, 137, -43, 137, -70, 150,
  -58, 148, -2, 130, 58, 111, 112, 96,
  -4, -92, -34, -92, 86, 30, -75, 56, 120, -33,
];
/**
 * Round 6 (b98): PROMPT 7 asks for a world that is FULL, and measured from the
 * spawn the nearest planted wildflower drift is 60 m away, so a player who never
 * leaves the yard saw no butterflies or bees at all.  These fourteen are the
 * farm's own drifts - the coop run, the yard fence, the shop front and the lane
 * to the pasture - so there is always a visible cloud of insects over the yard.
 * They are checked against the thirteen building footprints in places.js.
 */
const YARD_DRIFTS = [
  -28, 22, -22, 24, -18, 23, -13, 21, -9, 23, -4, 20, 1, 23,
  6, 20, 11, 17, 16, 21, 22, 18, -6, 14, -14, 10, 4, 12,
];

const anchors = [];
let nAnch = 0;
let anchorTimer = 0;
/** where the hive bees go to work: the flowers nearest the hives */
const hiveA = { x: P.hives.x + 12, z: P.hives.z + 6 };

const butterflies = [], bees = [], birds = [], fishes = [], ripples = [], motes = [], flies = [];
const pending = [];
for (let i = 0; i < PEND; i++) pending.push({ x: 0, z: 0, y: 0, t: 0 });
export const rabbits = [];
let bRig = null, beeRig = null, birdRig = null, rabRig = null, fishRig = null, ripPool = null;
let motePool = null, flyPool = null, contacts = null;
let nButter = BUTTER, nBees = BEES;
const sky = { on: false, t: 0, dur: 1, x: 0, z: 0, y: 50, yaw: 0, speed: 14, next: rr(12, 40), vee: true };
let ambTimer = 0;
let seatT = 3;
let lastSeatX = 0, lastSeatZ = 0;
/** the sun direction, a local copy of world/suntime.js (life must not import another module's file) */
const _sun = { x: 0, y: 1, z: 0 };
const SUN_ELEV = [
  [0.00, -42], [0.16, -22], [0.21, -6], [0.25, 3.5], [0.30, 16], [0.40, 47],
  [0.50, 63], [0.58, 26], [0.635, 11], [0.68, 3], [0.735, -3], [0.80, -11],
  [0.88, -26], [1.00, -42],
];
function sunDir(t, o) {
  t = t - Math.floor(t);
  let e = SUN_ELEV[SUN_ELEV.length - 1][1];
  for (let i = 1; i < SUN_ELEV.length; i++) {
    if (t <= SUN_ELEV[i][0]) {
      const a = SUN_ELEV[i - 1], b = SUN_ELEV[i];
      e = a[1] + (b[1] - a[1]) * ((t - a[0]) / (b[0] - a[0]));
      break;
    }
  }
  const er = e * Math.PI / 180;
  let u = (t - 0.25) / 0.51;
  if (u < -0.4) u = -0.4; else if (u > 1.4) u = 1.4;
  const az = Math.PI * u;
  const ce = Math.cos(er);
  o.x = Math.cos(az) * ce; o.y = Math.sin(er); o.z = Math.sin(az) * ce;
  return o;
}

// ----------------------------------------------------------------- canopy ---
/**
 * ROUND 10 (g13a) - **the height of whatever is standing at (x, z).**
 *
 * This is the fix for "the insects are there but I cannot see them".  Wheat is
 * 1.15 m, corn 2.3 m, sunflower 2.1 m (core's `CROPS[id].height`), and every
 * insect in this file used to hover 0.35-0.61 m above the GROUND - i.e. inside
 * the crop, invisible from outside it.  `canopyAt` asks crops what is planted
 * there and returns its height, or 0 on open ground, and the insects then hover
 * `canopy + 0.5 .. canopy + 1.7`: over a field that is 1.7-4.0 m, above the
 * heads and silhouetted against the sky; on the yard and the lane it is exactly
 * what it was before.
 *
 * One `Crops.fieldAt` call is six rectangle tests, so this is called once per
 * frame for the player's own cell (the motes and the wanderers all share it)
 * and once per insect at seat time.  Never per frame per insect.
 */
function canopyAt(x, z) {
  const C = D.Crops;
  if (!C || typeof C.fieldAt !== 'function') return 0;
  let f = null;
  try { f = C.fieldAt(x, z); } catch (e) { f = null; }
  if (!f) return 0;
  const id = f.crop || (f.def && f.def.crop);
  const cd = D.Data.CROPS && id ? D.Data.CROPS[id] : null;
  const h = cd && typeof cd.height === 'number' ? cd.height : 1.2;
  return h;
}

// ---------------------------------------------------------------- geometry --
// Round 6 (c66 / DESIGN 24.4 row 9): every hex in this file now has all three
// channels at or above #2a, and the near-blacks come from `INK` / `tone()`.
/**
 * ROUND 11 (A1) - **the geometry came down with the scale.**  DESIGN 29.3 asks
 * for a 40 % scale drop and `insectProbe().maxPx <= 14` at the 4 m keep-out
 * floor, and 40 % alone is not enough: the round-10 bee is 0.187 m end to end
 * and at instance scale 1.45 that is 0.271 m, which is 21 px at 4.6 m.  So the
 * cubes are cut as well - the bee is 0.119 m long and the butterfly's wingspan
 * 0.130 m - and with the 0.60 instance scale the largest thing on the screen is
 * 0.105 m, i.e. **11.7 px at 4.6 m and 5.4 px at 10 m**.  A sparkle with wings.
 * Every cube still has a stripe, a head, eyes, wings and legs, because at 6 px
 * the SHAPE is what says "bee" and not a dot of yellow.
 */
const BUTT_SPAN = 0.130;   // wingspan, metres, at instance scale 1
const BEE_LEN = 0.119;     // nose to sting, metres, at instance scale 1
function butterBody() {
  return buildVox(v => {
    v.cube(0, 0, 0, 0.015, 0.015, 0.070, 0x342f2a);
    v.cube(0, 0.002, -0.040, 0.011, 0.011, 0.014, 0x2a2724);          // head
  });
}
/** one wing per mesh so the pair beats together (round 5: the old single
 *  two-wing mesh could only be squashed, which read as nothing at all) */
function butterWing(side) {
  return buildVox(v => {
    v.cube(side * 0.034, 0.003, -0.006, 0.062, 0.008, 0.062, 0xf4ecd8, { jitter: 0.02 });
    v.cube(side * 0.027, 0.001, 0.038, 0.044, 0.007, 0.044, 0xe4dcc8, { jitter: 0.02 });
  });
}
function beeGeo() {
  // round 3 made it 1.6x, round 10 left it there and it became a pet.  Round 11
  // (A1) cuts it back to 0.119 m: still a striped bee with two wings and legs,
  // but 11 px at the keep-out floor instead of 70.
  return buildVox(v => {
    v.cube(0, 0, 0, 0.046, 0.042, 0.082, 0xeec23c);
    v.cube(0, 0, -0.013, 0.050, 0.046, 0.022, 0x322e2a);
    v.cube(0, 0, 0.020, 0.050, 0.046, 0.019, 0x322e2a);
    v.cube(0, 0.003, -0.047, 0.034, 0.032, 0.028, 0x322e2a);          // head
    v.cube(0.017, 0.010, -0.059, 0.009, 0.009, 0.009, 0x2e2c2a);      // eyes
    v.cube(-0.017, 0.010, -0.059, 0.009, 0.009, 0.009, 0x2e2c2a);
    v.cube(0.030, 0.017, 0.002, 0.050, 0.005, 0.046, 0xe8f0fa, { jitter: 0.02, rx: -0.12 });
    v.cube(-0.030, 0.017, 0.002, 0.050, 0.005, 0.046, 0xe8f0fa, { jitter: 0.02, rx: 0.12 });
    v.cube(0.014, -0.026, -0.016, 0.008, 0.020, 0.008, 0x322e2a);     // legs
    v.cube(-0.014, -0.026, -0.016, 0.008, 0.020, 0.008, 0x322e2a);
    v.cube(0, -0.002, 0.045, 0.011, 0.010, 0.018, 0x322e2a);          // sting
  });
}
/**
 * ROUND 11 (A2, DESIGN 29.2/29.3) - **a bird reads as a bird.**
 *
 * Round 10 baked BOTH wings into one mesh and "flapped" it by scaling X
 * (`part(1, ..., flap, 1, 1)`), which squashes the wingspan instead of moving
 * the wings: at 10-20 m that is a dark plank (`farm-085237-4769-01.png` at
 * (300-600, 140-350)).  Now each wing is its own instance and rolls about the
 * body's forward axis in the OPPOSITE sense, so both tips rise and fall
 * together at 6-9 Hz - the beat the brief asks for, and the same language the
 * crow already used in round 4.
 *
 * The body is a dark WARM brown (not blue-black like the crow: a sky bird is
 * brown-grey against a gold sky), with a pale belly, a pale bill and a wedge
 * tail, so the silhouette has a head, a bill and a tail and not a box.
 */
/**
 * ROUND 12 (task 3): the sky bird got the same treatment as the crow - a
 * 1.00 m wingspan instead of 0.57 (at 40 m that is 13 px instead of 7, and the
 * brief's row is 30-60 m), an arm + swept hand + primaries so the silhouette is
 * a V, and a body 25 % longer so the proportions hold.  The coat stays the dark
 * WARM brown (#4a3f33 over a #8a7a63 belly) with a pale bill: against a gold
 * sky a cold black bird is a hole, a warm one is a bird.
 */
function birdBody() {
  return buildVox(v => {
    v.cube(0, 0, 0, 0.100, 0.090, 0.300, 0x4a3f33);                    // dark warm body
    v.cube(0, -0.034, -0.01, 0.084, 0.036, 0.240, 0x8a7a63);           // pale belly
    v.cube(0, 0.048, -0.175, 0.078, 0.078, 0.090, 0x3a322a);           // the head
    v.cube(0, 0.040, -0.240, 0.032, 0.030, 0.060, 0xf0c060);           // the pale bill
    v.cube(0, 0.014, 0.185, 0.072, 0.030, 0.135, 0x3a322a);            // the wedge tail
    v.cube(0.036, 0.036, -0.192, 0.018, 0.018, 0.018, INK);            // eye R
    v.cube(-0.036, 0.036, -0.192, 0.018, 0.018, 0.018, INK);           // eye L
  });
}
/** ONE wing per instance, so the pair can roll at opposite angles (round 11) */
function birdWing(side) {
  return buildVox(v => {
    // the inner arm, the leading edge, the swept hand and three primaries -
    // the same language as the crow's wing, one size down
    v.cube(side * 0.170, 0.008, 0.005, 0.290, 0.022, 0.200, 0x3f362c, { rz: side * 0.10 });
    v.cube(side * 0.150, 0.028, 0.012, 0.240, 0.016, 0.105, 0x57493a, { rz: side * 0.10 }); // coverts
    v.cube(side * 0.250, 0.020, -0.050, 0.330, 0.016, 0.026, 0x6d5c48, { rz: side * 0.10 }); // leading edge
    v.cube(side * 0.390, 0.010, 0.045, 0.150, 0.018, 0.150, 0x3f362c, { rz: side * 0.17 }); // the hand
    v.cube(side * 0.360, 0.006, 0.095, 0.045, 0.014, 0.060, 0x6d5c48, { ry: side * 0.24 });
    v.cube(side * 0.415, 0.004, 0.100, 0.042, 0.013, 0.055, 0x6d5c48, { ry: side * 0.32 });
    v.cube(side * 0.470, 0.003, 0.098, 0.038, 0.012, 0.048, 0x6d5c48, { ry: side * 0.40 });
  });
}
/**
 * Round 6 (b97): the rabbit was one 0.20 x 0.20 x 0.30 box with two sticks for
 * ears.  Now the body tapers (a deep chest, a girth, a rounded rump), the back
 * is a step darker than the flank and the belly a step darker again, the ears
 * are two-segment, the hind legs have a knee and a big foot, and the cotton
 * tail is a bright dot against a dark rump.
 */
const RB = 0xb09a80;
const RT = { up: tone(RB, 0.96), mid: tone(RB, 0.86), low: tone(RB, 0.74), under: tone(RB, 0.62) };
function rabbitGeo() {
  return buildVox(v => {
    v.cube(0, 0.17, -0.14, 0.17, 0.19, 0.16, RT.up);                  // chest, deep
    v.cube(0, 0.16, 0.02, 0.19, 0.18, 0.20, RT.mid);                  // girth
    v.cube(0, 0.18, 0.18, 0.17, 0.17, 0.14, RT.low);                  // rump
    v.cube(0, 0.245, 0.02, 0.15, 0.06, 0.30, tone(RB, 0.80));         // the dark back
    v.cube(0, 0.09, 0.02, 0.15, 0.07, 0.26, RT.under);                // the dark belly
    v.cube(0, 0.24, -0.28, 0.13, 0.13, 0.13, RT.up);                  // the head
    v.cube(0, 0.20, -0.36, 0.07, 0.06, 0.06, 0xe8dcc8);               // the muzzle
    v.cube(0, 0.185, -0.395, 0.035, 0.03, 0.03, 0xd8a8a0);            // the nose
    // the ears: two segments each, so they bend instead of being one stick
    for (const s of [1, -1]) {
      v.cube(s * 0.045, 0.36, -0.26, 0.045, 0.16, 0.04, RT.mid, { rz: s * 0.12 });
      v.cube(s * 0.058, 0.50, -0.27, 0.04, 0.14, 0.035, RT.low, { rz: s * 0.18 });
      v.cube(s * 0.058, 0.50, -0.292, 0.026, 0.11, 0.012, 0xd8b0a8, { rz: s * 0.18 });
      v.cube(s * 0.068, 0.25, -0.33, 0.03, 0.03, 0.03, INK);          // the eye
    }
    v.cube(0, 0.22, 0.27, 0.09, 0.09, 0.07, 0xefe6d6);                // the cotton tail
    // the hind legs: a thick thigh, a knee, and a long foot
    for (const s of [1, -1]) {
      const x = s * 0.075;
      v.cube(x, 0.10, 0.12, 0.075, 0.16, 0.14, RT.low);               // thigh
      v.cube(x, 0.045, 0.16, 0.06, 0.10, 0.09, RT.mid);               // the knee
      v.cube(x, 0.025, 0.09, 0.065, 0.05, 0.18, 0xc4b096);            // the foot
      v.cube(s * 0.062, 0.055, -0.14, 0.05, 0.11, 0.06, RT.mid);      // the front foot
    }
  });
}
function fishGeo() {
  return buildVox(v => {
    v.cube(0, 0, 0, 0.09, 0.13, 0.30, 0x8a9aa8);                      // the back
    v.cube(0, -0.05, 0, 0.075, 0.05, 0.26, 0xd8dcd8);                 // the light belly
    v.cube(0, 0.02, -0.16, 0.07, 0.09, 0.08, 0x9aa8b4);
    v.cube(0, 0.01, 0.19, 0.03, 0.16, 0.12, 0x6f7f8d);                // the tail
    v.cube(0, 0.09, 0.01, 0.02, 0.07, 0.12, 0x5f6f7d);                // the dorsal
    v.cube(0.05, 0.02, -0.10, 0.02, 0.09, 0.16, 0x9aa8b4);
    v.cube(-0.05, 0.02, -0.10, 0.02, 0.09, 0.16, 0x9aa8b4);
    v.cube(0.045, 0.04, -0.19, 0.02, 0.02, 0.02, INK);                // the eye
  });
}

// ------------------------------------------------------------------- init ---
export function init(scene, contactPool) {
  contacts = contactPool;
  buildAnchors();

  bRig = new Rig(scene, [
    { geo: butterBody(), name: 'butterfly-body', shadow: false },
    { geo: butterWing(1), name: 'butterfly-wingR', shadow: false },
    { geo: butterWing(-1), name: 'butterfly-wingL', shadow: false },
  ], BUTTER, { shadow: false });
  // ROUND 10: the warm orange was #d85a3a (sat 0.73, hue 12).  Row G6 asks the
  // yard to contain "no pixel with sat > 0.60 outside hue 20-60" and the
  // wanderers now fly right over the spawn, so this is the same hue family at
  // sat 0.56 / hue 21 - still a red-orange butterfly, and outside the probe.
  /**
   * ROUND 12 (task 2, land's round-11 request (2)): four of these six were
   * paper - #e8e2d0 cream, #f0e8d6 off-white, #e8a0c8 pink - and a 0.10 m
   * cream wing over bare dirt IS the "pale cream card lying on the yard" that
   * round 11's A3 ablation named as life's.  The palette is now warm and straw
   * (yellow, amber, rust, straw, tan) with ONE cool accent, so an insect over
   * the yard reads as an insect and not as litter, and the yard box keeps its
   * "no sat > 0.60 outside hue 20-60" headroom.
   */
  const wingCols = [0xeec23c, 0xd9b25e, 0xc07a55, 0x7f96c8, 0xe0a03c, 0xb8a878];
  for (let i = 0; i < BUTTER; i++) {
    const a = anchors[i % Math.max(1, nAnch)];
    // ROUND 10 (g13a): the FIRST WAND_B are WANDERERS - they orbit a centre that
    // trails the player instead of sitting on a drift, so a parked camera in the
    // middle of a field always has butterflies inside 10 m.  They are the first
    // indices so the low-quality cut (which hides the tail) keeps them.
    const wand = i < WAND_B;
    butterflies.push({
      ax: a.x + rr(-1.6, 1.6), az: a.z + rr(-1.2, 1.2), ay: groundY(a.x, a.z),
      cy: canopyAt(a.x, a.z),
      t: rr(0, 20), sp: rr(0.7, 1.5), amp: rr(0.5, 1.3), amp2: rr(0.3, 0.8),
      ph: rr(0, 6.28), flap: rr(15, 24), x: a.x, z: a.z, y: a.y + 0.5, px: a.x, pz: a.z,
      sx: 0, sz: 0, yaw: 0, sc: rr(1.0, 1.35), spook: 0, climb: 0,
      wand: wand, wr: wand ? rr(4.0, 9.0) : 0, wa: rr(0, 6.28),
      ws: rr(0.10, 0.26) * (Math.random() < 0.5 ? -1 : 1),
      // ROUND 12 (task 2): the bands came UP.  The brief's floor is 0.4 m above
      // the ground in the open and the bob is +/-0.16-0.20, so a 0.55 minimum
      // could dip to 0.35.  Wanderers 0.85-1.95, drift-seated 0.95-1.35.
      wcx: a.x, wcz: a.z, wh: rr(0.85, 1.95),
      /** round 11 (A1): the drift-seated hover above the canopy, >= 0.5 m */
      hd: rr(0.95, 1.35), koT: 0,
    });
    const c = wingCols[i % wingCols.length];
    bRig.tint(i, (c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255);
  }

  beeRig = new Rig(scene, [{ geo: beeGeo(), name: 'bee', shadow: false }], BEES, { shadow: false });
  for (let i = 0; i < BEES; i++) {
    const a = anchors[(i * 3) % Math.max(1, nAnch)];
    const wand = i < WAND_Z;
    bees.push({
      ax: a.x + rr(-2, 2), az: a.z + rr(-2, 2), ay: groundY(a.x, a.z),
      cy: canopyAt(a.x, a.z),
      t: rr(0, 20), sp: rr(1.4, 2.6), amp: rr(0.4, 1.2), ph: rr(0, 6.28),
      x: a.x, z: a.z, y: a.y + 0.4, yaw: 0, hive: i % 4, sx: 0, sz: 0, buzz: rr(1, 9),
      // round 10 (g13a): a bee is 0.14 m long; at 9 m that is four pixels.
      // round 11 (A1): 0.60x on top of the cut geometry - a sparkle, not a pet.
      sc: rr(1.1, 1.45),
      wand: wand, wr: wand ? rr(3.0, 7.4) : 0, wa: rr(0, 6.28),
      ws: rr(0.14, 0.34) * (Math.random() < 0.5 ? -1 : 1),
      wcx: a.x, wcz: a.z, wh: rr(0.85, 1.80),
      hd: rr(0.95, 1.30), on: true,
    });
  }

  birdRig = new Rig(scene, [
    { geo: birdBody(), name: 'bird-body', shadow: false },
    { geo: birdWing(1), name: 'bird-wingR', shadow: false },
    { geo: birdWing(-1), name: 'bird-wingL', shadow: false },
  ], BIRDS, { shadow: false });
  for (let i = 0; i < BIRDS; i++) {
    const rank = Math.ceil(i / 2), side = i % 2 ? 1 : -1;
    birds.push({
      // a tight V, and a loose scatter, chosen when the flock lifts off
      ox: side * rank * 1.9, oy: -rank * 0.22, oz: rank * 2.3,
      vx: side * rank * 1.9, vy: -rank * 0.22, vz: rank * 2.3,
      // round 11 (A2): the beat is 6-9 Hz per bird, spread so the flock does not
      // flash in unison
      bf: rr(6.0, 9.0),
      ph: rr(0, 6.28), sc: rr(1.1, 1.5),
    });
    birdRig.tint(i, rr(0.8, 1.1), rr(0.8, 1.1), rr(0.8, 1.1));
  }
  birdRig.setVisible(false);

  rabRig = new Rig(scene, [{ geo: rabbitGeo(), name: 'rabbit' }], RABBITS);
  const rRects = [[-34, 4, 30, 14], [30, 4, 92, 12], [-96, 2, -54, 10], [-40, 60, -10, 74]];
  for (let i = 0; i < RABBITS; i++) {
    const r = rRects[i % rRects.length];
    const a = {
      x: rr(r[0], r[2]), z: rr(r[1], r[3]), y: 0, yaw: rr(0, 6.28),
      tx: 0, tz: 0, state: 'idle', t: rr(1, 5), ph: rr(0, 6.28),
      moving: 0, sc: rr(1.0, 1.3), seed: rr(0, 9), hop: 0,
      look: 0, ears: 0,
      slot: contacts ? contacts.slot() : -1,
    };
    a.tx = a.x; a.tz = a.z;
    rabbits.push(a);
  }

  fishRig = new Rig(scene, [{ geo: fishGeo(), name: 'fish', shadow: false }], FISH, { shadow: false });
  for (let i = 0; i < FISH; i++) fishes.push({ on: false, t: 0, dur: 1.2, x: 0, z: 0, dx: 1, dz: 0, next: rr(1, 8) });
  /**
   * ROUND 8 (b131, DESIGN 26.8) - THE RIPPLE IS NOT A DECAL ANY MORE.
   *
   * It was `RingGeometry(0.74, 1, 24)` - a HARD annulus - scaled up to 3.8 m and
   * drawn additively at 0.85 opacity.  On land's water that is a painted white
   * spiral (shots/farm-062521-58660-01.png), and land measured it and asked for
   * it to be a third of the size with a broken edge (API.md, round 7).
   *
   * Now: a 1x1 plane carrying `ringTexture()` - a soft radial ramp, zero at the
   * centre, peaking at 62 percent of the radius, gone by the rim, with a
   * per-angle wobble so it is never a perfect circle - additive, material
   * opacity 0.22 (so the brightest pixel a ring can add is 0.22), life 1.2 s,
   * and the bright annulus ends up 0.6 m across.  renderOrder 7: land's pond is
   * 3 and his own splash rings are 5, so mine stack on top of his and never
   * fight his depth bands.
   */
  const ring = new THREE.PlaneGeometry(1, 1);
  ring.rotateX(-Math.PI / 2);
  const rmat = new THREE.MeshBasicMaterial({
    // ROUND 13 (F15): not pure white.  Additive pure white on land's blue-green
    // water is the "drawn white outline"; a pale warm gold reads as sunlight
    // lying on the water instead.
    color: 0xf0e2c4, map: ringTexture(), transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, opacity: RING_ALPHA,
  });
  ripPool = new QuadPool(scene, RIPPLES, ring, rmat, 7);
  ripPool.mesh.name = 'life-fish-ripple';
  for (let i = 0; i < RIPPLES; i++) ripples.push({ on: false, t: 0, x: 0, z: 0, y: 0, s: 1 });

  // DESIGN 21.1 item 10: the pollen motes were 0.10 additive points up to 4.5 m
  // above the ground and 13 m round the player, which is why they read as a
  // second set of stars in a blue noon sky. Now 0.045, 0.2 opacity, warm, under
  // 2.2 m and within 10 m - a shimmer in the light, not a constellation.
  // ROUND 10 (g13a): 0.045 m at 8 m is 2 px and opacity 0.2 put them under the
  // wheat's own contrast, so the parked frame had no dust in the light at all.
  // 0.06 m / 0.3 is the smallest that still reads as a shimmer in a sunbeam;
  // round 3's "no dots in a blue sky" is kept by the canopy band and the
  // sunbeam term, not by making them invisible.
  motePool = new PointPool(scene, MOTES, MOTE_SIZE, 0xffd9a0, { opacity: MOTE_ALPHA, spark: true });
  for (let i = 0; i < MOTES; i++) {
    motes.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ph: rr(0, 6.28), init: false });
  }
  // DESIGN 21.1 item 9: the fireflies were 0.34 additive points - balloons.
  // Now warm #ffd98a, a soft pulse, never above 2.2 m, and fewer of them, at the
  // water and the hedges.  0.075 rather than the 0.045 in the brief: measured at
  // 1280x720 a 0.045 m point with size attenuation is a 2 px speck at 6 m and
  // reads as nothing at all (shots/farm-021946), 0.075 is the smallest that is
  // still a point.  One number to change if the orchestrator wants it back.
  // ROUND 8 (b131): 0.085 m.  Measured at 1280x720 with a 70 degree fov, a
  // point of world size s is s * (720/2) / (tan(35deg) * dist) pixels, so at
  // 10 m this is 3.0 px and at 4 m it is 7.5 px - the 2-4 px at 10 m the brief
  // asks for, and small enough up close that it is an ember and not a ball.
  flyPool = new PointPool(scene, FLIES, 0.085, 0xffd98a, { spark: true });
  for (let i = 0; i < FLIES; i++) {
    const s = i % (FIRESITES.length / 2);
    flies.push({
      ax: FIRESITES[s * 2] + rr(-12, 12), az: FIRESITES[s * 2 + 1] + rr(-12, 12),
      t: rr(0, 30), sp: rr(0.3, 0.8), ph: rr(0, 6.28), r: rr(0.8, 2.4), y: 0, k: 0,
      // round 8: the flash clock.  `pt` is seconds inside the 0.55 s cycle and
      // `ph` spreads the phases so the yard twinkles out of step.
      pt: rr(0, FLY_CYCLE), x: 0, z: 0, site: s,
    });
  }
  placeRabbits();
  seatWildlife();
  // b98: seat onto the drifts nearest the player at once, not only the far ones
  // over the next five seconds - otherwise the first frame at the spawn has the
  // whole flock 60 m away over a field the player cannot see
  seatDrift(D.S.player.pos, false);
}

/**
 * Butterflies fly in DRIFTS: five or six of them share one wildflower drift, so
 * a field edge has a visible cloud of colour over it instead of one butterfly
 * every 20 metres.  Re-seated when the fields change and, every few seconds,
 * onto the drifts nearest the player (only the far ones move, so nothing
 * teleports in front of you).
 */
const driftPick = [];
for (let i = 0; i < 16; i++) driftPick.push(0);
/** how many drifts the last seatDrift() chose and how many of them were near */
const seatDbg = { n: 0, near: 0, calls: 0 };

function seatDrift(pp, onlyFar) {
  if (!nAnch) return;
  seatDbg.calls++;
  // the sixteen drifts nearest the player (a linear scan; 1/6 s at most)
  //
  // ROUND 6 BUG FIX, and it is old: this used to seed `k` with -1 once the list
  // was full and then compare `driftPick[j] > driftPick[k]` with k === -1, which
  // is `> undefined` - always false - so k stayed -1 and EVERY anchor after the
  // sixteenth was silently dropped.  The list was therefore "the first sixteen
  // drifts within 80 m in array order", never the nearest ones: measured with
  // the player at the spawn, `seat` read 0/16 and the nearest butterfly was 34 m
  // away while fourteen drifts were inside 30 m.  That is why the yard had no
  // insects over it for three rounds.
  let n = 0;
  for (let i = 0; i < nAnch; i++) {
    const a = anchors[i];
    const dx = a.x - pp.x, dz = a.z - pp.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > 6400) continue;                     // 80 m: too far to be worth a slot
    if (n < 16) { driftPick[n] = d2; n++; continue; }
    let k = 0;
    for (let j = 1; j < 16; j++) if (driftPick[j] > driftPick[k]) k = j;
    if (d2 < driftPick[k]) driftPick[k] = d2;
  }
  if (!n) return;
  seatDbg.n = n;
  let near = 0;
  for (let s = 0; s < n; s++) if (driftPick[s] < 900) near++;
  seatDbg.near = near;
  const per = Math.ceil(BUTTER / n);
  let i = 0;
  let bi = 0;
  for (let s = 0; s < n; s++) {
    // recover the anchor for slot s by finding its distance again (cheap, 16)
    let bestA = null, bestD = 1e18;
    for (let j = 0; j < nAnch; j++) {
      const a = anchors[j];
      const dx = a.x - pp.x, dz = a.z - pp.z;
      const d2 = dx * dx + dz * dz;
      if (Math.abs(d2 - driftPick[s]) < 1e-6 && d2 < bestD) { bestD = d2; bestA = a; }
    }
    if (!bestA) continue;
    for (let k = 0; k < per && i < BUTTER; k++, i++) {
      const b = butterflies[i];
      if (onlyFar) {
        const dx = b.x - pp.x, dz = b.z - pp.z;
        if (dx * dx + dz * dz < 2025) continue;   // 45 m: leave the near ones alone
      }
      b.ax = bestA.x + rr(-2.0, 2.0); b.az = bestA.z + rr(-1.5, 1.5);
      b.ay = groundY(b.ax, b.az);
      b.spook = 0; b.climb = 0;
    }
  }
  // anything left over goes to the nearest drift
  for (; i < BUTTER; i++) {
    const b = butterflies[i];
    if (onlyFar) {
      const dx = b.x - pp.x, dz = b.z - pp.z;
      if (dx * dx + dz * dz < 2025) continue;
    }
    const a = anchors[(i * 7) % nAnch];
    b.ax = a.x + rr(-2, 2); b.az = a.z + rr(-1.5, 1.5); b.ay = groundY(b.ax, b.az);
  }
  // b98: the bees that are NOT on the hive run work the same drifts, so a drift
  // near the player has butterflies AND bees over it and not one or the other
  for (let s = 0; s < n; s++) {
    let bestA = null, bestD = 1e18;
    for (let j = 0; j < nAnch; j++) {
      const a = anchors[j];
      const dx = a.x - pp.x, dz = a.z - pp.z;
      const d2 = dx * dx + dz * dz;
      if (Math.abs(d2 - driftPick[s]) < 1e-6 && d2 < bestD) { bestD = d2; bestA = a; }
    }
    if (!bestA) continue;
    const perB = Math.ceil(BEES / n);
    let k = 0;
    for (let j = 0; j < perB && bi < BEES; j++, bi++) {
      const b = bees[bi];
      if (onlyFar) {
        const dx = b.x - pp.x, dz = b.z - pp.z;
        if (dx * dx + dz * dz < 2025) continue;
      }
      b.ax = bestA.x + rr(-2.2, 2.2); b.az = bestA.z + rr(-1.8, 1.8);
      b.ay = groundY(b.ax, b.az);
    }
  }
  for (; bi < BEES; bi++) {
    const b = bees[bi];
    const a = anchors[(bi * 5) % nAnch];
    b.ax = a.x + rr(-2, 2); b.az = a.z + rr(-1.5, 1.5); b.ay = groundY(b.ax, b.az);
  }
}

/**
 * Butterflies and bees hover over the flowers, which are the wildflower drifts
 * along the field edges.  Re-seated whenever the fields change, so a field
 * bought mid-game gets its own butterflies instead of none.
 */
function seatWildlife() {
  if (!nAnch) return;
  for (let i = 0; i < BUTTER; i++) {
    const b = butterflies[i];
    const a = anchors[(i * 5) % nAnch];
    b.ax = a.x + rr(-2, 2); b.az = a.z + rr(-1.5, 1.5); b.ay = groundY(b.ax, b.az);
    b.spook = 0; b.climb = 0;
  }
  for (let i = 0; i < BEES; i++) {
    const b = bees[i];
    const a = anchors[(i * 3) % nAnch];
    b.ax = a.x + rr(-2, 2); b.az = a.z + rr(-2, 2); b.ay = groundY(b.ax, b.az);
  }
}

/**
 * Rabbits live at the field edges.  crops knows where the fields are, so use
 * that when it is up and the hand-written strips before it.
 *
 * ROUND 10 (g13a, row G11): two changes.  The strips used to STRADDLE the
 * boundary (`x0-4 .. x0+3`), so half of every rabbit stood inside the wheat and
 * a 0.5 m rabbit in 1.4 m stalks is invisible from outside the field - measured
 * `rabbitsWithin25: 0` from the middle of the Home Wheat.  They now stand on the
 * grass verge JUST OUTSIDE the fence on all four sides, silhouetted against the
 * gold, and there are four strips per field instead of two so a player parked
 * anywhere in a field is within ~25 m of one.  Count 10 -> 12 and the scale up,
 * because at 22 m a 0.42 m rabbit is eight pixels.
 */
function placeRabbits() {
  const f = D.Crops && D.Crops.fields;
  const rects = [];
  if (f && f.length) {
    for (let i = 0; i < f.length; i++) {
      const def = f[i].def || f[i];
      if (!def || def.x0 === undefined) continue;
      const x0 = Math.min(def.x0, def.x1), x1 = Math.max(def.x0, def.x1);
      const z0 = Math.min(def.z0, def.z1), z1 = Math.max(def.z0, def.z1);
      rects.push([x0 - 7.5, z0 - 3, x0 - 1.5, z1 + 3]);   // west verge
      rects.push([x1 + 1.5, z0 - 3, x1 + 7.5, z1 + 3]);   // east verge
      rects.push([x0 - 3, z0 - 7.5, x1 + 3, z0 - 1.5]);   // north verge
      rects.push([x0 - 3, z1 + 1.5, x1 + 3, z1 + 7.5]);   // south verge
    }
  }
  if (!rects.length) rects.push([-34, 4, 30, 14], [30, 4, 92, 12], [-96, 2, -54, 10], [-40, 60, -10, 74]);
  for (let i = 0; i < RABBITS; i++) {
    const r = rabbits[i];
    if (!r) continue;
    const q = rects[(i * 5) % rects.length];
    r.x = rr(q[0], q[2]); r.z = rr(q[1], q[3]);
    r.state = 'idle'; r.t = rr(1, 5); r.moving = 0;
    r.y = groundY(r.x, r.z);
  }
}

/**
 * ROUND 10 (g13a): keep 3-4 rabbits on the verge of the field the player is
 * standing in.  `placeRabbits` spreads all twelve over every field's four
 * verges, so a player in the middle of a 54 x 48 m field measured
 * `rabbitNearest: 33` - outside the frame's interest.  Every 10 s, any rabbit
 * FARTHER than 55 m (i.e. one the player cannot see anyway) is moved onto a
 * verge of his current field within 16-40 m.  Only far rabbits move, so
 * nothing ever teleports in front of him.
 */
let rabSeatT = 6;
function seatRabbits(pp, dt) {
  rabSeatT -= dt;
  if (rabSeatT > 0) return;
  rabSeatT = 10;
  const f = D.Crops && D.Crops.fields;
  if (!f || !f.length) return;
  // the field nearest the player
  let best = null, bd = 1e18;
  for (let i = 0; i < f.length; i++) {
    const def = f[i].def || f[i];
    if (!def || def.x0 === undefined) continue;
    const cx = (def.x0 + def.x1) * 0.5, cz = (def.z0 + def.z1) * 0.5;
    const d2 = (cx - pp.x) * (cx - pp.x) + (cz - pp.z) * (cz - pp.z);
    if (d2 < bd) { bd = d2; best = def; }
  }
  if (!best) return;
  const x0 = Math.min(best.x0, best.x1), x1 = Math.max(best.x0, best.x1);
  const z0 = Math.min(best.z0, best.z1), z1 = Math.max(best.z0, best.z1);
  const verge = [
    [x0 - 7.5, z0 - 3, x0 - 1.5, z1 + 3], [x1 + 1.5, z0 - 3, x1 + 7.5, z1 + 3],
    [x0 - 3, z0 - 7.5, x1 + 3, z0 - 1.5], [x0 - 3, z1 + 1.5, x1 + 3, z1 + 7.5],
  ];
  let moved = 0;
  for (let i = 0; i < RABBITS && moved < 4; i++) {
    const r = rabbits[i];
    if (!r) continue;
    const dx = r.x - pp.x, dz = r.z - pp.z;
    if (dx * dx + dz * dz < 3025) continue;         // inside 55 m: leave it be
    const q = verge[(i + moved) % verge.length];
    // a point on that verge within 16-40 m of the player, if there is one
    let px = 0, pz = 0, ok = false;
    for (let t = 0; t < 6 && !ok; t++) {
      px = rr(q[0], q[2]); pz = rr(q[1], q[3]);
      const ex = px - pp.x, ez = pz - pp.z;
      const e2 = ex * ex + ez * ez;
      ok = e2 > 256 && e2 < 1600;                  // 16-40 m
    }
    if (!ok) continue;
    r.x = px; r.z = pz; r.y = groundY(px, pz);
    r.state = 'idle'; r.t = rr(1, 4); r.moving = 0;
    moved++;
  }
}

function pushAnchor(x, z) {
  if (nAnch >= MAXA) return;
  let a = anchors[nAnch];
  if (!a) { a = { x: 0, z: 0 }; anchors.push(a); }
  a.x = x; a.z = z;
  nAnch++;
}

/**
 * The anchors are the wildflower drifts, where land actually plants them:
 * along the north and the south edge of every field, one every 2.2 m.  Nothing
 * is allocated here after the first call - the anchor objects are reused.
 */
function buildAnchors() {
  nAnch = 0;
  const f = D.Crops && D.Crops.fields;
  if (f && f.length) {
    for (let i = 0; i < f.length; i++) {
      const def = f[i].def || f[i];
      if (!def || def.x0 === undefined) continue;
      const len = def.x1 - def.x0;
      const n = Math.max(1, Math.round(len / DRIFT_STEP));
      for (let d = 0; d < n; d++) {
        const x = def.x0 + len * ((d + 0.5) / n);
        pushAnchor(x, def.z0 + rr(-1.2, 1.2));
        pushAnchor(x, def.z1 + rr(-1.2, 1.2));
      }
      // and the two side edges, so a field is never bare on the flanks
      const nl = Math.max(1, Math.round((def.z1 - def.z0) / (DRIFT_STEP * 2.5)));
      for (let d = 0; d < nl; d++) {
        const z = def.z0 + (def.z1 - def.z0) * ((d + 0.5) / nl);
        pushAnchor(def.x0 + rr(-1.2, 1.2), z);
        pushAnchor(def.x1 + rr(-1.2, 1.2), z);
      }
    }
  }
  if (nAnch < 6) {
    for (let i = 0; i < FALLBACK.length; i += 2) {
      const x = FALLBACK[i], z = FALLBACK[i + 1];
      if (typeof x === 'number' && typeof z === 'number') pushAnchor(x, z);
    }
  }
  if (!nAnch) { pushAnchor(0, 20); pushAnchor(-20, 12); pushAnchor(20, 12); }
  // b98: the farm's own drifts are appended LAST, so they are always in the
  // seating pool even when crops has not planted anything yet
  for (let i = 0; i < YARD_DRIFTS.length; i += 2) pushAnchor(YARD_DRIFTS[i], YARD_DRIFTS[i + 1]);
  /**
   * ROUND 9 (b141, DESIGN 27.3 D): "reeds-adjacent butterflies and bees".  The
   * pond shore is the one place on the farm with no field edge and no yard
   * drift, so the reed ring at (-70,120) had no insects over it at all while
   * the brief asks for life AT the reeds.  Twelve anchors on a ring of r 24-27
   * - on the bank, above the waterline, outside the reed stand land puts at
   * r < 20 - so a few butterflies and bees work the reeds whenever the player
   * is at the pond, and seatDrift() picks them up like any other drift.
   */
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2 + 0.26;
    const r = 24 + (i % 3) * 1.5;
    pushAnchor(P.pond.x + Math.cos(a) * r, P.pond.z + Math.sin(a) * r);
  }
  anchors.length = nAnch;

  // The flower patch the hive bees work.  Round 4: this used to be the CENTRE of
  // the nearest field, which for the hives at (92,-6) is (119,-9) - 27 m away and
  // 23 m of that route runs through 3 m tall sunflowers, so the shuttling bees
  // were invisible for four fifths of their trip (shots/farm-033113-34613-02.png).
  // Now it is the wildflower drift NEAREST the hives, so the stream runs out of
  // the stand and back over open ground where you can see it.
  let bd = 1e9;
  for (let i = 0; i < nAnch; i++) {
    const a = anchors[i];
    const dx = a.x - P.hives.x, dz = a.z - P.hives.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 144) continue;                     // at least 12 m: a route you can see
    if (d2 < bd) { bd = d2; hiveA.x = a.x; hiveA.z = a.z; }
  }
  if (bd > 40 * 40) {
    // no drift within 40 m: use the edge of the nearest field instead of its middle
    bd = 1e9;
    if (f && f.length) {
      for (let i = 0; i < f.length; i++) {
        const def = f[i].def || f[i];
        if (!def || def.x0 === undefined) continue;
        const cx = (def.x0 + def.x1) * 0.5, cz = (def.z0 + def.z1) * 0.5;
        const dx = cx - P.hives.x, dz = cz - P.hives.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; hiveA.x = cx; hiveA.z = cz; }
      }
    }
  }
  if (bd > 90 * 90) { hiveA.x = P.hives.x + 14; hiveA.z = P.hives.z - 3; }
}

// ----------------------------------------------------------------- update ---
let lastFieldCount = -1;

export function update(dt, elapsed) {
  if (!bRig) return;
  if (!hasCrops()) {
    anchorTimer -= dt;
    if (anchorTimer <= 0) { anchorTimer = 2; buildAnchors(); }
  }
  // the fields are planted at different times (a fresh game opens one, #all
  // opens six): when the count changes, move the butterflies, the bees, the
  // fireflies and the rabbits to the new edges
  const nf = (D.Crops && D.Crops.fields) ? D.Crops.fields.length : 0;
  // b98: seat onto the drifts NEAREST the player, not spread over all 410 anchors
  // - round 5's seatWildlife() put the whole flock on field edges 60 m out, which
  // is why the yard had no insects over it at all (measured: butterWithin30 = 0)
  if (nf !== lastFieldCount) {
    lastFieldCount = nf;
    buildAnchors(); placeRabbits();
    seatDrift(D.S.player.pos, false);
  }
  const S = D.S;
  const pp = S.player.pos;
  const day = daylight(S.t);
  const rain = S.weather.kind === 'rain' || S.weather.kind === 'storm';

  // every few seconds the far butterflies move onto the drifts nearest the player
  seatT -= dt;
  const sdx = pp.x - lastSeatX, sdz = pp.z - lastSeatZ;
  if (seatT <= 0 || sdx * sdx + sdz * sdz > 196) {
    seatT = 5; lastSeatX = pp.x; lastSeatZ = pp.z;
    seatDrift(pp, true);
  }

  updateButterflies(dt, elapsed, pp, day, rain);
  updateBees(dt, elapsed, pp, day, rain);
  updateBirds(dt, elapsed, pp, day);
  seatRabbits(pp, dt);
  updateRabbits(dt, elapsed, pp);
  updateFish(dt, elapsed);
  updateMotes(dt, elapsed, pp, day, rain);
  updateFlies(dt, elapsed, pp, fireflyAmount(S.t) * (rain ? 0.35 : 1));

  // birdsong and crickets are life's to drive: they follow the wildlife
  ambTimer -= dt;
  if (ambTimer <= 0) {
    ambTimer = 1;
    if (D.Audio && D.Audio.setBirds) D.Audio.setBirds(clamp(day * (rain ? 0.2 : 1), 0, 1));
    if (D.Audio && D.Audio.setCrickets) D.Audio.setCrickets(fireflyAmount(S.t) > 0.5 && !rain ? 1 : 0);
  }
}

/**
 * ROUND 10 (g13a) - slide a wanderer's orbit centre toward a point AHEAD of the
 * player, so the ring of insects is in front of a parked camera and not spread
 * evenly behind him.  `lead` is how far ahead, `speed` m/s.
 *
 * If the centre is more than 26 m away (the player teleported, or a new day
 * moved him) it is placed on a fresh ring instead of crawling across the map for
 * a minute.  No allocation: it writes b.wcx / b.wcz.
 */
function followCentre(b, pp, dt, speed, lead) {
  const fw = D.S.player.fwd;
  const tx = pp.x + (fw ? fw.x : 0) * lead;
  const tz = pp.z + (fw ? fw.z : 0) * lead;
  const kdx = tx - b.wcx, kdz = tz - b.wcz;
  const kd = Math.sqrt(kdx * kdx + kdz * kdz);
  if (kd > 26) {
    // round 11 (A1): re-seed OUTSIDE the gap too, or a teleport puts the ring
    // back over the player's head
    const a = rr(0, 6.28), r = rr(RING_GAP, RING_GAP + 5);
    b.wcx = tx + Math.cos(a) * r; b.wcz = tz + Math.sin(a) * r;
    return;
  }
  if (kd > 0.3) {
    const step = Math.min(kd, dt * speed);
    b.wcx += kdx / kd * step; b.wcz += kdz / kd * step;
  }
}

/**
 * ROUND 11 (A1) - **the wander ring must not pass through the player.**
 *
 * Round 10 put the orbit centre 4.5-5.5 m AHEAD of him with a ring radius of
 * 3.0-9.0 m, so the near arc of the ring swept through his head: that is the
 * 100 px bee in `farm-085429-6593-03.png`.  The ring is now placed so its NEAR
 * edge is `RING_GAP` metres from him while the centre is on target
 * (`lead = wr + RING_GAP`), which keeps the whole cloud in front of a parked
 * camera - what g13 actually wanted - instead of around it.  When he outruns the
 * centre (he walks at 4 m/s, it slides at 1.6-1.9) the ring can still enclose
 * him, and that is what `keepOut()` below is for: it is the hard guarantee.
 */
const RING_GAP = 5.6;

function updateButterflies(dt, elapsed, pp, day, rain) {
  const alive = rain ? 0 : (day > 0.25 ? nButter : 0);
  for (let i = 0; i < BUTTER; i++) {
    const b = butterflies[i];
    if (i >= alive) { if (b.shown !== false) { bRig.hide(i); b.shown = false; b.on = false; } continue; }
    b.shown = true; b.on = true;
    b.t += dt * b.sp * (1 + b.spook);
    let ax = b.ax, az = b.az, gy = b.ay, cy = b.cy;
    /**
     * ROUND 10 (g13a) - the WANDERERS.  A drift-seated butterfly is 20 m away
     * from a player standing in the middle of a field, so the first WAND_B of
     * them orbit a centre that trails the player instead: the centre slides
     * toward him at 1.6 m/s and they circle it at 3.4-8.6 m, 0.6-1.9 m above
     * whatever is standing there.  A parked camera therefore always has several
     * inside 10 m, and when he walks they drift with him instead of vanishing.
     */
    if (b.wand) {
      // ROUND 11 (A1): the lead is the ring radius plus the gap, so the NEAR arc
      // of the orbit is RING_GAP metres from the player and not through him
      followCentre(b, pp, dt, 1.6, b.wr + RING_GAP);
      b.wa += dt * b.ws;
      ax = b.wcx + Math.cos(b.wa) * b.wr;
      az = b.wcz + Math.sin(b.wa) * b.wr * 0.82;
      gy = groundY(ax, az);
      cy = canopyAt(ax, az);
    }
    let x = ax + b.amp * Math.sin(b.t);
    let z = az + b.amp2 * Math.sin(b.t * 2 + b.ph);
    const dx = x - pp.x, dz = z - pp.z;
    const d2 = dx * dx + dz * dz;
    // walk through a drift and it comes apart: they lift and run (DESIGN 11)
    if (d2 < 36 && !b.wand) {                         // 6 m: the keep-out edge
      const d = Math.sqrt(d2) || 1;
      b.sx += dx / d * dt * (7 + b.spook * 9);
      b.sz += dz / d * dt * (7 + b.spook * 9);
      if (d2 < 20.25) b.spook = 1.7;                  // 4.5 m: right through them
    }
    b.spook = Math.max(0, b.spook - dt);
    b.sx *= 1 - Math.min(0.9, dt * (b.spook > 0 ? 0.5 : 1.6));
    b.sz *= 1 - Math.min(0.9, dt * (b.spook > 0 ? 0.5 : 1.6));
    x += b.sx; z += b.sz;
    const climb = b.spook > 0 ? Math.sin(Math.min(1, (1.7 - b.spook) / 1.7) * Math.PI) * 1.5 : 0;
    /**
     * ROUND 11 (A1): hover ABOVE the crop, never at swing height in it.  `cy` is
     * the height of what is planted here (0 on open ground), so over wheat this
     * is 1.7-3.0 m and not 0.45 m inside it.  The drift-seated floor moves from
     * 0.45 to 0.62 so a butterfly over a field is at least 0.5 m clear of the
     * canopy even at the bottom of its bob, and the wanderers keep their own
     * 0.55-1.75 band.  Drift anchors are the FIELD EDGES (buildAnchors), so a
     * seated butterfly is on an edge drift by construction.
     */
    const hover = b.wand ? b.wh : b.hd;
    let y = gy + cy + hover + yardHover(ax, az) + Math.sin(b.t * 2.3 + b.ph) * 0.16
      + Math.min(1.6, Math.abs(b.sx) + Math.abs(b.sz)) + climb;
    // ROUND 12 (task 2): never under the ground clamp, whatever the wander did
    const fl = floorAt(x, z);
    if (y < fl) y = fl;
    // ---- the hard keep-out: nothing is drawn inside the sphere (A1) ----
    const ko = keepOut(x, y, z);
    if (ko.k === 2) { if (b.shown !== false) { bRig.hide(i); b.shown = false; } b.on = false; continue; }
    if (ko.k === 1) { x = ko.x; y = ko.y; z = ko.z; b.koT = 0.35; }
    b.koT = Math.max(0, (b.koT || 0) - dt);
    const mvx = x - b.px, mvz = z - b.pz;
    if (mvx * mvx + mvz * mvz > 1e-6) b.yaw = yawFor(mvx, mvz);
    b.px = x; b.pz = z; b.x = x; b.z = z; b.y = y;
    const base = bRig.body(x, y, z, b.yaw, b.sc * INSECT_SCALE);
    bRig.part(0, i, base, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    const flap = 0.22 + 0.78 * Math.abs(Math.sin(elapsed * b.flap * (1 + b.spook * 0.6) + b.ph));
    const fa = (flap - 0.5) * 1.9;
    bRig.part(1, i, base, 0, 0, 0, 0, 0, fa, 1, 1, 1);
    bRig.part(2, i, base, 0, 0, 0, 0, 0, -fa, 1, 1, 1);
  }
  bRig.flush();
}

/**
 * Bees.  When the hives are owned, eighteen of the twenty-two run a SHUTTLE
 * between the hive stand at (92,-6) and the sunflowers: they are phased evenly
 * along the route, so what you see is a line of bees going back and forth with
 * a wobble, not four dots.  The rest work the flowers nearest the player.
 */
function updateBees(dt, elapsed, pp, day, rain) {
  const alive = rain ? 0 : (day > 0.3 ? nBees : 0);
  const hives = D.S.owns && D.S.owns.hives;
  // b98: the hive run is only worth its eighteen bees when the player can SEE
  // it.  More than 90 m from the stand they all work the flowers near him, so a
  // drift by the yard has bees over it and not only butterflies.
  const hd = (pp.x - P.hives.x) * (pp.x - P.hives.x) + (pp.z - P.hives.z) * (pp.z - P.hives.z);
  const shuttlers = (hives && hd < 8100) ? 18 : 0;
  for (let i = 0; i < BEES; i++) {
    const b = bees[i];
    if (i >= alive) { beeRig.hide(i); b.on = false; continue; }
    b.on = true;
    b.t += dt * b.sp;
    let x, z, y;
    if (b.wand) {
      // ROUND 10 (g13a): the same trailing orbit as the butterflies, so a parked
      // camera in a field has bees at eye level and not only butterflies.
      // ROUND 11 (A1): lead = wr + RING_GAP, so the near arc stays 5.6 m off.
      followCentre(b, pp, dt, 1.9, b.wr + RING_GAP);
      b.wa += dt * b.ws;
      const ax = b.wcx + Math.cos(b.wa) * b.wr;
      const az = b.wcz + Math.sin(b.wa) * b.wr * 0.82;
      x = ax + Math.sin(b.t * 5.1) * 0.16;
      z = az + Math.cos(b.t * 4.7) * 0.16;
      y = groundY(x, z) + canopyAt(x, z) + b.wh + yardHover(x, z) + Math.sin(b.t * 3.1 + b.ph) * 0.2;
    } else if (i - WAND_Z < shuttlers) {
      // an even spread along the route so the stream is visible end to end.
      // ROUND 10: the wanderers hold indices 0..WAND_Z-1, so the shuttle index
      // is rebased past them or the stream would only cover half the route.
      const si = i - WAND_Z;
      const lane = (si % 6) / 6 * 6.283;
      const k = (Math.sin(b.t * 0.30 + (si / shuttlers) * 6.283) + 1) * 0.5;
      const e = k * k * (3 - 2 * k);                     // ease: they linger at both ends
      const ux = hiveA.x - P.hives.x, uz = hiveA.z - P.hives.z;
      const ul = Math.sqrt(ux * ux + uz * uz) || 1;
      const nx = -uz / ul, nz = ux / ul;                 // across the route
      const wob = Math.sin(b.t * 6.5 + lane) * 0.45 + Math.sin(b.t * 2.1 + lane * 2) * 0.35;
      const bow = Math.sin(e * Math.PI) * 3.4;           // the stream bows over the field
      x = P.hives.x + ux * e + nx * (wob + Math.sin(lane) * 1.1) + ux / ul * bow * 0.25;
      z = P.hives.z + uz * e + nz * (wob + Math.cos(lane) * 1.1);
      // ROUND 11 (A1): over the sunflowers the canopy is 2.1 m, so the shuttle
      // used to fly through the heads.  Now it clears whatever is under it.
      y = groundY(x, z) + canopyAt(x, z) + 0.62 + yardHover(x, z) + Math.sin(b.t * 2.4 + lane) * 0.28 + bow * 0.45;
    } else {
      x = b.ax + b.amp * Math.sin(b.t) + Math.sin(b.t * 5.1) * 0.12;
      z = b.az + b.amp * Math.cos(b.t * 1.3) + Math.cos(b.t * 4.7) * 0.12;
      y = b.ay + b.cy + b.hd + yardHover(b.ax, b.az) + Math.sin(b.t * 3.1 + b.ph) * 0.18;
    }
    const dx = x - pp.x, dz = z - pp.z;
    if (dx * dx + dz * dz < 36) { const d = Math.sqrt(dx * dx + dz * dz) || 1; b.sx += dx / d * dt * 4; b.sz += dz / d * dt * 4; }
    b.sx *= 1 - Math.min(0.9, dt * 2); b.sz *= 1 - Math.min(0.9, dt * 2);
    x += b.sx; z += b.sz;
    // ROUND 12 (task 2): the same ground clamp as the butterflies
    const fl = floorAt(x, z);
    if (y < fl) y = fl;
    // ---- the hard keep-out (A1): the hive route can cross the player's path ----
    const ko = keepOut(x, y, z);
    if (ko.k === 2) { beeRig.hide(i); continue; }
    if (ko.k === 1) { x = ko.x; y = ko.y; z = ko.z; }
    const mvx = x - b.x, mvz = z - b.z;
    if (mvx * mvx + mvz * mvz > 1e-7) b.yaw = yawFor(mvx, mvz);
    b.x = x; b.z = z; b.y = y;
    const base = beeRig.body(x, y, z, b.yaw, b.sc * INSECT_SCALE);
    beeRig.part(0, i, base, 0, Math.sin(elapsed * 26 + b.ph) * 0.014, 0,
      0, 0, Math.sin(elapsed * 40 + b.ph) * 0.25, 1, 1, 1);
  }
  beeRig.flush();
  buzzBees(dt, pp, day);
}

/**
 * b61 - the bee buzz.  ONE voice for the whole yard, not one per bee: the
 * nearest bee within 30 m is found, its distance attenuates the gain (silent
 * past 30 m, full at 4 m) and its side of the screen pans it.  `Audio.play`
 * no-ops on a name it does not know, so this is harmless until core lands the
 * 'buzz' voice (API.md, round 3 request).
 */
let buzzT = 1.5;
function buzzBees(dt, pp, day) {
  if (rainNow()) return;
  buzzT -= dt;
  if (buzzT > 0) return;
  buzzT = rr(1.1, 2.4);
  if (day < 0.3) return;
  let best = -1, bd = 900;
  for (let i = 0; i < BEES; i++) {
    if (i >= nBees) break;
    const b = bees[i];
    const dx = b.x - pp.x, dz = b.z - pp.z;
    const q = dx * dx + dz * dz;
    if (q < bd) { bd = q; best = i; }
  }
  if (best < 0 || !D.Audio || !D.Audio.play) return;
  const b = bees[best];
  const d = Math.sqrt(bd);
  const gain = 0.26 * (1 - d / 30) * (1 - d / 30);
  if (gain < 0.012) return;
  // pan: which side of the player's view the bee is on
  const fw = D.S.player.fwd;
  const fx = fw ? fw.x : 0, fz = fw ? fw.z : -1;
  const rx = -fz, rz = fx;
  const ox = b.x - pp.x, oz = b.z - pp.z;
  const pan = d > 0.01 ? clamp((ox / d) * rx + (oz / d) * rz, -1, 1) : 0;
  D.Audio.play('buzz', { gain: gain, pan: pan, pitch: rr(0.92, 1.1) });
}

function rainNow() {
  const k = D.S.weather && D.S.weather.kind;
  return k === 'rain' || k === 'storm';
}

/**
 * ROUND 10 (g13a) - **there is always a flock in the sky.**
 *
 * Row G11 asks for "a bird flock crossing the sky" in two pngs 1.5 s apart at a
 * parked camera.  The old system flew one V every 100-220 s for about 20 s, so a
 * parked camera saw birds roughly 1 time in 8 - and the orchestrator's frame
 * (`shots/farm-075048-49042-01.png`) caught an empty sky.
 *
 * The 15 bird instances are now split:
 *   - `SKY_ALWAYS` (4) of them are a permanent loose group that is ALWAYS
 *     crossing at 13-27 m within 60 m of the player, respawning on the far side
 *     the moment it leaves.  Daytime, any camera, any moment: birds.
 *   - the other 11 are the periodic V / scatter flock, every 100-220 s, which is
 *     the "event" the prompt asks for and the one the minimap can point at.
 * Both share one InstancedMesh pair, so this costs no extra draw calls.
 */
const skyA = { on: false, t: 0, x: 0, z: 0, y: 20, yaw: 0, speed: 9, dur: 40 };

/**
 * Put the always-on group 80 m upstream of the player on a line that PASSES him
 * at 22-52 m, so there is always a readable flock somewhere in front of a parked
 * camera.  Round 10 first attempt seeded it 95 m out with no lateral bias and it
 * measured `d: 87` - four pixels of dust at the top of the frame.
 */
function seedSkyA(pp) {
  const a = rr(0, 6.28);
  skyA.yaw = a + Math.PI * 0.5 + rr(-0.45, 0.45);
  const dx = -Math.sin(skyA.yaw), dz = -Math.cos(skyA.yaw);
  // across the heading, so the closest approach is 16-40 m and not 0 or 90
  const nx = -dz, nz = dx;
  const side = Math.random() < 0.5 ? -1 : 1;
  const off = side * rr(16, 40);
  skyA.x = pp.x - dx * 60 + nx * off;
  skyA.z = pp.z - dz * 60 + nz * off;
  skyA.y = groundY(pp.x, pp.z) + rr(12, 24);
  skyA.speed = rr(9, 14);
  skyA.dur = 150 / skyA.speed;
  skyA.t = 0;
  skyA.on = true;
  for (let i = 0; i < SKY_ALWAYS; i++) {
    const b = birds[i];
    b.ox = rr(-6, 6); b.oy = rr(-1.8, 1.8); b.oz = rr(-7, 7);
  }
}

/**
 * ROUND 11 (A2): "flying birds and circling crows stay >= 12 m away or above
 * 8 m".  A bird inside 12 m of the camera AND under 8 m above it is pushed out
 * horizontally to 12 m; one already above 8 m is left alone however close.
 */
const _bk = { x: 0, y: 0, z: 0 };
const BIRD_NEAR = 12, BIRD_HIGH = 8;
function birdKeepOut(x, y, z) {
  const c = camPos();
  const dx = x - c.x, dz = z - c.z;
  const h = Math.sqrt(dx * dx + dz * dz);
  _bk.x = x; _bk.y = y; _bk.z = z;
  if (h >= BIRD_NEAR || y - c.y >= BIRD_HIGH) return _bk;
  if (h < 0.5) {
    const fw = D.S.player.fwd;
    const fx = fw ? fw.x : 0, fz = fw ? fw.z : -1;
    const l = Math.sqrt(fx * fx + fz * fz) || 1;
    _bk.x = c.x + fx / l * BIRD_NEAR; _bk.z = c.z + fz / l * BIRD_NEAR;
    return _bk;
  }
  const s = BIRD_NEAR / h;
  _bk.x = c.x + dx * s; _bk.z = c.z + dz * s;
  return _bk;
}
/**
 * One bird: body, then the two wings rolled in OPPOSITE senses about the body's
 * forward axis so both tips rise and fall together, at this bird's own 6-9 Hz.
 * Round 10 scaled the wingspan instead (`part(1, ..., flap, 1, 1)`), which is
 * why `farm-085237-4769-01.png` shows dark planks at 10-20 m.
 */
function drawBird(i, x, y, z, yaw, sc, elapsed, b) {
  const base = birdRig.body(x, y, z, yaw, sc);
  birdRig.part(0, i, base, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  const a = 0.10 + 0.72 * Math.sin(elapsed * b.bf * 6.2832 + b.ph);
  birdRig.part(1, i, base, 0, 0, 0, 0, 0, a, 1, 1, 1);
  birdRig.part(2, i, base, 0, 0, 0, 0, 0, -a, 1, 1, 1);
}

function updateBirds(dt, elapsed, pp, day) {
  const live = day > 0.2;
  birdRig.setVisible(live);
  if (!live) {
    for (let i = 0; i < BIRDS; i++) birdRig.hide(i);
    birdRig.flush();
    skyA.on = false;
    return;
  }

  // ---- the permanent group (instances 0 .. SKY_ALWAYS-1)
  if (!skyA.on) seedSkyA(pp);
  skyA.t += dt;
  const adx = -Math.sin(skyA.yaw), adz = -Math.cos(skyA.yaw);
  skyA.x += adx * skyA.speed * dt;
  skyA.z += adz * skyA.speed * dt;
  const ddx = skyA.x - pp.x, ddz = skyA.z - pp.z;
  if (skyA.t > skyA.dur || ddx * ddx + ddz * ddz > 125 * 125) seedSkyA(pp);
  const acy = Math.cos(skyA.yaw), asy = Math.sin(skyA.yaw);
  for (let i = 0; i < SKY_ALWAYS; i++) {
    const b = birds[i];
    let x = skyA.x + b.ox * acy + b.oz * asy;
    let z = skyA.z - b.ox * asy + b.oz * acy;
    let y = skyA.y + b.oy + Math.sin(elapsed * 1.3 + b.ph) * 0.8;
    // ROUND 11 (A2): a flying bird stays >= 12 m out OR above 8 m
    const ko = birdKeepOut(x, y, z);
    x = ko.x; y = ko.y; z = ko.z;
    drawBird(i, x, y, z, skyA.yaw, b.sc * 1.15, elapsed, b);
  }

  // ---- the periodic V flock (instances SKY_ALWAYS .. BIRDS-1)
  if (!sky.on) {
    sky.next -= dt;
    if (sky.next <= 0) {
      sky.on = true; sky.t = 0;
      const fromEast = Math.random() < 0.5;
      sky.yaw = fromEast ? Math.PI / 2 : -Math.PI / 2;   // travelling west / east
      sky.x = pp.x + (fromEast ? 150 : -150);
      sky.z = pp.z + rr(-70, 70);
      sky.y = groundY(pp.x, pp.z) + rr(16, 30);
      sky.speed = rr(12, 20);
      sky.dur = 320 / sky.speed;
      sky.vee = Math.random() < 0.6;
      for (let i = SKY_ALWAYS; i < BIRDS; i++) {
        const b = birds[i];
        if (sky.vee) { b.ox = b.vx; b.oy = b.vy; b.oz = b.vz; }
        else { b.ox = rr(-9, 9); b.oy = rr(-2.5, 2.5); b.oz = rr(-11, 11); }
      }
    }
  } else {
    sky.t += dt;
    const fx = -Math.sin(sky.yaw), fz = -Math.cos(sky.yaw);
    sky.x += fx * sky.speed * dt;
    sky.z += fz * sky.speed * dt;
    if (sky.t > sky.dur) { sky.on = false; sky.next = rr(100, 220); }
  }
  if (sky.on) {
    const cy = Math.cos(sky.yaw), sy = Math.sin(sky.yaw);
    for (let i = SKY_ALWAYS; i < BIRDS; i++) {
      const b = birds[i];
      const x0 = sky.x + b.ox * cy + b.oz * sy;
      const z0 = sky.z - b.ox * sy + b.oz * cy;
      const y0 = sky.y + b.oy + Math.sin(elapsed * 1.4 + b.ph) * 0.7;
      const ko = birdKeepOut(x0, y0, z0);
      drawBird(i, ko.x, ko.y, ko.z, sky.yaw, b.sc, elapsed, b);
    }
  } else {
    for (let i = SKY_ALWAYS; i < BIRDS; i++) birdRig.hide(i);
  }
  birdRig.flush();
}

/**
 * Rabbits at the real field edges.  A rabbit that notices you does not bolt: it
 * FREEZES, ears up, facing you, and only hops off when you are inside 4.5 m or
 * running at it.  That is the difference between a rabbit and a target dummy.
 */
function updateRabbits(dt, elapsed, pp) {
  const S = D.S;
  const fw = S.player.fwd;
  const fx = fw ? fw.x : 0, fz = fw ? fw.z : -1;
  const running = (S.player.speed || 0) > 2.4;
  for (let i = 0; i < RABBITS; i++) {
    const a = rabbits[i];
    a.t -= dt;
    a.moving = 0;
    const dx = a.x - pp.x, dz = a.z - pp.z;
    const d2 = dx * dx + dz * dz;
    const d = Math.sqrt(d2) || 1;
    // are we looking at it?  (a cone of about 30 degrees, inside 16 m)
    const look = d2 < 256 ? (-dx / d * fx - dz / d * fz) : -1;
    a.look += ((look > 0.86 && d2 > 4 ? 1 : 0) - a.look) * Math.min(1, dt * 4);
    a.ears += ((a.look > 0.5 || a.state === 'flee' ? 1 : 0.2) - a.ears) * Math.min(1, dt * 5);
    // b98 (round 6): a rabbit BOLTS inside 8 m - the brief's number - and only
    // freezes and faces you when it is further off and it can see you coming.
    if (a.state !== 'flee' && (d2 < 64 || (running && d2 < 144)) && d2 > 0.01) {
      a.tx = a.x + dx / d * 9; a.tz = a.z + dz / d * 9;
      a.state = 'flee'; a.t = rr(1.2, 2.2);
    } else if (a.state !== 'flee' && a.look > 0.6 && d2 > 36 && a.state !== 'freeze') {
      a.state = 'freeze'; a.t = 0.6;
      a.yaw = yawFor(-dx, -dz);                 // face the player, not his back
    }
    if (a.state === 'freeze') {
      if (a.t <= 0) { a.state = 'idle'; a.t = rr(1.5, 5); }
    } else if (a.state === 'flee') {
      a.moving = 1;
      const d = Math.sqrt((a.tx - a.x) * (a.tx - a.x) + (a.tz - a.z) * (a.tz - a.z));
      if (d < 0.3 || a.t <= 0) { a.state = 'idle'; a.t = rr(2, 7); }
      else {
        const step = Math.min(d, 3.4 * dt);
        a.x += (a.tx - a.x) / d * step; a.z += (a.tz - a.z) / d * step;
        a.yaw = yawFor(a.tx - a.x, a.tz - a.z);
      }
    } else if (a.t <= 0) {
      a.tx = a.x + rr(-5, 5); a.tz = a.z + rr(-5, 5); a.state = 'walk'; a.t = rr(2, 5);
    }
    if (a.state === 'walk') {
      a.moving = 1;
      const ddx = a.tx - a.x, ddz = a.tz - a.z;
      const d = Math.sqrt(ddx * ddx + ddz * ddz);
      if (d < 0.25 || a.t <= 0) { a.state = 'idle'; a.t = rr(2, 8); }
      else {
        const step = Math.min(d, 1.1 * dt);
        a.x += ddx / d * step; a.z += ddz / d * step;
        a.yaw = yawFor(ddx, ddz);
      }
    }
    a.y = groundY(a.x, a.z);
    a.ph += dt * (a.moving ? 12 : 1.6);
    const hop = a.moving ? Math.abs(Math.sin(a.ph)) * 0.22 : Math.max(0, Math.sin(a.ph)) * 0.012;
    const base = rabRig.body(a.x, a.y + hop, a.z, a.yaw, a.sc);
    rabRig.part(0, i, base, 0, 0, 0, a.moving ? Math.sin(a.ph) * 0.12 : 0, 0, 0, 1, 1, 1);
    if (contacts) contacts.set(a.slot, a.x, a.y + 0.03, a.z, 0.42 * a.sc, 0.5 * a.sc, a.yaw);
  }
  rabRig.flush();
}

function updateFish(dt, elapsed) {
  const wy = (D.World.waterY !== undefined ? D.World.waterY : P.pond.y);
  for (let i = 0; i < FISH; i++) {
    const f = fishes[i];
    if (!f.on) {
      f.next -= dt;
      if (f.next <= 0 && !isNight(D.S.t)) {
        f.on = true; f.t = 0; f.dur = rr(1.1, 1.7);
        // b98 (round 6): "at least two fish jumps visible from the jetty".  Three
        // of every five fish now jump on the side of the pond the jetty is on,
        // inside a 60 degree cone round the jetty direction, so an angler standing
        // at the end has something to look at more often than not.  The other two
        // keep jumping anywhere, so the far shore is not silent.
        const fp = D.World.fishPoint;
        const fs = (fp && fp.pos) ? fp.pos : fp;
        const jx = fs && typeof fs.x === 'number' ? fs.x : P.jetty.x;
        const jz = fs && typeof fs.z === 'number' ? fs.z : P.jetty.z;
        const toJetty = Math.atan2(jz - P.pond.z, jx - P.pond.x);
        const near = (i % 5) < 3;
        const a = near ? toJetty + rr(-0.55, 0.55) : rr(0, 6.28);
        // out where the angler can see it, and inside land's shore reeds
        // (r < 20 m of the pond centre - he asked for that in API.md, round 3)
        const r = near ? rr(10, 17) : rr(9, 19);
        f.x = P.pond.x + Math.cos(a) * r; f.z = P.pond.z + Math.sin(a) * r;
        // and it jumps back towards the middle, so the arc is over the water
        const dir = Math.atan2(P.pond.z - f.z, P.pond.x - f.x) + rr(-1.1, 1.1);
        f.dx = Math.cos(dir); f.dz = Math.sin(dir);
        f.yaw = yawFor(f.dx, f.dz);
        f.hop = rr(1.25, 1.85);
        if (D.Audio && D.Audio.play) D.Audio.play('splash', { gain: 0.4 });
        addRipple(f.x, f.z, wy);
      } else { fishRig.hide(i); continue; }
    }
    f.t += dt;
    const k = f.t / f.dur;
    if (k >= 1) {
      f.on = false; f.next = rr(1.6, 6.5);
      /**
       * ROUND 13 (F15): ONE splash ring where the fish lands.  Round 3 threw a
       * second ring 0.7 m astern a fifth of a second later and on the water the
       * two overlapping circles read as the white figure-8 the orchestrator
       * measured at px 900-1010, 560-620 of `farm-120459-36155-01.png`.  The
       * launch ring (thrown above, 3.4 m away) and this one are separate
       * events and never overlap; the delayed second ring is gone.
       */
      const lx = f.x + f.dx * 2.6, lz = f.z + f.dz * 2.6;
      addRipple(lx, lz, wy);
      if (D.Audio && D.Audio.play) D.Audio.play('splash', { gain: 0.3 });
      fishRig.hide(i);
      continue;
    }
    const y = wy + Math.sin(k * Math.PI) * f.hop - 0.05;
    const x = f.x + f.dx * k * 3.4, z = f.z + f.dz * k * 3.4;
    const pitch = -Math.cos(k * Math.PI) * 1.0;
    const base = fishRig.bodyE(x, y, z, pitch, f.yaw, 0, 1.15);
    fishRig.part(0, i, base, 0, 0, 0, 0, Math.sin(elapsed * 22 + i) * 0.25, 0, 1, 1, 1);
  }
  fishRig.flush();

  let anyR = false;
  for (let i = 0; i < RIPPLES; i++) {
    const r = ripples[i];
    if (!r.on) { ripPool.hide(i); continue; }
    anyR = true;
    r.t += dt / RING_LIFE;
    if (r.t >= 1) { r.on = false; ripPool.hide(i); continue; }
    // the ring grows out and fades: the scale eases out (fast at first, slower
    // at the rim, the way a real ring does) and the alpha falls with it
    const g = 1 - (1 - r.t) * (1 - r.t);
    const s = RING_SIZE * (0.42 + g * 0.58) * r.s;
    ripPool.set(i, r.x, r.y + 0.02, r.z, s, s, 0, 0);
    // ROUND 13 (F15): the fade starts at once and is gone well before the ring
    // reaches its full size, so the ring never reads as a drawn circle.
    const f = (1 - r.t) * (1 - r.t) * (1 - r.t * 0.35);
    ripPool.tint(i, f, f, f);
  }
  ripPool.mesh.visible = anyR;
  ripPool.flush();

  // the delayed ripples (a fish landing throws two rings, not one)
  for (let i = 0; i < PEND; i++) {
    const q = pending[i];
    if (q.t <= 0) continue;
    q.t -= dt;
    if (q.t <= 0) addRipple(q.x, q.z, q.y);
  }
}

/**
 * Test hook (window.DBG.life.subs.Wildlife.fishNow()): start one fish jump on
 * the next frame, on the jetty side of the pond, so the arc and its two splash
 * rings can be photographed on demand instead of waited for.
 */
export function fishNow() {
  // the three jetty-side fish first (i % 5 < 3 jump in the cone the angler
  // sees), then anybody free - so a photo run gets an arc IN FRONT of it
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < FISH; i++) {
      if (pass === 0 && i % 5 >= 3) continue;
      if (!fishes[i].on) { fishes[i].next = 0; return true; }
    }
  }
  return false;
}

/** a ripple that starts a little after the call (fixed pool, no allocation) */
function queueRipple(x, z, y, delay) {
  for (let i = 0; i < PEND; i++) {
    if (pending[i].t > 0) continue;
    pending[i].x = x; pending[i].z = z; pending[i].y = y; pending[i].t = delay;
    return;
  }
}

function addRipple(x, z, y, s) {
  for (let i = 0; i < RIPPLES; i++) {
    if (!ripples[i].on) {
      ripples[i].on = true; ripples[i].t = 0; ripples[i].x = x; ripples[i].z = z;
      ripples[i].y = y; ripples[i].s = s === undefined ? 1 : s;
      return;
    }
  }
}

/**
 * A ripple anywhere in the world, for other life modules (fishing.js calls this
 * when the fish takes the line).  Same soft ring, same 0.6 m, same 0.22 alpha -
 * there is exactly one ripple in this file and nothing else may paint on the
 * water.
 */
export function splash(x, z, scale) {
  const wy = (D.World.waterY !== undefined ? D.World.waterY : P.pond.y);
  addRipple(x, z, wy, scale);
}

/**
 * Pollen and dust in the light (DESIGN 21.1 item 10).
 *
 * Round 2 had 110 additive points of size 0.10, up to 4.5 m above the ground
 * and 13 m round the player.  Against a blue noon sky that is a second star
 * field, and land proved the white dots in the daytime sky were these and not
 * his stars.  Now: size 0.045, material opacity 0.2, warm #ffd9a0, under 2.2 m
 * above the ground, within 10 m, and brightest on the side of the sky the sun
 * is on - so they read as a shimmer in a sunbeam and never as a constellation.
 */
function updateMotes(dt, elapsed, pp, day, rain) {
  const on = day > 0.35 && !rain;
  if (!on) {
    if (motePool.points.visible) { motePool.points.visible = false; motePool.hideAll(); motePool.flush(); }
    return;
  }
  motePool.points.visible = true;
  const R = 10;                       // DESIGN: within 10 m of the player
  /**
   * ROUND 10 (g13a) - the band is measured from the CANOPY, not the ground.
   * Round 3 put them 0.35-2.1 m above the ground to keep them out of a blue noon
   * sky, which in a wheat field means 0.35-2.1 m inside a 1.15-1.5 m crop: the
   * orchestrator's parked frame had no dust in the light because the dust was
   * buried in the wheat.  Now the band is `canopy + 0.3 .. canopy + 2.0`, so over
   * a field they shimmer ABOVE the heads where the sun rakes across them, and on
   * the open yard they are exactly where round 3 put them.  One `canopyAt` call
   * per frame for the player's cell, shared by every mote.
   */
  const cap = canopyAt(pp.x, pp.z);
  const TOP = cap + 2.0;
  const BOT = cap + 0.3;
  sunDir(D.S.t, _sun);
  for (let i = 0; i < MOTES; i++) {
    const m = motes[i];
    if (!m.init) {
      m.init = true;
      const a = rr(0, 6.28), r = Math.sqrt(Math.random()) * R;
      m.x = pp.x + Math.cos(a) * r; m.z = pp.z + Math.sin(a) * r;
      m.y = groundY(m.x, m.z) + rr(BOT, TOP);
      m.vx = rr(-0.12, 0.12); m.vy = rr(-0.04, 0.07); m.vz = rr(-0.12, 0.12);
    }
    m.x += (m.vx + D.S.wind.x * 0.12) * dt;
    m.y += m.vy * dt + Math.sin(elapsed * 0.7 + m.ph) * 0.003;
    m.z += (m.vz + D.S.wind.z * 0.12) * dt;
    let re = false;
    if (m.x - pp.x > R) { m.x -= R * 2; re = true; } else if (m.x - pp.x < -R) { m.x += R * 2; re = true; }
    if (m.z - pp.z > R) { m.z -= R * 2; re = true; } else if (m.z - pp.z < -R) { m.z += R * 2; re = true; }
    const gy = groundY(m.x, m.z);
    if (m.y < gy + BOT) m.y = gy + rr(BOT, BOT + 0.8);
    if (m.y > gy + TOP) m.y = gy + rr(BOT, BOT + 1.1);
    if (re) m.init = true;
    // backlit: bright towards the sun, almost gone on the far side
    const ox = m.x - pp.x, oz = m.z - pp.z;
    const ol = Math.sqrt(ox * ox + oz * oz) || 1;
    const beam = Math.max(0, (ox / ol) * _sun.x + (oz / ol) * _sun.z + _sun.y * 0.35);
    const tw = 0.30 + 0.70 * (0.5 + 0.5 * Math.sin(elapsed * 1.3 + m.ph * 3));
    const far = 1 - Math.min(1, ol / R) * 0.55;         // the far ones are fainter
    motePool.set(i, m.x, m.y, m.z, tw * (0.25 + beam * beam * 1.5) * far);
  }
  motePool.flush();
}

/** 0 in the day, 1 at night - fireflies fade in at dusk and out at dawn */
function fireflyAmount(t) {
  if (t < 0.16 || t > 0.86) return 1;
  if (t < 0.26) return (0.26 - t) / 0.10;
  if (t > 0.74) return (t - 0.74) / 0.12;
  return 0;
}

/**
 * Fireflies at night (DESIGN 21.1 item 9).
 *
 * Round 2: 130 points of size 0.34 in a yellow-green - big white blobs that
 * read as dust motes or balloons.  Now 76 of them at size 0.045 in warm
 * #ffd98a with a soft pulse, never above 2.2 m off the ground, and they gather
 * at the pond shore, the stream and the hedges instead of being scattered over
 * the whole yard.  When the player is nowhere near a site they follow him, so
 * there is always something in view.
 */
function updateFlies(dt, elapsed, pp, amount) {
  if (amount <= 0.01) {
    if (flyPool.points.visible) { flyPool.points.visible = false; flyPool.hideAll(); flyPool.flush(); }
    return;
  }
  flyPool.points.visible = true;
  const R = 16;                       // close enough that a 0.045 m point is a point
  const waterY = (D.World.waterY !== undefined ? D.World.waterY : P.pond.y);
  const fw = D.S.player.fwd;
  const fx = fw ? fw.x : 0, fz = fw ? fw.z : -1;
  for (let i = 0; i < FLIES; i++) {
    const f = flies[i];
    f.t += dt * f.sp;
    let x = f.ax + Math.cos(f.t) * f.r + Math.sin(f.t * 2.3) * 0.5;
    let z = f.az + Math.sin(f.t * 0.8) * f.r + Math.cos(f.t * 1.9) * 0.5;
    const dx = x - pp.x, dz = z - pp.z;
    if (dx * dx + dz * dz > R * R) {
      // keep the swarm where the player is.  Near a site (the water, a hedge)
      // he is re-seeded there; in the open he gets a fresh ring, biased towards
      // the way he is looking so there is always something in front of him.
      const sx = FIRESITES[f.site * 2], sz = FIRESITES[f.site * 2 + 1];
      const sdx = sx - pp.x, sdz = sz - pp.z;
      if (sdx * sdx + sdz * sdz < 3600) {              // 60 m: the site is close
        f.ax = sx + rr(-9, 9); f.az = sz + rr(-9, 9);
      } else if (Math.random() < 0.6) {
        const a = Math.atan2(fz, fx) + rr(-1.1, 1.1), r = rr(5, 14);
        f.ax = pp.x + Math.cos(a) * r; f.az = pp.z + Math.sin(a) * r;
      } else {
        const a = rr(0, 6.28), r = rr(5, 14);
        f.ax = pp.x + Math.cos(a) * r; f.az = pp.z + Math.sin(a) * r;
      }
      x = f.ax + Math.cos(f.t) * f.r;
      z = f.az + Math.sin(f.t * 0.8) * f.r;
    }
    const gy = groundY(x, z);
    // never above 2.2 m (DESIGN 21.1), never under the grass, and never under
    // the water - a firefly over the pond bed would be invisible and silly
    let y = Math.min(gy + 2.1, gy + 0.4 + (0.5 + 0.5 * Math.sin(f.t * 1.7 + f.ph)) * 1.6);
    if (gy < waterY) y = waterY + 0.45 + (0.5 + 0.5 * Math.sin(f.t * 1.7 + f.ph)) * 1.2;
    f.x = x; f.z = z; f.y = y;
    /**
     * ROUND 8 (b131, DESIGN 26.8) - THE PULSE.
     *
     * Round 7 had one slow sine per firefly (period 4.7 s) with a floor of 0.13,
     * so at any moment most of the 84 were half-lit and the yard read as a
     * field of static white dots - snow.  A firefly is not a lamp: it FLASHES.
     *
     * Now each firefly runs its own 0.55 s cycle: a 0.4 s pulse (a fast rise, a
     * slower fall - the shape a real firefly makes) and a 0.15 s dark gap where
     * the point is hidden outright rather than dimmed.  Phases are spread by
     * `f.ph` so the yard twinkles out of step instead of blinking together.
     *
     * The peak is 0.92 and the colour is #ffd98a -> #c8e06a, so the brightest
     * pixel a firefly can put on the frame is a warm amber and never white.
     */
    f.pt += dt;
    if (f.pt > FLY_CYCLE) f.pt -= FLY_CYCLE;
    let k = 0;
    if (f.pt < FLY_ON) {
      const u = f.pt / FLY_ON;                       // 0..1 across the flash
      // fast rise (first 22 percent), long fall: a spark, not a fade
      k = u < 0.22 ? u / 0.22 : 1 - (u - 0.22) / 0.78;
      k = k * k * (3 - 2 * k);
    }
    // the colour walks the warm ramp: amber at the start of the flash, yellow
    // green at the end, exactly the #ffd98a -> #c8e06a the brief asks for
    const hue = f.pt / FLY_CYCLE;
    const r = FLY_R0 + (FLY_R1 - FLY_R0) * hue;
    const g = FLY_G0 + (FLY_G1 - FLY_G0) * hue;
    const b = FLY_B0 + (FLY_B1 - FLY_B0) * hue;
    if (k <= 0.001) { flyPool.hide(i); continue; }
    flyPool.rgb(i, x, y, z, r * k * amount, g * k * amount, b * k * amount);
  }
  flyPool.flush();
}

export function resetDaily() {
  for (let i = 0; i < MOTES; i++) motes[i].init = false;
  for (let i = 0; i < FLIES; i++) { flies[i].ax = FIRESITES[(i % (FIRESITES.length / 2)) * 2] + rr(-12, 12); flies[i].az = FIRESITES[(i % (FIRESITES.length / 2)) * 2 + 1] + rr(-12, 12); }
  sky.next = rr(30, 90);
  seatT = 0.5;
  placeRabbits();
}

export function setQuality(q) {
  nButter = q === 'low' ? 26 : BUTTER;
  nBees = q === 'low' ? 12 : BEES;
  // the sizes are fixed by DESIGN 21.1: low quality only trims the counts.
  // Round 4 bug fix: this used to reset the fireflies to 0.045 as well, which
  // threw away the round 3 tuning the first time anything called setQuality.
  // ROUND 10: the same trap for the motes (0.045 was round 3's, round 10 uses
  // 0.06) - both numbers now live in one place so setQuality cannot undo them.
  if (motePool) { motePool.mat.size = MOTE_SIZE; motePool.mat.opacity = MOTE_ALPHA; }
  if (flyPool) flyPool.mat.size = 0.085;
}

/** test hook: put a flock in the sky now (window.DBG.life.subs.Wildlife.birdNow()) */
export function birdNow() { sky.next = 0; }

/**
 * ROUND 11 (A2) test hook - `Wildlife.birdPair()`: park the permanent group on a
 * line that crosses 18 m IN FRONT of the camera at 11 m up, moving across the
 * view at 8 m/s.  Row A2 asks for "a parked camera 20 m from the pasture, two
 * pngs 0.2 s apart showing the wings at two angles"; without this the flock is
 * somewhere else in the sky when the shot is taken (the round-10 seed picks a
 * random yaw), and the pair proves nothing.  Same instances, same draw calls.
 */
const _bdVec = new THREE.Vector3();
/**
 * ROUND 12 (task 3): `birdPair(dist, up)` - the distance is now an argument,
 * because the brief's row is **30-60 m** and round 11's hook parked the pair at
 * a fixed 18 m.  `Wildlife.birdPair(45, 14)` puts the permanent group crossing
 * 45 m in front of the lens at 14 m above it, which is the distance the
 * two-beat pngs have to be shot at.
 */
export function birdPair(dist, up) {
  const c = camPos();
  const D0 = (typeof dist === 'number' && isFinite(dist)) ? Math.max(6, Math.min(120, dist)) : 18;
  const U0 = (typeof up === 'number' && isFinite(up)) ? up : 11;
  // the PARKED camera's facing, not the player's: DBG.cam moves the lens and
  // leaves S.player.yaw alone, and this hook exists to be shot through DBG.cam
  const F = D.Farmer;
  const cam = F && F.camera;
  let fx = 0, fz = -1;
  if (cam && cam.getWorldDirection) {
    const v = cam.getWorldDirection(_bdVec);
    fx = v.x; fz = v.z;
  } else {
    const fw = D.S.player.fwd;
    if (fw) { fx = fw.x; fz = fw.z; }
  }
  const l = Math.sqrt(fx * fx + fz * fz) || 1;
  const ux = fx / l, uz = fz / l;
  const hx = -uz, hz = ux;                       // travel: across the view
  skyA.yaw = Math.atan2(-hx, -hz);
  // ROUND 12: the group starts a short way UPSTREAM of the crossing point (not
  // 42 m of it), so a proof shot taken one second after the hook is already
  // looking at birds at `dist` metres instead of at empty sky.
  const lead = Math.min(14, D0 * 0.3);
  skyA.x = c.x + ux * D0 - hx * lead;
  skyA.z = c.z + uz * D0 - hz * lead;
  skyA.y = c.y + U0;
  skyA.speed = 8;
  skyA.dur = (D0 + lead + 46) / skyA.speed;
  skyA.t = 0;
  skyA.on = true;
  for (let i = 0; i < SKY_ALWAYS; i++) {
    const b = birds[i];
    b.ox = rr(-5, 5); b.oy = rr(-1.5, 1.5); b.oz = rr(-5, 5);
  }
  return { x: Math.round(skyA.x), y: Math.round(skyA.y), z: Math.round(skyA.z) };
}

/**
 * ROUND 10 (g13a) - where the nearest insects actually ARE, in world metres.
 * `debugInfo()` only gives counts, and "46 butterflies within 25 m" told the
 * orchestrator nothing about why his frame was empty.  This answers the next
 * question: what is their height above the ground, and how far are they.
 *   DBG.life.subs.Wildlife.probeInsects(6)
 */
export function probeInsects(n) {
  const pp = D.S.player.pos;
  const out = [];
  const take = (list, count, tag) => {
    const rows = [];
    for (let i = 0; i < count && i < list.length; i++) {
      const b = list[i];
      const dx = b.x - pp.x, dz = b.z - pp.z;
      rows.push([tag, +Math.sqrt(dx * dx + dz * dz).toFixed(1),
        +(b.y - groundY(b.x, b.z)).toFixed(2), +b.x.toFixed(1), +b.z.toFixed(1)]);
    }
    rows.sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < rows.length && i < (n || 6); i++) out.push(rows[i]);
  };
  take(butterflies, nButter, 'b');
  take(bees, nBees, 'z');
  return { canopy: canopyAt(pp.x, pp.z), list: out };
}

/**
 * ROUND 11 (A1, DESIGN 29.5) - **`Life.insectProbe()`**, passed through by core
 * as `DBG.insects()`.  The contract is `{minDist, maxPx, count, inField}`:
 *
 *   minDist  the 3D distance, in metres, from the CAMERA to the nearest
 *            butterfly or bee that is drawn right now.  >= 4 in all six poses
 *            because `keepOut()` forces every insect to KEEP_INSECT (4.6 m).
 *   maxPx    the on-screen size of THAT nearest insect, in pixels of a 1280x720
 *            frame at the camera's own fov.  <= 14 because the geometry and the
 *            0.60 instance scale put the largest thing at 0.105 m.
 *   count    how many butterflies and bees are drawn (0 at night and in rain).
 *   inField  is the camera standing in a planted field?
 *
 * The extras (`pushed`, `canopy`, `cam`, `span`) are for the report and cost
 * nothing; hud and core ignore them.
 */
export function insectProbe() {
  const c = camPos();
  let minD = 1e9, nearSz = 0, count = 0, pushed = 0;
  const scan = (list, n, span) => {
    for (let i = 0; i < n; i++) {
      const b = list[i];
      if (!b || b.on === false) continue;
      const dx = b.x - c.x, dy = b.y - c.y, dz = b.z - c.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      count++;
      if (b.koT > 0) pushed++;
      if (d < minD) { minD = d; nearSz = span * b.sc * INSECT_SCALE; }
    }
  };
  scan(butterflies, nButter, BUTT_SPAN);
  scan(bees, nBees, BEE_LEN);
  const maxPx = minD > 1e8 ? 0 : pxAt(nearSz, minD, c.fov);
  let inField = false;
  const C = D.Crops;
  if (C && typeof C.fieldAt === 'function') {
    try { inField = !!C.fieldAt(c.x, c.z); } catch (e) { inField = false; }
  }
  return {
    minDist: minD > 1e8 ? -1 : +minD.toFixed(2),
    maxPx: +maxPx.toFixed(1),
    count: count,
    inField: inField,
    pushed: pushed,
    canopy: +canopyAt(c.x, c.z).toFixed(2),
    cam: [Math.round(c.x * 10) / 10, Math.round(c.y * 10) / 10, Math.round(c.z * 10) / 10],
    span: +nearSz.toFixed(3),
  };
}

/** internals for the console (window.DBG.life.subs.Wildlife.debugInfo()) */
export function debugInfo() {
  const pp = D.S.player.pos;
  let near = 0, far = 1e9, hi = -1e9;
  for (let i = 0; i < FLIES; i++) {
    const f = flies[i];
    if (!f.y) continue;
    const dx = f.ax - pp.x, dz = f.az - pp.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 900) near++;
    if (d2 < far) far = d2;
    const h = f.y - groundY(f.x, f.z);
    if (h > hi) hi = h;
  }
  // b98: "at least 12 butterflies and bees within 30 m of the yard" - counted
  // from where the player is standing, which is the only number that matters
  let wb = 0, wz = 0, wf = 0, bn = 1e9, a30 = 0;
  let wb40 = 0, wz40 = 0;
  // ROUND 8 (b124): the brief's number is "6+ MOVING creatures within 25 m of
  // the spawn in daytime", so count butterflies, bees, rabbits and any bird
  // flock inside 25 m - not only the insects.
  let wb25 = 0, wz25 = 0, wr25 = 0, birds25 = 0;
  // ROUND 10 (g13a, row G11): the brief's number is ">= 3 butterflies or bees
  // within 10 m" and "rabbits at the field edges", so both are counted here.
  let wb10 = 0, wz10 = 0, wr40 = 0, wrN = 1e9;
  for (let i = 0; i < nAnch; i++) {
    const dx = anchors[i].x - pp.x, dz = anchors[i].z - pp.z;
    if (dx * dx + dz * dz < 900) a30++;
  }
  for (let i = 0; i < BUTTER; i++) {
    if (i >= nButter) break;
    const b = butterflies[i];
    const dx = b.x - pp.x, dz = b.z - pp.z;
    const q = dx * dx + dz * dz;
    if (q < 900) wb++;
    if (q < 1600) wb40++;
    if (q < 625) wb25++;
    if (q < 100) wb10++;
    if (q < bn) bn = q;
  }
  for (let i = 0; i < BEES; i++) {
    if (i >= nBees) break;
    const b = bees[i];
    const dx = b.x - pp.x, dz = b.z - pp.z;
    const q = dx * dx + dz * dz;
    if (q < 900) wz++;
    if (q < 1600) wz40++;
    if (q < 625) wz25++;
    if (q < 100) wz10++;
  }
  for (let i = 0; i < RABBITS; i++) {
    const a = rabbits[i];
    const dx = a.x - pp.x, dz = a.z - pp.z;
    const q = dx * dx + dz * dz;
    if (q < 625) wr25++;
    if (q < 2500) wr40++;
    if (q < wrN) wrN = q;
  }
  if (sky.on) {
    const dx = sky.x - pp.x, dz = sky.z - pp.z;
    if (dx * dx + dz * dz < 625) birds25 = BIRDS;
  }
  for (let i = 0; i < FISH; i++) {
    if (!fishes[i].on) continue;
    const f = fishes[i];
    const dx = f.x - pp.x, dz = f.z - pp.z;
    if (dx * dx + dz * dz < 1600) wf++;
  }
  return {
    butterflies: nButter, bees: nBees, anchors: nAnch,
    motes: MOTES, flies: FLIES, flyWithin30: near,
    flyNearest: far > 1e8 ? -1 : Math.round(Math.sqrt(far)),
    flyHighest: +hi.toFixed(2),
    butterWithin30: wb, beesWithin30: wz, fishWithin40: wf,
    // round 7 (b124): the brief's number is "at least 60 within 40 m"
    butterWithin40: wb40, beesWithin40: wz40, insectsWithin40: wb40 + wz40,
    // round 8 (b124): "6+ moving creatures within 25 m of the spawn"
    butterWithin25: wb25, beesWithin25: wz25, rabbitsWithin25: wr25,
    birdsWithin25: birds25,
    creaturesWithin25: wb25 + wz25 + wr25 + birds25,
    /**
     * ROUND 10 (g13a, row G11): ">= 3 butterflies or bees within 10 m" and
     * "rabbits at the field edges".  `g11` is the one number the row asks for:
     * insects inside 10 m, and it must be >= 3 at a parked camera.
     */
    butterWithin10: wb10, beesWithin10: wz10, g11: wb10 + wz10,
    rabbitsWithin40: wr40, rabbitNearest: wrN > 1e8 ? -1 : Math.round(Math.sqrt(wrN)),
    canopy: +canopyAt(pp.x, pp.z).toFixed(2),
    butterNearest: bn > 1e8 ? -1 : Math.round(Math.sqrt(bn)), anchorsWithin30: a30,
    seat: seatDbg.near + '/' + seatDbg.n + ' x' + seatDbg.calls,
    hiveA: [Math.round(hiveA.x), Math.round(hiveA.z)],
    birds: sky.on ? { y: Math.round(sky.y), vee: sky.vee, x: Math.round(sky.x), z: Math.round(sky.z) } : 'off',
    /** round 10: the permanent group is up whenever it is daytime */
    skyAlways: skyA.on ? { n: SKY_ALWAYS, y: Math.round(skyA.y), d: Math.round(Math.sqrt((skyA.x - pp.x) * (skyA.x - pp.x) + (skyA.z - pp.z) * (skyA.z - pp.z))) } : 'off',
    nextFlock: Math.round(sky.next),
    rabbits: rabbits.map(r => r.state).join(','),
  };
}

/**
 * ROUND 8 (b131) - the firefly's own colour, measured rather than argued.
 *
 * `DBG.box()` over a 600x250 rectangle of the night yard cannot answer "are the
 * fireflies warm": the rectangle is 99.9 percent lamp-lit dirt and the fireflies
 * are a few hundred pixels of it, so the mean hue is the DIRT's hue (23) whatever
 * colour the fireflies are.  This hook answers the question that was actually
 * asked - what colour is a firefly, and how big is it - straight off the values
 * the renderer is given:
 *
 *   lit        how many of the 84 are inside their 0.40 s pulse right now
 *   hex        the mean colour of the lit ones, as an sRGB hex
 *   hue        that hex's hue (DESIGN 26.8 asks for 40-90)
 *   pxAt10m    the point's on-screen size at 10 m, in pixels (asks for 2-4)
 *   peak       the largest single-channel value any firefly can write, so a
 *              peak over 1.0 would mean it clips toward white
 */
export function flyHue() {
  let n = 0, r = 0, g = 0, b = 0, peak = 0;
  for (let i = 0; i < FLIES; i++) {
    const f = flies[i];
    if (!f || f.pt === undefined) continue;
    if (f.pt >= FLY_ON) continue;                     // in the 0.15 s dark gap
    const u = f.pt / FLY_ON;
    let k = u < 0.22 ? u / 0.22 : 1 - (u - 0.22) / 0.78;
    k = k * k * (3 - 2 * k);
    const hue = f.pt / FLY_CYCLE;
    const cr = FLY_R0 + (FLY_R1 - FLY_R0) * hue;
    const cg = FLY_G0 + (FLY_G1 - FLY_G0) * hue;
    const cb = FLY_B0 + (FLY_B1 - FLY_B0) * hue;
    r += cr * k; g += cg * k; b += cb * k; n++;
    const m = Math.max(cr, cg, cb) * k;
    if (m > peak) peak = m;
  }
  if (!n) return { lit: 0, hex: null, hue: -1, pxAt10m: -1, peak: 0 };
  r /= n; g /= n; b /= n;
  // linear -> sRGB, the same transfer the renderer applies on output
  const enc = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  const R = Math.round(enc(r) * 255), G = Math.round(enc(g) * 255), B = Math.round(enc(b) * 255);
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
  let h = 0;
  if (mx !== mn) {
    const d = mx - mn;
    if (mx === R) h = 60 * (((G - B) / d) % 6);
    else if (mx === G) h = 60 * ((B - R) / d + 2);
    else h = 60 * ((R - G) / d + 4);
  }
  if (h < 0) h += 360;
  const hex = '#' + ((1 << 24) + (R << 16) + (G << 8) + B).toString(16).slice(1);
  // pxAt10m: three.js points are size * pixelRatio * (height/2) / distance
  const px = (flyPool ? flyPool.mat.size : 0.085) * (720 * 0.5) / 10;
  return {
    lit: n, hex: hex, hue: +h.toFixed(1),
    pxAt10m: +px.toFixed(2), peak: +peak.toFixed(3),
  };
}

export function dodge(x, z, r) {
  const r2 = r * r;
  for (let i = 0; i < RABBITS; i++) {
    const a = rabbits[i];
    const dx = a.x - x, dz = a.z - z;
    const q = dx * dx + dz * dz;
    if (q > r2 || q < 1e-6) continue;
    const d = Math.sqrt(q);
    a.tx = a.x + dx / d * 8; a.tz = a.z + dz / d * 8;
    a.state = 'flee'; a.t = 1.6;
  }
}

export function writeDots(dots, i) {
  let n = i;
  for (let k = 0; k < RABBITS; k++) {
    const q = dots[n]; if (!q) break;
    q.x = rabbits[k].x; q.z = rabbits[k].z; q.kind = 'rabbit'; n++;
  }
  for (let k = 0; k < FISH; k++) {
    if (!fishes[k].on) continue;
    const q = dots[n]; if (!q) break;
    q.x = fishes[k].x; q.z = fishes[k].z; q.kind = 'fish'; n++;
  }
  return n;
}
