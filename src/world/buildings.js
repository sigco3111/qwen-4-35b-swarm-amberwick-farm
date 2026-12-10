// buildings.js - owner: land
// The four big structures of the farmyard: the farmhouse (walkable inside), the red barn (hollow,
// walkable, hayloft, weathervane), the tool shed and the farm trailer that is the SELL point.
// Chunky boxes with a per-cube colour jitter, all merged into one mesh.
import * as THREE from 'three';
import { groundAt } from './height.js';
import { Vox, MAT, Pads, rnd, rrange } from './vox.js';
import { addSolid, addCircle, addIndoor } from './solids.js';

/* ROUND 6 (b88, DESIGN 24.2 applied to the buildings). "The barn wall is one maroon hex ... Apply
   the SVK to every building: plank or batten lines at 0.35 to 0.5 m, a trim band at the eaves and
   the base, a value step of at least 25 luminance between the sunlit and shaded faces, and a darker
   course where the wall meets the ground."

   `barnLit` / `barnShade` are the two plank tones: a wall drawn as alternating strips of the two is
   a 0.5 m batten pattern AND a value spread inside the surface, for the price of 80 boxes. The
   sunlit/shaded value step is not a hex - it is the light rig - but the rig only gives it if the
   surface has somewhere to show it, which is what these strips do. `baseCourse` is the darker,
   wetter, dirtier course at the foot of every wall. */
const C = {
  wall: '#e9dcc0', wallDark: '#d8c9a8', roof: '#7a5a44', roofDark: '#5f4433',
  barn: '#a8342a', barnLit: '#b8402f', barnShade: '#8e2b23', barnDark: '#7d251e',
  barnBase: '#6a2620', trim: '#f0e6d2', barnRoof: '#6b4a3a',
  wood: '#7a5a3a', woodDark: '#66492f', floor: '#8a6a45', stone: '#9a958a',
  metal: '#5c5c55', glassFrame: '#f2ece0',
  shedWall: '#8a7355', shedBatten: '#7a6448', shedBase: '#5f4e39',
};

/** b88: a run of vertical battens 0.5 m apart on one wall face, alternating two tones so the wall
 *  carries a plank pattern and a value spread. `axis` is 'x' when the wall runs along X. */
function battens(v, ax, az, bx, bz, y0, h, t1, t2, base) {
  const len = Math.hypot(bx - ax, bz - az);
  const n = Math.max(2, Math.round(len / 0.5));
  const ux = (bx - ax) / len, uz = (bz - az) / len;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    v.box(x, y0, z, 0.16, h, 0.16, i % 2 ? t1 : t2, 0, 0.09);
  }
  // the darker course where the wall meets the ground
  if (base) {
    v.box((ax + bx) / 2, y0 - 0.02, (az + bz) / 2,
      Math.abs(bx - ax) > 0.5 ? len : 0.26, 0.34, Math.abs(bz - az) > 0.5 ? len : 0.26, base, 0, 0.10);
  }
}

/* ------------------------------------------------------------ farmhouse */
function farmhouse(v, vg, pads, out) {
  const X = -18, Z = -12, W = 12, D = 9, H = 3, T = 0.5;
  const y0 = groundAt(X, Z);
  const wx0 = X - W / 2, wx1 = X + W / 2, wz0 = Z - D / 2, wz1 = Z + D / 2;

  // floor
  v.box(X, y0 - 0.06, Z, W - 0.6, 0.14, D - 0.6, C.floor);
  // walls (the south wall has a 1.8 m door gap)
  v.box(wx0 + T / 2, y0, Z, T, H, D, C.wall);                       // west
  v.box(wx1 - T / 2, y0, Z, T, H, D, C.wall);                       // east
  v.box(X, y0, wz0 + T / 2, W - 2 * T, H, T, C.wall);               // north
  v.box(X - 3.45, y0, wz1 - T / 2, 5.1, H, T, C.wall);              // south, left of the door
  v.box(X + 3.45, y0, wz1 - T / 2, 5.1, H, T, C.wall);              // south, right of the door
  v.box(X, y0 + 2.35, wz1 - T / 2, 1.8, H - 2.35, T, C.wall);       // door lintel
  // corner posts and a cream band under the eaves
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    v.box(X + sx * (W / 2 - 0.15), y0, Z + sz * (D / 2 - 0.15), 0.42, H + 0.1, 0.42, C.woodDark);
  v.box(X, y0 + H - 0.16, wz1 - 0.06, W, 0.22, 0.2, C.trim);
  v.box(X, y0 + H - 0.16, wz0 + 0.06, W, 0.22, 0.2, C.trim);

  // gable roof, ridge along X
  const rise = 1.75, ang = Math.atan2(rise, D / 2), slope = Math.hypot(rise, D / 2) + 0.7;
  v.boxR(X, y0 + H + rise / 2, Z + D / 4, W + 1.1, 0.24, slope, C.roof, ang, 0, 0);
  v.boxR(X, y0 + H + rise / 2, Z - D / 4, W + 1.1, 0.24, slope, C.roofDark, -ang, 0, 0);
  v.box(X, y0 + H + rise - 0.06, Z, W + 1.2, 0.2, 0.55, C.roofDark);
  // gable ends
  for (const sx of [-1, 1]) {
    const gx = X + sx * (W / 2 - T / 2);
    v.box(gx, y0 + H, Z, T, 0.6, D - 2.6, C.wall);
    v.box(gx, y0 + H + 0.6, Z, T, 0.55, D - 5.2, C.wall);
    v.box(gx, y0 + H + 1.15, Z, T, 0.5, D - 7.6, C.wall);
  }
  // chimney
  v.box(X - 3.4, y0 + H, Z - 1.6, 1.2, 3.1, 1.2, '#8a5a44');
  v.box(X - 3.4, y0 + H + 3.1, Z - 1.6, 1.5, 0.22, 1.5, C.stone);
  out.smoke.push({ x: X - 3.4, y: y0 + H + 3.4, z: Z - 1.6 });

  // windows: two on the south face (they glow at night), one west, one north.
  // The panes sit just OUTSIDE the wall so they are not swallowed by it.
  const win = (x, z, w, d) => {
    vg.box(x, y0 + 1.15, z, w, 1.05, d, '#ffffff');
    v.box(x, y0 + 1.0, z, w + 0.26, 0.2, d + 0.08, C.glassFrame);
    v.box(x, y0 + 2.24, z, w + 0.26, 0.2, d + 0.08, C.glassFrame);
  };
  win(X - 3.1, wz1 + 0.04, 1.3, 0.14);
  win(X + 3.1, wz1 + 0.04, 1.3, 0.14);
  win(wx0 - 0.04, Z + 1.4, 0.14, 1.3);
  win(X - 1.0, wz0 - 0.04, 1.3, 0.14);
  out.windows.push(new THREE.Vector3(X, y0 + 1.7, wz1));

  // ---- inside: bed on the west wall, table, stove, lamp
  const bx = wx0 + 1.5, bz = Z - 1.4;
  v.box(bx, y0 + 0.06, bz, 1.9, 0.42, 3.0, C.wood);
  v.box(bx, y0 + 0.48, bz, 1.8, 0.22, 2.9, '#f0e6d2');
  v.box(bx, y0 + 0.70, bz + 0.55, 1.7, 0.16, 1.7, '#a8342a');
  v.box(bx, y0 + 0.66, bz - 1.1, 1.5, 0.26, 0.6, '#f7f2e2');
  v.box(bx, y0, bz - 1.62, 1.9, 1.3, 0.16, C.woodDark);

  const tx = X + 2.2, tz = Z - 1.2;
  v.box(tx, y0 + 0.72, tz, 1.9, 0.12, 1.1, C.wood);
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    v.box(tx + sx * 0.8, y0, tz + sz * 0.42, 0.12, 0.72, 0.12, C.woodDark);
  v.box(tx - 1.5, y0, tz, 0.5, 0.5, 0.5, C.wood);      // stool
  v.box(tx + 1.5, y0, tz, 0.5, 0.5, 0.5, C.wood);

  const sx = wx1 - 1.5, sz = wz0 + 1.4;
  v.box(sx, y0, sz, 1.3, 0.95, 1.1, '#5c5c55');
  v.box(sx, y0 + 0.95, sz, 1.4, 0.12, 1.2, '#33322e');
  v.box(sx, y0 + 1.05, sz, 0.3, 2.2, 0.3, '#33322e');   // stove pipe
  v.box(tx, y0 + 0.84, tz, 0.3, 0.34, 0.3, '#ffe9b0');  // the lamp
  out.lamps.push({ x: tx, y: y0 + 1.15, z: tz, r: 7, indoor: true });
  v.pad(X, y0 + 0.045, Z + 0.6, 5.0, 3.4, '#8a4a3a');   // rug

  // solid walls (the door gap stays open)
  addSolid(wx0 + T / 2, Z, T, D, 'house');
  addSolid(wx1 - T / 2, Z, T, D, 'house');
  addSolid(X, wz0 + T / 2, W - 2 * T, T, 'house');
  addSolid(X - 3.45, wz1 - T / 2, 5.1, T, 'house');
  addSolid(X + 3.45, wz1 - T / 2, 5.1, T, 'house');
  addIndoor(X, Z, W - 1.2, D - 1.2);
  pads.add(X, Z, W + 2.2, D + 2.2);
}

/* ----------------------------------------------------------------- barn */
function barn(v, vg, pads, out) {
  const X = 14, Z = -11, W = 16, D = 12, H = 4, T = 0.5;
  const y0 = groundAt(X, Z);
  const wx0 = X - W / 2, wx1 = X + W / 2, wz0 = Z - D / 2, wz1 = Z + D / 2;

  v.box(X, y0 - 0.06, Z, W - 0.6, 0.14, D - 0.6, '#6a5340');
  // walls
  v.box(wx0 + T / 2, y0, Z, T, H, D, C.barn);
  v.box(wx1 - T / 2, y0, Z, T, H, D, C.barn);
  v.box(X, y0, wz0 + T / 2, W - 2 * T, H, T, C.barn);
  v.box(X - 5.25, y0, wz1 - T / 2, 5.5, H, T, C.barn);
  v.box(X + 5.25, y0, wz1 - T / 2, 5.5, H, T, C.barn);
  v.box(X, y0 + 3.5, wz1 - T / 2, 5.0, H - 3.5, T, C.barn);
  // cream trim: corner boards, eaves band, door frame
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    v.box(X + sx * (W / 2 - 0.14), y0, Z + sz * (D / 2 - 0.14), 0.4, H + 0.08, 0.4, C.trim);
  v.box(X, y0 + H - 0.3, wz1 - 0.08, W, 0.26, 0.18, C.trim);
  v.box(X - 2.6, y0, wz1 - 0.1, 0.34, 3.7, 0.3, C.trim);
  v.box(X + 2.6, y0, wz1 - 0.1, 0.34, 3.7, 0.3, C.trim);
  v.box(X, y0 + 3.6, wz1 - 0.1, 5.6, 0.34, 0.3, C.trim);
  // the two doors stand open, folded back against the walls
  v.boxR(X - 3.05, y0 + 1.7, wz1 + 1.15, 0.16, 3.4, 2.3, C.barnDark, 0, -1.45, 0);
  v.boxR(X + 3.05, y0 + 1.7, wz1 + 1.15, 0.16, 3.4, 2.3, C.barnDark, 0, 1.45, 0);

  /* ---- b88: the batten pattern. Four walls, 0.5 m apart, two alternating tones, plus the dark
     course at the foot. 88 boxes, 1056 triangles, one merged draw call. */
  battens(v, wx0 - 0.04, wz0, wx0 - 0.04, wz1, y0, H - 0.1, C.barnLit, C.barnShade, C.barnBase);
  battens(v, wx1 + 0.04, wz0, wx1 + 0.04, wz1, y0, H - 0.1, C.barnShade, C.barnLit, C.barnBase);
  battens(v, wx0, wz0 - 0.04, wx1, wz0 - 0.04, y0, H - 0.1, C.barnLit, C.barnShade, C.barnBase);
  // the south face either side of the door opening
  battens(v, wx0, wz1 + 0.04, X - 2.8, wz1 + 0.04, y0, H - 0.1, C.barnShade, C.barnLit, C.barnBase);
  battens(v, X + 2.8, wz1 + 0.04, wx1, wz1 + 0.04, y0, H - 0.1, C.barnLit, C.barnShade, C.barnBase);

  // gable roof, ridge along X, plus a hayloft door in each gable
  const rise = 2.5, ang = Math.atan2(rise, D / 2), slope = Math.hypot(rise, D / 2) + 0.8;
  v.boxR(X, y0 + H + rise / 2, Z + D / 4, W + 1.2, 0.26, slope, C.barnRoof, ang, 0, 0);
  v.boxR(X, y0 + H + rise / 2, Z - D / 4, W + 1.2, 0.26, slope, C.barnRoof, -ang, 0, 0);
  v.box(X, y0 + H + rise - 0.05, Z, W + 1.3, 0.22, 0.6, '#5a3d30');
  for (const sx of [-1, 1]) {
    const gx = X + sx * (W / 2 - T / 2);
    v.box(gx, y0 + H, Z, T, 0.9, D - 2.0, C.barn);
    v.box(gx, y0 + H + 0.9, Z, T, 0.85, D - 5.0, C.barn);
    v.box(gx, y0 + H + 1.75, Z, T, 0.7, D - 8.4, C.barn);
    v.box(gx + sx * 0.1, y0 + H + 0.2, Z, 0.2, 1.5, 1.5, C.trim);
  }
  // hayloft floor + a ladder
  v.box(X, y0 + 3.3, Z - 2.6, W - 1.2, 0.2, D / 2 - 1.0, C.wood);
  for (let i = 0; i < 6; i++)
    v.box(X - 6.4, y0 + 0.5 + i * 0.55, Z - 4.6, 0.9, 0.1, 0.12, C.woodDark);
  // hay bales inside + a lantern over the door
  for (const b of [[X - 4.2, Z - 3.2, 0.9], [X + 4.6, Z - 3.6, 0.85], [X - 1.0, Z + 2.6, 0.8], [X + 3.4, Z + 1.0, 0.75]]) {
    v.cylX(b[0], y0 + b[2], b[1], b[2], 1.5, 9, '#c9b070');
    pads.add(b[0], b[1], b[2] * 2.6, b[2] * 2.6);
  }
  v.box(X, y0 + 3.0, wz1 + 0.2, 0.34, 0.5, 0.34, '#ffe9b0');
  out.lamps.push({ x: X, y: y0 + 3.1, z: wz1 + 0.4, r: 8, indoor: false });
  out.smoke.push({ x: X + 5.2, y: y0 + H + rise + 0.3, z: Z - 3.0 });

  addSolid(wx0 + T / 2, Z, T, D, 'barn');
  addSolid(wx1 - T / 2, Z, T, D, 'barn');
  addSolid(X, wz0 + T / 2, W - 2 * T, T, 'barn');
  addSolid(X - 5.25, wz1 - T / 2, 5.5, T, 'barn');
  addSolid(X + 5.25, wz1 - T / 2, 5.5, T, 'barn');
  addIndoor(X, Z, W - 1.2, D - 1.2);
  pads.add(X, Z, W + 2.4, D + 2.4);
  return { x: X, z: Z, y: y0, ridge: y0 + H + rise };
}

/* ------------------------------------------------------------ tool shed */
function toolShed(v, pads) {
  const X = -27, Z = 6, W = 7, D = 6, H = 2.7, T = 0.4;
  const y0 = groundAt(X, Z);
  v.box(X, y0 - 0.05, Z, W - 0.5, 0.12, D - 0.5, '#6a5340');
  v.box(X - W / 2 + T / 2, y0, Z, T, H, D, C.shedWall);        // west (back)
  v.box(X, y0, Z - D / 2 + T / 2, W, H, T, C.shedWall);        // north
  v.box(X, y0, Z + D / 2 - T / 2, W, H, T, C.shedWall);        // south
  /* b88: the shed was "one grey box". Battens at 0.5 m, a trim band under the eaves and the dark
     course at the foot, in a weathered grey-brown rather than the old flat wood hex. */
  battens(v, X - W / 2 - 0.04, Z - D / 2, X - W / 2 - 0.04, Z + D / 2, y0, H - 0.1,
    C.shedBatten, C.shedWall, C.shedBase);
  battens(v, X - W / 2, Z - D / 2 - 0.04, X + W / 2, Z - D / 2 - 0.04, y0, H - 0.1,
    C.shedWall, C.shedBatten, C.shedBase);
  battens(v, X - W / 2, Z + D / 2 + 0.04, X + W / 2, Z + D / 2 + 0.04, y0, H - 0.1,
    C.shedBatten, C.shedWall, C.shedBase);
  v.box(X, y0 + H - 0.14, Z - D / 2 - 0.06, W + 0.3, 0.2, 0.16, C.trim, 0, 0.05);
  v.box(X, y0 + H - 0.14, Z + D / 2 + 0.06, W + 0.3, 0.2, 0.16, C.trim, 0, 0.05);
  // open front to the east: just a lintel
  v.box(X + W / 2 - T / 2, y0 + H - 0.5, Z, T, 0.5, D, C.woodDark);
  const rise = 1.0, ang = Math.atan2(rise, D / 2), slope = Math.hypot(rise, D / 2) + 0.5;
  v.boxR(X, y0 + H + rise / 2, Z + D / 4, W + 0.8, 0.2, slope, C.roofDark, ang, 0, 0);
  v.boxR(X, y0 + H + rise / 2, Z - D / 4, W + 0.8, 0.2, slope, C.roof, -ang, 0, 0);
  // tools on the back wall
  for (let i = 0; i < 4; i++) {
    const tz = Z - 2 + i * 1.3;
    v.box(X - W / 2 + 0.7, y0 + 0.2, tz, 0.1, 1.7, 0.1, C.woodDark);
    v.box(X - W / 2 + 0.7, y0 + 0.05, tz, 0.34, 0.4, 0.1, i % 2 ? '#8a8a8a' : '#6a6a6a');
  }
  addSolid(X - W / 2 + T / 2, Z, T, D, 'shed');
  addSolid(X, Z - D / 2 + T / 2, W, T, 'shed');
  addSolid(X, Z + D / 2 - T / 2, W, T, 'shed');
  pads.add(X, Z, W + 1.6, D + 1.6);
}

/* --------------------------------------------------------------- trailer */
function trailer(v, pads, out) {
  const X = 3, Z = 5;
  const y0 = groundAt(X, Z);
  const L = 5, W = 2.6;
  // chassis, wheels, bed
  v.box(X, y0 + 0.62, Z, L, 0.16, W, '#5f5e58');
  for (const sx of [-1.6, 1.6]) for (const sz of [-1, 1]) {
    v.cylZ(X + sx, y0 + 0.46, Z + sz * (W / 2 + 0.06), 0.46, 0.28, 10, '#33322e');
    v.cylZ(X + sx, y0 + 0.46, Z + sz * (W / 2 + 0.06), 0.18, 0.32, 8, '#8a8a8a');
  }
  // tipping bed: floor + three walls + a hinged tailgate
  const bedY = y0 + 0.78;
  v.box(X, bedY, Z, L - 0.2, 0.12, W - 0.2, C.wood);
  /* b88: the trailer bed was three flat wood boxes. Now each side is six planks 0.8 m apart with a
     0.06 m gap, so it reads as a built bed and not a tub, and the corner posts get a dark foot. */
  for (let i = 0; i < 6; i++) {
    const px = X - L / 2 + 0.35 + i * 0.78;
    v.box(px, bedY, Z - W / 2 + 0.08, 0.72, 0.62, 0.16, i % 2 ? C.wood : '#6d5133', 0, 0.10);
    v.box(px, bedY, Z + W / 2 - 0.08, 0.72, 0.62, 0.16, i % 2 ? '#6d5133' : C.wood, 0, 0.10);
  }
  v.box(X - L / 2 + 0.12, bedY, Z, 0.16, 0.62, W - 0.2, C.wood);
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    v.box(X + sx * (L / 2 - 0.1), bedY - 0.04, Z + sz * (W / 2 - 0.06), 0.20, 0.74, 0.20, C.woodDark, 0, 0.10);
  v.boxR(X + L / 2 - 0.1, bedY + 0.1, Z, 0.16, 0.5, W - 0.3, C.woodDark, 0, 0, -0.5);
  // drawbar towards the barn
  v.boxR(X - L / 2 - 0.9, y0 + 0.62, Z, 1.9, 0.14, 0.14, '#5f5e58', 0, 0, 0.06);
  v.cyl(X - L / 2 - 1.7, y0, Z, 0.12, 0.12, 0.62, 6, '#5c5c55');
  // the golden pile that grows on a sale
  const pv = new Vox();
  pv.box(0, 0, 0, L - 0.6, 0.5, W - 0.6, '#e8c15a', 0, 0.05);
  pv.ball(-1.2, 0.34, 0.3, 0.55, '#e8c15a', 0, 0.06);
  pv.ball(0.9, 0.3, -0.35, 0.5, '#e8c15a', 0, 0.06);
  pv.ball(0.1, 0.42, 0.1, 0.6, '#f0d070', 0, 0.06);
  const pile = pv.build('trailerPile', MAT.solid, true, false);
  pile.position.set(X, bedY + 0.12, Z);
  pile.scale.set(1, 0.06, 1);
  out.pile = pile;
  out.trailer = { x: X, z: Z, y: y0 };
  addSolid(X, Z, L, W, 'trailer');
  pads.add(X, Z, L + 1.4, W + 1.4);
}

/* ---------------------------------------------------- the Harvest Crown
   DESIGN 21.4: when core sets S.won (buying the $100 000 crown) the crown lands on the barn ridge.
   Land draws it; worldcore flips `visible` from S.won every frame. A gold band with ten spikes and
   five jewels, ~1.4 m across, with a faint emissive so it still reads at dusk. */
function makeCrown(x, y, z) {
  const g = new THREE.Group();
  const cv = new Vox();
  const R = 0.62;
  cv.cyl(0, 0.02, 0, R + 0.07, R + 0.07, 0.18, 12, '#d8a82a', 0.04);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    cv.box(Math.cos(a) * R, 0.20, Math.sin(a) * R, 0.20, 0.30, 0.10, '#e8b83a', -a, 0.05);
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    cv.box(Math.cos(a) * R, 0.46, Math.sin(a) * R, 0.17, 0.36, 0.17, '#f0c84a', -a, 0.05);
    cv.ball(Math.cos(a) * R, 0.68, Math.sin(a) * R, 0.10, i % 2 ? '#c8452f' : '#2a6ad8', 0, 0.04);
  }
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true, flatShading: true, emissive: new THREE.Color('#6a4c10'),
  });
  g.add(cv.build('crown', mat, false, false));
  g.position.set(x, y, z);
  g.visible = false;
  return { group: g, mat };
}

/* -------------------------------------------------------------- factory */
export function createBuildings() {
  const group = new THREE.Group();
  group.name = 'buildings';
  const v = new Vox(), vg = new Vox(), pads = new Pads();
  const out = { smoke: [], lamps: [], windows: [], pile: null, trailer: null, weathervane: null };

  farmhouse(v, vg, pads, out);
  const b = barn(v, vg, pads, out);
  toolShed(v, pads);
  trailer(v, pads, out);

  // weathervane on the barn ridge - the only thing on the buildings that turns
  const wv = new Vox();
  wv.box(0, 0, 0, 0.08, 1.5, 0.08, '#5c5c55');
  wv.box(0.35, 1.15, 0, 0.9, 0.06, 0.06, '#5c5c55');
  wv.box(-0.35, 1.15, 0, 0.5, 0.34, 0.05, '#5c5c55');
  wv.ball(0, 1.62, 0, 0.16, '#c9a227', 0, 0.05);
  wv.box(0, 1.5, 0.34, 0.06, 0.3, 0.5, '#c9a227');
  const vane = wv.build('weathervane', MAT.solid, true, false);
  // ON the ridge (round 2 had it 3 m south, i.e. floating 1.25 m above the roof slope)
  vane.position.set(b.x + 4.5, b.ridge - 0.1, b.z);
  vane.scale.setScalar(1.5);          // round 3 (b51): the vane was a toothpick on the ridge
  out.weathervane = vane;

  // the Harvest Crown (DESIGN 21.4): hidden until S.won, then it sits on the ridge by the vane
  const crown = makeCrown(b.x - 2.5, b.ridge - 0.06, b.z);
  group.add(crown.group);
  out.crown = crown;

  group.add(v.build('buildings', MAT.solid, true, true));
  const glass = vg.build('windows', MAT.glass, false, false);
  group.add(glass);
  const cm = pads.build('contact');
  if (cm) group.add(cm);

  // one point light per lamp (the farmhouse lamp, the barn lantern); index.js dims them by day
  for (const l of out.lamps) {
    const pl = new THREE.PointLight('#ffcf8a', 0, l.r, 2);
    pl.position.set(l.x, l.y, l.z);
    pl.visible = false;
    group.add(pl);
    l.light = pl;
  }

  out.glass = glass;
  out.group = group;
  return out;
}