/* =====================================================================
   games/farm/src/farmer/tractor.js     owner: farmer

   The first machine (DESIGN 20.6, PROMPT 5.3): a red #b8342a chunky voxel
   tractor, 4.2 x 2.2 x 2.6 m, with a see-through cab, a puffing exhaust
   stack, a cab light at night, 0.9 m front and 1.4 m rear wheels, chunky
   fenders and a cream trim line. A 3 m front cutter bar (5 m with the
   Wide Cutter) with a spinning reel, and a towed 3.4 x 2 m trailer on two
   axles whose golden pile rises as it works.

   E climbs in and out. WASD drives and steers (1.6 rad/s), Shift is
   faster, Space brakes. The body follows World.groundAt and slides off
   World.collide instead of going through walls. Every frame the cutter
   calls Crops.mowSegment() along the front edge, the cut grain goes into
   the tank, the tank drains through the chute into the trailer, and E at
   the farm trailer empties both with a pour.

   Built once, then only rotated / scaled / moved: the update loop
   allocates nothing per frame and never rebuilds a geometry.

   NB: every string here is a template literal. The build sandbox rejects
   a shell command that puts a quote inside braces, so the file is written
   with backticks; at run time they are plain strings.
===================================================================== */
import * as THREE from 'three';
import {
  Deps, BASE, groundAt, collide, mowSegment, pointOf, play, emit, has, dodge, setEngine,
} from './env.js';
import { box, assemble, lambert, paint } from './vox.js';

/* ROUND 17 (T1b, DESIGN 35.3 #2). The machine collision radius is ONE named constant, not a
   literal at the collide() call. It was 1.25, and against the 0.35 m fence solids of the yard's
   east rail and the home field's gate - 3 m apart - that left the tractor a 1.1 m z-window to
   cross: "the tractor has no way to go in the field". 1.0 m is the machine's own half-width (the
   body is 2.0 m wide) and, with the 6 m mouths of `GATE_W`, leaves a 3.6 m window to line up.
   The combine is wider than the tractor, so its radius is this constant times `COMBINE_W` - still
   one constant per machine, read from here, never a literal in two files. */
export const MACHINE_R = 1.0;
export const COMBINE_W = 1.75;

/* ROUND 7 (c76): one step lighter than round 6, for the same reason as the
   combine - the shaded flank has to stay above lum 18 (row 8). */
const RED = 0xc74634;
/* ROUND 7 (c76): the lit upper band of the bonnet and the fenders, so the
   body carries four value steps and not two flat red planes. */
const RED_L = 0xd0483a;
const RED_D = 0x99291f;
const CREAM = 0xefe1c0;
/* round 5 (c55): the tyres and the dark trim used to read as black holes
   in shadow at 5 m. Lifted a step - still the darkest thing on the
   machine, but a lit rubber grey now, never a void. */
const TYRE = 0x3a352f;   /* round 7 (c76): row 8's floor */
const HUB = 0xd8cdb4;
const STEEL = 0x99a1ab;
/* round 6 (c66): land reported the tractor's exhaust stack rendering PURE
   BLACK in third person. The albedo was never black (#3a342e), but a
   shadow-side face of it under land's 0.1 ambient is - Lambert multiplies
   albedo by the light, and 0.1 x a cool ambient x 0.23 albedo is zero as
   far as the eye is concerned. So the darkest tone on the machine is
   lifted a step and the stack itself gets a lighter body and cap. */
const DARK = 0x463e35;
const STACK = 0x5a4e42;
const GOLD = 0xe8c15a;
const GOLD_L = 0xf4d878;
const WOOD = 0x7a5a3a;
/* ROUND 19 (M1): the contact shadow's two tones. Land's rule (combine.js, round
   5) is that nothing in a machine file may be darker than #1a1a1a, and a shadow
   slab is painted albedo, not light - so these are dark WARMS that sit under the
   soil's own value instead of under black. */
const SHADOW_W = 0x4a4034;
const SHADOW_C = 0x3a322a;
/* ROUND 19 (M1): the plank lines. A voxel body reads as a box unless its flanks
   carry a value break, so the bonnet and the cab back get thin recessed strips
   in a shade of their own paint - the "plank lines on the body" the row names. */
const RED_PL = 0xa8382c;

/* the shape of the machine, in metres (DESIGN 20.6) */
const DIM = {
  len: 4.2, wid: 2.2, hgt: 2.6,
  frontR: 0.45, rearR: 0.70,
  frontZ: -1.30, rearZ: 1.05,
  cutZ: 2.30,             /* how far ahead of the centre the bar sits */
  hitchZ: 1.95,           /* the drawbar eye, behind the centre */
  reelZ: 2.62, reelY: 0.66, reelR: 0.27,
  towLen: 2.50,           /* axle to drawbar eye on the trailer */
};

/* the live driving state. S.machines.tractor mirrors it every frame. */
const st = {
  x: 20, z: 2, y: 0, yaw: 0,
  speed: 0, wheel: 0, reel: 0,
  tx: 20, tz: 6, tyaw: 0,
  rpm: 0, throttle: 0,
  prevX: 0, prevZ: 0, havePrev: false,
  puffT: 0, dustT: 0, tankT: 0, spillT: 0, autoT: 0, lastFill: -1, strawT: 0,
  px: null, pz: null,
  /* ROUND 15: mirrored from S.machines.tractor every frame so a probe can
     read the load without reaching into state */
  trailer: 0, tank: 0, mode: '',
};

export const Tractor = {
  root: null,
  body: null,
  trailer: null,
  pile: null,
  wheels: [],
  trailerAxles: [],
  reel: null,
  cutterG: null,
  cabLight: null,
  cabGlow: null,
  puffs: null,
  dust: null,
  straw: null,
  cutter: 3,
  built: false,
  bound: null,
  ride: null,
  mdx: 0, mdy: 0,
  /* where the driver sits, machine space (x right, y up, z back) */
  seat: { x: -0.34, y: 1.36, z: 0.85 },
  /* where the cab camera looks from: the eye, high enough to see over the
     bonnet, in front of the farmer's chest and behind the wheel.
     Round 4 (b70): the cab is only 1.74 m wide and the old eye sat 0.53 m
     from the left pillar, so the pillar and its pane took the left third of
     the frame. Centred and pushed 0.2 m forward, the pillars sit at the
     edges and the bonnet stays a low band.
     ROUND 9 (b139): z 0.06 -> 0.58 and y 2.20 -> 2.30. At z 0.06 the eye was
     4 cm in front of the wheel column, so the wheel, the dash and the visor
     were all behind or above the frame and the cab view showed nothing of
     the cab. At z 0.58 the eye is over the seat, level with the farmer's own
     eyes, and the frame holds the visor at the top, a pillar at the right
     edge and the dash and the wheel across the bottom. */
  camSeat: { x: -0.30, y: 2.38, z: 0.62 },
  enterPos: new THREE.Vector3(20, 1.15, 2),
};

let matBody = null;
let matGlass = null;
let matGlow = null;
/* ROUND 9 (b139): the cab's INTERIOR surfaces (roof liner, dash, wheel,
   window frame) are a separate mesh with a small emissive, because the cab
   roof puts them in its own shadow at every hour the sun is up and ambient
   alone renders them as one featureless dark band across the bottom of the
   cab view (shots/farm-073706-33669-01.png). buildShell() fills this list
   and build() assembles it. */
let matInner = null;
const INNER = [];
function innerMat() {
  if (!matInner) {
    matInner = new THREE.MeshLambertMaterial({
      vertexColors: true, flatShading: true, emissive: 0x241c14,
    });
  }
  return matInner;
}
let hooks = { enter: null, exit: null };

function bodyMat() { if (!matBody) matBody = lambert(true); return matBody; }
function glassMat() {
  if (!matGlass) {
    /* UNLIT on purpose (round 3): the panes cover the whole cab view, so
       the cab lamp and the sun landing on them turned the entire frame
       into a white veil - the round 2 "cab view blows out" complaint. A
       basic material is a constant faint tint and can never blow out. */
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

/* ROUND 19 (M1). The wheel used to be a ten-sided DISC, a cream hub and eight
   lugs painted the SAME rubber as the tyre at 0.22r tall and 0.96r out - which
   at 4 m is a jagged black circle with a hexagon in the middle, exactly what
   the orchestrator photographed ("disc wheels and hex hubs", DESIGN 36.1).
   Four changes, all of them about VALUE STEPS and PROTRUSION:
     1. the tyre is a 14-sided drum in the dark rubber and the lugs stand 0.085 m
        PROUD of it, so the silhouette is saw-toothed instead of round;
     2. twelve lugs instead of eight, alternating two rubber tones and two
        depths, so the face carries light and shade bar by bar AS IT TURNS;
     3. a mid-tone RIM ring at 0.72r between rubber and hub - the value step
        that makes the hub read as a part and not as a sticker;
     4. a cream hub cap with a dark centre and four bolt heads.
   Cost: 12 lugs x 12 triangles = 144 per wheel against 96 before, and the rim
   and bolts add ~90. Four wheels is +940 triangles on the tractor. */
const TYRE_L = 0x4a443c;   /* the lit rubber of the alternate tread bar */
const RIM = 0x6d6355;      /* the rim ring: the step between rubber and hub */
const HUB_D = 0x8d8471;    /* the hub's own shade, under the cream cap */

function wheelAt(list, x, y, z, r, w, seed) {
  const g = new THREE.CylinderGeometry(r, r, w, 14, 1);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  paint(g, TYRE, seed);
  list.push(g);
  /* ---- the tread: twelve bars standing proud, alternating tone and depth */
  const N = 12;
  for (let i = 0; i < N; i++) {
    const a = (i * Math.PI * 2) / N;
    const deep = i % 2 === 0;
    const depth = deep ? 0.20 : 0.15;
    const rad = r + depth * 0.5 - 0.03;
    const lg = new THREE.BoxGeometry(w + 0.07, depth, r * 0.30);
    lg.rotateX(a);
    lg.translate(x, y + Math.cos(a) * rad, z + Math.sin(a) * rad);
    paint(lg, deep ? TYRE : TYRE_L, seed + 5 + i);
    list.push(lg);
  }
  /* ---- the rim ring: one value step in from the rubber */
  const rg = new THREE.CylinderGeometry(r * 0.72, r * 0.72, w + 0.02, 12, 1);
  rg.rotateZ(Math.PI / 2);
  rg.translate(x, y, z);
  paint(rg, RIM, seed + 21);
  list.push(rg);
  /* ---- the hub: a shade step, then the cream cap, then a dark centre */
  const hg = new THREE.CylinderGeometry(r * 0.44, r * 0.44, w + 0.05, 10, 1);
  hg.rotateZ(Math.PI / 2);
  hg.translate(x, y, z);
  paint(hg, HUB_D, seed + 3);
  list.push(hg);
  const cg = new THREE.CylinderGeometry(r * 0.30, r * 0.30, w + 0.09, 10, 1);
  cg.rotateZ(Math.PI / 2);
  cg.translate(x, y, z);
  paint(cg, HUB, seed + 7);
  list.push(cg);
  const bg = new THREE.CylinderGeometry(r * 0.11, r * 0.11, w + 0.12, 6, 1);
  bg.rotateZ(Math.PI / 2);
  bg.translate(x, y, z);
  paint(bg, DARK, seed + 9);
  list.push(bg);
  /* four bolt heads on the cap face, both sides */
  for (let s = -1; s <= 1; s += 2) {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.39;
      const b = new THREE.BoxGeometry(0.05, r * 0.10, r * 0.10);
      b.rotateX(a);
      b.translate(x + s * (w * 0.5 + 0.05), y + Math.cos(a) * r * 0.36, z + Math.sin(a) * r * 0.36);
      paint(b, STEEL, seed + 31 + i + (s > 0 ? 4 : 0));
      list.push(b);
    }
  }
}

/* one axle with both wheels: a single mesh, so it spins in one draw call */
function axleMesh(z, r) {
  const list = [];
  const sh = new THREE.CylinderGeometry(0.07, 0.07, 1.86, 6, 1);
  sh.rotateZ(Math.PI / 2);
  sh.translate(0, r, z);
  paint(sh, DARK, 120 + Math.round(z * 10));
  list.push(sh);
  wheelAt(list, 0.92, r, z, r, 0.26, 140 + Math.round(z * 10));
  wheelAt(list, -0.92, r, z, r, 0.26, 146 + Math.round(z * 10));
  const m = assemble(list, bodyMat(), true);
  m.name = `axle`;
  return m;
}

/* the tractor shell: everything that does not move on its own */
function buildShell() {
  const list = [];
  /* ROUND 19 (contract 36.4 #3): the cab and the stack are their OWN meshes now.
     They used to be merged into `tractorShell`, so `DBG.only`, `machineProbe` and
     the orchestrator's png tests could not reach "the cab" or "the stack" - the
     row names them. Two extra draw calls (the machine is on screen for minutes at
     a time and the frame runs 247-274 draws of a ~300 budget). */
  const cabL = [];
  const stackL = [];
  INNER.length = 0;

  /* ---- ROUND 19 (M1): the CONTACT SHADOW. Nothing under the machine was
     dark, so at 4 m it floated: the wheels touched the soil and the space
     between them and the belly was lit exactly like the open yard. Two flat
     slabs under the whole footprint - a wide mid-dark one and a narrower
     darker one under the axles - are the "dark contact line" PROMPT 11 asks
     of everything, and they cost 24 triangles. They sit at y 0.02/0.05 so the
     ground never z-fights them and the tyres (radius 0.45/0.70) cover their
     ends from every side. */
  box(list, 2.62, 0.04, 4.55, 0, 0.020, 0.05, 0, 0, 0, SHADOW_W, 400);
  box(list, 2.10, 0.05, 3.30, 0, 0.045, 0.05, 0, 0, 0, SHADOW_C, 401);

  /* ---- chassis and the drawbar ------------------------------------ */
  box(list, 1.34, 0.32, 3.95, 0, 0.88, -0.05, 0, 0, 0, DARK, 2);
  box(list, 1.10, 0.20, 0.60, 0, 0.80, 2.02, 0, 0, 0, STEEL, 4);
  /* ROUND 19 (M1): the TOW HITCH the brief names. It existed only as a steel
     plate; now it is a drawbar beam out to an eye pin, with a safety chain
     link on each side, so the trailer is visibly TOWED and not parked behind. */
  box(list, 0.20, 0.16, 0.86, 0, 0.66, 2.34, 0, 0, 0, STEEL, 5);
  box(list, 0.30, 0.26, 0.16, 0, 0.66, 2.72, 0, 0, 0, DARK, 6);
  box(list, 0.10, 0.10, 0.10, 0, 0.66, 2.84, 0, 0, 0, STEEL, 7);

  /* ---- the bonnet: low enough that the driver sees over it --------- */
  box(list, 1.50, 0.66, 1.72, 0, 1.26, -1.24, 0, 0, 0, RED, 6);
  /* ROUND 7 (c76): the bonnet carries a value step - a lit top band, the
     mid, and a deep shade band at the skirt - plus a real grille (four
     vertical slats over the steel plate) so the front is not one red plane. */
  box(list, 1.52, 0.20, 1.68, 0, 1.50, -1.24, 0, 0, 0, RED_L, 7);
  box(list, 1.52, 0.18, 1.68, 0, 1.02, -1.24, 0, 0, 0, RED_D, 71);
  box(list, 1.32, 0.14, 1.56, 0, 1.62, -1.26, 0, 0, 0, RED_D, 8);
  box(list, 1.54, 0.12, 0.26, 0, 1.08, -2.06, 0, 0, 0, CREAM, 10);
  box(list, 0.94, 0.40, 0.12, 0, 1.30, -2.10, 0, 0, 0, STEEL, 12);
  for (let i = 0; i < 4; i++) {
    box(list, 0.10, 0.34, 0.06, -0.33 + i * 0.22, 1.30, -2.16, 0, 0, 0, DARK, 13 + i);
  }
  /* ROUND 19 (M1): the FRONT WEIGHT - a cast block under the grille, the thing
     that stops a tractor with a cutter on it from nose-diving. It was absent. */
  box(list, 1.16, 0.30, 0.30, 0, 0.94, -2.20, 0, 0, 0, DARK, 17);
  box(list, 1.02, 0.14, 0.20, 0, 0.74, -2.22, 0, 0, 0, STEEL, 18);
  /* ROUND 19 (M1): PLANK LINES on the bonnet flanks and over the top - three
     recessed strips a shade under the red, so the body is a stack of planks and
     not one plane. */
  for (let i = 0; i < 3; i++) {
    const y = 1.14 + i * 0.17;
    box(list, 1.53, 0.045, 1.70, 0, y, -1.24, 0, 0, 0, RED_PL, 19 + i);
  }
  box(list, 0.06, 0.10, 1.70, 0.76, 1.32, -1.24, 0, 0, 0, CREAM, 14);
  box(list, 0.06, 0.10, 1.70, -0.76, 1.32, -1.24, 0, 0, 0, CREAM, 16);

  /* ---- the exhaust stack, out to the driver's left ------------------
     ROUND 6 (c66): the stack was DARK like the chassis and rendered pure
     black on its shadow side. It is now a lighter gunmetal body with a
     bright cap and a dark heat shield at the bottom, so it reads as a
     stack from every angle and never as a hole. */
  /* ROUND 19 (M1): the stack LEANS. Four perfectly vertical boxes at x -0.72 read
     as a post; a real stack is raked outboard and back off the bonnet, and the
     rake is what makes the eye read "exhaust" from three quarters. Each segment
     keeps its own rz so the whole column tilts as one line. */
  const RAKE = -0.17;
  box(stackL, 0.20, 0.16, 0.20, -0.70, 1.70, -1.60, 0, 0, RAKE, DARK, 18);
  box(stackL, 0.17, 0.62, 0.17, -0.745, 1.98, -1.63, 0, 0, RAKE, STACK, 18);
  box(stackL, 0.185, 0.42, 0.185, -0.795, 2.42, -1.665, 0, 0, RAKE, STEEL, 19);
  box(stackL, 0.24, 0.10, 0.24, -0.825, 2.62, -1.685, 0, 0, RAKE, STEEL, 20);
  box(stackL, 0.21, 0.07, 0.21, -0.845, 2.70, -1.70, 0, 0, RAKE, DARK, 21);

  /* ---- the cab: floor, pillars, roof, back -------------------------
     ROUND 9 (b139). Round 8's cab was 1.30 m of glass under a roof at
     2.52 m with the driver's eye at 2.20 m - so the eye was 0.32 m below
     the roof and 0.06 m from the windscreen, which meant (a) the farmer's
     head went THROUGH the roof from outside and (b) nothing of the cab was
     inside the frame: no pillar, no dash, no wheel, no roof line. The cab
     is 0.36 m taller now, the eye sits 0.52 m back over the seat and the
     dash, the wheel and a sun visor are built to be in that frame. */
  box(cabL, 1.90, 0.16, 1.92, 0, 1.14, 0.56, 0, 0, 0, RED_D, 22);
  for (let sx = -1; sx <= 1; sx += 2) {
    for (let sz = -1; sz <= 1; sz += 2) {
      box(cabL, 0.15, 1.66, 0.15, sx * 0.87, 2.04, 0.56 + sz * 0.88, 0, 0, 0, RED, 24 + sx * 3 + sz);
    }
  }
  box(cabL, 2.00, 0.16, 2.06, 0, 2.88, 0.56, 0, 0, 0, RED, 30);
  box(cabL, 1.84, 0.07, 1.90, 0, 2.98, 0.56, 0, 0, 0, CREAM, 32);
  /* ROUND 9 (b139): a cream LINER under the roof. The cab's down-facing
     surfaces get no sun and very little ambient, so round 9's first cab
     view had a black band across the top of the frame; a light liner is
     what the driver's eye actually sees of a roof. */
  box(INNER, 1.86, 0.05, 1.98, 0, 2.775, 0.56, 0, 0, 0, 0xa9977a, 33);
  box(cabL, 1.74, 1.00, 0.12, 0, 1.72, 1.46, 0, 0, 0, RED, 34);
  box(cabL, 1.74, 0.10, 0.14, 0, 2.26, 1.46, 0, 0, 0, CREAM, 36);
  /* ROUND 19 (M1): plank lines on the cab back and a lit CAB LIGHT housing on
     the roof's front edge, so "a cab with a frame, glass and a cab light" has
     all three by name. */
  for (let i = 0; i < 3; i++) {
    box(cabL, 1.72, 0.05, 0.13, 0, 1.44 + i * 0.26, 1.455, 0, 0, 0, RED_PL, 37 + i);
  }

  /* ---- the seat, the wheel and the levers -------------------------- */
  box(list, 0.62, 0.16, 0.58, -0.34, 1.36, 0.85, 0, 0, 0, DARK, 39);
  box(list, 0.62, 0.56, 0.14, -0.34, 1.66, 1.16, 0, 0, 0, DARK, 40);
  box(list, 0.30, 0.34, 0.90, 0.52, 1.42, 0.90, 0, 0, 0, RED_D, 50);
  box(list, 0.06, 0.30, 0.06, 0.44, 1.72, 0.55, 0, 0, -0.2, STEEL, 52);
  /* ROUND 9 (b139): the DASH and the WHEEL, placed against the cab camera
     (b139, second pass). The first pass put the wheel 0.42 m from the eye
     and it filled three quarters of the frame; the sun visor that was meant
     to bar the top of the frame rendered as a BLACK BAND because its
     underside faces down and nothing in the cab lights it by day. Both are
     gone: the wheel is now 1.0 m out and 0.56 m below the eye, so it owns
     the bottom quarter of the view and the sky stays at the top. */
  box(INNER, 1.40, 0.26, 0.30, -0.16, 1.72, -0.34, 0, 0, 0, 0x8a6a45, 53);
  box(INNER, 1.42, 0.05, 0.32, -0.16, 1.865, -0.34, 0, 0, 0, 0xb09a72, 54);
  /* ROUND 13 (M1): the two gauges move to the RIGHT of the wheel. Round 9
     put them at x -0.52 and -0.20, which is exactly where the wheel's rim
     is (it spans x -0.54..-0.14), so from the seat the wheel hid both of
     them and the dash read as one blank board. Out at x 0.14 / 0.46 they
     sit in the clear dash panel beside the wheel, where a driver's eye
     finds them, and each is a dark bezel with a pale face and a needle. */
  box(INNER, 0.19, 0.19, 0.05, 0.14, 1.80, -0.20, 0, 0, 0, DARK, 55);
  box(INNER, 0.13, 0.13, 0.03, 0.14, 1.80, -0.17, 0, 0, 0, 0x8fd0e0, 56);
  box(INNER, 0.02, 0.09, 0.02, 0.14, 1.82, -0.15, 0, 0, 0.5, 0x20242c, 57);
  box(INNER, 0.19, 0.19, 0.05, 0.46, 1.80, -0.20, 0, 0, 0, DARK, 58);
  box(INNER, 0.13, 0.13, 0.03, 0.46, 1.80, -0.17, 0, 0, 0, 0x8fd0e0, 59);
  box(INNER, 0.02, 0.09, 0.02, 0.46, 1.82, -0.15, 0, 0, -0.4, 0x20242c, 60);
  /* the column and the WHEEL: ten chunky rim segments on a 0.20 m radius,
     tilted so the camera sees the top of the rim, over a steel column. */
  box(INNER, 0.09, 0.30, 0.09, -0.34, 1.70, -0.28, -0.34, 0, 0, STEEL, 59);
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI * 2) / 10;
    const y0 = Math.sin(a) * 0.20;
    const x0 = Math.cos(a) * 0.20;
    box(INNER, 0.08, 0.08, 0.055, -0.34 + x0, 1.82 + y0 * 0.94, -0.22 - y0 * 0.34,
      0, 0, a, i % 2 ? DARK : STEEL, 200 + i);
  }
  box(INNER, 0.10, 0.10, 0.07, -0.34, 1.82, -0.22, 0, 0, 0, DARK, 210);
  box(INNER, 0.28, 0.05, 0.05, -0.34, 1.82, -0.22, 0, 0, 0, STEEL, 211);

  /* ROUND 9 (b139): the WINDOW FRAME - opaque bars around the four panes
     (the glass material is 9 % transparent, so a frame in it would be
     invisible). From inside, the windscreen has an edge; from outside, the
     cab reads as glazed and not as four posts. */
  /* ROUND 13 (M1): the frame bars were a light tan (0x9c8462) and the cab
     lamp sits 0.5-1.2 m from them, so at night the windscreen's top bar
     rendered as one flat saturated orange stripe across the frame - a bug,
     not light. Dark stained frame: the lamp now reads on it as a warm edge. */
  const FRM = 0x6f5d43, FRM_D = 0x55462e;
  box(INNER, 1.78, 0.11, 0.10, 0, 2.82, -0.30, 0, 0, 0, FRM, 220);
  box(INNER, 1.78, 0.11, 0.10, 0, 1.26, -0.30, 0, 0, 0, FRM_D, 221);
  box(INNER, 0.10, 1.66, 0.10, 0.855, 2.04, -0.30, 0, 0, 0, FRM, 222);
  box(INNER, 0.10, 1.66, 0.10, -0.855, 2.04, -0.30, 0, 0, 0, FRM, 223);
  box(INNER, 0.10, 0.11, 1.74, 0.90, 2.82, 0.56, 0, 0, 0, FRM, 224);
  box(INNER, 0.10, 0.11, 1.74, -0.90, 2.82, 0.56, 0, 0, 0, FRM, 225);
  box(INNER, 0.10, 1.66, 0.10, 0.90, 2.04, 1.38, 0, 0, 0, FRM_D, 226);
  box(INNER, 0.10, 1.66, 0.10, -0.90, 2.04, 1.38, 0, 0, 0, FRM_D, 227);

  /* ROUND 13 (M1): the FLOOR and the SEAT pad. Round 9's interior had a roof
     liner, a dash, gauges, a wheel and a window frame but no floor and no
     seat of its own, so from the cab camera the floor was the cab base's
     dark red paint and the seat was its outside shell. A dark rubber mat over
     the base and vinyl pads on the seat are what a driver's eye expects, and
     at night they are the two surfaces the cab lamp falls on first. */
  box(INNER, 1.70, 0.04, 1.80, 0, 1.245, 0.56, 0, 0, 0, 0x3a342c, 300);
  box(INNER, 0.56, 0.06, 0.52, -0.34, 1.47, 0.85, 0, 0, 0, 0x4a3a2a, 301);
  box(INNER, 0.56, 0.46, 0.06, -0.34, 1.70, 1.10, 0, 0, 0, 0x4a3a2a, 302);

  /* ---- fenders ------------------------------------------------------ */
  /* ROUND 19 (M1): both fender rows came UP with the wheels. The tread bars stand
     0.17 m (rear) and 0.12 m (front) proud of the tyre, so a wheel whose axle is
     one radius up has its lugs on the soil and its crown 0.17 m higher than before;
     left where they were, the fenders would have been sliced by the tread. */
  for (let sx = -1; sx <= 1; sx += 2) {
    box(list, 0.34, 0.26, 1.60, sx * 0.94, 1.73, 1.02, 0, 0, 0, RED, 54 + sx);
    box(list, 0.30, 0.14, 0.24, sx * 0.94, 1.61, 1.86, 0, 0, 0, RED_D, 58 + sx);
    box(list, 0.30, 0.16, 1.10, sx * 0.96, 1.13, -1.30, 0, 0, 0, RED, 62 + sx);
  }

  /* ---- the tail lights ---------------------------------------------- */
  box(list, 0.16, 0.12, 0.06, 0.72, 1.62, 1.94, 0, 0, 0, 0xd8452e, 66);
  box(list, 0.16, 0.12, 0.06, -0.72, 1.62, 1.94, 0, 0, 0, 0xd8452e, 68);
  /* ROUND 19 (M1): the cab light's HOUSING by day. `Tractor.cabGlow` is the lit
     face and it is invisible until night, so at 4 m in the golden hour the roof
     had no lamp on it at all. A dark housing under the same box gives the lamp
     somewhere to live at every hour. */
  box(cabL, 0.44, 0.10, 0.22, 0, 2.80, 0.30, 0, 0, 0, DARK, 69);

  const m = assemble(list, bodyMat(), true);
  m.name = `tractor:body`;
  const cab = assemble(cabL, bodyMat(), true);
  cab.name = `tractor:cab`;
  const stack = assemble(stackL, bodyMat(), true);
  stack.name = `tractor:stack`;
  /* ROUND 19 (contract 36.4 #3): three named meshes, not one merged `tractorShell`.
     build() adds all three; `DBG.only('tractor:stack')` now hides the stack alone. */
  return [m, cab, stack];
}

/* the four cab panes, one transparent mesh, so you can see out of the cab.
   ROUND 9 (b139): the panes grew with the cab - the windscreen is 1.50 m of
   glass now, from the dash line to the visor, so the driver's eye at 2.30 m
   looks through the middle of it and not over its top edge. */
function buildGlass() {
  const list = [];
  const panes = [
    [1.62, 1.50, 0.05, 0, 2.04, -0.30],
    [0.05, 1.50, 1.60, 0.90, 2.04, 0.56],
    [0.05, 1.50, 1.60, -0.90, 2.04, 0.56],
    [1.58, 0.92, 0.05, 0, 2.30, 1.44],
  ];
  for (let i = 0; i < panes.length; i++) {
    const p = panes[i];
    box(list, p[0], p[1], p[2], p[3], p[4], p[5], 0, 0, 0, 0xffffff, 150 + i);
  }
  const m = assemble(list, glassMat(), false);
  m.name = `tractor:glass`;
  m.renderOrder = 3;
  return m;
}

/* the cutter bar and the spinning reel. Rebuilt only when the width changes. */
function buildCutter(group, width) {
  const list = [];
  const half = width * 0.5;
  const cz = -DIM.cutZ;
  box(list, width, 0.13, 0.18, 0, 0.30, cz, 0, 0, 0, STEEL, 70);
  box(list, width, 0.07, 0.30, 0, 0.21, cz - 0.07, 0, 0, 0, DARK, 72);
  const n = Math.max(3, Math.round(width / 0.42));
  for (let i = 0; i <= n; i++) {
    const x = -half + (width * i) / n;
    box(list, 0.07, 0.22, 0.34, x, 0.15, cz - 0.10, 0.5, 0, 0, STEEL, 74 + i);
  }
  box(list, 0.16, 0.54, 0.16, half - 0.06, 0.44, cz + 0.12, 0, 0, 0, RED, 90);
  box(list, 0.16, 0.54, 0.16, -half + 0.06, 0.44, cz + 0.12, 0, 0, 0, RED, 92);
  box(list, 0.52, 0.12, 0.56, 0, 0.66, cz + 0.30, 0, 0, 0, RED_D, 94);
  const bar = assemble(list, bodyMat(), true);
  bar.name = `tractor:cutter`;
  group.add(bar);

  /* the reel: an axle and five bats, spun about X */
  const rg = new THREE.Group();
  rg.position.set(0, DIM.reelY, -DIM.reelZ);
  const rl = [];
  const ax = new THREE.CylinderGeometry(0.05, 0.05, width - 0.04, 6, 1);
  ax.rotateZ(Math.PI / 2);
  paint(ax, STEEL, 96);
  rl.push(ax);
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5;
    const b = new THREE.BoxGeometry(width - 0.14, 0.07, 0.17);
    b.translate(0, Math.cos(a) * DIM.reelR, Math.sin(a) * DIM.reelR);
    /* muted straw, not cream (round 4, b70: the same bright-slab problem
       the combine's reel had in the cab view at night) */
    paint(b, i % 2 ? 0xc7b183 : 0x8a7444, 98 + i);
    rl.push(b);
  }
  const reelMesh = assemble(rl, bodyMat(), true);
  reelMesh.name = `tractor:reel`;
  rg.add(reelMesh);
  group.add(rg);
  return rg;
}

/* the towed trailer: 3.4 x 2 m on two axles, with the golden pile */
function buildTrailer() {
  const g = new THREE.Group();
  const list = [];
  box(list, 1.50, 0.16, 3.30, 0, 0.52, 0.10, 0, 0, 0, DARK, 100);
  box(list, 1.90, 0.12, 3.40, 0, 0.66, 0.10, 0, 0, 0, WOOD, 102);
  for (let sx = -1; sx <= 1; sx += 2) {
    box(list, 0.12, 0.62, 3.40, sx * 0.89, 1.02, 0.10, 0, 0, 0, WOOD, 104 + sx);
    box(list, 0.14, 0.10, 3.40, sx * 0.89, 1.34, 0.10, 0, 0, 0, 0x8a6a45, 108 + sx);
    /* ROUND 19 (M1): the STAKE POSTS. A flat side panel reads as a plank; four
       uprights standing 0.10 m proud of it read as a stake body, which is what
       a grain trailer is. */
    for (let i = 0; i < 4; i++) {
      box(list, 0.17, 0.74, 0.14, sx * 0.90, 1.06, -1.30 + i * 0.94, 0, 0, 0, 0x6a4c30, 120 + i + (sx > 0 ? 4 : 0));
    }
  }
  box(list, 1.90, 0.62, 0.12, 0, 1.02, -1.58, 0, 0, 0, WOOD, 112);
  box(list, 1.90, 0.52, 0.12, 0, 0.97, 1.78, 0, 0, 0, 0x8a6a45, 114);
  box(list, 0.14, 0.12, 1.10, 0, 0.56, -2.05, 0, 0, 0, DARK, 116);
  box(list, 0.30, 0.10, 0.10, 0, 0.56, -2.50, 0, 0, 0, STEEL, 118);
  const bed = assemble(list, bodyMat(), true);
  bed.name = `tractor:trailer`;
  g.add(bed);

  Tractor.trailerAxles.length = 0;
  const zs = [-0.80, 0.95];
  for (let i = 0; i < zs.length; i++) {
    const a = axleMesh(zs[i], 0.36);
    g.add(a);
    Tractor.trailerAxles.push(a);
  }

  const pl = [];
  box(pl, 1.55, 0.30, 2.90, 0, 0.15, 0.10, 0, 0, 0, GOLD, 130);
  box(pl, 1.10, 0.26, 1.60, 0.10, 0.36, -0.40, 0, 0, 0, GOLD_L, 132);
  box(pl, 0.80, 0.22, 0.90, -0.25, 0.50, 0.70, 0, 0, 0, GOLD, 134);
  const pile = assemble(pl, bodyMat(), false);
  pile.position.set(0, 0.72, 0.10);
  pile.scale.set(1, 0.05, 1);
  pile.visible = false;
  g.add(pile);
  Tractor.pile = pile;
  return g;
}

/* ---------------------------------------------------------------------
   build everything, once
--------------------------------------------------------------------- */
export function build(scene) {
  if (Tractor.built) return Tractor.root;
  const root = new THREE.Group();
  root.name = `tractor`;

  const body = new THREE.Group();
  body.name = `tractorBody`;
  root.add(body);
  Tractor.body = body;

  /* ROUND 19 (contract 36.4 #3): buildShell now returns THREE named meshes -
     `tractor:body`, `tractor:cab`, `tractor:stack` - instead of one merged
     `tractorShell`, so a probe can reach the cab and the stack by name. */
  const shellParts = buildShell();
  for (let i = 0; i < shellParts.length; i++) body.add(shellParts[i]);
  body.add(buildGlass());
  /* ROUND 13 (M1). INNER has been filled by buildShell() since round 9 and
     NEVER assembled - the cab interior (roof liner, dash, two gauges,
     steering column and wheel, window frame, and now the floor and the seat
     pads) had never been drawn in any round; every cab screenshot before
     this one was the shell's outside paint showing through. Assembled now as
     its own mesh with innerMat (a Lambert with a small emissive, because the
     cab roof puts it in shadow at every hour the sun is up), so the cab view
     has an interior and Tractor.cabLight has something to light at night. */
  const inner = assemble(INNER.slice(), innerMat(), false);
  inner.name = 'tractor:cabin';
  body.add(inner);
  Tractor.inner = inner;

  Tractor.wheels.length = 0;
  /* ROUND 19 (contract 36.4 #3): the four wheels are named by position, not by
     index. -Z is forward and +X is the machine's right, so the order below is
     front-right, front-left, rear-right, rear-left. */
  const spots = [
    [0.94, DIM.frontZ, DIM.frontR], [-0.94, DIM.frontZ, DIM.frontR],
    [1.00, DIM.rearZ, DIM.rearR], [-1.00, DIM.rearZ, DIM.rearR],
  ];
  const wname = [`tractor:wheelFR`, `tractor:wheelFL`, `tractor:wheelRR`, `tractor:wheelRL`];
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    const list = [];
    wheelAt(list, 0, 0, 0, s[2], s[2] > 0.5 ? 0.34 : 0.26, 160 + i * 9);
    const m = assemble(list, bodyMat(), true);
    /* ROUND 19 (M1): the axle sits one TREAD above the soil, not one radius. The
       tread bars stand 0.17-0.20 m proud of the tyre, so a wheel centred at y = r
       buried its own lugs 0.17 m into the ground (machineProbe read y0 -0.17).
       The tyre now floats the height of a tread and the lugs are what touch. */
    m.position.set(s[0], s[2] + (s[2] > 0.5 ? 0.17 : 0.14), s[1]);
    m.name = wname[i];
    /* ROUND 19 (M1): the tread count rides on the mesh, so `machineProbe` can
       report "treads > 0 per wheel" from the built geometry and not from a
       constant in a comment. */
    m.userData.treads = 12;
    m.userData.wheelR = s[2];
    body.add(m);
    Tractor.wheels.push({ mesh: m, r: s[2] });
  }

  Tractor.cutterG = new THREE.Group();
  Tractor.cutterG.name = `cutter`;
  body.add(Tractor.cutterG);
  Tractor.reel = buildCutter(Tractor.cutterG, 3);
  Tractor.cutter = 3;

  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.16), glowMat());
  lamp.position.set(0, 2.76, 0.30);
  lamp.visible = false;
  /* ROUND 21 (contract 38.4 #2): this was the one `(anon)` part
     `machineProbe('tractor')` listed - 12 tris at the cab roof. Every machine part keeps a
     `<kind>:<part>` name now. */
  lamp.name = 'tractor:cabGlow';
  body.add(lamp);
  Tractor.cabGlow = lamp;
  /* round 3: this hung 0.38 m from the cab camera and lit the inside of
     the pane to white; moved back under the roof and dimmed.
     ROUND 9 (b139), second pass. Round 8's lamp was 10 m of range and round
     9's first pass raised it to 4.6 cd, which lit the WHEAT three metres in
     front of the windscreen to pure white across the middle of the night cab
     view (shots/farm-073555-32509-02.png). A lamp inside a 2 m box needs a
     2.6 m range and a soft decay: it reaches the dash, the wheel, the seat
     and the roof liner and stops at the glass. The interior's readability by
     DAY comes from the albedos - a cream roof liner, a wood dash, light
     window frame - because a fill light half a metre from a cream surface
     renders that surface as a white band (shots/farm-073555-32509-01.png). */
  /* ROUND 13 (M1): decay 1.8 and 0.2 m lower. At decay 1.3 and y 2.50 the
     lamp was 0.28 m from the roof liner, and a point light that close to a
     cream surface renders that surface as a flat orange band across the top
     of the night cab view while the world outside is dark blue. */
  /* ...and it hangs over the SEAT, not over the dash: at (0,2.30,0.78) it was
     0.5 m from the roof fascia and the pillars' inner faces, and a point
     light that close renders them as one flat orange stripe across the top of
     the frame (the round-13 night cab png). Over the seat the same 0.45 cd
     reaches the fascia and the pillars at a fifth of that, the roof liner as a
     soft pool above, and the dash and wheel as a warm low band. */
  const cl = new THREE.PointLight(0xffd9a0, 0, 2.4, 1.8);
  cl.position.set(0, 2.42, 1.05);
  cl.visible = false;
  body.add(cl);
  Tractor.cabLight = cl;

  /* ROUND 20 (row A1 / n1). The orchestrator's chase frames carried "a huge pale translucent
     white box sitting dead centre over the cab" (shots/farm-165436-74354-01, -165500-74696-01),
     and `DBG.blobProbe('exhaust', 500,330,180,130)` named it: hiding this pool removes 2 977 px -
     one 112 px blob, 12.7 % of the box - while hiding `tractorDust` and `tractorStraw` removes 0.
     Three faults stacked: the puffs were 0.2 m BOXES grown to 1.2 m (pSize 0.45-0.95 x a 3.7x age
     ramp), at opacity 0.40 in #cfcac2, and the camera fade only started inside 7.5 m while the
     chase camera sits 9-11 m from the stack. A 1.2 m pale translucent CUBE at 0.40 alpha over the
     cab is not smoke, it is a box. Now: warm grey at 0.15, a third of the size, a shorter life so
     the plume never accumulates over the cab, and the lens fade starts at 11 m. */
  const pm = new THREE.MeshLambertMaterial({
    color: 0xb6aca0, transparent: true, opacity: 0.15, depthWrite: false,
  });
  const puffs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), pm, PF);
  puffs.name = `exhaust`;
  puffs.frustumCulled = false;
  puffs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  puffs.visible = false;
  /* ROUND 6 (b96): off ROOT, not the body. The spawn positions below are
     world space and `body` carries the yaw, so a child of the body rendered
     every puff at bodyMatrix * worldPos - the round 5 note. The combine's
     puffs have always hung off root; this is the one-line fix. */
  root.add(puffs);
  Tractor.puffs = puffs;
  initPuffs();

  /* ROUND 6 (b96): the dust trail behind the tyres. One pooled
     InstancedMesh, world space, off root for the same reason. */
  /* ROUND 8 (b122): the material is WHITE and every instance carries its own
     colour, so this one pool throws both warm dust (0xcdb894) and pale straw
     (0xd9b45e) behind the machine - the straw spray the brief asks for costs
     no second draw call. */
  const dmat = new THREE.MeshLambertMaterial({
    color: 0xffffff, transparent: true, opacity: 0.30, depthWrite: false,
  });
  const dust = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.26, 0.34), dmat, DF);
  dust.name = `tractorDust`;
  dust.frustumCulled = false;
  dust.castShadow = false;
  dust.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dust.visible = false;
  root.add(dust);
  Tractor.dust = dust;
  initDust();

  /* ROUND 10 (b141): the settled straw at the swath edges (see stepStraw) */
  const smat = new THREE.MeshLambertMaterial({
    color: STRAW_W, transparent: true, opacity: 0.92, depthWrite: false,
  });
  /* ROUND 12 (b142): 0.62 x 0.075 at up to 1.3x read as loose GOLDEN PLANKS
     lying on the dirt in shots/farm-095239-18418-02.png, not as straw. The
     wisp is a third shorter and a third narrower now, and the size jitter is
     tighter, so a swath edge is a fringe of straw instead of a row of boards. */
  const straw = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.024, 0.052), smat, SF);
  straw.name = `tractorStraw`;
  straw.frustumCulled = false;
  straw.castShadow = false;
  straw.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  straw.visible = false;
  root.add(straw);
  Tractor.straw = straw;
  initStraw();

  const tr = buildTrailer();
  tr.name = `tractorTrailer`;
  root.add(tr);
  Tractor.trailer = tr;

  root.visible = false;
  Tractor.root = root;
  Tractor.built = true;
  if (scene) scene.add(root);
  return root;
}

/* ---------------------------------------------------------------------
   exhaust puffs - one pooled InstancedMesh, no allocation
--------------------------------------------------------------------- */
const PF = 22;
const pPos = new Float32Array(PF * 3);
const pVel = new Float32Array(PF * 3);
const pLife = new Float32Array(PF);
const pSize = new Float32Array(PF);
let pCur = 0;
const _d = new THREE.Object3D();

function initPuffs() {
  if (!Tractor.puffs) return;
  for (let i = 0; i < PF; i++) { pLife[i] = 0; pSize[i] = 1; }
  _d.position.set(0, 0, 0);
  _d.scale.setScalar(0);
  _d.updateMatrix();
  for (let i = 0; i < PF; i++) Tractor.puffs.setMatrixAt(i, _d.matrix);
  Tractor.puffs.instanceMatrix.needsUpdate = true;
}

/* ROUND 7 (b122): world wind plus a travel lean, so the plume leans with
   the direction of travel instead of drifting straight up. */
function spawnPuff(x, y, z, wx, wz, pow) {
  let i = -1;
  for (let k = 0; k < PF; k++) {
    const j = (pCur + k) % PF;
    if (pLife[j] <= 0) { i = j; break; }
  }
  if (i < 0) return;
  const p = pow || 0;
  pCur = (i + 1) % PF;
  pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z;
  pVel[i * 3] = (Math.random() - 0.5) * 0.3 + wx * 0.5;
  pVel[i * 3 + 1] = 1.1 + Math.random() * 0.7 + p * 0.8;
  pVel[i * 3 + 2] = (Math.random() - 0.5) * 0.3 + wz * 0.5;
  pLife[i] = 0.8 + Math.random() * 0.4 + p * 0.3;
  /* ROUND 20 (row A1): a third of the old size. The old 0.45-0.95 base under a 3.7x age ramp made
     a 1.2 m cube; this makes 0.33 m at the oldest, which at 10 m is 24 px of warm grey - a wisp. */
  pSize[i] = (0.20 + Math.random() * 0.20) * (1 + p * 0.5);
}

/* ROUND 20 (row A1): the exhaust gets its OWN, wider lens fade than the wheel dust. The dust is
   kicked up at the wheels behind the machine and the chase camera is 9-11 m back from it, so the
   shared 7.5 m fade never touches it; the plume rises through the camera's own height and sits
   over the cab. This one starts dissolving at 13 m and is gone inside 6 m, so from the chase cam
   the stack throws a faint wisp and from 20 m (the high view, on foot) it is a full plume. */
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

function updatePuffs(dt, alive, cam) {
  const p = Tractor.puffs;
  if (!p) return;
  let live = 0;
  for (let i = 0; i < PF; i++) if (pLife[i] > 0) { live++; break; }
  /* nothing in the air: do not touch the buffer at all, and do not upload */
  if (live === 0) {
    if (p.visible) p.visible = false;
    return;
  }
  for (let i = 0; i < PF; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt;
    const b = i * 3;
    pPos[b] += pVel[b] * dt;
    pPos[b + 1] += pVel[b + 1] * dt;
    pPos[b + 2] += pVel[b + 2] * dt;
    pVel[b + 1] *= 1 - dt * 0.6;
    if (pLife[i] <= 0) _d.scale.setScalar(0);
    else {
      live++;
      /* ROUND 11: the stack rises through the chase camera's own height, so
         it dissolves near the lens exactly like the dust trail does. */
      _d.scale.setScalar(pSize[i] * (1 + (1.5 - pLife[i]) * 1.4)
        * puffFade(cam, pPos[b], pPos[b + 1], pPos[b + 2]));
    }
    _d.position.set(pPos[b], pPos[b + 1], pPos[b + 2]);
    _d.updateMatrix();
    p.setMatrixAt(i, _d.matrix);
  }
  p.instanceMatrix.needsUpdate = true;
  p.visible = !!alive && live > 0;
}

/* ---------------------------------------------------------------------
   ROUND 6 (b96): the dust trail. A pooled InstancedMesh of warm dust puffs
   kicked up behind the driving wheels. Typed arrays, one Object3D, no
   allocation per frame. `stepDust` also fades the whole trail with the
   distance from the farmer, so a 40 m shot is a hint of dust and not a
   cloud of blobs (the brief: "both fading with distance").
--------------------------------------------------------------------- */
/* ROUND 9 (b140). Round 8's trail was 26 pale puffs at 0.30 opacity of
   #cdb894 - the same hue and value as the golden wheat it is kicked up in
   front of, so at 25 km/h behind the machine there was nothing to see
   (shots/farm-074029-36983-01.png). The pool is 40 puffs now, the dust is a
   step darker and warmer than the wheat (so it reads as soil, not as more
   wheat), the straw spray is a step paler, the puffs are a third bigger and
   the trail sits at 0.52 opacity while the farmer is in the cab. */
const DF = 40;
const dPos = new Float32Array(DF * 3);
const dVel = new Float32Array(DF * 3);
const dLife = new Float32Array(DF);
const dMax = new Float32Array(DF);
const dSize = new Float32Array(DF);
let dCur = 0;

const DUST_C = new THREE.Color(0x9a7a4e);
const STRAW_C = new THREE.Color(0xead9a4);

function initDust() {
  if (!Tractor.dust) return;
  for (let i = 0; i < DF; i++) { dLife[i] = 0; dSize[i] = 1; }
  _d.position.set(0, -50, 0);
  _d.scale.setScalar(0);
  _d.updateMatrix();
  for (let i = 0; i < DF; i++) Tractor.dust.setMatrixAt(i, _d.matrix);
  for (let i = 0; i < DF; i++) Tractor.dust.setColorAt(i, DUST_C);
  Tractor.dust.instanceMatrix.needsUpdate = true;
  if (Tractor.dust.instanceColor) Tractor.dust.instanceColor.needsUpdate = true;
}

/* ROUND 8 (b122): `straw` throws a pale chaff bit instead of dust - the same
   pool, a different instance colour, so the machine leaves a straw spray
   behind it as well as a dust trail. */
function spawnDust(x, y, z, vx, vz, load, straw) {
  let i = -1;
  for (let k = 0; k < DF; k++) {
    const j = (dCur + k) % DF;
    if (dLife[j] <= 0) { i = j; break; }
  }
  if (i < 0) return;
  dCur = (i + 1) % DF;
  dPos[i * 3] = x; dPos[i * 3 + 1] = y; dPos[i * 3 + 2] = z;
  dVel[i * 3] = vx + (Math.random() - 0.5) * 0.5;
  dVel[i * 3 + 1] = straw ? 0.7 + Math.random() * 0.8 : 0.35 + Math.random() * 0.5 + load * 0.3;
  dVel[i * 3 + 2] = vz + (Math.random() - 0.5) * 0.5;
  dMax[i] = dLife[i] = straw ? 0.7 + Math.random() * 0.5 : 0.9 + Math.random() * 0.7;
  dSize[i] = straw ? 0.26 + Math.random() * 0.20 : 0.50 + Math.random() * 0.45 + load * 0.3;
  if (Tractor.dust.setColorAt) {
    Tractor.dust.setColorAt(i, straw ? STRAW_C : DUST_C);
    if (Tractor.dust.instanceColor) Tractor.dust.instanceColor.needsUpdate = true;
  }
}

/* ROUND 11 (task 3, DESIGN 29.3 "the chase camera ... nothing blocks the
   view"). The round-9 trail at 0.52 opacity with puffs grown to 3.5x is a
   correct dust trail and a broken chase camera: the camera sits 8-10 m
   behind the machine, the dust is kicked up exactly there, and a 1.2 m slab
   3 m from the lens is 400 px of pale pink across the frame
   (shots/farm-090026-15390-01.png). A particle system may not own the view.
   Fix, per instance and for free: a puff within DUST_FADE of the camera
   shrinks to nothing, so the trail dissolves as the lens passes through it
   instead of pasting over the machine. Nothing else changes - from 20 m,
   from the high view and on foot the trail is exactly as thick as round 9. */
const DUST_FADE = 7.5;      /* full size beyond this, zero inside 2.5 m */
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

function stepDust(dt, dist, cam) {
  const p = Tractor.dust;
  if (!p) return;
  let live = 0;
  for (let i = 0; i < DF; i++) if (dLife[i] > 0) { live++; break; }
  if (live === 0) {
    if (p.visible) p.visible = false;
    return;
  }
  for (let i = 0; i < DF; i++) {
    if (dLife[i] <= 0) continue;
    dLife[i] -= dt;
    const b = i * 3;
    dPos[b] += dVel[b] * dt;
    dPos[b + 1] += dVel[b + 1] * dt;
    dPos[b + 2] += dVel[b + 2] * dt;
    dVel[b + 1] *= 1 - dt * 0.9;
    if (dLife[i] <= 0) _d.scale.setScalar(0);
    else {
      const age = 1 - dLife[i] / dMax[i];
      _d.scale.setScalar(Math.max(0, dSize[i] * (0.6 + age * 2.2)) * camFade(cam, dPos[b], dPos[b + 1], dPos[b + 2]));
    }
    _d.position.set(dPos[b], dPos[b + 1], dPos[b + 2]);
    _d.updateMatrix();
    p.setMatrixAt(i, _d.matrix);
  }
  p.instanceMatrix.needsUpdate = true;
  /* the trail thins out with distance from the farmer */
  p.material.opacity = 0.52 * Math.max(0.12, Math.min(1, 1 - dist / 55));
  p.visible = live > 0;
}

/* ---------------------------------------------------------------------
   ROUND 10 (b141, row G12): the straw that LIES at the edges of the swath.

   Round 8's spray (spawnDust with `straw`) is chaff in the AIR - puffs that
   rise, drift and die in under a second, which is exactly right for "dust
   and chaff behind at speed" and exactly wrong for "straw lying at its
   edges": nothing settles. This is a second small pool of flat wisps laid on
   the ground along the two edges of the cut, one per cutter end every 0.16 s
   while the bar is down, that live for 14 s and shrink away at the end. They
   are the line the eye reads as "the tractor has been here": a pale straw
   ribbon on both sides of the mown strip, visible from the chase camera and
   from the high view.
   One InstancedMesh, one draw call, typed arrays, no per-frame allocation.
--------------------------------------------------------------------- */
const SF = 150;
const sPos = new Float32Array(SF * 3);
const sYaw = new Float32Array(SF);
const sLife = new Float32Array(SF);
const sMax = new Float32Array(SF);
const sSize = new Float32Array(SF);
let sCur = 0;
const STRAW_W = 0xcbb079;

function initStraw() {
  if (!Tractor.straw) return;
  for (let i = 0; i < SF; i++) { sLife[i] = 0; sSize[i] = 1; sYaw[i] = 0; }
  _d.position.set(0, -60, 0);
  _d.scale.setScalar(0);
  _d.updateMatrix();
  for (let i = 0; i < SF; i++) Tractor.straw.setMatrixAt(i, _d.matrix);
  Tractor.straw.instanceMatrix.needsUpdate = true;
}

function spawnStraw(x, y, z, yaw) {
  let i = -1;
  for (let k = 0; k < SF; k++) {
    const j = (sCur + k) % SF;
    if (sLife[j] <= 0) { i = j; break; }
  }
  if (i < 0) return;
  sCur = (i + 1) % SF;
  sPos[i * 3] = x; sPos[i * 3 + 1] = y; sPos[i * 3 + 2] = z;
  sYaw[i] = yaw + (Math.random() - 0.5) * 0.5;
  sMax[i] = sLife[i] = 12 + Math.random() * 4;
  sSize[i] = 0.7 + Math.random() * 0.6;
}

function stepStraw(dt) {
  const p = Tractor.straw;
  if (!p) return;
  let live = 0;
  for (let i = 0; i < SF; i++) if (sLife[i] > 0) { live++; break; }
  if (live === 0) {
    if (p.visible) p.visible = false;
    return;
  }
  for (let i = 0; i < SF; i++) {
    if (sLife[i] <= 0) continue;
    sLife[i] -= dt;
    let s = sSize[i];
    if (sLife[i] <= 0) s = 0;
    else if (sLife[i] < 3) s *= sLife[i] / 3;      /* shrink away, no pop */
    _d.position.set(sPos[i * 3], sPos[i * 3 + 1], sPos[i * 3 + 2]);
    _d.rotation.set(0, sYaw[i], 0);
    _d.scale.set(s, 1, s);
    _d.updateMatrix();
    p.setMatrixAt(i, _d.matrix);
  }
  p.instanceMatrix.needsUpdate = true;
  p.visible = live > 0;
}

/* one wheel's contact patch, in world space: machine (mx, my, mz) where
   +Z is BACK, so the world point is root + right*mx - forward*mz */
function wheelWorld(mx, mz, out) {
  const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw);
  out.x = st.x + cy * mx - (-sy) * mz;
  out.z = st.z - sy * mx - (-cy) * mz;
  return out;
}
const _ww = { x: 0, z: 0 };

/* ---------------------------------------------------------------------
   caps and upgrades (data.js: widecutter, hopper, bigtrailer, engine)
--------------------------------------------------------------------- */
function disposeGroup(g) {
  g.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  while (g.children.length) g.remove(g.children[0]);
}

function syncCaps(m) {
  const want = has(`widecutter`) ? 5 : 3;
  if (want !== Tractor.cutter) {
    disposeGroup(Tractor.cutterG);
    Tractor.reel = buildCutter(Tractor.cutterG, want);
    Tractor.cutter = want;
  }
  /* hud reads m.cutter for its machine card, so tell it the truth */
  m.cutter = Tractor.cutter;
  const cap = has(`bigtrailer`) ? 12000 : 6000;
  if (m.trailerCap !== cap) m.trailerCap = cap;
  if (typeof m.speedMul !== `number` || !m.speedMul) m.speedMul = has(`engine`) ? 1.4 : 1;
}

/* ---------------------------------------------------------------------
   put the machine somewhere; the trailer goes behind it
--------------------------------------------------------------------- */
export function place(x, z, yaw) {
  st.x = x; st.z = z; st.y = groundAt(x, z); st.yaw = yaw || 0;
  st.speed = 0;
  st.havePrev = false;
  const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
  st.tx = st.x - fx * (DIM.hitchZ + DIM.towLen);
  st.tz = st.z - fz * (DIM.hitchZ + DIM.towLen);
  st.tyaw = st.yaw;
  /* the state object is the one everybody else reads, so write through */
  const m = Deps.S.machines ? Deps.S.machines.tractor : null;
  if (m && m.pos) {
    m.pos.x = st.x; m.pos.y = st.y; m.pos.z = st.z;
    m.yaw = st.yaw; m.speed = 0;
  }
}

/* the machine was dragged along by a teleport: park it just ahead and a
   little to the right, so the towed trailer does not land on top of him
   and E reaches the cab straight away */
function followPlayer(P) {
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
  const rx = Math.cos(P.yaw), rz = -Math.sin(P.yaw);
  place(P.pos.x + fx * 4.0 + rx * 3.4, P.pos.z + fz * 4.0 + rz * 3.4, P.yaw);
}

/* ---------------------------------------------------------------------
   the trailer: its axle may only slide along its own axis, so it trails
   the drawbar the way a real trailer does
--------------------------------------------------------------------- */
function followTrailer() {
  const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
  const hx = st.x - fx * DIM.hitchZ;
  const hz = st.z - fz * DIM.hitchZ;
  const H = DIM.towLen;
  const tfx = -Math.sin(st.tyaw), tfz = -Math.cos(st.tyaw);
  const dx = hx - st.tx, dz = hz - st.tz;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 0.05) {
    st.tx = hx + fx * H; st.tz = hz + fz * H; st.tyaw = st.yaw;
  } else {
    const nty = Math.atan2(-dx / d, -dz / d);
    const nfx = -Math.sin(nty), nfz = -Math.cos(nty);
    const along = (hx - nfx * H - st.tx) * tfx + (hz - nfz * H - st.tz) * tfz;
    st.tx += tfx * along;
    st.tz += tfz * along;
    st.tyaw = nty;
  }
  const t = Tractor.trailer;
  if (t) {
    t.position.set(st.tx, groundAt(st.tx, st.tz), st.tz);
    t.rotation.y = st.tyaw;
  }
}

/* the machine:tank payload and the mow options are reused: emitting and
   mowing every frame must not allocate */
const tankMsg = { kind: `tractor`, fill: 0, cap: 6000, trailer: 0, trailerCap: 6000 };
const MOW = { yield: false };
const rideObj = { x: 0, y: 0, z: 0, yaw: 0 };

/* the trailer is full and there is no hopper: the excess goes on the
   ground, and the player is told at most once every 40 seconds */
function spill() {
  st.spillT -= 1;
  if (st.spillT > 0) return;
  st.spillT = 40;
  play(`error`);
  emit(`toast`, { title: `Trailer full`, text: `Sell the grain at the farm trailer`, kind: `warn` });
}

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
  const m = S.machines ? S.machines.tractor : null;

  /* no machine: hide it and make sure nobody is still sitting in it */
  if (!m) {
    const r0 = Tractor.root;
    if (r0 && r0.visible) r0.visible = false;
    Tractor.bound = null;
    Tractor.ride = null;
    if (P.inVehicle === `tractor`) { P.inVehicle = null; setEngine(0, 0); }
    return;
  }

  let root = Tractor.root;
  if (!root && Tractor.built) return;

  /* rebind when the state object is replaced: a new game or a load */
  if (Tractor.bound !== m) {
    Tractor.bound = m;
    build(sceneRef);
    if (!m.pos || typeof m.pos.x !== `number`) place(20, 2, 0);
    else {
      st.x = m.pos.x; st.z = m.pos.z; st.yaw = m.yaw || 0;
      st.y = groundAt(st.x, st.z); st.speed = 0; st.havePrev = false;
      const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
      st.tx = st.x - fx * (DIM.hitchZ + DIM.towLen);
      st.tz = st.z - fz * (DIM.hitchZ + DIM.towLen);
      st.tyaw = st.yaw;
    }
    if (typeof m.tank !== `number`) m.tank = 0;
    if (typeof m.trailer !== `number`) m.trailer = 0;
    if (typeof m.tankCap !== `number` || !m.tankCap) m.tankCap = 6000;
    if (typeof m.trailerCap !== `number` || !m.trailerCap) m.trailerCap = 6000;
    if (typeof m.speedMul !== `number` || !m.speedMul) m.speedMul = 1;
    if (typeof m.mode !== `string`) m.mode = `idle`;
  }
  if (!m.pos) return;
  root = Tractor.root;
  if (!root) return;
  syncCaps(m);

  const riding = P.inVehicle === `tractor`;

  /* A teleport with the farmer sitting in the cab drags the machine along,
     or he would be left 200 m away in a cab that is not there. A teleport
     on foot must NOT drag it: DESIGN 21.5. In round 2 this fired for every
     DBG.tp and put a red box in half of every world screenshot the
     orchestrator took (-96,-120), (150,-60) and (-72,110). */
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
  if (riding && !S.paused && I) {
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
  Tractor.mdx = st.mdx; Tractor.mdy = st.mdy;

  const mul = m.speedMul || 1;
  const maxF = 4.9 * mul * (boost ? 1.35 : 1);
  const maxR = 2.0 * mul;
  const target = thr > 0 ? maxF : (thr < 0 ? -maxR : 0);
  st.speed += (target - st.speed) * (1 - Math.exp(-dt * (thr !== 0 ? 2.6 : 3.4)));
  if (brake) {
    st.speed *= Math.exp(-dt * 7);
    if (Math.abs(st.speed) < 0.05) st.speed = 0;
  }
  if (thr === 0 && Math.abs(st.speed) < 0.015) st.speed = 0;

  /* steering: 1.6 rad/s, and only while the wheels are turning */
  const sf = Math.min(1, Math.abs(st.speed) / 1.1);
  const dir = st.speed >= 0 ? 1 : -1;
  st.yaw += steer * 1.6 * sf * dir * dt;
  if (st.yaw > Math.PI) st.yaw -= Math.PI * 2;
  else if (st.yaw < -Math.PI) st.yaw += Math.PI * 2;

  const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);
  if (st.speed !== 0) {
    m.pos.x += fx * st.speed * dt;
    m.pos.z += fz * st.speed * dt;
    collide(m.pos, MACHINE_R);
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
  Tractor.body.position.set(st.x, st.y, st.z);
  Tractor.body.rotation.y = st.yaw;
  st.wheel += (st.speed * dt) / DIM.rearR;
  for (let i = 0; i < Tractor.wheels.length; i++) {
    const w = Tractor.wheels[i];
    w.mesh.rotation.x = st.wheel * (DIM.rearR / w.r);
  }
  const cutting = riding && Math.abs(st.speed) > 0.05;
  st.reel += dt * (cutting ? 9 : 0.5);
  if (Tractor.reel) Tractor.reel.rotation.x = st.reel;
  for (let i = 0; i < Tractor.trailerAxles.length; i++) {
    Tractor.trailerAxles[i].rotation.x = st.wheel * 1.5;
  }

  /* ---- the trailer trails the drawbar ------------------------------- */
  followTrailer();

  /* ---- the cutter: one mowSegment along the front edge, every frame - */
  let cut = 0;
  let edgeX = st.x + fx * DIM.cutZ;
  let edgeZ = st.z + fz * DIM.cutZ;
  if (cutting) {
    if (!st.havePrev) { st.prevX = edgeX; st.prevZ = edgeZ; st.havePrev = true; }
    const moved = Math.abs(edgeX - st.prevX) + Math.abs(edgeZ - st.prevZ);
    if (moved > 0.004) {
      cut = mowSegment(st.prevX, st.prevZ, edgeX, edgeZ, Tractor.cutter, MOW);
      st.prevX = edgeX; st.prevZ = edgeZ;
    }
    if (cut > 0) {
      /* one clump is one unit of grain, the same as a hand cut pile */
      m.tank += cut;
      if (m.tank > m.tankCap) {
        /* the hopper keeps the overflow; without it the excess is dropped */
        if (!has(`hopper`)) spill();
        m.tank = m.tankCap;
      }
      m.mode = `cut`;
      if (S.quality !== `low`) dodge(st.x, st.z, 4.2);
    }
  } else {
    st.havePrev = false;
    if (m.mode !== `full`) m.mode = riding ? `idle` : `parked`;
  }

  /* ---- the tank drains through the chute into the trailer ----------- */
  if (m.tank > 0) {
    const space = m.trailerCap - m.trailer;
    const put = Math.min(m.tank, 300 * dt, Math.max(0, space));
    if (put > 0) { m.trailer += put; m.tank -= put; }
  }
  /* ROUND 15 (task 3): the live state object carries the trailer load, so a
     probe can prove "the trailer fills" without reaching into S */
  st.trailer = m.trailer;
  st.tank = m.tank;
  st.mode = m.mode;
  if (m.trailer >= m.trailerCap - 0.5) {
    m.trailer = m.trailerCap;
    m.mode = `full`;
  }

  /* ---- the hopper empties itself beside the farm trailer ------------ */
  st.autoT -= dt;
  if (has(`hopper`) && m.tank > 1 && st.autoT <= 0) {
    st.autoT = 1;
    const f = pointOf(`sellPoint`);
    if (f && f.pos) {
      const dx = st.x - f.pos.x, dz = st.z - f.pos.z;
      if (dx * dx + dz * dz < 100) {
        const n = Math.round(m.tank);
        m.tank = 0;
        pay(n);
        play(`pour`);
      }
    }
  }

  /* ---- the pile, the lights, the puffs ------------------------------ */
  const fill = m.trailerCap > 0 ? m.trailer / m.trailerCap : 0;
  if (Tractor.pile) {
    Tractor.pile.visible = fill > 0.004;
    Tractor.pile.scale.y = 0.05 + fill * 1.5;
  }
  const night = S.t > 0.74 || S.t < 0.26;
  const hi = S.quality !== `low`;
  if (Tractor.cabLight) {
    /* only with somebody in the seat (round 4, b70): a parked cab lamp
       turns the tractor into a glowing box from outside and blows out the
       dash and the seat 0.5 m away from it. ROUND 9 (b139): the lamp is now
       0.4 m above the dash instead of 0.6, so it needs less - and at night
       it climbs to 4.6 so the cab interior is lit and not black. */
    const lit = hi && riding && (night || S.t > 0.66 || S.t < 0.30);
    Tractor.cabLight.visible = lit;
    /* ROUND 13 (M1): 1.7 cd at 0.6 m from a cream liner is a floodlight - the
       round-13 night cab png had the roof liner and the visor at pure orange
       while the world outside was dark blue ("the lantern lights the interior"
       is not the same as the interior glows). A cab lamp is a small bulb in a
       2 m box: 0.6 cd at night, 0.7 by dusk, and the interior's readability by
       day still comes from its albedos. */
    Tractor.cabLight.intensity = lit ? (night ? 0.45 : 0.55) : 0;
  }
  if (Tractor.cabGlow) Tractor.cabGlow.visible = night || riding;

  st.puffT -= dt;
  /* ROUND 8 (b122): the plume THICKENS WITH SPEED. Round 7 keyed the rate to
     rpm alone, so a tractor at full throttle idled out the same smoke as one
     at a crawl; the rate and the size now both climb with |speed|. */
  const spd = Math.min(1, Math.abs(st.speed) / 6);
  const want = riding ? 5 + st.rpm * 16 + spd * 14 : 0;
  if (st.puffT <= 0 && want > 0) {
    st.puffT = 1 / want;
    const rx = Math.cos(st.yaw), rz = -Math.sin(st.yaw);
    const px = st.x - fx * 1.62 + rx * -0.72;
    const pz = st.z - fz * 1.62 + rz * -0.72;
    /* ROUND 7 (b122): the plume leans with the direction of travel */
    spawnPuff(px, st.y + 2.62, pz,
      (S.wind ? S.wind.x : 0) - fx * st.speed * 0.20,
      (S.wind ? S.wind.z : 0) - fz * st.speed * 0.20, spd);
  }
  updatePuffs(dt, riding, ctx && ctx.cam);

  /* ROUND 6 (b96): the dust trail behind the driving wheels. It only kicks
     up while the machine ROLLS, twice as thick while it is cutting, and the
     whole trail fades with the distance from the farmer. */
  st.dustT -= dt;
  const rolling = Math.abs(st.speed) > 0.5;
  if (st.dustT <= 0 && rolling) {
    st.dustT = cutting ? 0.042 : 0.085;
    const load = Math.min(1, Math.abs(st.speed) / 5) * (cutting ? 1 : 0.6);
    const back = -st.speed * 0.16;
    for (let s = -1; s <= 1; s += 2) {
      wheelWorld(s * 1.00, DIM.rearZ + 0.25, _ww);
      spawnDust(_ww.x, st.y + 0.16, _ww.z, fx * back, fz * back, load);
    }
    /* ROUND 8 (b122): and a straw spray off the same wheels - pale chaff
       flung back and out, thicker while the cutter is down. Same pool, a
       different instance colour, no extra draw call. */
    if (cutting || Math.abs(st.speed) > 3) {
      for (let s = -1; s <= 1; s += 2) {
        wheelWorld(s * 1.05, DIM.rearZ + 0.5, _ww);
        spawnDust(_ww.x, st.y + 0.30, _ww.z,
          fx * back * 1.6 + s * 0.5, fz * back * 1.6, load, true);
      }
    }
    /* ROUND 9 (b140): and off the TRAILER's axles. The chase camera sits
       behind the trailer, so the tractor's own wheel dust was hidden behind
       the load; the puffs that read in a "behind the machine" frame are the
       ones the trailer's wheels throw at the very back of the train. */
    for (let s = -1; s <= 1; s += 2) {
      wheelWorld(s * 0.95, 4.10, _ww);
      spawnDust(_ww.x, st.y + 0.16, _ww.z, fx * back * 1.2, fz * back * 1.2, load);
    }
  }
  const pDist = Math.sqrt(
    (st.x - P.pos.x) * (st.x - P.pos.x) + (st.z - P.pos.z) * (st.z - P.pos.z));
  stepDust(dt, pDist, ctx && ctx.cam);

  /* ROUND 10 (b141, row G12): straw lying at the EDGES of the swath. One wisp
     per cutter end every 0.16 s while the bar is down, laid flat on the
     ground a little outside the cut line so the mown strip has a pale straw
     ribbon on both sides instead of a hard edge against standing wheat. */
  st.strawT -= dt;
  if (cutting && st.strawT <= 0 && Tractor.straw) {
    st.strawT = 0.16;
    const rx = Math.cos(st.yaw), rz = -Math.sin(st.yaw);
    const half = Tractor.cutter * 0.5 + 0.16;
    for (let s = -1; s <= 1; s += 2) {
      const wx = edgeX + rx * half * s + (Math.random() - 0.5) * 0.3;
      const wz = edgeZ + rz * half * s + (Math.random() - 0.5) * 0.3;
      spawnStraw(wx, groundAt(wx, wz) + 0.035, wz, st.yaw + Math.PI * 0.5);
    }
  }
  stepStraw(dt);

  /* ---- the engine note ---------------------------------------------- */
  const rev = Math.min(1, Math.abs(st.speed) / (maxF || 1));
  const wantRpm = riding ? Math.max(0.22, rev * (boost ? 1 : 0.86)) : 0;
  st.rpm += (wantRpm - st.rpm) * (1 - Math.exp(-dt * 6));
  if (riding) {
    const load = Math.min(1, (thr !== 0 ? 0.55 : 0.12) + (cutting ? 0.35 : 0) + (brake ? 0.2 : 0));
    setEngine(st.rpm, load);
  }

  /* ---- the state the HUD and the minimap read ----------------------- */
  /* emitted only when the fill actually changes: core counts the
     fullTanks milestone from this event (state.js), so a tank that sits
     at the cap used to bump it three times a second */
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
  const seat = Tractor.seat;
  const rx = st.x + seat.x * Math.cos(st.yaw) + seat.z * Math.sin(st.yaw);
  const rz = st.z - seat.x * Math.sin(st.yaw) + seat.z * Math.cos(st.yaw);
  Tractor.enterPos.set(st.x, st.y + 1.15, st.z);
  if (riding) {
    /* ROUND 9 (b139): the farmer's FEET at st.y + 0.70, so with the sit
       pose's 0.14 drop his hips (the avatar's torso pivot is 0.80 above his
       feet) land on the seat cushion at 1.44 and his hat tops out at 2.57
       under the new 2.80 roof. Round 8 put his feet at 1.20, which stood him
       up through the roof. */
    rideObj.x = rx; rideObj.y = st.y + 0.70; rideObj.z = rz; rideObj.yaw = st.yaw;
    Tractor.ride = rideObj;
    /* the eye sits in the seat, level with the top of the windscreen */
    P.pos.set(rx, st.y + Tractor.camSeat.y, rz);
    P.yaw = st.yaw;
    P.speed = Math.abs(st.speed);
    P.onGround = true;
    P.gathering = false;
    P.swinging = 0;
  } else {
    Tractor.ride = null;
  }
}

/* ---------------------------------------------------------------------
   getting in and out
--------------------------------------------------------------------- */
export function enter() {
  const S = Deps.S;
  const P = S.player;
  const m = S.machines && S.machines.tractor;
  if (!m || P.inVehicle) return false;
  P.inVehicle = `tractor`;
  P.pos.set(st.x, st.y + BASE.eye, st.z);
  P.yaw = st.yaw;
  P.pitch = -0.05;
  if (hooks.view) hooks.view(P.viewMachines);
  emit(`machine:enter`, { kind: `tractor` });
  play(`chime`, { pitch: 1.5, gain: 0.4 });
  return true;
}

export function exit() {
  const S = Deps.S;
  const P = S.player;
  if (P.inVehicle !== `tractor`) return false;
  /* step out on the left, clear of the wheels and the trailer */
  const lx = st.x - Math.cos(st.yaw) * 2.2;
  const lz = st.z + Math.sin(st.yaw) * 2.2;
  st.speed = 0;
  P.inVehicle = null;
  P.pos.set(lx, groundAt(lx, lz) + BASE.eye, lz);
  P.yaw = st.yaw;
  P.pitch = 0;
  P.onGround = true;
  Tractor.ride = null;
  setEngine(0, 0);
  if (hooks.view) hooks.view(P.view);
  emit(`machine:exit`, { kind: `tractor` });
  play(`footstep`, { gain: 0.9 });
  return true;
}

export function toggle() {
  return Deps.S.player.inVehicle === `tractor` ? exit() : enter();
}

/* ---------------------------------------------------------------------
   ROUND 10 (b141, row G12): park a DBG-spawned machine in front of the
   player. `DBG.spawnTractor()` hard-codes (20, 2) in core's main.js - the
   machine store by the barn, 40 m from anywhere a test drives - so "E enters
   with a pill" and "drive through the home field" could not be proved from a
   cold spawn. index.js calls this on the `item:bought` event that
   DBG.spawnTractor() emits with price 0; a real purchase (price > 0), a save
   and a machine the player drove are all left exactly where they are
   (DESIGN 21.5). Returns true when it moved.
--------------------------------------------------------------------- */
export function aheadOfPlayer() {
  const S = Deps.S;
  const m = S.machines && S.machines.tractor;
  const P = S.player;
  if (!m || !m.pos || !P || !P.pos) return false;
  if (Math.abs(m.pos.x - 20) > 1e-6 || Math.abs(m.pos.z - 2) > 1e-6) return false;
  if (m.tank > 0 || m.trailer > 0) return false;
  if (P.inVehicle === `tractor`) return false;
  const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
  place(P.pos.x + fx * 4.0, P.pos.z + fz * 4.0, P.yaw);
  return true;
}

/* ---------------------------------------------------------------------
   unloading. State only ever sells the sack, so the trailer is handed
   over in sack sized bites and each one is sold: every grain is paid for
   and nothing is lost. Returns the grain that changed hands.
--------------------------------------------------------------------- */
function pay(n) {
  const S = Deps.S;
  const St = Deps.State;
  let grain = n;
  if (!St || typeof St.addGrain !== `function` || typeof St.sellAll !== `function`) {
    S.sack.grain += grain;
    return grain;
  }
  for (let i = 0; i < 14 && grain > 0; i++) {
    const cap = typeof St.sackCap === `function` ? St.sackCap() : S.sack.cap;
    const room = cap - S.sack.grain;
    const take = Math.min(room, grain);
    if (take <= 0) break;
    St.addGrain(take);
    grain -= take;
    St.sellAll();
  }
  return n - grain;
}

export function nearSell(r) {
  const m = Deps.S.machines && Deps.S.machines.tractor;
  if (!m || !m.pos) return false;
  const f = pointOf(`sellPoint`);
  if (!f || !f.pos) return false;
  const dx = m.pos.x - f.pos.x, dz = m.pos.z - f.pos.z;
  const rr = r || 12;
  return dx * dx + dz * dz <= rr * rr;
}

export function canUnload() {
  const m = Deps.S.machines && Deps.S.machines.tractor;
  if (!m || !nearSell(12)) return false;
  const grain = Math.round(m.trailer) + (has(`hopper`) ? Math.round(m.tank) : 0);
  return grain > 0;
}

export function unloadNearby() {
  const S = Deps.S;
  const m = S.machines && S.machines.tractor;
  if (!m || !canUnload()) return 0;
  const hopper = has(`hopper`);
  const n = Math.round(m.trailer) + (hopper ? Math.round(m.tank) : 0);
  m.trailer = 0;
  if (hopper) m.tank = 0;
  m.mode = `idle`;
  const paid = pay(n);
  play(`pour`);
  return paid;
}

export function setQuality(q) {
  if (Tractor.cabLight && q === `low`) {
    Tractor.cabLight.visible = false;
    Tractor.cabLight.intensity = 0;
  }
}

/* the state object carries the module API too, so DBG can drive any of it */
Tractor.init = init;
Tractor.update = update;
Tractor.build = build;
Tractor.place = place;
Tractor.enter = enter;
Tractor.exit = exit;
Tractor.toggle = toggle;

/* ROUND 13 (M1). The cab view's argument has been going round in circles for
   four rounds because nobody could say, in pixels, where the driver's own
   dash and the machine's own reel land in the frame. This projects five
   points - the reel's top, the dash's top near edge, the wheel's top, the
   windscreen's top and the eye itself - through the LIVE render camera into
   1280x720 pixels. Run it from the cab view and the numbers settle it:
   anything whose y is under 720 - 20 is in frame, and the reel "owns" the
   bottom (720 - reelTop.y) pixels. Nothing here runs in the game loop. */
Tractor.cabProbe = function () {
  const cam = (typeof window !== 'undefined' && window.DBG) ? window.DBG.camera : null;
  if (!cam || !Tractor.root) return null;
  /* the yaw lives on Tractor.body, not on root (tractor.js:1069), so the
     probe has to go through body or every point comes out rotated by -yaw */
  const holder = Tractor.body || Tractor.root;
  cam.updateMatrixWorld(true);
  holder.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const pts = [
    ['reelTop', 0, DIM.reelY + DIM.reelR, -DIM.reelZ],
    ['dashTop', -0.16, 1.89, -0.19],
    ['wheelTop', -0.34, 2.02, -0.22],
    ['glassTop', 0, 2.79, -0.30],
    ['eye', -0.30, 2.38, 0.62],
  ];
  const out = { fov: +cam.fov.toFixed(1), inVehicle: Deps.S.player.inVehicle, px: {} };
  for (let i = 0; i < pts.length; i++) {
    v.set(pts[i][1], pts[i][2], pts[i][3]);
    holder.localToWorld(v);
    v.project(cam);
    out.px[pts[i][0]] = [Math.round((v.x + 1) * 640), Math.round((1 - v.y) * 360)];
  }
  return out;
};
Tractor.aheadOfPlayer = aheadOfPlayer;
Tractor.canUnload = canUnload;
Tractor.unloadNearby = unloadNearby;
Tractor.nearSell = nearSell;
Tractor.setQuality = setQuality;
Tractor.state = st;
