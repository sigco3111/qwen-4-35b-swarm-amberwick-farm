// props.js - owner: land
// Everything small in the farmyard and around the fields: shop stall, well, chicken coop and its
// run, doghouse, yard lamp, hay bales, laundry, the post-and-rail fences, the gates at the lane
// mouths, and the FOR SALE signs that swing their gate open when a field is bought.
import * as THREE from 'three';
import { groundAt } from './height.js';
import { Vox, MAT, Pads, makeGlows, textTexture, rnd, rrange } from './vox.js';
import { addSolid, addCircle, addIndoor } from './solids.js';
import { FIELDS, GATE_W } from './decals.js';

/* ROUND 6 (b88 / c66). Two sweeps in one table:
   - **b88** "the fence must stop being one orange: three weathered tones, greyer at the top rail".
     Round 5 used a single `rail: '#8a6a45'` for posts, lower rails and upper rails alike, which is
     why the whole fence read as one saturated orange. Now there are four: a greyer, silvered TOP
     rail (it weathers first), a mid lower rail, a darker post and a dark base course where the post
     meets the ground.
   - **c66** every hex here is at or above the luminance of `#2a2a2a`. The round-5 sweep found the
     lamp post at `#3a3a3a`, which is 58 luminance on paper but renders as a black pole in third
     person, because a vertical cylinder face turned away from an 11 degree sun receives nothing but
     the hemisphere and `#3a3a3a` in linear is 0.036. Weathered iron is `#5c5c55` now. */
const C = {
  wood: '#7a5a3a', woodDark: '#66492f', stone: '#9a958a',
  trim: '#f0e6d2', red: '#c8452f', cream: '#f2e7cf', roof: '#6b4a3a',
  /* ROUND 8 (c83, DESIGN 26.6): "no black or blue-grey bars ... the foreground fence rail at
     (0,1.7,26) must read as wood (hue 20-35, sat 0.25-0.5)". Round 6's silvered top rail #9c917c
     is a grey-beige at sat 0.19, and under a cool sky it measured as concrete. The four tones are
     now one warm wood family in three value steps plus a foot: railTop is the LIT step, railMid the
     mid, post the dark, postFoot the wet base - all inside hue 26-36. */
  railTop: '#a08663',      // the lit step, the top rail
  railMid: '#8a6a45',      // the mid step, the lower rail
  post: '#7a6042',         // the dark step, the post
  postFoot: '#5e4a33',     // the darker course where the post meets the ground
  // ROUND 8 (b120): the well, the stall and the coop were single-hex boxes. Three stone courses
  // and three plank tones so each reads as built, not as a solid.
  stoneLit: '#b5afa3', stoneDark: '#7a756c', plankLit: '#8f6f4a',
};

// the six field gates: where each lane actually crosses into its field (DESIGN 1.3 / 1.4)
export const FIELD_GATES = {
  home: { x: 34, z: 14, edge: 'w' },
  barley: { x: -4, z: -46, edge: 's' },
  sunflower: { x: 96, z: 4, edge: 'w' },
  corn: { x: 44, z: 75, edge: 'w' },
  pumpkin: { x: -50, z: 28, edge: 'e' },
  lavender: { x: -62, z: -70, edge: 'e' },
};
const PRICES = { home: null, barley: '1,200', sunflower: '2,600', corn: '5,000', pumpkin: '7,000', lavender: '12,000' };

// every fence post gets its own little contact shadow (round 2, DESIGN 11: "everything sits in the
// ground with a dark contact line"). One merged mesh for the whole farm, so it costs one draw call.
const postPads = new Pads();

/* --------------------------------------------------------------- fences */
/** Axis-aligned post and rail fence. gaps = [distance from the start, width]. */
function fenceRun(v, pads, ax, az, bx, bz, gaps) {
  const alongX = Math.abs(bx - ax) >= Math.abs(bz - az);
  const len = alongX ? Math.abs(bx - ax) : Math.abs(bz - az);
  const sx = Math.sign(bx - ax) || 1, sz = Math.sign(bz - az) || 1;
  const y0 = Math.min(groundAt(ax, az), groundAt(bx, bz));
  const inGap = (s) => {
    for (let i = 0; i < gaps.length; i++) if (s > gaps[i][0] - gaps[i][1] / 2 && s < gaps[i][0] + gaps[i][1] / 2) return true;
    return false;
  };
  // posts
  const step = 2.6;
  for (let s = 0; s <= len + 0.001; s += step) {
    if (inGap(s)) continue;
    const x = alongX ? ax + sx * s : ax;
    const z = alongX ? az : az + sz * s;
    v.box(x, y0 - 0.1, z, 0.17, 1.35, 0.17, C.post, 0, 0.16);
    // b88: the darker course where the post meets the ground - rotted, wet, shaded
    v.box(x, y0 - 0.12, z, 0.20, 0.30, 0.20, C.postFoot, 0, 0.14);
    // round 2: a soft contact darkening so no post looks like it is floating
    postPads.add(x, z, 1.05, 1.05, groundAt(x, z) + 0.03);
  }
  // rails, split around the gaps
  let cursor = 0;
  const segs = [];
  const sorted = gaps.slice().sort((a, b) => a[0] - b[0]);
  for (const g of sorted) {
    const a = Math.max(0, g[0] - g[1] / 2), b = Math.min(len, g[0] + g[1] / 2);
    if (a > cursor) segs.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < len) segs.push([cursor, len]);
  for (const s of segs) {
    const mid = (s[0] + s[1]) / 2, l = s[1] - s[0];
    if (l < 0.2) continue;
    /* b88: the two rails are no longer the same hex. The top rail is silvered grey-brown because
       that is the one the weather gets first, the lower rail keeps the warm mid tone, and each
       rail is drawn as TWO planks 0.42 m apart with a shadow gap between them, so a rail has a
       plank line at 0.42 m instead of being one smooth bar. */
    const railAt = (hy, hex, jit) => {
      if (alongX) v.box(ax + sx * mid, y0 + hy, az, l, 0.13, 0.1, hex, 0, jit);
      else v.box(ax, y0 + hy, az + sz * mid, 0.1, 0.13, l, hex, 0, jit);
    };
    railAt(0.52, C.railMid, 0.16);
    railAt(1.00, C.railTop, 0.20);
    railAt(0.78, C.railMid, 0.16);
    // one thin collider for the whole rail section
    if (alongX) addSolid(ax + sx * mid, az, l, 0.35, 'fence');
    else addSolid(ax, az + sz * mid, 0.35, l, 'fence');
  }
  if (pads) pads.add((ax + bx) / 2, (az + bz) / 2, alongX ? len + 1 : 1.6, alongX ? 1.6 : len + 1);
}

/* ---------------------------------------------------------------- gate */
function makeGate(x, z, width, alongX, v) {
  const y0 = groundAt(x, z);
  const g = new THREE.Group();
  g.position.set(x, y0, z);
  g.rotation.y = alongX ? 0 : Math.PI / 2;
  const leaf = new Vox();
  const w = width / 2 - 0.1;
  // one leaf: a frame with two braces, hinged at x = 0
  leaf.box(w / 2, 0.15, 0, w, 0.14, 0.12, C.railMid);
  leaf.box(w / 2, 0.95, 0, w, 0.14, 0.12, C.railTop);
  leaf.boxR(w / 2, 0.6, 0, w * 1.05, 0.1, 0.1, C.railMid, 0, 0, 0.55);
  leaf.box(0.06, 0, 0, 0.14, 1.25, 0.14, C.woodDark);
  const m = leaf.build('gate', MAT.solid, true, true);
  g.add(m);
  return { group: g, angle: 0, open: 0 };
}

/* --------------------------------------------------------- FOR SALE sign */
function makeSign(x, z, ry, fieldId) {
  const y0 = groundAt(x, z);
  const g = new THREE.Group();
  g.position.set(x, y0, z);
  g.rotation.y = ry;
  const v = new Vox();
  v.box(-0.75, 0, 0, 0.14, 2.1, 0.14, C.wood);
  v.box(0.75, 0, 0, 0.14, 2.1, 0.14, C.wood);
  v.box(0, 1.15, 0.02, 2.1, 1.25, 0.1, C.wood);
  const post = v.build('sign', MAT.solid, true, true);
  g.add(post);
  const lines = fieldId === 'home'
    ? [{ text: 'HOME WHEAT', font: 'bold 30px', color: '#f7ecd2' }, { text: 'yours', font: 'bold 30px', color: '#c9e08a' }]
    : [
      { text: 'FOR SALE', font: 'bold 34px', color: '#f7ecd2' },
      { text: '$' + PRICES[fieldId], font: 'bold 40px', color: '#ffd166' },
      { text: 'AMBERWICK FARM', font: '18px', color: '#d8c9a8' },
    ];
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 1.05),
    new THREE.MeshLambertMaterial({ map: textTexture(lines, { w: 256, h: 140, bg: '#6a4a2c', frame: '#5b4530' }) }),
  );
  board.position.set(0, 1.78, 0.09);
  board.castShadow = false;
  g.add(board);
  return { group: g, sink: 0, fieldId };
}

/* --------------------------------------------------------------- sparkle */
function makeSparkle() {
  const N = 14;
  const geo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
  const mat = new THREE.MeshBasicMaterial({ color: '#ffe89a', transparent: true, opacity: 1 });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const parts = [];
  for (let i = 0; i < N; i++) parts.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0 });
  const dummy = new THREE.Object3D();
  dummy.position.set(0, -999, 0); dummy.updateMatrix();
  for (let i = 0; i < N; i++) mesh.setMatrixAt(i, dummy.matrix);
  mesh.instanceMatrix.needsUpdate = true;
  let life = 0;
  return {
    mesh, mat,
    burst(x, y, z) {
      life = 1.1;
      for (let i = 0; i < N; i++) {
        const p = parts[i];
        const a = rnd() * Math.PI * 2, s = 0.8 + rnd() * 1.9;
        p.x = x; p.y = y + 0.6; p.z = z;
        p.vx = Math.cos(a) * s; p.vz = Math.sin(a) * s; p.vy = 1.6 + rnd() * 2.4;
        p.t = 0;
      }
    },
    update(dt) {
      if (life <= 0) return;
      life -= dt;
      mat.opacity = Math.max(0, life / 1.1);
      for (let i = 0; i < N; i++) {
        const p = parts[i];
        p.vy -= 5.2 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.t * 6, p.t * 4, 0);
        dummy.scale.setScalar(life > 0 ? 0.6 + life * 0.7 : 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1);
      mesh.instanceMatrix.needsUpdate = true;
      if (life <= 0) { dummy.position.set(0, -999, 0); dummy.updateMatrix(); for (let i = 0; i < N; i++) mesh.setMatrixAt(i, dummy.matrix); mesh.instanceMatrix.needsUpdate = true; }
    },
  };
}

/* -------------------------------------------------------------- factory */
export function createProps() {
  const group = new THREE.Group();
  group.name = 'props';
  const v = new Vox(), pads = new Pads();
  const lamps = [];        // { light, x, y, z, r }
  const gates = [];        // { group, angle, open, x, z }
  const signs = [];
  const laundry = [];
  const glowSpots = [];       // round 2: warm haloes so a lamp reads from 40 m at night
  let bought = {};

  /* ---- shop stall (21, 9) */
  {
    const X = 21, Z = 9, y0 = groundAt(X, Z);
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      v.box(X + sx * 2.1, y0, Z + sz * 1.3, 0.18, 2.5, 0.18, C.wood);
    v.box(X, y0 + 0.9, Z + 0.9, 4.4, 0.16, 1.1, C.wood);           // counter top
    /* ROUND 8 (b120): the counter body was one dark box. It is now three boards with a shadow gap
       between them and a lit edge board on top, so the stall reads as carpentry at 3 m. */
    v.box(X, y0 + 0.16, Z + 0.9, 4.2, 0.30, 0.94, C.woodDark);
    v.box(X, y0 + 0.50, Z + 0.9, 4.2, 0.28, 0.90, C.plankLit);
    v.box(X, y0 + 0.80, Z + 0.9, 4.2, 0.24, 0.94, C.woodDark);
    for (let i = 0; i < 8; i++)                                     // striped awning
      v.boxR(X - 1.93 + i * 0.55, y0 + 2.72, Z - 0.2, 0.55, 0.1, 3.4, i % 2 ? C.cream : C.red, -0.22, 0, 0);
    v.box(X, y0 + 2.42, Z - 1.85, 4.4, 0.16, 0.16, C.wood);
    // crates of produce on the counter
    for (let i = 0; i < 4; i++)
      v.box(X - 1.5 + i * 1.0, y0 + 1.06, Z + 0.9, 0.7, 0.34, 0.7, i % 2 ? '#c9b070' : '#a8342a');
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.0),
      new THREE.MeshLambertMaterial({
        map: textTexture([{ text: 'AMBERWICK FARM', font: 'bold 30px', color: '#f2e7cf' },
        { text: 'STORE', font: 'bold 34px', color: '#ffd166' }],
          { w: 320, h: 120, bg: '#2c3a2e', frame: '#6a4a2c' }),
      }));
    board.position.set(X, y0 + 1.85, Z - 1.35);
    group.add(board);
    addSolid(X, Z + 0.9, 4.4, 1.2, 'stall');
    pads.add(X, Z, 5.6, 4.4);
  }

  /* ---- well (-7, 9) */
  {
    const X = -7, Z = 9, y0 = groundAt(X, Z);
    /* ROUND 8 (b120): three stone courses with a lit cap and a dark footing, instead of one grey
       cylinder - the well now reads as laid stone from 5 m. */
    v.cyl(X, y0 - 0.06, Z, 1.14, 1.16, 0.22, 10, C.stoneDark);
    v.cyl(X, y0 + 0.16, Z, 1.06, 1.10, 0.30, 10, C.stone);
    v.cyl(X, y0 + 0.46, Z, 1.02, 1.06, 0.30, 10, C.stoneLit);
    v.cyl(X, y0 + 0.76, Z, 1.00, 1.02, 0.22, 10, C.stone);
    v.cyl(X, y0 + 0.95, Z, 1.10, 1.10, 0.12, 10, C.stoneLit);
    for (const sx of [-1, 1]) v.box(X + sx * 0.95, y0 + 1.0, Z, 0.16, 1.5, 0.16, C.wood);
    v.boxR(X, y0 + 2.75, Z + 0.42, 2.4, 0.12, 1.2, C.roof, -0.6, 0, 0);
    v.boxR(X, y0 + 2.75, Z - 0.42, 2.4, 0.12, 1.2, C.roof, 0.6, 0, 0);
    v.cylX(X, y0 + 2.35, Z, 0.09, 2.0, 6, C.woodDark);
    v.box(X + 0.3, y0 + 1.5, Z, 0.04, 0.8, 0.04, '#5c5c55');       // rope
    v.cyl(X + 0.3, y0 + 1.2, Z, 0.18, 0.14, 0.26, 8, '#6a6a6a');   // bucket
    addCircle(X, Z, 1.15, 'well');
    pads.add(X, Z, 3.2, 3.2);
  }

  /* ---- chicken coop (-25, 18), door on the SOUTH, run in front of it (life's request) */
  {
    const X = -25, Z = 18, y0 = groundAt(X, Z);
    v.box(X, y0, Z, 6, 2.2, 5, '#8a6a45');
    v.boxR(X, y0 + 2.65, Z + 1.5, 6.6, 0.16, 3.6, C.roof, -0.42, 0, 0);
    v.boxR(X, y0 + 2.65, Z - 1.5, 6.6, 0.16, 3.6, C.roof, 0.42, 0, 0);
    v.box(X, y0 + 2.2, Z, 6.2, 0.9, 5.2, '#6a5340');
    /* ROUND 8 (b120): vertical plank siding on the south face in three tones, a wet dark footing
       and a lit ridge board, so the coop is a building and not a brown box. */
    v.box(X, y0 - 0.08, Z, 6.2, 0.30, 5.2, '#4b3b2a');
    for (let i = 0; i < 6; i++)
      v.box(X - 2.5 + i, y0 + 1.1, Z + 2.52, 0.88, 2.1, 0.10,
        i % 3 === 0 ? C.plankLit : i % 3 === 1 ? C.wood : C.woodDark, 0, 0.10);
    v.box(X, y0 + 3.02, Z, 6.4, 0.16, 0.5, C.railTop);               // the lit ridge
    v.box(X, y0 + 0.35, Z + 2.55, 1.2, 0.9, 0.16, '#4b3b2a');        // the door, south
    v.box(X, y0, Z + 2.95, 1.1, 0.14, 0.9, C.wood);                  // ramp
    for (let i = 0; i < 3; i++) v.box(X - 1.7 + i * 1.7, y0 + 1.4, Z - 2.55, 0.5, 0.5, 0.1, '#4a5a3a');
    addSolid(X, Z, 6, 5, 'coop');
    pads.add(X, Z, 7.4, 6.4);
    // the run in front of the door: x -31..-19, z 20.5..25.5 (kept clear of props)
    fenceRun(v, null, -31, 20.5, -19, 20.5, []);
    fenceRun(v, null, -31, 25.5, -19, 25.5, [[6, 2.6]]);
    fenceRun(v, null, -31, 20.5, -31, 25.5, []);
    /* ROUND 16 (T1.3, life's round-15 ask): the run had ONE 2.6 m opening, in the south rail
       at x = -25, and five hens pressed against the east rail all night. A second opening on
       the east rail at z = 23 gives the router a gate for every hen that starts east of the
       coop, so nobody has to walk 12 m south to get home. */
    fenceRun(v, null, -19, 20.5, -19, 25.5, [[2.5, 2.6]]);
    for (let i = 0; i < 5; i++) v.ball(rrange(-29, -21), y0 + 0.18, rrange(21.5, 24.5), 0.35, '#c9b070', 0, 0.2);
    /* ROUND 16 (T1.3, life's P10 ask): a lamp AT THE COOP, so the run and the coop's south
       face are lit at night instead of being lit only by the player's lantern. Same post,
       lantern box, PointLight and halo as the yard lamp at (8,14). */
    {
      const LX = -20.6, LZ = 24.2, ly = groundAt(LX, LZ);
      v.cyl(LX, ly, LZ, 0.11, 0.16, 2.6, 8, '#5c5c55');
      v.box(LX, ly + 2.6, LZ, 0.42, 0.42, 0.42, '#ffe9b0');
      v.box(LX, ly + 2.95, LZ, 0.6, 0.12, 0.6, '#4a4842');
      const cl = new THREE.PointLight('#ffcf8a', 0, 18, 2);
      cl.position.set(LX, ly + 2.8, LZ);
      group.add(cl);
      lamps.push({ light: cl, y: ly + 2.8 });
      glowSpots.push({ x: LX, y: ly + 2.8, z: LZ, s: 3.2 });
      addCircle(LX, LZ, 0.26, 'lamp');
      pads.add(LX, LZ, 1.2, 1.2);
    }
  }

  /* ---- THE COW PASTURE (DESIGN 20.1): x -36..0, z 62..96, south-west of the yard on the way to
     the pond. Round 1 fenced it inside the Home Wheat field and left a 32 x 32 m bare hole in the
     middle of the starting field; that fence is gone. Post and rail all the way round, a gate at
     (-18, 62) facing north, a water trough, one shade oak and two round bales. */
  const PASTURE = { x0: -36, z0: 62, x1: 0, z1: 96 };
  {
    const { x0, z0, x1, z1 } = PASTURE;
    fenceRun(v, pads, x0, z0, x1, z0, [[18, 3.6]]);          // north, the gate at x = -18
    fenceRun(v, pads, x1, z0, x1, z1, []);                   // east
    fenceRun(v, pads, x0, z1, x1, z1, []);                   // south
    fenceRun(v, pads, x0, z0, x0, z1, []);                   // west
    const gt = makeGate(-18, z0, 3.6, true, v);
    group.add(gt.group);
    gates.push({ ...gt, x: -18, z: z0, auto: true });

    // the water trough at (-30, 78)
    {
      const TX = -30, TZ = 78, ty = groundAt(TX, TZ);
      v.box(TX, ty, TZ, 2.6, 0.62, 1.1, C.woodDark);
      v.box(TX, ty + 0.62, TZ, 2.9, 0.14, 1.35, C.wood);
      v.box(TX, ty + 0.5, TZ, 2.3, 0.1, 0.8, '#4a6a7a');      // the water
      for (const sx of [-1, 1]) v.box(TX + sx * 1.1, ty - 0.1, TZ, 0.18, 0.5, 0.9, C.wood);
      addSolid(TX, TZ, 2.9, 1.35, 'trough');
      pads.add(TX, TZ, 3.6, 2.2);
    }
    // the shade oak at (-8, 90)
    {
      const OX = -8, OZ = 90, oy = groundAt(OX, OZ);
      v.box(OX, oy, OZ, 0.6, 3.4, 0.6, '#6a4a30');
      v.box(OX + 0.6, oy + 2.4, OZ, 1.0, 0.34, 0.34, '#5b4530');
      v.ball(OX, oy + 4.6, OZ, 2.4, '#5f8a35');
      v.ball(OX + 1.2, oy + 3.9, OZ + 0.7, 1.5, '#4a7028');
      v.ball(OX - 1.1, oy + 4.2, OZ - 0.8, 1.4, '#79a63f');
      addCircle(OX, OZ, 0.62, 'tree');
      pads.add(OX, OZ, 5.4, 5.4);
    }
    // two round bales
    for (const b of [[-26, 88], [-14, 70]]) {
      const by = groundAt(b[0], b[1]);
      v.cylX(b[0], by + 0.85, b[1], 0.85, 1.4, 9, '#c9b070');
      v.cylX(b[0], by + 0.85, b[1], 0.3, 1.5, 8, '#a89050');
      addCircle(b[0], b[1], 1.0, 'bale');
      pads.add(b[0], b[1], 2.4, 2.4);
    }
  }

  /* ---- doghouse (-14, 17) */
  {
    const X = -14, Z = 17, y0 = groundAt(X, Z);
    v.box(X, y0, Z, 1.7, 1.1, 1.5, '#8a5a3a');
    v.boxR(X, y0 + 1.35, Z, 2.0, 0.14, 1.8, C.roof, 0, 0, 0);
    v.boxR(X - 0.5, y0 + 1.55, Z, 1.2, 0.14, 1.8, '#6b4a3a', 0, 0, 0.5);
    v.boxR(X + 0.5, y0 + 1.55, Z, 1.2, 0.14, 1.8, '#6b4a3a', 0, 0, -0.5);
    v.box(X, y0 + 0.1, Z + 0.78, 0.9, 0.85, 0.1, '#3d3124');
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.28),
      new THREE.MeshLambertMaterial({ map: textTexture([{ text: 'BRAMBLE', font: 'bold 40px', color: '#443320' }], { w: 160, h: 56, bg: '#e0d0a8' }) }));
    plate.position.set(X, y0 + 1.02, Z + 0.84);
    group.add(plate);
    addSolid(X, Z, 1.7, 1.5, 'doghouse');
    pads.add(X, Z, 2.6, 2.4);
  }

  /* ---- yard lamp (8, 14) */
  {
    const X = 8, Z = 14, y0 = groundAt(X, Z);
    v.cyl(X, y0, Z, 0.13, 0.18, 3.1, 8, '#5c5c55');
    v.box(X, y0 + 3.1, Z, 0.5, 0.5, 0.5, '#ffe9b0');
    v.box(X, y0 + 3.6, Z, 0.7, 0.14, 0.7, '#4a4842');
    const pl = new THREE.PointLight('#ffcf8a', 0, 22, 2);
    pl.position.set(X, y0 + 3.3, Z);
    group.add(pl);
    lamps.push({ light: pl, y: y0 + 3.3 });
    /* ROUND 10 (g8): 6.5 m was a 280 px additive disc at 12 m. A yard lamp's halo is 4 m of glow. */
    glowSpots.push({ x: X, y: y0 + 3.3, z: Z, s: 4.0 });
    addCircle(X, Z, 0.3, 'lamp');
    pads.add(X, Z, 1.4, 1.4);
  }

  /* ---- hay bales */
  for (const b of [[24, -2, 0.95], [27, 4, 0.9], [-30, -6, 1.0], [20, -20, 0.85], [-8, -22, 0.8]]) {
    const y0 = groundAt(b[0], b[1]);
    v.cylX(b[0], y0 + b[2], b[1], b[2], b[2] * 1.6, 10, '#c9b070');
    v.cylX(b[0], y0 + b[2], b[1], b[2] * 0.35, b[2] * 1.7, 8, '#a89050');
    addCircle(b[0], b[1], b[2] + 0.15, 'bale');
    pads.add(b[0], b[1], b[2] * 2.6, b[2] * 2.6);
  }
  // a few square bales stacked by the barn
  for (let i = 0; i < 4; i++) {
    const bx = 24 + (i % 2) * 1.1, bz = -14 + Math.floor(i / 2) * 1.1, y0 = groundAt(bx, bz);
    v.box(bx, y0 + (i > 1 ? 0.62 : 0), bz, 1.0, 0.6, 0.7, '#c9b070', 0, 0.1);
  }

  /* ---- laundry line (-27,-2) to (-27,8) */
  {
    const y0 = groundAt(-27, -2);
    v.box(-27, y0, -2, 0.14, 2.3, 0.14, C.wood);
    v.box(-27, y0, 8, 0.14, 2.3, 0.14, C.wood);
    v.box(-27, y0 + 2.2, 3, 0.05, 0.05, 10.2, '#e8e0cc');
    // ROUND 3 (b51): five cloths instead of four, bigger, and they swing harder in a gust
    const cols = ['#f2eee2', '#c8d8e8', '#e8c8c8', '#f2eee2', '#d8e8c8'];
    for (let i = 0; i < 5; i++) {
      const g = new THREE.PlaneGeometry(1.15, 1.45);
      g.translate(0, -0.72, 0);
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: cols[i], side: THREE.DoubleSide }));
      m.position.set(-27, y0 + 2.15, -0.6 + i * 2.1);
      m.rotation.y = Math.PI / 2;
      m.castShadow = true;
      group.add(m);
      laundry.push({ mesh: m, phase: i * 1.7 });
    }
  }

  /* ---- the farmyard fence, with a gate at every lane mouth */
  const YF = 1.5; // gap half width
  fenceRun(v, null, -31, -27, 31, -27, [[27, 3], [11, 3]]);   // north: lane B at x=-4, lane E at x=-20
  fenceRun(v, null, -31, 27, 31, 27, [[33, 3], [19, 3]]);     // south: lane C at x=2, lane F at x=-12
  /* ROUND 8 (c87, DESIGN 26.7). The yard's east mouth moves from z=10 to **z=14**, 4.2 m wide, so
     that it lines up with `FIELD_GATES.home` at (34,14) and with lane A / the footpath, which now
     cross x=31 at z=14 as well. hud measured a straight run east from the spawn (0,18) stopping at
     x=30.4 against a fence solid at z 11.5..27: the first cut of the game was behind a rail. The
     gap is where the lane crosses, the fence stays closed everywhere else, and the gate leaf at the
     mouth swings open instead of blocking it. */
  /* ROUND 17 (T1b, DESIGN 35.0): the yard's east mouth was 4.2 m and the home field's gate 3.6 m,
     3 m apart, and a machine with a 1.25 m collision radius against 0.35 m fence solids had a 1.1 m
     z-window to cross - "the tractor has no way to go in the field". Both mouths are now 6 m from
     the ONE constant `GATE_W` in decals.js, which the corridor road reads too, so the gap and the
     dirt can never disagree again. */
  fenceRun(v, null, 31, -27, 31, 27, [[41, GATE_W.yardEast]]);  // east: the cart road at z=14
  fenceRun(v, null, -31, -27, -31, 27, [[37, 3]]);              // west: lane D at z=10
  // gate posts + leaves at the six mouths
  const mouths = [[-4, -27, true], [-20, -27, true], [2, 27, true], [-12, 27, true], [31, 14, false], [-31, 10, false]];
  for (const m of mouths) {
    const g = makeGate(m[0], m[1], m[0] === 31 ? GATE_W.yardEast : 3, m[2], v);
    group.add(g.group);
    gates.push({ ...g, x: m[0], z: m[1], auto: true });
  }

  /* ---- field fences and gates */
  for (const f of FIELDS) {
    const g = FIELD_GATES[f.id];
    const { x0, z0, x1, z1 } = f;
    /* ROUND 8 (c87): 3.0 -> 3.6 m. A 3.0 m gap with the player's 0.45 m radius is 2.1 m of clear
       width and a walking player clipped the post; 3.6 leaves 2.7 m and still reads as a gate.
       ROUND 17 (T1b): the HOME gate is 6 m - it is the mouth the tractor and the combine have to
       get through, and it is the same `GATE_W.home` the corridor road is painted from. The other
       five fields keep 3.6 m: a walking player and a footpath are all they have yet. */
    const gl = f.id === 'home' ? GATE_W.home : 3.6;
    // north and south edges (along X)
    for (const z of [z0, z1]) {
      const onGate = Math.abs(g.z - z) < 0.6;
      if (onGate) {
        fenceRun(v, null, x0, z, g.x - gl / 2, z, []);
        fenceRun(v, null, g.x + gl / 2, z, x1, z, []);
        const gt = makeGate(g.x, z, gl, true, v);
        group.add(gt.group);
        gates.push({ ...gt, x: g.x, z: z, field: f.id, auto: true });
      } else fenceRun(v, null, x0, z, x1, z, []);
    }
    // west and east edges (along Z)
    for (const x of [x0, x1]) {
      const onGate = Math.abs(g.x - x) < 0.6;
      if (onGate) {
        fenceRun(v, null, x, z0, x, g.z - gl / 2, []);
        fenceRun(v, null, x, g.z + gl / 2, x, z1, []);
        const gt = makeGate(g.x, g.z, gl, false, v);
        group.add(gt.group);
        gates.push({ ...gt, x: g.x, z: g.z, field: f.id, auto: true });
      } else fenceRun(v, null, x, z0, x, z1, []);
    }
    // FOR SALE sign next to the gate (except the home field, which is already yours)
    if (f.id !== 'home') {
      const sx = g.edge === 'w' ? g.x - 2.6 : g.x + 2.6;
      const s = makeSign(sx, g.z + 2.4, g.edge === 'w' ? 0.5 : -0.5, f.id);
      group.add(s.group);
      signs.push(s);
    } else {
      // a crop-name sign for the field you already own
      const s = makeSign(f.x0 - 2.6, f.z0 + 3, 0.5, 'home');
      group.add(s.group);
    }
  }

  /* ========================================================================= round 2, task 6:
     the set dressing that was missing. Chimney smoke lives in createSmoke() below (worldcore calls
     it with the chimney tops buildings.js collects); the village, the bell, the hive stand and the
     scarecrow are built here. */

  // ---- the Big Harvest bell on the north-west ridge (-96, -120). Land owns the model, farmer
  //      owns ringing it: World.bellPoint is where he puts the interactable.
  const bell = (() => {
    const X = -96, Z = -120, y0 = groundAt(X, Z);
    v.box(X, y0 - 0.25, Z, 4.6, 0.55, 3.2, '#8a857a');
    v.box(X - 1.7, y0, Z, 0.44, 4.3, 0.44, '#6a4a30');
    v.box(X + 1.7, y0, Z, 0.44, 4.3, 0.44, '#6a4a30');
    v.box(X, y0 + 4.05, Z, 4.3, 0.38, 0.44, '#66492f');
    v.boxR(X - 1.15, y0 + 3.35, Z, 0.26, 1.6, 0.26, '#66492f', 0, 0, 0.62);
    v.boxR(X + 1.15, y0 + 3.35, Z, 0.26, 1.6, 0.26, '#66492f', 0, 0, -0.62);
    v.box(X, y0 + 3.62, Z, 0.12, 0.5, 0.12, '#5c5c55');
    addCircle(X - 1.7, Z, 0.34, 'bell');
    addCircle(X + 1.7, Z, 0.34, 'bell');
    pads.add(X, Z, 5.4, 4.0);
    /* ROUND 4 (b60): the bronze bell, its cap and the clapper are pulled OUT of the merged static
       mesh into their own pivoted group hung from the crossbeam, so World.ringBell() can swing them
       as a damped pendulum. The frame (base, posts, braces, hook) stays merged and static.
       Built in LOCAL space about the hang point at y0 + 3.95. */
    const pv = new Vox();
    pv.cyl(0, -1.40, 0, 0.30, 0.66, 1.0, 10, '#b08d3a');       // the bronze bell
    pv.cyl(0, -0.45, 0, 0.34, 0.34, 0.18, 10, '#8a6a2a');      // its cap
    pv.ball(0, -1.47, 0, 0.17, '#7d6329');                     // the clapper
    const pivot = new THREE.Group();
    pivot.name = 'bellPivot';
    pivot.position.set(X, y0 + 3.95, Z);
    pivot.add(pv.build('bellBody', MAT.solid, true, false));
    group.add(pivot);
    return { x: X, y: y0, z: Z, pivot };
  })();

  // ---- the village on the horizon (-330, 400): tiny roofs and a church spire in the haze
  {
    const vx = new Vox();
    let seed = 8812;
    const r2 = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 34; i++) {
      const a = r2() * Math.PI * 2, r = 7 + Math.pow(r2(), 0.6) * 60;
      const x = -330 + Math.cos(a) * r, z = 400 + Math.sin(a) * r;
      const y = groundAt(x, z);
      const w = 2.6 + r2() * 2.4, d = 2.4 + r2() * 2.2, h = 2.0 + r2() * 1.7;
      vx.box(x, y - 0.4, z, w, h, d, r2() < 0.5 ? '#d8cdb4' : '#c6b99e', 0, 0.08);
      const rc = r2() < 0.5 ? '#8a5a44' : '#7a4a38';
      vx.boxR(x, y + h + 0.30, z - d * 0.26, w + 0.5, 0.24, d * 0.66, rc, -0.62, 0, 0);
      vx.boxR(x, y + h + 0.30, z + d * 0.26, w + 0.5, 0.24, d * 0.66, rc, 0.62, 0, 0);
    }
    const cy = groundAt(-330, 400);
    vx.box(-330, cy - 0.4, 400, 5.2, 5.2, 7.4, '#e2d8c2', 0, 0.05);
    vx.boxR(-330, cy + 5.5, 400 - 1.9, 5.8, 0.3, 4.8, '#7a4a38', -0.7, 0, 0);
    vx.boxR(-330, cy + 5.5, 400 + 1.9, 5.8, 0.3, 4.8, '#6a3a2c', 0.7, 0, 0);
    vx.box(-330, cy + 5.0, 400, 2.1, 7.4, 2.1, '#e2d8c2', 0, 0.05);
    vx.boxR(-330, cy + 13.0, 400 - 0.8, 2.7, 0.3, 2.7, '#6a4a3a', -0.95, 0, 0);
    vx.boxR(-330, cy + 13.0, 400 + 0.8, 2.7, 0.3, 2.7, '#5a3a2c', 0.95, 0, 0);
    vx.box(-330, cy + 13.4, 400, 0.16, 1.5, 0.16, '#c9a227', 0, 0.05);
    group.add(vx.build('village', MAT.solid, false, false));
  }

  // ---- the beehive stand, ROUND 3 moved to (92,-6) (life asked twice, DESIGN 21.5): (100,-6) was
  //      INSIDE the sunflower field where the sunflowers are 3 m tall. crops keeps x 88..96,
  //      z -12..0 clear of sunflowers for us. A flush stone kerb, a sign and flower drifts; life
  //      draws the three skep boxes themselves (life/hives.js), so this is deliberately flat.
  const hiveStand = new THREE.Group();
  hiveStand.name = 'hiveStand';
  hiveStand.visible = false;
  {
    const hv = new Vox();
    const X = 92, Z = -6, y0 = groundAt(X, Z);
    // a low stone kerb around the hives, 0.22 m, never under them
    const kw = 6.4, kd = 3.6;
    for (let i = 0; i < 12; i++) {
      const t = i / 12;
      hv.box(X - kw / 2 + kw * t, y0 - 0.05, Z - kd / 2, 0.62, 0.26, 0.34, i % 2 ? '#9a958a' : '#8a857a', 0, 0.18);
      hv.box(X - kw / 2 + kw * t, y0 - 0.05, Z + kd / 2, 0.62, 0.26, 0.34, i % 2 ? '#8a857a' : '#9a958a', 0, 0.18);
    }
    for (let i = 0; i < 6; i++) {
      const t = i / 6;
      hv.box(X - kw / 2, y0 - 0.05, Z - kd / 2 + kd * t, 0.34, 0.26, 0.62, '#9a958a', 0, 0.18);
      hv.box(X + kw / 2, y0 - 0.05, Z - kd / 2 + kd * t, 0.34, 0.26, 0.62, '#8a857a', 0, 0.18);
    }
    // the sign
    hv.box(X + 3.9, y0, Z + 1.4, 0.14, 1.7, 0.14, C.wood);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.8),
      new THREE.MeshLambertMaterial({
        map: textTexture([{ text: 'AMBERWICK', font: 'bold 26px', color: '#f2e7cf' },
        { text: 'BEES', font: 'bold 34px', color: '#ffd166' }],
          { w: 220, h: 120, bg: '#66492f', frame: '#443320' }),
      }));
    board.position.set(X + 3.9, y0 + 1.5, Z + 1.48);
    hiveStand.add(board);
    // lavender and borage drifts the bees visit
    const cols = ['#8a6ad8', '#6a7ad8', '#e8e0f0', '#f2c022'];
    for (let i = 0; i < 90; i++) {
      const a = rnd() * Math.PI * 2, r = 3.4 + rnd() * 3.4;
      const x = X + Math.cos(a) * r, z = Z + Math.sin(a) * r * 0.7;
      const y = groundAt(x, z);
      hv.box(x, y, z, 0.09, 0.34 + rnd() * 0.3, 0.09, cols[i % cols.length], 0, 0.2);
    }
    hiveStand.add(hv.build('hiveStand', MAT.solid, true, true));
    group.add(hiveStand);
  }

  // ---- the scarecrow (8, 40): a post, a crossbeam, a straw head in a hat. Life only has the
  //      behaviour (crows.js scatter when S.owns.scarecrow), so the model is mine.
  const scarecrow = new THREE.Group();
  scarecrow.name = 'scarecrow';
  scarecrow.visible = false;
  {
    const X = 8, Z = 40, y0 = groundAt(X, Z);
    const sv = new Vox();
    sv.box(X, y0 - 0.1, Z, 0.18, 2.5, 0.18, C.woodDark);
    sv.box(X, y0 + 1.75, Z, 2.5, 0.16, 0.16, C.wood);
    sv.box(X - 1.15, y0 + 1.55, Z, 0.5, 0.42, 0.34, '#8a6a45');    // sleeves
    sv.box(X + 1.15, y0 + 1.55, Z, 0.5, 0.42, 0.34, '#8a6a45');
    sv.ball(X, y0 + 2.15, Z, 0.34, '#d8c07a');                     // the straw head
    sv.box(X, y0 + 2.42, Z, 0.62, 0.1, 0.62, '#6a4a2c');           // the hat brim
    sv.box(X, y0 + 2.5, Z, 0.34, 0.3, 0.34, '#7a5a3a');
    sv.box(X, y0 + 1.2, Z, 0.62, 0.7, 0.3, '#a8342a');             // a jacket
    sv.box(X - 0.16, y0 + 0.55, Z, 0.16, 0.5, 0.16, '#4a5a7a');
    sv.box(X + 0.16, y0 + 0.55, Z, 0.16, 0.5, 0.16, '#4a5a7a');
    scarecrow.add(sv.build('scarecrow', MAT.solid, true, true));
    scarecrow.rotation.y = 0.5;
    group.add(scarecrow);
    pads.add(X, Z, 1.4, 1.4);
  }

  const sparkle = makeSparkle();
  group.add(sparkle.mesh);

  /* ------------------------------------------------------------- update */
  const glows = makeGlows(glowSpots);
  group.add(glows.group);

  let bellT = -1;                 // round 4 (b60): seconds since the bell was struck, -1 = idle
  const api = {
    group, lamps, gates, signs, sparkle, glows, pasture: PASTURE, bell,
    /** round 4 (b60): strike the Big Harvest bell. Returns true so farmer knows it landed. */
    ringBell() { bellT = 0; return true; },
    /** round 2: the hive stand and the scarecrow appear with the shop item (brief task 6) */
    setOwned(owns) {
      const o = owns || {};
      hiveStand.visible = !!o.hives;
      scarecrow.visible = !!o.scarecrow;
    },
    onItemBought(id) {
      if (id === 'hives') hiveStand.visible = true;
      if (id === 'scarecrow') scarecrow.visible = true;
      if (id === 'bell') sparkle.burst(bell.x, bell.y + 4.4, bell.z);
    },
    onFieldBought(id) {
      bought[id] = true;
      for (const s of signs) if (s.fieldId === id) s.sink = 1;
      sparkle.burst(FIELD_GATES[id].x, groundAt(FIELD_GATES[id].x, FIELD_GATES[id].z) + 1.2, FIELD_GATES[id].z);
      const gt = gates.find((g) => g.field === id);
      if (gt) gt.bought = true;
    },
    update(dt, elapsed, night, px, pz, wind) {
      sparkle.update(dt);
      // round 4 (b60): a damped pendulum. 0.30 rad (~17 deg) at 2 Hz, decaying to 3% in 2.2 s, so
      // one strike reads as four or five visible swings and then settles.
      if (bellT >= 0) {
        bellT += dt;
        bell.pivot.rotation.z = 0.30 * Math.exp(-bellT * 1.5) * Math.sin(bellT * 13.0);
        if (bellT > 2.2) { bellT = -1; bell.pivot.rotation.z = 0; }
      }
      // gates swing when you are close, and stay open once the field is bought.
      /* ROUND 17 (T1b): 30 (5.5 m) -> 81 (9 m). A 2.5 m machine at 5 m/s covers that in a second,
         so a gate that only opened at 5.5 m was still shut as it arrived; 9 m gives it time. The
         position passed in is the player's - and while he is in a vehicle worldcore hands over the
         MACHINE's position, so the gate opens for the tractor, not for the seat. */
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i];
        const near = (px - g.x) * (px - g.x) + (pz - g.z) * (pz - g.z) < 81;
        const want = near || g.bought ? 1 : 0;
        g.open += (want - g.open) * Math.min(1, dt * 5);
        const a = g.open * 1.35;
        g.group.rotation.y = (g.group.userData.ry || 0) + a;
      }
      // laundry sways with the wind
      const w = wind ? wind.strength : 0.55;
      for (let i = 0; i < laundry.length; i++) {
        const L = laundry[i];
        L.mesh.rotation.z = Math.sin(elapsed * 2.1 + L.phase) * 0.28 * (0.4 + w);
        L.mesh.rotation.x = Math.sin(elapsed * 1.6 + L.phase * 1.3) * 0.22 * (0.4 + w);
      }
    },
    setQuality(q) {
      for (const l of lamps) l.light.visible = q !== 'low';
    },
  };
  // remember each gate's base rotation so the swing is additive
  for (const g of gates) g.group.userData.ry = g.group.rotation.y;

  group.add(v.build('props', MAT.solid, true, true));
  const cm = pads.build('contact');
  if (cm) group.add(cm);
  const pm = postPads.build('contactPosts');
  if (pm) group.add(pm);
  return api;
}

/* ========================================================================= chimney smoke
   Round 2, task 6. `buildings.js` already collects the top of every chimney into `out.smoke`;
   worldcore hands that list here. One THREE.Points, one draw call, every particle preallocated:
   the update loop writes into typed arrays and never allocates. The puffs rise, grow, fade and
   drift with S.wind, and they are thinner in a storm's wind and gone in heavy rain. */
const SMOKE_VS = `
attribute float aSize;
attribute float aAlpha;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_PointSize = aSize * ( 320.0 / max( 1.0, -mv.z ) );
  vA = aAlpha;
  gl_Position = projectionMatrix * mv;
}`;

const SMOKE_FS = `
uniform vec3 uCol;
varying float vA;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d = dot( p, p );
  float a = smoothstep( 0.25, 0.015, d ) * vA;
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( uCol, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const PER_CHIMNEY = 34;      // round 3 (b51): a fuller plume

export function createSmoke(sources) {
  const list = sources && sources.length ? sources : [{ x: 0, y: 2, z: 0 }];
  const N = list.length * PER_CHIMNEY;
  const pos = new Float32Array(N * 3);
  const size = new Float32Array(N);
  const alpha = new Float32Array(N);
  const parts = [];
  for (let s = 0; s < list.length; s++) {
    for (let i = 0; i < PER_CHIMNEY; i++) {
      parts.push({
        s, x: list[s].x, y: list[s].y, z: list[s].z,
        vx: 0, vy: 0.55, vz: 0, t: (i / PER_CHIMNEY) * 5.2, life: 5.2,
        dx: (rnd() - 0.5) * 0.22, dz: (rnd() - 0.5) * 0.22,
      });
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color('#d8d2c6') } },
    vertexShader: SMOKE_VS, fragmentShader: SMOKE_FS,
    transparent: true, depthWrite: false, fog: false,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.renderOrder = 12;
  points.name = 'smoke';
  const group = new THREE.Group();
  group.name = 'smoke';
  group.add(points);

  let visible = 0;
  return {
    group, points, mat,
    update(dt, elapsed, wind, rain) {
      // the smoke is washed out by heavy rain and blown over in a storm
      const target = rain > 0.55 ? 0.25 : 1;
      visible += (target - visible) * Math.min(1, dt * 0.8);
      mat.uniforms.uCol.value.setRGB(0.72 + 0.1 * visible, 0.70 + 0.09 * visible, 0.66 + 0.08 * visible);
      const wx = wind ? wind.x * (0.5 + wind.strength * 1.5) : 0.5;
      const wz = wind ? wind.z * (0.5 + wind.strength * 1.5) : 0.2;
      for (let i = 0; i < N; i++) {
        const p = parts[i];
        const src = list[p.s];
        p.t += dt;
        if (p.t >= p.life) {
          p.t = 0;
          p.x = src.x + (rnd() - 0.5) * 0.3; p.y = src.y; p.z = src.z + (rnd() - 0.5) * 0.3;
          p.vx = 0; p.vz = 0; p.vy = 0.5 + rnd() * 0.3;
          p.dx = (rnd() - 0.5) * 0.24; p.dz = (rnd() - 0.5) * 0.24;
          p.life = 4.4 + rnd() * 2.0;
        }
        const k = p.t / p.life;
        p.vy += dt * 0.12;
        p.x += (p.vx + wx * (0.35 + k) + p.dx) * dt;
        p.z += (p.vz + wz * (0.35 + k) + p.dz) * dt;
        p.y += p.vy * dt;
        pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
        size[i] = 0.55 + k * 2.6;
        alpha[i] = Math.min(1, k * 6) * (1 - k) * (1 - k) * 0.34 * visible;
      }
      g.attributes.position.needsUpdate = true;
      g.attributes.aSize.needsUpdate = true;
      g.attributes.aAlpha.needsUpdate = true;
    },
    setQuality(q) { points.visible = q !== 'low'; },
  };
}

/* ========================================================================= village fireworks
   DESIGN 21.4 / DESIGN 10: after the Harvest Crown is bought, the village sets off fireworks every
   evening. One THREE.Points, pooled, no allocation: a handful of rockets climb from the village and
   burst into additive sparks that fall and fade. Seen from the farm it is a flicker over the
   horizon at (-330,400), which is exactly what "the village sets off fireworks" should look like. */
const FW_ROCKETS = 5;
const FW_SPARKS = 80;
const FW_MAX = FW_ROCKETS * FW_SPARKS + FW_ROCKETS;

const FW_VS = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aCol;
varying float vA;
varying vec3 vC;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_PointSize = aSize * ( 900.0 / max( 1.0, -mv.z ) );
  vA = aAlpha;
  vC = aCol;
  gl_Position = projectionMatrix * mv;
}`;

const FW_FS = `
varying float vA;
varying vec3 vC;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d = dot( p, p );
  float a = smoothstep( 0.25, 0.02, d ) * vA;
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( vC, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const FW_COLS = ['#ffd166', '#ff8a4a', '#7ad8ff', '#f2e7cf', '#c8452f', '#9ad86a'];

export function createFireworks(origin) {
  const ox = origin ? origin.x : -330, oy = origin ? origin.y : 0, oz = origin ? origin.z : 400;
  const pos = new Float32Array(FW_MAX * 3);
  const size = new Float32Array(FW_MAX);
  const alpha = new Float32Array(FW_MAX);
  const col = new Float32Array(FW_MAX * 3);
  const rockets = [];
  const sparks = [];
  const c = new THREE.Color();
  for (let i = 0; i < FW_ROCKETS; i++) rockets.push({ on: false, x: 0, y: 0, z: 0, vy: 0, t: 0, life: 0, hex: '#ffd166' });
  for (let i = 0; i < FW_MAX; i++) sparks.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, life: 1 });

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 4000);
  const mat = new THREE.ShaderMaterial({
    vertexShader: FW_VS, fragmentShader: FW_FS,
    transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.renderOrder = 14;
  points.name = 'fireworks';
  const group = new THREE.Group();
  group.name = 'fireworks';
  group.add(points);

  let launchT = 2;
  let seed = 4711;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const SPARK_SLOTS = FW_MAX - FW_ROCKETS;   // the rockets own the last FW_ROCKETS slots
  let sparkCursor = 0;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  function burst(r) {
    c.set(r.hex);
    for (let i = 0; i < FW_SPARKS; i++) {
      const idx = sparkCursor;
      sparkCursor = (sparkCursor + 1) % SPARK_SLOTS;
      const s = sparks[idx];
      const a = rnd() * Math.PI * 2, e = rnd() * Math.PI - Math.PI / 2;
      const sp = 9 + rnd() * 13;
      s.on = true;
      s.x = r.x; s.y = r.y; s.z = r.z;
      s.vx = Math.cos(a) * Math.cos(e) * sp;
      s.vy = Math.sin(e) * sp * 0.8 + 4;
      s.vz = Math.sin(a) * Math.cos(e) * sp;
      s.t = 0; s.life = 1.1 + rnd() * 0.9;
      const o = idx * 3;
      // a little hue jitter per spark so the burst is not one flat colour
      col[o] = clamp01(c.r * (0.8 + rnd() * 0.5));
      col[o + 1] = clamp01(c.g * (0.8 + rnd() * 0.5));
      col[o + 2] = clamp01(c.b * (0.8 + rnd() * 0.5));
    }
  }

  return {
    group, points,
    /** won = S.won, t = time of day. Only fires in the evening after the win. */
    update(dt, elapsed, won, t, audio) {
      const eve = won && t > 0.74 && t < 0.97;
      group.visible = eve;
      if (!eve) {
        for (let i = 0; i < FW_MAX; i++) { alpha[i] = 0; sparks[i].on = false; }
        for (const r of rockets) r.on = false;
        g.attributes.aAlpha.needsUpdate = true;
        return;
      }
      launchT -= dt;
      if (launchT <= 0) {
        launchT = 2.2 + rnd() * 3.4;
        const r = rockets.find((q) => !q.on);
        if (r) {
          r.on = true;
          r.x = ox + (rnd() - 0.5) * 90; r.z = oz + (rnd() - 0.5) * 90; r.y = oy + 4;
          r.vy = 34 + rnd() * 12;
          r.t = 0; r.life = 1.5 + rnd() * 0.5;
          r.hex = FW_COLS[(rnd() * FW_COLS.length) | 0];
        }
      }
      for (let i = 0; i < FW_ROCKETS; i++) {
        const r = rockets[i];
        const o = (FW_ROCKETS - 1 - i) * 3;      // rockets live in the tail of the buffer
        if (r.on) {
          r.t += dt;
          r.y += r.vy * dt;
          r.vy -= dt * 9;
          if (r.t >= r.life || r.vy < 2) {
            r.on = false;
            burst(r);
            if (audio && audio.play) { try { audio.play('firework'); } catch (e) { /* no audio */ } }
          }
          pos[o] = r.x; pos[o + 1] = r.y; pos[o + 2] = r.z;
          size[o] = 2.2; alpha[o] = 0.9;
          c.set(r.hex);
          col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b;
        } else { alpha[o] = 0; }
      }
      for (let i = 0; i < SPARK_SLOTS; i++) {
        const s = sparks[i];
        if (!s.on) { alpha[i] = 0; continue; }
        s.t += dt;
        if (s.t >= s.life) { s.on = false; alpha[i] = 0; continue; }
        const k = s.t / s.life;
        s.vy -= dt * 5.5;
        s.vx *= 1 - dt * 0.7; s.vz *= 1 - dt * 0.7;
        s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
        pos[i * 3] = s.x; pos[i * 3 + 1] = s.y; pos[i * 3 + 2] = s.z;
        size[i] = 1.5 + (1 - k) * 1.6;
        alpha[i] = (1 - k) * (1 - k) * 0.95;
      }
      g.attributes.position.needsUpdate = true;
      g.attributes.aSize.needsUpdate = true;
      g.attributes.aAlpha.needsUpdate = true;
      g.attributes.aCol.needsUpdate = true;
    },
    setQuality(q) { points.visible = q !== 'low'; },
  };
}