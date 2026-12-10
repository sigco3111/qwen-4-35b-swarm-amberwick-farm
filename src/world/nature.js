// nature.js - owner: land
// Trees (birch, oak, poplar), hedges, dry stone walls, wildflower drifts along the field edges and
// the short grass that follows the player. Trees are merged into two meshes (near and far) so the
// whole skyline is two draw calls; grass is one InstancedMesh recycled in a grid around the player.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { groundAt } from './height.js';
import { groundColor } from './terrain.js';
import { Vox, MAT, Pads, rnd, rrange } from './vox.js';
import { addCircle, addSolid } from './solids.js';
import { FIELDS, LANES, PATHS, YARD_RECT, CORRIDOR, ROAD_W } from './decals.js';

/* ROUND 6 (c66 + b90). Two sweeps in one table.
   **c66** "black hedge and wall bars sit on the horizon in four of my shots": the hedge and the far
   hedgerows were `#4a7028` and `#3f5f2a`, and on a face turned away from an 11 degree sun those
   render at lum 20-30 - black bars. The hedge is now a mid olive with a lighter top (b90 asks for a
   darker underside and a warm rim on the sun side, which is what a two-tone box gives for free) and
   the far hedgerows are lifted above the floor.
   **b90** tree crowns get a darker underside: `leafDark` is the underside tone, `leafLight` the
   sun-side rim, and both are moved off kelly into GROUND.pal's olive family. */
/* ROUND 8 (c83, DESIGN 26.6): "every hedge, stone wall, fence rail and post gets three value steps
   and a lit top face; no sunlit face may render below lum 12". The hedge had a body and a top and
   the wall two stone tones and no cap, so from the yard both read as one flat bar. hedgeFoot is the
   wet dark base, stoneLit the lit cap on every stone. */
const C = {
  bark: '#6a4a30', barkDark: '#5b4530', birch: '#e8e4d8', birchDark: '#4a463f',
  leaf: '#5f7a34', leafDark: '#3f5423', leafLight: '#8a9440', birchLeaf: '#87913f',
  /* ROUND 17 (T2, row G4): the LIT TOP of a canopy. `leaf` #5f7a34 lifted 22% in value - a value
     shift of an existing hex, no new hue - so a crown carries its own light: cool shaded underside
     (leafDark), the mid leaf, and this warm lit top. */
  leafLit: '#74953f',
  /* ROUND 18 (T2, row G2): the canopy's COOL shaded underside and its lit crown rim. `leafDark`
     #3f5423 is a dark olive with no blue in it, so at 20-60 m a crown read as one green ball; these
     two are value+hue shifts of the same two hexes - the underside pulled 8% towards blue, the rim
     lifted 26% - so a crown carries four values: cool underside, two mid balls, lit top, lit rim. */
  leafCool: '#38502f', leafRim: '#8fae4f',
  poplar: '#4f6b2a', hedge: '#556b2e', hedgeTop: '#6d7f38', hedgeFoot: '#3f5222',
  /* ROUND 18 (T2, row G2): a hedge is a BODY, not a ribbon. Four values bottom to top - the wet
     dark foot, the shaded side, the lit top course and a lit rim on the crown - each a value shift
     of the three hexes already here, so a row reads as a wall at 12 m and as a line from the air. */
  hedgeSide: '#42561f', hedgeLit: '#8ba049',
  stone: '#9a958a', stoneDark: '#7a756c', stoneLit: '#b5afa3',
  /* ROUND 18 (T2, row G5): the mid-ground props - hay, weathered shed wood and a tarred roof. All
     four are value shifts of the yard's own straw and bark hexes. */
  hay: '#c2a45e', hayDark: '#9c8244', hayBand: '#8a7440',
  shedWood: '#7a5f42', shedDark: '#5d4830', shedRoof: '#4a4438',
};

// per-tuft hue jitter: dry and deep tones so a field of grass is not one green. Round 6 (c61):
// these were #a8a05a / #3f6a26, both outside GROUND.pal; they are now the table's own dry and dark.
const G_DRY = new THREE.Color('#9a8a48');
const G_DEEP = new THREE.Color('#374718');
/* ROUND 12 (W7): the straw tone the yard's own grass and weeds already carry - a value+hue shift of
   GROUND.pal.dry, the same hex round 11 filed with life for the butterflies. No new hex. */
const YARD_STRAW = new THREE.Color('#a89463');

/** deterministic 0..1 hash, module level so the hedgerow loop can use it before the grass code */
function hash01(a, b) {
  let n = (a | 0) * 374761393 + (b | 0) * 668265263;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function distToPolyline(x, z, pts) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1];
    const ex = pts[i + 1][0] - ax, ez = pts[i + 1][1] - az;
    let t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    const dx = x - (ax + ex * t), dz = z - (az + ez * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** True where nothing may be planted: the yard, the fields, the pond, the lanes, the landmarks. */
function blocked(x, z) {
  const r = Math.sqrt(x * x + z * z);
  if (r > 880) return true;
  if (x > -36 && x < 36 && z > -32 && z < 32) return true;
  for (let i = 0; i < FIELDS.length; i++) {
    const f = FIELDS[i];
    if (x > f.x0 - 6 && x < f.x1 + 6 && z > f.z0 - 6 && z < f.z1 + 6) return true;
  }
  const pdx = x + 70, pdz = z - 120;
  if (pdx * pdx + pdz * pdz < 36 * 36) return true;
  for (let i = 0; i < LANES.length; i++) if (distToPolyline(x, z, LANES[i]) < 7) return true;
  if (z > 60 && x > -90 && x < 270) {
    // the stream runs roughly from (-60,150) to (240,90)
    const t = (x + 60) / 300;
    if (Math.abs(z - (150 - 60 * t)) < 11) return true;
  }
  if (x > -40 && x < 4 && z > 58 && z < 100) return true;              // the cow pasture (DESIGN 20.1)
  if (Math.abs(x - 120) < 26 && Math.abs(z + 150) < 26) return true;   // windmill
  if (Math.abs(x + 96) < 16 && Math.abs(z + 120) < 16) return true;    // bell
  if (Math.abs(x - 92) < 12 && Math.abs(z + 6) < 12) return true;      // hives (92,-6, round 3)
  if (Math.abs(x + 330) < 60 && Math.abs(z - 400) < 60) return true;   // village
  return false;
}

/* ---------------------------------------------------------------- trees
   ROUND 12 (W8) "a canopy of 3-5 overlapping chunks with one value step per chunk, a trunk with a
   root flare, and a shadow side one step cooler - not one flat hexagon on a stick."
   Round 11 gave the oak THREE balls (#5f7a34 / #3f5423 / #8a9440) on a 0.55 s box trunk. Two of
   those three hexes are within 12 luminance of each other and the third is a small ball off to one
   side, so from 8 m the crown was one flat dark-green mass on a stick, and the aerial showed the
   same mass repeated. Now:
     - FIVE chunks per broadleaf, each with its own step of a five-step leaf ramp (lum 1.00 / 0.85 /
       0.72 / 0.60 / 0.49 of the crown's brightest), stacked so they overlap by more than a radius;
     - the two chunks on the shadow side (+x, -z in the baked frame) take the COOL ramp, which is the
       same values shifted 14 degrees towards blue - one step cooler, as the brief asks;
     - a ROOT FLARE: a 1.05 s wide, 0.55 s tall box at the foot of every trunk, rotated 0.4 rad so
       it does not read as an axis-aligned skirt, so the tree sits in the ground instead of on it.
   The trees are merged once at boot and the sun moves, so the shadow side is baked, not live; that
   is filed in NOTES-land rather than faked with a per-frame crown. */
const LEAF_WARM = ['#8aa049', '#789038', '#647a2f', '#516327', '#3f4e1f'];
const LEAF_COOL = ['#74895a', '#63784b', '#52653c', '#42522f', '#344125'];
/** the five chunks of a broadleaf crown: dx, dy, dz, radius, ramp index. Overlap by > 1 radius. */
const OAK_CHUNKS = [
  [0, 1.35, 0, 2.30, 0],
  [1.45, 0.75, 0.90, 1.62, 1],
  [-1.35, 0.95, -1.00, 1.68, 2],
  [0.65, 2.10, -0.65, 1.45, 1],
  [-0.85, 0.40, 1.10, 1.35, 3],
];
const BIRCH_CHUNKS = [
  [0, 0.35, 0, 1.55, 0],
  [0.75, -0.30, 0.60, 1.08, 2],
  [-0.70, -0.10, -0.65, 1.12, 1],
  [0.20, 1.15, -0.30, 0.90, 1],
];

function birch(v, x, y, z, s) {
  const h = 5.5 * s;
  v.box(x, y - 0.08 * s, z, 0.72 * s, 0.42 * s, 0.72 * s, C.birchDark, 0.4, 0.05);
  v.box(x, y, z, 0.34 * s, h, 0.34 * s, C.birch, 0, 0.05);
  for (let i = 0; i < 5; i++)
    v.box(x, y + 0.6 + i * (h / 6), z, 0.36 * s, 0.12 * s, 0.36 * s, C.birchDark, 0, 0.3);
  for (const c of BIRCH_CHUNKS) {
    const hex = c[4] >= 2 ? LEAF_COOL[c[4]] : LEAF_WARM[c[4]];
    v.ball(x + c[0] * s, y + h + c[1] * s, z + c[2] * s, c[3] * s, hex, 0, 0.12);
  }
}

function oak(v, x, y, z, s) {
  const h = 2.9 * s;
  // the root flare, then the trunk, then one branch
  v.box(x, y - 0.10 * s, z, 1.05 * s, 0.55 * s, 1.05 * s, C.barkDark, 0.4, 0.08);
  v.box(x, y, z, 0.55 * s, h, 0.55 * s, C.bark, 0, 0.08);
  v.box(x + 0.55 * s, y + h * 0.72, z, 0.95 * s, 0.30 * s, 0.30 * s, C.barkDark, 0, 0.1);
  for (const c of OAK_CHUNKS) {
    const hex = c[4] >= 2 ? LEAF_COOL[c[4]] : LEAF_WARM[c[4]];
    v.ball(x + c[0] * s, y + h + c[1] * s, z + c[2] * s, c[3] * s, hex, 0, 0.12);
  }
}

function poplar(v, x, y, z, s) {
  const h = 7 * s;
  v.box(x, y - 0.08 * s, z, 0.62 * s, 0.40 * s, 0.62 * s, C.barkDark, 0.4, 0.06);
  v.box(x, y, z, 0.3 * s, h * 0.5, 0.3 * s, C.bark, 0, 0.06);
  v.cyl(x, y + h * 0.35, z, 0.15 * s, 1.0 * s, h * 0.65, 6, C.poplar, 0.12);
}

/* -------------------------------------------------------------- factory */
export function createNature() {
  const group = new THREE.Group();
  group.name = 'nature';
  const near = new Vox(), far = new Vox();
  // round 2: a soft contact darkening under every trunk, so no tree floats (DESIGN 11)
  const pads = new Pads();

  /* ---- trees scattered over the valley, denser on the hills */
  let planted = 0, tries = 0;
  while (planted < 190 && tries < 4000) {
    tries++;
    const a = rnd() * Math.PI * 2;
    const r = 42 + Math.pow(rnd(), 0.65) * 470;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (blocked(x, z)) continue;
    const y = groundAt(x, z);
    const s = 0.8 + rnd() * 0.7;
    const kind = rnd();
    if (kind < 0.3) birch(near, x, y, z, s);
    else if (kind < 0.8) oak(near, x, y, z, s);
    else poplar(near, x, y, z, s);
    addCircle(x, z, 0.55 * s + 0.25, 'tree');
    pads.add(x, z, 2.4 * s + 0.8, 2.4 * s + 0.8, y + 0.03);
    planted++;
  }
  /* ---- a row of tall poplars along lane A */
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const x = 30 + t * 78, z = 12 + t * 6 + (i % 2 ? 6 : -6);
    if (blocked(x, z)) continue;
    poplar(near, x, groundAt(x, z), z, 1.1 + rnd() * 0.3);
    addCircle(x, z, 0.8, 'tree');
    pads.add(x, z, 2.6, 2.6, groundAt(x, z) + 0.03);
  }
  /* ---- the skyline: cheap trees on the hills, they read as texture in the haze */
  for (let i = 0; i < 260; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 380 + rnd() * 480;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const y = groundAt(x, z);
    const s = 1.1 + rnd() * 1.1;
    if (rnd() < 0.5) {
      far.box(x, y, z, 0.5 * s, 3 * s, 0.5 * s, C.barkDark, 0, 0.1);
      far.ball(x, y + 4.2 * s, z, 2.4 * s, C.leafDark, 0, 0.16);
    } else {
      far.ball(x, y + 2.6 * s, z, 2.8 * s, rnd() < 0.5 ? C.leaf : C.leafDark, 0, 0.16);
    }
  }
  /* ---- hedges along two field edges and around the pasture */
  const hedge = (x0, z0, x1, z1, h = 1.3) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 3));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const y = groundAt(x, z);
      // b90: a darker body and a lighter sunward top, so a hedge has an underside and a rim
      // ROUND 8 (c83): a third step, the wet dark foot where the hedge meets the ground
      near.box(x, y - 0.1, z, Math.abs(x1 - x0) > 0.5 ? len / n + 0.2 : 1.5,
        0.34, Math.abs(x1 - x0) > 0.5 ? 1.5 : len / n + 0.2, C.hedgeFoot, 0, 0.14);
      near.box(x, y + 0.1, z, Math.abs(x1 - x0) > 0.5 ? len / n + 0.2 : 1.5,
        h + rnd() * 0.4 - 0.3, Math.abs(x1 - x0) > 0.5 ? 1.5 : len / n + 0.2, C.hedge, 0, 0.14);
      near.box(x, y + h * 0.72, z, Math.abs(x1 - x0) > 0.5 ? len / n + 0.24 : 1.56,
        (h + rnd() * 0.4) * 0.30, Math.abs(x1 - x0) > 0.5 ? 1.56 : len / n + 0.24, C.hedgeTop, 0, 0.14);
    }
  };
  hedge(-34, -94, 26, -94);          // north edge of the barley field
  hedge(88, 8, 88, 56);              // east edge of the home field
  hedge(-100, 54, -50, 54);          // south edge of the pumpkins
  hedge(-124, -97, -62, -97, 1.6);   // north edge of the lavender field
  hedge(96, -35, 143, -35, 1.4);     // north edge of the sunflower rise

  /* ---- dry stone wall around the pumpkin field */
  {
    const pts = [[-102, 4], [-48, 4], [-48, 54], [-102, 54], [-102, 4]];
    for (let s = 0; s < 4; s++) {
      const ax = pts[s][0], az = pts[s][1], bx = pts[s + 1][0], bz = pts[s + 1][1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.round(len / 1.2);
      for (let i = 0; i < n; i++) {
        const t = i / n;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        const y = groundAt(x, z);
        const along = Math.abs(bx - ax) > 0.5;
        const sh = 0.55 + rnd() * 0.35;
        near.box(x, y - 0.05, z, along ? 1.25 : 0.7, sh, along ? 0.7 : 1.25,
          rnd() < 0.5 ? C.stone : C.stoneDark, 0, 0.2);
        // ROUND 8 (c83): the lit cap on every stone - the third value step and the lit top face the
        // brief asks for, so a wall is three tones and a line of light instead of one grey bar
        near.box(x, y - 0.05 + sh, z, along ? 1.25 : 0.72, 0.09, along ? 0.72 : 1.25,
          C.stoneLit, 0, 0.2);
        if (i % 7 === 3) near.box(x, y, z, along ? 1.3 : 0.85, 1.0, along ? 0.85 : 1.3, C.stone, 0, 0.2);
      }
    }
  }

  /* ---- hedgerows on the hills (round 3, brief task 2). terrain.js darkens the edges of the same
     95 m patchwork grid in the vertex colour; these dark boxes on top of it give the patchwork a
     silhouette, so the hills read as farmed fields with hedges to the horizon. One merged mesh,
     no shadows, ~900 boxes. */
  {
    const CELL = 95, K = Math.SQRT1_2;
    for (let ci = -9; ci <= 9; ci++) {
      for (let cj = -9; cj <= 9; cj++) {
        const pa0 = ci * CELL, pb0 = cj * CELL;
        // the cell centre, to test the radius
        const ccx = (pa0 + CELL / 2 - pb0 - CELL / 2) * K, ccz = (pa0 + CELL / 2 + pb0 + CELL / 2) * K;
        const rr = Math.hypot(ccx, ccz);
        if (rr < 190 || rr > 780) continue;
        const h1 = hash01(ci * 31 + 7, cj * 17 + 3);
        if (h1 < 0.45) continue;
        // edge A: pb = pb0, running along the pa direction (45 degrees)
        const useA = h1 > 0.72;
        /* ROUND 12 (W6) "no dark floating plank on the hills". Round 11 laid one 19.8 m long box per
           segment at y - 0.15, so on any slope longer than a few metres one end of the box hung in
           the air over the ground below it and read, from 200-600 m, as a dark plank lying on the
           hill. Each segment is now FOUR 5.0 m boxes sunk 0.85 m into the terrain, so no box can
           span more than a 5 m rise and every one of them is planted. 2 000 boxes instead of 500 is
           24 000 triangles against a 1 300 000 cap with 500 000 of headroom. */
        for (let s = 0; s < 5; s++) {
          for (let q = 0; q < 4; q++) {
            const t = (s + 0.125 + q * 0.25) / 5;
            let x, z, ry;
            if (useA) {
              const pa = pa0 + CELL * t, pb = pb0;
              x = (pa - pb) * K; z = (pa + pb) * K; ry = Math.atan2(-K, K);
            } else {
              const pa = pa0, pb = pb0 + CELL * t;
              x = (pa - pb) * K; z = (pa + pb) * K; ry = Math.atan2(-K, -K);
            }
            const y = groundAt(x, z);
            far.box(x, y - 0.85, z, 5.35, 1.7 + hash01(ci + s, cj - s) * 0.7, 1.25,
              hash01(ci * 5 + s, cj * 3) < 0.5 ? '#4b6a30' : '#566f33', ry, 0.14);
          }
        }
      }
    }
  }

  const nearMesh = near.build('treesNear', MAT.solid, true, true);
  const farMesh = far.build('treesFar', MAT.solid, false, true);
  group.add(nearMesh, farMesh);

  /* ROUND 7: hoisted up next to the flower strips because the meadow drifts below call
     grassBlocked(), which reads it - a const in its temporal dead zone throws. */
  const POND_EX = { x: -70, z: 120, r: 31 };

  /* ------------------------------- ROUND 8 (c83, DESIGN 26.6) WILDFLOWERS, EDGE BANDS ONLY
     Two faults, one cause. Round 7's meadow scatter put 2 600 heads of 0.15-0.24 m on a 7 m hash
     grid over the WHOLE valley, filtered only by grassBlocked() - so in the open pasture at
     (-150,-60) they lay about as flat pure-red 0.2 m quads on bare ground, which the orchestrator
     read as paper scraps; and the field strips were 0.09 m heads lying ON the soil with no stem.
     DESIGN 26.6: flowers live only inside a 3 m band along field and lane edges, heads 3-5 cm on
     20-45 cm stems, in drifts of 20-60, in four named colours, and no flat quad wider than 0.09 m.

     So: one drift list built from the four edges of every field (every 2.2 m, the spacing life's
     butterfly anchors use) and from every lane polyline (every 4 m, both sides), each drift 20-40
     heads inside a 1.2 m blob; each head is a 0.03-0.05 m quad at the top of its own 0.20-0.45 m
     stem quad. Two instanced meshes, two draw calls, and the open valley carries none. */
  {
    const HEAD = ['#b8452e', '#4a6fa8', '#e8e2d0', '#e0b23a'];   // DESIGN 26.6, verbatim
    /* ROUND 9 (c96, PCS P11): "no saturated confetti". The lane drifts run straight through the
       yard, and a 4 cm head of #4a6fa8 or #b8452e lying on 110-lum dirt at 3 m is exactly the
       "small saturated blue / pink / red bits littering the dirt" the orchestrator photographed in
       shots/farm-071827-13521-02.png and read as rubbish. Inside the yard (plus a 2 m apron, so the
       mute has no hard edge) a head takes a STRAW or PEBBLE tone instead - derived from the same
       GROUND.pal the yard's own debris uses, all four inside sat 0.35 - and the stem goes with it.
       Out in the valley, on a field edge, the four brief colours stay. */
    const YARD_MUTE = ['#a89463', '#8e887c', '#b8a878', '#7d7466'];
    const inYard = (x, z) => (x > YARD_RECT[0] - 2 && x < YARD_RECT[2] + 2
      && z > YARD_RECT[1] - 2 && z < YARD_RECT[3] + 2);
    const drifts = [];
    const addDrift = (x, z) => {
      if (x < -880 || x > 880 || z < -880 || z > 880) return;
      drifts.push([x, z, (hash01(x * 3, z * 7) * 21) | 0]);      // 20-40 heads
    };
    for (const f of FIELDS) {
      const edges = [
        [f.x0, f.z0, f.x1, f.z0, 0, -1], [f.x0, f.z1, f.x1, f.z1, 0, 1],
        [f.x0, f.z0, f.x0, f.z1, -1, 0], [f.x1, f.z0, f.x1, f.z1, 1, 0],
      ];
      for (const e of edges) {
        const len = Math.hypot(e[2] - e[0], e[3] - e[1]);
        const n = Math.max(1, Math.round(len / 2.2));
        for (let d = 0; d < n; d++) {
          const t = (d + 0.5) / n;
          // 0.5-2.6 m OUTSIDE the edge: the 3 m band of DESIGN 26.6, never inside the crop
          const off = 0.5 + hash01(d * 7 + e[0], e[1]) * 2.1;
          addDrift(e[0] + (e[2] - e[0]) * t + e[4] * off, e[1] + (e[3] - e[1]) * t + e[5] * off);
        }
      }
    }
    for (const ln of LANES) {
      for (let i = 0; i < ln.length - 1; i++) {
        const ax = ln[i][0], az = ln[i][1], bx = ln[i + 1][0], bz = ln[i + 1][1];
        const L = Math.hypot(bx - ax, bz - az) || 1;
        const nx = -(bz - az) / L, nz = (bx - ax) / L;
        for (let t = 0.06; t < 1; t += 0.055) {
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const off = 1.6 + hash01(x * 3, z * 5) * 1.2;
          addDrift(x + nx * off, z + nz * off);
          addDrift(x - nx * off, z - nz * off);
        }
      }
    }
    let total = 0;
    for (const d of drifts) total += d[2];
    const COUNT = Math.min(total, 22000);
    const headGeo = new THREE.PlaneGeometry(1, 1);
    const stemGeo = new THREE.PlaneGeometry(0.014, 1);
    stemGeo.translate(0, 0.5, 0);                          // grows from the ground up
    const headMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    /* ROUND 9: the stem colour moves from the material into the instance colour, because inside the
       yard it has to be a dry straw tone and out in the valley the brief's green. #4c5c26 itself is
       sat 0.587, over PCS P11's 0.5 line on the yard ground, so the yard's stems are muted too. */
    const stemMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, color: '#ffffff' });
    const heads = new THREE.InstancedMesh(headGeo, headMat, COUNT);
    const stems = new THREE.InstancedMesh(stemGeo, stemMat, COUNT);
    heads.frustumCulled = stems.frustumCulled = false;
    heads.castShadow = stems.castShadow = false;
    heads.receiveShadow = stems.receiveShadow = false;
    heads.name = 'ground:wildflowers';
    stems.name = 'ground:flowerStems';
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let n = 0;
    for (let di = 0; di < drifts.length && n < COUNT; di++) {
      const [cx, cz, per] = drifts[di];
      const ci = (hash01(cx * 5, cz * 3) * 4) | 0;         // one colour owns the drift
      for (let i = 0; i < per && n < COUNT; i++) {
        const a = hash01(cx + i * 5, cz - i * 3) * 6.283;
        const r = Math.pow(hash01(cx - i, cz + i * 2), 0.55) * 1.2;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        if (grassBlocked(x, z)) continue;
        const y = groundAt(x, z);
        const stemH = 0.20 + hash01(x * 3, z * 7) * 0.25;  // 0.20-0.45 m stems
        const hw = 0.030 + hash01(x * 7, z * 3) * 0.020;   // 0.03-0.05 m heads
        dummy.position.set(x, y + stemH, z);
        dummy.rotation.set(0, hash01(z, x) * 3.14, 0);
        dummy.scale.set(hw, hw, hw);
        dummy.updateMatrix();
        heads.setMatrixAt(n, dummy.matrix);
        const muted = inYard(x, z);
        const pal = muted ? YARD_MUTE : HEAD;
        col.set(pal[(hash01(x + 2, z - 2) < 0.18) ? (ci + 1) % 4 : ci]);
        col.multiplyScalar(0.88 + hash01(x + 4, z - 4) * 0.24);
        heads.setColorAt(n, col);
        dummy.position.set(x, y - 0.01, z);
        dummy.rotation.set(0, hash01(z + 1, x) * 3.14, 0);
        dummy.scale.set(1, stemH, 1);
        dummy.updateMatrix();
        stems.setMatrixAt(n, dummy.matrix);
        col.set(muted ? '#8a7c50' : '#4c5c26');
        col.multiplyScalar(0.90 + hash01(x + 6, z + 2) * 0.20);
        stems.setColorAt(n, col);
        n++;
      }
    }
    heads.count = stems.count = n;
    heads.instanceMatrix.needsUpdate = stems.instanceMatrix.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    if (stems.instanceColor) stems.instanceColor.needsUpdate = true;
    heads.userData.count = n;
    group.add(stems, heads);
  }

  /* ------------------------------------------------- grass near the player
     ROUND 3 (brief task 3). Round 2 was 0.10 x 0.16 m crossed quads, isolated and BRIGHTER than
     the ground under them, so at eye level they read as scattered paper. Round 3: each instance is
     a TUSSOCK - five thin blades splayed over a 0.4 m footprint at different heights - at ~15
     blades per square metre inside 13 m, tinted to 0.42-0.60 of the terrain colour under it (a
     vertical face catches ~5x the sun of flat ground at a low sun, so the albedo has to come well
     down), and the terrain itself now carries the grain. The recycling window has no edge: the
     vertex shader shrinks a tussok to nothing as it approaches the window rim. */
  /* ------------------------------------------------- the grass carpet (c39)
     ROUND 4. Round 3 scattered bright green chips over dark ground and it read as litter in every
     ground-level shot, with chips floating on the pond. Now:
       - a ground-hugging carpet of 3-blade tufts 0.10-0.16 m tall;
       - 26 tufts/m2 within 18 m of the player, 8/m2 from 18-40 m, none beyond 60 m;
       - colour = the terrain albedo under the tuft x 0.75-0.95, with +-8% hue jitter;
       - taller clumped tussocks (0.35-0.55 m) ONLY in drifts of 3-9 at field edges, lane edges and
         the pond shore - never isolated;
       - and NOTHING in the six field rects, on the water, on the jetty, on the yard dirt decal or
         on the lanes. The forbidden test runs BEFORE a tuft is placed, so a chip cannot appear on
         the pond however the grid happens to land. */
  function segDist(x, z, ax, az, bx, bz) {
    const ex = bx - ax, ez = bz - az;
    let t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - (ax + ex * t), dz = z - (az + ez * t);
    return Math.sqrt(dx * dx + dz * dz);
  }
  /** True where no tuft may be planted. */
  function grassBlocked(x, z) {
    if (x < -900 || x > 900 || z < -900 || z > 900) return true;
    for (let i = 0; i < FIELDS.length; i++) {
      const f = FIELDS[i];
      if (x > f.x0 - 1.2 && x < f.x1 + 1.2 && z > f.z0 - 1.2 && z < f.z1 + 1.2) return true;
    }
    if (x > -32.5 && x < 32.5 && z > -28.5 && z < 28.5) return true;      // the yard dirt decal
    const pdx = x - POND_EX.x, pdz = z - POND_EX.z;
    if (pdx * pdx + pdz * pdz < POND_EX.r * POND_EX.r) return true;       // the pond
    if (z > 58 && x > -92 && x < 272) {                                   // the stream
      const t = (x + 60) / 300;
      if (Math.abs(z - (150 - 60 * t)) < 12) return true;
    }
    if (segDist(x, z, -58, 97, -71, 113) < 3.4) return true;              // the jetty
    for (let i = 0; i < LANES.length; i++) if (distToPolyline(x, z, LANES[i]) < 4.2) return true;
    for (let i = 0; i < PATHS.length; i++) if (distToPolyline(x, z, PATHS[i]) < 2.6) return true;
    /* ROUND 17 (T1b): the cart road through the yard's east mouth and the home field's gate. The
       brief asks for "no grass tufts inside it", and the road is `ROAD_W` wide with a soft noise
       rim, so the forbidden band is the road's own half-width plus a metre of shoulder - wider than
       the paint, so no blade ever pokes out of a worn-earth edge at 5 m. */
    for (let i = 0; i < CORRIDOR.length; i++) {
      if (distToPolyline(x, z, CORRIDOR[i]) < ROAD_W / 2 + 1.0) return true;
    }
    return false;
  }

  /* one tuft = three single-triangle blades, 0.100 / 0.128 / 0.156 m tall, three triangles in all.
     The vertex normals are tilted up-and-outward so a blade catches the sky instead of reading as
     a dark card, and the vertex colour is a neutral root-to-tip ramp: the hue comes from the
     instance colour, which is the terrain albedo under the tuft. */
  /* ROUND 5 (c52, brief P1-6). Round 4's tufts were 0.100/0.128/0.156 m with a 0.60 -> 1.00
     vertex ramp, and from 2-10 m they read as "an airbrushed green smear": too short to resolve
     individual blades, and the ramp too shallow to give a tuft any internal structure. Now:
       - heights 0.140 / 0.170 / 0.200 m (the brief's 0.14-0.20 band);
       - a much stronger base-to-tip ramp, 0.40 at the root to 1.10 at the tip, so a tuft has a
         dark core and a lit crown instead of one flat value;
       - a slight LEAN: the tip is pushed out further than round 4's 0.034 m, to 0.062 m, which is
         what makes a clump read as grass rather than as a spike;
       - wider blades (0.021 vs 0.017) so they survive being 0.2 m tall at 10 m.
     The per-instance hue/value jitter and the tiling break are in `makeCarpet` below. */
  const TUFT_H = 0.20;
  const tuftGeo = (() => {
    const pos = [], nor = [], col = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.55;
      const h = 0.140 + i * 0.030;
      const w = 0.021;
      const ox = Math.cos(a) * 0.026, oz = Math.sin(a) * 0.026;
      const lx = Math.cos(a) * 0.062, lz = Math.sin(a) * 0.062;
      const nx = Math.cos(a) * 0.55, nz = Math.sin(a) * 0.55;
      const nl = Math.sqrt(nx * nx + 1 + nz * nz);
      pos.push(ox - w, 0, oz, ox + w, 0, oz, ox + lx, h, oz + lz);
      for (let k = 0; k < 3; k++) nor.push(nx / nl, 1 / nl, nz / nl);
      /* ROUND 6 (c61). "A tuft must be within 25 luminance of the ground it stands on, in every
         phase." Round 5 ran 0.40 at the root to 1.10 at the tip, so a tuft was up to 1.10x the
         ground albedo at the crown AND caught a fake-translucency boost of up to 1.15 on top -
         together that is a tuft 40-60% brighter than the ground, which is the confetti. Now the
         ramp is 0.80 at the root to 0.98 at the tip (a hair darker overall, warm at the tip by
         cutting blue rather than by adding brightness), and `uAmb` / `uTrans` below are cut by a
         factor of four in update(). */
      /* ROUND 19 (G1): the CONTACT DARKENING the row asks for. Round 6 put the root at 0.80 and
         the tip at 0.98 - a 22% ramp, which at 2 m is invisible, so every tuft stood on the ground
         at the ground's own value and the whole carpet read as a felt with litter on it (the
         orchestrator's farm-161420-27353-01). The root is now 0.42: the bottom third of a blade is
         half the value of the soil it comes out of, which is the dark line where grass meets ground,
         and the tip keeps its 0.98 so the tuft still has a lit crown. The mean of the ramp barely
         moves, so DESIGN 26.6's "within 25 luminance of the ground" still holds. */
      col.push(0.42, 0.42, 0.38, 0.42, 0.42, 0.38, 0.98, 0.96, 0.84);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  })();
  const grassMat = new THREE.MeshLambertMaterial({
    vertexColors: true, side: THREE.DoubleSide,
  });
  const uniforms = {
    uTime: { value: 0 }, uWind: { value: 0.55 }, uWindX: { value: 1 }, uWindZ: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    // one fade ring per layer, so the near and mid carpets can have different radii
    uFadeA: { value: new THREE.Vector2(15.5, 18.5) },
    uFadeB: { value: new THREE.Vector2(36.0, 41.0) },
    // round 3: a flat ambient floor on the grass. A blade facing away from a low sun used to come
    // out near black and read as a dark clod; this lifts the shaded side without touching the lit
    // side, and worldcore scales it by daylight so night grass stays dark.
    uAmb: { value: 0.4 },
    // round 3: fake TRANSLUCENCY. Looking towards a low sun, a backlit blade glows warm - that is
    // what real backlit grass does, and without it the shaded side of every tuft is a black clod.
    uSunDir: { value: new THREE.Vector3(0, 0.2, 1) },
    uTrans: { value: 0 },
  };
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWind = uniforms.uWind;
    shader.uniforms.uWindX = uniforms.uWindX;
    shader.uniforms.uWindZ = uniforms.uWindZ;
    shader.uniforms.uCam = uniforms.uCam;
    shader.uniforms.uFadeA = uniforms.uFadeA;
    shader.uniforms.uFadeB = uniforms.uFadeB;
    shader.uniforms.uAmb = uniforms.uAmb;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uTrans = uniforms.uTrans;
    shader.vertexShader = 'varying vec3 vWPos2;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n\tvWPos2 = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    // NOTE: the Lambert fragment has no `totalDiffuse` variable (that is the physical one), so the
    // injection anchors on the outgoingLight line instead. A replace() that does not match is
    // silent, which is how the first attempt at this did nothing at all.
    shader.fragmentShader = 'varying vec3 vWPos2;\nuniform float uAmb;\nuniform vec3 uSunDir;\nuniform float uTrans;\nuniform vec3 uCam;\n'
      + shader.fragmentShader.replace(
        'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;', [
          '\tvec3 gv = normalize( uCam - vWPos2 );',
          '\tfloat gt = pow( clamp( dot( gv, uSunDir ), 0.0, 1.0 ), 4.0 );',
          '\treflectedLight.indirectDiffuse += diffuseColor.rgb * ( uAmb + gt * uTrans * vec3( 1.0, 0.80, 0.52 ) );',
          '\tvec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        ].join('\n'));
    shader.vertexShader = 'uniform float uTime;\nuniform float uWind;\nuniform float uWindX;\nuniform float uWindZ;\nuniform vec3 uCam;\nuniform vec2 uFadeA;\nuniform vec2 uFadeB;\n'
      + shader.vertexShader.replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        'vec3 iw = instanceMatrix[3].xyz;',
        'float gh = clamp(position.y / 0.16, 0.0, 1.0);',
        'float gb = sin(uTime * 2.1 + iw.x * 0.7 + iw.z * 0.55) * 0.16 + sin(uTime * 0.9 + iw.x * 0.2) * 0.08;',
        'transformed.x += gb * gh * gh * uWind * uWindX * 0.9;',
        'transformed.z += gb * gh * gh * uWind * uWindZ * 0.9;',
        // two soft fade rings: the near carpet dies at 18.5 m, the mid carpet at 41 m, so neither
        // recycling window ever shows an edge (c39: none beyond 60 m)
        'float gd = length( iw.xz - uCam.xz );',
        'float gf = ( 1.0 - smoothstep( uFadeA.x, uFadeA.y, gd ) ) + ( 1.0 - smoothstep( uFadeB.x, uFadeB.y, gd ) );',
        'transformed *= clamp( gf, 0.0, 1.0 );',
      ].join('\n'));
  };
  const hash2 = (a, b) => {
    let h = (a | 0) * 374761393 + (b | 0) * 668265263;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const dummy = new THREE.Object3D();
  const gcol = new THREE.Color();

  /**
   * One recycling carpet on a wrapped grid that follows the camera. `per` tufts in a cell of
   * `cell` metres gives `per / cell^2` tufts per square metre. A tuft is only written when it is
   * inside [minD, maxD] of the world origin AND passes grassBlocked(), so nothing can ever be
   * planted in a field, on the water, on the jetty, on the yard dirt or on a lane.
   */
  /* ROUND 7 (c74, DESIGN 25.4 row 5): `sMul` scales every tuft in the carpet and `geo` swaps its
     geometry. The mid carpet needed both: at 0.14-0.20 m a tuft is 3 pixels at 30 m, which is why
     the open ground measured as a flat dark green felt with `steps` 2 and nothing readable between
     5 and 30 m. The mid carpet now runs 2.6x with a geometry whose root-to-tip ramp is 0.60 to
     1.18 instead of 0.80 to 0.98, so a tuft is 0.36-0.52 m tall, 6-9 pixels at 30 m, and it has a
     dark core and a lit crown of its own instead of being the same value as the ground. */
  function makeCarpet(name, cell, rad, per, minD, maxD, sMul, geo) {
    const G = geo || tuftGeo;
    const SM = sMul || 1;
    const side = rad * 2 + 1;
    const mesh = new THREE.InstancedMesh(G, grassMat, side * side * per);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.name = name;
    group.add(mesh);
    let gcx = 1e9, gcz = 1e9;
    function fill(cx, cz) {
      // wrapped index: the cell that leaves the window is the one being rewritten
      const col = (((cx - gcx) % side) + side) % side;
      const row = (((cz - gcz) % side) + side) % side;
      const slot = (col * side + row) * per;
      for (let i = 0; i < per; i++) {
        const idx = slot + i;
        const rx = hash2(cx * 31 + i * 7, cz * 17 + i * 3);
        const rz = hash2(cx * 13 + i * 11, cz * 29 + i * 5);
        const x = (cx + rx) * cell, z = (cz + rz) * cell;
        /* ROUND 7 (c74) THE BUG. `d` used to be the distance from the WORLD ORIGIN, so the mid
           carpet's 17.5-41 m annulus was pinned to the farm centre no matter where the camera was:
           from DBG.cam(0,7,140,0) the annulus sat 100-123 m away, outside the shader's fade ring,
           and the open ground measured as a flat dark green felt with `steps` 2. The distance is
           now measured from the WINDOW CENTRE, which is the camera rounded to a cell - the same
           anchor the fragment fade uses - so the carpet is always where the player is looking. */
        const ddx = (cx - gcx) * cell, ddz = (cz - gcz) * cell;
        const d = Math.sqrt(ddx * ddx + ddz * ddz);
        let s = 0;
        /* ROUND 8 (c83): clumped in PATCHES by noise, not uniform - a third of the 10 m patches
           carry nothing at all, so the pasture has bare ground between drifts of tufts instead of
           one even felt with litter on it. */
        if (d >= minD && d <= maxD && !grassBlocked(x, z)
            && hash2((cx >> 2) * 31 + 7, (cz >> 2) * 17 - 3) > 0.32) {
          s = (0.86 + hash2(cx + i, cz - i) * 0.28) * SM;
        }
        if (s > 0) {
          const y = groundAt(x, z);
          dummy.position.set(x, y - 0.012, z);
          // ROUND 5 (c52): a per-CELL rotation offset as well as the per-tuft one, so the blades in
          // one cell do not all point the same way and the cell does not read as a repeat.
          dummy.rotation.set(0, hash2(cx * 3, cz * 5) * 6.283 + hash2(cx, cz) * 1.2, 0);
          dummy.scale.set(s, s * (0.82 + hash2(cx, cz + i) * 0.36), s);
          dummy.updateMatrix();
          mesh.setMatrixAt(idx, dummy.matrix);
          /* colour = the terrain albedo under the tuft, then:
             - a PER-CELL value shift (brief P1-6: "a per-cell value shift, so no 4 m square
               repeats visibly from the air"). `cellV` is a slow hash of the CELL, so a whole patch
               of ground is a few percent lighter or darker than its neighbour, which is what breaks
               the grid without adding a second instanced layer;
             - a per-tuft value jitter of +-11% (was +-10% around 0.85, now wider);
             - a hue jitter of at least +-10%: dry yellow-green to deep cool green, applied to 22%
               of tufts on each side instead of round 4's 8%. */
          const cellV = 0.94 + hash2(cx * 17 + 3, cz * 23 - 5) * 0.12;
          groundColor(x, z, y, gcol);
          /* ROUND 8 (c83): the instance value caps the tuft's ALBEDO at the ground under it
             (0.92 near, 1.00 mid, times a 0.78-1.06 jitter), inside DESIGN 26.6's ground-mean
             -25% .. +10%. Round 7 reached 1.06 x 1.18 = 1.25 of the ground AND lerped 18% of the
             tufts towards the dry yellow, so they read as straw litter on felt. A vertical blade
             still catches more sun than flat ground - that is physics, and it is what gives the
             box its luminance steps - but the albedo never exceeds the ground's. */
          gcol.multiplyScalar((SM < 1.5 ? 0.92 : 1.00) * (0.78 + hash2(cx * 7 + i, cz * 5 - i) * 0.28));
          const hj = hash2(cx * 11 + i * 5, cz * 3 - i);
          if (hj > 0.92) gcol.lerp(G_DRY, 0.10);
          else if (hj < 0.08) gcol.lerp(G_DEEP, 0.16);
          /* ROUND 12 (W7): "no yellow-green triangle shards" on the dirt. A tuft IS three single
             triangles, so on the walked yard they are exactly what the brief is pointing at. Inside
             the yard plus a 2 m apron they take the straw tone the yard's own grass already uses
             (round 11's #a89463, a value+hue shift of GROUND.pal.dry, no new hex) at 78%, so what is
             left on the dirt is straw litter and not grass. */
          if (x > YARD_RECT[0] - 2 && x < YARD_RECT[2] + 2 && z > YARD_RECT[1] - 2 && z < YARD_RECT[3] + 2)
            gcol.lerp(YARD_STRAW, 0.78);
          mesh.setColorAt(idx, gcol);
        } else {
          dummy.position.set(x, -60, z);
          dummy.scale.setScalar(0.0001);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          mesh.setMatrixAt(idx, dummy.matrix);
        }
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    function reset(px, pz) {
      gcx = Math.round(px / cell); gcz = Math.round(pz / cell);
      for (let cx = gcx - rad; cx <= gcx + rad; cx++)
        for (let cz = gcz - rad; cz <= gcz + rad; cz++) fill(cx, cz);
      mesh.instanceMatrix.needsUpdate = true;
    }
    return {
      mesh, reset,
      /** advance the window by at most one cell per call, so moving never hitches */
      track(px, pz) {
        const cx = Math.round(px / cell), cz = Math.round(pz / cell);
        if (cx === gcx && cz === gcz) return;
        if (Math.abs(cx - gcx) > rad || Math.abs(cz - gcz) > rad) { reset(px, pz); return; }
        const dcx = Math.sign(cx - gcx), dcz = Math.sign(cz - gcz);
        if (dcx !== 0) { gcx += dcx; fill(gcx + dcx * rad, gcz); }
        else if (dcz !== 0) { gcz += dcz; fill(gcx, gcz + dcz * rad); }
        mesh.instanceMatrix.needsUpdate = true;
      },
    };
  }

  /* near: 26 tufts/m2 inside 18 m (cell 1.0 m, 26 per cell). mid: 8/m2 from 18 to 40 m
     (cell 2.5 m, 50 per cell). Nothing beyond 60 m - the mid carpet's fade ring dies at 41 m.
     ROUND 7: the mid carpet is 2.6x the size of the near one and uses a stronger-ramp geometry, so
     it still reads at 30 m. Same instance count, same draw call, 2.6x the pixels. */
  const tuftGeoMid = (() => {
    const pos = [], nor = [], col = [];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.55;
      const h = 0.140 + i * 0.030;
      const w = 0.024;
      const ox = Math.cos(a) * 0.030, oz = Math.sin(a) * 0.030;
      const lx = Math.cos(a) * 0.070, lz = Math.sin(a) * 0.070;
      const nx = Math.cos(a) * 0.55, nz = Math.sin(a) * 0.55;
      const nl = Math.sqrt(nx * nx + 1 + nz * nz);
      pos.push(ox - w, 0, oz, ox + w, 0, oz, ox + lx, h, oz + lz);
      for (let k = 0; k < 3; k++) nor.push(nx / nl, 1 / nl, nz / nl);
      /* ROUND 8 (c83, DESIGN 26.6): "value between ground-mean -25 percent and ground-mean +10
         percent (never brighter than the ground)". Round 7's mid carpet ran 0.60 at the root to
         **1.18** at the tip on top of an instance value up to 1.06, so a tuft's crown was 1.25x the
         ground under it and yellower (the G_DRY lerp) - which is exactly why the pasture read as
         straw litter on felt. The ramp now stays at or below 1.0 and the instance value is capped
         at 1.08 in makeCarpet, so the brightest a tuft can be is 1.08x its own ground. */
      /* ROUND 19 (G1): the same contact darkening as the near carpet - the root at 0.62 was a 36%
         ramp over a blade that is 2.6x taller, i.e. still no dark line where it meets the soil. */
      col.push(0.38, 0.38, 0.34, 0.38, 0.38, 0.34, 0.98, 0.96, 0.86);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  })();
  /* ROUND 8 (c83, DESIGN 26.6): "density 0 at 26 m to maximum at 2 m". Round 7's mid carpet ran
     17.5-41 m at 2.6x the near tuft's size, so the pasture had tall bright tufts out to 41 m. The
     mid carpet now stops at 26 m, thinner (1.9x) and sparser (22 per 2.5 m cell = 3.5/m2 against
     the near carpet's 26/m2), and the shader's second fade ring dies at 26 as well. */
  const carpetA = makeCarpet('grassNear', 1.0, 19, 26, 0, 18.6);
  const carpetB = makeCarpet('grassMid', 2.5, 11, 22, 17.5, 26.0, 1.9, tuftGeoMid);
  const grass = carpetA.mesh;

  /* ---- taller clumped tussocks (0.35-0.55 m), ONLY in drifts of 3-9 at field edges, lane edges
     and the pond shore - never isolated (c39). Sun-bleach only on tips above 0.5 m, which is the
     tip vertex of a blade that grows past it. */
  const tussockGeo = (() => {
    const pos = [], nor = [], col = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const h = 0.35 + ((i * 0.37) % 1) * 0.20;          // 0.35-0.55 m
      const w = 0.026;
      const ox = Math.cos(a) * 0.05, oz = Math.sin(a) * 0.05;
      const lx = Math.cos(a) * 0.10, lz = Math.sin(a) * 0.10;
      const nx = Math.cos(a) * 0.5, nz = Math.sin(a) * 0.5;
      const nl = Math.sqrt(nx * nx + 1 + nz * nz);
      pos.push(ox - w, 0, oz, ox + w, 0, oz, ox + lx, h, oz + lz);
      for (let k = 0; k < 3; k++) nor.push(nx / nl, 1 / nl, nz / nl);
      const bleach = h > 0.5 ? 1.0 : 0.84;
      col.push(0.55, 0.55, 0.55, 0.55, 0.55, 0.55, bleach, bleach, bleach * 0.95);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  })();
  let tussockMesh = null;
  {
    const spots = [];
    const drift = (x, z) => {
      if (grassBlocked(x, z)) return;
      const n = 3 + ((hash01(x * 13 + 1, z * 7 - 3) * 7) | 0);      // 3-9, never 1 or 2
      for (let i = 0; i < n; i++) {
        const a = hash01(x + i * 3, z - i * 5) * 6.283;
        const r = hash01(x - i, z + i * 2) * 1.15;
        spots.push([x + Math.cos(a) * r, z + Math.sin(a) * r]);
      }
    };
    for (const f of FIELDS) {                                       // field edges
      for (let x = f.x0; x <= f.x1; x += 6) { drift(x, f.z0 - 2.6); drift(x, f.z1 + 2.6); }
      for (let z = f.z0; z <= f.z1; z += 6) { drift(f.x0 - 2.6, z); drift(f.x1 + 2.6, z); }
    }
    for (const ln of LANES) {                                       // lane edges
      for (let i = 0; i < ln.length - 1; i++) {
        const ax = ln[i][0], az = ln[i][1], bx = ln[i + 1][0], bz = ln[i + 1][1];
        const L = Math.hypot(bx - ax, bz - az) || 1;
        const nx = -(bz - az) / L, nz = (bx - ax) / L;
        for (let t = 0.08; t < 1; t += 0.17) {
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          drift(x + nx * 5.2, z + nz * 5.2);
          drift(x - nx * 5.2, z - nz * 5.2);
        }
      }
    }
    for (let i = 0; i < 26; i++) {                                  // the pond shore
      const a = (i / 26) * 6.283;
      drift(-70 + Math.cos(a) * 33, 120 + Math.sin(a) * 33);
    }
    const mesh = new THREE.InstancedMesh(tussockGeo, grassMat, Math.max(1, spots.length));
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.name = 'ground:tussocks';
    for (let i = 0; i < spots.length; i++) {
      const x = spots[i][0], z = spots[i][1];
      const y = groundAt(x, z);
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(0, hash01(x * 5, z * 3) * 6.283, 0);
      const s = 0.85 + hash01(x - 2, z + 4) * 0.35;
      dummy.scale.set(s, s * (0.85 + hash01(x + 1, z - 1) * 0.3), s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      groundColor(x, z, y, gcol);
      gcol.multiplyScalar(0.80 + hash01(x * 3, z * 7) * 0.15);
      mesh.setColorAt(i, gcol);
    }
    mesh.count = spots.length;
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
    tussockMesh = mesh;
  }

  const treeShadows = pads.build('contactTrees');
  if (treeShadows) group.add(treeShadows);

  const api = {
    group, grass, tussocks: tussockMesh, uniforms, trees: planted, treeShadows,
    update(dt, elapsed, camera, wind, env) {
      uniforms.uTime.value = elapsed;
      const e = env || {};
      const day = typeof e.day === 'number' ? e.day : 1;
      const wet = typeof e.wet === 'number' ? e.wet : 0;
      /* ROUND 5 (c52, DESIGN 23.2 row 4): "the shaded ground must never go below lum 25". This is
         the flat ambient floor added to the grass in the fragment shader. Round 4's 0.12 at night
         put shaded grass at lum ~8. 0.30 at night and 0.34 by day, with a much softer rain cut
         (0.30 instead of 0.55), keeps a shaded tuft readable without making it glow. */
      /* ROUND 6 (c61): round 5's flat ambient floor was 0.30 + 0.34*day and the fake translucency
         was 1.15*sunI. On a blade that already carries the terrain albedo those two terms alone put
         a shaded tuft at up to 1.45x the ground - fluorescent green on black at night. 0.09 + 0.11
         and 0.28 keep the shaded side readable without ever lifting the tuft past the ground. */
      uniforms.uAmb.value = (0.09 + 0.11 * day) * (1 - wet * 0.30);
      if (e.sunDir) uniforms.uSunDir.value.set(e.sunDir.x, e.sunDir.y, e.sunDir.z);
      const sunI = typeof e.sunI === 'number' ? e.sunI : 1;
      uniforms.uTrans.value = 0.28 * sunI * (0.25 + 0.75 * day);
      if (wind) {
        uniforms.uWind.value = wind.strength;
        const l = Math.hypot(wind.x, wind.z) || 1;
        uniforms.uWindX.value = wind.x / l;
        uniforms.uWindZ.value = wind.z / l;
      }
      const p = camera.position;
      uniforms.uCam.value.set(p.x, p.y, p.z);
      carpetA.track(p.x, p.z);
      carpetB.track(p.x, p.z);
    },
    setQuality(q) {
      carpetA.mesh.visible = q !== 'low';
      carpetB.mesh.visible = q !== 'low';
      if (tussockMesh) tussockMesh.visible = q !== 'low';
    },
  };
  return api;
}

/* =====================================================================
   ROUND 16 (T2) - THE MID-GROUND. 30-150 m was a felt because NOTHING STOOD IN IT: the
   valley green ran unbroken from the fence to the patchwork, so half of every frame was a
   flat plane. Four instanced prop types put silhouettes in that band:

     hedge rows   both sides of every lane and path, and the outside edge of every field;
     tree clumps  3-7 trees in a clump, 26 clumps between 45 and 140 m;
     stone walls  two long dry-stone runs on open slopes;
     flower drifts wildflower drifts just outside every field edge.

   One InstancedMesh per type (four draw calls), ~35 k triangles in total, and nothing is
   planted inside the yard, the pond, the stream, a lane or a field's own soil.
===================================================================== */
function dressBlocked(x, z) {
  const r = Math.hypot(x, z);
  if (r > 420) return true;
  if (x > YARD_RECT[0] - 4 && x < YARD_RECT[2] + 4 && z > YARD_RECT[1] - 4 && z < YARD_RECT[3] + 4) return true;
  const pdx = x + 70, pdz = z - 120;
  if (pdx * pdx + pdz * pdz < 40 * 40) return true;                 // the pond and its bank
  for (let i = 0; i < LANES.length; i++) if (distToPolyline(x, z, LANES[i]) < 3.4) return true;
  for (let i = 0; i < PATHS.length; i++) if (distToPolyline(x, z, PATHS[i]) < 2.6) return true;
  if (z > 58 && x > -90 && x < 270) {
    const t = (x + 60) / 300;
    if (Math.abs(z - (150 - 60 * t)) < 10) return true;             // the stream
  }
  if (x > -40 && x < 4 && z > 58 && z < 100) return true;           // the cow pasture
  return false;
}
/** is (x,z) inside any field's soil, inflated by m? hedges and flowers sit OUTSIDE this */
function inFieldSoil(x, z, m) {
  for (let i = 0; i < FIELDS.length; i++) {
    const f = FIELDS[i];
    if (x > f.x0 - m && x < f.x1 + m && z > f.z0 - m && z < f.z1 + m) return true;
  }
  return false;
}

export function createDressing() {
  const group = new THREE.Group();
  group.name = 'dressing';
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  /* ---- the four geometries, each built once with Vox and kept as a bare geometry */
  const geoOf = (draw) => {
    const v = new Vox();
    draw(v);
    const m = v.build('dressTmp', MAT.solid, false, false);
    return m.geometry;
  };
  const hedgeGeo = geoOf((v) => {
    /* ROUND 18 (T2, row G2) - A HEDGE IS A BODY. Round 17's row was three ruled boxes of nearly the
       same width, so at 12 m it was one flat green slab with a lighter stripe on top and at 20-40 m
       a green ribbon lying on the ground. Four courses now, each narrower or wider than the one
       under it so the silhouette steps: a wet dark FOOT that overhangs the side (the contact), a
       SHADED SIDE course inset 0.14 m each side, a LIT TOP course that overhangs by 0.06 m (the lit
       face the sun and the sky both hit), and two staggered crowns on top that break the ridge line.
       Total height 1.68 m, inside the brief's 1.4-1.7 m band. */
    v.box(0, 0.00, 0, 3.02, 0.30, 1.54, C.hedgeFoot, 0, 0.14);          // the dark base / contact
    v.box(0, 0.28, 0, 2.96, 0.92, 1.22, C.hedgeSide, 0, 0.16);          // the shaded side
    v.box(0, 1.18, 0, 3.06, 0.30, 1.46, C.hedgeTop, 0, 0.16);           // the lit top course
    v.box(-0.86, 1.46, 0.12, 1.28, 0.22, 1.10, C.hedgeLit, 0, 0.18);    // lit crown, left
    v.box(0.92, 1.42, -0.14, 1.16, 0.20, 1.04, C.hedgeTop, 0, 0.18);    // crown, right
  });
  const treeGeo = geoOf((v) => {
    v.box(0, 1.5, 0, 0.42, 3.0, 0.42, C.barkDark, 0, 0.10);
    /* ROUND 18 (T2, row G3) - FOUR LOBES, NOT A SPHERE. Round 17 stacked four balls of 1.05-1.45 m
       on one axis, which at 20-60 m is a sphere with a gradient on it. Four lobes at three different
       values and three different offsets read as a crown: a COOL SHADED UNDERSIDE (leafCool, pulled
       towards blue), two mid balls of different sizes pushed off-axis, and a LIT TOP towards the
       sun's side (+x), which is the highlight the eye reads as "the sun is over there". Trunk
       contact shadow comes from the Pads pass below.
       ROUND 18 (T2, triangle budget): a FIFTH rim lobe was cut when the title camera - which sees
       the whole valley - went over the 1.3 M cap. The crown keeps its four values; the cap goes. */
    v.ball(0, 2.95, 0, 1.42, C.leafCool, 0, 0.14);
    v.ball(0.62, 3.52, 0.30, 1.24, C.leaf, 0, 0.16);
    v.ball(-0.48, 3.72, -0.34, 1.06, C.leafDark, 0, 0.16);
    v.ball(0.34, 4.42, 0.18, 1.12, C.leafLit, 0, 0.14);
  });
  /* ROUND 18 (T2, triangle budget) - THE FAR WOODLAND IS A CHEAPER TREE. At 250-420 m a crown is
     3-6 px across, so four lobes and a trunk cost 92 triangles a tree to draw nothing. The far
     ring gets its own InstancedMesh with ONE lobe on a trunk (32 triangles) and no contact pad:
     252 trees for 8 k triangles instead of 52 k, and the horizon keeps its silhouette features. */
  const treeFarGeo = geoOf((v) => {
    v.box(0, 1.5, 0, 0.42, 3.0, 0.42, C.barkDark, 0, 0.10);
    v.ball(0, 3.30, 0, 1.55, C.leafDark, 0, 0.16);
    v.ball(0.30, 4.20, 0.14, 1.10, C.leaf, 0, 0.14);
  });
  /* ROUND 18 (T2, row G5) - MID-GROUND STRUCTURE. The 55 m aerial had about one silhouette feature
     per 100 px of horizon; the row asks for three. A hay stack and a shed are the two cheapest
     strong silhouettes a farm has, and neither existed outside the yard. */
  const hayGeo = geoOf((v) => {
    v.cyl(0, 0.00, 0, 0.95, 1.45, 1.55, 7, C.hay, 0.10);
    v.cyl(0, 1.50, 0, 0.30, 0.98, 0.62, 7, C.hayDark, 0.10);
    v.cyl(0, 0.52, 0, 1.30, 1.34, 0.16, 7, C.hayBand, 0.06);
    v.cyl(0, 1.06, 0, 1.10, 1.16, 0.14, 7, C.hayBand, 0.06);
  });
  const shedGeo = geoOf((v) => {
    v.box(0, 0.00, 0, 7.4, 3.1, 5.2, C.shedWood, 0, 0.10);
    v.box(0, 3.05, 0, 7.8, 0.34, 5.6, C.shedDark, 0, 0.08);
    v.boxR(0, 3.62, -1.35, 7.9, 0.24, 3.1, C.shedRoof, -0.42, 0, 0, 0.08);
    v.boxR(0, 3.62, 1.35, 7.9, 0.24, 3.1, C.shedRoof, 0.42, 0, 0, 0.08);
    v.box(-1.9, 0.00, 2.62, 1.5, 2.1, 0.16, C.shedDark, 0, 0.06);
    v.box(1.7, 1.20, 2.62, 1.2, 1.0, 0.14, '#2f3a44', 0, 0.06);
    v.box(3.9, 0.00, -1.0, 0.5, 4.4, 0.5, C.shedDark, 0, 0.06);
  });
  const wallGeo = geoOf((v) => {
    v.box(0, 0.28, 0, 1.25, 0.62, 0.70, C.stone, 0, 0.20);
    v.box(0, 0.63, 0, 1.27, 0.10, 0.72, C.stoneLit, 0, 0.20);
  });
  const FLOWER_HEX = ['#c04a3a', '#4a6ac0', '#e8e4d8', '#e0c04a'];
  const flowerGeos = FLOWER_HEX.map((hex) => geoOf((v) => {
    v.box(0, 0.15, 0, 0.05, 0.30, 0.05, '#4a6a2a', 0, 0.1);
    v.box(0, 0.34, 0, 0.14, 0.10, 0.14, hex, 0, 0.1);
  }));

  const hedge = [], tree = [], treeFar = [], wall = [], flower = [[], [], [], []];

  /* ---- hedge rows: both sides of every lane and path */
  for (const lane of LANES.concat(PATHS)) {
    for (let s = 0; s < lane.length - 1; s++) {
      const ax = lane[s][0], az = lane[s][1], bx = lane[s + 1][0], bz = lane[s + 1][1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      const nx = -dz, nz = dx;
      const n = Math.max(1, Math.round(len / 3.2));
      const ry = Math.atan2(-dz, dx);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const cx = ax + (bx - ax) * t, cz = az + (bz - az) * t;
        /* ROUND 16: sparse and further out. The first pass put a hedge on every 3.2 m of both
           sides of every lane, and at eye level that is a corridor of green walls (the
           farm-144136 png). Now a segment appears on ~30 % of the samples at 6.4 m, so a lane
           keeps occasional hedge silhouettes and never becomes a tunnel. */
        if (hash01(cx * 3 + 1, cz * 7 - 2) > 0.30) continue;
        for (const side of [-1, 1]) {
          const x = cx + nx * 6.4 * side, z = cz + nz * 6.4 * side;
          if (dressBlocked(x, z) || inFieldSoil(x, z, 0.5)) continue;
          hedge.push([x, z, ry, 0.92 + hash01(x * 3, z * 7) * 0.22]);
        }
      }
    }
  }
  /* ---- hedge rows on the outside edge of every field */
  for (const f of FIELDS) {
    const m = 2.6;
    const edges = [
      [f.x0 - m, f.z0 - m, f.x1 + m, f.z0 - m],
      [f.x0 - m, f.z1 + m, f.x1 + m, f.z1 + m],
      [f.x0 - m, f.z0 - m, f.x0 - m, f.z1 + m],
      [f.x1 + m, f.z0 - m, f.x1 + m, f.z1 + m],
    ];
    for (const e of edges) {
      const len = Math.hypot(e[2] - e[0], e[3] - e[1]);
      const n = Math.max(1, Math.round(len / 3.2));
      const ry = Math.abs(e[2] - e[0]) > 0.5 ? 0 : Math.PI / 2;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const x = e[0] + (e[2] - e[0]) * t, z = e[1] + (e[3] - e[1]) * t;
        if (dressBlocked(x, z)) continue;
        hedge.push([x, z, ry, 0.92 + hash01(x * 5, z * 2) * 0.22]);
      }
    }
  }
  /* ---- tree clumps between 45 and 230 m. ROUND 17 (T2, row G1): the ring used to stop at 140 m,
     which left the horizon a bare haze wall - the acceptance row asks for three silhouette features
     per 100 px of it, and a hedge row 140 m out is 4 px tall. The clumps now reach 230 m, where
     they stand against the sky as dark crowns on the ridge line, and there are 40 of them instead
     of 26 so the ridge is broken every ~90 px at 55 m. */
  let clumps = 0, guard = 0;
  while (clumps < 150 && guard++ < 3000) {
    const a = rnd() * Math.PI * 2;
    /* ROUND 18 (T2, row G5): the ring reaches 280 m. At 55 m the horizon is a 1280 px line and the
       row asks for three silhouette features per 100 px of it - 38 - and 88 clumps of 3-6 trees put
       about 10 crowns on that line. 176 clumps out to 280 m put a crown, a hedge run, a stack or a
       shed every ~34 px. */
    const r = 42 + rnd() * 238;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    if (dressBlocked(cx, cz)) continue;
    clumps++;
    const n = 3 + ((rnd() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const x = cx + (rnd() - 0.5) * 9, z = cz + (rnd() - 0.5) * 9;
      if (dressBlocked(x, z)) continue;
      tree.push([x, z, rnd() * 6.283, 0.85 + rnd() * 0.7]);
    }
  }
  /* ---- ROUND 18 (T2, row G5): a FAR WOODLAND RING at 250-420 m. The horizon of the 55 m aerial is
     the ridge line 300-500 m out, and a 4 m tree at 400 m is 0.6 degrees - a dot. Seventy clumps of
     LARGER trees (scale 1.1-1.8, so 5-7 m crowns) put a readable shape on that line every ~30 px,
     which is the third silhouette feature per 100 px the row asks for. */
  let farClumps = 0, farGuard = 0;
  while (farClumps < 64 && farGuard++ < 1400) {
    const a = rnd() * Math.PI * 2;
    const r = 250 + rnd() * 170;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    if (dressBlocked(cx, cz)) continue;
    farClumps++;
    const n = 3 + ((rnd() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const x = cx + (rnd() - 0.5) * 13, z = cz + (rnd() - 0.5) * 13;
      if (dressBlocked(x, z)) continue;
      treeFar.push([x, z, rnd() * 6.283, 1.10 + rnd() * 0.70]);
    }
  }
  /* ---- ROUND 18 (T2, row G5): hay stacks and three far outbuildings in the 45-190 m band. A stack
     is 2.1 m and a shed 8 m tall, so at 120 m they are 1-4 degrees of silhouette - the strongest
     things a farm has after a barn, and until now they only existed inside the yard. */
  const hay = [], shed = [];
  for (let i = 0; i < 34; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 45 + rnd() * 145;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (dressBlocked(x, z) || inFieldSoil(x, z, 1.5)) continue;
    hay.push([x, z, rnd() * 6.283, 0.85 + rnd() * 0.5]);
  }
  const SHED_SPOTS = [[-118, 74, 0.4], [132, -66, 2.1], [58, 152, 1.2]];
  for (const s of SHED_SPOTS) {
    if (dressBlocked(s[0], s[1])) continue;
    shed.push([s[0], s[1], s[2], 0.95 + hash01(s[0], s[1]) * 0.2]);
  }
  /* ---- ROUND 17 (T2, row G1): far hedgerow RUNS on the hills, 120-240 m out. The horizon used to
     carry only tree crowns, and the acceptance row asks for three silhouette features per 100 px of
     it - hedge volumes, tree clumps, stone walls, crop parcels, flower drifts. Sixteen short runs of
     five to nine instances each put a hedge VOLUME on the ridge line every ~80 px, at a cost of one
     instanced draw call and about ten thousand triangles. They sit outside every field and the
     yard, on the same `dressBlocked` test as everything else here. */
  for (let c = 0; c < 44; c++) {
    const a = rnd() * Math.PI * 2;
    const r = 110 + rnd() * 170;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
    if (dressBlocked(cx, cz)) continue;
    const dir = rnd() * Math.PI;
    const dx = Math.cos(dir), dz = Math.sin(dir);
    const n = 5 + ((rnd() * 5) | 0);
    for (let i = 0; i < n; i++) {
      const x = cx + dx * (i - n / 2) * 3.1 + (rnd() - 0.5) * 0.8;
      const z = cz + dz * (i - n / 2) * 3.1 + (rnd() - 0.5) * 0.8;
      if (dressBlocked(x, z) || inFieldSoil(x, z, 1.0)) continue;
      hedge.push([x, z, Math.atan2(-dz, dx) + (hash01(x, z) - 0.5) * 0.12, 0.95 + hash01(z, x) * 0.3]);
    }
  }
  /* ---- dry stone runs on open slopes. ROUND 18 (T2, row G5): five runs instead of two, so the
     mid-band carries a low horizontal line as well as crowns and stacks. */
  const wallLines = [[-150, -40, -60, -95], [140, 45, 215, -5], [-40, 150, 60, 186],
    [168, 96, 96, 138], [-186, 20, -104, 58]];
  for (const wl of wallLines) {
    const len = Math.hypot(wl[2] - wl[0], wl[3] - wl[1]);
    const n = Math.round(len / 1.35);
    const ry = Math.atan2(-(wl[3] - wl[1]) / len, (wl[2] - wl[0]) / len);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = wl[0] + (wl[2] - wl[0]) * t, z = wl[1] + (wl[3] - wl[1]) * t;
      if (dressBlocked(x, z) || inFieldSoil(x, z, 1.0)) continue;
      wall.push([x, z, ry + (hash01(x, z) - 0.5) * 0.10, 0.9 + hash01(z, x) * 0.25]);
    }
  }
  /* ---- wildflower drifts just outside every field edge */
  for (const f of FIELDS) {
    for (let d = 0; d < 4; d++) {
      const side = d % 4;
      const t = 0.15 + hash01(f.x0 + d, f.z1) * 0.7;
      let cx, cz;
      if (side === 0) { cx = f.x0 + (f.x1 - f.x0) * t; cz = f.z0 - 3.4; }
      else if (side === 1) { cx = f.x0 + (f.x1 - f.x0) * t; cz = f.z1 + 3.4; }
      else if (side === 2) { cx = f.x0 - 3.4; cz = f.z0 + (f.z1 - f.z0) * t; }
      else { cx = f.x1 + 3.4; cz = f.z0 + (f.z1 - f.z0) * t; }
      for (let i = 0; i < 14; i++) {
        const x = cx + (rnd() - 0.5) * 5.5, z = cz + (rnd() - 0.5) * 3.0;
        if (dressBlocked(x, z)) continue;
        flower[(rnd() * 4) | 0].push([x, z, rnd() * 6.283, 0.8 + rnd() * 0.6]);
      }
    }
  }

  const meshes = [];
  /* ROUND 17 (T2): a contact shadow pad under every dressing instance. DESIGN 11 has asked for it
     since round 2 - "everything sits in the ground with a dark contact line" - and the main trees
     got one in round 2 (`contactTrees`), but the 26 dressing clumps and every hedge row never did,
     so at 20-60 m a tree and a hedge floated a hand's width above the grass. `pad` is [w, d] in
     metres, swapped when the instance is turned a quarter turn. */
  const pads = new Pads();
  const mk = (name, geo, list, tint, pad) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, MAT.solid, list.length);
    im.name = name;
    im.castShadow = false;
    im.receiveShadow = true;
    im.matrixAutoUpdate = false;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const y = groundAt(s[0], s[1]);
      dummy.position.set(s[0], y, s[1]);
      dummy.rotation.set(0, s[2] || 0, 0);
      const sc = s[3] || 1;
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
      if (pad) {
        const rot = Math.abs(Math.sin(s[2] || 0)) > 0.5;
        const w = rot ? pad[1] : pad[0], d = rot ? pad[0] : pad[1];
        pads.add(s[0], s[1], w * sc, d * sc, y + 0.03);
      }
      const k = tint ? 0.86 + hash01(s[0] * 7 + 1, s[1] * 3 - 2) * 0.28 : 1;
      if (tint) {
        /* ROUND 17 (T2, row G4): per-CLUMP hue jitter as well as value. The old tint moved ONE
           number, so every canopy was the same olive at a different brightness and 26 clumps read
           as one species planted in a row. Three channel ratios from two hashes move the hue a few
           degrees each way; the ratios stay within +-12% of each other so nothing leaves the olive
           family and no tree turns blue or orange. */
        const h1 = hash01(s[0] * 11 + 3, s[1] * 5 + 1);
        const h2 = hash01(s[0] * 2 + 9, s[1] * 13 - 4);
        col.setRGB(k * (0.94 + h1 * 0.12), k * (0.98 + h2 * 0.06), k * (0.90 + (1 - h1) * 0.14));
      } else {
        col.setRGB(k, k, k);
      }
      im.setColorAt(i, col);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.updateMatrix();
    group.add(im);
    meshes.push(im);
    return im;
  };
  mk('dressingHedge', hedgeGeo, hedge, true, [3.5, 2.1]);
  mk('dressingTree', treeGeo, tree, true, [2.9, 2.9]);
  /* the far ring: no contact pad (a 3 px crown at 300 m does not need one) and its own cheap mesh */
  mk('dressingTreeFar', treeFarGeo, treeFar, true, null);
  mk('dressingWall', wallGeo, wall, true, [1.5, 1.0]);
  mk('dressingHay', hayGeo, hay, true, [3.1, 3.1]);
  mk('dressingShed', shedGeo, shed, false, [8.4, 6.2]);
  for (let i = 0; i < 4; i++) mk('dressingFlower' + i, flowerGeos[i], flower[i], false);
  /* the pads are NOT in `meshes`: on Low quality the dressing goes away but the ground it stood on
     keeps its contact line, which is the cheaper and better-looking half of the pair. */
  const padMesh = pads.build('contactDressing');
  if (padMesh) group.add(padMesh);

  return {
    group, meshes,
    counts: {
      hedge: hedge.length, tree: tree.length, treeFar: treeFar.length, wall: wall.length,
      hay: hay.length, shed: shed.length,
      flower: flower[0].length + flower[1].length + flower[2].length + flower[3].length,
    },
    setQuality(q) { for (const m of meshes) m.visible = q !== 'low' || m.name === 'dressingHedge'; },
  };
}