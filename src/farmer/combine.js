/* =====================================================================
   games/farm/src/farmer/combine.js     owner: farmer

   The top machine (DESIGN 21.3, PROMPT 5.4): a big voxel combine
   harvester, 7.2 m long and 3.4 m tall, tractor red #b8342a with cream
   trim #f0e6d2 and a dark green header, so it is not a second tractor.

   A wide header with a spinning reel (six bats, the speed follows the
   ground speed) on a cutter bar 6 m wide (9 m with Wide Header), a high
   cab with four see-through panes and a cab light, a grain tank on the
   back that visibly fills, an auger and a straw chute that drop straw
   rows on the ground behind it, big front tyres, small rears and a warm
   work light at night.

   E climbs in and out. WASD drives, Shift is faster, Space brakes. The
   front edge calls Crops.mowSegment() every frame and the tank fills at
   the cut rate; Life.dodge() moves the animals out of the way and
   nothing is ever cut.

   When the tank is full, park within 6 m of the farm trailer or the barn
   and press E: the unloading arm swings out over 1.2 s, a thick golden
   instanced stream pours for 1.5 s, the tank empties and
   State.sellGrain() pays. The fullTanks milestone is counted by core
   from the machine:tank event, which this file emits only when the fill
   changes, so a full tank is counted once and not every 0.3 s.

   Built once, then only rotated / scaled / moved: the update loop
   allocates nothing per frame and never rebuilds a geometry.
===================================================================== */
import * as THREE from 'three';
import {
  Deps, BASE, groundAt, collide, mowSegment, pointOf, pointInto, debugSolids, play, emit, dodge,
  setEngine, setReel, sellGrain,
} from './env.js';
import { box, assemble, lambert, paint } from './vox.js';
/* ROUND 17 (T1b, DESIGN 35.3 #2): the machine collision radius is one named constant per machine,
   read from tractor.js - `MACHINE_R` for the tractor, `MACHINE_R * COMBINE_W` here. The product is
   1.75, exactly the literal this file used before, so the combine's behaviour does not move; what
   changes is that the number now has a name and lives in one place. */
import { MACHINE_R, COMBINE_W } from './tractor.js';

/* ROUND 7 (c76): one step lighter than round 6's #b8342a. The shaded flank
   of the machine is self-shadowed by its own body under a low sun, and the
   grade's uSat then pushes a dark red to a saturated near-black (measured
   lum 7-11, sat 0.98). Row 8 wants no box under lum 18, so the albedo has to
   carry the shaded side as well as the lit one. */
const RED = 0xc74634;
/* ROUND 7 (c76, DESIGN 25.4 row 8). Four value steps on the BODY, not three
   colours on three objects. Round 6's flank was RED with RED_D ribs: under a
   low sun the whole flank landed in one maroon value and the machine read as
   a slab with two coloured boxes on it. Now the body carries a lit upper
   band (RED_L), the mid (RED), a deep shade band (RED_D) and a seam/trim
   step (SEAM / CREAM), so at 4 m the sunlit and the shaded sides are two
   different values and the panel lines are a third. */
const RED_L = 0xd0483a;   /* the sunlit upper band of the tank and the bay */
/* round 7 (c76): a step lighter than round 6's #8a2620, so the shaded lower
   band of the body never drops under lum 18 (DESIGN 25.4 row 8) */
const RED_D = 0x99291f;
const CREAM = 0xf0e6d2;
const GREEN = 0x2e5339;
const GREEN_D = 0x2a4a34;   /* round 6 (c66): lifted off the #2a2a2a floor */
const TYRE = 0x3a352f;   /* round 7 (c76): one more step up for row 8's floor */
const HUB = 0xd8cdb4;
/* ROUND 21 (A2). The combine's two "stray boxes" under the header - DESIGN 38.0 row 9, a blue
   rectangle at screen (500-540,510-580) and a grey one at (100-160,340-380) - are named by
   `DBG.pick` at the M2 pose: the blue one is `combine/combineBody/combineHeaderG/combine:header`
   at 4.1 m and the grey one is `combine:reel` at 4.4 m. Both are the machine's STEEL family:
   `#99a1ab` and the teeth's `#cfd6dd` are BLUE-GREY, and under a golden sun with a blue sky they
   read as a blue box hanging in the air. The header's lift-arm caps are 0.26 x 0.52 x 0.26 m of
   that steel at the far end of a 2.1 m arm, i.e. 33 x 65 px at 4 m - the size of the blue
   rectangle. Steel on a farm machine is warm grey, not blue: both hexes are now pulled off the
   blue axis and the caps are smaller and tucked against the arm so nothing floats. */
const STEEL = 0x8d8578;
const DARK = 0x453d35;   /* round 7 (c76): row 8's floor, was #3a342e */
const GOLD = 0xe8c15a;
const GOLD_L = 0xf4d878;
const STRAW = 0xd9bc6e;
/* round 5 (c55 / DESIGN 23.2 row 9): nothing in this file may be darker
   than #1a1a1a - the old contact shadow #171310 was under the floor */
const SHADOW = 0x3b332b;   /* round 7 (c76): was #332b24, row 8's floor */
const TOOTH = 0xd6cdbc;   /* ROUND 21 (A2): the cutter teeth, warm bright steel - was #cfd6dd,
                             a blue-white that read as a blue box against the golden sky */

/* the shape of the machine, in metres. Local space: -Z is forward,
   +X is the farmer's right, +Y is up, the origin is on the ground
   under the middle of the chassis (the same convention as tractor.js). */
const DIM = {
  len: 7.2, wid: 2.8, hgt: 3.4,
  frontR: 0.95, rearR: 0.60,
  frontZ: -1.55, rearZ: 2.05,
  frontX: 1.32, rearX: 1.20,
  cutZ: 3.95,             /* the cutter bar edge, ahead of the centre */
  /* ROUND 19 (M2): the reel grew from 0.56 to 0.60 and its centre from 1.10 to
     1.14 so that, over HLIFT, its lowest bat clears the cutter bar by 0.13 m and
     its top sits at 2.12 m - a reel you can see the shape of from 8 m. */
  reelZ: 3.62, reelY: 1.14, reelR: 0.60,
  cabZ: -1.45,            /* the cab centre */
  cabFloor: 1.62,
  tankZ: 1.45, tankY: 1.78, tankH: 1.16,
  chuteZ: 3.05, chuteY: 2.30,
  armX: 1.18, armY: 2.78, armZ: 1.30,
  armLen: 2.55,
};

/* the live driving state. S.machines.combine mirrors it every frame. */
const st = {
  x: 24, z: 2, y: 0, yaw: 0,
  speed: 0, wheel: 0, reel: 0,
  rpm: 0, throttle: 0,
  prevX: 0, prevZ: 0, havePrev: false,
  px: null, pz: null,
  /* unloading: -1 idle, else seconds since E */
  unloadT: -1, unloadN: 0, unloadPaid: false, armA: 0, armWant: -2.55,
  pourT: 0, pourX: 0, pourY: 0, pourZ: 0,
  /* the straw chute, the tank event and the reel bed */
  strawT: 0, tankT: 0, lastFill: -1, reelLvl: -1,
  /* ROUND 15 (P11, task 3): the tank is in S.machines.combine, and a probe
     cannot reach S from the console; the live state object can. Mirrored
     every frame, same as every other key here. */
  tank: 0, tankCap: 18000,
  /* ROUND 7 (b122): the chaff spray off the cutter bar */
  chaffT: 0,
  /* the exhaust puffs (round 5, b82) */
  puffT: 0,
  /* the dust trail (round 6, b96) */
  dustT: 0,
  mdx: 0, mdy: 0,
};

export const Combine = {
  root: null,
  body: null,
  headerG: null,
  reel: null,
  tankFill: null,
  gauge: null,
  arm: null,
  armTip: null,
  wheels: [],
  cabLight: null,
  cabGlow: null,
  workLight: null,
  straw: null,
  pour: null,
  dust: null,
  header: 6,
  /* ROUND 19 (M2, contract 36.4 #2): the two numbers `DBG.machineProbe('combine')`
     reports about the reel. `reelBats` is set by buildHeader (6), `reelRpm` by
     update() every frame (0 parked, 25-40 cutting). Both default to 0 so a probe
     that runs before the first frame reads an honest zero and not a throw. */
  reelBats: 0,
  reelRpm: 0,
  built: false,
  bound: null,
  ride: null,
  /* where the driver sits, machine space (x right, y up, z back) */
  seat: { x: -0.44, y: 1.72, z: -1.10 },
  /* where the cab camera looks from. Round 3 first put it at (-0.44, 2.62,
     -1.62), which left the front-left pillar a hand's width from the eye
     and the reel across the middle of the frame; moved forward and toward
     the middle so the pillars stay at the edges of vision.
     ROUND 9 (b139): 0.37 m back toward the seat and 0.06 up, so the eye is
     level with the sitting farmer's own eyes and the new dash and the left
     pillar are inside the frame instead of behind and beside it. */
  camSeat: { x: -0.26, y: 2.72, z: -1.45 },
  enterPos: new THREE.Vector3(24, 1.35, 2),
};

let matBody = null;
let matGlass = null;
let matGlow = null;
/* ROUND 9 (b139): the cab's interior surfaces get their own mesh with a
   small emissive - the cab roof shadows them at every hour the sun is up
   and ambient alone renders them as a flat dark band in the cab view. The
   tractor does the same thing (tractor.js INNER). */
let matInner = null;
const INNER = [];
function innerMat() {
  if (!matInner) {
    matInner = new THREE.MeshLambertMaterial({
      vertexColors: true, flatShading: true, emissive: 0x50402c,
    });
  }
  return matInner;
}
let hooks = { enter: null, exit: null };

function bodyMat() { if (!matBody) matBody = lambert(true); return matBody; }
function glassMat() {
  if (!matGlass) {
    /* UNLIT on purpose. The panes cover the whole cab view, so any light
       inside the cab (the cab lamp, the lantern, the sun through the
       bloom) lands on them and turns the entire frame into a white veil -
       that is what the round 2 cab screenshots were. A basic material is
       a constant faint tint and can never blow out. */
    matGlass = new THREE.MeshBasicMaterial({
      color: 0xbcd8e6, transparent: true, opacity: 0.09, depthWrite: false,
      side: THREE.FrontSide,
    });
  }
  return matGlass;
}
function glowMat() {
  if (!matGlow) matGlow = new THREE.MeshBasicMaterial({ color: 0xffe6b0 });
  return matGlow;
}

/* ---------------------------------------------------------------------
   parts. Every one is built once at boot; nothing here runs per frame.
--------------------------------------------------------------------- */

/* ROUND 19 (M2): the same wheel rebuild as tractor.js - a 14-sided tyre, TWELVE
   tread bars standing 0.085-0.13 m PROUD of it in two alternating rubber tones, a
   mid-tone rim ring, then the hub shade, the cream cap and four bolt heads. The
   old wheel was a disc with eight same-colour lugs at 0.96r, which at 4-8 m is the
   "disc wheels with hex hubs" of DESIGN 36.1. The combine's front wheels are 0.95 m
   and its rears 0.60 m, so the tread depth scales with r: 0.20/0.15 on the fronts,
   0.15/0.11 on the rears. */
const TYRE_L = 0x4a443c;
const RIM = 0x6d6355;
const HUB_D = 0x8d8471;

function wheelAt(list, x, y, z, r, w, seed) {
  const g = new THREE.CylinderGeometry(r, r, w, 14, 1);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  paint(g, TYRE, seed);
  list.push(g);
  const big = r > 0.8;
  const d0 = big ? 0.20 : 0.15;
  const N = 12;
  for (let i = 0; i < N; i++) {
    const a = (i * Math.PI * 2) / N;
    const deep = i % 2 === 0;
    const depth = deep ? d0 : d0 * 0.74;
    const rad = r + depth * 0.5 - 0.03;
    const lg = new THREE.BoxGeometry(w + 0.07, depth, r * 0.30);
    lg.rotateX(a);
    lg.translate(x, y + Math.cos(a) * rad, z + Math.sin(a) * rad);
    paint(lg, deep ? TYRE : TYRE_L, seed + 5 + i);
    list.push(lg);
  }
  const rg = new THREE.CylinderGeometry(r * 0.72, r * 0.72, w + 0.02, 12, 1);
  rg.rotateZ(Math.PI / 2);
  rg.translate(x, y, z);
  paint(rg, RIM, seed + 21);
  list.push(rg);
  const hg = new THREE.CylinderGeometry(r * 0.42, r * 0.42, w + 0.06, 10, 1);
  hg.rotateZ(Math.PI / 2);
  hg.translate(x, y, z);
  paint(hg, HUB_D, seed + 3);
  list.push(hg);
  const cg = new THREE.CylinderGeometry(r * 0.28, r * 0.28, w + 0.10, 10, 1);
  cg.rotateZ(Math.PI / 2);
  cg.translate(x, y, z);
  paint(cg, HUB, seed + 7);
  list.push(cg);
  const bg = new THREE.CylinderGeometry(r * 0.10, r * 0.10, w + 0.13, 6, 1);
  bg.rotateZ(Math.PI / 2);
  bg.translate(x, y, z);
  paint(bg, DARK, seed + 9);
  list.push(bg);
  for (let s = -1; s <= 1; s += 2) {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.39;
      const b = new THREE.BoxGeometry(0.05, r * 0.10, r * 0.10);
      b.rotateX(a);
      b.translate(x + s * (w * 0.5 + 0.055), y + Math.cos(a) * r * 0.34, z + Math.sin(a) * r * 0.34);
      paint(b, STEEL, seed + 31 + i + (s > 0 ? 4 : 0));
      list.push(b);
    }
  }
}

/* one axle with both wheels: a single mesh, so it spins in one draw call */
function axleMesh(z, r, x, w) {
  const list = [];
  /* ROUND 19 (M2): the axle rides one TREAD above the soil. The tread bars stand
     0.17 m proud of a 0.95 m front tyre and 0.12 m of a 0.60 m rear one, so an axle
     at y = r buried its own lugs (machineProbe read y0 -0.17). */
  const lift = r > 0.8 ? 0.17 : 0.12;
  const sh = new THREE.CylinderGeometry(0.09, 0.09, x * 2, 6, 1);
  sh.rotateZ(Math.PI / 2);
  sh.translate(0, r + lift, z);
  paint(sh, DARK, 120 + Math.round(z * 10));
  list.push(sh);
  wheelAt(list, x, r + lift, z, r, w, 140 + Math.round(z * 10));
  wheelAt(list, -x, r + lift, z, r, w, 146 + Math.round(z * 10));
  const m = assemble(list, bodyMat(), true);
  m.name = `combine:axle`;
  /* ROUND 19 (M2): one axle mesh carries TWO wheels, so the tread count is 24.
     `machineProbe` splits it by wheel and reports both. */
  m.userData.treads = 24;
  m.userData.wheels = 2;
  m.userData.wheelR = r;
  return m;
}

/* the combine shell: everything that does not move on its own.

   ROUND 4 (b69): the round 3 side view was one red slab, because the tank
   (2.44 m wide) was NARROWER than the engine bay (2.72 m) and hid behind
   it. The tank is now the widest and tallest part of the machine, the bay
   is lower and narrower with a stepped cover, a louvre bank and panel
   lines on both flanks, and there is a ladder, a light bar housing, an
   auger inlet and a grain-level gauge on the right flank. Every feature is
   0.10 m or more across so it still reads at 20 m (30 px per metre). */
function buildShell() {
  const list = [];
  /* ROUND 19 (contract 36.4 #3): the cab, the tank and the straw chute are their
     OWN meshes. They were merged into `combineShell`, so `DBG.only('combine:tank')`
     could not reach the tank and `machineProbe` could not give it a world box.
     Three extra draw calls on a machine that is on screen for minutes at a time. */
  const cabL = [];
  const tankL = [];
  const chuteL = [];
  INNER.length = 0;
  const SEAM = 0x3c342d;     /* a panel line - a value, never black (c76) */

  /* ---- chassis and the belly -------------------------------------- */
  box(list, 2.30, 0.42, 6.10, 0, 1.02, 0.10, 0, 0, 0, DARK, 2);
  box(list, 2.60, 0.16, 1.20, 0, 0.86, -2.30, 0, 0, 0, DARK, 4);
  /* the belly skirt: a dark band under the whole machine, so the shell
     never floats and the side reads as two values instead of one */
  box(list, 2.92, 0.34, 5.90, 0, 1.24, 0.20, 0, 0, 0, SHADOW, 5);

  /* ---- the engine bay: narrower and lower than the tank ------------ */
  box(list, 2.50, 1.10, 2.90, 0, 1.82, 0.55, 0, 0, 0, RED, 6);
  /* ROUND 7 (c76): the bay gets the same three-band treatment as the tank -
     a lit upper band, the mid, and a deep lower band over the belly - so the
     body is four value steps (RED_L / RED / RED_D / SEAM) and not one slab. */
  box(list, 2.52, 0.30, 2.86, 0, 2.22, 0.55, 0, 0, 0, RED_L, 7);
  box(list, 2.52, 0.28, 2.86, 0, 1.42, 0.55, 0, 0, 0, RED_D, 71);
  box(list, 2.56, 0.16, 2.98, 0, 2.42, 0.55, 0, 0, 0, RED_D, 8);
  /* the stepped cover: a raised spine along the middle of the bay */
  box(list, 1.50, 0.26, 2.60, 0, 2.60, 0.55, 0, 0, 0, RED_D, 9);
  box(list, 1.56, 0.10, 2.66, 0, 2.76, 0.55, 0, 0, 0, CREAM, 10);
  for (let sx = -1; sx <= 1; sx += 2) {
    /* a panel line low down and a cream stripe high up */
    box(list, 0.05, 0.08, 2.86, sx * 1.26, 1.46, 0.55, 0, 0, 0, SEAM, 12 + sx);
    box(list, 0.07, 0.12, 2.86, sx * 1.27, 2.12, 0.55, 0, 0, 0, CREAM, 24 + sx);
    /* the louvre bank: four slats over the engine */
    for (let i = 0; i < 4; i++) {
      box(list, 0.05, 0.10, 0.92, sx * 1.26, 1.66 + i * 0.21, -0.28,
        0, 0, 0, SEAM, 16 + i + (sx > 0 ? 0 : 4));
    }
    /* the front wheel arch, outboard of the cab */
    box(list, 0.42, 0.16, 1.55, sx * 1.34, 2.04, -1.55, 0, 0, 0, RED_D, 28 + sx);
    box(list, 0.16, 0.60, 0.16, sx * 1.50, 1.74, -2.24, 0, 0, 0, RED_D, 30 + sx);
  }
  /* the grille and the front weight tray */
  box(list, 1.90, 0.62, 0.14, 0, 1.80, -0.94, 0, 0, 0, STEEL, 34);
  box(list, 2.10, 0.30, 0.30, 0, 1.16, -1.02, 0, 0, 0, RED_D, 36);

  /* ---- the cab: floor, pillars, roof, back -------------------------
     ROUND 9 (b139): the cab is 0.24 m taller. Round 8's roof underside was
     at 3.20 and the sitting farmer's hat tops out at 3.21, so from outside
     his head went through the roof; and the eye at 2.66 with the windscreen
     0.53 m ahead showed no cab at all. The pillars and the roof follow, the
     panes grow with them, and a visor and a window frame are added. */
  const cz = DIM.cabZ;
  box(cabL, 2.24, 0.18, 2.10, 0, DIM.cabFloor, cz, 0, 0, 0, RED_D, 18);
  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sz = -1; sz <= 1; sz += 2) {
      box(cabL, 0.17, 1.86, 0.17, sx * 1.02, DIM.cabFloor + 0.98, cz + sz * 0.96,
        0, 0, 0, RED, 20 + sx * 3 + sz);
    }
  }
  box(cabL, 2.44, 0.20, 2.30, 0, 3.54, cz, 0, 0, 0, RED, 30);
  box(cabL, 2.28, 0.09, 2.14, 0, 3.66, cz, 0, 0, 0, CREAM, 32);
  box(INNER, 2.20, 0.05, 2.06, 0, 3.415, cz, 0, 0, 0, CREAM, 33);
  box(cabL, 2.10, 0.90, 0.14, 0, 2.14, cz + 1.00, 0, 0, 0, RED, 34);
  box(cabL, 2.10, 0.12, 0.16, 0, 2.62, cz + 1.00, 0, 0, 0, CREAM, 36);
  /* the window frame and the roof liner, in the emissive interior mesh (the
     glass is 9 % alpha, so a frame in it would be invisible). No sun visor:
     round 9's first pass hung one over the windscreen and its down-facing
     underside rendered as a black band across the top of the cab view. */
  const FRM = 0x9c8462, FRM_D = 0x7a6647;
  box(INNER, 2.16, 0.12, 0.11, 0, 3.48, cz - 1.00, 0, 0, 0, FRM, 39);
  box(INNER, 2.16, 0.12, 0.11, 0, 1.72, cz - 1.00, 0, 0, 0, FRM_D, 40);
  box(INNER, 0.11, 1.86, 0.11, 1.00, 2.60, cz - 1.00, 0, 0, 0, FRM, 41);
  box(INNER, 0.11, 1.86, 0.11, -1.00, 2.60, cz - 1.00, 0, 0, 0, FRM, 42);
  box(INNER, 0.11, 0.12, 2.02, 1.06, 3.48, cz, 0, 0, 0, FRM, 43);
  box(INNER, 0.11, 0.12, 2.02, -1.06, 3.48, cz, 0, 0, 0, FRM, 44);
  box(INNER, 0.11, 1.86, 0.11, 1.06, 2.60, cz + 0.94, 0, 0, 0, FRM_D, 45);
  box(INNER, 0.11, 1.86, 0.11, -1.06, 2.60, cz + 0.94, 0, 0, 0, FRM_D, 46);

  /* ---- the seat, the wheel and the levers -------------------------- */
  box(cabL, 0.66, 0.18, 0.62, -0.44, 1.86, -1.10, 0, 0, 0, DARK, 47);
  box(cabL, 0.66, 0.62, 0.16, -0.44, 2.20, -0.80, 0, 0, 0, DARK, 48);
  box(cabL, 0.11, 0.46, 0.11, -0.44, 1.98, -2.02, 0, 0, 0, STEEL, 49);
  box(cabL, 0.52, 0.08, 0.08, -0.44, 2.18, -2.02, 0, 0, 0, DARK, 50);
  box(cabL, 0.08, 0.08, 0.34, -0.66, 2.18, -2.02, 0, 0, 0, DARK, 51);
  box(cabL, 0.08, 0.08, 0.34, -0.22, 2.18, -2.02, 0, 0, 0, DARK, 52);
  box(cabL, 0.34, 0.40, 1.00, 0.62, 1.94, -1.10, 0, 0, 0, RED_D, 53);
  box(cabL, 0.07, 0.34, 0.07, 0.54, 2.28, -1.52, 0, 0, -0.22, STEEL, 54);
  /* ROUND 9 (b139): a DASH across the cab in front of the seat, so the cab
     view has a bottom edge and the driver is visibly inside a machine. */
  box(INNER, 1.70, 0.26, 0.28, -0.30, 2.28, cz - 0.78, 0, 0, 0, 0x8a6a45, 55);
  box(INNER, 1.72, 0.05, 0.30, -0.30, 2.425, cz - 0.78, 0, 0, 0, CREAM, 56);
  box(INNER, 0.18, 0.18, 0.05, -0.66, 2.32, cz - 0.63, 0, 0, 0, DARK, 57);
  box(INNER, 0.12, 0.12, 0.03, -0.66, 2.32, cz - 0.60, 0, 0, 0, 0x8fd0e0, 58);

  /* ---- the grain tank: the widest and tallest part of the machine --- */
  const tz = DIM.tankZ;
  box(tankL, 2.86, 0.18, 2.34, 0, DIM.tankY - 0.08, tz, 0, 0, 0, RED_D, 54);
  for (let sx = -1; sx <= 1; sx += 2) {
    box(tankL, 0.16, DIM.tankH + 0.12, 2.34, sx * 1.35, DIM.tankY + DIM.tankH * 0.5, tz,
      0, 0, 0, RED, 56 + sx);
    /* ROUND 7 (c76): the flank is three horizontal value bands, not one.
       A lit upper third (RED_L), the mid (RED) and a deep lower band (RED_D)
       that meets the belly skirt - so the side of the tank reads as a lit
       top and a shaded bottom even when the sun is behind the machine, and
       the ribs below break it again. */
    box(tankL, 0.17, DIM.tankH * 0.30, 2.30, sx * 1.36,
      DIM.tankY + DIM.tankH * 0.86, tz, 0, 0, 0, RED_L, 57 + sx);
    box(tankL, 0.17, DIM.tankH * 0.26, 2.30, sx * 1.36,
      DIM.tankY + DIM.tankH * 0.10, tz, 0, 0, 0, RED_D, 58 + sx);
    /* three stiffener ribs on each flank */
    for (let i = 0; i < 3; i++) {
      box(tankL, 0.07, DIM.tankH + 0.04, 0.13, sx * 1.45,
        DIM.tankY + DIM.tankH * 0.5, tz - 0.78 + i * 0.78, 0, 0, 0, RED_D, 60 + i + (sx > 0 ? 0 : 3));
    }
  }
  box(tankL, 2.86, DIM.tankH + 0.12, 0.16, 0, DIM.tankY + DIM.tankH * 0.5, tz - 1.09,
    0, 0, 0, RED, 66);
  /* the rim: a raised cream lip all the way round the top */
  box(tankL, 3.02, 0.14, 0.18, 0, DIM.tankY + DIM.tankH + 0.12, tz + 1.17, 0, 0, 0, CREAM, 68);
  box(tankL, 3.02, 0.14, 0.18, 0, DIM.tankY + DIM.tankH + 0.12, tz - 1.17, 0, 0, 0, CREAM, 70);
  for (let sx = -1; sx <= 1; sx += 2) {
    box(tankL, 0.18, 0.14, 2.52, sx * 1.45, DIM.tankY + DIM.tankH + 0.12, tz, 0, 0, 0, CREAM, 72 + sx);
  }
  /* the auger inlet: a hopper on the tank top and a short pipe down to
     the unloading arm's pivot, so the arm is seen to be fed (b69) */
  box(tankL, 0.62, 0.36, 0.62, 1.02, DIM.tankY + DIM.tankH + 0.24, tz + 0.34,
    0, 0, 0, RED_D, 76);
  box(tankL, 0.20, 0.20, 0.72, 1.14, DIM.armY + 0.20, tz - 0.06, -0.42, 0, 0, STEEL, 78);
  box(tankL, 0.10, 0.34, 0.10, 1.30, DIM.armY + 0.06, tz + 0.24, 0, 0, 0, DARK, 80);

  /* ---- the grain level gauge on BOTH flanks (b69, round 7 c76): a dark
         backing plate with cream ticks; Combine.gauges rise in front of it.
         Round 6 had it on the right flank only, so from the left side the
         tank's fill was invisible outside the machine. ------------------ */
  for (let sx = -1; sx <= 1; sx += 2) {
    box(tankL, 0.08, 1.24, 0.44, sx * 1.45, DIM.tankY + 0.58, tz + 0.66, 0, 0, 0, SEAM, 82 + sx);
    for (let i = 0; i < 4; i++) {
      box(tankL, 0.05, 0.05, 0.13, sx * 1.50, DIM.tankY + 0.14 + i * 0.30, tz + 0.50,
        0, 0, 0, CREAM, 86 + i + (sx > 0 ? 0 : 4));
    }
  }

  /* ---- the feeder house: from the header up into the body ---------- */
  box(list, 1.70, 0.72, 1.60, 0, 1.16, -2.62, -0.42, 0, 0, RED_D, 70);
  box(list, 1.86, 0.16, 0.40, 0, 0.86, -3.28, 0, 0, 0, STEEL, 72);

  /* ---- the exhaust stack, out to the driver's left ------------------ */
  box(list, 0.20, 1.10, 0.20, -1.06, 2.92, -0.62, 0, 0, 0, DARK, 74);
  box(list, 0.26, 0.12, 0.26, -1.06, 3.50, -0.62, 0, 0, 0, STEEL, 76);

  /* ---- the straw chute at the back, angled up and back ------------- */
  box(chuteL, 0.86, 0.52, 1.30, 0, DIM.chuteY, DIM.chuteZ, 0.46, 0, 0, GREEN_D, 78);
  box(chuteL, 1.06, 0.14, 0.42, 0, DIM.chuteY + 0.34, DIM.chuteZ + 0.52, 0.46, 0, 0, GREEN, 80);
  box(chuteL, 0.20, 0.62, 0.20, 0, DIM.chuteY - 0.42, DIM.chuteZ - 0.30, 0, 0, 0, DARK, 82);
  /* ROUND 19 (M2): a deflector flap on the chute's mouth and two spreader
     bars, so the straw row it drops has an edge to it instead of coming out of
     a hole. */
  box(chuteL, 1.16, 0.10, 0.30, 0, DIM.chuteY + 0.50, DIM.chuteZ + 0.74, 0.72, 0, 0, GREEN_D, 83);
  box(chuteL, 0.10, 0.34, 0.10, -0.50, DIM.chuteY + 0.30, DIM.chuteZ + 0.62, 0, 0, 0, STEEL, 84);
  box(chuteL, 0.10, 0.34, 0.10, 0.50, DIM.chuteY + 0.30, DIM.chuteZ + 0.62, 0, 0, 0, STEEL, 85);

  /* ---- the ladder: four rungs, two rails and a grab hoop (b69) ------ */
  for (let i = 0; i < 4; i++) {
    box(list, 0.46, 0.08, 0.11, 1.34, 0.50 + i * 0.42, -0.30, 0, 0, 0, STEEL, 84 + i);
  }
  /* ROUND 20 (row A1 / n4). The orchestrator found "a stray white pole hanging under the
     combine's belly" (shots/farm-165205-72686-01) and asked for it to be named. It is this: the
     two ladder rails, 0.08 x 1.62 x 0.08 in CREAM (#f0e6d2, the brightest albedo on the machine)
     standing 0.43-2.05 m up the flank with four dark STEEL rungs between them. At 8 m a near-white
     8 cm stick with dark rungs reads as a pole dropped under the belly, not as a ladder. The rails
     are STEEL now and so are the rungs, and the whole ladder sits 0.14 m tighter to the flank so
     it reads as attached to the body instead of floating beside it. A near-white stick on its own
     was the lie; a dark steel ladder against a dark flank is a part. */
  box(list, 0.09, 1.62, 0.09, 1.44, 1.24, -0.30, 0, 0, 0, STEEL, 88);
  box(list, 0.09, 1.62, 0.09, 1.02, 1.24, -0.30, 0, 0, 0, STEEL, 90);
  box(list, 0.50, 0.09, 0.09, 1.23, 2.34, -0.66, 0, 0, 0, STEEL, 92);
  box(list, 0.09, 0.46, 0.09, 1.44, 2.12, -0.66, 0, 0, 0, STEEL, 93);
  /* the handrail along the left flank, up to the tank */
  box(list, 0.07, 0.07, 1.60, -1.46, 2.62, 0.40, 0, 0, 0, STEEL, 95);
  box(list, 0.07, 0.34, 0.07, -1.46, 2.46, -0.36, 0, 0, 0, STEEL, 97);

  /* ---- the light bar housing across the cab roof (the glow mesh sits
         in front of it, so the bar reads as a bar by day and lights up) */
  box(cabL, 1.86, 0.22, 0.26, 0, 3.30, DIM.cabZ - 1.14, 0, 0, 0, DARK, 99);

  /* ---- the tail lights ---------------------------------------------- */
  box(list, 0.20, 0.16, 0.08, 1.16, 2.16, 2.62, 0, 0, 0, 0xd8452e, 106);
  box(list, 0.20, 0.16, 0.08, -1.16, 2.16, 2.62, 0, 0, 0, 0xd8452e, 108);
  box(list, 2.30, 0.12, 0.10, 0, 1.96, 2.66, 0, 0, 0, RED_D, 110);

  /* ---- the dark contact line under the machine (round 3: it used to be
     its own mesh; merged here so the combine costs one draw call less) -- */
  box(list, 3.10, 0.05, 6.60, 0, 0.03, 0.20, 0, 0, 0, SHADOW, 98);

  const m = assemble(list, bodyMat(), true);
  m.name = `combine:body`;
  const cab = assemble(cabL, bodyMat(), true);
  cab.name = `combine:cab`;
  const tank = assemble(tankL, bodyMat(), true);
  tank.name = `combine:tank`;
  const chute = assemble(chuteL, bodyMat(), true);
  chute.name = `combine:chute`;
  /* ROUND 19 (contract 36.4 #3): four named meshes instead of one `combineShell`. */
  return [m, cab, tank, chute];
}

/* the four cab panes, one transparent mesh, so you can see out */
function buildGlass() {
  const list = [];
  const cz = DIM.cabZ;
  const panes = [
    [1.94, 1.70, 0.05, 0, DIM.cabFloor + 0.98, cz - 1.00],
    [0.05, 1.70, 1.86, 1.06, DIM.cabFloor + 0.98, cz],
    [0.05, 1.70, 1.86, -1.06, DIM.cabFloor + 0.98, cz],
    [1.90, 0.86, 0.05, 0, 2.74, cz + 0.98],
  ];
  for (let i = 0; i < panes.length; i++) {
    const p = panes[i];
    box(list, p[0], p[1], p[2], p[3], p[4], p[5], 0, 0, 0, 0xffffff, 150 + i);
  }
  const m = assemble(list, glassMat(), false);
  m.name = `combine:glass`;
  m.renderOrder = 3;
  return m;
}

/* ---------------------------------------------------------------------
   exhaust puffs (round 5, b82) - one pooled InstancedMesh, no allocation.
   Idles as a slow drift off the stack and loads up under cut.
--------------------------------------------------------------------- */
const CPF = 18;
const cfPos = new Float32Array(CPF * 3);
const cfVel = new Float32Array(CPF * 3);
const cfLife = new Float32Array(CPF);
const cfMax = new Float32Array(CPF);
const cfSize = new Float32Array(CPF);
let cfCur = 0;
const _cd = new THREE.Object3D();

function initPuffs() {
  if (!Combine.puffs) return;
  for (let i = 0; i < CPF; i++) { cfLife[i] = 0; cfSize[i] = 1; }
  _cd.position.set(0, -50, 0);
  _cd.scale.setScalar(0);
  _cd.updateMatrix();
  for (let i = 0; i < CPF; i++) Combine.puffs.setMatrixAt(i, _cd.matrix);
  Combine.puffs.instanceMatrix.needsUpdate = true;
}

/* ROUND 7 (b122): the plume takes a WORLD wind vector and a travel lean, so
   one clean plume per stack leans with the direction of travel (the relative
   wind pushes it back along the path) instead of drifting straight up. */
function spawnPuff(x, y, z, wx, wz, load) {
  let i = -1;
  for (let k = 0; k < CPF; k++) {
    const j = (cfCur + k) % CPF;
    if (cfLife[j] <= 0) { i = j; break; }
  }
  if (i < 0) return;
  cfCur = (i + 1) % CPF;
  cfPos[i * 3] = x; cfPos[i * 3 + 1] = y; cfPos[i * 3 + 2] = z;
  cfVel[i * 3] = (Math.random() - 0.5) * 0.25 + wx * 0.5;
  cfVel[i * 3 + 1] = 0.9 + Math.random() * 0.5 + load * 0.5;
  cfVel[i * 3 + 2] = (Math.random() - 0.5) * 0.25 + wz * 0.5;
  cfMax[i] = cfLife[i] = 1.0 + Math.random() * 0.5;
  /* ROUND 20 (row A1): a third of the old base, and the age ramp below is halved, so the oldest
     puff is 0.24 m instead of 0.50 m - a wisp over the stack, not a box over the cab. */
  cfSize[i] = 0.15 + Math.random() * 0.13 + load * 0.10;
}

/* ROUND 20 (row A1): the exhaust's own, wider lens fade - see tractor.js `puffFade`. The shared
   DUST_FADE of 7.5 m never reaches the stack from a chase camera 9-11 m back. */
const PUFF_FADE = 13;
const PUFF_NEAR = 6;
function puffFade(cam, x, y, z) {
  if (!cam || !cam.position) return 1;
  const dx = x - cam.position.x;
  const dy = y - cam.position.y;
  const dz = z - cam.position.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d >= PUFF_FADE) return 1;
  if (d <= PUFF_NEAR) return 0;
  const t = (d - PUFF_NEAR) / (PUFF_FADE - PUFF_NEAR);
  return t * t * (3 - 2 * t);
}

/* ROUND 11 (task 3): a puff within this distance of the camera shrinks to
   nothing, so neither the stack nor the wheel dust can stand between the
   chase camera and the machine (tractor.js has the same helper and the same
   numbers; the two machines never share a file). */
const DUST_FADE = 7.5;
const DUST_NEAR = 2.5;
function camFade(cam, x, y, z) {
  if (!cam || !cam.position) return 1;
  const dx = x - cam.position.x;
  const dy = y - cam.position.y;
  const dz = z - cam.position.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d >= DUST_FADE) return 1;
  if (d <= DUST_NEAR) return 0;
  const t = (d - DUST_NEAR) / (DUST_FADE - DUST_NEAR);
  return t * t * (3 - 2 * t);
}

function updatePuffs(dt, alive, cam) {
  const p = Combine.puffs;
  if (!p) return;
  let live = 0;
  for (let i = 0; i < CPF; i++) if (cfLife[i] > 0) { live++; break; }
  if (live === 0) {
    if (p.visible) p.visible = false;
    return;
  }
  for (let i = 0; i < CPF; i++) {
    if (cfLife[i] <= 0) continue;
    cfLife[i] -= dt;
    const b = i * 3;
    cfPos[b] += cfVel[b] * dt;
    cfPos[b + 1] += cfVel[b + 1] * dt;
    cfPos[b + 2] += cfVel[b + 2] * dt;
    cfVel[b + 1] *= 1 - dt * 0.5;
    if (cfLife[i] <= 0) _cd.scale.setScalar(0);
    else {
      /* grow, then collapse over the last third so it reads as dissipating */
      const age = 1 - cfLife[i] / cfMax[i];
      const s = cfSize[i] * (age < 0.66 ? 1 + age * 1.1 : 1.25 * (1 - (age - 0.66) / 0.34));
      _cd.scale.setScalar(Math.max(0, s) * puffFade(cam, cfPos[b], cfPos[b + 1], cfPos[b + 2]));
    }
    _cd.position.set(cfPos[b], cfPos[b + 1], cfPos[b + 2]);
    _cd.updateMatrix();
    p.setMatrixAt(i, _cd.matrix);
  }
  p.instanceMatrix.needsUpdate = true;
  p.visible = !!alive && live > 0;
}

/* ---------------------------------------------------------------------
   ROUND 6 (b96): the dust trail behind the tyres. Pooled, world space,
   typed arrays, and the whole trail fades with the distance from the
   farmer so a 40 m silhouette shot is not a cloud of blobs.
--------------------------------------------------------------------- */
/* ROUND 9 (b140): 40 puffs, a third bigger, a step darker and warmer than
   the wheat they are kicked up in front of, at 0.52 opacity - round 8's 26
   pale puffs at 0.30 were the same hue and value as the golden field and
   read as nothing at speed (the tractor's twin fix, tractor.js DF). */
const CDF = 40;
const cdPos = new Float32Array(CDF * 3);
const cdVel = new Float32Array(CDF * 3);
const cdLife = new Float32Array(CDF);
const cdMax = new Float32Array(CDF);
const cdSize = new Float32Array(CDF);
let cdCur = 0;

function initDust() {
  if (!Combine.dust) return;
  for (let i = 0; i < CDF; i++) { cdLife[i] = 0; cdSize[i] = 1; }
  _cd.position.set(0, -50, 0);
  _cd.scale.setScalar(0);
  _cd.updateMatrix();
  for (let i = 0; i < CDF; i++) Combine.dust.setMatrixAt(i, _cd.matrix);
  Combine.dust.instanceMatrix.needsUpdate = true;
}

function spawnDust(x, y, z, vx, vz, load) {
  let i = -1;
  for (let k = 0; k < CDF; k++) {
    const j = (cdCur + k) % CDF;
    if (cdLife[j] <= 0) { i = j; break; }
  }
  if (i < 0) return;
  cdCur = (i + 1) % CDF;
  cdPos[i * 3] = x; cdPos[i * 3 + 1] = y; cdPos[i * 3 + 2] = z;
  cdVel[i * 3] = vx + (Math.random() - 0.5) * 0.5;
  cdVel[i * 3 + 1] = 0.35 + Math.random() * 0.5 + load * 0.3;
  cdVel[i * 3 + 2] = vz + (Math.random() - 0.5) * 0.5;
  cdMax[i] = cdLife[i] = 0.9 + Math.random() * 0.7;
  cdSize[i] = 0.55 + Math.random() * 0.50 + load * 0.3;
}

function stepDust(dt, dist, cam) {
  const p = Combine.dust;
  if (!p) return;
  let live = 0;
  for (let i = 0; i < CDF; i++) if (cdLife[i] > 0) { live++; break; }
  if (live === 0) {
    if (p.visible) p.visible = false;
    return;
  }
  for (let i = 0; i < CDF; i++) {
    if (cdLife[i] <= 0) continue;
    cdLife[i] -= dt;
    const b = i * 3;
    cdPos[b] += cdVel[b] * dt;
    cdPos[b + 1] += cdVel[b + 1] * dt;
    cdPos[b + 2] += cdVel[b + 2] * dt;
    cdVel[b + 1] *= 1 - dt * 0.9;
    if (cdLife[i] <= 0) _cd.scale.setScalar(0);
    else {
      const age = 1 - cdLife[i] / cdMax[i];
      _cd.scale.setScalar(Math.max(0, cdSize[i] * (0.6 + age * 2.2))
        * camFade(cam, cdPos[b], cdPos[b + 1], cdPos[b + 2]));
    }
    _cd.position.set(cdPos[b], cdPos[b + 1], cdPos[b + 2]);
    _cd.updateMatrix();
    p.setMatrixAt(i, _cd.matrix);
  }
  p.instanceMatrix.needsUpdate = true;
  p.material.opacity = 0.52 * Math.max(0.12, Math.min(1, 1 - dist / 55));
  p.visible = live > 0;
}

/* one wheel's contact patch in world space. Machine space is +X right,
   +Z BACK, so the world point is root + right*mx - forward*mz. */
function wheelWorld(mx, mz, out) {
  const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw);
  out.x = st.x + cy * mx + sy * mz;
  out.z = st.z - sy * mx + cy * mz;
  return out;
}
const _cww = { x: 0, z: 0 };

/* the header: the cutter bar, the guards and the side arms. Rebuilt only
   when the width changes (6 m, or 9 m with Wide Header). */
/* ROUND 19 (M2) - THE HEADER WAS LYING ON THE SOIL. Its lowest edge was the
   cutter teeth at y 0.15 and the guard shoes at 0.08, i.e. resting on the ground
   (DESIGN 36.1: "the HEADER LYING ON THE GROUND at the right as a pile of tan
   planks"; farm-161917-34015-02 "a ladder of planks and black discs resting on
   the soil"). Two causes and one rebuild:
     1. every y in this function was measured from the WHEELS' axle line, not from
        the soil, and the machine's origin IS the soil - so the whole assembly sat
        0.15-0.6 m up only because the numbers happened to be large enough;
     2. there was no platform, no feeder house and no raised deck, so nothing said
        "this hangs off the front of a 3.4 m machine".
   Now `HLIFT` (0.36 m) is the header's own ground clearance, applied ONCE to the
   header group, and `machineProbe` reports `headerLowY` from the built geometry so
   the row is a measurement and not a claim. The teeth's lowest corner lands at
   0.41 m and the deck top at 0.98 m. */
const HLIFT = 0.38;

function buildHeader(group, width) {
  const list = [];
  const half = width * 0.5;
  const cz = -DIM.cutZ;
  /* ROUND 19 (M2): the whole header - deck, bar, teeth, reel and side arms - hangs
     HLIFT above the soil. One write, both call sites (build and syncCaps), and
     `disposeGroup` never touches the group's own transform so it survives a
     header-width change. */
  group.position.y = HLIFT;
  /* the platform and the cutter bar */
  box(list, width, 0.20, 1.10, 0, 0.52, cz + 0.42, 0, 0, 0, GREEN, 100);
  box(list, width, 0.15, 0.22, 0, 0.34, cz, 0, 0, 0, TOOTH, 102);
  box(list, width, 0.09, 0.34, 0, 0.24, cz - 0.08, 0, 0, 0, DARK, 104);
  const n = Math.max(4, Math.round(width / 0.44));
  for (let i = 0; i <= n; i++) {
    const x = -half + (width * i) / n;
    box(list, 0.09, 0.24, 0.40, x, 0.20, cz - 0.12, 0.42, 0, 0, STEEL, 106 + i);
  }
  /* ROUND 5 (b82): cutter TEETH between the guards - a bright serrated
     line on the bar's front edge. From the cab the header used to read as
     a flat band; the teeth and the bright bar edge give it a saw-tooth
     silhouette at 5 m and a glinting line at 40 m. */
  const tn = Math.max(8, Math.round(width / 0.22));
  for (let i = 0; i <= tn; i++) {
    const x = -half + (width * i) / tn;
    box(list, 0.05, 0.15, 0.05, x, 0.15, cz - 0.19, 0.62, 0, 0, TOOTH, 120 + i);
  }
  /* and a cream stripe on the platform's front lip, so the band has a
     value break between the green deck and the steel bar */
  box(list, width, 0.06, 0.07, 0, 0.60, cz - 0.10, 0, 0, 0, CREAM, 160);
  /* ROUND 6 (b96): a cream TOP rail along the header's back edge. At 40 m
     the header was a dark green line on dark soil and the silhouette did
     not say "combine"; the bright rail gives the wide header a hard top
     edge against the field, which is the one thing that reads at that
     distance (the brief: check the header width against the background). */
  box(list, width, 0.07, 0.10, 0, 0.66, cz + 0.94, 0, 0, 0, CREAM, 162);
  box(list, width * 0.985, 0.05, 0.06, 0, 0.72, cz + 0.94, 0, 0, 0, GREEN_D, 164);
  /* the side arms back to the body, and the outer plates */
  for (let sx = -1; sx <= 1; sx += 2) {
    box(list, 0.22, 0.62, 1.50, sx * (half - 0.10), 0.62, cz + 0.86, 0, 0, 0, GREEN_D, 130 + sx);
    box(list, 0.16, 0.90, 0.90, sx * (half - 0.06), 0.66, cz + 0.30, 0, 0, 0, GREEN, 134 + sx);
  }
  box(list, 1.20, 0.30, 0.70, 0, 0.86, cz + 0.86, 0, 0, 0, GREEN_D, 138);
  /* ROUND 19 (M2): the FEEDER HOUSE and the two lift arms. Without them the deck
     floated with nothing behind it, which is why the whole assembly read as "a pile
     of planks on the ground": a raised header is joined to the body by a sloped
     floor and two arms, and those two shapes are what the eye uses to place it in
     the air. The arms reach back and down to the chassis at y 0.30 (below HLIFT,
     so in machine space they land on the body, not on the soil). */
  box(list, width * 0.62, 0.16, 1.30, 0, 0.44, cz + 1.42, -0.30, 0, 0, GREEN_D, 140);
  box(list, width * 0.50, 0.14, 1.10, 0, 0.30, cz + 2.05, -0.22, 0, 0, GREEN, 141);
  for (let sx = -1; sx <= 1; sx += 2) {
    box(list, 0.20, 0.20, 2.10, sx * (half - 0.34), 0.34, cz + 1.60, -0.16, 0, 0, DARK, 143 + sx);
    /* ROUND 21 (A2): the arm's end was a 0.26 x 0.52 x 0.26 steel box standing in the air - the
       "stray blue box". It is now a short brace that meets the arm and a small shoe under it, so
       the arm ends in something a machine has instead of a floating cube. */
    box(list, 0.22, 0.30, 0.34, sx * (half - 0.34), 0.30, cz + 2.46, 0, 0, 0, STEEL, 145 + sx);
    box(list, 0.30, 0.10, 0.22, sx * (half - 0.34), 0.13, cz + 2.50, 0, 0, 0, DARK, 147 + sx);
  }
  const bar = assemble(list, bodyMat(), true);
  bar.name = `combine:header`;
  group.add(bar);

  /* the reel: an axle, SIX bats and an end frame at each end, spun about X */
  const rg = new THREE.Group();
  rg.position.set(0, DIM.reelY, -DIM.reelZ);
  const rl = [];
  const ax = new THREE.CylinderGeometry(0.07, 0.07, width - 0.02, 8, 1);
  ax.rotateZ(Math.PI / 2);
  paint(ax, STEEL, 140);
  rl.push(ax);
  /* ROUND 19 (M2): SIX bats, 0.19 m deep radially and 0.34 m wide along the
     circumference, standing 0.62 m out - the row asks for 5-6 and for a reel that
     TURNS. Seven bats at 0.13 m deep and 0.56 m out (round 7) covered nearly half
     the circle with thin slats, which from the side is a stack of lines and from
     the front a blur; six fat bats with real gaps between them read as a wheel
     with paddles, and the spin is visible frame to frame. The tones still walk
     light-mid-dark around the circle (round 7's reason for the tones stands). */
  const BATS = 6;
  Combine.reelBats = BATS;
  for (let i = 0; i < BATS; i++) {
    const a = (i * Math.PI * 2) / BATS;
    const b = new THREE.BoxGeometry(width - 0.14, 0.19, 0.34);
    b.rotateX(a * 0.34);                       /* a slight paddle pitch */
    b.translate(0, Math.cos(a) * DIM.reelR, Math.sin(a) * DIM.reelR);
    /* ROUND 4 (b70): the bats were CREAM / STRAW, the two brightest albedos
       on the machine. From the cab they sit 1.7 m under the windscreen and
       the moonlit cream filled the bottom quarter of the night view with a
       bright slab. Muted straw now - it still reads as a reel by day. */
    paint(b, i % 3 === 0 ? 0xd8c49a : (i % 3 === 1 ? 0xa8895a : 0x77603a), 142 + i);
    rl.push(b);
    /* a tine strip under each bat: the flexible tines that actually comb the
       crop into the cutter bar. Thin, dark, and they are what makes the reel
       read as farm machinery rather than as a washing drum. */
    const t = new THREE.BoxGeometry(width - 0.20, 0.05, 0.10);
    t.rotateX(a * 0.34);
    t.translate(0, Math.cos(a) * (DIM.reelR + 0.12), Math.sin(a) * (DIM.reelR + 0.12));
    paint(t, 0x5c4c33, 152 + i);
    rl.push(t);
  }
  /* ROUND 19 (M2): the END FRAMES. From the side a reel with no end plate is a
     set of parallel lines; a hub disc with four spokes at each end makes it a
     circle, and the circle is the shape the eye knows as "reel". */
  for (let sx = -1; sx <= 1; sx += 2) {
    const ex = sx * (width * 0.5 - 0.10);
    const hub = new THREE.CylinderGeometry(0.20, 0.20, 0.07, 10, 1);
    hub.rotateZ(Math.PI / 2);
    hub.translate(ex, 0, 0);
    paint(hub, DARK, 156 + sx);
    rl.push(hub);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.4;
      const s = new THREE.BoxGeometry(0.05, DIM.reelR * 1.72, 0.09);
      s.rotateX(a);
      s.translate(ex, 0, 0);
      paint(s, STEEL, 158 + i + (sx > 0 ? 4 : 0));
      rl.push(s);
    }
  }
  /* the reel bats are thin and spin: no shadow map for them, they cost a
     draw call every frame in a frame that is near the 200 cap */
  const reelMesh = assemble(rl, bodyMat(), false);
  reelMesh.name = `combine:reel`;
  rg.add(reelMesh);
  group.add(rg);
  return rg;
}

/* the golden fill inside the tank: a box whose origin is at the bottom,
   so scaling Y makes the grain rise instead of growing from the middle */
function buildTankFill() {
  const list = [];
  box(list, 2.10, DIM.tankH * 0.92, 2.06, 0, DIM.tankH * 0.46, 0, 0, 0, 0, GOLD, 160);
  box(list, 1.70, DIM.tankH * 0.30, 1.60, 0.10, DIM.tankH * 0.86, -0.10, 0, 0, 0, GOLD_L, 162);
  const m = assemble(list, bodyMat(), false);
  m.name = `combine:tankfill`;
  m.position.set(0, DIM.tankY + 0.04, DIM.tankZ);
  m.scale.set(1, 0.02, 1);
  m.visible = false;
  return m;
}

/* the unloading auger: a tube on a pivot at the top right of the tank.
   Folded it lies along the machine; swinging it out puts the spout over
   the trailer. The tip is an empty the pour particles are spawned from. */
function buildArm() {
  const g = new THREE.Group();
  g.position.set(DIM.armX, DIM.armY, DIM.armZ);
  const list = [];
  box(list, 0.34, 0.34, DIM.armLen, 0, 0, -DIM.armLen * 0.5, 0, 0, 0, STEEL, 170);
  box(list, 0.44, 0.16, 0.30, 0, -0.20, -DIM.armLen + 0.10, 0, 0, 0, DARK, 172);
  box(list, 0.20, 0.44, 0.20, 0, 0.10, -0.20, 0, 0, 0, RED_D, 174);
  const tube = assemble(list, bodyMat(), true);
  tube.name = `combine:auger`;
  g.add(tube);
  const tip = new THREE.Object3D();
  tip.position.set(0, -0.26, -DIM.armLen + 0.06);
  g.add(tip);
  Combine.armTip = tip;
  return g;
}

/* ---------------------------------------------------------------------
   build everything, once
--------------------------------------------------------------------- */
export function build(scene) {
  if (Combine.built) return Combine.root;
  const root = new THREE.Group();
  root.name = `combine`;

  const body = new THREE.Group();
  body.name = `combineBody`;
  root.add(body);
  Combine.body = body;

  /* ROUND 19 (contract 36.4 #3): buildShell returns FOUR named meshes -
     `combine:body`, `combine:cab`, `combine:tank`, `combine:chute`. */
  const shellParts = buildShell();
  for (let i = 0; i < shellParts.length; i++) body.add(shellParts[i]);
  body.add(buildGlass());
  /* the cab interior: its own mesh, its own (emissive) material, no shadow
     casting - it is inside the cab and the cab roof already shadows it.
     ROUND 21 (A2): it was the one `(anon)` part `machineProbe('combine')` listed - 156 tris at
     x 4.61-6.96 / y 1.66-3.54 / z 17.03-19.54, i.e. the cab's own inner shell. Row A2 asks for no
     unnamed part, so it is named now. */
  const inner = assemble(INNER, innerMat(), false);
  inner.name = `combine:inner`;
  body.add(inner);

  Combine.wheels.length = 0;
  const spots = [
    [DIM.frontZ, DIM.frontR, DIM.frontX, 0.46],
    [DIM.rearZ, DIM.rearR, DIM.rearX, 0.38],
  ];
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    const m = axleMesh(s[0], s[1], s[2], s[3]);
    body.add(m);
    Combine.wheels.push({ mesh: m, r: s[1] });
  }

  Combine.headerG = new THREE.Group();
  Combine.headerG.name = `combineHeaderG`;
  body.add(Combine.headerG);
  Combine.reel = buildHeader(Combine.headerG, 6);
  Combine.header = 6;

  Combine.tankFill = buildTankFill();
  body.add(Combine.tankFill);

  /* the grain level in the side gauge (b69): a box whose origin is at the
     bottom, so scaling Y makes the level rise instead of growing from the
     middle. One mesh, one uniform, and it reads at 20 m. */
  const gg = new THREE.BoxGeometry(0.06, 1.12, 0.18);
  gg.translate(0, 0.56, 0);
  const gaugeMat = new THREE.MeshLambertMaterial({ color: GOLD_L });
  /* ROUND 7 (c76): one bar per flank, so the fill level reads from either
     side of the machine. Two meshes, two draw calls, and the tank's load is
     visible on the outside from every angle the player walks around. */
  Combine.gauges = [];
  for (let sx = -1; sx <= 1; sx += 2) {
    const gauge = new THREE.Mesh(gg, gaugeMat);
    gauge.name = sx > 0 ? 'combine:gauge' : 'combine:gaugeL';
    gauge.position.set(sx * 1.50, DIM.tankY + 0.04, DIM.tankZ + 0.66);
    gauge.scale.y = 0.02;
    gauge.visible = false;
    body.add(gauge);
    Combine.gauges.push(gauge);
  }
  Combine.gauge = Combine.gauges[1];

  Combine.arm = buildArm();
  body.add(Combine.arm);

  /* one light bar across the cab roof front: the cab lamp and the work
     light glow merged into a single mesh (round 3: two meshes cost two
     draw calls in a frame that is already near the 200 cap). Round 4 put
     it in front of the dark housing built into the shell, so the bar has
     a body by day and a lit face at night. */
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.14, 0.07), glowMat());
  lamp.position.set(0, 3.52, DIM.cabZ - 1.30);
  lamp.visible = false;
  body.add(lamp);
  Combine.cabGlow = lamp;
  /* the cab lamp hangs from the roof behind the driver's head. Round 3 put
     it 0.3 m from the eye (white cab), round 4 found the second half of the
     bug: with `distance: 10` it also reached the cream reel bats 2.8 m in
     front of the windscreen and lit them to 88 % of full white, which is
     the bright slab across the bottom of the night cab view. The range is
     now 2.4 m - the seat, the dash and the driver's shoulders, and nothing
     outside the glass. */
  const cl = new THREE.PointLight(0xffd9a0, 0, 2.6, 1.3);
  cl.position.set(0, 3.10, DIM.cabZ + 0.26);
  cl.visible = false;
  body.add(cl);
  Combine.cabLight = cl;

  /* the roof work light. ROUND 4 (b70): this was a PointLight, and a point
     light 2.5 m above the cream reel bats blows them into a white wall
     across the bottom of the cab view at night. It is a SpotLight now,
     aimed at the ground 13 m ahead with a 31 degree cone, so it lights the
     strip the machine is about to cut and leaves the reel and the header
     outside the beam. */
  const wl = new THREE.SpotLight(0xffe0b0, 0, 34, 0.55, 0.5, 1.2);
  wl.position.set(0, 3.64, DIM.cabZ - 1.55);
  wl.visible = false;
  body.add(wl);
  wl.target.position.set(0, 0, DIM.cabZ - 13);
  body.add(wl.target);
  Combine.workLight = wl;

  /* ---- the exhaust puffs (round 5, b82): one pooled InstancedMesh off
     the stack - a slow idling drift that loads up under cut, warm grey,
     growing and dissipating. It hangs off ROOT, not the body: the spawn
     positions are world space and the body carries the yaw, so a child of
     the body would double the transform and throw the puffs across the
     field (the tractor's puffs do exactly that - see NOTES-farmer). */
  /* ROUND 20 (row A1 / n1): the same fault as the tractor's stack, measured the same way -
     `DBG.blobProbe('exhaust', ...)` hides `exhaust` AND `combineExhaust` together and the 112 px
     pale blob over the cab went with them. Warm grey at 0.13 instead of cream at 0.34, and a third
     of the size, so the plume is a wisp and not a box. */
  const pm = new THREE.MeshLambertMaterial({
    color: 0xb6aca0, transparent: true, opacity: 0.13, depthWrite: false,
  });
  const puffs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.22, 0.22), pm, CPF);
  puffs.name = `combineExhaust`;
  puffs.frustumCulled = false;
  puffs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  puffs.visible = false;
  root.add(puffs);
  Combine.puffs = puffs;
  initPuffs();

  /* both pools live in world space, off the root: the straw is dropped at
     a world position and must not spin with the machine */
  Combine.straw = makePool(72, 0.34, 0.07, 0.16, STRAW, `combineStraw`);
  root.add(Combine.straw.mesh);
  Combine.pour = makePool(150, 0.11, 0.11, 0.11, GOLD_L, `combinePour`);
  root.add(Combine.pour.mesh);

  /* ROUND 6 (b96): the dust trail behind the tyres. Same reasoning as the
     puffs - world space, off root, pooled, no allocation. */
  const dmat = new THREE.MeshLambertMaterial({
    color: 0x9a7a4e, transparent: true, opacity: 0.30, depthWrite: false,
  });
  const dust = new THREE.InstancedMesh(new THREE.BoxGeometry(0.40, 0.30, 0.40), dmat, CDF);
  dust.name = `combineDust`;
  dust.frustumCulled = false;
  dust.castShadow = false;
  dust.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dust.visible = false;
  root.add(dust);
  Combine.dust = dust;
  initDust();

  root.visible = false;
  Combine.root = root;
  Combine.built = true;
  if (scene) scene.add(root);
  return root;
}

/* ---------------------------------------------------------------------
   pooled particles. One InstancedMesh each, typed arrays, no allocation
   per frame: the straw the chute drops and the golden stream that pours.
--------------------------------------------------------------------- */
const _d = new THREE.Object3D();
const _tip = new THREE.Vector3();

function makePool(n, w, h, d, hex, name) {
  const g = new THREE.BoxGeometry(w, h, d);
  paint(g, hex, 210);
  const mesh = new THREE.InstancedMesh(g, lambert(true), n);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.visible = false;
  _d.position.set(0, 0, 0);
  _d.rotation.set(0, 0, 0);
  _d.scale.setScalar(0);
  _d.updateMatrix();
  for (let i = 0; i < n; i++) mesh.setMatrixAt(i, _d.matrix);
  mesh.instanceMatrix.needsUpdate = true;
  return {
    mesh: mesh, n: n, cur: 0, live: 0,
    /* ROUND 12 (b142, task 3/4a): `dirty` says "something was spawned since
       the last step". It replaces the dead-pool early-out below, which is the
       reason the straw row and the golden pour have never been drawn once. */
    dirty: false,
    pos: new Float32Array(n * 3),
    vel: new Float32Array(n * 3),
    life: new Float32Array(n),
    gy: new Float32Array(n),
    rest: new Uint8Array(n),
    size: new Float32Array(n),
    spin: new Float32Array(n),
  };
}

/* take the next free slot, or the oldest one */
function slot(p) {
  p.dirty = true;
  for (let k = 0; k < p.n; k++) {
    const j = (p.cur + k) % p.n;
    if (p.life[j] <= 0) { p.cur = (j + 1) % p.n; return j; }
  }
  const j = p.cur;
  p.cur = (j + 1) % p.n;
  return j;
}

/* integrate one pool. `rest` makes a bit settle on the ground it was
   spawned over and then shrink away (the straw the chute drops); without
   it the bit dies on its life (the golden pour).

   ROUND 12 (b142). The early-out used to read `if (p.live === 0 &&
   !p.mesh.visible) return;`. Both pools are born that way (makePool sets
   live 0 and the mesh invisible), so the FIRST bit ever spawned was never
   integrated: p.live stayed 0, the mesh stayed invisible, the early-out kept
   firing and the pool was dead for the whole session. Proved live at `#all`
   with the combine cutting ripe wheat - S.machines.combine.tank 122 after a
   2.5 s pass, Combine.straw 36 bits alive, Combine.straw.live 0,
   Combine.straw.mesh.visible false. That is why the straw row at the back and
   the golden pour had never once been on screen, and why round 11 could only
   "probe the pool's positions" instead of seeing it. `dirty` is set by slot()
   on every spawn, so a pool wakes up on its first bit and goes back to sleep
   when its last one dies - the same cost as before when idle. */
function stepPool(p, dt, rest) {
  if (!p.mesh.visible && !p.dirty) return;
  p.dirty = false;
  let live = 0;
  for (let i = 0; i < p.n; i++) {
    if (p.life[i] <= 0) continue;
    p.life[i] -= dt;
    const b = i * 3;
    if (p.life[i] > 0 && !p.rest[i]) {
      p.vel[b + 1] -= 9.8 * dt;
      p.pos[b] += p.vel[b] * dt;
      p.pos[b + 1] += p.vel[b + 1] * dt;
      p.pos[b + 2] += p.vel[b + 2] * dt;
      if (rest && p.pos[b + 1] <= p.gy[i]) {
        p.pos[b + 1] = p.gy[i];
        p.rest[i] = 1;
      }
    }
    if (p.life[i] <= 0) {
      _d.scale.setScalar(0);
    } else {
      live++;
      let s = p.size[i];
      /* settled straw fades over the last 1.2 s of its life */
      if (p.rest[i]) s *= Math.min(1, p.life[i] / 1.2);
      _d.position.set(p.pos[b], p.pos[b + 1], p.pos[b + 2]);
      _d.rotation.set(0, p.spin[i], 0);
      _d.scale.setScalar(s);
    }
    _d.updateMatrix();
    p.mesh.setMatrixAt(i, _d.matrix);
  }
  p.live = live;
  p.mesh.instanceMatrix.needsUpdate = true;
  p.mesh.visible = live > 0;
}

function clearPool(p) {
  for (let i = 0; i < p.n; i++) {
    p.life[i] = 0; p.rest[i] = 0;
    p.vel[i * 3] = 0; p.vel[i * 3 + 1] = 0; p.vel[i * 3 + 2] = 0;
  }
  p.live = 0;
  p.dirty = false;
  _d.scale.setScalar(0);
  _d.rotation.set(0, 0, 0);
  _d.updateMatrix();
  for (let i = 0; i < p.n; i++) p.mesh.setMatrixAt(i, _d.matrix);
  p.mesh.instanceMatrix.needsUpdate = true;
  p.mesh.visible = false;
}

/* ---------------------------------------------------------------------
   caps and upgrades. data.js carries `header` (6, 9 with Wide Header)
   and `tankCap` (18 000, 30 000 with Bigger Tank) and State.buy() writes
   both onto a machine that already exists, so the state is the source.
   The S.owns fallback only fires while the field is still missing (a
   save from round 2, or DBG.spawnCombine).
--------------------------------------------------------------------- */
function disposeGroup(g) {
  g.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  while (g.children.length) g.remove(g.children[0]);
}

function syncCaps(m) {
  let want = (typeof m.header === `number` && m.header > 0) ? m.header : 0;
  if (!want) want = 6;
  if (want !== Combine.header) {
    disposeGroup(Combine.headerG);
    Combine.reel = buildHeader(Combine.headerG, want);
    Combine.header = want;
  }
  /* hud reads m.cutter for the machine card, so tell it the truth both
     ways - the combine's working width is its header */
  m.header = Combine.header;
  m.cutter = Combine.header;
  if (typeof m.tankCap !== `number` || !m.tankCap) m.tankCap = 18000;
  if (typeof m.trailer !== `number`) m.trailer = 0;
  if (typeof m.trailerCap !== `number` || !m.trailerCap) m.trailerCap = 6000;
  if (typeof m.speedMul !== `number` || !m.speedMul) m.speedMul = 1;
  if (typeof m.mode !== `string`) m.mode = `idle`;
}

/* ---------------------------------------------------------------------
   put the machine somewhere
--------------------------------------------------------------------- */
export function place(x, z, yaw) {
  st.x = x; st.z = z; st.y = groundAt(x, z); st.yaw = yaw || 0;
  st.speed = 0;
  st.havePrev = false;
  const m = Deps.S.machines ? Deps.S.machines.combine : null;
  if (m && m.pos) {
    m.pos.x = st.x; m.pos.y = st.y; m.pos.z = st.z;
    m.yaw = st.yaw; m.speed = 0;
  }
}

/* only ever called while the farmer is sitting in the cab: a teleport
   with him on board drags the machine along, a teleport on foot does not
   (DESIGN 21.5 - a machine must never be drawn on top of the player) */
function followPlayer(P) {
  place(P.pos.x, P.pos.z, P.yaw);
}

/* ---------------------------------------------------------------------
   where the grain goes: the farm trailer first, then the barn.

   b60: land publishes `World.barnPoint` {x, z} for exactly this pad, and
   it is read here whenever it exists (it may arrive late - a save loaded
   before land booted, or a hot reload). Until a build has it the round 3
   fallback stays: the average of the `kind: 'barn'` entries of
   World.debugSolids, 7.5 m south for the doors, else (14, -3.5) from
   DESIGN 1.2.
--------------------------------------------------------------------- */
const _spot = new THREE.Vector3();
const _land = new THREE.Vector3();
let barnDone = false;

function barnPad() {
  if (pointInto('barnPoint', _land)) {
    _spot.set(_land.x, groundAt(_land.x, _land.z), _land.z);
    return _spot;
  }
  if (barnDone) return _spot.set(14, groundAt(14, -3.5), -3.5);
  barnDone = true;
  const s = debugSolids();
  let sx = 0, sz = 0, n = 0;
  for (let i = 0; i < s.length; i++) {
    const o = s[i];
    if (o && o.kind === `barn`) { sx += o.x; sz += o.z; n++; }
  }
  if (n) _spot.set(sx / n, 0, sz / n + 7.5);
  else _spot.set(14, 0, -3.5);
  _spot.y = groundAt(_spot.x, _spot.z);
  return _spot;
}

/* the unload spot within 6 m of the machine, or null */
function unloadSpot() {
  const m = Deps.S.machines ? Deps.S.machines.combine : null;
  if (!m || !m.pos) return null;
  const sp = pointOf(`sellPoint`);
  if (sp && sp.pos) {
    const dx = m.pos.x - sp.pos.x, dz = m.pos.z - sp.pos.z;
    if (dx * dx + dz * dz <= 36) return sp.pos;
  }
  const bp = barnPad();
  const dx = m.pos.x - bp.x, dz = m.pos.z - bp.z;
  if (dx * dx + dz * dz <= 36) return bp;
  return null;
}

export function canUnload() {
  const m = Deps.S.machines ? Deps.S.machines.combine : null;
  if (!m || !m.pos) return false;
  if (st.unloadT >= 0) return false;
  if (!(m.tank >= 1)) return false;
  return !!unloadSpot();
}

/* ---------------------------------------------------------------------
   the reused payloads: emitting and mowing every frame must not allocate
--------------------------------------------------------------------- */
const tankMsg = { kind: `combine`, fill: 0, cap: 18000, trailer: 0, trailerCap: 6000 };
const MOW = { yield: false };
const rideObj = { x: 0, y: 0, z: 0, yaw: 0 };

let fullToast = 0;

/* start the unload: the arm swings, then the grain pours and is paid */
function startUnload() {
  const m = Deps.S.machines ? Deps.S.machines.combine : null;
  if (!m || !m.pos) return 0;
  const spot = unloadSpot();
  if (!spot) return 0;
  const n = Math.round(m.tank);
  if (!(n > 0)) return 0;
  st.unloadT = 0;
  st.unloadN = n;
  st.unloadPaid = false;
  st.pourX = spot.x; st.pourY = spot.y + 1.10; st.pourZ = spot.z;
  /* the arm's swing angle that points the spout at that spot (b142). The
     pivot sits at machine-local (armX, armZ); the target is rotated back into
     machine space with R(-yaw) and the arm's folded direction is -Z. */
  {
    const c = Math.cos(st.yaw), s = Math.sin(st.yaw);
    const px = st.x + DIM.armX * c + DIM.armZ * s;
    const pz = st.z - DIM.armX * s + DIM.armZ * c;
    const dx = st.pourX - px, dz = st.pourZ - pz;
    const ux = dx * c - dz * s;
    const uz = dx * s + dz * c;
    let f = Math.atan2(-ux, -uz);
    /* never swing further than 165 degrees: an auger that folds back through
       the tank reads as a bug, and the pour's arc covers the rest */
    if (f > 2.9) f = 2.9; else if (f < -2.9) f = -2.9;
    st.armWant = f;
  }
  st.speed = 0;
  m.mode = `unloading`;
  play(`pour`);
  return n;
}

export function unloadNearby() { return startUnload(); }

/* ---------------------------------------------------------------------
   one frame
--------------------------------------------------------------------- */
let sceneRef = null;

export function init(scene, h) {
  sceneRef = scene || null;
  hooks = h || hooks;
}

export function update(dt, ctx) {
  const S = Deps.S;
  const P = S.player;
  const I = Deps.Input;
  const m = S.machines ? S.machines.combine : null;

  /* no machine: hide it and make sure nobody is still sitting in it */
  if (!m) {
    const r0 = Combine.root;
    if (r0 && r0.visible) r0.visible = false;
    Combine.bound = null;
    Combine.ride = null;
    if (P.inVehicle === `combine`) { P.inVehicle = null; setEngine(0, 0); setReel(0); }
    return;
  }

  /* rebind when the state object is replaced: a new game or a load */
  if (Combine.bound !== m) {
    Combine.bound = m;
    build(sceneRef);
    if (!m.pos || typeof m.pos.x !== `number`) place(24, 2, 0);
    else {
      st.x = m.pos.x; st.z = m.pos.z; st.yaw = m.yaw || 0;
      st.y = groundAt(st.x, st.z); st.speed = 0; st.havePrev = false;
    }
    if (typeof m.tank !== `number`) m.tank = 0;
    if (typeof m.trailer !== `number`) m.trailer = 0;
    syncCaps(m);
    st.lastFill = -1;
    st.unloadT = -1;
    if (Combine.straw) clearPool(Combine.straw);
    if (Combine.pour) clearPool(Combine.pour);
  }
  if (!m.pos) return;
  const root = Combine.root;
  if (!root) return;
  syncCaps(m);

  const riding = P.inVehicle === `combine`;
  const unloading = st.unloadT >= 0;

  /* a parked machine takes its heading from the state, so DBG (or a save)
     can turn it; while it is being driven the state is the one we write */
  if (!riding && typeof m.yaw === `number` && Math.abs(m.yaw - st.yaw) > 1e-6) {
    st.yaw = m.yaw;
    st.havePrev = false;
  }

  /* a teleport with the farmer on board drags the machine along; a
     teleport on foot leaves it exactly where it was (DESIGN 21.5) */
  if (riding && st.px !== null) {
    const dx = P.pos.x - st.px, dz = P.pos.z - st.pz;
    if (dx * dx + dz * dz > 1600) followPlayer(P);
  }
  st.px = P.pos.x; st.pz = P.pos.z;

  /* ---- drive -------------------------------------------------------- */
  let thr = 0;
  let steer = 0;
  let boost = false;
  let brake = false;
  if (riding && !S.paused && !unloading && I) {
    if (I.isDown(`KeyW`) || I.isDown(`ArrowUp`)) thr += 1;
    if (I.isDown(`KeyS`) || I.isDown(`ArrowDown`)) thr -= 1;
    if (I.isDown(`KeyA`) || I.isDown(`ArrowLeft`)) steer += 1;
    if (I.isDown(`KeyD`) || I.isDown(`ArrowRight`)) steer -= 1;
    boost = !!(I.isDown(`ShiftLeft`) || I.isDown(`ShiftRight`));
    brake = !!I.isDown(`Space`);
    /* the mouse is the free look of the cab camera while you drive */
    const mm = I.consumeMouse ? I.consumeMouse() : null;
    st.mdx = mm ? (mm.dx || 0) : 0;
    st.mdy = mm ? (mm.dy || 0) : 0;
  } else {
    st.mdx = 0; st.mdy = 0;
  }
  st.throttle = thr;
  Combine.mdx = st.mdx; Combine.mdy = st.mdy;

  const mul = m.speedMul || 1;
  const maxF = 5.4 * mul * (boost ? 1.3 : 1);
  const maxR = 2.1 * mul;
  const target = unloading ? 0 : (thr > 0 ? maxF : (thr < 0 ? -maxR : 0));
  st.speed += (target - st.speed) * (1 - Math.exp(-dt * (thr !== 0 ? 2.2 : 3.4)));
  if (brake || unloading) {
    st.speed *= Math.exp(-dt * 7);
    if (Math.abs(st.speed) < 0.05) st.speed = 0;
  }
  if (thr === 0 && Math.abs(st.speed) < 0.015) st.speed = 0;

  /* steering: 1.25 rad/s, and only while the wheels are turning */
  const sf = Math.min(1, Math.abs(st.speed) / 1.2);
  const dir = st.speed >= 0 ? 1 : -1;
  st.yaw += steer * 1.25 * sf * dir * dt;
  if (st.yaw > Math.PI) st.yaw -= Math.PI * 2;
  else if (st.yaw < -Math.PI) st.yaw += Math.PI * 2;

  const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
  if (st.speed !== 0) {
    m.pos.x += fx * st.speed * dt;
    m.pos.z += fz * st.speed * dt;
    collide(m.pos, MACHINE_R * COMBINE_W);
    const r2 = m.pos.x * m.pos.x + m.pos.z * m.pos.z;
    if (r2 > 850 * 850) {
      const r = Math.sqrt(r2);
      m.pos.x *= 850 / r; m.pos.z *= 850 / r;
    }
  }
  m.pos.y = groundAt(m.pos.x, m.pos.z);
  st.x = m.pos.x; st.z = m.pos.z; st.y = m.pos.y;
  m.yaw = st.yaw;
  m.speed = st.speed;

  /* ---- the body, the wheels, the reel ------------------------------- */
  root.visible = true;
  Combine.body.position.set(st.x, st.y, st.z);
  Combine.body.rotation.y = st.yaw;
  st.wheel += (st.speed * dt) / DIM.rearR;
  for (let i = 0; i < Combine.wheels.length; i++) {
    const w = Combine.wheels[i];
    w.mesh.rotation.x = st.wheel * (DIM.rearR / w.r);
  }
  const cutting = riding && !unloading && Math.abs(st.speed) > 0.05;
  /* ROUND 19 (M2): the reel STOPPED AT REST. It used to creep at 0.10 rad/s with
     the machine parked, so `reelRpm` could never be 0 and a parked combine had a
     slowly turning wheel in front of it - the one motion that says "this is a
     machine at work" while nothing is being cut. It also spun too slowly to read
     while cutting (1.15 rad/s is 11 rpm, a fifth of a turn a second). Now:
     cutting 2.6 + speed*0.9 rad/s (25-40 rpm, three degrees a frame at 60 fps -
     visible, not a blur), idling in the seat 0.35, parked 0. */
  const reelRate = cutting ? 2.6 + Math.abs(st.speed) * 0.9 : (riding ? 0.35 : 0);
  st.reel += dt * reelRate;
  Combine.reelRpm = +(reelRate * 60 / (Math.PI * 2)).toFixed(1);
  if (Combine.reel) Combine.reel.rotation.x = st.reel;

  /* ---- the cutter: one mowSegment along the front edge, every frame - */
  let cut = 0;
  if (cutting) {
    const edgeX = st.x + fx * DIM.cutZ;
    const edgeZ = st.z + fz * DIM.cutZ;
    if (!st.havePrev) { st.prevX = edgeX; st.prevZ = edgeZ; st.havePrev = true; }
    const moved = Math.abs(edgeX - st.prevX) + Math.abs(edgeZ - st.prevZ);
    if (moved > 0.004) {
      cut = mowSegment(st.prevX, st.prevZ, edgeX, edgeZ, Combine.header, MOW);
      st.prevX = edgeX; st.prevZ = edgeZ;
    }
    st.tank = m.tank;
    st.tankCap = m.tankCap;
    if (cut > 0) {
      /* one clump is one unit of grain, the same as a hand cut pile */
      m.tank += cut;
      if (m.tank >= m.tankCap) {
        m.tank = m.tankCap;
        fullToast -= dt;
        if (fullToast <= 0) {
          fullToast = 45;
          play(`error`);
          emit(`toast`, {
            title: `Grain tank full`,
            text: `Park by the farm trailer or the barn and press E`,
            kind: `warn`,
          });
        }
      }
      /* the straw chute drops a row behind the machine */
      st.strawT -= dt;
      if (st.strawT <= 0 && Combine.straw) {
        st.strawT = 0.055;
        dropStraw(fx, fz);
      }
      /* ROUND 7 (b122): and a spray off the cutter bar itself - chaff thrown
         up and back off the bar's two ends while it cuts. Same pool as the
         chute straw, so it costs no extra draw call. */
      st.chaffT -= dt;
      if (st.chaffT <= 0 && Combine.straw) {
        st.chaffT = 0.06;
        sprayChaff(fx, fz);
      }
    }
  } else {
    st.havePrev = false;
  }

  /* ---- the exhaust: a slow idling drift, loading up under cut -------- */
  st.puffT -= dt;
  if (st.puffT <= 0 && riding) {
    /* ROUND 8 (b122): the plume thickens with speed as well as under cut */
    const spd = Math.min(1, Math.abs(st.speed) / 6);
    st.puffT = (cutting ? 0.16 : 0.55) / (1 + spd * 1.1);
    const cy = Math.cos(st.yaw);
    const sy = Math.sin(st.yaw);
    /* the stack tip, in world space: body-local (-1.06, 3.62, -0.62).
       ROUND 7 (b122): the plume leans with the direction of travel - the
       relative wind at 3 m/s pushes it back along the path - on top of the
       world wind, so a plume seen from the side reads as a leaning cone. */
    const wX = (Deps.S.wind ? Deps.S.wind.x : 0) - fx * st.speed * 0.20;
    const wZ = (Deps.S.wind ? Deps.S.wind.z : 0) - fz * st.speed * 0.20;
    spawnPuff(st.x - 1.06 * cy - 0.62 * sy, st.y + 3.62,
      st.z + 1.06 * sy - 0.62 * cy, wX, wZ, (cutting ? 1 : 0.2) + spd * 0.7);
  }
  updatePuffs(dt, riding, ctx && ctx.cam);

  /* ROUND 6 (b96): the dust trail behind the tyres, twice as thick under
     cut, fading with the distance from the farmer. */
  st.dustT -= dt;
  if (st.dustT <= 0 && Math.abs(st.speed) > 0.5) {
    st.dustT = cutting ? 0.042 : 0.085;
    const load = Math.min(1, Math.abs(st.speed) / 5) * (cutting ? 1 : 0.6);
    const back = -st.speed * 0.16;
    for (let s = -1; s <= 1; s += 2) {
      wheelWorld(s * DIM.rearX, DIM.rearZ + 0.3, _cww);
      spawnDust(_cww.x, st.y + 0.16, _cww.z, fx * back, fz * back, load);
    }
  }
  const cDist = Math.sqrt((st.x - P.pos.x) * (st.x - P.pos.x) + (st.z - P.pos.z) * (st.z - P.pos.z));
  stepDust(dt, cDist);

  /* PROMPT 5: machines push through crops and animals move out of their
     way - so the animals are pushed whenever the machine ROLLS, cutting
     or not, and nothing is ever cut (life owns dodge) */
  if (Math.abs(st.speed) > 0.05 && S.quality !== `low`) dodge(st.x, st.z, 4.5);

  /* ---- the unloading arm and the golden stream ---------------------- */
  if (unloading) {
    st.unloadT += dt;
    const t = st.unloadT;
    let a = 0;
    if (t < 1.2) {
      const u = t / 1.2;
      a = u * u * (3 - 2 * u);                    /* swing out */
    } else if (t < 2.7) {
      a = 1;
      if (!st.unloadPaid) {
        st.unloadPaid = true;
        sellGrain(st.unloadN);
        play(`coin`);
      }
      /* the tank empties over the pour */
      m.tank = Math.max(0, st.unloadN * (1 - (t - 1.2) / 1.5));
      st.pourT -= dt;
      while (st.pourT <= 0 && Combine.pour) {
        st.pourT += 0.016;
        pourBit();
      }
    } else if (t < 3.5) {
      a = 1 - (t - 2.7) / 0.8;                    /* swing back */
      m.tank = 0;
    } else {
      st.unloadT = -1;
      st.unloadN = 0;
      m.tank = 0;
      a = 0;
    }
    st.armA = a;
    /* ROUND 12 (b142): the auger swings TOWARD the trailer it is unloading
       into, not always into the same rear-right corner. Round 11's fixed
       -2.55 rad put the spout 4.3 m behind and to the right of the machine no
       matter which way it was parked, so a combine facing the farm trailer
       poured away from it and the grain had to arc 9 m back across the yard.
       The angle below is solved once in startUnload(): the arm's own direction
       in machine space is (-sin f, -cos f), the trailer is rotated into machine
       space, and f = atan2(-ux, -uz) points the spout at it. The pour's own
       ballistic solve absorbs whatever distance is left, so the stream leaves
       the spout aimed at the bed and lands in it. */
    Combine.arm.rotation.y = st.armWant * a;
  } else if (st.armA !== 0) {
    st.armA = 0;
    Combine.arm.rotation.y = 0;
  }

  /* ---- the tank fill, the lights ------------------------------------ */
  const fill = m.tankCap > 0 ? m.tank / m.tankCap : 0;
  if (Combine.tankFill) {
    Combine.tankFill.visible = fill > 0.004;
    Combine.tankFill.scale.y = 0.02 + fill * 0.98;
  }
  /* the side gauges say the same thing to anyone standing next to either
     flank (round 7, c76: one bar per side) */
  if (Combine.gauges) {
    for (let i = 0; i < Combine.gauges.length; i++) {
      Combine.gauges[i].visible = fill > 0.004;
      Combine.gauges[i].scale.y = 0.02 + fill * 0.98;
    }
  }
  const night = S.t > 0.74 || S.t < 0.26;
  const hi = S.quality !== `low`;
  if (Combine.cabLight) {
    /* round 4 (b70): only while somebody is actually in the seat. A cab
       lamp that burns with the machine parked turns the whole cab into a
       glowing orange box seen from outside, and it is 0.5 m from the dash
       and the seat, so any intensity that reads inside blows them out. */
    const lit = hi && riding && (night || S.t > 0.66 || S.t < 0.30);
    Combine.cabLight.visible = lit;
    /* ROUND 9 (b139): the roof is 0.24 m higher and the lamp follows it, so
       the falloff to the dash is longer; at night it climbs so the cab
       interior is lit and the view out is not a black box with a window. */
    Combine.cabLight.intensity = lit ? (night ? 4.4 : 3.0) : 0;
  }
  if (Combine.workLight) {
    const wl = hi && (night || S.t > 0.68 || S.t < 0.29);
    Combine.workLight.visible = wl;
    Combine.workLight.intensity = wl ? 18 : 0;
  }
  /* the merged light bar shows whenever either lamp is live */
  if (Combine.cabGlow) {
    Combine.cabGlow.visible = night || riding || S.t > 0.68 || S.t < 0.29;
  }

  stepPool(Combine.straw, dt, true);
  /* ROUND 12 (b142): rest = true for the pour too - the golden stream has to
     stop IN the bed, not fly through it (pourBit's comment) */
  stepPool(Combine.pour, dt, true);

  /* ---- the engine note and the reel thrum --------------------------- */
  const rev = Math.min(1, Math.abs(st.speed) / (maxF || 1));
  const wantRpm = riding ? Math.max(0.26, rev * (boost ? 1 : 0.88)) : 0;
  st.rpm += (wantRpm - st.rpm) * (1 - Math.exp(-dt * 6));
  if (riding) {
    const load = Math.min(1, (thr !== 0 ? 0.55 : 0.14) + (cutting ? 0.38 : 0)
      + (brake ? 0.2 : 0) + (unloading ? 0.2 : 0));
    setEngine(st.rpm, load);
    const rl = cutting ? 0.55 + rev * 0.45 : (unloading ? 0.3 : 0.16);
    if (Math.abs(rl - st.reelLvl) > 0.03) { st.reelLvl = rl; setReel(rl); }
  } else if (st.reelLvl !== 0) {
    st.reelLvl = 0;
    setReel(0);
  }

  /* ---- the mode and the state the HUD and the minimap read ---------- */
  if (!unloading) {
    m.mode = riding ? (Math.abs(st.speed) > 0.05 ? `driving` : `idle`) : `parked`;
  }
  st.tankT -= dt;
  const rf = Math.round(m.tank);
  if (st.tankT <= 0 && rf !== st.lastFill) {
    st.tankT = 0.25;
    st.lastFill = rf;
    tankMsg.fill = m.tank;
    tankMsg.cap = m.tankCap;
    tankMsg.trailer = m.trailer;
    tankMsg.trailerCap = m.trailerCap;
    emit(`machine:tank`, tankMsg);
  }

  /* ---- where the farmer sits, and the E pill ------------------------ */
  const seat = Combine.seat;
  const rx = st.x + seat.x * Math.cos(st.yaw) + seat.z * Math.sin(st.yaw);
  const rz = st.z - seat.x * Math.sin(st.yaw) + seat.z * Math.cos(st.yaw);
  Combine.enterPos.set(st.x, st.y + 1.35, st.z);
  if (riding) {
    /* ROUND 9 (b139): the feet at st.y + 1.20 put the hips on the 1.95 seat
       cushion and the hat at 3.21 under the new 3.44 roof (round 8 stood him
       at 1.66 and his head went through the roof). */
    rideObj.x = rx; rideObj.y = st.y + 1.20; rideObj.z = rz; rideObj.yaw = st.yaw;
    Combine.ride = rideObj;
    /* the eye sits in the seat, level with the top of the windscreen */
    P.pos.set(rx, st.y + Combine.camSeat.y, rz);
    P.yaw = st.yaw;
    P.speed = Math.abs(st.speed);
    P.onGround = true;
    P.gathering = false;
    P.swinging = 0;
  } else {
    Combine.ride = null;
  }
}

/* the mouth of the straw chute, in world space, dropping a bit of chaff
   that settles into a row on the ground behind the machine */
function dropStraw(fx, fz) {
  const p = Combine.straw;
  const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw);
  const lx = (Math.random() - 0.5) * 0.7;
  const lz = DIM.chuteZ + 0.45 + Math.random() * 0.3;
  const wx = st.x + lx * cy + lz * sy;
  const wz = st.z - lx * sy + lz * cy;
  const i = slot(p);
  const b = i * 3;
  p.pos[b] = wx;
  p.pos[b + 1] = st.y + DIM.chuteY - 0.10;
  p.pos[b + 2] = wz;
  const back = 1.1 + Math.abs(st.speed) * 0.40;
  p.vel[b] = sy * back + (Math.random() - 0.5) * 0.7;
  p.vel[b + 1] = 0.35 + Math.random() * 0.55;
  p.vel[b + 2] = cy * back + (Math.random() - 0.5) * 0.7;
  p.gy[i] = groundAt(wx, wz) + 0.04;
  p.rest[i] = 0;
  p.life[i] = 4.2 + Math.random() * 1.6;
  p.size[i] = 0.75 + Math.random() * 0.7;
  p.spin[i] = Math.random() * Math.PI;
}

/* ROUND 7 (b122): chaff off the cutter bar. Two bits per call, one at each
   end of the bar, thrown up and BACK along the path so the spray reads as
   being flung by the reel. Same pool as the chute straw (no draw call). */
function sprayChaff(fx, fz) {
  const p = Combine.straw;
  if (!p) return;
  const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw);
  const half = Math.max(0.6, Combine.header * 0.5 - 0.25);
  const back = 0.9 + Math.abs(st.speed) * 0.35;
  for (let s = -1; s <= 1; s += 2) {
    const lx = s * half;
    const lz = -DIM.cutZ + 0.15;
    const wx = st.x + cy * lx + sy * lz;
    const wz = st.z - sy * lx + cy * lz;
    const i = slot(p);
    const b = i * 3;
    p.pos[b] = wx;
    p.pos[b + 1] = st.y + 0.42;
    p.pos[b + 2] = wz;
    p.vel[b] = -fx * back + (Math.random() - 0.5) * 0.9;
    p.vel[b + 1] = 1.1 + Math.random() * 0.8;
    p.vel[b + 2] = -fz * back + (Math.random() - 0.5) * 0.9;
    p.gy[i] = groundAt(wx, wz) + 0.04;
    p.rest[i] = 0;
    p.life[i] = 1.5 + Math.random() * 1.1;
    p.size[i] = 0.45 + Math.random() * 0.45;
    p.spin[i] = Math.random() * Math.PI;
  }
}

/* one bit of the golden stream: a ballistic arc from the auger spout to
   the trailer (or the barn floor), worked out once at spawn

   ROUND 12 (b142, task 4a) - the "resting cluster a metre east of the bed"
   that round 11 filed, found. The solve DOES land a bit exactly on the target
   at t = T; what round 11 saw was the 0.16 s of life left after that. `rest`
   was false for this pool, so stepPool never clamped a bit to the ground and
   it kept travelling horizontally for the whole 0.16 s at the throw speed -
   1.6 to 2.1 m PAST the trailer, in the direction the machine happened to be
   parked. Three changes:
     1. the bit now RESTS (stepPool is called with rest = true) on a floor
        0.12 m under the aim point, so the stream stops in the bed and builds a
        mound instead of flying through the trailer's far wall;
     2. the aim point gets a +-0.45 / +-0.35 m jitter, so the mound is a pile
        across the 4.8 x 2.4 m bed and not one spike at its centre;
     3. the horizontal speed is solved against the time the bit actually takes
        to REACH that floor, not against T - see tStar below.
     Shortening T (round 11's guess) would have made the throw FASTER and the
     overshoot worse; the flight time was never the problem. */
function pourBit() {
  const p = Combine.pour;
  Combine.armTip.getWorldPosition(_tip);
  const i = slot(p);
  const b = i * 3;
  const x0 = _tip.x + (Math.random() - 0.5) * 0.16;
  const y0 = _tip.y + (Math.random() - 0.5) * 0.16;
  const z0 = _tip.z + (Math.random() - 0.5) * 0.16;
  p.pos[b] = x0; p.pos[b + 1] = y0; p.pos[b + 2] = z0;
  const T = 0.42 + Math.random() * 0.14;
  /* the aim: the bed centre with a jitter, so the mound is a pile across the
     4.8 x 2.4 m bed instead of one spike in the middle of it */
  const tx = st.pourX + (Math.random() - 0.5) * 0.90;
  const tz = st.pourZ + (Math.random() - 0.5) * 0.70;
  /* the floor the bit stops on: 0.12 m under the aim point, which is the
     bed's own floor plus the top of the grain already in it */
  const gy = st.pourY - 0.12;
  p.gy[i] = gy;
  const vy = (st.pourY - y0) / T + 4.9 * T;
  /* the time it actually takes to REACH gy. It is a little after T (the bit
     is still moving down when it crosses the aim height), and the horizontal
     speed has to be solved against THAT time or the stream lands long - which
     is the whole of round 11's "a metre east of the bed": 4.9t^2 - vy t +
     (y0 - gy) = 0 gives t*, and v = distance / t* lands it on the mark. */
  const disc = vy * vy + 19.6 * (y0 - gy);
  const tStar = disc > 0 ? (vy + Math.sqrt(disc)) / 9.8 : T;
  p.vel[b] = (tx - x0) / tStar;
  p.vel[b + 1] = vy;
  p.vel[b + 2] = (tz - z0) / tStar;
  p.rest[i] = 0;
  /* long enough that the mound is still standing when the arm swings back */
  p.life[i] = tStar + 2.2;
  p.size[i] = 0.8 + Math.random() * 0.8;
  p.spin[i] = 0;
}

/* ---------------------------------------------------------------------
   getting in and out
--------------------------------------------------------------------- */
export function enter() {
  const S = Deps.S;
  const P = S.player;
  const m = S.machines && S.machines.combine;
  if (!m || P.inVehicle) return false;
  P.inVehicle = `combine`;
  P.pos.set(st.x, st.y + BASE.eye, st.z);
  P.yaw = st.yaw;
  P.pitch = -0.05;
  if (hooks.view) hooks.view(P.viewMachines);
  emit(`machine:enter`, { kind: `combine` });
  play(`chime`, { pitch: 1.5, gain: 0.4 });
  return true;
}

export function exit() {
  const S = Deps.S;
  const P = S.player;
  if (P.inVehicle !== `combine`) return false;
  /* step out on the left, clear of the wheels and the 6 m header */
  const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw);
  const lx = st.x + (-2.9) * cy + 0.9 * sy;
  const lz = st.z - (-2.9) * sy + 0.9 * cy;
  st.speed = 0;
  P.inVehicle = null;
  P.pos.set(lx, groundAt(lx, lz) + BASE.eye, lz);
  P.yaw = st.yaw;
  P.pitch = 0;
  P.onGround = true;
  Combine.ride = null;
  setEngine(0, 0);
  setReel(0);
  st.reelLvl = 0;
  if (hooks.view) hooks.view(P.view);
  emit(`machine:exit`, { kind: `combine` });
  play(`footstep`, { gain: 0.9 });
  return true;
}

export function toggle() {
  return Deps.S.player.inVehicle === `combine` ? exit() : enter();
}

/* ROUND 10 (b141, row G12): the same trick as the tractor's - a machine that
   DBG.spawnCombine() dropped on core's default (24, 2) with an empty tank is
   parked 6 m ahead of the player (the combine is 7.2 m long, so 4 m would put
   its header inside him) facing his way. index.js calls it on the price-0
   `item:bought` event; a real buy, a save and a driven machine are untouched. */
export function aheadOfPlayer() {
  const S = Deps.S;
  const m = S.machines && S.machines.combine;
  const P = S.player;
  if (!m || !m.pos || !P || !P.pos) return false;
  if (Math.abs(m.pos.x - 24) > 1e-6 || Math.abs(m.pos.z - 2) > 1e-6) return false;
  if (m.tank > 0 || m.trailer > 0) return false;
  if (P.inVehicle === `combine`) return false;
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
  place(P.pos.x + fx * 7.0, P.pos.z + fz * 7.0, P.yaw);
  return true;
}

export function setQuality(q) {
  if (q === `low`) {
    if (Combine.cabLight) { Combine.cabLight.visible = false; Combine.cabLight.intensity = 0; }
    if (Combine.workLight) { Combine.workLight.visible = false; Combine.workLight.intensity = 0; }
  }
}

/* the state object carries the module API too, so DBG can drive any of it */
Combine.init = init;
Combine.update = update;
Combine.build = build;
Combine.place = place;
Combine.enter = enter;
Combine.exit = exit;
Combine.toggle = toggle;
Combine.aheadOfPlayer = aheadOfPlayer;
Combine.canUnload = canUnload;
Combine.unloadNearby = unloadNearby;
Combine.setQuality = setQuality;
Combine.state = st;

/* END */
