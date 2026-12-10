// height.js - owner: land
// The analytic shape of the valley. NO three.js import here on purpose: this file is pure maths
// so it can be unit-tested in node and so nothing has to be initialised before it works.
// terrain.js builds its mesh from groundAt(), crops plant on it, farmer walks on it.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

/* ------------------------------------------------------- world landmarks */
export const POND = { x: -70, z: 120, r: 26, depth: -2.5, water: -0.55 };
export const STREAM = [-60, 150, 0, 132, 60, 112, 140, 96, 240, 90]; // 7 m wide, 1 m deep
/* ROUND 11 (A6): the ridge used to be r = 70 centred at (-104,-124), which put its dome straight
   through the lavender pad's rectangle (x -124..-62, z -96..-50). A flat pad inside a dome is a
   PIT: 8-12 m of vertical-ish wall on every side, and from 15 m the crest over the wall read as a
   floating plate with a gap under it (shots/farm-085402-6091-02.png at (590-970,285-320)). The
   dome is now smaller and 26 m further north (r = 46 at (-108,-150)), so it sits BEHIND the field
   as the ridge it is meant to be: the field keeps its view south over the farm, the pad's 22 m
   feather blends the field into a 2 m bank instead of a wall, and the crest is a hill with a
   grass-and-soil skirt rather than a plate. */
export const RIDGE = { x: -108, z: -150, h: 12, r: 46, sx: 1.5 };   // behind the lavender field
export const MILL_HILL = { x: 120, z: -150, h: 18, r: 62 };
/**
 * Round 3 (brief task 7): the jetty now STARTS ON THE BANK at (-58,97) - the ground there is +0.35 m,
 * dry - and runs 20 m out over the deep water to (-71,113). The deck is walkable: groundAt() reports
 * the deck height inside `hw` metres of the centre line, so farmer's feet stay at 0.30 m on the
 * planks instead of sinking to the -2.5 m bed (life asked twice). The terrain mesh ignores the deck
 * (terrain.js calls groundAt(x, z, false)) so the pond still shows water under the planks.
 */
export const JETTY = { ax: -58, az: 97, bx: -71, bz: 113, y: 0.30, hw: 1.10 };

// Flat building pads: the farmyard and the six fields (DESIGN 1.2 / 1.3). The feather blends the
// pad into the surrounding ground so there is never a step. Applied LAST so buildings sit flat.
export const PADS = [
  // x0,   z0,   x1,  z1, feather
  -34, -30, 34, 30, 12,    // farmyard
  34, 8, 88, 56, 7,        // home wheat
  -34, -92, 26, -46, 8,    // north barley
  96, -34, 142, 16, 7,     // sunflower rise
  44, 74, 96, 120, 7,      // stream corn
  -100, 6, -50, 52, 8,     // stone pumpkins
  -124, -96, -62, -50, 22, // ridge lavender (wide feather: the field sits on the ridge slope)
  // round 2: the cow pasture moved out of the Home Wheat field to here (DESIGN 20.1). Level ground
  // for the fence, the trough and the cows; the surrounding valley floor is already within 0.3 m.
  -37, 61, 1, 97, 9,       // cow pasture
];

function streamDist(x, z) {
  let best = 1e9;
  for (let i = 0; i < 4; i++) {
    const ax = STREAM[i * 2], az = STREAM[i * 2 + 1];
    const ex = STREAM[i * 2 + 2] - ax, ez = STREAM[i * 2 + 3] - az;
    let t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const dx = x - (ax + ex * t), dz = z - (az + ez * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
/** ROUND 10 (g6): exported so terrain.js can paint the stream's wet bed and banks on the REAL
    polyline. Round 5-9's terrain code approximated the stream with the single straight line from
    (-60,150) to (240,90), which is up to 14 m away from the real channel at x = 60 - so the pale
    wet-sand band it painted lay on dry grass as a straight stripe, which is the "thin white wire on
    the grass" of shots/farm-075216-50351-02.png. */
export { streamDist };

/* ------------------------------------------------------------- groundAt() */
/**
 * Terrain height. Pure, allocation free, valid before init().
 * Valley floor y = 0 (+/-1.2 m of gentle undulation) inside r < 165, rolling hills rising to 55 m
 * between r = 165 and 520, the ridge behind the lavender field, the windmill hill, the pond basin
 * and the stream channel.
 */
export function groundAt(x, z, withDeck = true) {
  const r = Math.sqrt(x * x + z * z);
  let h = 0;

  // ---- rolling hills outside the valley floor
  if (r > 150) {
    const rise = smoothstep(165, 500, r);
    const n = 0.5 + 0.5 * Math.sin(x * 0.0131 + 0.7) * Math.cos(z * 0.0117 - 1.1)
      + 0.22 * Math.sin(x * 0.0295 - z * 0.0251 + 2.1);
    h = 54 * rise * (0.38 + 0.68 * n);
    const far = smoothstep(470, 880, r);
    h += 34 * far * (0.40 + 0.60 * Math.sin(x * 0.0069 - 0.3) * Math.cos(z * 0.0061 + 0.9));
  }

  // ---- gentle undulation of the valley floor
  h += 1.2 * (0.62 * Math.sin(x * 0.0312 + 0.4) * Math.cos(z * 0.0271 - 0.9)
    + 0.38 * Math.sin((x + z) * 0.0163 + 2.2)) * (1 - smoothstep(130, 185, r));

  // ---- the ridge behind the lavender field, so that field has a view
  if (x < -20 && z < -40) {
    const dx = (x - RIDGE.x) / RIDGE.sx, dz = z - RIDGE.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < RIDGE.r) { const w = 1 - d / RIDGE.r; h += RIDGE.h * w * w * (3 - 2 * w); }
  }

  // ---- the hill under the windmill
  if (x > 30 && z < -60) {
    const dx = x - MILL_HILL.x, dz = z - MILL_HILL.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < MILL_HILL.r * MILL_HILL.r) {
      const w = 1 - Math.sqrt(d2) / MILL_HILL.r;
      h += MILL_HILL.h * w * w * (3 - 2 * w);
    }
  }

  // ---- pond basin, depressed to -2.5 m with a smooth rim
  if (x > -112 && x < -28 && z > 78 && z < 162) {
    const dx = x - POND.x, dz = z - POND.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < 34) {
      /* ROUND 11 (A4): "a hard grass cliff at the far shore". The basin used to climb 2.64 m over
         12 m (a 15 degree bank) and its rim faded over only 9 m, so the terrain's 12-16 m radial
         facets at r = 140 cut the bank into steps and the far shore read as a cliff with a dirt
         band under it. The climb is now 1.95 m over 12.6 m (9 degrees) and the rim fades over
         10 m, so every facet is under a metre and the shore is a bank; the waterline moves out to
         d = 22.6, which the 1.20 x POND.r disc still covers with 8 m to spare. */
      const w = 1 - smoothstep(24, 34, d);
      h = mix(h, POND.depth + 2.6 * smoothstep(10, 30, d), w);
    }
  }

  // ---- stream channel, depressed to -1.15 m (before the pads so the fields stay flat)
  /* ROUND 11 (A5, DESIGN 29.2): ">= 2 m of width so it reads as water at 10 m and 30 m". Round 10
     carved -1.0 m inside 3.6 m blending back by 9.6 m, which on a valley floor that undulates by
     +/-1.2 m put the waterline 5-7 m from the centre line in places and NOTHING at all in others
     (the floor above +0.45 m never crosses -0.55 m), so from 30 m the stream was a flat blue wire
     with hard straight edges (shots/farm-085529-7639-02.png). The channel is now deeper and its
     shoulders tighter: -1.15 m inside 2.5 m, back to the floor by 6.5 m, so the waterline is a
     stable ~4.5 m from the centre line almost everywhere - 9 m of water - and the ribbon's outer
     columns (HALF 9.0 in water.js) always land on dry bank. */
  if (z > 60 && x > -85 && x < 265) {
    const sd = streamDist(x, z);
    if (sd < 9) h = mix(h, -1.15, 1 - smoothstep(2.5, 6.5, sd));
  }

  // ---- the jetty deck (round 3): a walkable 2.2 m wide boardwalk over the pond. Only queried by
  //      farmer/life; the terrain mesh passes withDeck=false so the water still shows underneath.
  if (withDeck) {
    const ex = JETTY.bx - JETTY.ax, ez = JETTY.bz - JETTY.az;
    const t = clamp(((x - JETTY.ax) * ex + (z - JETTY.az) * ez) / (ex * ex + ez * ez), 0, 1);
    const dx = x - (JETTY.ax + ex * t), dz = z - (JETTY.az + ez * t);
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < JETTY.hw + 1.2) {
      const w = 1 - smoothstep(JETTY.hw, JETTY.hw + 1.2, d);
      if (h < JETTY.y) h = mix(h, JETTY.y, w);
    }
  }

  // ---- flat pads (farmyard + fields) - last, so everything built on them is level
  for (let i = 0; i < PADS.length; i += 5) {
    const dx = PADS[i] - x, dx2 = x - PADS[i + 2];
    const dz = PADS[i + 1] - z, dz2 = z - PADS[i + 3];
    const ox = dx > 0 ? dx : dx2, oz = dz > 0 ? dz : dz2;
    if (ox > 0 || oz > 0) {
      const d = Math.sqrt(ox * ox + oz * oz);
      /* ROUND 11 (A6, DESIGN 29.2): the feather used to MULTIPLY the natural height by
         w*w*(3-2*w) with w = 1 - d/feather, which is 1 at the pad's own edge and 0 at the feather's
         outer edge. So every pad on sloped ground dug a moat ring around itself down to zero and
         left the ground beyond the moat at its natural height - a plate with a vertical cliff and
         a gap under it. That is the floating ridge plate at (-104,-124): the lavender pad's 22 m
         feather cut the ridge crest down to 0 in a ring and left the crest standing 12 m above it.
         The blend now runs the other way - 0 at the pad's edge (continuous with the flat pad) and
         1 at the feather's outer edge (the natural ground) - so a pad on a slope becomes a terrace
         with a graded bank instead of a hole with a moat. */
      if (d < PADS[i + 4]) { const t = d / PADS[i + 4]; h *= t * t * (3 - 2 * t); }
    } else {
      h = 0;
    }
  }
  return h;
}

/** Height range of a small area (used to sink buildings into the ground). */
export function groundRange(x, z, rx, rz) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const y = groundAt(x + Math.cos(a) * rx, z + Math.sin(a) * rz);
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  const c = groundAt(x, z);
  if (c < lo) lo = c;
  if (c > hi) hi = c;
  return { lo, hi };
}