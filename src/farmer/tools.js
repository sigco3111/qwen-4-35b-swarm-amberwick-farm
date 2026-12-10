/* =====================================================================
   games/farm/src/farmer/tools.js     owner: farmer

   The scythe and the swing - the most satisfying 0.4 seconds in the game.

   A chunky voxel scythe held lower right in first person: a wooden shaft,
   a curved steel blade with a dark edge, two grips and the farmer's two
   arms. Idle sway follows the mouse and the walk bob. The swing is
   wind-up 0.10 s, arc 0.14 s, recover 0.18 s (0.32 s with Oiled Hinges),
   with a 3 degree camera dip, a small yaw sweep across the arc, swoosh at
   the start and crunch when the cut lands. At the arc moment it calls
   Crops.cutArc(playerPos, forward, radius, halfAngle).

   The model is merged into two meshes (body + blade) so the whole
   viewmodel costs two draw calls, and nothing allocates per frame.

   DESIGN 20.5: at rest the tool sits in the LOWER RIGHT corner - a small
   readable prop, not a pole across the view. VM holds the rest pose; the
   centre 20 % of the screen (the crosshair) stays free of it.

   ROUND 4 (c44) rebuilt the model as a real scythe - a 1.4 m snath with a
   gentle bow, two nibs (grips), a steel collar and a 0.55 m curved blade
   with a bright ground edge on its inner side - and it is drawn with an
   UNLIT, vertex-coloured material whose shading is baked at build time
   (vox.shadeList). The world's lights cannot reach it any more, so the
   night lantern at the farmer's belt - 0.9 m from the viewmodel - can no
   longer blow it out into a glowing orange ribbon: the emissive is zero at
   every time of day and `viewTint()` below is the only light dial there is.
===================================================================== */
import * as THREE from 'three';
import { Deps, World, Hud, scythe, rhythmMul, cutArc, gatherAt, play, has } from './env.js';
import { COL, box, limb, assemble, lambert, shadeList, basicVC, lanternList, paint } from './vox.js';

/* ROUND 5 (c57). The palette, and nothing in this file is darker than
   #1a1a1a (DESIGN 23.2 row 9). Blade steel: a mid body, a BRIGHT ground
   edge on the concave (cutting) side and a dark spine on the convex back,
   so at 4 m and at 0.5 m it reads as forged steel and never as a grey
   smear. Wood: warm ash #8a6236 with a darker underside. Hands: leather
   gloves #c08a5a with a darker cuff - no orange, no red, no loose boxes. */
/* ROUND 8 (b129, DESIGN 26.8). The viewmodel palette the orchestrator named,
   verbatim, so the steel and the leather read the same at 0.5 m as in the
   brief: a THREE-STEP steel ramp - #8f9aa6 on the lit (cutting) edge,
   #5d6672 through the body, #3a414c on the spine - plus one bright 1 px
   sliver (#e2e9f0) laid on the very edge so the blade has a highlight line
   and not just a gradient. Round 7's #9aa4ae/#e6ecf2/#59616b was a pale
   grey crescent: three tones within 12 lum of each other, so at arm's
   length it was one shape. These three are 40 lum apart.
   Ash handle #8a6a3c with three darker wrap bands; gloves #7a5a34 leather
   with a #5d4326 cuff. */
const STEEL_L = 0x93a0ad;   /* the lit edge band (the cutting side) */
const STEEL_M = 0x5a636f;   /* the body */
/* ROUND 11: land's row A3 measures the spawn yard box and finds its
   sub-30-lum pixels are the viewmodel's darkest faces (API.md, land ->
   farmer). The spine and the finger bed were the two darkest hexes on the
   tool; one step up each lifts them over 30 without touching the mid or lit
   bands, so the three-step steel ramp and the glove's value steps survive. */
const STEEL_D = 0x39404a;   /* the spine */
const STEEL_E = 0xf0f6fb;   /* the bright cutting edge - its own mesh (F11) */
const STEEL_C = 0x767f8a;   /* the collar the blade is bolted to */
/* ROUND 15 (P11). The blade is a ribbon now (buildBlade below) and a ribbon
   is painted in BANDS, not in boxes: four value steps across the width, on
   both faces, with a rim on each side. Round 13's eleven boxes put the same
   four values on eleven separate slabs, so every band arrived broken into
   steps and the whole blade read as one flat grey crescent at arm's length.
   These five are the bands, top to bottom: a near-black spine, a mid body,
   a light ground bevel and the bright cutting edge, plus the two rim
   hexes. They are 40-70 lum apart, which is what a forged blade looks like
   in sun. */
const RB_SPINE = 0x232830;  /* the spine band and its ridge wall */
const RB_BODY = 0x66707c;   /* the body */
const RB_BEV = 0xb0bcc9;    /* the ground bevel between body and edge */
const RB_EDGE = 0xf4f9ff;   /* the cutting edge - one unbroken bright line */
const RB_RIMD = 0x171b21;   /* the spine's rim, the darkest line on the tool */
const RB_RIME = 0xdde8f2;   /* the edge's rim: the glint seen from the side */
/* ROUND 13 (F5). The orchestrator played the game and read "a flat grey
   crescent on a brown cylinder". Two of the three causes were palette:
   round 8's ash #8a6a3c is a LIGHT tan, so the snath read as a broom
   handle, and the steel's three bands sat within 40 lum of each other at
   the viewmodel's baked ambient, so the blade read as one grey shape.
   A scythe's snath is dark stained beech, and a forged blade's spine is
   nearly black against a mirror edge. These are the values the new model
   is built on; every one is commented with what it reads against. */
const WOOD = 0x4a3620;      /* dark stained beech - the snath's body */
const WOOD_T = 0x6d4f2e;    /* its lit top face (the sun side) */
const WOOD_D = 0x2a1c10;    /* its underside and the grain lines */
const WRAP = 0x241a10;      /* the two leather grip wraps - near black */
const WRAP_T = 0x4a3826;    /* the lit top edge of a wrap */
/* ROUND 10 (b141, DESIGN 28.3 "the hands and the machines"). Round 8 named
   these four hexes and they were RIGHT for a hand seen at 4 m in third
   person; in the FIRST PERSON viewmodel they were the whole failure. The
   orchestrator's frame (shots/farm-074943-45501-03.png) reads "a brown box
   with a grey blade and no hand", and the reason is arithmetic: the ash
   snath is #8a6a3c (rel. lum 0.42) and the glove was #7a5a34 (0.34) - the
   hand was DARKER than the bar it grips, so the two merged into one brown
   mass and the fingers, the thumb and the cuff had nothing to read against.
   A glove is pale tan leather; the wood is the dark thing. These four are
   the same leather family one and a half steps UP, with the shadow line
   still the darkest thing on the hand:
       lit  #dcae74   the knuckles, the thumb, the finger tops
       mid  #c08a52   the back of the hand
       shade #8a5f34  the far side, the cuff
       bed  #54381f   the shadow line between the fingers and under the grip
   Nothing here is under #2a2a2a (DESIGN 24.4). */
const GLOVE = 0xb98a54;
const GLOVE_L = 0xd8b078;   /* the lit side: knuckles, thumb, finger tops */
const GLOVE_D = 0x8a6238;   /* cuff, the shadow side of the hand */
const GLOVE_S = 0x5c4026;   /* the shadow line between the fingers (round 11:
                               one step up, land's A3 sub-30 lum pixels) */
/* ROUND 13 (F5). Round 12's forearm ended in a saturated red shirt sleeve
   (#8b3128) and the orchestrator read it as "one red box" pinned to the
   corner of the frame. A forearm in a viewmodel is a silhouette, not a
   costume: it goes dark leather (a bracer) into a dark olive canvas sleeve,
   both a third of the value of the glove, so the HAND is the brightest
   thing on the arm and the arm reads as an arm leading out of the frame. */
const BRACE = 0x453529;     /* leather bracer on the forearm */
const SLEEVE = 0x5d4c34;    /* khaki canvas sleeve */
const SLEEVE_L = 0x77633f;  /* its lit top face - the step that kills the red brick */
const SLEEVE_D = 0x3b3020;  /* its shadow side and the cuff at the elbow */
/* ROUND 10: the swoosh. One additive warm streak laid along the arc the
   blade has just swept - not a third blade ghost, a light.
   ROUND 12 (W9a): "the streak must not leave a black or white bar across the
   frame". Round 10's sector ran from r 0.055 to r 0.285 at 0.46 opacity, which
   over a golden-hour sky is a 200 px pale sheet (shots/farm-093906-60889-03).
   It is now a THIN band that hugs the radius the blade actually sweeps, warmer
   and at 60 % of the alpha, so it reads as a swoosh behind the edge. */
const STREAK = 0xffbe66;

/* the third person scythe on the farmer's hip: lit by the world, like
   everything else he carries */
let bodyMat = null;
let bladeMat = null;
/* the first person viewmodel: unlit, baked shading, zero emissive.
   ROUND 13 (F11): FOUR materials instead of two. One multiplier for the
   whole viewmodel cannot say "the steel catches a cool moon rim while the
   wood keeps the lantern's warm light", so wood, steel, the cutting edge
   and the glove each own a MeshBasicMaterial and viewLight() turns all
   four per frame. Five unlit draws for the whole tool. */
let vmMats = null;

function materials(vm) {
  if (vm) {
    if (!vmMats) {
      vmMats = { wood: basicVC(), steel: basicVC(), edge: basicVC(), hand: basicVC() };
      for (const k in vmMats) {
        vmMats[k].color.setRGB(1, 1, 1);
        /* ROUND 15: the blade is a ribbon of flat triangles now and the tool
           turns through 1.06 rad of roll in a stroke, so a face that points
           away at rest must not vanish mid-swing. DoubleSide costs nothing
           here (the viewmodel casts no shadow) and it is what keeps the
           ribbon solid from every angle of the sweep. */
        vmMats[k].side = THREE.DoubleSide;
      }
    }
    return vmMats;
  }
  if (!bodyMat) {
    bodyMat = lambert(true);
    bladeMat = lambert(true);
  }
  return { bodyMat: bodyMat, bladeMat: bladeMat };
}

/* the viewmodel must not be culled or shadowed: it hangs off the camera */
function viewMesh(list, mat) {
  const m = assemble(list, mat, false);
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

/* ---------------------------------------------------------------------
   the scythe (ROUND 5, c57). Model space:

     +X  along the snath, from the collar (x 0) to the free top end (1.44)
     +Y  the bow side of the snath and the blade's spine
     +Z  the flat of the blade - the side the camera looks at
     the origin sits on the snath at the collar, where the blade bolts on.

   A real scythe, at true proportions (1.44 m snath, 0.58 m blade):
   - an ash snath with a gentle S bow, warm #8a6236 on top and a darker
     underside, tapering to the butt;
   - two nibs (grips): a lower one 0.30 m from the collar and a top one
     0.40 m below the free end, each a leather-wrapped band with a peg;
   - a steel collar and two bolts where the blade is clamped on;
   - a strongly curved blade on a quadratic bezier, ten tapering segments,
     a BRIGHT ground edge along the concave (cutting) side, a dark spine
     along the convex back, and a pointed tip. The concave side faces the
     snath, so the silhouette hooks like a scythe instead of a broom.

   Two gloved mitts (#c08a5a, darker cuff, a thumb and two finger boxes)
   wrap the two nibs: every hand box overlaps the snath it grips, so
   nothing floats. The first person copy adds a leather bracer on the
   forearm that runs off the bottom-right corner.
--------------------------------------------------------------------- */
const SNATH_LEN = 1.44;
/* the two nibs (grips), in model metres from the collar. Module level so
   Tools.probe() can name them without reaching into makeScythe(). */
const NIB1X = 0.30;                     /* the lower grip, near the blade */
const NIB2X = SNATH_LEN - 0.40;         /* the top grip, 40 cm below the end */
/* ROUND 15 (P11): the S bow, and a second bow out of the plane. Round 13's
   0.045 m of bow was 18 px on screen and read as "a straight brown stick";
   a snath is an S in one plane AND a gentle arc in the other, so the bar
   turns as it runs away from you. 0.075 m of S and 0.060 m of arc is what
   reads at 0.40 scale without making the grips wander. */
function snathY(t) { return 0.075 * Math.sin(t * Math.PI * 2) - 0.028 * t; }
function snathZ(t) { return 0.060 * Math.sin(t * Math.PI * 0.9); }

/* ROUND 8 (b129): the blade is 0.62 m of arc (DESIGN 26.8 names the length).
   Round 7's control points gave a 0.55 m crescent; these give 0.62 and a
   slightly deeper hook, so the silhouette at 3 m is a scythe and not a
   comma. The arc is measured in buildScythe()'s comment against the
   sampled bezier below. */
const BLADE_P0 = { x: 0.00, y: 0.00 };
/* ROUND 13 (F5): a deeper hook. Round 12's control points gave a 0.62 m arc
   that read as a comma; these give ~0.67 m of curve with the tip pulling
   back under the snath, which is the silhouette a scythe has. */
const BLADE_P1 = { x: -0.380, y: -0.030 };
const BLADE_P2 = { x: -0.470, y: -0.400 };
/* the arc opens toward the snath: the ground edge is on this side */
const BLADE_C = { x: 0.18, y: -0.10 };

/* the sampled arc length of the bezier above, computed once at boot so the
   0.62 m claim in the comment is a measurement and not a guess */
const BLADE_LEN = (() => {
  let len = 0;
  const a = { x: 0, y: 0 }, b = { x: 0, y: 0 };
  bez(0, a);
  for (let i = 1; i <= 64; i++) {
    bez(i / 64, b);
    len += Math.hypot(b.x - a.x, b.y - a.y);
    a.x = b.x; a.y = b.y;
  }
  return len;
})();

function bez(t, out) {
  const u = 1 - t;
  out.x = u * u * BLADE_P0.x + 2 * u * t * BLADE_P1.x + t * t * BLADE_P2.x;
  out.y = u * u * BLADE_P0.y + 2 * u * t * BLADE_P1.y + t * t * BLADE_P2.y;
  return out;
}
function bezD(t, out) {
  const u = 1 - t;
  out.x = 2 * u * (BLADE_P1.x - BLADE_P0.x) + 2 * t * (BLADE_P2.x - BLADE_P1.x);
  out.y = 2 * u * (BLADE_P1.y - BLADE_P0.y) + 2 * t * (BLADE_P2.y - BLADE_P1.y);
  return out;
}

const _p = { x: 0, y: 0 };
const _q = { x: 0, y: 0 };

/* ---------------------------------------------------------------------
   ROUND 15 (P11) - THE BLADE IS A RIBBON.

   Round 13 built it out of eleven tapering boxes: four value bands, but on
   eleven separate slabs, so every band arrived as a staircase and the whole
   blade read at arm's length as "a flat grey crescent" (the owner's words,
   and the png said so). A ribbon samples the SAME bezier 24 times and lays
   the bands as continuous quads across the width - on both faces, with a
   rim on the spine and a rim on the edge - and marches six extra segments
   past t = 1 along the end tangent so the blade runs out to a POINT.

     across the width (spine -> edge):   0.00  0.17  0.53  0.87  1.00
     band:                               spine  body   bevel  edge
     the spine band's front face sits 0.05*w proud of the body's, which is
     the ridge; the facet between the two is the ridge's inner wall.

   Flat normals per triangle keep the voxel language (one shade per face),
   and the geometry is merged with the rest of the steel into ONE mesh, so
   the blade still costs a single draw. Build time only.
--------------------------------------------------------------------- */
const RB_N = 20;                       /* segments along the curve */
const RB_TAIL = 4;                     /* ...and past t = 1, into the point */
const RB_F = [0.00, 0.17, 0.53, 0.87, 1.00];
const RB_TAILLEN = 0.16;               /* metres of tangent past the bezier end */
/* the tail's own width and thickness, so the point is a wedge and not a chip */
function rbWidth(t) {
  if (t <= 1) return 0.238 - 0.212 * Math.pow(t, 1.35);
  const k = Math.min(1, (t - 1) * RB_N / RB_TAIL);
  const w0 = 0.026;
  return Math.max(0.005, w0 * (1 - k) * (1 - 0.55 * k));
}
function rbThick(t) {
  if (t <= 1) return 0.034 - 0.024 * Math.pow(t, 1.2);
  return 0.011;
}
function rbCurl(t) {
  const k = t <= 1 ? t : 1;
  const tail = t > 1 ? Math.min(1, (t - 1) * RB_N / RB_TAIL) : 0;
  return -0.05 - 0.34 * Math.pow(k, 1.5) - 0.12 * tail;
}
/** sRGB hex times a scalar, for the blade's darker back face */
function mulHex(hex, k) {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  const b = Math.min(255, Math.round((hex & 255) * k));
  return (r << 16) | (g << 8) | b;
}
/* one flat-shaded triangle, appended to a part list */
function tri(list, v, hex, seed) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(9);
  const nor = new Float32Array(9);
  const uv = new Float32Array(6);
  for (let i = 0; i < 3; i++) {
    pos[i * 3] = v[i * 3]; pos[i * 3 + 1] = v[i * 3 + 1]; pos[i * 3 + 2] = v[i * 3 + 2];
  }
  /* face normal */
  const abx = v[3] - v[0], aby = v[4] - v[1], abz = v[5] - v[2];
  const acx = v[6] - v[0], acy = v[7] - v[1], acz = v[8] - v[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  nx /= l; ny /= l; nz /= l;
  for (let i = 0; i < 3; i++) { nor[i * 3] = nx; nor[i * 3 + 1] = ny; nor[i * 3 + 2] = nz; }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  /* mergeGeometries() refuses to mix indexed and non-indexed geometry, and
     every box in the part lists is indexed - so the triangle is too */
  g.setIndex([0, 1, 2]);
  paint(g, hex, seed);
  list.push(g);
  return g;
}
/* a quad as two triangles: a,b,c,d in order around the face */
function quad(list, a, b, c, d, hex, seed) {
  tri(list, [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]], hex, seed);
  tri(list, [a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]], hex, seed + 1);
}
/**
 * The blade ribbon. `steel` gets the spine, the ridge, the body, the bevel,
 * both backs and the spine's rim; `edge` gets the cutting band and the
 * edge's rim, so F11's cool-moon / warm-sun dial owns the bright line alone.
 * Returns nothing; both lists are merged by makeScythe().
 */
function buildBlade(steel, edge) {
  const S = RB_N + RB_TAIL;
  bez(1, _p); bezD(1, _q);
  const ql = Math.sqrt(_q.x * _q.x + _q.y * _q.y) || 1;
  const ex = _p.x, ey = _p.y, tx0 = _q.x / ql, ty0 = _q.y / ql;
  /* the cross-section of every sample: centre, in-plane across axis, out axis */
  const cx = [], cy = [], nxA = [], nyA = [], nxB = [], nyB = [], nzB = [];
  const wA = [], thA = [];
  for (let i = 0; i <= S; i++) {
    const t = i / RB_N;
    let x, y, tx, ty;
    if (t <= 1) {
      bez(t, _p); bezD(t, _q);
      const l = Math.sqrt(_q.x * _q.x + _q.y * _q.y) || 1;
      tx = _q.x / l; ty = _q.y / l; x = _p.x; y = _p.y;
    } else {
      const d = (t - 1) * (RB_TAILLEN);
      x = ex + tx0 * d; y = ey + ty0 * d; tx = tx0; ty = ty0;
    }
    /* the across axis: the tangent's perpendicular, on the concave side */
    let nx = -ty, ny = tx;
    if (nx * (BLADE_C.x - x) + ny * (BLADE_C.y - y) < 0) { nx = ty; ny = -tx; }
    const c = rbCurl(t);
    const cc = Math.cos(c), sc = Math.sin(c);
    cx.push(x); cy.push(y);
    /* a' = across axis twisted toward the out axis by the curl */
    nxA.push(nx * cc); nyA.push(ny * cc);
    /* b' = the out axis (-Z model) twisted the other way */
    nxB.push(-nx * sc); nyB.push(-ny * sc); nzB.push(cc);
    wA.push(rbWidth(t)); thA.push(rbThick(t));
  }
  const BAND = [RB_SPINE, RB_BODY, RB_BEV];
  const BACK = [mulHex(RB_SPINE, 0.52), mulHex(RB_BODY, 0.52), mulHex(RB_BEV, 0.52)];
  const pt = (i, alpha, beta) => [
    cx[i] + nxA[i] * alpha + nxB[i] * beta,
    cy[i] + nyA[i] * alpha + nyB[i] * beta,
    nzB[i] * beta,
  ];
  for (let i = 0; i < S; i++) {
    const w = wA[i], th = thA[i];
    const a0 = (RB_F[0] - 0.5) * w, a1 = (RB_F[1] - 0.5) * w;
    const a2 = (RB_F[2] - 0.5) * w, a3 = (RB_F[3] - 0.5) * w, a4 = (RB_F[4] - 0.5) * w;
    const bf = th * 0.5, bb = -th * 0.5;
    const lift = bf + w * 0.055;              /* the spine ridge stands proud */
    const seed = 400 + i * 16;
    /* front faces: ridge top, ridge wall, body, bevel, edge */
    quad(steel, pt(i, a0, lift), pt(i, a1, lift), pt(i + 1, a1, lift), pt(i + 1, a0, lift), BAND[0], seed);
    quad(steel, pt(i, a1, lift), pt(i, a1, bf), pt(i + 1, a1, bf), pt(i + 1, a1, lift), mulHex(RB_SPINE, 0.8), seed + 2);
    quad(steel, pt(i, a1, bf), pt(i, a2, bf), pt(i + 1, a2, bf), pt(i + 1, a1, bf), BAND[1], seed + 4);
    quad(steel, pt(i, a2, bf), pt(i, a3, bf), pt(i + 1, a3, bf), pt(i + 1, a2, bf), BAND[2], seed + 6);
    quad(edge, pt(i, a3, bf), pt(i, a4, bf), pt(i + 1, a4, bf), pt(i + 1, a3, bf), RB_EDGE, seed + 8);
    /* back faces, a step darker */
    quad(steel, pt(i, a0, bb), pt(i + 1, a0, bb), pt(i + 1, a1, bb), pt(i, a1, bb), BACK[0], seed + 10);
    quad(steel, pt(i, a1, bb), pt(i + 1, a1, bb), pt(i + 1, a2, bb), pt(i, a2, bb), BACK[1], seed + 12);
    quad(steel, pt(i, a2, bb), pt(i + 1, a2, bb), pt(i + 1, a3, bb), pt(i, a3, bb), BACK[2], seed + 14);
    quad(edge, pt(i, a3, bb), pt(i + 1, a3, bb), pt(i + 1, a4, bb), pt(i, a4, bb), mulHex(RB_EDGE, 0.62), seed + 15);
    /* the two rims: the darkest line on the spine, the glint on the edge */
    quad(steel, pt(i, a0, lift), pt(i, a0, bb), pt(i + 1, a0, bb), pt(i + 1, a0, lift), RB_RIMD, seed + 16);
    quad(edge, pt(i, a4, bf), pt(i + 1, a4, bf), pt(i + 1, a4, bb), pt(i, a4, bb), RB_RIME, seed + 18);
  }
}

/* ---------------------------------------------------------------------
   ROUND 6 (b94) - one gloved hand WRAPPED round the snath.

   Round 5's mitt was four boxes and it read as "two orange rectangles
   floating on a stick": the palm sat beside the snath instead of around
   it, every box was the same #c08a5a, and there was no value step
   anywhere. This is five value masses instead, and every single one of
   them overlaps the snath it holds (the snath is 0.066 wide at the lower
   nib and 0.052 at the top, so anything spanning z -0.05..+0.07 is
   through it):

     palm      the near-side block, the biggest mass, GLOVE
     knuckles  a lighter ridge along its top edge - the sun side
     back      a darker block on the far side, so the hand has a shadow
     bed       GLOVE_S, one dark mass the four fingers are laid on
     fingers   four GLOVE / GLOVE_L boxes with 0.008 gaps: the dark bed
               shows through the gaps, which is the #6b4a2c shadow line
               between the fingers without a dark box per gap
     thumb     crossing the top of the fingers toward the blade
     cuff      GLOVE_D at the wrist with a GLOVE rim where it meets the
               hand, so the wrist is a value step and not a cut

   At VM.scale 0.24 a finger is about four pixels on screen, so the read
   comes from the masses and the value steps, not from the geometry.
--------------------------------------------------------------------- */
/* ROUND 10 (b141). Round 6's hand was 0.134 x 0.098 model metres, which at
   VM.scale 0.40 and 1.05 m from the eye is 19 pixels tall - and it was the
   same value as the ash, so those 19 pixels were a brown blob. Three
   changes, and the numbers are the ones the pngs below were tuned against:

     1. SIZE. The grip is 0.185 along the snath and 0.150 tall (1.4x and
        1.5x round 6's) - a viewmodel hand is allowed to be a cheat, and at
        0.40 scale it is now 33 px tall, which is enough for four fingers.
     2. VALUE. The glove is the PALE thing and the snath the dark one, so
        the hand silhouettes against the bar instead of merging with it.
     3. WRAP. The back of the hand stops 0.012 ABOVE the bar's top face and
        the four fingers stop 0.012 BELOW its bottom face, so the ash shows
        through above and below the grip: that gap is what makes it read as
        a hand holding a stick instead of a box on a stick. */
function mitt(list, x, y, z, seed, fore) {
  const zz = z || 0;
  /* ROUND 15 (P11). The brief names the failure exactly: "a tan-and-red box
     for a hand", i.e. a fist whose four fingers were four slabs ON the near
     side and whose forearm ended in a saturated sleeve. A hand WRAPS a bar:
     the back of the hand on the camera side, four finger blocks that go
     THROUGH the bar and curl under it on the far side, a thumb over the top,
     a dark seam bed so the gaps between the fingers are shadow lines, and a
     cuff at the wrist. Every box below overlaps the bar it holds (the bar is
     0.066 wide at the lower nib), and the four finger blocks are staggered
     4 mm each so the row reads as a curl and not as four slats. */
  /* the back of the hand, the face the camera looks at */
  box(list, 0.150, 0.110, 0.060, x, y + 0.012, zz + 0.062, 0, 0, 0, GLOVE, seed);
  /* the lit knuckle ridge and the dark shell above it */
  box(list, 0.140, 0.036, 0.052, x, y + 0.066, zz + 0.058, 0, 0, 0, GLOVE_L, seed + 1);
  box(list, 0.156, 0.026, 0.066, x, y + 0.092, zz + 0.056, 0, 0, 0, GLOVE_S, seed - 3);
  /* FOUR FINGER BLOCKS wrapped round the grip: each is a sleeve that spans
     the bar in Z, tipped -0.5 rad about X so its far end curls under, with a
     dark fingertip on the far side. Staggered 4 mm down the row. */
  for (let i = 0; i < 4; i++) {
    const fx = x - 0.054 + i * 0.036;
    box(list, 0.030, 0.044, 0.122, fx, y - 0.046 - i * 0.004, zz + 0.008,
      -0.50, 0, 0, (i === 1 || i === 2) ? GLOVE : GLOVE_L, seed + 4 + i);
    box(list, 0.028, 0.030, 0.032, fx, y - 0.072 - i * 0.004, zz - 0.052,
      -0.50, 0, 0, GLOVE_D, seed + 9 + i);
  }
  /* the seam bed: the dark mass the fingers are laid on, so every gap is a
     shadow line and not a view of the world */
  box(list, 0.150, 0.028, 0.112, x, y - 0.080, zz + 0.004, 0, 0, 0, GLOVE_S, seed + 2);
  /* the far side of the hand, in shadow, behind the bar */
  box(list, 0.140, 0.100, 0.034, x, y - 0.006, zz - 0.056, 0, 0, 0, GLOVE_D, seed + 14);
  /* the THUMB over the top of the bar, angled toward the blade: two segments */
  box(list, 0.046, 0.096, 0.052, x - 0.086, y + 0.050, zz + 0.048, 0, 0, 0.62, GLOVE_L, seed + 16);
  box(list, 0.034, 0.048, 0.044, x - 0.120, y + 0.006, zz + 0.042, 0, 0, 0.95, GLOVE, seed + 17);
  /* the cuff at the wrist: dark seam, cuff, lit rim - a value step, not a cut */
  box(list, 0.018, 0.130, 0.110, x + 0.080, y + 0.004, zz + 0.020, 0, 0, 0, GLOVE_S, seed + 18);
  box(list, 0.058, 0.126, 0.106, x + 0.118, y + 0.004, zz + 0.020, 0, 0, 0, GLOVE_D, seed + 19);
  box(list, 0.022, 0.120, 0.100, x + 0.084, y + 0.004, zz + 0.020, 0, 0, 0, GLOVE, seed + 20);
  if (!fore) return;
  /* ROUND 15 (P11): the forearm leaves toward the hip, i.e. along the snath
     past the fist. It is leather bracer into khaki canvas with a LIT top
     face - round 13's olive sleeve had no top face and read as a red brick
     in the golden light, which is the "red box" in the brief. */
  box(list, 0.086, 0.104, 0.096, x + 0.180, y - 0.020, zz + 0.016, 0, 0, 0.20, BRACE, seed + 21);
  box(list, 0.140, 0.110, 0.100, x + 0.280, y - 0.062, zz + 0.012, 0, 0, 0.30, SLEEVE, seed + 22);
  box(list, 0.138, 0.026, 0.092, x + 0.280, y - 0.012, zz + 0.012, 0, 0, 0.30, SLEEVE_L, seed + 23);
  box(list, 0.040, 0.096, 0.092, x + 0.368, y - 0.098, zz + 0.010, 0, 0, 0.34, SLEEVE_D, seed + 24);
}

export function makeScythe(withArms, vm) {
  const m = materials(!!vm);
  /* four part lists, four materials (ROUND 13, F11). wood = the snath and
     its grips, steel = the ferrule, the collar and the blade, edge = the
     one bright sliver on the cutting edge (its own mesh so F11 can turn it
     cool at night), hand = the two mitts. */
  const wood = [];
  const steel = [];
  const edge = [];
  const body = wood;     /* the snath and the grips */
  const blade = steel;   /* the blade's body, spine and bevel */

  /* ---- the snath: 1.44 m of DARK STAINED beech (ROUND 13, F5). Round 8
     made it light ash and the orchestrator read "a brown cylinder": a
     broom handle. Stained beech is a third of the value, it carries a lit
     top face and a near-black underside so the bar has a value ramp along
     its length, and two dark grain lines run its whole length so it is not
     a uniform cylinder at any distance. */
  const SEG = 10;
  const seg = SNATH_LEN / SEG;
  let py = snathY(0);
  let pz = snathZ(0);
  for (let i = 0; i < SEG; i++) {
    const t = (i + 0.5) / SEG;
    const y = snathY(t);
    const z = snathZ(t);
    const w = 0.066 - 0.022 * t;
    const ang = Math.atan2(y - py, seg);
    const angZ = Math.atan2(-(z - pz), seg);
    const mx = seg * (i + 0.5);
    const my = (py + y) * 0.5;
    const mz = (pz + z) * 0.5;
    box(body, seg * 1.20, w, w * 0.92, mx, my, mz, 0, angZ, ang, WOOD, 3 + i);
    /* the lit top face: a thin lighter box hugging the +Y face */
    box(body, seg * 1.18, w * 0.30, w * 0.86, mx, my + w * 0.36, mz, 0, angZ, ang, WOOD_T, 40 + i);
    /* the underside: a thinner, darker box hugging the bottom face */
    box(body, seg * 1.16, w * 0.42, w * 0.80, mx, my - w * 0.40, mz, 0, angZ, ang, WOOD_D, 12 + i);
    /* a grain line on the face the camera sees */
    box(body, seg * 1.19, w * 0.10, w * 0.20, mx, my - w * 0.10, mz + w * 0.40,
      0, angZ, ang, WOOD_D, 60 + i);
    py = y; pz = z;
  }
  /* the butt cap, so the snath does not end in a raw edge */
  box(body, 0.055, 0.058, 0.054, SNATH_LEN + 0.02, snathY(1), snathZ(1), 0, 0, 0, WOOD_D, 21);

  /* ---- the two nibs (ROUND 13, F5 "two grips"): a near-black leather
     wrap with a lit top edge and a raised ridge across it, so each grip is
     a visible event on the bar and not a shade of the wood. The peg that
     a real snath carries sticks out UNDER the bar, where the hand's bed
     hides its root and its tip shows below the fist. */
  const NIB1 = NIB1X;
  const NIB2 = NIB2X;
  /* ROUND 15 (P11): the grips are EVENTS on the bar, not shades of it. A
     0.15 m leather wrap with a near-black seam ring at each end, a lit top
     edge and the peg under it: at 0.40 scale each wrap is 60 px of dark
     band with a bright line on top, which is what "two grips" reads as. */
  function nib(x, seed) {
    const t = x / SNATH_LEN;
    const y = snathY(t);
    const z = snathZ(t);
    const ang = Math.atan2(snathY(t + 0.05) - snathY(t - 0.05), 0.10 * SNATH_LEN);
    box(body, 0.150, 0.078, 0.078, x, y, z, 0, 0, ang, WRAP, seed);
    box(body, 0.152, 0.022, 0.066, x, y + 0.034, z + 0.002, 0, 0, ang, WRAP_T, seed + 1);
    box(body, 0.016, 0.092, 0.092, x - 0.075, y, z, 0, 0, ang, WRAP, seed + 4);
    box(body, 0.016, 0.092, 0.092, x + 0.075, y, z, 0, 0, ang, WRAP, seed + 5);
    box(body, 0.034, 0.120, 0.034, x - 0.020, y - 0.072, z + 0.006, 0, 0, ang + 0.18, WOOD_D, seed + 3);
  }
  nib(NIB1, 23);
  nib(NIB2, 26);

  /* ---- the ferrule: the steel socket the snath runs INTO (ROUND 13 F5).
     Round 12 hung two small steel boxes off the END of the snath, so blade
     and handle read as two objects. A real scythe's socket wraps the first
     0.2 m of the snath, is the brightest thing on the tool at arm's length,
     and carries two bolt heads on the face the camera sees: the eye then
     follows blade -> socket -> wood as ONE object. */
  /* ROUND 15 (P11): round 13's socket was a 0.215 x 0.104 x 0.096 grey brick
     with two white bolt squares on it - at 0.40 scale a 90 px slab that stole
     the blade's read. A real ferrule is a TAPERED socket: fat at the wood,
     narrow where the blade leaves it, three value faces, two small dark
     bolts. It is half the length and a third of the mass now. */
  box(steel, 0.150, 0.086, 0.080, 0.105, 0.004, 0, 0, 0, -0.06, STEEL_M, 44);
  box(steel, 0.150, 0.020, 0.086, 0.105, 0.040, 0.002, 0, 0, -0.06, STEEL_L, 45);
  box(steel, 0.150, 0.020, 0.084, 0.105, -0.036, -0.002, 0, 0, -0.06, STEEL_D, 46);
  box(steel, 0.070, 0.076, 0.070, 0.010, 0.002, 0, 0, 0, -0.08, STEEL_M, 43);
  box(steel, 0.070, 0.018, 0.076, 0.010, 0.034, 0.002, 0, 0, -0.08, STEEL_L, 42);
  /* the socket's lip: a ring where it stops on the wood */
  box(steel, 0.026, 0.096, 0.090, 0.182, 0.002, 0, 0, 0, -0.06, STEEL_C, 47);
  /* two small bolt heads on the face the camera sees, dark with a dot of light */
  box(steel, 0.016, 0.016, 0.014, 0.055, 0.006, 0.042, 0, 0, 0, STEEL_D, 48);
  box(steel, 0.007, 0.007, 0.008, 0.055, 0.006, 0.050, 0, 0, 0, STEEL_L, 49);
  box(steel, 0.016, 0.016, 0.014, 0.130, 0.006, 0.042, 0, 0, 0, STEEL_D, 50);
  box(steel, 0.007, 0.007, 0.008, 0.130, 0.006, 0.050, 0, 0, 0, STEEL_L, 51);
  /* the heel clamp the blade is bolted into */
  box(steel, 0.110, 0.100, 0.080, -0.050, -0.006, 0, 0, 0, -0.10, STEEL_C, 29);
  box(steel, 0.060, 0.126, 0.092, -0.100, -0.022, 0, 0, 0, -0.10, STEEL_D, 31);

  /* ---- the blade (ROUND 15, P11): the ribbon. buildBlade() lays four value
     bands - spine, body, ground bevel, cutting edge - as continuous quads on
     both faces with a rim each side, marches four segments past the bezier
     into a point, and twists the section by the curl so the highlight runs
     along the blade. The edge band goes into its OWN list so F11's dial owns
     the bright line alone; everything else is the steel mesh. */
  buildBlade(steel, edge);

  /* ROUND 13 (F5): the hands are their own lists now. The NEAR mitt (the one
     with the forearm and sleeve, on the grip nearer the butt) and the SECOND
     mitt (on the grip nearer the blade, which slides up during the wind-up)
     each get a mesh of their own, because F11 tints the glove separately from
     the wood and the swing has to move one hand without moving the other. */
  let handList = null;
  let farList = null;
  if (withArms) {
    /* ROUND 10 (b141): two hands, twoNibs, ONE forearm. The lower nib's hand
       is the far one - it gets the cuff only, because the snath runs past it
       to the other hand. The UPPER nib's hand is the near one (the snath's
       butt end is what leaves the bottom-right corner of the frame), so it
       carries the bracer and the red shirt sleeve that tie both hands to a
       body that is off screen. Round 8 put the sleeve on the LOWER hand,
       which meant the sleeve crossed straight over the other hand.
       ROUND 11 (A10): in FIRST PERSON the far hand is no longer baked into
       the body mesh. The brief asks for "a gloved voxel hand gripping the
       snath, low right, with a second hand joining both-handed on the
       swing" - one hand at rest, two on the stroke. A merged mesh cannot
       move one hand, so the far mitt gets its own mesh (one extra draw call,
       it exists only in the viewmodel) and update() slides it onto the lower
       nib during the wind-up. Third person keeps both mitts: there the arms
       and the swing carry the read, and a hand that appears out of nowhere
       at 4 m is a bug. */
    if (vm) {
      handList = [];
      farList = [];
      /* ROUND 15 (P11): the brief inverts round 11's arrangement on purpose -
         "a gloved voxel hand with four finger blocks wrapped around the LOWER
         grip and a cuff; the upper hand on the upper grip during the
         two-handed phases". So the NEAR hand (the one whose forearm runs to
         the hip and off the corner) wraps NIB1, and the second hand - hidden
         at rest - slides up onto NIB2 through the wind-up. The hand is now
         part of the tool's read instead of a box in the corner. */
      mitt(handList, NIB1, snathY(NIB1 / SNATH_LEN), snathZ(NIB1 / SNATH_LEN), 86, true);
      mitt(farList, NIB2, snathY(NIB2 / SNATH_LEN), snathZ(NIB2 / SNATH_LEN), 104, false);
    } else {
      mitt(wood, NIB1, snathY(NIB1 / SNATH_LEN), snathZ(NIB1 / SNATH_LEN), 86, false);
      mitt(wood, NIB2, snathY(NIB2 / SNATH_LEN), snathZ(NIB2 / SNATH_LEN), 104, false);
    }
  }

  if (vm) {
    /* baked shading: one directional term per face, no light in the scene
       ever touches the viewmodel again (c44). The steel keeps round 8's low
       ambient floor so its bands stay apart once viewLight() multiplies;
       the EDGE keeps a high ambient because it is a highlight, not a face. */
    shadeList(wood, 0.30, 0.80, 0.52, 0.40);
    shadeList(steel, 0.30, 0.80, 0.52, 0.34);
    shadeList(edge, 0.45, 0.85, 0.55, 0.50);
    if (handList) shadeList(handList, 0.30, 0.80, 0.52, 0.42);
    if (farList) shadeList(farList, 0.30, 0.80, 0.52, 0.42);
    /* ROUND 13 (F11): the lantern at the farmer's belt, baked as a POINT
       light with a real falloff (vox.lanternTerm). It hangs below and behind
       the near hand, so what it reaches is the underside of the snath, the
       cuff, the back of the fist and the blade's heel - and by the tip of
       the snath and the spine of the blade it has fallen off. That gradient
       is the difference between "lit by a lamp on his belt" and "painted
       orange", and it is what survives when viewLight() drops the whole
       viewmodel to a dim amber at night. */
    const LX = NIB1X + 0.70, LY = -0.55, LZ = 0.30;
    lanternList(wood, LX, LY, LZ, 0xff9a4a, 0.62, 1.15);
    lanternList(steel, LX, LY, LZ, 0xff9a4a, 0.34, 0.95);
    lanternList(edge, LX, LY, LZ, 0xff9a4a, 0.12, 0.85);
    if (handList) lanternList(handList, LX, LY, LZ, 0xff9a4a, 0.45, 1.15);
    if (farList) lanternList(farList, LX, LY, LZ, 0xff9a4a, 0.38, 1.05);
  }

  const grp = new THREE.Group();
  if (vm) {
    /* five unlit draws: wood, steel, the bright edge, the near hand and the
       second hand. The steel mesh keeps the name the motion trail and the
       probes read ('scytheBlade'). */
    const mw = viewMesh(wood, m.wood);
    mw.name = 'scytheWood';
    grp.add(mw);
    const ms = viewMesh(steel, m.steel);
    ms.name = 'scytheBlade';
    grp.add(ms);
    const me = viewMesh(edge, m.edge);
    me.name = 'scytheEdge';
    grp.add(me);
    if (handList) {
      const mh = viewMesh(handList, m.hand);
      mh.name = 'scytheHand';
      grp.add(mh);
    }
    /* ROUND 11: the far hand, its own mesh, hidden until the swing (update) */
    if (farList) {
      const fh = viewMesh(farList, m.hand);
      fh.name = 'scytheHandFar';
      fh.visible = false;
      grp.add(fh);
    }
  } else {
    const bm = viewMesh(wood.concat(edge), m.bodyMat);
    bm.name = 'scytheBody';
    grp.add(bm);
    const bl = viewMesh(steel, m.bladeMat);
    bl.name = 'scytheBlade';
    grp.add(bl);
  }
  return grp;
}

/* ---------------------------------------------------------------------
   the swing
--------------------------------------------------------------------- */
export const Tools = {
  root: null,          /* the first person viewmodel, a child of the camera */
  tool: null,          /* the scythe inside root */
  handFar: null,       /* ROUND 11: the second hand, joined on the swing */
  handTool: null,      /* the scythe the third person avatar holds */
  phase: -1,           /* -1 idle, otherwise 0..1 through the swing */
  t: 0,
  dur: 0.42,
  streak: 0,
  streakTimer: 0,
  /** ROUND 14 (R10a): >= 0 freezes the swing at this phase so a png can be
      taken AT a phase. Debug only; no gameplay code reads it. */
  hold: -1,
  dipPitch: 0,         /* added to the camera pitch */
  dipRoll: 0,          /* added to the camera roll */
  sweepYaw: 0,         /* added to the camera yaw */
  swingAmount: 0,      /* 0..1 through the blade arc, for the avatar */
  golden: false,
};

const WIND = 0.10 / 0.42;
const ARC = WIND + 0.14 / 0.42;
/* ROUND 15 (task 4): the cut lands on the frame the blade CROSSES THE
   CANOPY, not on the start of the swing. Round 14 fired at 0.357, which is
   inside the wind-up's tail - the swoosh and the crunch both went off before
   the blade had moved. 0.44 is mid-arc: the blade is at its lowest and
   furthest forward there, which is the frame the wheat touches. */
const CUT_AT = 0.44;
const SWOOSH_AT = WIND - 0.05;

/* ---------------------------------------------------------------------
   the rest pose of the first person viewmodel (DESIGN 20.5, round 3 c36,
   round 4 c44). Camera space: +x right, +y up, -z forward. A held tool
   should occupy about a quarter to a third of the frame height in the
   LOWER RIGHT corner: round 2 had it at 0.45 scale and (0.50, -0.44,
   -1.02), which spanned half the screen and read as a pole across the
   view. Round 3 pulled it into the corner; round 4 rebuilt the model at
   true scythe proportions (1.84 m end to end instead of 1.55 m), so the
   scale comes down to 0.24 and the roll opens up to -1.00 so the snath
   reads as a diagonal instead of a vertical. The centre fifth (the
   crosshair) stays clear. Tune here, nowhere else.
--------------------------------------------------------------------- */
export const VM = {
  /* ROUND 8 (b129): 0.25 -> 0.40. At 0.25 the 1.84 m scythe was a 46 cm prop
     a metre from the eye - an effective 4 m - which is exactly why the
     orchestrator read it as "a grey crescent on a tan stick, floating
     detached": nothing on it was big enough to read.
     ROUND 12 (W9a): the row is "the blade, the snath and a gloved hand all
     fully inside the 1280x720 frame, lower right, nothing clipped by any
     edge", and every first-person png this round had the snath leaving the
     bottom-right corner. Two things made that happen and both are fixed
     here: the forearm ran 0.65 model metres past the cuff (cut back to a
     0.30 m wrist - see mitt()), and the pose itself was solved against the
     projection instead of by eye. Tools.probe() now answers `inFrame` and
     Tools.probeAt(u) measures any swing phase, so the numbers below are the
     ones that pass at rest AND through the stroke.
       scale 0.40, x 0.59, y -0.203, rz -0.62
       -> box px x 786..1240, y 397..692: 40 px of border on the right, 28 on
          the bottom, the whole lower right, and x0 786 keeps the crosshair at
          (640,360) 146 px clear of the tool. */
  /* ROUND 14 (R10a). Round 13's pose put the worst border at 34-35 px (u = 0.5,
     the right edge) and the orchestrator's pngs read the hand and the grip as
     running off the bottom-right corner. The pose is solved against the
     projection again: 0.035 m left and 0.012 m up (about 30 px and 10 px at
     z = -1.05) buys the whole stroke a 60 px+ border on the right and the
     bottom while the crosshair at (640,360) stays 65 px clear of the blade's
     heel. probeAt() now reports the border per phase and per part.
     ROUND 17 (T4, row S3). The owner's round-16 shot had the scythe as "a 500 px
     wall mid-frame in first person", and round 16's own pose measured 454 x 295 px
     at scale 0.40. The brief asks for 30 % smaller and the row bar for the blade
     UNDER 300 px; 30 % off 454 is 318, so the scale goes to 0.26 (35 % smaller,
     299 px measured by Tools.probe) and the pose is pinned back into the
     bottom-right corner - 0.035 m further right and 0.10 m lower - so the smaller
     tool reads as a tool held at the hip instead of floating mid-frame. The hand
     stays on the lower grip: it is part of the same scaled root. */
  /* ROUND 18 (T4, row S1). Round 17's 0.26 answered the owner's "a 500 px wall
     mid-frame" by shrinking the tool until its own parts stopped reading: the
     measured box was 273 x 197 px, the blade 104 px, and the round-18 brief
     looked at it and saw "a broom". The model was never the problem - it
     carries a four-band ribbon blade, two nibs, a collar, five-mass mitts and
     a bracer - the SCALE was. 0.32 puts the box at about 336 x 242 px (26 % of
     the frame's width, still a third smaller than round 16's wall) with the
     blade near 128 px, and the pose moves 0.012 m right and 0.010 m down so the
     whole thing stays pinned to the bottom-right corner. Tools.probe() and
     probeAt(u) are the proof: inFrame at rest and through the stroke. */
  scale: 0.32,
  x: 0.565, y: -0.268, z: -1.05,
  rx: 0.10, ry: -0.16, rz: -0.62,
};

/* ---------------------------------------------------------------------
   The swing pose as a pure function of the swing phase, so the blade
   trail (three ghost copies sampled a few frames back) can be posed with
   exactly the same math as the live tool. out = {ox,oy,oz,rx,ry,rz}.
--------------------------------------------------------------------- */
/* ROUND 12 (W9a): the stroke has to stay INSIDE the frame as well as at rest,
   and round 11's numbers did not - measured with Tools.probeAt() over 21
   phases the wind-up pushed the box to x1 1303 / y1 741 (off the right and the
   bottom) because it also moved the tool 0.14 m TOWARD the eye (+oz), which
   grows every pixel by 13 %. The offsets below are the ones that keep the
   whole sweep inside 1280x720 with a border, while the roll range only comes
   down from 0.97 rad to 0.74 - the sweep itself is carried by the camera's own
   yaw sweep and dip, which move the WORLD and cost no frame space. */
/* ROUND 13 (F5): "the blade sweeps left-to-right across the lower third".
   Round 12 rolled 0.74 rad through the stroke, which moved the blade from
   upper-left to left-down - a chop, not a sweep. 1.06 rad carries it from
   upper-left, through left, to the BOTTOM of the frame at the follow-through
   (the hand stays put, so the blade's tip travels left -> down -> right
   across the lower third), and the yaw twist adds the body's turn. */
const WIND_RZ = -0.20;          /* the wind-up tilts back this much */
const ARC_RZ = 1.00;            /* ...and the stroke carries it this far */
const _pose = { ox: 0, oy: 0, oz: 0, rx: 0, ry: 0, rz: 0 };
function poseAt(u) {
  if (u < WIND) {
    const w = smooth(u / WIND);
    _pose.ox = 0.030 * w; _pose.oy = 0.045 * w; _pose.oz = 0.020 * w;
    _pose.rx = VM.rx - 0.06 * w;
    _pose.ry = VM.ry + 0.10 * w;
    _pose.rz = VM.rz + WIND_RZ * w;
  } else if (u < ARC) {
    const w = easeOut((u - WIND) / (ARC - WIND));
    _pose.ox = lerp(0.030, -0.090, w);
    _pose.oy = lerp(0.045, -0.050, w);
    _pose.oz = lerp(0.020, -0.055, w);
    _pose.rz = VM.rz + lerp(WIND_RZ, ARC_RZ, w);
    _pose.ry = lerp(VM.ry + 0.10, VM.ry - 0.30, w);
    _pose.rx = lerp(VM.rx - 0.06, VM.rx + 0.16, w);
  } else {
    const w = smooth((u - ARC) / (1 - ARC));
    _pose.ox = lerp(-0.090, 0, w);
    _pose.oy = lerp(-0.050, 0, w);
    _pose.oz = lerp(-0.055, 0, w);
    _pose.rz = VM.rz + lerp(ARC_RZ, 0, w);
    _pose.ry = lerp(VM.ry - 0.24, VM.ry, w);
    _pose.rx = lerp(VM.rx + 0.16, VM.rx, w);
  }
  return _pose;
}

/* ---------------------------------------------------------------------
   The camera dip / sweep that goes with the swing.

   ROUND 6 (b94): a short PUNCH on top of the arc bell. Round 5 dipped
   smoothly over the whole 0.14 s of the sweep, which reads as a lean and
   not as a hit. Now there is a 45 ms spike centred on the instant the
   cut lands (CUT_AT): the pitch drops 0.045 rad and the roll kicks 0.030
   in one frame and is gone in three, so a 90-plant swing and a 10-plant
   swing both feel like something landed.
--------------------------------------------------------------------- */
const PUNCH_W = 0.075;                 /* the spike is 7.5 % of the swing */
function punch(u) {
  const d = (u - CUT_AT) / PUNCH_W;
  return d * d < 1 ? (1 - d * d) * (1 - d * d) : 0;
}
function dipAt(u, out) {
  if (u < WIND) {
    const w = smooth(u / WIND);
    out.p = -0.012 * w; out.r = 0.020 * w; out.s = -0.012 * w;
  } else if (u < ARC) {
    const w = easeOut((u - WIND) / (ARC - WIND));
    const bell = Math.sin(w * Math.PI);
    const k = punch(u);
    out.p = -0.052 * bell - 0.045 * k;
    out.r = 0.020 - 0.055 * bell - 0.030 * k;
    out.s = -0.012 + 0.085 * w;
  } else {
    const w = smooth((u - ARC) / (1 - ARC));
    out.p = -0.021 * (1 - w); out.r = -0.035 * (1 - w); out.s = 0.073 * (1 - w);
  }
  return out;
}
const _dip = { p: 0, r: 0, s: 0 };

const TOOLFWD = new THREE.Vector3();
let cutFired = false;
/* ROUND 15 (task 4): the swoosh rides the SWEEP, not the button. It fires on
   the frame the blade leaves the wind-up (SWOOSH_AT) so its attack lands as
   the blade starts to move, and the crunch lands on CUT_AT, the frame the
   blade crosses the canopy. */
let swooshFired = false;
let swayX = 0;
let swayY = 0;
let idleT = 0;
let goldCheck = 0;

function smooth(u) { return u * u * (3 - 2 * u); }
function easeOut(u) { const v = 1 - u; return 1 - v * v * v; }
function lerp(a, b, u) { return a + (b - a) * u; }
function ramp(v, a, b) {
  const t = (v - a) / (b - a);
  return t <= 0 ? 0 : (t >= 1 ? 1 : t * t * (3 - 2 * t));
}

/* ---------------------------------------------------------------------
   The only light the viewmodel ever sees (c44). It is an UNLIT material,
   so this multiplier IS the lighting: neutral and bright by day, warm at
   golden hour, and a dim amber at night - the colour his own lantern would
   put on it - instead of the blown-out orange the belt lamp used to paint
   on a lit material. Emissive stays at zero, always.
--------------------------------------------------------------------- */
/* ROUND 5 re-tune (the brief: not the brightest thing in a golden-hour
   frame, not a black silhouette at night, never glowing). The grade now
   runs a cool shadow and a night exposure of 1.34, so the day value comes
   down from 0.94 to 0.86 - the wheat (lum 150-205) stays brighter than the
   tool - and the night floor lifts from 0.40 to 0.34 with less blue cut,
   so the steel still reads against a dark ground without emitting. */
/* ROUND 13 (F11). Four multipliers, one per material, instead of one for
   the whole tool. Round 12 had a single `_tint` and the orchestrator's night
   frame still read "lit as if it were noon" for two reasons a single dial
   cannot fix: the STEEL and the WOOD went down together, so the blade kept
   its noon-grey against a warm world, and nothing on the tool answered the
   weather. Now:
     wood  - the lantern's warm dim at night, warm-white by day, honey at
             golden hour;
     steel - cool and dim at night (moonlight on steel), warm at golden
             hour, neutral white by day;
     edge  - the one thing that CATCHES light: a warm sun line at golden
             hour and a cool moon rim at night (the brief's "the blade's
             edge catches a cool moon rim");
     hand  - the glove keeps the lantern more than the steel does, because
             the lamp is at his belt and the hand is nearer it.
   `wet` (land's World.lightRig.wet, 0..1) darkens every channel and pulls
   the hues toward grey, and update() opens a pale additive streak on the
   blade's back so a wet tool has a specular line and not just a dull one. */
const _lit = {
  wood: { r: 1, g: 1, b: 1 }, steel: { r: 1, g: 1, b: 1 },
  edge: { r: 1, g: 1, b: 1 }, hand: { r: 1, g: 1, b: 1 },
};
function mix3(o, dr, dg, db, nr, ng, nb, night, gr, gg, gb, golden, wet) {
  let r = dr + (nr - dr) * night;
  let g = dg + (ng - dg) * night;
  let b = db + (nb - db) * night;
  r *= 1 + (gr - 1) * golden; g *= 1 + (gg - 1) * golden; b *= 1 + (gb - 1) * golden;
  if (wet > 0.01) {
    const lum = 0.30 * r + 0.59 * g + 0.11 * b;
    const k = wet * 0.55;
    r = r * (1 - k) + lum * k * 0.9;
    g = g * (1 - k) + lum * k * 0.95;
    b = b * (1 - k) + lum * k * 1.05;
    const d = 1 - 0.34 * wet;
    r *= d; g *= d; b *= d;
  }
  o.r = r; o.g = g; o.b = b;
}
function viewLight(tod, gold, wet) {
  const day = ramp(tod, 0.19, 0.30) * (1 - ramp(tod, 0.76, 0.90));
  const night = 1 - day;
  const golden = Math.max(0, 1 - Math.abs(tod - 0.665) / 0.13) * day;
  /* the golden scythe runs a shade hotter than steel */
  const gk = gold ? 1.12 : 1;
  mix3(_lit.wood, 0.96, 0.90, 0.80, 0.44, 0.26, 0.135, night, 1.10 * gk, 0.88, 0.62, golden, wet);
  mix3(_lit.steel, 0.97, 0.99, 1.04, 0.285, 0.300, 0.395, night, 1.06 * gk, 0.96, 0.80, golden, wet);
  mix3(_lit.edge, 1.00, 0.98, 0.92, 0.30, 0.42, 0.66, night, 1.16 * gk, 0.98, 0.72, golden, wet);
  mix3(_lit.hand, 1.00, 0.94, 0.84, 0.40, 0.245, 0.130, night, 1.08 * gk, 0.90, 0.68, golden, wet);
  return _lit;
}

/* ---------------------------------------------------------------------
   The blade trail (round 5, c57): three ghost copies of the BLADE only,
   sharing the blade geometry, posed a few frames back along the same
     stroke curve. They are invisible at rest and during the wind-up, and
   fade out over the recover, so the 0.12 s of the sweep leaves a readable
   arc instead of a blade teleporting. Zero allocation: the meshes and
     their materials are made once in build().
--------------------------------------------------------------------- */
const TRAIL_N = 3;
const TRAIL_STEP = 0.055;          /* one ghost every 55 ms of the stroke */
function updateTrail(u) {
  const tr = Tools.trail;
  if (!tr) return;
  const on = u >= WIND * 0.6 && u <= ARC + 0.30;
  const fade = on ? 1 - ramp(u, ARC + 0.06, ARC + 0.30) : 0;
  for (let i = 0; i < tr.length; i++) {
    const g = tr[i];
    const uu = u - (i + 1) * TRAIL_STEP;
    if (!on || uu < WIND * 0.4) {
      if (g.mesh.visible) { g.mesh.visible = false; g.mat.opacity = 0; }
      continue;
    }
    const p = poseAt(uu);
    g.mesh.visible = true;
    g.mesh.position.set(VM.x + p.ox, VM.y + p.oy, VM.z + p.oz);
    g.mesh.rotation.set(p.rx, p.ry, p.rz);
    g.mat.opacity = (0.30 - i * 0.085) * fade;
  }
}

const _sv = new THREE.Vector3();
/** spin the additive streak so its leading edge rides the blade (b141) */
function updateStreak(u, tool) {
  const s = Tools.arcStreak;
  if (!s) return;
  const on = u >= WIND * 0.5 && u <= ARC + 0.26;
  if (!on) {
    if (s.visible) { s.visible = false; s.material.opacity = 0; }
    return;
  }
  /* the blade points along the model's -X; project it into the camera plane */
  _sv.set(-1, 0, 0).applyEuler(tool.rotation);
  const ang = Math.atan2(_sv.y, _sv.x);
  s.visible = true;
  s.position.copy(tool.position);
  s.rotation.z = ang - STREAK_SPAN;
  /* it is brightest through the cut and gone by the end of the recover */
  const inK = ramp(u, WIND * 0.5, WIND + 0.05);
  const outK = 1 - ramp(u, ARC + 0.02, ARC + 0.26);
  s.material.opacity = 0.28 * Math.min(inK, outK);
}

/* ---------------------------------------------------------------------
   ROUND 10 (b141): the additive arc streak.

   The brief asks the swing to read with "a short additive arc streak". The
   three blade ghosts (round 5) are blade-shaped copies; a streak is LIGHT.
   One annulus sector laid in the plane the blade actually sweeps - the
   camera's own XY plane, because the viewmodel hangs off the camera and the
   stroke is mostly a roll about Z - coloured BRIGHT at its leading edge and
   BLACK at its trailing edge. Additive blending makes black add nothing, so
   the sector fades along the arc for free: no alpha attribute, one draw
   call, built once, zero per-frame allocation. Per frame it is spun so its
   leading edge sits on the blade and its opacity follows the phase.
--------------------------------------------------------------------- */
/* ROUND 13 (F5): "the streak is a band, not a 200 px sheet". The radial
   thickness is now 0.08 m (46 px at the viewmodel's distance) instead of
   0.165, and the span 52 degrees, so what follows the edge is a ribbon. */
const STREAK_SPAN = 0.72;
const STREAK_R0 = 0.185;
const STREAK_R1 = 0.240;

/* ROUND 13 (F11): the wet specular line. A chain of seven thin boxes laid
   along the blade's back, proud of the body in +Z, additive and pale, so in
   a storm the tool is not merely darker - it glistens. Built once. */
function buildWetStreak() {
  const list = [];
  const p = { x: 0, y: 0 };
  const q = { x: 0, y: 0 };
  for (let i = 0; i < 7; i++) {
    const t = 0.12 + i * 0.12;
    bez(t, p);
    bezD(t, q);
    const ql2 = Math.sqrt(q.x * q.x + q.y * q.y) || 1;
    const ang = Math.atan2(q.y / ql2, q.x / ql2);
    let nx = BLADE_C.x - p.x;
    let ny = BLADE_C.y - p.y;
    const nl = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= nl; ny /= nl;
    const w = 0.190 - 0.168 * Math.pow(t, 1.30);
    box(list, (ql2 / 7) * 1.6, w * 0.10, 0.006,
      p.x + nx * w * 0.10, p.y + ny * w * 0.10, 0.032,
      0, -0.06 - 0.30 * Math.pow(t, 1.5), ang, 0xdfeaf2, 300 + i);
  }
  const mat = new THREE.MeshBasicMaterial({
    color: 0xeaf4ff, vertexColors: true, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = assemble(list, mat, false);
  mesh.name = 'wetStreak';
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  mesh.visible = false;
  return mesh;
}
function buildStreak() {
  const g = new THREE.RingGeometry(STREAK_R0, STREAK_R1, 18, 1, 0, STREAK_SPAN);
  const pos = g.attributes.position;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const c = new THREE.Color(STREAK);
  for (let i = 0; i < n; i++) {
    const px = pos.getX(i), py = pos.getY(i);
    let k = Math.atan2(py, px) / STREAK_SPAN;   /* 0 tail .. 1 leading edge */
    if (k < 0) k = 0; else if (k > 1) k = 1;
    k *= k;                                     /* a thin bright head, long tail */
    const r = Math.sqrt(px * px + py * py);
    const rk = (r - STREAK_R0) / (STREAK_R1 - STREAK_R0);
    const f = k * (0.30 + 0.70 * rk);
    col[i * 3] = c.r * f; col[i * 3 + 1] = c.g * f; col[i * 3 + 2] = c.b * f;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  m.name = 'swingStreak';
  m.frustumCulled = false;
  m.renderOrder = 8;
  m.visible = false;
  return m;
}

/* ---------------------------------------------------------------------
   ROUND 15 (task 4): the "+N" count, 34-40 px above the crosshair.

   The cut's reward has to be ON the frame the cut happened, and hud owns the
   DOM - so the count is a sprite in CAMERA space, hung off the viewmodel
   root, drawn on a canvas in code (PROMPT 14: no images). It is 37 px above
   the crosshair at every fov (the offset is solved from the camera's own
   projection each frame), it fades in over the first 0.12 s and out over the
   last 0.30 s of its 0.9 s life, and it never moves after that except the
   6 px rise. Named 'cutCount' so photo mode and DBG.only can find it.
--------------------------------------------------------------------- */
let countCv = null;
let countTex = null;
let countSprite = null;
let countT = 0;
const COUNT_LIFE = 0.9;
function drawCount(n) {
  if (!countCv) return;
  const g = countCv.getContext('2d');
  g.clearRect(0, 0, 256, 128);
  g.font = 'bold 86px Noto Serif KR, Georgia, "Times New Roman", serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 12;
  g.strokeStyle = 'rgba(28,18,6,0.88)';
  g.strokeText('+' + n, 128, 66);
  g.fillStyle = '#ffe6a8';
  g.fillText('+' + n, 128, 66);
  countTex.needsUpdate = true;
}
function buildCount() {
  countCv = document.createElement('canvas');
  countCv.width = 256;
  countCv.height = 128;
  countTex = new THREE.CanvasTexture(countCv);
  if ('colorSpace' in countTex) countTex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: countTex, transparent: true, opacity: 0,
    depthTest: false, depthWrite: false,
  });
  countSprite = new THREE.Sprite(mat);
  countSprite.name = 'cutCount';
  countSprite.renderOrder = 30;
  countSprite.visible = false;
  /* anchor at the BOTTOM of the glyph box so the rise moves the text up */
  countSprite.center.set(0.5, 0.0);
  return countSprite;
}
/** put the count where the row asks: 37 px above the crosshair, every fov */
function placeCount() {
  const cam = Tools.cam;
  if (!countSprite || !cam) return;
  const z = -0.70;
  const halfH = Math.abs(z) * Math.tan((cam.fov * Math.PI / 180) * 0.5);
  const rise = (1 - countT / COUNT_LIFE) * 0.012;
  countSprite.position.set(0, (37 / 360) * halfH + rise, z);
  const h = (30 / 720) * 2 * halfH / 0.66;
  countSprite.scale.set(h * 2, h, 1);
  countSprite.material.opacity = Math.min(1, (COUNT_LIFE - countT) / 0.12) * Math.min(1, countT / 0.30);
}

export function build(camera) {
  Tools.root = new THREE.Group();
  Tools.root.name = 'viewmodel';
  Tools.cam = camera || null;
  Tools.tool = makeScythe(true, true);
  /* ROUND 11: the second hand, which joins the grip on the swing */
  Tools.handFar = Tools.tool.getObjectByName('scytheHandFar') || null;
  /* a viewmodel is a cheat: scaled down and held a little way off the eye
     so a 1.8 m scythe reads as a hand prop instead of a beam across the
     screen. VM below is the only place the rest pose is tuned. */
  Tools.tool.scale.setScalar(VM.scale);
  Tools.root.add(Tools.tool);
  /* the three blade ghosts of the motion trail */
  const bladeMesh = Tools.tool.getObjectByName('scytheBlade');
  Tools.trail = [];
  if (bladeMesh && bladeMesh.geometry) {
    for (let i = 0; i < TRAIL_N; i++) {
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, opacity: 0,
        depthWrite: false, side: THREE.DoubleSide,
      });
      /* the ghosts share the blade's ribbon geometry, so they need the same
         two-sided rule as the blade itself */
      const gm = new THREE.Mesh(bladeMesh.geometry, mat);
      gm.frustumCulled = false;
      gm.renderOrder = 7;
      gm.visible = false;
      gm.scale.setScalar(VM.scale);
      Tools.root.add(gm);
      Tools.trail.push({ mesh: gm, mat: mat });
    }
  }
  Tools.arcStreak = buildStreak();
  Tools.root.add(Tools.arcStreak);
  /* ROUND 15 (task 4): the +N count above the crosshair */
  Tools.count = buildCount();
  Tools.root.add(Tools.count);
  /* ROUND 13 (F11): the wet specular line, a child of the TOOL so it rides
     the swing with the blade and needs no pose of its own. */
  Tools.wetMesh = buildWetStreak();
  Tools.tool.add(Tools.wetMesh);
  Tools.root.visible = false;
  if (camera) camera.add(Tools.root);
  return Tools.root;
}

export function start() {
  if (Tools.phase >= 0 && Tools.phase < 0.72) return false;
  const sc = scythe();
  Tools.dur = Math.max(0.2, sc.dur * rhythmMul(Tools.streak));
  Tools.phase = 0;
  Tools.t = 0;
  cutFired = false;
  swooshFired = false;
  return true;
}

export function reset() {
  Tools.phase = -1;
  Tools.t = 0;
  Tools.streak = 0;
  Tools.streakTimer = 0;
  Tools.swingAmount = 0;
  Tools.dipPitch = 0;
  Tools.dipRoll = 0;
  Tools.sweepYaw = 0;
}

/* one frame: pose the tool, run the camera dip, fire the cut */
export function update(dt, ctx) {
  const S = Deps.S;
  const P = S.player;
  const sc = scythe();

  goldCheck -= dt;
  if (goldCheck <= 0) {
    goldCheck = 1;
    Tools.golden = !!sc.golden;
  }

  /* ---- idle sway: the mouse and the walk bob ------------------------ */
  idleT += dt;
  const kx = ctx && ctx.lookDX ? ctx.lookDX : 0;
  const ky = ctx && ctx.lookDY ? ctx.lookDY : 0;
  const f = 1 - Math.exp(-dt * 9);
  swayX += (Math.max(-0.05, Math.min(0.05, -kx * 0.00035)) - swayX) * f;
  swayY += (Math.max(-0.05, Math.min(0.05, ky * 0.00035)) - swayY) * f;

  /* ---- advance the swing -------------------------------------------- */
  let u = -1;
  /* ROUND 14 (R10a): a debug dial, read by nobody but a probe. `Tools.hold >= 0`
     freezes the swing at that phase so a screenshot can be taken AT a phase:
     a 0.42 s stroke cannot be photographed with shot.mjs's sequential actions,
     and round 13's row ("the whole tool inside a 20 px border at six swing
     phases") can only be proved by looking at the pngs, not at numbers.
     Nothing in the game sets it; DBG / shot.mjs does. */
  if (Tools.hold >= 0) {
    u = Math.min(1, Tools.hold);
    Tools.phase = u;
    Tools.t = u * Tools.dur;
    P.swinging = (1 - u) * Tools.dur;
    Tools.swingAmount = u < WIND ? 0.3 * (u / WIND)
      : (u < ARC ? 0.3 + 0.7 * ((u - WIND) / (ARC - WIND)) : 1 - (u - ARC) / (1 - ARC));
  } else if (Tools.phase >= 0) {
    Tools.t += dt;
    u = Tools.t / Tools.dur;
    if (u >= 1) {
      Tools.phase = -1;
      u = -1;
      Tools.streakTimer = 1.6;
      Tools.dipPitch = 0;
      Tools.dipRoll = 0;
      Tools.sweepYaw = 0;
      Tools.swingAmount = 0;
      P.swinging = 0;
    } else {
      Tools.phase = u;
      P.swinging = (1 - u) * Tools.dur;
      if (u < WIND) Tools.swingAmount = 0.3 * (u / WIND);
      else if (u < ARC) Tools.swingAmount = 0.3 + 0.7 * ((u - WIND) / (ARC - WIND));
      else Tools.swingAmount = 1 - (u - ARC) / (1 - ARC);
    }
  } else {
    P.swinging = 0;
    Tools.swingAmount = 0;
    if (Tools.streakTimer > 0) {
      Tools.streakTimer -= dt;
      if (Tools.streakTimer <= 0) Tools.streak = 0;
    }
  }

  /* ROUND 15 (task 4): the swoosh on the frame the blade LEAVES the wind-up.
     Round 14 fired it in start(), i.e. on the button press, 0.18 s before the
     blade moved - the sound arrived before the event it belonged to. */
  if (u >= SWOOSH_AT && u < ARC && !swooshFired) {
    swooshFired = true;
    play('swoosh');
  }

  /* ROUND 15 (task 4): the +N count's clock and its place on the frame */
  if (countT > 0) {
    countT -= dt;
    if (countT <= 0) { countT = 0; if (countSprite) countSprite.visible = false; }
  }
  if (countSprite) {
    countSprite.visible = countT > 0;
    if (countT > 0) placeCount();
  }

  /* ---- the light on the viewmodel (c44) -------------------------------
     Round 2 and round 3 both tried an emissive "glint" on the blade and
     both leaked: at t = 0.92 the scythe still read as a glowing orange
     ribbon, because the real culprit was the night lantern - a 5 cd lamp
     at the farmer's belt, 0.9 m from a LIT material hanging off the
     camera. There is no glint any more and no emissive at any hour: the
     viewmodel is unlit, its shading is baked, and viewLight() is the whole
     story - bright and neutral by day, warm at golden hour, a dim amber
     at night. */
  const tod = S.t;
  /* ROUND 13 (F11): the weather's wetness comes from land's light rig, which
     core and crops already read. Guarded: while land is not up the tool is
     simply dry. */
  const rig = World && World.lightRig;
  const wet = rig && typeof rig.wet === 'number' ? Math.min(1, Math.max(0, rig.wet)) : 0;
  Tools.wet = wet;
  const L = viewLight(tod, Tools.golden, wet);
  /* ROUND 15 (P11): the soft specular that MOVES with the swing. The bright
     edge is a multiplier on its own material, so a bell across the arc plus
     a slow idle shimmer makes the highlight run along the blade as it sweeps
     and settle when the tool rests. Capped at 1.35 so a night frame never
     clips the moon rim into a white bar. */
  let glint = 1 + 0.05 * Math.sin(idleT * 2.3);
  if (u >= WIND && u < ARC) {
    const gk = (u - WIND) / (ARC - WIND);
    glint += 0.55 * Math.sin(gk * Math.PI);
  }
  if (glint > 1.35) glint = 1.35;
  if (vmMats) {
    vmMats.wood.color.setRGB(L.wood.r, L.wood.g, L.wood.b);
    vmMats.steel.color.setRGB(L.steel.r, L.steel.g, L.steel.b);
    vmMats.edge.color.setRGB(L.edge.r * glint, L.edge.g * glint, L.edge.b * glint);
    vmMats.hand.color.setRGB(L.hand.r, L.hand.g, L.hand.b);
  }
  /* the wet specular line on the blade's back: only in weather, and it
     fades in over the first 20 % of the rain so a shower does not snap on */
  if (Tools.wetMesh) {
    const on = wet > 0.05;
    Tools.wetMesh.visible = on;
    if (on) Tools.wetMesh.material.opacity = 0.10 + 0.30 * Math.min(1, (wet - 0.05) / 0.2);
  }

  /* ---- pose ---------------------------------------------------------
     Round 5 (c57): the pose is a pure function of the phase (poseAt /
     dipAt above) so the blade trail can be posed with the same math. At
     rest the tool breathes (0.22 Hz), bobs with the walk and follows the
     mouse; during the swing it is the analytic stroke. */
  const tool = Tools.tool;
  if (tool) {
    let ox = 0;
    let oy = 0;
    let oz = 0;
    let rx = VM.rx;
    let ry = VM.ry;
    let rz = VM.rz;
    if (u >= 0) {
      const p = poseAt(u);
      ox = p.ox; oy = p.oy; oz = p.oz;
      rx = p.rx; ry = p.ry; rz = p.rz;
      const d = dipAt(u, _dip);
      Tools.dipPitch = d.p;
      Tools.dipRoll = d.r;
      Tools.sweepYaw = d.s;
    } else {
      Tools.dipPitch = 0;
      Tools.dipRoll = 0;
      Tools.sweepYaw = 0;
      const bob = ctx && ctx.bobY ? ctx.bobY : 0;
      const speed = ctx && ctx.speed ? ctx.speed : 0;
      /* the breath: a slow rise and fall on top of the walk bob */
      oy += Math.sin(idleT * 1.35) * 0.006 - bob * 0.55;
      oy += Math.sin(idleT * 1.42) * 0.0032;
      ox += Math.cos(idleT * 0.9) * 0.004 + swayX;
      oy += swayY;
      oz += Math.sin(idleT * 2.1) * 0.004;
      rz += Math.sin(idleT * 1.1) * 0.02 - swayX * 0.5;
      rx += swayY * 0.8;
      ry += -swayX * 0.6;
      if (speed > 0.5) {
        const s = Math.min(1, speed / 6);
        rz += Math.sin(idleT * 6.8) * 0.03 * s;
        oy += Math.abs(Math.sin(idleT * 3.4)) * 0.012 * s;
      }
      if (ctx && ctx.gathering) {
        oy -= 0.11;
        oz -= 0.05;
        rx += 0.55;
        rz -= 0.30;
      }
    }
    tool.position.set(VM.x + ox, VM.y + oy, VM.z + oz);
    tool.rotation.set(rx, ry, rz);
    /* ROUND 11 (A10): the second hand. At rest he carries the scythe ONE
       handed - the near hand on the top nib, its sleeve running off the
       bottom-right corner - and the far hand rides up the snath from the
       butt side during the wind-up and closes the grip on the lower nib, so
       the stroke is two-handed and the carry is not. The slide is 0.34 model
       metres (14 cm at VM.scale) over the first 90 % of the wind-up: fast
       enough to read as a hand coming up, short enough that it never crosses
       the near hand's own position. */
    const fh = Tools.handFar;
    if (fh) {
      if (u < 0) {
        if (fh.visible) fh.visible = false;
      } else {
        const k = ramp(u, 0.0, WIND * 0.9);
        const s = 1 - k;
        fh.visible = true;
        /* ROUND 15: the upper hand comes up from below-right (his hip side)
           and closes on the UPPER grip, so the stroke is two-handed and the
           carry is not. */
        fh.position.set(s * 0.26, s * -0.16, s * 0.10);
      }
    }
    updateTrail(u);
    updateStreak(u, tool);
  }

  /* ---- the cut lands ------------------------------------------------ */
  if (u >= 0 && !cutFired && u >= CUT_AT) {
    cutFired = true;
    const sy = Math.sin(P.yaw);
    const cy = Math.cos(P.yaw);
    /* ROUND 15 (task 4): the bits are thrown in the SWING's direction, not
       straight ahead. The blade sweeps left-to-right across the arc, so the
       cut direction is the view forward rotated 0.5 rad toward his right:
       the grain leaves along the stroke instead of popping straight out. */
    const ca = Math.cos(0.5);
    const sa = Math.sin(0.5);
    TOOLFWD.set(-sy * ca + cy * sa, 0, -cy * ca - sy * sa);
    const res = cutArc(P.pos, TOOLFWD, sc.radius, sc.half);
    const count = res && res.count ? res.count : 0;
    if (count > 0) {
      /* ROUND 16 (T1.1): ONE cut number on the frame. The hud queues its own "+N" from
         `crop:cut` at DESIGN 30 W12a's anchor (90 px over the crosshair, 34-40 px type);
         this sprite was a second number 37 px over the crosshair for the same 0.9 s. The
         sprite now only fires when the hud has no number of its own live - which is the
         small-cut case (the hud stays silent under 10 plants), so nothing is lost. */
      const hudHasOne = !!(Hud && Hud.cutFloatLive && Hud.cutFloatLive());
      if (!hudHasOne) { countT = COUNT_LIFE; drawCount(count); }
      /* ROUND 6 (b94): the crunch rides with the size of the swing. A
         90-plant cut is brighter and louder than a 10-plant one, so the
         voice gets a pitch and a gain that climb with the count. NOTE:
         core's `crunch(t)` ignores `o.pitch` today (only `footstep` and
         `bell` read it) - the request is in API.md under Round 6 (farmer)
         and the gain half works now, so the two swings are already
         different; the pitch arrives the moment core honours it. */
      const k = Math.min(1, count / 90);
      play('crunch', { pitch: 0.88 + k * 0.62, gain: 0.80 + k * 0.55 });
      Tools.streak = Tools.streak < 5 ? Tools.streak + 1 : 5;
      Tools.streakTimer = 1.6;
      /* x1 Swift Harvest: every swing also gathers a little of what it cut */
      if (has('x1')) {
        const g = gatherAt(P.pos, 3.0, 0.3);
        if (g && g.grain > 0) {
          Deps.State.addGrain(g.grain);
          play('gather');
        }
      }
    }
  }
}

export function setMode(fp) {
  if (Tools.root) Tools.root.visible = !!fp;
}

/* ---------------------------------------------------------------------
   DEBUG (PROMPT 14, round 10 b141). shot.mjs cannot crop a png and the
   orchestrator reads "a brown box and no hand" off a 1280x720 frame, so the
   viewmodel answers the question in numbers instead: the NDC bounding box of
   everything the camera carries, plus the NDC of the four points that decide
   whether the hand reads - the collar, the two grips and the blade tip.
   NDC is -1..1 on both axes with +y up, so a point is ON SCREEN when both
   of its coordinates are inside -1..1 and below y = -0.6 is the bottom
   corner band. Nothing here runs in the game loop.
--------------------------------------------------------------------- */
const _pv = new THREE.Vector3();
function ndcOf(obj, x, y, z, cam) {
  _pv.set(x, y, z);
  obj.localToWorld(_pv);
  _pv.project(cam);
  return { x: +_pv.x.toFixed(3), y: +_pv.y.toFixed(3) };
}
/** the screen-pixel box of everything the camera is drawing right now */
function pxBox() {
  const root = Tools.root;
  const cam = Tools.cam;
  if (!root || !cam || !root.visible) return null;
  cam.updateMatrixWorld(true);
  root.updateMatrixWorld(true);
  let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
  root.traverse((o) => {
    /* only what is actually drawn: an invisible ghost still parked at the
       camera's own origin projects to infinity and poisons the box. The +N
       count sprite is a screen-space label, not part of the tool. */
    if (!o.geometry || !o.visible || o.isSprite) return;
    let p = o;
    let vis = true;
    while (p) { if (!p.visible) { vis = false; break; } p = p.parent; }
    if (!vis) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox;
    for (let i = 0; i < 8; i++) {
      _pv.set(i & 1 ? bb.max.x : bb.min.x,
        i & 2 ? bb.max.y : bb.min.y,
        i & 4 ? bb.max.z : bb.min.z);
      o.localToWorld(_pv);
      _pv.project(cam);
      if (!isFinite(_pv.x) || !isFinite(_pv.y)) continue;
      if (_pv.x < x0) x0 = _pv.x;
      if (_pv.x > x1) x1 = _pv.x;
      if (_pv.y < y0) y0 = _pv.y;
      if (_pv.y > y1) y1 = _pv.y;
    }
  });
  return {
    x0: Math.round((x0 + 1) * 640), y0: Math.round((1 - y1) * 360),
    x1: Math.round((x1 + 1) * 640), y1: Math.round((1 - y0) * 360),
  };
}
/* ROUND 14 (R10a). The row asks for "the whole tool (blade, snath, grips,
   hand, cuff) inside a 20 px border on every side, at every phase", and a
   single merged box cannot say WHICH part leaves the frame. These two helpers
   box one named mesh and union two boxes, so probeAt() can answer per part. */
function objBox(o) {
  const cam = Tools.cam;
  if (!o || !o.geometry || !cam) return null;
  cam.updateMatrixWorld(true);
  o.updateMatrixWorld(true);
  if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
  const bb = o.geometry.boundingBox;
  let x0 = 9, y0 = 9, x1 = -9, y1 = -9;
  for (let i = 0; i < 8; i++) {
    _pv.set(i & 1 ? bb.max.x : bb.min.x,
      i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
    o.localToWorld(_pv);
    _pv.project(cam);
    if (!isFinite(_pv.x) || !isFinite(_pv.y)) continue;
    if (_pv.x < x0) x0 = _pv.x;
    if (_pv.x > x1) x1 = _pv.x;
    if (_pv.y < y0) y0 = _pv.y;
    if (_pv.y > y1) y1 = _pv.y;
  }
  return {
    x0: Math.round((x0 + 1) * 640), y0: Math.round((1 - y1) * 360),
    x1: Math.round((x1 + 1) * 640), y1: Math.round((1 - y0) * 360),
  };
}
function unionBox(a, b) {
  if (!a) return b; if (!b) return a;
  return {
    x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1),
  };
}
/** the smallest gap between a box and any edge of the 1280x720 frame */
function borderOf(px) {
  if (!px) return -1;
  return Math.min(px.x0, px.y0, 1280 - px.x1, 720 - px.y1);
}

Tools.probe = function () {
  const root = Tools.root;
  const cam = Tools.cam;
  const px = pxBox();
  if (!px) return null;
  const t = Tools.tool;
  const ny1 = snathY(NIB1X / SNATH_LEN);
  const ny2 = snathY(NIB2X / SNATH_LEN);
  return {
    px: px,
    /** round 12 (W9a): true when every pixel of the viewmodel is inside
        1280x720 with a 12 px border - the row's "nothing clipped" test */
    inFrame: px.x0 >= 12 && px.y0 >= 12 && px.x1 <= 1268 && px.y1 <= 708,
    collar: ndcOf(t, 0, 0, 0, cam),
    gripLow: ndcOf(t, NIB1X, ny1, 0, cam),
    gripHigh: ndcOf(t, NIB2X, ny2, 0, cam),
    phase: +Tools.phase.toFixed(3),
  };
};

/* ROUND 12 (W9a). The row asks for the blade, the snath and the hand inside
   the frame AT REST and MID-SWING, and a screenshot cannot say "mid-swing"
   (the golden scythe runs in 0.246 s). probeAt(u) poses the tool at swing
   phase u - the same poseAt() math the game uses, without the idle sway or
   the cut - measures the box and puts the pose back. It runs nothing in the
   game loop; DBG and the orchestrator call it. */
Tools.probeAt = function (u) {
  const tool = Tools.tool;
  const root = Tools.root;
  if (!tool || !root) return null;
  const wasVis = root.visible;
  root.visible = true;
  const p = poseAt(u);
  const ph = Tools.phase;
  tool.position.set(VM.x + p.ox, VM.y + p.oy, VM.z + p.oz);
  tool.rotation.set(p.rx, p.ry, p.rz);
  const fh = Tools.handFar;
  const fWas = fh ? fh.visible : false;
  if (fh) {
    const k = ramp(u, 0.0, WIND * 0.9);
    const s = 1 - k;
    fh.visible = true;
    fh.position.set(s * 0.26, s * -0.16, s * 0.10);
  }
  updateTrail(u);
  updateStreak(u, tool);
  const px = pxBox();
  const grip = ndcOf(tool, NIB1X, snathY(NIB1X / SNATH_LEN), 0, Tools.cam);
  const tip = ndcOf(tool.getObjectByName('scytheBlade') || tool, BLADE_P2.x, BLADE_P2.y, 0, Tools.cam);
  /* put it back: the next update() would anyway, but a probe must not leave
     the game mid-swing with the ghosts lit */
  if (fh) fh.visible = fWas;
  if (ph < 0) { updateTrail(-1); updateStreak(-1, tool); }
  root.visible = wasVis;
  if (!px) return null;
  /* ROUND 14 (R10a): the same box, broken into the parts the row names, so
     a phase that cuts the GRIP can be told from one that cuts the BLADE.
     `cuff` and `end` are the two points that decide whether the forearm
     leaves the frame: the cuff is the last thing that is still "the tool",
     `end` is the sleeve's far cap (the arm, which the row does not count). */
  const blade = unionBox(objBox(tool.getObjectByName('scytheBlade')),
    objBox(tool.getObjectByName('scytheEdge')));
  const snath = objBox(tool.getObjectByName('scytheWood'));
  const hand = unionBox(objBox(tool.getObjectByName('scytheHand')),
    (fWas || (fh && fh.visible)) ? objBox(fh) : null);
  const cuff = ndcOf(tool, NIB2X + 0.150, snathY(NIB2X / SNATH_LEN), 0, Tools.cam);
  const end = ndcOf(tool, NIB2X + 0.450, snathY(NIB2X / SNATH_LEN) - 0.13, 0, Tools.cam);
  return {
    px: px, border: borderOf(px), parts: { blade: blade, snath: snath, hand: hand },
    cuffPx: { x: Math.round((cuff.x + 1) * 640), y: Math.round((1 - cuff.y) * 360) },
    endPx: { x: Math.round((end.x + 1) * 640), y: Math.round((1 - end.y) * 360) },
    grip: grip, tip: tip, u: +u.toFixed(3),
  };
};

/* DEBUG (round 10): blow the viewmodel up so a probe can look at the hand's
   own structure at 1:1 instead of squinting at 40 pixels of it. The rest
   pose, the ghosts and the streak all follow. Nothing in the game calls it. */
Tools.setScale = function (s) {
  VM.scale = s;
  if (Tools.tool) Tools.tool.scale.setScalar(s);
  if (Tools.trail) {
    for (let i = 0; i < Tools.trail.length; i++) Tools.trail[i].mesh.scale.setScalar(s);
  }
};

/* the state object carries the module's API too, so index.js can reach
   everything through one import and DBG can drive any of it */
Tools.build = build;
Tools.start = start;
Tools.update = update;
Tools.reset = reset;
Tools.setMode = setMode;
Tools.makeScythe = makeScythe;
