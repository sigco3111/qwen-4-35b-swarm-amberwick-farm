/* =====================================================================
   games/farm/src/farmer/avatar.js     owner: farmer

   The voxel farmer you see in third person: a straw hat, blue overalls,
   a red shirt, boots, a sack on the hip and a lantern on the belt at
   night. He walks (a proper cycle), swings the scythe, bends down to
   gather and sits in a cab. Every part is merged into as few meshes as
   the animation allows, so the whole farmer is about eight draw calls.

   The model faces -Z in local space, which is exactly the player's
   forward vector, so root.rotation.y = S.player.yaw and nothing else.
===================================================================== */
import * as THREE from 'three';
import { COL, box, cyl, limb, assemble, lambert, glowTexture, poolTexture, basicVC, paint } from './vox.js';
import { makeScythe, Tools } from './tools.js';
import { Deps, BASE, groundAt } from './env.js';

/* ---------------------------------------------------------------------
   ROUND 6 (b108) - the Surface Value Kit on the farmer (DESIGN 24.2).

   Round 5 gave him a red shirt, blue jeans and a yellow hat, each ONE flat
   hex, so at 4 m he read as three coloured boxes. Every garment now has
   three tones - a mid, a lighter sun/top tone and a darker underside -
   plus a shadow line where the arms meet the body and a value step under
   the hat brim. Nothing here is darker than #2a2a2a (DESIGN 24.4 row 9)
   and nothing is brighter than #f4ecd8.
--------------------------------------------------------------------- */
/* ROUND 9 (b138, DESIGN 27.2 P13). Round 8 gave him the right parts and the
   wrong VALUES: at 3 m the frame read as a flat hat plate over a grey head
   over a red box over blue boxes, because every part that touches another
   part was within a few luminance steps of it. Three rules follow from the
   png (shots/farm-071749-12957-02.png):
     1. anything that OVERLAPS another mass gets a DARKER tone than the mass
        it overlaps, so the overlap reads as a shadow line and not as a
        continuation (the arms, the straps, the brim's underside);
     2. the skin is not a highlight - #e8b48a under a golden-hour sun clips
        to white and the head became a grey box; it is a mid tan now and the
        band under the brim is two steps darker than it;
     3. every garment gets a lit edge on the side the sun is on and a shade
        edge on the other, so a 3 m frame has at least five value steps.
   Nothing here is darker than #2a2a2a or brighter than #f4ecd8 (DESIGN 24.4). */
const SHIRT = 0xb8453a, SHIRT_L = 0xd45c48, SHIRT_D = 0x8b3128, SHIRT_S = 0x6e2820;
const OVR = 0x3f5a8a, OVR_L = 0x55759f, OVR_D = 0x2c4165;
const SKIN = 0xd7a173, SKIN_D = 0xb07c50, SKIN_SH = 0x8d5f3c;   /* the brim shade */
const BOOT = 0x4a3626, BOOT_D = 0x37281b;
/* ROUND 12 (W9b): a boot needs three values or it is one dark blob on dirt -
   the cuff (lit, where the trouser ends), the body, and the sole (the contact
   line). BOOT_L is one step up from BOOT, the same step the shirt and the
   overalls already use between their three tones. */
const BOOT_L = 0x63492f;
/* ROUND 9 (b138): the straw is a step warmer and a step darker than round
   8's. Measured on shots/farm-073117-27663-02.png the crown read olive
   green: #e0c060 under a cool ambient (the sun is behind him at golden
   hour) desaturates to khaki. A more saturated, slightly darker albedo
   keeps its yellow in shade as well as in sun. */
/* ROUND 11 (A10): the shape of the hat was fixed in round 10 and the png
   (shots/farm-090335-18710-02.png, the front three-quarter at 3 m) then
   showed its second fault: the straw read OLIVE GREEN. The crown and the top
   of the brim face the sky, and the sky ambient is cool, so a yellow albedo
   with a green bias (0xc9a13e is 40 % green of its red-green span) desaturates
   straight to khaki. These are the same three values pulled toward orange -
   red up, green down - so the sun-side and the sky-side agree on "straw". */
const STRAW = 0xd09a30, STRAW_L = 0xf2c25a, STRAW_D = 0xa87c26, STRAW_SH = 0x6f5620;
const HATBAND = 0x7a5a34, HATBAND_L = 0x9c784a;
const SACKC = 0xc8a86a, SACK_D = 0xa2834e, SACK_L = 0xdcc08a;
const GRAIN = 0xe8c463, GRAIN_D = 0xc39a3e;    /* the grain he is carrying */
const IRON = 0x4c463e, IRON_L = 0x6b6459, IRON_D = 0x332e28;
const STRAP = 0x5d4326, STRAP_D = 0x4a3520;   /* the scythe's back strap (b129) */
const SWOOSH = 0xfff0c4;                       /* the blade arc in third person */

const _v = new THREE.Vector3();
const _negX = new THREE.Vector3(-1, 0, 0);
const _restQ = new THREE.Quaternion();
/* the carry basis for the over-the-shoulder scythe (round 5, c57) */
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();
const _m4 = new THREE.Matrix4();

export const Avatar = {
  root: null,
  visible: true,
  night: false,
  idle: false,
  wet: 0,          /* 0 dry .. 1 soaked: darkens and cools the whole cloth */
  light: null,
  glow: null,
  pool: null,
  fpLantern: null,
  bend: 0,        /* 0..1 how far he is bent over gathering */
  sit: 0,         /* 0..1 sitting in a cab */
  walkPhase: 0,
  dist: 0,
  sackStep: -1,   /* 0..4, the grain bulge step actually applied */
  /** the machine he is sitting in: { x, y, z, yaw }, or null on foot */
  ride: null,
  /** DEBUG (PROMPT 14). shot.mjs runs its actions in order, so a screenshot
      always lands AFTER the key is up and a walking or gathering pose cannot
      be photographed with a hold. Two dials let a probe pose him without
      input: `probeSpeed` feeds the walk cycle as if he were moving, and
      `gather.force` (in gather.js) holds the bend. Both default to nothing
      and no gameplay reads them. */
  probeSpeed: 0,
};

let matBody = null;
let matGlow = null;

let torso = null;
let head = null;
let armL = null;
let armR = null;
let shinL = null;
let shinR = null;
let legL = null;
let legR = null;
let lean = null;
let sackG = null;
let sackFill = null;
let arcPivot = null;
let arcMat = null;
let lantern = null;
let hatG = null;

/* the carried scythe's poses: the back strap (round 8), OVER THE SHOULDER
   while he walks (round 10) and the sweep of the swing (round 9) */
const restQ = new THREE.Quaternion();
const restP = new THREE.Vector3();
const carryQ = new THREE.Quaternion();
const carryP = new THREE.Vector3();
const swingQ = new THREE.Quaternion();
const swingP = new THREE.Vector3();
const baseP = new THREE.Vector3();
const baseQ = new THREE.Quaternion();
const _ax = new THREE.Vector3();
const _ay = new THREE.Vector3();
const _az = new THREE.Vector3();
const _mB = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
let carry = null;    /* the scythe the third person farmer carries */

function bodyMat() {
  if (!matBody) matBody = lambert(true);
  return matBody;
}
function glowMat() {
  if (!matGlow) matGlow = new THREE.MeshBasicMaterial({ color: COL.lantern });
  return matGlow;
}

function merged(list, shadow) {
  return assemble(list, bodyMat(), shadow !== false);
}

/* ---------------------------------------------------------------------
   build. `camera` is optional: with it, the first person lantern prop is
   hung off the camera as well (round 6, b95).
--------------------------------------------------------------------- */
export function build(scene, camera) {
  const root = new THREE.Group();
  root.name = 'farmer';
  /* ROUND 15: kept so Avatar.frameProbe() can project him through the game
     camera without reaching into core's scene */
  if (camera) camRef = camera;
  lean = new THREE.Group();
  /* ROUND 15: named so Avatar.frameProbe() can box THE FARMER and not the
     scythe he carries over his shoulder, which widens the box to the left
     and drags his measured centre off the row's 38-45 % */
  lean.name = 'farmerBody';
  root.add(lean);

  /* ---- legs (pivot at the hip, y 0.80) ------------------------------
     ROUND 9 (b138): the leg has a KNEE now. Round 8's leg was one straight
     box, so "sitting in a cab" could only be a straight leg swung backward -
     the farmer sat with his feet behind him and his head through the roof.
     Thigh + shin is two groups and one extra draw call each, and it gives
     the sit pose (thigh forward, shin down) and a walk with a real knee.
     The numbers below add up to exactly round 8's leg when both rotations
     are zero, so the standing silhouette does not move. */
  function leg(side) {
    const g = new THREE.Group();
    g.position.set(0.135 * side, 0.80, 0);
    const tl = [];
    /* three tones down the thigh: the lit outer face, the mid, and a dark
       knee band, so the leg is not one blue rectangle from any angle */
    box(tl, 0.20, 0.40, 0.22, 0, -0.20, 0, 0, 0, 0, OVR, side > 0 ? 3 : 5);
    box(tl, 0.055, 0.39, 0.225, 0.085 * side, -0.20, 0, 0, 0, 0, OVR_L, 6);
    box(tl, 0.205, 0.07, 0.225, 0, -0.365, 0, 0, 0, 0, OVR_D, 7);
    g.add(merged(tl));
    const s = new THREE.Group();
    s.position.set(0, -0.40, 0);
    const sl = [];
    box(sl, 0.19, 0.30, 0.21, 0, -0.15, 0, 0, 0, 0, OVR, side > 0 ? 8 : 9);
    box(sl, 0.05, 0.28, 0.215, 0.08 * side, -0.15, 0, 0, 0, 0, OVR_L, 13);
    /* ROUND 12 (W9b). The boot was centred on the shin's own -0.40, which is
       world y 0.00 - so half of every boot was UNDER the ground and the only
       thing above the dirt was its top edge, in the same dark brown as the
       trouser it came out of. Row W9b asks for boots at 3 m. They now sit ON
       the ground (centre world y +0.08), with a lighter cuff that separates
       them from the blue leg and a dark sole that puts a contact line under
       them. The leg's length and the standing height are unchanged. */
    box(sl, 0.225, 0.055, 0.325, 0, -0.245, -0.040, 0, 0, 0, BOOT_L, 15);
    box(sl, 0.22, 0.16, 0.32, 0, -0.320, -0.045, 0, 0, 0, BOOT, 9);
    box(sl, 0.225, 0.045, 0.335, 0, -0.385, -0.045, 0, 0, 0, BOOT_D, 10);
    box(sl, 0.055, 0.15, 0.30, 0.085 * side, -0.320, -0.045, 0, 0, 0, BOOT_L, 16);
    s.add(merged(sl));
    g.add(s);
    lean.add(g);
    return { hip: g, knee: s };
  }
  const lL = leg(-1);
  const lR = leg(1);
  legL = lL.hip;
  legR = lR.hip;
  shinL = lL.knee;
  shinR = lR.knee;

  /* ---- torso (pivot at the hip too, so the lean bends at the waist) -- */
  torso = new THREE.Group();
  torso.position.set(0, 0.80, 0);
  lean.add(torso);
  {
    const list = [];
    box(list, 0.46, 0.24, 0.29, 0, 0.10, 0, 0, 0, 0, OVR, 11);      /* hips */
    box(list, 0.465, 0.07, 0.295, 0, 0.005, 0, 0, 0, 0, OVR_D, 12); /* hip underside */
    box(list, 0.485, 0.075, 0.305, 0, 0.215, 0, 0, 0, 0, BOOT, 13);     /* belt */
    box(list, 0.49, 0.03, 0.31, 0, 0.245, 0, 0, 0, 0, BOOT_D, 14);
    box(list, 0.50, 0.34, 0.28, 0, 0.40, 0, 0, 0, 0, SHIRT, 15);        /* chest */
    box(list, 0.505, 0.09, 0.285, 0, 0.255, 0, 0, 0, 0, SHIRT_D, 16);   /* under the chest */
    /* ROUND 9 (b138): the shoulders are 0.04 m narrower than round 8's and
       the arms hang OUTSIDE them, so the two masses overlap by 1 cm instead
       of 5 and the arm reads as an arm. The lit shoulder line stays. */
    box(list, 0.52, 0.13, 0.285, 0, 0.555, 0, 0, 0, 0, SHIRT, 17);      /* shoulders */
    box(list, 0.525, 0.045, 0.29, 0, 0.615, 0, 0, 0, 0, SHIRT_L, 18);   /* the lit shoulder line */
    box(list, 0.30, 0.30, 0.035, 0, 0.345, -0.145, 0, 0, 0, OVR, 19); /* bib */
    box(list, 0.305, 0.05, 0.04, 0, 0.205, -0.145, 0, 0, 0, OVR_D, 20);
    /* ROUND 9 (b138): the straps are 0.10 wide and run right up over the
       shoulder, so from the front the overalls are two blue bars over a red
       shirt and from the back they are two blue bars over the shoulder line.
       Round 8's were 0.075 and stopped at the bib, which is why the brief
       read "no straps". The brass buckle is unchanged. */
    box(list, 0.10, 0.26, 0.035, -0.115, 0.535, -0.14, 0, 0, 0, OVR_L, 21);
    box(list, 0.10, 0.26, 0.035, 0.115, 0.535, -0.14, 0, 0, 0, OVR_L, 23);
    box(list, 0.095, 0.04, 0.28, -0.115, 0.635, -0.01, 0, 0, 0, OVR, 25);
    box(list, 0.095, 0.04, 0.28, 0.115, 0.635, -0.01, 0, 0, 0, OVR, 27);
    box(list, 0.11, 0.08, 0.020, -0.115, 0.435, -0.150, 0, 0, 0, 0x2a2118, 22);
    box(list, 0.075, 0.055, 0.026, -0.115, 0.435, -0.158, 0, 0, 0, 0xc9a24a, 24);
    box(list, 0.11, 0.08, 0.020, 0.115, 0.435, -0.150, 0, 0, 0, 0x2a2118, 26);
    box(list, 0.075, 0.055, 0.026, 0.115, 0.435, -0.158, 0, 0, 0, 0xc9a24a, 27);
    /* ROUND 14 (R10b): the overalls' straps, seen from BEHIND. Round 9 put the
       two straps on the front and over the shoulder tops only, so from the
       third person camera - which is always behind him - the overalls were a
       red shirt over blue hips with nothing visibly holding them up. Two
       OVR_L bars run down the back from the shoulder line to the waist band,
       with a brass buckle where each meets it. */
    box(list, 0.10, 0.36, 0.035, -0.115, 0.460, 0.146, 0, 0, 0, OVR_L, 29);
    box(list, 0.10, 0.36, 0.035, 0.115, 0.460, 0.146, 0, 0, 0, OVR_L, 29);
    box(list, 0.095, 0.04, 0.045, -0.115, 0.292, 0.150, 0, 0, 0, 0xc9a24a, 30);
    box(list, 0.095, 0.04, 0.045, 0.115, 0.292, 0.150, 0, 0, 0, 0xc9a24a, 30);
    /* and the value step between the bib and the leg: a deep band at the
       waist where the bib meets the hips, in shadow */
    box(list, 0.31, 0.06, 0.045, 0, 0.245, -0.142, 0, 0, 0, OVR_D, 28);
    /* ROUND 9 (b138): the sack's own strap, ACROSS THE CHEST - right
       shoulder down to the left hip, where the sack hangs. Round 8 put the
       only diagonal on the back (the scythe's), so from the front the sack
       was a box with nothing holding it up. */
    box(list, 0.055, 0.66, 0.030, -0.030, 0.410, -0.152, 0, 0, -0.83, STRAP, 210);
    box(list, 0.020, 0.66, 0.034, 0.012, 0.404, -0.156, 0, 0, -0.83, STRAP_D, 211);
    box(list, 0.055, 0.16, 0.032, 0.196, 0.600, -0.100, 0, 0, -0.30, STRAP, 212);
    box(list, 0.070, 0.070, 0.030, -0.250, 0.215, -0.140, 0, 0, 0, 0xc9a24a, 213);
    /* ROUND 8 (b129): the leather strap the scythe hangs from - the same
       diagonal on the BACK only now, from the right shoulder to the left hip
       where the collar sits. */
    box(list, 0.055, 0.70, 0.030, 0.010, 0.400, 0.152, 0, 0, -0.60, STRAP, 202);
    box(list, 0.020, 0.70, 0.034, -0.030, 0.400, 0.156, 0, 0, -0.60, STRAP_D, 203);
    box(list, 0.050, 0.060, 0.040, -0.150, 0.140, 0.150, 0, 0, 0, STRAP_D, 204);
    torso.add(merged(list));
  }

  /* ---- the sack on the left hip, and the grain in it (b138) ----------
     Round 8's sack was one merged box, so "the sack fills" could not happen
     without rebuilding the mesh. It is two meshes now: the sack itself (a
     bulge that scales in four visible steps) and the grain inside it, which
     is hidden until the first step and then rises out of the mouth. The
     step is quantised on purpose - a smooth scale reads as nothing at 3 m,
     four steps read as "he got another fifty". */
  sackG = new THREE.Group();
  sackG.position.set(-0.30, 0.20, 0.02);
  torso.add(sackG);
  {
    const list = [];
    box(list, 0.28, 0.32, 0.24, 0, -0.16, 0, 0, 0, 0, SACKC, 29);
    box(list, 0.285, 0.09, 0.245, 0, -0.30, 0, 0, 0, 0, SACK_D, 30);   /* the underside */
    box(list, 0.055, 0.30, 0.225, -0.135, -0.16, 0, 0, 0, 0, SACK_L, 44);  /* the lit outer face */
    box(list, 0.055, 0.28, 0.225, 0.130, -0.15, 0, 0, 0, 0, 0x8a6f42, 35);/* the shade against him */
    box(list, 0.22, 0.11, 0.19, 0, 0.03, 0, 0, 0, 0, SACKC, 31);
    box(list, 0.235, 0.035, 0.205, 0, 0.005, 0, 0, 0, 0, 0x6b4a2c, 32);    /* the tie */
    box(list, 0.06, 0.05, 0.05, 0.07, 0.01, 0.10, 0, 0, 0.5, 0x4a3220, 34);/* the knot */
    box(list, 0.11, 0.06, 0.09, 0, 0.10, 0, 0, 0, 0, BOOT_D, 33);          /* the loop to the belt */
    sackG.add(merged(list));
    /* the grain: three mounds over the mouth, scaled by the step */
    const fl = [];
    box(fl, 0.20, 0.09, 0.17, 0, 0.06, 0, 0, 0, 0, GRAIN, 51);
    box(fl, 0.13, 0.07, 0.11, -0.05, 0.11, 0.02, 0, 0, 0.2, GRAIN_D, 52);
    box(fl, 0.10, 0.06, 0.10, 0.06, 0.10, -0.03, 0, 0, -0.2, GRAIN, 53);
    sackFill = merged(fl, false);
    sackFill.visible = false;
    sackG.add(sackFill);
  }

  /* ---- arms (pivot at the shoulder) ---------------------------------
     ROUND 9 (b138). Round 8's arm was SHIRT - the same hex as the chest it
     hangs from - 2 cm inside the shoulder box, so at 3 m it was the torso.
     The sleeve is now SHIRT_D (two steps darker than the chest), it hangs
     1.5 cm OUTSIDE the shoulder, the lit edge is on the outer face and the
     hand is skin. Darker than the body, outside the body, and it swings. */
  /* ROUND 10 (b141): the arm hangs 0.085 m OUTSIDE the shoulder box instead
     of 0.01, and the sleeve is 0.015 wider, so the two masses touch only at
     the shoulder cap and the arm reads as a separate limb from behind - the
     brief's "the arms swing outside the torso". The shadow wedge under the
     shoulder line is what keeps the join from reading as a gap. */
  function arm(side) {
    const g = new THREE.Group();
    g.position.set(0.345 * side, 0.50, 0);
    const list = [];
    box(list, 0.16, 0.30, 0.185, 0, -0.15, 0, 0, 0, 0, SHIRT_D, side > 0 ? 35 : 37);
    /* ROUND 11 (A10, "the torso gets shirt sleeves ... and two arms that
       swing with the walk"). Round 10 hung the arm 0.085 m outside the
       shoulder, which fixed the SILHOUETTE but not the READ: the sleeve's
       sun-side strip was SHIRT - the same hex as the chest it hangs beside -
       so at 3-4 m behind him the arm and the torso were one red mass and the
       brief still read "a red box on a blue box with no arms". Three changes:
       the sun side is SHIRT_L, one step LIGHTER than the chest, so the outer
       face of the sleeve is a separate value; a SHIRT_S shadow strip on the
       INNER face marks the gap between arm and body; and the cuff shadow is
       a full ring so the wrist is a step, not a cut. */
    box(list, 0.062, 0.29, 0.19, 0.056 * side, -0.15, 0, 0, 0, 0, SHIRT_L, 36);  /* the sun side */
    box(list, 0.028, 0.29, 0.185, -0.072 * side, -0.15, 0, 0, 0, 0, SHIRT_S, 39); /* the gap shadow */
    box(list, 0.165, 0.055, 0.19, 0, -0.29, 0, 0, 0, 0, SHIRT_S, 38);          /* the cuff shadow */
    box(list, 0.15, 0.20, 0.16, 0, -0.39, 0, 0, 0, 0, SKIN, 39);
    box(list, 0.16, 0.11, 0.17, 0, -0.52, -0.01, 0, 0, 0, SKIN_D, 41);
    box(list, 0.165, 0.04, 0.175, 0, -0.565, -0.01, 0, 0, 0, SKIN_SH, 42);
    g.add(merged(list));
    torso.add(g);
    return g;
  }
  armL = arm(-1);
  armR = arm(1);

  /* ---- head, face and the straw hat --------------------------------- */
  head = new THREE.Group();
  head.position.set(0, 0.62, 0);
  torso.add(head);
  {
    const list = [];
    box(list, 0.16, 0.09, 0.16, 0, 0.02, 0, 0, 0, 0, SKIN_SH, 43);            /* neck, in shadow */
    box(list, 0.33, 0.32, 0.32, 0, 0.21, 0, 0, 0, 0, SKIN, 45);                /* head */
    /* ROUND 9 (b138, P13): THE SHADE LINE. Round 8's head was one SKIN box
       under a brim 4 cm above it, so the brim threw no shade at all and the
       head read as a grey box (the sun is low and the top face is the one
       the camera sees). A SKIN_SH band across the top 9 cm of the head sits
       in the brim's shadow and gives the face a brow; the jaw keeps its own
       step below it. */
    box(list, 0.345, 0.10, 0.335, 0, 0.320, 0, 0, 0, 0, SKIN_SH, 54);
    box(list, 0.335, 0.06, 0.325, 0, 0.075, 0, 0, 0, 0, SKIN_D, 46);           /* the jaw shadow */
    /* ROUND 14 (R10b). shots/farm-125448-88057-01.png: at 3 m from behind the
       head was a plain tan box, because round 9's "hair" was ONE 0.15 m strip
       on the upper back and every other face of the 0.33 m head box was SKIN.
       A head seen from behind is HAIR, not scalp: the hair is now a mass - a
       full-height back panel, two sideboards down to the jaw and a fringe
       under the brim - and skin survives only on the face. That is the whole
       of the fix for "a plain tan box with no face": from behind it is a dark
       straw-shadowed skull, from the side a hair line over a shaded face, and
       from the front the two eye slots sit in their own shade plane. */
    box(list, 0.345, 0.30, 0.055, 0, 0.215, 0.148, 0, 0, 0, COL.hair, 47);     /* the back of the head */
    box(list, 0.050, 0.24, 0.300, -0.163, 0.235, 0.010, 0, 0, 0, COL.hair, 48);/* the left sideboard */
    box(list, 0.050, 0.24, 0.300, 0.163, 0.235, 0.010, 0, 0, 0, COL.hair, 48); /* the right sideboard */
    box(list, 0.340, 0.07, 0.045, 0, 0.300, -0.150, 0, 0, 0, COL.hair, 47);    /* the fringe under the brim */
    /* the face in shade: a SKIN_SH plane across the upper face so the brim's
       shadow is a VALUE STEP and not an absence, with the two eye slots laid
       on top of it 6 mm proud so they read as dark holes and not as paint */
    box(list, 0.300, 0.140, 0.022, 0, 0.245, -0.166, 0, 0, 0, SKIN_SH, 50);
    box(list, 0.055, 0.065, 0.03, -0.085, 0.225, -0.176, 0, 0, 0, COL.eye, 49);
    box(list, 0.055, 0.065, 0.03, 0.085, 0.225, -0.176, 0, 0, 0, COL.eye, 51);
    box(list, 0.17, 0.045, 0.045, 0, 0.135, -0.16, 0, 0, 0, COL.hair, 53);     /* moustache */
    head.add(merged(list));
  }
  hatG = new THREE.Group();
  /* ROUND 14 (R10b): 0.30 -> 0.26. The crown below grows 5 cm taller and the
     dome 2 cm less squashed, so the hat group drops to keep the whole hat at
     the same 2.14 m above his feet - the shoulder-carried scythe's blade
     clears it by 3 cm and the tractor cab's roof (2.80) still clears it. */
  hatG.position.set(0, 0.26, 0);
  head.add(hatG);
  {
    /* ROUND 10 (b141, DESIGN 28.1 #6): "the third-person hat is a flat
       plank". It was: one 0.74 x 0.045 x 0.74 box for the brim and one
       0.38 x 0.19 x 0.38 box for the crown, so from the third person camera
       - which sits 2.6 m up and looks DOWN at him - the whole hat was two
       horizontal plates and the crown was wider than it was tall.
       A straw hat is a CURVED brim over a DOMED crown, and both are made
       here out of turned solids instead of boxes: three truncated cones
       stacked so the brim falls away more steeply at its edge, and a tapered
       cylinder under a half-sphere for the crown. Everything is still one
       merged mesh (one draw call) and every value step round 9 earned is
       kept: a dark underside disc, a lit rim at the outer edge, a leather
       band with a lit top, and the STRAW_L dome catching the sun. */
    const list = [];
    const seg = 14;
    /* the dark underside: what the camera above and behind actually sees */
    cyl(list, 0.395, 0.395, 0.016, 0, 0.052, 0, seg, STRAW_SH, 64);
    /* the brim, three cones: shallow near the crown, steep at the rim */
    cyl(list, 0.345, 0.400, 0.046, 0, 0.082, 0, seg, STRAW, 55);
    cyl(list, 0.265, 0.345, 0.042, 0, 0.124, 0, seg, STRAW, 56);
    cyl(list, 0.195, 0.265, 0.036, 0, 0.161, 0, seg, STRAW, 57);
    /* ROUND 14 (R10b): the brim's droop. Round 13's brim was three cones that
       all rose toward the crown, so from the third person camera - above and
       behind - it read as ONE flat disc with a dome on it (the orchestrator's
       png). A straw hat's brim FALLS at its edge: a fourth cone under the rim
       in the dark straw tone drops 5.5 cm, which puts a shadowed lip under the
       bright rim line and turns the plate into a curve from every angle. */
    cyl(list, 0.402, 0.368, 0.055, 0, 0.030, 0, seg, STRAW_D, 66);
    /* the lit outer edge (round 7, b121): a slightly fatter thin cone at the
       rim in STRAW_L, so the brim has a bright line against the field */
    cyl(list, 0.383, 0.408, 0.018, 0, 0.070, 0, seg, STRAW_L, 65);
    /* six radial stitches across the brim, so the straw is not one plate */
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6 + 0.26;
      box(list, 0.030, 0.012, 0.150, Math.sin(a) * 0.30, 0.150, Math.cos(a) * 0.30,
        0, a, 0, STRAW_D, 60 + i);
    }
    /* the leather band and its lit top */
    cyl(list, 0.198, 0.198, 0.052, 0, 0.196, 0, seg, HATBAND, 59);
    cyl(list, 0.203, 0.203, 0.016, 0, 0.224, 0, seg, HATBAND_L, 68);
    /* the DOMED crown: a tapered cylinder under a half sphere, squashed to
       0.55 in Y so the whole hat tops out at 2.14 m above his feet - the
       shoulder-carried scythe's blade has to clear it (see the carry basis
       in build()) and the tractor cab's roof is at 2.80 with his feet at
       0.70 (round 9, b139). */
    /* ROUND 14 (R10b): the domed crown. Round 13's was a 0.13 m tapered
       cylinder under a hemisphere squashed to 0.55 - 7 cm of crown under a
       0.8 m brim, which from 3 m reads as a dome glued to a plate. The crown
       is 0.16 m of tapered straw with a shaded base ring and a dome squashed
       to 0.65, so the hat is a CROWN over a CURVED brim and the two masses
       are separate at 3 m. The top still lands at 2.1375 m above his feet. */
    cyl(list, 0.150, 0.200, 0.160, 0, 0.280, 0, seg, STRAW, 61);
    cyl(list, 0.202, 0.202, 0.030, 0, 0.212, 0, seg, STRAW_D, 67);   /* the crown's shaded base */
    {
      const d = new THREE.SphereGeometry(0.150, seg, 5, 0, Math.PI * 2, 0, Math.PI / 2);
      d.scale(1, 0.65, 1);
      d.translate(0, 0.360, 0);
      paint(d, STRAW_L, 62);
      list.push(d);
    }
    hatG.add(merged(list));
  }

  /* ---- the blade arc in third person (b138) --------------------------
     First person gets three ghost blades (tools.js). Third person gets one
     additive ring sector hung off `lean`: it is a horizontal annulus 0.55 to
     1.20 m from the pivot at his chest, 70 degrees of arc, spun to follow
     the blade and faded in over the sweep. One draw call, no allocation,
     and it is the "the scythe traces a visible arc in front of him" the
     brief asks for. */
  arcPivot = new THREE.Group();
  arcPivot.position.set(0.02, 0.74, -0.12);
  arcPivot.visible = false;
  lean.add(arcPivot);
  {
    /* ROUND 12 (W9b). Round 9's sector was a flat 0.80-1.26 m annulus at a
       uniform 0.50 alpha in near-white: from any camera below chest height it
       was a 330 px cream SHEET lying on the ground (shots/
       farm-094907-14286-03.png), which is the same fault row W9a calls out on
       the first person streak. It is thinner now (0.94-1.24), warmer, and its
       alpha falls from the outer edge to the inner one through vertex
       colours, so additive blending fades the tail out for free. */
    const geo = new THREE.RingGeometry(0.94, 1.24, 18, 1, -0.72, 1.44);
    {
      const pos = geo.attributes.position;
      const col = new Float32Array(pos.count * 3);
      const c = new THREE.Color(SWOOSH);
      for (let i = 0; i < pos.count; i++) {
        const r = Math.hypot(pos.getX(i), pos.getY(i));
        const k = Math.max(0, Math.min(1, (r - 0.94) / 0.30));
        const f = k * k * 0.85 + 0.15;
        col[i * 3] = c.r * f; col[i * 3 + 1] = c.g * f; col[i * 3 + 2] = c.b * f;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    arcMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, vertexColors: true, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geo, arcMat);
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 6;
    m.frustumCulled = false;
    arcPivot.add(m);
  }

  /* ---- the lantern on the belt (night, PROMPT 8) ---------------------
     A small iron cage - four corner posts, a cap and a base on a hook -
     with a glowing pane inside and a soft additive glow sprite that always
     faces the camera, so it reads from behind as well as from the side.
     ROUND 6 (b95): the cage is four iron tones now instead of one grey,
     and the light is TIGHTER. Round 5 ran 13 cd over 9 m with a 1.25 decay,
     which is a smooth 1/d wash: from 2 m behind the farmer it painted the
     whole bottom half of the frame orange with no shape and no rim. The
     pool's SHAPE now comes from the ground decal below (a warm ellipse with
     a visible edge) and the lamp only has to lift the three-dimensional
     things standing in it, so it is 9 cd over 7 m with a 1.9 decay. */
  lantern = new THREE.Group();
  lantern.position.set(0.27, 0.10, -0.10);
  torso.add(lantern);
  {
    const list = [];
    box(list, 0.030, 0.090, 0.030, 0, 0.115, 0, 0, 0, 0, IRON_L, 61);          /* hook */
    box(list, 0.026, 0.150, 0.026, 0.052, -0.010, 0.052, 0, 0, 0, IRON, 62);
    box(list, 0.026, 0.150, 0.026, -0.052, -0.010, 0.052, 0, 0, 0, IRON_L, 63);
    box(list, 0.026, 0.150, 0.026, 0.052, -0.010, -0.052, 0, 0, 0, IRON_D, 64);
    box(list, 0.026, 0.150, 0.026, -0.052, -0.010, -0.052, 0, 0, 0, IRON, 65);
    box(list, 0.150, 0.028, 0.150, 0, 0.070, 0, 0, 0, 0, IRON_L, 66);          /* cap */
    box(list, 0.160, 0.020, 0.160, 0, 0.092, 0, 0, 0, 0, IRON_D, 67);
    box(list, 0.140, 0.030, 0.140, 0, -0.090, 0, 0, 0, 0, IRON, 68);         /* base */
    box(list, 0.150, 0.016, 0.150, 0, -0.108, 0, 0, 0, 0, IRON_D, 69);
    /* a strap from the cage to the belt, so it hangs and not floats */
    box(list, 0.020, 0.020, 0.130, -0.055, 0.100, 0.055, 0, 0.7, 0, IRON_D, 70);
    lantern.add(merged(list, false));
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.100, 0.120, 0.100), glowMat());
    glow.position.set(0, -0.012, 0);
    lantern.add(glow);
    Avatar.glow = glow;
    /* the soft halo: a sprite, so it faces the camera from every angle */
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xffb45e, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    /* round 5: the first halo was 1.5 m at opacity 0.85 and read as a
       floodlight blob in the third person frame (it put the feet box at
       lum 74 on its own). A small warm glow round the pane is the read. */
    halo.scale.setScalar(0.80);
    halo.position.set(0, -0.012, 0);
    lantern.add(halo);
    Avatar.halo = halo;
    const light = new THREE.PointLight(0xffb45e, 0, 7, 1.9);
    light.position.set(0, -0.02, 0);
    light.visible = false;
    lantern.add(light);
    Avatar.light = light;
  }
  lantern.visible = false;

  /* the first person belt lamp: not a child of the farmer, so hiding him
     in first person does not hide the light with him. Same numbers as the
     belt lantern so the pool is identical in both views. */
  const fpLight = new THREE.PointLight(0xffb45e, 0, 7, 1.9);
  fpLight.visible = false;
  if (scene) scene.add(fpLight);
  Avatar.fpLight = fpLight;

  /* ---- ROUND 6 (b95): the ground pool --------------------------------
     A flat additive quad with the pool texture, 8.6 m across (the brief
     asks for 7-9), laid on the terrain under the farmer. This is what gives
     the pool its ELLIPSE and its VISIBLE EDGE: a point light's distance
     attenuation is a smooth 1/d^decay and cannot draw a rim. It is only
     ever opaque at night - the opacity is the night amount - so a
     golden-hour frame is untouched, and it is hidden on the title screen
     and in the cab, where the farmer is not standing on the ground. */
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: poolTexture(), color: 0xffffff, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }),
  );
  pool.name = 'lanternPool';
  pool.rotation.x = -Math.PI / 2;
  /* ROUND 7 (c77): 20 m of quad. The profile in vox.poolTexture() is now
     written in metres (stop i = i metres of radius) and it runs out to 10 m,
     which is exactly row 9's "under 12 at 9 m". Round 6's 15 m quad put its
     cliff at 4 m and could not express a fall that reaches 9 m. */
  pool.scale.setScalar(20.0);
  pool.position.set(0, -50, 0);
  pool.renderOrder = 2;
  pool.frustumCulled = false;
  pool.visible = false;
  if (scene) scene.add(pool);
  Avatar.pool = pool;

  /* ---- ROUND 6 (b95): the lantern you can SEE in first person --------
     In fp the farmer is hidden, so the belt lantern goes with him and the
     bottom of the frame has no light source in it. This is the same cage
     hung off the CAMERA at the bottom left, unlit and vertex coloured so
     the belt lamp 0.9 m away cannot blow it out (the round 4 lesson): a
     dark iron cage, a bright pane and a small halo. It is only built when
     a camera is handed to build(). */
  if (camera) {
    const lp = new THREE.Group();
    lp.name = 'fpLantern';
    const list = [];
    box(list, 0.030, 0.080, 0.030, 0, 0.150, 0, 0, 0, 0, IRON_L, 71);
    box(list, 0.024, 0.140, 0.024, 0.048, 0.030, 0.048, 0, 0, 0, IRON, 72);
    box(list, 0.024, 0.140, 0.024, -0.048, 0.030, 0.048, 0, 0, 0, IRON_L, 73);
    box(list, 0.024, 0.140, 0.024, 0.048, 0.030, -0.048, 0, 0, 0, IRON_D, 74);
    box(list, 0.024, 0.140, 0.024, -0.048, 0.030, -0.048, 0, 0, 0, IRON, 75);
    box(list, 0.140, 0.026, 0.140, 0, 0.104, 0, 0, 0, 0, IRON_L, 76);
    box(list, 0.150, 0.018, 0.150, 0, 0.126, 0, 0, 0, 0, IRON_D, 77);
    box(list, 0.132, 0.028, 0.132, 0, -0.048, 0, 0, 0, 0, IRON, 78);
    box(list, 0.142, 0.014, 0.142, 0, -0.066, 0, 0, 0, 0, IRON_D, 79);
    const cage = assemble(list, basicVC(), false);
    cage.frustumCulled = false;
    lp.add(cage);
    /* ROUND 7 (c77): the cage is unlit like the scythe, so at night it has
       to be dimmed by hand or it reads as a noon-lit iron box in the corner
       of a black frame. update() drives this with the night amount. */
    Avatar.fpLanternMat = cage.material;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.108, 0.092), glowMat());
    pane.position.set(0, 0.026, 0);
    lp.add(pane);
    /* ROUND 7 (c77): the halo was 0.62 units at opacity 0.42 hung 0.68 m off
       the camera, which is a 250 px soft glow over the BOTTOM-LEFT of the
       frame - and that is the whole of the "the pool is 2.5x brighter on one
       side" the orchestrator measured: the pool itself is radially symmetric
       (mirror probes 30.1 / 30.8), the extra light was this sprite. It is now
       0.26 at 0.30, still enough to read the lantern as a source. */
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xffb45e, transparent: true, opacity: 0.30,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    halo.scale.setScalar(0.26);
    halo.position.set(0, 0.026, 0);
    lp.add(halo);
    /* ROUND 8 (b129): a HOOK AND A STRAP. Round 6 hung the cage off the
       camera with nothing above it, so at night it was a lantern floating in
       the lower left of the frame. The strap runs from the cage's hook up and
       back toward the left hip - out of the bottom-left of the frame - so the
       cage reads as hanging from a belt that is just off screen. */
    const slist = [];
    box(slist, 0.020, 0.34, 0.020, -0.055, 0.30, 0.075, 0.5, 0, 0.35, IRON_D, 81);
    box(slist, 0.016, 0.30, 0.016, -0.105, 0.52, 0.150, 0.6, 0, 0.45, IRON, 82);
    box(slist, 0.050, 0.050, 0.050, -0.150, 0.70, 0.230, 0, 0, 0, IRON_D, 83);
    const cage2 = assemble(slist, basicVC(), false);
    cage2.frustumCulled = false;
    lp.add(cage2);
    lp.scale.setScalar(0.40);
    /* camera space: +x right, +y up, -z forward. Bottom LEFT, clear of the
       crosshair and of the scythe in the bottom right. Tipped toward the
       viewer so the glowing pane faces the camera and not the cap. */
    lp.position.set(-0.34, -0.44, -0.62);
    lp.rotation.set(0.52, 0.34, 0.12);
    lp.visible = false;
    camera.add(lp);
    Avatar.fpLantern = lp;
  }

  /* ---- the scythe he carries (ROUND 5, c57 / b82) --------------------
     Over the right shoulder at FULL size: the top grip at his hand, the
     snath running up over the shoulder, the blade up and back behind his
     head with its flat turned toward the third person camera. From 4 m
     behind it silhouettes as a crescent against the sky instead of the
     round-4 thin black line (which was the blade seen edge-on). */
  /* ROUND 8 (b129, DESIGN 26.8): the scythe HANGS AT THE BACK on a strap,
     blade down-left. Round 7 carried it over the right shoulder in his hand,
     which at 3 m read as a man holding an umbrella; a scythe on a back strap
     is the silhouette a farmhand actually has, and the blade at the lower
     left clears the hat and the sack from behind.
     model +X (collar -> butt) points up-RIGHT-BACK, so the collar and the
     blade sit at his left hip and the butt rises over the right shoulder;
     model +Z (the blade flat) faces BACK, toward the third person camera. */
  const hand = new THREE.Group();
  hand.position.set(0.02, -0.50, -0.04);
  armR.add(hand);
  const tool = makeScythe(false);
  tool.scale.setScalar(1.0);
  _bx.set(0.52, 0.72, 0.46).normalize();
  _bz.set(0.10, 0.10, 0.99).normalize();
  _bz.addScaledVector(_bx, -_bx.dot(_bz)).normalize();
  _by.crossVectors(_bz, _bx).normalize();
  _m4.makeBasis(_bx, _by, _bz);
  tool.quaternion.setFromRotationMatrix(_m4);
  /* the collar (model x 0) at the left hip, behind the sack */
  tool.position.set(-0.24, 0.92, 0.26);
  lean.add(tool);
  Tools.handTool = tool;
  carry = tool;
  restP.copy(tool.position);
  restQ.copy(tool.quaternion);

  /* ROUND 10 (b141): the second carry - OVER THE RIGHT SHOULDER while he
     walks. Round 8 moved the scythe to a back strap because a scythe held in
     the hand at 3 m "read as a man holding an umbrella"; round 10 asks for
     the shoulder carry back, and the difference is that it is now a CARRY
     with the BLADE up, not the handle: the collar sits out at his right
     shoulder, the blade rises above and behind the hat and the snath runs
     down past his chest to his left thigh.
     The numbers are solved, not guessed. The blade's tip is 0.573 m from the
     collar (the bezier's own length), so with the collar at the shoulder the
     tip cannot clear a 2.14 m hat unless the collar is OUT at x 0.42 and the
     snath leans forward; and for the crescent to read from the third person
     camera - which sits above and behind - the blade's flat (model +Z) has to
     face back and up, which forces the snath to lean forward too. Both
     constraints land on the same basis:
       bx  = (-0.42, -0.86, -0.29)   collar -> butt: down, left, forward
       bz0 = ( 0.35,  0.45,  0.82)   the flat, back-right-up (orthogonalised)
       tip = collar + (-0.183, +0.509, +0.191) = (0.24, 2.17, 0.25)
     i.e. 2.17 m up - above the 2.14 m hat - 0.24 m to his right and 0.25 m
     behind him, so from behind it silhouettes against the sky. */
  _bx.set(-0.42, -0.86, -0.29).normalize();
  _bz.set(0.35, 0.45, 0.82).normalize();
  _bz.addScaledVector(_bx, -_bx.dot(_bz)).normalize();
  _by.crossVectors(_bz, _bx).normalize();
  _m4.makeBasis(_bx, _by, _bz);
  carryQ.setFromRotationMatrix(_m4);
  carryP.set(0.42, 1.66, 0.06);
  Avatar.carryAmt = 0;

  Avatar.root = root;
  if (scene) scene.add(root);
  return root;
}

/* ---------------------------------------------------------------------
   one frame
--------------------------------------------------------------------- */
export function update(dt, ctx) {
  const root = Avatar.root;
  if (!root) return;
  const S = Deps.S;
  const P = S.player;
  const ride = Avatar.ride;
  let speed = ride ? 0 : (ctx && ctx.speed !== undefined ? ctx.speed : P.speed);
  if (Avatar.probeSpeed > 0 && !ride) speed = Avatar.probeSpeed;
  const amt = Math.min(1.9, speed / BASE.walk);

  /* where he stands: the feet, not the bobbing eye. In a machine he sits at
     the cab floor and his legs go down into the cab, out of sight. */
  if (ride) {
    root.position.set(ride.x, ride.y, ride.z);
    root.rotation.y = ride.yaw;
  } else {
    const feetY = P.onGround ? groundAt(P.pos.x, P.pos.z) : P.pos.y - BASE.eye;
    root.position.set(P.pos.x, feetY, P.pos.z);
    root.rotation.y = P.yaw;
  }

  /* ---- night and the lantern (ROUND 6, b95) --------------------------
     Round 5 tested `S.t > 0.78 || S.t < 0.22`, a step, and ran one 13 cd
     lamp over 9 m with a 1.25 decay. Two problems: the step turned the
     whole rig on at once, and a smooth 1/d^1.25 wash over 9 m is exactly
     the "formless orange wash with no shape and no darker surround" the
     orchestrator measured. Now the night amount is a ramp, the lamp is
     tighter (9 cd / 7 m / decay 1.9) and the POOL's shape comes from the
     ground decal, which has a real edge in it. */
  const night = nightAmt(S.t);
  const isNight = night > 0.02;
  if (isNight !== Avatar.night) {
    Avatar.night = isNight;
    lantern.visible = isNight;
  }
  const hi = S.quality !== 'low';
  const inV = !!P.inVehicle;
  const flick = 1 + Math.sin(ctx.elapsed * 11.3) * 0.06 + Math.sin(ctx.elapsed * 27.1) * 0.04;
  /* first person hides the whole farmer, and with him his lantern, so the
     ground in front of you would go pitch black. A second lamp of the
     SAME numbers hangs off the scene at his belt instead, so the pool is
     identical in both views (round 4 had 5 cd here and 17 cd on the hip:
     the first person view was the dark one). */
  const fp = !root.visible;
  /* ROUND 16 (T1.5): the night cab windscreen's orange band. In the CAB view the camera sits
     0.4-0.9 m from every lantern term the farmer carries - the belt lamp, the scene lamp hung
     at his belt, the additive halo sprite and the fp cage - and a point light or an additive
     sprite that close renders as one flat orange stripe across the windscreen (farmer's
     round-14 ask, still open in round 15). The machine has its own cab lamp, so in the cab
     view every lantern term is gated OFF. On foot and in the chase view nothing changes. */
  const cabView = inV && (P.viewMachines === 'cab' || P.view === 'cab');
  Avatar.cabView = cabView;
  if (isNight) {
    /* ROUND 9 (b139): in a cab the same lamp is 0.35 m from the seat and the
       windscreen, and at 7 cd x 0.34 over 5 m it threw the lantern's whole
       pool onto the wheat outside the glass (the night cab view was a white
       band). In a cab it is now 1.5 cd over 2 m - it lights the dash, the
       seat and the driver's shoulders and stops at the pane; the machine's
       own cab lamp is the cab's light. */
    const boost = inV ? 0.22 : 1.0;
    if (Avatar.light) {
      Avatar.light.visible = hi && !cabView;
      Avatar.light.intensity = hi && !cabView ? 7 * flick * boost * night : 0;
      Avatar.light.distance = inV ? 2.0 : 7;
    }
    if (Avatar.fpLight) {
      const on = hi && fp && !cabView;
      Avatar.fpLight.visible = on;
      Avatar.fpLight.intensity = on ? 7 * flick * (inV ? 0.34 : 1) * night : 0;
      if (on) Avatar.fpLight.position.set(P.pos.x, P.pos.y - 0.80, P.pos.z);
    }
    if (Avatar.glow) Avatar.glow.visible = !cabView;
    if (Avatar.halo) Avatar.halo.visible = hi && !cabView;
    if (Avatar.fpLantern) Avatar.fpLantern.visible = hi && fp && !cabView && !Avatar.idle;
    /* ROUND 7 (c77): the fp cage is unlit, so dim it with the night or it
       reads as a noon-lit iron box in the corner of a black frame. It keeps
       a warm floor so the cage still silhouettes against the pane. */
    if (Avatar.fpLanternMat) {
      const d = 0.16 + 0.30 * (1 - night);
      Avatar.fpLanternMat.color.setRGB(d * 1.25, d * 0.95, d * 0.80);
    }
  } else {
    if (Avatar.light) Avatar.light.visible = false;
    if (Avatar.fpLight) Avatar.fpLight.visible = false;
    if (Avatar.glow) Avatar.glow.visible = false;
    if (Avatar.halo) Avatar.halo.visible = false;
    if (Avatar.fpLantern) Avatar.fpLantern.visible = false;
  }
  /* the ground pool: the warm ellipse with the visible rim. Only where he
     is standing on the ground - not in a cab, not on the title screen. */
  const pool = Avatar.pool;
  if (pool) {
    const on = night > 0.02 && hi && !inV && !Avatar.idle;
    pool.visible = on;
    if (on) {
      /* ROUND 11 (task 5): in FIRST PERSON the camera is at the eye, directly
         over the middle of the pool, so the lit half of the ellipse is behind
         the frame and the night viewmodel png showed a dark yard under a
         lantern that lit nothing you could see (shots/farm-091449-30901-04
         .png). The lamp hangs on his belt and points where he walks, so in fp
         the pool is pushed 1.3 m along his forward: the ground IN FRONT of the
         player is lit, which is what a carried lantern does. Third person
         keeps it centred on his feet. */
      const fx = fp ? -Math.sin(P.yaw) * 1.3 : 0;
      const fz = fp ? -Math.cos(P.yaw) * 1.3 : 0;
      pool.position.set(P.pos.x + fx, groundAt(P.pos.x + fx, P.pos.z + fz) + 0.07, P.pos.z + fz);
      pool.material.opacity = night;
    }
  }

  /* ---- ROUND 11 (task 5): WET CLOTH IN A STORM ------------------------
     The storm regression asks that the avatar still reads in rain. Round 10
     had no weather response at all: under land's grey storm sky a #b8453a
     shirt and a #c9a13e hat keep their golden-hour value and the farmer
     silhouettes as a warm blob on a cold field (and at night he was a black
     cut-out). One line of material state does it: the whole avatar is ONE
     Lambert material (bodyMat), so a wet multiplier on its colour darkens
     and cools every garment and the skin together, exactly like cloth that
     has taken water. `Avatar.wet` is smoothed so a shower fades him in and
     out over a second instead of snapping, and it is 0 in clear weather, so
     every existing frame is bit-identical when it is not raining. */
  const wk = S.weather;
  const wantWet = (wk && (wk.kind === 'rain' || wk.kind === 'storm'))
    ? Math.min(1, (wk.intensity || 0) + 0.35) : 0;
  Avatar.wet += (wantWet - Avatar.wet) * (1 - Math.exp(-dt * 2.2));
  if (matBody) {
    const w = Avatar.wet;
    const k = 1 - 0.26 * w;
    matBody.color.setRGB(k, k * (1 + 0.015 * w), k * (1 + 0.075 * w));
  }

  /* ---- walk cycle ---------------------------------------------------- */
  Avatar.dist += speed * dt;
  Avatar.walkPhase += dt * (2.0 + amt * 2.4) * (amt > 0.05 ? 1 : 0);
  if (Avatar.walkPhase > Math.PI * 2) Avatar.walkPhase -= Math.PI * 2;
  const ph = Avatar.walkPhase;
  const swing = Math.sin(ph) * 0.55 * Math.min(1, amt);
  const swing2 = Math.sin(ph * 2) * 0.035 * Math.min(1, amt);

  /* ---- how bent over he is ------------------------------------------ */
  const wantBend = ctx && ctx.gathering ? 1 : 0;
  Avatar.bend += (wantBend - Avatar.bend) * (1 - Math.exp(-dt * 5));
  const bend = Avatar.bend;

  const wantSit = P.inVehicle ? 1 : 0;
  Avatar.sit += (wantSit - Avatar.sit) * (1 - Math.exp(-dt * 7));
  const sit = Avatar.sit;

  /* ---- legs ----------------------------------------------------------
     ROUND 9 (b138): the thigh swings, the shin follows with a knee bend,
     and sitting is thighs FORWARD and shins DOWN (round 8 swung the whole
     leg backward, which is why he sat with his feet behind him). */
  const legA = swing * (1 - bend) * (1 - sit);
  const kneeAmt = Math.min(1, amt);
  legL.rotation.x = legA + sit * 1.38;
  legR.rotation.x = -legA + sit * 1.38;
  legL.rotation.z = 0;
  legR.rotation.z = 0;
  shinL.rotation.x = (-(0.10 + 0.60 * Math.max(0, Math.sin(ph + 2.3))) * kneeAmt) * (1 - sit) - sit * 1.34;
  shinR.rotation.x = (-(0.10 + 0.60 * Math.max(0, Math.sin(ph + 2.3 + Math.PI))) * kneeAmt) * (1 - sit) - sit * 1.34;

  /* ---- torso: lean, twist, breathe ---------------------------------- */
  /* the run lean and the bob pivot at the feet; the bend itself happens at
     the waist (the torso group), because a farmer bends over, not like a
     plank. The model faces -Z, so leaning forward is a negative X rotation.
     ROUND 9 (b138): the gather bend is 0.62 rad = 35.5 degrees at the waist
     (round 8 had 0.95 = 54, which read as folding in half and hid the bib
     and the straps - the two things the brief asks to see). */
  const runLean = Math.min(0.16, amt * 0.075);
  lean.rotation.x = -runLean + swing2 * 0.6 - sit * 0.06 + bend * 0.10;
  lean.position.y = Math.abs(Math.sin(ph)) * 0.045 * Math.min(1, amt) - bend * 0.06 - sit * 0.14;
  lean.rotation.z = Math.sin(ph) * 0.022 * Math.min(1, amt);

  const sw = Tools.swingAmount;
  const u = Tools.phase;
  let twist = Math.sin(ph) * 0.07 * Math.min(1, amt);
  if (sw > 0) {
    /* wind-up twists away, the arc follows through across the body */
    twist += -0.42 * Math.min(1, sw * 2.2) + 0.85 * Math.max(0, sw - 0.35) / 0.65;
  }
  torso.rotation.y = twist * (1 - bend);
  torso.rotation.x = -bend * 0.62;

  /* ---- the scythe comes off his back and sweeps (b138) ---------------
     Round 8 glued the carried scythe to `lean`, so in third person a swing
     moved the arms and nothing else. Now the tool is posed from the same
     phase the first person viewmodel uses: the collar orbits a pivot at his
     chest through 190 degrees, the snath tilts up and back toward his hands
     and the blade lies flat, and the whole thing blends out of the back
     carry and back into it. */
  const uu = (u !== undefined && u >= 0) ? u : -1;
  let wSwing = 0;
  /* ROUND 10 (b141): the base pose is the back strap when he stands and the
     shoulder carry when he walks. `carryAmt` is smoothed on the speed so the
     scythe slides up over the shoulder as he sets off and settles back on
     the strap when he stops, instead of snapping. */
  const wantCarry = Math.min(1, Math.max(0, (speed - 0.35) / 1.10));
  Avatar.carryAmt += (wantCarry - Avatar.carryAmt) * (1 - Math.exp(-dt * 9));
  const bw = Avatar.carryAmt;
  baseP.lerpVectors(restP, carryP, bw);
  baseQ.slerpQuaternions(restQ, carryQ, bw);
  if (uu >= 0) {
    const s = sweepOf(uu);
    const a = (SW_A0 + 0.30) + (SW_A1 - SW_A0 - 0.30) * s + 0.22 * windUp(uu);
    const dirX = Math.sin(a);
    const dirZ = -Math.cos(a);
    const cy2 = 0.95 - 0.34 * s;
    swingP.set(0.02 + dirX * SW_R, cy2, -0.12 + dirZ * SW_R);
    _ax.set(-dirX * 0.86, 0.52, -dirZ * 0.86).normalize();
    _az.copy(UP).addScaledVector(_ax, -_ax.dot(UP));
    if (_az.lengthSq() < 1e-6) _az.set(0, 0, 1);
    _az.normalize();
    _ay.crossVectors(_az, _ax).normalize();
    _mB.makeBasis(_ax, _ay, _az);
    swingQ.setFromRotationMatrix(_mB);
    wSwing = Math.min(1, uu / 0.10) * Math.min(1, Math.max(0, (1 - uu) / 0.26));
    if (carry) {
      carry.position.lerpVectors(baseP, swingP, wSwing);
      carry.quaternion.slerpQuaternions(baseQ, swingQ, wSwing);
    }
    /* and the swoosh: one additive sector, spun to the blade, faded in and
       out over the sweep. It is a child of `lean`, so it is hidden with the
       avatar in first person and on the title screen for free. */
    if (arcPivot) {
      const op = arcOpacity(uu);
      arcPivot.visible = op > 0.01 && root.visible;
      if (arcPivot.visible) {
        arcPivot.rotation.y = Math.PI / 2 - a;
        arcPivot.position.y = cy2 - 0.10;
        arcMat.opacity = op;
      }
    }
  } else if (carry) {
    carry.position.copy(baseP);
    carry.quaternion.copy(baseQ);
    if (arcPivot) arcPivot.visible = false;
  }
  /* he puts the scythe down when he climbs into a cab: on his back it went
     through the roof of the tractor */
  if (carry) carry.visible = sit < 0.45;

  /* ---- arms ---------------------------------------------------------- */
  /* ROUND 9 (b138): the walk swing is 0.45 rad instead of 0.27 and the two
     arms are out of phase, so from behind the silhouette changes every
     step. While gathering, the FREE (left) arm reaches down to the ground
     and the right one stays on the scythe at his back. */
  const armA = -swing * 1.05 * (1 - bend) * (1 - sit);
  armL.rotation.x = armA + bend * 1.45 - sit * 1.05;
  armL.rotation.z = 0.07 + bend * 0.26;
  armR.rotation.x = -armA + bend * 0.30 - sit * 1.15;
  armR.rotation.z = -0.07 - bend * 0.10;
  armR.rotation.y = 0;
  if (uu >= 0) {
    const s = sweepOf(uu);
    const bx = -1.15 + 2.10 * s;
    const by = -0.55 + 1.60 * s;
    const bz = -0.35 + 0.50 * s;
    armR.rotation.x = armR.rotation.x + (bx - armR.rotation.x) * wSwing;
    armR.rotation.y = armR.rotation.y + (by - armR.rotation.y) * wSwing;
    armR.rotation.z = armR.rotation.z + (bz - armR.rotation.z) * wSwing;
    armL.rotation.x = armL.rotation.x + (-0.30 * s - armL.rotation.x) * wSwing;
  }

  /* ---- head, hat and the swinging sack ------------------------------ */
  head.rotation.x = -bend * 0.42 + Math.sin(ctx.elapsed * 0.7) * 0.03;
  head.rotation.y = Math.sin(ctx.elapsed * 0.43) * 0.16 * (1 - Math.min(1, amt));
  hatG.rotation.z = Math.sin(ctx.elapsed * 1.7) * 0.02 + swing2 * 0.6;
  sackG.rotation.z = Math.sin(ph + 0.6) * 0.14 * Math.min(1, amt) - bend * 0.3;
  sackG.rotation.x = Math.sin(ph * 2) * 0.05 * Math.min(1, amt);
  /* ROUND 13 (M2): the sack answers the STROKE, not just the walk. Round 12's
     sack was rigid during a swing while the torso twisted 0.85 rad under it,
     so from the behind camera the half of him that moves is only his arms.
     One impulse from the torso twist and the arc's own sweep - pure math on
     the phase, no state, no allocation - and the sack reads as hanging on a
     hip that has just been swung. */
  if (uu >= 0 && wSwing > 0.01) {
    sackG.rotation.z += -twist * 0.55 * wSwing + Math.sin(uu * Math.PI) * 0.10 * wSwing;
    sackG.rotation.x += 0.14 * wSwing;
  }

  /* ---- the sack fills (b138) ----------------------------------------
     Four visible steps, not a smooth scale: at 3 m a 4 % scale change is
     sub-pixel, a step is not. */
  const stp = sackStep();
  if (stp !== Avatar.sackStep) {
    Avatar.sackStep = stp;
    const k = SACK_K[stp];
    sackG.scale.set(k, 1 + (k - 1) * 0.55, k);
    if (sackFill) {
      sackFill.visible = stp > 0;
      sackFill.scale.set(0.80 + 0.06 * stp, SACK_F[stp], 0.80 + 0.06 * stp);
    }
  }

  /* in first person the avatar is gone; the viewmodel draws the arms */
  root.visible = Avatar.visible;
}

/* ---------------------------------------------------------------------
   the third person swing (b138). The collar of the scythe orbits a pivot
   at the farmer's chest: SW_A0 is the wind-up at his right hip and SW_A1
   the finish out at his left front, 190 degrees apart. Everything here is
   pure math on the swing phase - no allocation, no state.
--------------------------------------------------------------------- */
const SW_A0 = 1.95;
const SW_A1 = -1.40;
const SW_R = 0.86;
const SW_WIND = 0.24;      /* the wind-up is the first 24 % of the swing */
const SW_ARC = 0.58;       /* the cut lands inside the first 58 % */
function smooth01(v) { return v <= 0 ? 0 : (v >= 1 ? 1 : v * v * (3 - 2 * v)); }
function easeOut3(v) { const k = 1 - Math.min(1, Math.max(0, v)); return 1 - k * k * k; }
/** 0 during the wind-up, 0..1 across the cut, 1 after it */
function sweepOf(u) {
  if (u < SW_WIND) return 0;
  if (u < SW_ARC) return easeOut3((u - SW_WIND) / (SW_ARC - SW_WIND));
  return 1;
}
/** the extra pull-back of the wind-up, 0..1..0 */
function windUp(u) {
  if (u >= SW_WIND) return 0;
  const v = u / SW_WIND;
  return Math.sin(v * Math.PI) * 0.9;
}
/** the swoosh's opacity over the swing (round 12: 0.50 -> 0.30, W9b) */
function arcOpacity(u) {
  if (u < 0.20 || u > 0.86) return 0;
  const inK = smooth01((u - 0.20) / 0.14);
  const outK = 1 - smooth01((u - 0.56) / 0.30);
  return 0.22 * Math.min(inK, outK);
}

/* the grain in the sack: 0..4, quantised (b138)
   ROUND 12 (W9b): "a hip sack that visibly fills with grain". Round 9's steps
   were 4-7 % on the body and a 0.09 m mound scaled to 1.35 - 12 cm of grain
   inside a 32 cm sack, which at 3 m is 12 pixels and reads as nothing. The
   body now swells 30 % at the top step and the mound climbs 2.0x, so a full
   sack is a distinct bulge with grain over the lip instead of the same box. */
const SACK_K = [1.0, 1.07, 1.15, 1.23, 1.30];
const SACK_F = [0, 0.60, 1.05, 1.55, 2.00];
function sackStep() {
  const S = Deps.S;
  const sk = S.sack;
  const cap = (sk && sk.cap > 0) ? sk.cap : 200;
  const g = (sk && sk.grain > 0) ? sk.grain : 0;
  const f = g / cap;
  return f <= 0.002 ? 0 : Math.min(4, Math.ceil(f * 4));
}

export function setVisible(v) {
  Avatar.visible = !!v;
  if (Avatar.root) Avatar.root.visible = !!v;
}

/* the title screen and the loading screen: no lantern, no pool, no fp prop,
   because update() is not running and whatever was last set would stay on
   screen over the postcard. */
export function setIdle(on) {
  Avatar.idle = !!on;
  if (Avatar.idle) {
    if (Avatar.pool) Avatar.pool.visible = false;
    if (Avatar.fpLantern) Avatar.fpLantern.visible = false;
    if (Avatar.fpLight) Avatar.fpLight.visible = false;
    if (Avatar.light) Avatar.light.visible = false;
  }
}

/* 0 by day, 1 at deep night, with a short ramp at dusk and at dawn */
function ramp(v, a, b) {
  const t = (v - a) / (b - a);
  return t <= 0 ? 0 : (t >= 1 ? 1 : t * t * (3 - 2 * t));
}
function nightAmt(t) {
  const evening = ramp(t, 0.72, 0.84);
  const morning = 1 - ramp(t, 0.16, 0.28);
  return evening > morning ? evening : morning;
}
Avatar.nightAmt = nightAmt;

/** the machine the farmer is sitting in ({x,y,z,yaw}) or null; drives the sit pose */
export function setRide(r) { Avatar.ride = r || null; }

export function setQuality(q) {
  if (Avatar.light) Avatar.light.visible = q !== 'low' && Avatar.night && !Avatar.cabView;
  if (Avatar.fpLight) Avatar.fpLight.visible = false;
  if (Avatar.halo) Avatar.halo.visible = q !== 'low' && Avatar.night && !Avatar.cabView;
  if (Avatar.pool && q === 'low') Avatar.pool.visible = false;
}

/* ---------------------------------------------------------------------
   ROUND 15 (P11, task 2): the point the chase camera aims at.

   A fixed 1.05 m above the feet is right standing and wrong bending: when he
   folds to gather, his chest drops half a metre and forward half a metre,
   and a camera still aiming at the old point puts his head out of the row's
   band. The chest FOLLOWS THE POSE - it is the head's world position less
   0.30 m - so the solved aim keeps him framed in every pose the row names.
--------------------------------------------------------------------- */
const _aimOut = new THREE.Vector3();
export function aimPoint(out) {
  const o = out || _aimOut;
  if (head) {
    head.getWorldPosition(o);
    o.y -= 0.30;
    return o;
  }
  const r = Avatar.root;
  if (r) { o.set(r.position.x, r.position.y + 1.05, r.position.z); return o; }
  o.set(0, 0, 0);
  return o;
}

/* ---------------------------------------------------------------------
   ROUND 15 (P11, task 2): the framing instrument.

   "The chase camera must keep him in shot: his centre at 38-45 % of the
   frame width and 45-60 % of the frame height, never clipped, at 3 m and
   6 m, walking, swinging and gathering." A png proves the picture; this
   proves the numbers at every phase a probe can pose him in, without a
   screenshot per cell. It boxes the avatar's world bounding box, projects
   the eight corners through the game camera and reports the pixel box, the
   centre as fractions of 1280x720, and whether any corner left the frame.
   Debug only; nothing in the game loop calls it.
--------------------------------------------------------------------- */
let camRef = null;
Avatar.frameProbe = function () {
  const root = Avatar.root;
  const cam = camRef;
  if (!root || !cam || !root.visible) return null;
  /* the BODY, not the scythe on his shoulder and not the swoosh arc: the row
     frames HIM, and the carried tool sticks a metre out to his left, which
     dragged the measured centre to 33 % while the png showed him at 42 % */
  const target = root.getObjectByName('farmerBody') || root;
  /* Box3.setFromObject does not skip invisible objects, so the carry and the
     swoosh arc are detached for the measure and re-attached after it */
  const par = [];
  for (const o of [carry, arcPivot]) {
    if (o && o.parent) { par.push(o); o.parent.remove(o); }
  }
  cam.updateMatrixWorld(true);
  target.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(target);
  for (let i = 0; i < par.length; i++) target.add(par[i]);
  if (!isFinite(bb.min.x)) return null;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const v = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
    v.project(cam);
    if (!isFinite(v.x) || !isFinite(v.y)) continue;
    if (v.x < x0) x0 = v.x;
    if (v.x > x1) x1 = v.x;
    if (v.y < y0) y0 = v.y;
    if (v.y > y1) y1 = v.y;
  }
  const px = {
    x0: Math.round((x0 + 1) * 640), y0: Math.round((1 - y1) * 360),
    x1: Math.round((x1 + 1) * 640), y1: Math.round((1 - y0) * 360),
  };
  const cx = (px.x0 + px.x1) * 0.5 / 1280;
  const cy = (px.y0 + px.y1) * 0.5 / 720;
  return {
    px, cx: +cx.toFixed(3), cy: +cy.toFixed(3),
    clipped: px.x0 < 0 || px.y0 < 0 || px.x1 > 1280 || px.y1 > 720,
  };
};

/* the state object carries the module's API too */
Avatar.build = build;
Avatar.update = update;
Avatar.setVisible = setVisible;
Avatar.setIdle = setIdle;
Avatar.setQuality = setQuality;
Avatar.setRide = setRide;
