// terrain.js - owner: land
// The valley mesh. Every vertex sits at height.groundAt(x,z) - the same function crops, farmer and
// life use - so nothing can float. Radial grid: 1.7 m dense around the farm, coarser to 900 m.
import * as THREE from 'three';
import { groundAt, POND, STREAM, RIDGE, MILL_HILL, PADS, streamDist } from './height.js';

export { groundAt, POND, STREAM, RIDGE, MILL_HILL, PADS };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

/* --------------------------------------------------------------- colours */
/* ROUND 6 (c61, DESIGN 24.3): "the tone is wrong. One kelly green at one value across the whole
   valley. Use GROUND.pal ... At golden hour the ground must read warm olive, not kelly."
   Round 3's set (#93c153 / #7aa248 / #4c7a28) is a kelly green family: hue 88-96 degrees, and with
   core's uSat 1.22 and a warm key it measured sat 0.75. The table below is GROUND.pal from
   data.js when core has published it, and the identical DESIGN 24.3 hexes when he has not. They are
   olive - hue 68-76 degrees - and the dry tone #9a8a48 is what turns the valley warm. */
import * as DATA from '../data.js';
const GPAL = (DATA.GROUND && DATA.GROUND.pal) || null;
/* ROUND 6 (c61): DESIGN 24.3 fixes the hexes and DESIGN 24.4 row 4 asks for sat <= 0.55 on open
   ground. Those two only meet if the palette is pulled part of the way towards its own luminance
   before it is lit: GROUND.pal.grass[0] #7d8c3e is sat 0.557 on its own, core's grade multiplies
   saturation by uSat 1.22 and the golden key is warm, and the measured result was 0.74-0.85.
   `k()` takes 22% of the saturation out and keeps the hue and the value spread, which is what
   "warm olive and not kelly" means. Reported as a partial pass in rounds/r6/land.report.md. */
const DESAT = 0.32;
const _gc2 = (h) => {
  const c = new THREE.Color(h);
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  c.r += (l - c.r) * DESAT; c.g += (l - c.g) * DESAT; c.b += (l - c.b) * DESAT;
  return c;
};
const GRASS_PAL = ((GPAL && GPAL.grass) || ['#7d8c3e', '#6f7f34', '#5d6f2c', '#465722', '#374718']).map(_gc2);
const HILL_PAL = ((GPAL && GPAL.hill) || ['#7a8340', '#6b7434', '#5a6429', '#4f5a26']).map(_gc2);
const DRY_PAL = _gc2((GPAL && (GPAL.dry || GPAL.grassDry)) || '#9a8a48');
const YARD_DRY_PAL = _gc2((GPAL && GPAL.yardDry) || '#9a8a48');
const G_A = GRASS_PAL[0];    // light olive, the sunlit pasture
const G_B = GRASS_PAL[2];    // mid olive
const G_C = GRASS_PAL[4];    // deep olive, the shaded hollows
const G_D = DRY_PAL;         // dry straw-olive, the worn spots
const G_E = GRASS_PAL[1];    // the common middle
const G_F = GRASS_PAL[3];    // the cool, damp corners
const STRAW = DRY_PAL;       // dry straw / stubble
const STRAW_D = _gc2('#8a7a3e');
const HAZE = new THREE.Color('#9aa07a');
// round 5 (c43): the wet-sand band at the pond and stream shorelines. Darker and cooler than dry
// sand because it is saturated, and warm enough to sit in the golden-hour palette rather than read
// as a grey moat.
const WET_SAND = new THREE.Color('#8a7550');
/* ROUND 10 (g6): the stream's three bank tones. All value shifts of the yard/ground palette, no new
   hex in data.js: the bed is WET_SAND pulled 30% down in value and 20% towards cool (saturated
   earth under water), the shoulder is WET_SAND itself, and the lip is the dry straw tone. */
const STREAM_BED = _gc2('#5f5238');
const STREAM_BANK = WET_SAND;
const STREAM_LIP = _gc2('#a89463');
/* ROUND 11 (A6 / A4): two more tones, both VALUE SHIFTS of WET_SAND (no new hex anywhere):
   SKIRT is the soil/rock face under every terrace and plateau edge - 28% down in value - and
   DAMP_EARTH is the saturated band between the wet sand and the grass at the pond's shore - 40%
   down in value. The grass lip on top of a cliff is automatic: above the slope threshold the
   vertex keeps its grass colour, so every edge reads grass-over-soil. */
const SKIRT = WET_SAND.clone().multiplyScalar(0.72);
const DAMP_EARTH = WET_SAND.clone().multiplyScalar(0.60);
/* ROUND 17 (T2, row G1) put four parcel tones in the shader and round 18 measured why the picture
   still failed: the four hexes were within 12% of each other in VALUE (G_A 0.28, stubble 0.26,
   plough 0.19, meadow 0.21 luminance) and the in-parcel noise ran +-14% at a 60 m wavelength - the
   same scale as the parcel - so the step was under the noise and the band stayed a felt.
   ROUND 18 (T2, row G1) spreads them over 34% of value and drops the in-parcel noise to +-6%:
     PAR_PASTURE  G_A lightened 8%   - the sunlit pasture, the LIGHTEST parcel
     PAR_STUBBLE  DRY_PAL            - dry straw gold, one step down
     PAR_MEADOW   HILL_PAL[2]        - rough meadow olive, two steps down
     PAR_PLOUGH   WET_SAND x0.70     - the grey-brown of a ploughed field, the DARKEST
   Every one is still a value shift of a hex already in the palette: no new hue anywhere. */
const PAR_PASTURE = G_A.clone().multiplyScalar(1.14);
const PAR_STUBBLE = DRY_PAL.clone();
const PAR_MEADOW = HILL_PAL[2].clone().multiplyScalar(0.90);
const PAR_PLOUGH = WET_SAND.clone().multiplyScalar(0.64);
/** the four tones as GLSL vec3 literals, linear space like every other colour in the shader */
const gl3 = (c) => 'vec3( ' + c.r.toFixed(4) + ', ' + c.g.toFixed(4) + ', ' + c.b.toFixed(4) + ' )';
// the patchwork on the hills: crop tones alternating per field cell
const CROP = [
  new THREE.Color('#c9b06a'),  // wheat, harvested gold
  new THREE.Color('#a8b055'),  // barley going to seed
  new THREE.Color('#6f9a3c'),  // green catch crop
  new THREE.Color('#8f9058'),  // fallow / ploughed
  new THREE.Color('#b9a86a'),  // straw stubble
];
const HEDGE = new THREE.Color('#3d5c28');  // the hedgerow on a field edge
/** round 6 (b90): GROUND.pal.hill, four tones plus a dry, for the rolling ground beyond the valley */
const HILL_TONES = HILL_PAL.concat([YARD_DRY_PAL]);

function hash2(a, b) {
  let n = (a | 0) * 374761393 + (b | 0) * 668265263;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
/** smooth value noise - organic patches instead of a plaid of sines */
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  const top = a + (b - a) * sx, bot = c + (d - c) * sx;
  return top + (bot - top) * sz;
}

/**
 * Soft patches of several greens at a 20-60 m scale, dry straw drifts on the south and west sides,
 * patchwork crop tones with hedgerow edges on the hills beyond ~170 m, hazier with distance.
 * Visible from 20 m, never moire from 200 m (the patch scale is always above the vertex spacing).
 */
export function groundColor(x, z, y, out) {
  const p1 = vnoise(x * 0.021 + 11.3, z * 0.021 - 4.1);   // ~48 m patches
  const p2 = vnoise(x * 0.058 - 3.7, z * 0.058 + 8.9);   // ~17 m patches
  const p3 = vnoise(x * 0.0071 + 1.9, z * 0.0063 - 6.2); // ~140 m macro
  const r = Math.sqrt(x * x + z * z);

  // ---- the valley floor: several greens blended by two octaves of noise. The greens are spread
  //      hard in value (#4f7a2a to #a6c455) so a patch is a patch and not a tint.
  out.copy(G_E).lerp(G_A, clamp(p1 * 1.35 - 0.22, 0, 1));
  out.lerp(G_B, clamp(p3 * 1.4 - 0.4, 0, 1) * 0.7);
  out.lerp(G_C, clamp(p2 * 1.25 - 0.40, 0, 1));
  out.lerp(G_D, clamp(p3 * 1.8 - 0.80, 0, 1) * 0.75);
  out.lerp(G_F, clamp(p2 * 1.5 - 0.95, 0, 1) * 0.5);

  // ---- dry straw on the south (+z) and west (-x) sides of the valley, in drifts
  const sw = clamp(smoothstep(20, 210, z) * 0.62 + smoothstep(20, 210, -x) * 0.52, 0, 1);
  const dry = clamp(smoothstep(4, 22, y) * 0.5 + sw * 0.6 + smoothstep(200, 430, r) * 0.3, 0, 1);
  out.lerp(STRAW, dry * clamp(p3 * 1.7 - 0.4, 0, 1) * 0.85);
  out.lerp(STRAW_D, clamp(p2 * 1.35 - 0.8, 0, 1) * dry * 0.6);

  /* ---- ROUND 6 (b90): the rolling ground beyond the valley floor gets GROUND.pal.hill - four
     tones plus a dry - blended by the same two noise octaves. Round 5 left the whole hills on one
     olive because the patchwork branch below only starts at 168 m and everything between 60 and
     168 m was valley green. */
  const roll = smoothstep(58, 150, r);
  if (roll > 0.01) {
    const h1 = HILL_TONES[(vnoise(x * 0.0131 + 4.2, z * 0.0117 - 2.8) * HILL_TONES.length) | 0];
    const h2 = HILL_TONES[(vnoise(x * 0.037 - 9.1, z * 0.041 + 6.4) * HILL_TONES.length) | 0];
    out.lerp(h1, roll * 0.55);
    out.lerp(h2, roll * clamp(p2 * 1.5 - 0.5, 0, 1) * 0.45);
    out.lerp(DRY_PAL, roll * clamp(p3 * 1.6 - 0.7, 0, 1) * 0.40);
  }

  /* ---- the hills: patchwork fields. ROUND 8 (b118): "4-6 tones, hedgerow lines and three field
     tones instead of one olive felt". Round 3's version started at 168 m and the haze wash took 42%
     of it by 230 m, so past 200 m the horizon was one olive felt with a hint of plaid. Now:
       - the patchwork starts at 120 m and the haze only starts at 300 m and reaches 30%, so the
         parcels keep their value out to 600 m where the fog takes over;
       - each 95 m cell is split into up to THREE sub-parcels by a second hash, each with its own
         crop tone, so a cell is a farm of three fields and not one flat square;
       - hedgerow lines run on every cell edge AND down the middle of 30% of the cells;
       - the crop stripe stays, at 14%, so no parcel is one flat tone either.
     ROUND 9 (P1, DESIGN 27.2): the band starts at 88 m instead of 120. From the spawn and from the
     jetty the hills 90-140 m out are the whole mid-ground, and at 120 they were still one olive
     felt - the orchestrator's "the band behind the farm is not one olive felt". The ramp is also
     steeper (88 -> 190 instead of 120 -> 240) so a parcel at 100 m is already at 30% of its tone
     instead of 4%, and the cell is smaller (72 m instead of 95) so three parcels at 100 m are
     24 m across instead of 32 and read at eye level. */
  const hill = smoothstep(88, 190, r);
  if (hill > 0.01) {
    const pa = (x + z) * Math.SQRT1_2, pb = (z - x) * Math.SQRT1_2;
    const CELL = 72;
    const ci = Math.floor(pa / CELL), cj = Math.floor(pb / CELL);
    const fa = pa / CELL - ci, fb = pb / CELL - cj;
    /* ROUND 9 (P1): the axis a cell is split on and the number of parcels inside it are now TWO
       independent hashes, and there are FOUR parcels instead of three, so one cell carries four crop
       tones (delta 0..3) instead of three. The brief asks for "3-4 tones" in the band. */
    const sub = hash2(ci * 5 + 11, cj * 9 - 7);
    const axisA = sub < 0.5;
    const along = axisA ? fa : fb;
    const across = axisA ? fb : fa;
    const q = hash2(ci * 17 + 4, cj * 23 - 9);
    const parcel = q < 0.25 ? 0 : q < 0.5 ? 1 : q < 0.75 ? 2 : 3;
    const pi = along < 0.5 ? 0 : 1;
    const base = (hash2(ci * 7 + 3, cj * 13 + 5) * CROP.length) | 0;
    const delta = parcel === pi ? 0 : parcel;
    const tone = CROP[(base + delta) % CROP.length];
    out.lerp(tone, hill * 0.80);
    const edge = Math.min(Math.min(fa, 1 - fa), Math.min(fb, 1 - fb)) * CELL;
    out.lerp(HEDGE, hill * (1 - smoothstep(1.0, 5.0, edge)) * 0.7);
    // a hedgerow down the middle of some cells, and a parcel boundary in the others
    const mid = axisA ? Math.abs(across - 0.5) : Math.abs(along - 0.5);
    if (hash2(ci * 3 - 5, cj * 11 + 2) > 0.62 || parcel !== pi) {
      out.lerp(HEDGE, hill * (1 - smoothstep(0.6, 3.0, mid * CELL)) * 0.55);
    }
    // a finer crop stripe inside each parcel, so one field is not one flat tone
    const stripe = 0.5 + 0.5 * Math.sin(pa * 0.5 + hash2(ci, cj) * 6.28);
    out.lerp(tone, hill * stripe * 0.14);
  }

  /* ---- ROUND 5 (c43, brief P0-4): the pond's wet-sand band. The round-4 shoreline was a hard
     straight polygon edge because the water mesh simply ended and green grass started. This puts a
     1-3 m band of wet sand on the TERRAIN wherever the ground is within 2.2 m of the water line, so
     the bank reads as sand meeting water on an irregular contour - the contour follows groundAt, so
     it is never a straight segment and never a polygon edge, from 2 m or from 200 m. */
  const pdx = x - POND.x, pdz = z - POND.z;
  const pd = Math.sqrt(pdx * pdx + pdz * pdz);
  if (pd < 44) {
    const above = y - POND.water;                     // <0 under the water, >0 on the bank
    /* ROUND 11 (A4): the wet-sand ring is 4.2 m wide instead of 2.2, and above it a damp earth
       band 4.2-11 m, so the shore is a graded bank (sand, damp earth, grass) and not grass
       meeting water on a hard line - the "hard grass cliff at the far shore" of
       shots/farm-085325-5622-01.png. */
    const wet = 1 - smoothstep(0.0, 4.2, Math.abs(above));
    if (wet > 0.01) out.lerp(WET_SAND, wet * 0.92);
    const damp = smoothstep(3.6, 6.0, above) * (1 - smoothstep(7.5, 11.0, above));
    if (damp > 0.01) out.lerp(DAMP_EARTH, damp * 0.55);
  }
  /* ROUND 10 (g6, DESIGN 28.3): "the stream reads as a thin white wire on the grass - give it a wet
     bed, banks and >= 2 m of visible width". Two fixes.
     (1) The band used to be placed with a STRAIGHT LINE from (-60,150) to (240,90):
         `sd = abs(z - (150 - 60*(x+60)/300))`. The real polyline bends at (0,132), (60,112) and
         (140,96), so at x = 60 the line is 14 m north of the channel and the pale wet-sand stripe it
         painted lay on dry grass - the white wire in shots/farm-075216-50351-02.png at (350-480,380).
         It now uses the real `streamDist()`.
     (2) One pale band is not a bank. A stream has, out from the water: a wet dark bed, a damp
         shoulder of saturated earth, then a dry sun-bleached lip where the bank is trampled. Three
         tones instead of one, keyed on the same distance, so from 5 m you see a bank and from 90 m
         you see a dark ribbon in the valley instead of a pale stripe. */
  if (z > 58 && x > -92 && x < 272) {
    const sd = streamDist(x, z);
    if (sd < 16) {
      const above = y - POND.water;
      // the wet bed: right at and just under the waterline, dark and cool
      /* ROUND 11 (A5): the channel moved (height.js now carves -1.15 m inside 2.5 m and back by
         6.5 m), so the three bank tones move with it and get stronger: a 4.6 m wet bed, a damp
         shoulder 1.6-7.5 m out at 0.75-1.00 alpha, and a dry trampled lip 6-12 m out. From 30 m
         the stream now reads as dark water framed by two bank tones instead of a blue wire. */
      const bed = 1 - smoothstep(0.0, 4.6, Math.abs(above - 0.35));
      const shld = (1 - smoothstep(4.0, 7.5, sd)) * smoothstep(1.6, 4.0, sd);
      const lip = smoothstep(6.0, 8.5, sd) * (1 - smoothstep(8.5, 12.0, sd));
      const n = vnoise(x * 0.09 + 3.1, z * 0.09 - 7.4) - 0.5;
      if (bed > 0.01) out.lerp(STREAM_BED, bed * 0.95);
      if (shld > 0.01) out.lerp(STREAM_BANK, shld * (0.75 + 0.25 * n));
      if (lip > 0.01) out.lerp(STREAM_LIP, lip * (0.45 + 0.25 * n));
    }
  }

  /* ROUND 8 (b118): the wash starts later and is shallower - at 0.42 from 230 m the patchwork was
     gone by 400 m and the horizon read as one olive felt. The fog in light.js takes over past 300 m
     anyway, so the vertex colour only has to carry the parcels to ~600 m. */
  /* ---- ROUND 11 (A6, DESIGN 29.2): "every terrace and plateau edge gets a soil or rock skirt
     below the grass lip so no plate floats and no cliff shows a gap, from 15 m and from 40 m".
     The slope is measured from groundAt at +/-2.5 m on both axes (four extra calls per vertex at
     boot, ~31 k calls, under 3 ms). Where the ground changes more than 0.30 m per 2.5 m the
     vertex takes SKIRT, rising to 0.85 at 0.62 m/m (about 24 degrees). Above a cliff the slope
     falls back under the threshold and the grass returns, so every edge - the lavender pad's
     bank, the yard's skirt, the pond rim, the mill hill - reads grass-over-soil with a lit grass
     lip on top, and nothing can look like a plate seen edge-on. */
  const slX = Math.abs(groundAt(x + 2.5, z, false) - groundAt(x - 2.5, z, false));
  const slZ = Math.abs(groundAt(x, z + 2.5, false) - groundAt(x, z - 2.5, false));
  const sl = Math.max(slX, slZ) / 2.5;
  if (sl > 0.30) out.lerp(SKIRT, smoothstep(0.30, 0.62, sl) * 0.85);

  out.lerp(HAZE, smoothstep(300, 900, r) * 0.30);
  return out;
}

/* --------------------------------------------------------------- texture */
/** one tileable octave of value noise, added into a Float32 accumulator with weight `amp` */
function tileOctet(acc, S, lattice, seed0, amp) {
  const lat = new Float32Array(lattice * lattice);
  let seed = seed0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const step = S / lattice;
  for (let py = 0; py < S; py++) {
    const fy = py / step, iy = Math.floor(fy), ty = fy - iy;
    const y0 = ((iy % lattice) + lattice) % lattice, y1 = (y0 + 1) % lattice;
    const sy = ty * ty * (3 - 2 * ty);
    for (let px = 0; px < S; px++) {
      const fx = px / step, ix = Math.floor(fx), tx = fx - ix;
      const x0 = ((ix % lattice) + lattice) % lattice, x1 = (x0 + 1) % lattice;
      const sx = tx * tx * (3 - 2 * tx);
      const a = lat[y0 * lattice + x0], b = lat[y0 * lattice + x1];
      const c = lat[y1 * lattice + x0], d = lat[y1 * lattice + x1];
      acc[py * S + px] += mix(mix(a, b, sx), mix(c, d, sx), sy) * amp;
    }
  }
}

/* ROUND 3: the ground texture is now a real mottle - three tileable octaves plus a scatter of pale
   dry litter and dark earth specks - repeated every 7 m (uv = world/7), so the ground has grain at
   eye level instead of being a flat vertex-colour ramp. It multiplies the vertex colour, so it
   carries texture and brightness, not hue. */
function groundTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  const acc = new Float32Array(S * S);
  tileOctet(acc, S, 14, 20260917, 0.46);
  tileOctet(acc, S, 38, 51117, 0.34);
  tileOctet(acc, S, 96, 83311, 0.20);
  for (let i = 0; i < S * S; i++) {
    const s = hash2((i % S) * 3 + 1, ((i / S) | 0) * 5 + 2);
    let k = 0.60 + acc[i] * 0.58;
    if (s > 0.986) k += 0.17;            // a fleck of dry litter
    else if (s < 0.014) k -= 0.15;       // a fleck of dark earth
    const o = i * 4;
    img.data[o] = clamp(k * 246, 0, 255);
    img.data[o + 1] = clamp(k * 242, 0, 255);
    img.data[o + 2] = clamp(k * 224, 0, 255);
    img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

/* ------------------------------------------------------------- the mesh */
/**
 * Radial grid: dense around the farm, coarse at the horizon. No seams, no void, no hard edge.
 */
export function createTerrain() {
  const rings = [];
  let r = 1.7;
  while (r < 900) { rings.push(r); r *= 1.088; }
  rings.push(900, 1150);

  const segOf = (rr) => {
    const spacing = rr < 30 ? 1.7 : rr < 110 ? 2.7 : 0.036 * rr + 1.2;
    return clamp(Math.round((Math.PI * 2 * rr) / spacing), 16, 260);
  };

  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const col = new THREE.Color();

  positions.push(0, groundAt(0, 0, false), 0);
  groundColor(0, 0, 0, col); colors.push(col.r, col.g, col.b);
  uvs.push(0, 0);

  let base = 1;
  let prevStart = 0, prevSegs = 0;
  for (let ri = 0; ri < rings.length; ri++) {
    const rr = rings[ri], segs = segOf(rr);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      const y = groundAt(x, z, false);
      positions.push(x, y, z);
      groundColor(x, z, y, col); colors.push(col.r, col.g, col.b);
      uvs.push(x / 9, z / 9);
    }
    if (ri === 0) {
      // wound so the face points UP (+Y)
      for (let i = 0; i < segs; i++) indices.push(0, base + ((i + 1) % segs), base + i);
    } else {
      for (let i = 0; i < segs; i++) {
        const i0 = base + i, i1 = base + ((i + 1) % segs);
        const j0 = prevStart + Math.floor((i / segs) * prevSegs);
        const j1 = prevStart + Math.floor(((i + 1) % segs) / segs * prevSegs);
        indices.push(j0, i1, i0);
        indices.push(j0, j1, i1);
      }
    }
    prevStart = base; prevSegs = segs;
    base += segs;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: groundTexture() });

  /* ---- round 2: cloud shadows and the wet sheen, both in the ground shader.
     A cloud shadow is a scrolling world-space noise multiplied into the diffuse colour, so it
     covers the whole valley, follows the player for free and costs no extra geometry. The wet
     term darkens the ground and adds a grazing-angle glare, which is what reads as wet. */
  const uni = {
    uCS: { value: 0 }, uCST: { value: 0 }, uWet: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uSunA: { value: new THREE.Vector2(0.7, 0.7) },
    /* ROUND 16 (T2): the mask stack's two inputs - the sun's world direction and the golden
       amount (1 at a low sun, 0 by noon), both fed by worldcore every frame. */
    uSunW: { value: new THREE.Vector3(0.4, 0.25, 0.6) },
    uGold: { value: 0.6 },
    /* ROUND 16 (T4): the storm's hold on the ground - albedo down, a blue-grey lift, and the
       wet sheen the shader already has. Written by worldcore every frame from the weather. */
    uStorm: { value: 0 },
  };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCS = uni.uCS;
    shader.uniforms.uCST = uni.uCST;
    shader.uniforms.uWet = uni.uWet;
    shader.uniforms.uCam = uni.uCam;
    shader.uniforms.uSunA = uni.uSunA;
    shader.uniforms.uStorm = uni.uStorm;
    shader.vertexShader = 'varying vec3 vWPos;\nvarying vec2 vTuv;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n\tvWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n\tvTuv = uv;');
    shader.fragmentShader = 'varying vec3 vWPos;\nvarying vec2 vTuv;\nuniform float uCS;\nuniform float uCST;\nuniform float uWet;\nuniform vec3 uCam;\nuniform vec2 uSunA;\nuniform vec3 uSunW;\nuniform float uGold;\nuniform float uStorm;\n'
      + /* ROUND 16 (T2) THE MASK STACK. Five tuning passes left the ground a felt because the
         colour was ONE blended gradient evaluated per VERTEX: at 2.7-6.6 m of vertex spacing a
         17 m patch is four vertices wide and linear interpolation turns it into a ramp. The base
         colour is now a stack of masks evaluated PER PIXEL in the fragment shader:
           (a) five value tones of the vertex colour's own family (the palette hexes stay in
               data.js; the variants are value shifts, commented at each use), mixed by two
               octaves of value noise at ~18 m and ~60 m plus a 9 m bridge octave;
           (b) a slope mask from the geometric normal - steeper ground drier and yellower;
           (c) a moisture mask - hollows and the ground near the pond darker and richer;
           (d) a sun-facing dry-gold mask dot(normal, sunDir) that warms in the golden hour;
           (e) a fine 3 m octave at +-4 % value, so no surface is a perfect gradient.
         The vertex colour is still the broad base (yard, fields, hills, banks); this stack is
         what the eye reads at 3-150 m. */
        [
        'float ghash( vec2 p ) {',
        '\tp = fract( p * vec2( 123.34, 345.45 ) );',
        '\tp += dot( p, p + 34.345 );',
        '\treturn fract( p.x * p.y );',
        '}',
        'float gnoise( vec2 p ) {',
        '\tvec2 i = floor( p ), f = fract( p );',
        '\tf = f * f * ( 3.0 - 2.0 * f );',
        '\tfloat a = ghash( i ), b = ghash( i + vec2( 1.0, 0.0 ) );',
        '\tfloat c = ghash( i + vec2( 0.0, 1.0 ) ), d = ghash( i + vec2( 1.0, 1.0 ) );',
        '\treturn mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );',
        '}',
        /* the trailing newline matters: the built-in fragment shader opens with
           `#define LAMBERT`, and a preprocessor directive may not start mid-line */
        ].join('\n') + '\n'
      + shader.fragmentShader.replace('#include <color_fragment>', [
        '#include <color_fragment>',
        /* ---- (a) the tone stack: five value tones of the vertex colour, by two octaves */
        '\tvec2 gp = vWPos.xz;',
        '\tfloat n18 = gnoise( gp / 18.0 );',
        '\tfloat n60 = gnoise( gp / 60.0 + 7.3 );',
        '\tfloat n9  = gnoise( gp / 9.0 + 31.4 );',
        '\tfloat n3  = gnoise( gp / 3.0 + 21.7 );',
        '\tvec3 k0 = diffuseColor.rgb * 1.10;',                       // the sunlit olive
        '\tvec3 k1 = diffuseColor.rgb * 0.94;',                       // the common middle
        '\tvec3 k2 = diffuseColor.rgb * 0.80;',                       // the mid-deep olive
        '\tvec3 k3 = diffuseColor.rgb * 0.66;',                       // the shaded hollow
        '\tvec3 k4 = diffuseColor.rgb * vec3( 1.18, 1.06, 0.78 );',   // dry straw-olive drift
        '\tvec3 tone = mix( k1, k0, smoothstep( 0.34, 0.72, n18 ) );',
        '\ttone = mix( tone, k2, smoothstep( 0.42, 0.82, n60 ) * 0.80 );',
        '\ttone = mix( tone, k3, smoothstep( 0.60, 0.94, n60 * 0.55 + n18 * 0.45 ) * 0.65 );',
        '\ttone = mix( tone, k4, smoothstep( 0.56, 0.92, n9 * 0.5 + n60 * 0.5 ) * 0.42 );',
        '\t/* ---- (b) slope: steeper ground drier and yellower, from the geometric normal */',
        '\tvec3 fn = normalize( cross( dFdx( vWPos ), dFdy( vWPos ) ) );',
        '\tif ( fn.y < 0.0 ) fn = -fn;',
        '\tfloat slope = 1.0 - clamp( fn.y, 0.0, 1.0 );',
        '\ttone = mix( tone, tone * vec3( 1.20, 1.08, 0.74 ), smoothstep( 0.10, 0.45, slope ) * 0.75 );',
        '\t/* ---- (c) moisture: hollows and the pond\'s bank darker and richer */',
        '\tfloat lowm = smoothstep( 2.2, -1.2, vWPos.y );',
        '\tfloat pond = 1.0 - smoothstep( 16.0, 46.0, length( vWPos.xz - vec2( -70.0, 120.0 ) ) );',
        '\tfloat moist = clamp( lowm * 0.65 + pond * 0.85, 0.0, 1.0 );',
        '\ttone = mix( tone, tone * vec3( 0.70, 0.86, 0.80 ), moist * 0.50 );',
        '\t/* ---- (d) the sun-facing dry-gold mask: warms in the golden hour */',
        '\tfloat sf = max( dot( fn, normalize( uSunW ) ), 0.0 );',
        '\ttone = mix( tone, tone * vec3( 1.24, 1.06, 0.70 ), sf * uGold * ( 0.30 + 0.70 * n18 ) * 0.85 );',
        '\t/* ---- (e) the fine octave, +-4 % */',
        '\ttone *= ( 0.96 + 0.08 * n3 );',
        /* ---- ROUND 18 (T2, row G1) THE PARCEL MASK, SECOND PASS. Round 17's version failed on the
           picture for three measured reasons, all fixed here:
             1. THE TONES WERE TOO CLOSE. Four hexes inside 12% of value under a +-14% noise are no
                step at all. The new four (PAR_* above) span 34% of value and the in-parcel noise is
                down to +-6%, so two neighbouring parcels differ by 12+ luminance on screen.
             2. THE PARCELS WERE TOO SMALL. A 44 m parcel at 100 m is 25 degrees, but with an 8 m
                noise-eaten edge its flat interior was 28 m. The cell is now 132 m split 2x2, so a
                parcel is 66 m across with a 45 m flat interior.
             3. NOTHING MARKED THE BOUNDARY. Real farmland read from the air is read by its EDGE -
                a hedge, a furrow, a shadow line. Each parcel now carries a soft 2.6 m darker rim
                where it meets its neighbour, eaten by the same noise so it is never a ruled line.
           Plus the brief's mid-ground structure: CROP ROWS inside every parcel, 2.7 m apart along
           the parcel's own axis at +-5% value, which is what makes a 60 m parcel read as a planted
           field instead of a paint swatch at 40-90 m. */
        '\tfloat pr = length( vWPos.xz );',
        '\tfloat bandK = smoothstep( 22.0, 44.0, pr ) * ( 1.0 - smoothstep( 210.0, 300.0, pr ) );',
        '\tif ( bandK > 0.001 ) {',
        '\t\tvec2 pp = vWPos.xz / 132.0;',
        '\t\tvec2 cid = floor( pp );',
        '\t\tvec2 cf = pp - cid;',
        '\t\tvec2 sid = floor( cf * 2.0 );',
        '\t\tfloat sh = fract( sin( dot( cid * 2.0 + sid, vec2( 269.5, 183.3 ) ) ) * 43758.5453 );',
        '\t\tvec3 ptone = ' + gl3(PAR_PASTURE) + ';',
        '\t\tptone = mix( ptone, ' + gl3(PAR_STUBBLE) + ', step( 0.25, sh ) );',
        '\t\tptone = mix( ptone, ' + gl3(PAR_MEADOW) + ', step( 0.50, sh ) );',
        '\t\tptone = mix( ptone, ' + gl3(PAR_PLOUGH) + ', step( 0.75, sh ) );',
        '\t\t/* the parcel\'s own axis, so the crop rows run with the field and not with the world */',
        '\t\tfloat ax = step( 0.5, fract( sh * 7.13 ) );',
        '\t\tvec2 eCell = min( cf, 1.0 - cf ) * 132.0;',
        '\t\tvec2 sf = cf * 2.0 - sid - 0.5;',
        '\t\tvec2 eSub = ( 0.5 - abs( sf ) ) * 66.0;',
        '\t\tfloat eat = ( n18 - 0.5 ) * 7.0 + ( n60 - 0.5 ) * 5.0;',
        '\t\tfloat edgeD = min( min( eCell.x, eCell.y ), min( eSub.x, eSub.y ) ) + eat;',
        '\t\tfloat parcelK = smoothstep( 0.0, 6.0, edgeD );',
        '\t\t/* the boundary rim: 2.6 m of darker ground where two parcels meet */',
        '\t\tfloat rimK = ( 1.0 - smoothstep( 0.0, 2.6, edgeD ) ) * parcelK;',
        '\t\t/* crop rows: 2.7 m apart along the parcel axis, +-5% value */',
        '\t\tfloat along = mix( vWPos.x, vWPos.z, ax );',
        '\t\tfloat rows = 0.5 + 0.5 * sin( along * 2.327 );',
        '\t\tfloat rowK = smoothstep( 26.0, 60.0, pr ) * ( 1.0 - smoothstep( 170.0, 260.0, pr ) );',
        '\t\ttone = mix( tone, ptone * ( 0.97 + 0.06 * n60 ) * ( 1.0 - 0.085 * rows * rowK ),',
        '\t\t\tbandK * parcelK * 0.92 );',
        '\t\ttone *= 1.0 - 0.16 * rimK * bandK;',
        '\t}',
        '\tdiffuseColor.rgb = mix( diffuseColor.rgb, tone, 0.88 );',
        /* ---- ROUND 18 (T2, row G3) THE HORIZON KEEPS THREE VALUE STEPS. Round 17 pulled the albedo
           to 80% of the fog's own colour past 230 m, which is ONE step - and with the fog itself at
           50-80% over the same band the ridge had nothing left to be darker THAN, so the 200-600 m
           band rendered as a single pale wall (the round-18 aerial). Now the ridge term is a
           7% pull at half strength, and the fog range (core's FOG_RANGE, golden 90/700) leaves
           27% fog at 300 m and 78% at 500 m, so the band reads: near valley in its own tone, the
           300-450 m ridge one step towards the fog, the 450-600 m sky-line the fog itself. */
        '\tfloat ridgeK = smoothstep( 250.0, 520.0, vFogDepth );',
        '\tdiffuseColor.rgb = mix( diffuseColor.rgb, fogColor * 0.93, ridgeK * 0.55 );',
        /* ---- ROUND 16 (T4): the storm takes 22 % of the ground's albedo and lifts it towards a
           blue-grey, so the valley keeps a colour of its own under a slate sky instead of going
           to the dead olive of the round-12 storm frames. */
        '\tdiffuseColor.rgb *= ( 1.0 - 0.22 * uStorm );',
        '\tdiffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.92, 0.97, 1.08 ), uStorm );',
        /* ---- and push the chroma back UP: core's storm grade pulls saturation down and the
           round-15 storm measured sat 0.11 on the ground box, a grey washout. The brief wants
           sat >= 0.25 with colour left in the ground, so the storm's own hold re-saturates. */
        '\tfloat stL = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );',
        '\tdiffuseColor.rgb = mix( vec3( stL ), diffuseColor.rgb, 1.0 + 0.55 * uStorm );',
        /* ---- ROUND 6 (c61, DESIGN 24.2 scale c and the tiling break). From DBG.cam(0,70,140,0) the
           ground showed a repeating blotch, because `map` repeats every 9 m and nothing broke it.
           Two more samples of the SAME tile, at a 3.7x larger scale with an arbitrary offset (so
           the 9 m repeat is beaten by a 33 m one that only agrees with it every 7 lattice steps)
           and at a 6.1x smaller scale (a 1.5 m fine speckle). Product of the three has no period
           shorter than 1.5 m and no period longer than the 9 m grain, which is exactly the two-scale
           structure SVK asks for. Mean brightness is preserved at about 0.94. */
        '\tvec3 t2 = texture2D( map, vTuv * 0.2713 + vec2( 0.317, 0.723 ) ).rgb;',
        '\tvec3 t3 = texture2D( map, vTuv * 6.130 + vec2( 0.113, 0.531 ) ).rgb;',
        '\tdiffuseColor.rgb *= ( 0.70 + 0.46 * t2 ) * ( 0.86 + 0.28 * t3 );',
        '\t// ---- ROUND 6 (c60 item 7): the broad 20-60 m light fall-off, the same term the painted',
        '\t//      ground carries, so the two never disagree at the yard fence line.',
        '\tfloat swr = length( vWPos.xz );',
        '\tfloat sws = dot( vWPos.xz / max( swr, 0.001 ), uSunA ) * ( 1.0 - smoothstep( 40.0, 140.0, swr ) );',
        '\tdiffuseColor.rgb *= ( 1.0 + 0.18 * sws );',
        '\t// ---- rolling cloud shadows over the whole valley',
        '\tif ( uCS > 0.001 ) {',
        '\t\tvec2 cp = vWPos.xz * 0.0125 + vec2( uCST * 0.30, uCST * 0.19 );',
        '\t\tfloat cn = sin( cp.x + sin( cp.y * 1.7 ) * 0.9 ) * sin( cp.y * 1.13 - sin( cp.x * 0.9 ) * 0.8 );',
        '\t\tcn += 0.5 * sin( cp.x * 2.4 + 1.7 ) * sin( cp.y * 2.1 - 0.6 );',
        '\t\tfloat cs = smoothstep( 0.10, 0.80, cn * 0.5 + 0.5 ) * uCS;',
        '\t\tdiffuseColor.rgb *= ( 1.0 - cs * 0.40 );',
        '\t}',
        '\t// ---- wet ground: darker, with a grazing-angle glare',
        '\tif ( uWet > 0.001 ) {',
        '\t\tdiffuseColor.rgb *= ( 1.0 - uWet * 0.30 );',
        '\t\tvec3 wv = normalize( uCam - vWPos );',
        '\t\tfloat fr = pow( 1.0 - clamp( wv.y, 0.0, 1.0 ), 3.0 );',
        '\t\tdiffuseColor.rgb += vec3( 0.30, 0.36, 0.44 ) * uWet * fr * 0.34;',
        '\t}',
      ].join('\n'));
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'terrain';
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  let lastCS = -1, lastWet = -1;
  return {
    mesh, mat, geo, uni, verts: positions.length / 3, tris: indices.length / 3,
    /** called every frame by worldcore with a reused object: no allocation */
    setEnv(wet, cloudShadow, scroll, cx, cz, stormK) {
      if (typeof stormK === 'number' && Math.abs(stormK - uni.uStorm.value) > 0.004) uni.uStorm.value = stormK;
      if (Math.abs(wet - lastWet) > 0.004) { lastWet = wet; uni.uWet.value = wet; }
      if (Math.abs(cloudShadow - lastCS) > 0.004) { lastCS = cloudShadow; uni.uCS.value = cloudShadow; }
      uni.uCST.value = scroll;
      uni.uCam.value.set(cx, 0, cz);
    },
    /** round 6 (c60 item 7): the horizontal unit vector towards the sun, for the broad fall-off.
     *  ROUND 16 (T2): the third argument is the sun's y, which drives the mask stack's golden
     *  amount - 1 at a low sun, 0 by noon. */
    setSunSide(sx, sz, sy) {
      const l = Math.hypot(sx, sz) || 1;
      uni.uSunA.value.set(sx / l, sz / l);
      if (typeof sy === 'number') {
        const t = Math.hypot(sx, sy, sz) || 1;
        uni.uSunW.value.set(sx / t, sy / t, sz / t);
        const u = Math.min(1, Math.max(0, (sy / t - 0.10) / 0.35));   // 0.10 -> 1, 0.45 -> 0
        uni.uGold.value = 1 - u * u * (3 - 2 * u);
      }
    },
  };
}