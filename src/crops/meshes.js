// meshes.js - owner: crops
// Every crop clump is built ONCE as a small indexed BufferGeometry in UNIT HEIGHT (y 0..1, widths
// in metres - the shader scales y by the crop height) and is then shared by every chunk of every
// field of that crop. Three shapes per crop:
//
//   cropGeometry(crop, h)      the NEAR clump  - the dense one, inside LOD.near metres
//   cropGeometryMid(crop, h)   the MID clump   - a 2-quad ear, LOD.near .. LOD.mid metres
//   farGeometry(crop, def)     the FAR billboard - one trapezoid, unchanged since round 3
//
// ROUND 4 (DESIGN 22.5): the wheat ear is a COMPACT SPIKE, not a crossed pair of kites. A kite
// pair is 6 triangles and reads as a paper arrowhead from 1-6 m; the spike is a solid 3-armed
// core with 12 small grain quads crossed over it in three whorls, 0.10-0.13 m wide and
// 0.20-0.26 m tall, #e8c46a with #f6e2a0 tips. That is the difference between a dart and wheat.
//
// ROUND 6 (DESIGN 24, c63): THE EYE-LEVEL ROUND. At 8-20 m the field read beautifully and at
// 1.7-6 m it was origami: three separate causes, all fixed here.
//   1. the quads were too big and too flat - one 0.105 m basal blade lying almost flat is a cream
//      sheet a sixth of the frame at 0.4 m from an eye-level camera. Every large surface is now a
//      FOLDED pair (a ridge line down the middle, two halves with different normals) with a
//      foot-to-tip value gradient, and the ear is a tight spike of 13 narrow kernels
//      (0.019-0.034 m wide, 0.048-0.089 m long) around a DARK KERNEL LINE, each kernel with its
//      own +-12 % value jitter.
//   2. the colour was cream, not gold - every hex in this file used to be written here. They all
//      come from `CROPS[id].pal` now (DESIGN 24.3, owner core). Crops does not invent a colour.
//   3. the stalks were one flat ribbon each and read as orange wire - they are round tapered
//      sections now.
//
// The chunk meshes that draw these geometries live in chunks.js; this file only builds geometry.

import * as THREE from 'three';
import { pal } from './deps.js';

// ------------------------------------------------------------------ tiny helpers
const linCache = new Map();
function LIN(hex) {
  let c = linCache.get(hex);
  if (!c) { const t = new THREE.Color(hex); c = [t.r, t.g, t.b]; linCache.set(hex, c); }
  return c;
}
/** A fresh [r,g,b] mixed between two cached colours (build time only, never per frame). */
function MIX(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
/** An sRGB '#rrggbb' walked by value - the per-crop shift of round 9 (b136). */
function SC2(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  const h = (v) => v.toString(16).padStart(2, `0`);
  return `#` + h(f((n >> 16) & 255)) + h(f((n >> 8) & 255)) + h(f(n & 255));
}
/** The same colour scaled - the per-grain value jitter that keeps a spike from reading flat. */
function SC(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
/**
 * ROUND 14 (R6) - CHROMA GAIN: push a linear tone `k` times its distance from its OWN luminance.
 * Hue is preserved exactly, saturation is multiplied by k, value is preserved. It exists because
 * the grade (uSat 1.05 + ACES + the sunflower field's floor and shadow in the box) takes 0.309 of
 * saturation off a saturated albedo (core's round-13 transfer table), so R6's petal floor of sat
 * 0.55 needs an albedo chroma the table does not carry. k=1.22 on `pal.head`/`pal.headLit` lands
 * the rendered petal near 0.55-0.62. No new hex: it is a walk of a table entry (DESIGN 27.5).
 */
function CHR(a, k) {
  const l = lum3(a);
  return [l + (a[0] - l) * k, l + (a[1] - l) * k, l + (a[2] - l) * k];
}

// ------------------------------------------------------- DESIGN 24.2 rule 5 / 24.4 row 9 (c66)
// Nothing in this file may be darker than #2a2a2a. #2a2a2a is linear 0.02313 per channel, so that
// is the luminance floor every albedo below is lifted to. It is a HUE-PRESERVING scale, never a
// clamp, so a dark warm brown stays a dark warm brown and never goes grey. Round 4's stalk base was
// a near-black with linear luminance 0.0055 - a quarter of the floor - and it is exactly the
// "unlit black" the sweep is about; it is gone and no hex in this file is written by hand any more.
const DARK_LIN = 0.02313;
function lum3(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
/** LIN with the #2a2a2a luminance floor applied. Every colour in crops goes through this. */
function NLIN(hex) {
  const c = LIN(hex);
  const l = lum3(c);
  if (l >= DARK_LIN) return c;
  const s = DARK_LIN / Math.max(1e-5, l);
  return [c[0] * s, c[1] * s, c[2] * s];
}
/** The same floor on an already-computed mix, so a blended tone cannot dip under it either. */
function NL3(c) {
  const l = lum3(c);
  if (l >= DARK_LIN) return c;
  const s = DARK_LIN / Math.max(1e-5, l);
  return [c[0] * s, c[1] * s, c[2] * s];
}

/**
 * ROUND 7 (c71 / c73) - pull a tone `k` of the way toward its OWN luminance. Hue is preserved,
 * chroma is not. Two reasons, both measured:
 *   * row 2 of DESIGN 25.4 caps an ear box at sat 0.72 and round 6 rendered 0.79-0.88 - the table's
 *     own head hex is sat 0.71 in sRGB but 0.93 in LINEAR, and the grade's uSat multiplies it;
 *   * the floor box (row 3) is half stalks, and stalks at sat 0.85 were holding the box at sat 0.69
 *     even with a fully desaturated soil sheet under them.
 * 0.22 on the stalk/leaf family and 0.16 on the kernel family are the values that landed both.
 */
function DES(c, k) {
  const l = lum3(c);
  return [c[0] + (l - c[0]) * k, c[1] + (l - c[1]) * k, c[2] + (l - c[2]) * k];
}

// ------------------------------------------------------- DESIGN 24.3 - the crop colour table
/**
 * The ONE place a crop colour is resolved. `CROPS[id].pal` comes from core's data.js (seven fixed
 * hexes: head, headLit, headDark, stalk, stalkBase, leaf, soil); `deps.pal()` falls back to the
 * identical table when data.js has not been written yet. Everything below is DERIVED from those
 * seven, so no hex in this file is invented here.
 *
 * The derived set is what the geometry actually uses:
 *   stemFoot / stemTop   stalkBase -> stalk            (the round tapered stalk)
 *   blade0 / blade1      stalkBase x leaf              (the folded basal blades)
 *   kernelLo             headDark                      (the rachis and the crevices)
 *   kernel               head, a little headDark in it (the BODY of every kernel)
 *   kernelHi             head -> headLit               (the sun-struck shoulder, top-facing only)
 *   kernelTip            head -> headLit               (the two tip kernels and nothing else)
 *   leaf0 / leaf1        leaf, and leaf towards head   (corn and sunflower foliage)
 *   back0                headDark x 0.86               (the darker BACK face of a petal/leaf)
 *
 * ROUND 7 (c71, DESIGN 25.4 row 2). Round 6 ran the kernel ramp headDark -> head -> headLit ->
 * 86% headLit, and 86% of `headLit` (#f0cd74) IS near-white cream: that is the "too pale" half of
 * c71, and no amount of geometry fixes it. The body is `head` (#d9a63f) now with only a quarter of
 * headDark folded into it so the crevice side is not flat, `headLit` is reserved for the
 * top-facing shoulder and the two tip kernels, and `headDark` carries the rachis. Three value
 * steps inside ONE ear: headDark rachis / head body / headLit shoulder.
 */
const palCache = new Map();
/* ROUND 9 (b136): the same value shift tuft.js applies, so a barley clump in the mid band and a
   barley card in the near band cannot disagree. Barley's table is 21 % lighter than wheat's and at
   2 m it rendered as a cream mop-head; 0.82 of every tone keeps it paler than wheat (PROMPT 4)
   without being white. */
const VSHIFT = { barley: 0.82 };
function PAL(crop) {
  let p = palCache.get(crop);
  if (p) return p;
  const t0 = pal(crop);
  const k = VSHIFT[crop] || 1;
  const t = k === 1 ? t0 : {
    head: SC2(t0.head, k), headLit: SC2(t0.headLit, k), headDark: SC2(t0.headDark, k),
    stalk: SC2(t0.stalk, k), stalkBase: SC2(t0.stalkBase, k), leaf: SC2(t0.leaf, k),
    soil: SC2(t0.soil, k),
    // ROUND 13: the two round-12/13 keys the shifted copy has to carry too, or `disc` below reads
    // undefined for barley (the only crop with a value shift) and falls back to headDark
    kernel: SC2(t0.kernel || t0.headDark, k), floor: SC2(t0.floor || t0.soil, k),
  };
  // ROUND 7: the table hexes are desaturated toward their own luminance BEFORE anything is derived
  // from them (see DES above). The table stays the only source of HUE; crops decides how much of
  // its chroma survives the grade, which is what row 2's sat 0.40-0.72 window asks for.
  const head = NL3(DES(NLIN(t.head), 0.06)), headLit = NL3(DES(NLIN(t.headLit), 0.06));
  const headDark = NL3(DES(NLIN(t.headDark), 0.06));
  const stalk = NL3(DES(NLIN(t.stalk), 0.10)), stalkBase = NL3(DES(NLIN(t.stalkBase), 0.10));
  const leaf = NL3(DES(NLIN(t.leaf), 0.10));
  const soil = NLIN(t.soil);
  p = {
    raw: t,
    head, headLit, headDark, stalk, stalkBase, leaf, soil,
    stemFoot: NL3(SC(stalkBase, 1.06)),
    stemTop: stalk,
    // ROUND 7 (c71): the basal blades were `stalkBase x leaf` and `leaf x stalk` - both MID-TAN, and
    // with the 0.50 fill and the rim they rendered as PALE GREY-TAN sticks splayed on the ground.
    // Against a dark soil mat they read as scattered paper scraps (the "white slivers" of the round-
    // 7 shots) - they are the largest flat surface at 1-3 m and they were the wrong value entirely.
    // A wheat basal leaf is dark olive-green-gold: blade0 is now leaf at 52 % and blade1 leaf mixed
    // toward stalkBase, so the foot of the clump sits UNDER the ear in value instead of over it.
    blade0: NL3(SC(leaf, 0.52)),
    blade1: NL3(MIX(leaf, stalkBase, 0.42)),
    kernelLo: headDark,
    // ROUND 7 (c71): the BODY is `head` with a quarter of headDark folded in, not a 55/45 blend.
    // Round 6's kernel ran headDark -> head -> headLit -> 86% headLit and 86% of #f0cd74 IS cream:
    // that is the "too pale" half of c71 and no geometry fixes it. `headLit` is now reserved for
    // the top-facing shoulder (kernelHi, 62%) and the two tip kernels (kernelTip), which is what
    // DESIGN 25.4 row 2 asks for: head as the body, headLit on top-facing only, headDark in the
    // crevices, and three value steps inside one ear.
    kernel: NL3(MIX(headDark, head, 0.78)),
    kernelHi: NL3(MIX(head, headLit, 0.62)),
    // ROUND 7 (c71): 0.88 -> 0.40. `kernelTip` was also the colour of the AWNS, and an awn is a
    // 3.5 mm triangle at a random angle - at 88 % of headLit it rendered as a PALE WHITE SLIVER
    // stuck to every ear, which is what the round-7 shots showed as scattered paper scraps on the
    // ground (proved by hiding the floor sheet: the slivers stayed). A wheat awn is the same gold
    // as the kernel it comes from, a shade lighter. Nothing in a clump may be near-white now.
    kernelTip: NL3(MIX(head, headLit, 0.40)),
    /* ROUND 9 (b136) - THE LEAF FAMILY COMES DOWN OUT OF THE CREAM. Round 8's `leaf1` was
       `MIX(leaf, headLit, 0.22)`, and headLit is the brightest tone in every crop table, so every
       foliage surface in the game - corn leaves, sunflower leaves, pumpkin vine - was walking
       toward a pale yellow. At 2 m in Stream Corn that rendered as white-grey quads stuck on green
       sticks (shots/farm-072245-19785-03.png): the "paper scraps" the brief names. A leaf is the
       crop's own `leaf` walked toward its own `stalk`, never toward its own flower. */
    leaf0: NL3(SC(leaf, 0.74)),
    leaf1: NL3(MIX(leaf, stalk, 0.34)),
    back0: NL3(SC(headDark, 0.86)),
    /* ROUND 9 (b136) - the SUNFLOWER'S SEED HEAD. A sunflower's disc is dark brown, and the only
       dark brown in the table is `pal.soil`; mixing the crop's own headDark into it is a value and
       hue walk of two table entries, which DESIGN 27.5 allows (no new hex in data.js). */
    /* ROUND 13 (F2) - THE SEED DISC IS core's `pal.kernel`, NOT A MIX OF headDark AND soil.
       Round 9 walked it as `MIX(headDark, soil, 0.55)`, which for the sunflower is linear
       (0.32, 0.21, 0.05) - luminance 0.222, an sRGB near-130 - and the rendered centre came out a
       pale tan disc on a pale yellow petal ring (`shots/farm-121453-47191-01.png`), which is half
       of DESIGN 32.1 F2's "flat paper parasol". core's round-13 table now carries the dark centre
       as its own key: `sunflower.kernel` #28170c is hue 23.6 / sat 0.700 / **lum 26**, inside F2's
       "rendered lum <= 40, hue 20-35" with room to spare, and it is the table's own hex reached by
       no walk at all. `discRim` is that kernel walked 35 % toward `headDark` so the rim of the disc
       is a step lighter than the seeds and the disc is not one flat blob. */
    /* ROUND 14 (R6) - THE SEED DISC IS ALLOWED TO BE DARKER THAN THE c66 FLOOR. DESIGN 24.2 rule 5
       lifts every albedo in this file to linear luminance 0.02313 (#2a2a2a) so nothing renders as
       unlit black. core's `sunflower.kernel` #28170c is linear luminance 0.0113 - HALF the floor -
       and the lift doubled it, which is why the rendered centre of `shots/farm-125253-86502-01.png`
       is a medium brown at lum ~100 against R6's "rendered lum <= 40". A sunflower's seed disc is
       the darkest object in the game and it is supposed to be: R6 (DESIGN 33.2) names lum <= 40 and
       the brief wins over an internal rule written for stalks. The disc therefore takes the table
       hex UNLIFTED; everything else in this file keeps the floor. `discRim` stays lifted one step
       toward headDark so the rim of the disc is a value step above the seeds and not a flat blob. */
    /* ROUND 15 (P5) - THE COMMENT SAID UNLIFTED AND THE CODE LIFTED IT. `NL3` is the #2a2a2a floor,
       and core's `sunflower.kernel` #28170c is linear luminance 0.0109 - LESS THAN HALF the floor -
       so `NL3` scaled it by 2.12 and the rendered disc was twice the value the table asks for. The
       row is "kernel lum <= 45" and the disc is the one surface in the game allowed to be that dark,
       so the lift is gone here and only here. `discRim` keeps it: the rim of the disc is a step
       lighter than the seeds and must not go to black. */
    disc: LIN(t.kernel || t.headDark),
    discRim: NL3(MIX(LIN(t.kernel || t.headDark), headDark, 0.30)),
    /* ROUND 14 (R6) - PETAL CHROMA GAIN. The grade (uSat 1.05 + ACES) takes a saturated albedo down
       by 0.309 of saturation on the sunflower field (core's round-13 transfer table), so a petal at
       the table's own chroma renders at sat ~0.45 against R6's 0.55 floor. `CHR` pushes each petal
       tone AWAY from its own luminance by 1.22x - a hue-preserving chroma walk of `pal.head` and
       `pal.headLit`, no new hex (DESIGN 27.5). Warm hues survive the grade almost unchanged, so
       1.22 lands the render near 0.55-0.62 instead of over-shooting. */
    petalChr: 1.22,
  };
  palCache.set(crop, p);
  return p;
}

function mulberry(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// a minimal geometry builder: position + vertex colour + aRole + index
class GB {
  constructor() { this.pos = []; this.col = []; this.role = []; this.idx = []; }
  v(x, y, z, c, r) {
    this.pos.push(x, y, z);
    this.col.push(c[0], c[1], c[2]);
    this.role.push(r);
    return this.pos.length / 3 - 1;
  }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }
  tri(a, b, c) { this.idx.push(a, b, c); }
  /** A triangle from three raw corners with one colour. */
  t3(ax, ay, az, bx, by, bz, cx, cy, cz, c, r) {
    this.tri(this.v(ax, ay, az, c, r), this.v(bx, by, bz, c, r), this.v(cx, cy, cz, c, r));
  }
  /**
   * A tapered slab (a plant stem/leaf). Base centre (x0,y0,z0) width w0, top centre (x1,y1,z1)
   * width w1, the slab's width runs along (dx,dz). `role` may be [roleBottom, roleTop].
   */
  slab(x0, y0, z0, x1, y1, z1, dx, dz, w0, w1, c0, c1, role) {
    const r0 = Array.isArray(role) ? role[0] : role;
    const r1 = Array.isArray(role) ? role[1] : role;
    const a0 = dx * w0 * 0.5, b0 = dz * w0 * 0.5;
    const a1 = dx * w1 * 0.5, b1 = dz * w1 * 0.5;
    const p0 = this.v(x0 - a0, y0, z0 - b0, c0, r0);
    const p1 = this.v(x0 + a0, y0, z0 + b0, c0, r0);
    const p2 = this.v(x1 + a1, y1, z1 + b1, c1, r1);
    const p3 = this.v(x1 - a1, y1, z1 - b1, c1, r1);
    this.quad(p0, p1, p2, p3);
  }
  /**
   * ROUND 6 (DESIGN 24.2 rules 1-3) - a FOLDED slab. The same tapered slab as `slab()`, split down
   * its length into two halves that meet at a raised MIDRIB (`lift` metres above the two edges).
   * 4 triangles instead of 2, and in exchange the two halves get different normals - so under a
   * raking golden-hour sun one side is bright and the other is half a value down - and a value step
   * along the fold. That is the difference between "a cream sheet" and "a leaf".
   *
   *   (x0,y0,z0)->(x1,y1,z1) the slab's axis, (dx,dz) the direction its width runs along,
   *   w0/w1 its width at the two ends, c0/c1 the colour at the two ends, `shade` the value step
   *   between the two halves (0.86 is a 14 % step), `lift` the midrib height in metres.
   */
  fold(x0, y0, z0, x1, y1, z1, dx, dz, w0, w1, c0, c1, shade, lift, role) {
    const a0 = dx * w0 * 0.5, b0 = dz * w0 * 0.5;
    const a1 = dx * w1 * 0.5, b1 = dz * w1 * 0.5;
    const cA = c0, cB = c1;
    const cA2 = SC(c0, shade), cB2 = SC(c1, shade);
    // the midrib sits `lift` above the plane of the two edges, at both ends
    const m0 = this.v(x0, y0 + lift, z0, cA, role);
    const m1 = this.v(x1, y1 + lift, z1, cB, role);
    const l0 = this.v(x0 - a0, y0, z0 - b0, cA, role);
    const l1 = this.v(x1 - a1, y1, z1 - b1, cB, role);
    const r0 = this.v(x0 + a0, y0, z0 + b0, cA2, role);
    const r1 = this.v(x1 + a1, y1, z1 + b1, cB2, role);
    this.quad(l0, m0, m1, l1);
    this.quad(m0, r0, r1, m1);
  }
  /** A four corner quad, given corner by corner (colours cA for the first two, cB for the last). */
  q4(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, cA, cB, role) {
    const p0 = this.v(ax, ay, az, cA, role);
    const p1 = this.v(bx, by, bz, cA, role);
    const p2 = this.v(cx, cy, cz, cB, role);
    const p3 = this.v(dx, dy, dz, cB, role);
    this.quad(p0, p1, p2, p3);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aRole', new THREE.Float32BufferAttribute(this.role, 1));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

// ------------------------------------------------------------------ plant parts
// An orthonormal pair (u, v) perpendicular to the unit direction d.
function perp(d) {
  let ux = -d[2], uy = 0, uz = d[0];
  const l = Math.hypot(ux, uy, uz);
  if (l < 1e-4) { ux = 1; uy = 0; uz = 0; } else { ux /= l; uy /= l; uz /= l; }
  return [ux, uy, uz, uy * d[2] - uz * d[1], uz * d[0] - ux * d[2], ux * d[1] - uy * d[0]];
}

/**
 * The solid core of an ear: `arms` tapered blades crossed round the axis, each one a quad from the
 * foot to the SHOULDER plus a triangle up to the point. The silhouette is therefore a wheat spike
 * - narrow at the foot, widest at 46 % of its length, drawn to a point - and not the kite a single
 * base-to-tip quad makes. 3 triangles an arm, 9 for three arms.
 * `d` and `len` are WORLD space; every y offset is divided by the crop height (`ih`).
 */
function spikeCore(g, px, py, pz, d, len, w0, ws, c0, c1, role, ih, arms) {
  const p = perp(d);
  const h0 = w0 * 0.5, hs = ws * 0.5;
  const st = 0.46;
  const sx = px + d[0] * len * st, sy = py + d[1] * len * st * ih, sz = pz + d[2] * len * st;
  const tx = px + d[0] * len, ty = py + d[1] * len * ih, tz = pz + d[2] * len;
  for (let k = 0; k < arms; k++) {
    const a = (k / arms) * Math.PI;
    const ca = Math.cos(a), sa = Math.sin(a);
    // rotate the two perpendicular axes by `a` so the arms are evenly spread in plan
    const ax = p[0] * ca + p[3] * sa, ay = (p[1] * ca + p[4] * sa) * ih, az = p[2] * ca + p[5] * sa;
    const b0 = g.v(px - ax * h0, py, pz - az * h0, c0, role);
    const b1 = g.v(px + ax * h0, py, pz + az * h0, c0, role);
    const s0 = g.v(sx - ax * hs, sy, sz - az * hs, c1, role);
    const s1 = g.v(sx + ax * hs, sy, sz + az * hs, c1, role);
    g.quad(b0, b1, s1, s0);
    g.tri(s0, s1, g.v(tx, ty, tz, c1, role));
  }
}

/**
 * ROUND 4 (DESIGN 22.5) - ONE GRAIN of a wheat ear: a small quad 0.030-0.045 m wide that leaves
 * the axis at radius r0 and points up and out, like a kernel on a real spike. 2 triangles.
 *
 *   (px,py,pz) the base of the ear, (dx,dy,dz) its unit axis, `len` its length in metres,
 *   `t` 0..1 along the ear, `phi` the azimuth of this grain, `gw`/`gl` the grain's width/length.
 */
function grain(g, px, py, pz, d, len, t, phi, r0, gw, gl, ct, st, ih, cBase, cTip, role) {
  const rx = Math.cos(phi), rz = Math.sin(phi);
  const ax = px + d[0] * len * t, ay = py + d[1] * len * t * ih, az = pz + d[2] * len * t;
  // the grain's long direction: up the axis, tipped out along the radius
  let gx = d[0] * ct + rx * st, gy = d[1] * ct, gz = d[2] * ct + rz * st;
  const n = Math.hypot(gx, gy, gz) || 1; gx /= n; gy /= n; gz /= n;
  // its width runs tangentially: perpendicular to the axis and to the radius
  let wx = d[1] * rz, wy = d[2] * rx - d[0] * rz, wz = -d[1] * rx;
  const wn = Math.hypot(wx, wy, wz) || 1; wx /= wn; wy /= wn; wz /= wn;
  const bx = ax + rx * r0, bz = az + rz * r0;
  const hw = gw * 0.5;
  const tx = gx * gl, ty = gy * gl * ih, tz = gz * gl;
  g.q4(bx - wx * hw, ay, bz - wz * hw,
    bx + wx * hw, ay, bz + wz * hw,
    bx + tx + wx * hw, ay + ty, bz + tz + wz * hw,
    bx + tx - wx * hw, ay + ty, bz + tz - wz * hw,
    cBase, cTip, role);
}

/**
 * ROUND 7 (c71, DESIGN 25.4 row 2) - ONE SPIKELET OF A CEREAL EAR: a small FOLDED TENT.
 *
 * Round 6's kernel (`grain`) was ONE flat quad hung at radius r0 off the axis. Four faults, all of
 * them visible at 1.5 m and none of them visible in a mean over a box:
 *   1. a flat quad has ONE normal, so it is either lit or it is not - there is no value step
 *      inside a kernel, which is half of why the ear read as paper;
 *   2. 12 of them, 0.031 m wide at radius 0.015 m, overlapped into a solid mass, so the dark
 *      rachis INSIDE was never visible from any yaw. That is the "broadside card" the orchestrator
 *      has now reported four rounds running: the ear showed its full width whatever the yaw
 *      because there was nothing between the camera and the mass but more of the same mass;
 *   3. 0.081 m long on a 0.245 m ear made the whole head 0.28 m tall - three times a real wheat
 *      ear (DESIGN 25.3 rule 3: "measure against the farmer's 1.7 m eye height");
 *   4. its tip colour ran to 86 % of `headLit`, which is cream, not gold.
 *
 * A tent is two quads meeting along a RIDGE that stands `lift` out along the spikelet's own
 * normal, so one half faces the sun and the other faces the crevice - two value steps inside one
 * spikelet, for the same four triangles a folded leaf costs. It is narrow (0.021 m) and set well
 * out from the axis, so the dark rachis shows BETWEEN spikelets from every azimuth.
 *
 *   (px,py,pz) the foot of the ear, d its unit axis, `len` its length in metres, `t` 0..1 along it,
 *   `phi` the azimuth, `r0` the radius of its foot, `sw`/`sl` its width and length, `tilt` the
 *   angle it leans out from the axis. `ih` = 1/crop height, because y is scaled and x/z are not.
 */
function spikelet(g, px, py, pz, d, len, t, phi, r0, sw, sl, tilt, cFoot, cRidge, cTip, role, ih) {
  const rx = Math.cos(phi), rz = Math.sin(phi);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  // the spikelet's own axis: up the ear, tipped out along the radius
  let ax = d[0] * ct + rx * st, ay = d[1] * ct, az = d[2] * ct + rz * st;
  const an = Math.hypot(ax, ay, az) || 1; ax /= an; ay /= an; az /= an;
  // its width runs tangentially: perpendicular to the axis and to the radius
  let wx = d[1] * rz, wy = d[2] * rx - d[0] * rz, wz = -d[1] * rx;
  const wn = Math.hypot(wx, wy, wz) || 1; wx /= wn; wy /= wn; wz /= wn;
  // the outward normal of the tent's two faces
  let nx = ay * wz - az * wy, ny = az * wx - ax * wz, nz = ax * wy - ay * wx;
  const nn = Math.hypot(nx, ny, nz) || 1; nx /= nn; ny /= nn; nz /= nn;
  const hw = sw * 0.5;
  const lift = sw * 0.52;
  const bx = px + d[0] * len * t + rx * r0;
  const by = py + d[1] * len * t * ih;
  const bz = pz + d[2] * len * t + rz * r0;
  const FL = g.v(bx - wx * hw, by - wy * hw * ih, bz - wz * hw, cFoot, role);
  const FR = g.v(bx + wx * hw, by + wy * hw * ih, bz + wz * hw, cFoot, role);
  const RF = g.v(bx + nx * lift, by + ny * lift * ih, bz + nz * lift, cRidge, role);
  const TP = g.v(bx + ax * sl, by + ay * sl * ih, bz + az * sl, cTip, role);
  const RT = g.v(bx + ax * sl + nx * lift, by + (ay * sl + ny * lift) * ih,
    bz + az * sl + nz * lift, cRidge, role);
  g.quad(FL, RF, RT, TP);
  g.quad(RF, FR, TP, RT);
}

/**
 * A whole compact ear: a DARK RACHIS drawn to a point, ringed by `n` folded spikelets on a golden
 * -angle helix.
 *
 * ROUND 7 (c71) - the brief: "An ear must be a volume: a spike of small kernels round a central
 * rachis, with the dark kernel line (headDark) visible on at least two sides from any yaw, and the
 * whole spike narrowing to a point."
 *
 * The helix is what makes that true. Round 6 put 3 spikelets per whorl at a fixed azimuth plus
 * 0.86 rad per whorl, so from a yaw along one of those 3 directions you looked straight down a
 * row of overlapping flat quads and saw one pale mass. A golden-angle helix (2.39996 rad) never
 * lines two spikelets up from any viewpoint, and because each one is a narrow tent stood OUT from
 * the axis, the headDark rachis between them is visible from every side.
 *
 * Three value steps inside ONE ear, which is row 2 of DESIGN 25.4:
 *   headDark  the rachis, and the foot of every spikelet (the crevice)
 *   head      the body of the spikelet
 *   headLit   the shoulder of the spikelets in the top third, and nothing else
 * plus a +-12 % per-spikelet jitter and an alternating-row step on top of those.
 *
 *   wMax       the widest point of the spike in metres (0.050 for wheat - was 0.094)
 *   len        the length of the spike in metres (0.130 for wheat - was 0.245)
 *   spikelets  how many tents (9 for wheat: 6 + 4 + 2 triangles + 2 awns = 44)
 */
function earSpike(g, rnd, px, py, pz, d, len, wMax, spikelets, cA, cB, cC, cCore, role, ih, noAwn) {
  const TILT = 0.58;
  const GA = 2.39996;                       // the golden angle, radians
  // THE RACHIS: a narrow dark spike in headDark, drawn to a point. It is what shows BETWEEN the
  // spikelets, so from any yaw there is a dark line down the ear and not the sky behind it.
  spikeCore(g, px, py, pz, d, len, wMax * 0.26, wMax * 0.32, cCore, MIX(cCore, cA, 0.34), role, ih, 2);
  const n = Math.max(3, spikelets | 0);
  for (let i = 0; i < n; i++) {
    // 0.12..0.94 along the ear: the foot of the spike is bare rachis, the tip is a bare point
    const t = 0.12 + 0.82 * (i / (n - 1));
    const phi = i * GA + (rnd() - 0.5) * 0.34;
    // the alternating step is the shadow between two rows of spikelets; +-12 % on top of it
    const alt = (i % 2 ? 0.84 : 1.00) * (0.88 + rnd() * 0.24);
    // HEADLIT IS RESERVED FOR THE SHOULDER: only the top third of the ear may reach it
    const top = t > 0.60;
    const cFoot = SC(MIX(cCore, cA, 0.62), alt);
    const cRidge = SC(top ? MIX(cA, cB, 0.80) : MIX(cA, cB, 0.22), alt);
    const cTip = SC(top ? cC : MIX(cA, cB, 0.42), alt * 1.05);
    // the spikelets shrink and hug the axis towards the tip, so the spike tapers to a point
    const r0 = wMax * (0.170 - 0.070 * t);
    const sw = wMax * (0.430 - 0.150 * t) * (0.88 + rnd() * 0.24);
    const sl = len * (0.250 - 0.060 * t) * (0.90 + rnd() * 0.20);
    spikelet(g, px, py, pz, d, len, t, phi, r0, sw, sl, TILT, cFoot, cRidge, cTip, role, ih);
  }
  // two short awns out of the shoulder: the bristles that say "grain head" and not "paper dart".
  for (let k = 0; k < (noAwn ? 0 : 2); k++) {
    const phi = k * 2.4 + rnd() * 1.2;
    const rx = Math.cos(phi), rz = Math.sin(phi);
    const t = 0.78 + rnd() * 0.12;
    const ax = px + d[0] * len * t + rx * wMax * 0.14;
    const ay = py + d[1] * len * t * ih;
    const az = pz + d[2] * len * t + rz * wMax * 0.14;
    const al = len * (0.20 + rnd() * 0.10);
    whisker(g, ax, ay, az,
      ax + rx * al * 0.30 + d[0] * al, ay + (d[1] * al) * ih, az + rz * al * 0.30 + d[2] * al,
      0.0035, -rz, rx, cC, role);
  }
}

/**
 * Two crossed tapered quads - an X in plan with no tip. 4 triangles. The MID band ear and the
 * lavender spike. `ih` is 1/crop height, because the shader scales y and not x/z.
 */
function crossQ(g, px, py, pz, d, len, w0, w1, c0, c1, role, ih) {
  const p = perp(d);
  const h0 = w0 * 0.5, h1 = w1 * 0.5;
  const tx = px + d[0] * len, ty = py + d[1] * len * ih, tz = pz + d[2] * len;
  for (let k = 0; k < 2; k++) {
    const ax = k ? p[3] : p[0], ay = (k ? p[4] : p[1]) * ih, az = k ? p[5] : p[2];
    const v0 = g.v(px - ax * h0, py, pz - az * h0, c0, role);
    const v1 = g.v(px + ax * h0, py, pz + az * h0, c0, role);
    const v2 = g.v(tx + ax * h1, ty, tz + az * h1, c1, role);
    const v3 = g.v(tx - ax * h1, ty, tz - az * h1, c1, role);
    g.quad(v0, v1, v2, v3);
  }
}

/**
 * One thin basal blade: it starts at radius r0 from the clump centre, splays out to radius r1 and
 * rises to y1, `w0` metres wide at the ground tapering to `w1`. 2 triangles.
 */
function blade(g, ang, r0, r1, y1, w0, w1, wa, c0, c1, role) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  g.slab(ca * r0, 0, sa * r0, ca * r1, y1, sa * r1,
    Math.cos(wa), Math.sin(wa), w0, w1, c0, c1, role);
}

/**
 * ROUND 6 (c63.1) - the WIDE basal blade, folded. This is the single biggest surface between an
 * eye-level camera and the ground: three of them a clump, splayed to 0.36 m, and at 0.5 m from the
 * camera a flat 0.105 m one is a cream sheet a sixth of the frame - the "origami" the brief is
 * about. It is now 0.078 m wide, FOLDED along its length (a midrib 26 % of the width above the two
 * edges, so the two halves take different light) and carries a per-blade value jitter of +-13 %.
 * 4 triangles instead of 2; the coverage is kept by making them a little longer.
 */
function bladeFold(g, rnd, ang, r0, r1, y1, w0, w1, wa, c0, c1, role) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  const j = 0.87 + rnd() * 0.26;                 // +-13 % value jitter, per blade
  g.fold(ca * r0, 0, sa * r0, ca * r1, y1, sa * r1,
    Math.cos(wa), Math.sin(wa), w0, w1,
    SC(c0, j), SC(c1, j), 0.84, w0 * 0.26, role);
}

/** A long thin whisker / awn: one triangle from (px,py,pz) out to a tip. */
function whisker(g, px, py, pz, tx, ty, tz, w, ax, az, c, role) {
  g.t3(px - ax * w, py, pz - az * w, px + ax * w, py, pz + az * w, tx, ty, tz, c, role);
}

/**
 * A sunflower head in the plane spanned by u and v: a DARK domed centre ringed by n YELLOW
 * petals.
 *
 * ROUND 6 (b91): "the petals need a value gradient from the centre out and a darker back face."
 * The petal used to be two tones (cPet then cPet2). It is now THREE stops from the centre out -
 * cPet0 at the shoulder, cPet1 at the middle, cPet2 at the tip - and the outer half is TILTED out
 * of the head's plane by `back` radians as well as being a step darker (cBack), so the half that
 * faces away from the sun reads as the back of the petal instead of more yellow. Same triangle
 * count as round 5: 3n centre + 5n petal.
 */
function sunHead(g, cx, cy, cz, ux, uy, uz, vx, vy, vz, n, rIn, rOut,
  cMid, cIn, cPet0, cPet1, cPet2, cBack, role, ih, back, cCal) {
  const TAU = 6.2831853;
  const at = (r, a, lift) => {
    const ca = Math.cos(a) * r, sa = Math.sin(a) * r;
    return [cx + ux * ca + vx * sa, cy + (uy * ca + vy * sa) * ih + lift * ih, cz + uz * ca + vz * sa];
  };
  /* ROUND 13 (F2) - THE DOME BULGES ALONG THE HEAD'S OWN NORMAL, IT DOES NOT DIMPLE. Round 12 put
     the centre vertex at lift 0 and the first ring at lift `rIn * 0.34`, i.e. the ring 2.1 cm ABOVE
     the middle - a saucer, which from the front reads as a flat pale disc with a rim (DESIGN 32.1
     F2). A seed head is convex toward the viewer, so the centre is pushed out along the normal
     u x v by 0.42 rIn, the first ring by 0.12 rIn and the outer ring of the disc by 0: three
     values across the disc instead of one, and the bulge points the way the head faces rather than
     up the world Y (which, on a head standing 22 degrees off vertical, would shear it sideways). */
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const dome = (r, a, h) => {
    const p = at(r, a, 0);
    return [p[0] + nx * h, p[1] + ny * h * ih, p[2] + nz * h];
  };
  /* ROUND 15 (P5) - THE SEED DISC IS A DOME CARRIED ON TWO CONCENTRIC KERNEL BANDS, AND IT IS THE
     BIGGEST PART OF THE HEAD, NOT A DOT IN THE MIDDLE OF IT. Round 14 ran rIn 0.052 against rOut
     0.128: the disc was 41 % of the head's diameter. A sunflower's receptacle is 55-65 % of the
     head and the ray florets are a NARROW ring around it - which is why round 14's head read as a
     yellow sawtooth plate with a brown sticker on it (`shots/farm-132926-34129-01.png`) instead of
     as a flower. rIn is 0.073 of rOut 0.132 now (55 %) and the petal count goes 16 -> 20, so each
     petal spans 18 degrees instead of 22.5 and the notches read as petal TIPS and not as teeth.
     The dome is carried on two rings instead of one, and the two bands take two different values of
     `cMid`/`cIn`, so the disc has three value steps across it (centre, inner band, outer band) and
     the bulge still points along the head's own normal. */
  const pc = dome(0, 0, rIn * 0.46);
  const c0 = g.v(pc[0], pc[1], pc[2], cMid, role);
  /* ROUND 17 (T4, row S1): FOUR kernel bands in two browns, not three. A sunflower's receptacle is
     a spiral of kernels, and at 2 m three value steps read as one smooth dome; a fourth ring at
     rIn*0.30 in the darker of the two browns (MIX of cIn and cMid, 65% of the way to cIn) gives the
     disc a centre, an inner band, a mid band and an outer band - four steps, two hexes, and the
     spiral the eye expects. n more triangles. */
  const r0 = [];
  for (let i = 0; i < n; i++) {
    const p = dome(rIn * 0.30, (i / n) * TAU, rIn * 0.40);
    r0.push(g.v(p[0], p[1], p[2], NL3(MIX(cIn, cMid, 0.65)), role));
  }
  const r1 = [], r2 = [];
  for (let i = 0; i < n; i++) {
    const p = dome(rIn * 0.56, (i / n) * TAU, rIn * 0.27);
    r1.push(g.v(p[0], p[1], p[2], NL3(MIX(cIn, cMid, 0.30)), role));
  }
  for (let i = 0; i < n; i++) {
    const p = dome(rIn, (i / n) * TAU, rIn * 0.06);
    r2.push(g.v(p[0], p[1], p[2], cMid, role));
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    g.tri(c0, r0[i], r0[j]);
    g.tri(r0[i], r1[i], r0[j]);
    g.tri(r0[j], r1[i], r1[j]);
    g.tri(r1[i], r2[i], r1[j]);
    g.tri(r1[j], r2[i], r2[j]);
  }
  /* ROUND 15 (P5) - THE CALYX. A sunflower head is not a disc of petals with nothing behind it: the
     receptacle's back is a shallow green cone of bracts. Without it the head is a flat plate seen
     from the side and edge-on it vanishes. `cCal` is optional - pass undefined and the calyx is
     skipped, so an old call site still builds. n triangles. */
  if (cCal) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p = dome(rIn * 0.90, ((i + 0.5) / n) * TAU, -rIn * 0.46);
      g.tri(r2[i], r2[j], g.v(p[0], p[1], p[2], cCal, role));
    }
  }
  /* ROUND 14 (R6) - THE RADIAL HAIR LINES WERE NEVER GAPS, THEY WERE DUPLICATED VERTICES.
     Round 13 closed the angular gap (0.495 of the segment) and the png still showed sixteen dark
     spokes (`shots/farm-125253-86502-01.png`). The reason is in `GB.build()`: it calls
     `computeVertexNormals()`, which averages the face normals of every face that SHARES A VERTEX
     INDEX. Round 13 created each petal's two boundary vertices separately, so petal i's `p1/m1/q1`
     and petal i+1's `p0/m0/q0` sat at the SAME position with DIFFERENT indices - two normals, one
     crease, and a shaded spoke running kernel-to-rim at every one of the sixteen boundaries. No
     amount of closing the gap fixes a duplicated vertex.
     The fix is structural: the three boundary rings (inner `bp`, mid `bm`, outer `bq`) are created
     ONCE per boundary angle and the petal loop only READS them, so every boundary vertex is shared
     by its two petals, the normals average across the seam and the ring reads as one continuous
     notched rim. Each petal still ends in its own tip vertex, so the silhouette stays pointed and
     notched (DESIGN 33 R6: "notched petals that meet so no radial hair lines show"). Triangle
     count is unchanged: 3n centre + 5n petal. */
  const lift = -rOut * 0.10 - back * rOut;
  const bp = [], bm = [], bq = [];
  for (let k = 0; k < n; k++) {
    const a = ((k + 0.5) / n) * TAU;
    const p = at(rIn * 0.92, a, 0);
    /* ROUND 17 (T4, row S1): the mid ring bows 6% of rOut towards the viewer on top of the back
       tilt - a SLIGHT CUP across each petal, so a head never reads as one flat plate face-on. */
    const m = at(rIn + (rOut - rIn) * 0.55, a, rOut * 0.06 - back * rOut * 0.35);
    const q = at(rOut, a, lift);
    bp.push(g.v(p[0], p[1], p[2], cPet0, role));
    bm.push(g.v(m[0], m[1], m[2], cPet1, role));
    bq.push(g.v(q[0], q[1], q[2], cBack, role));
  }
  for (let i = 0; i < n; i++) {
    const k0 = (i - 1 + n) % n, k1 = i;
    const am = (i / n) * TAU;
    const t0 = at(rOut * 1.03, am, lift - rOut * 0.06);
    const T = g.v(t0[0], t0[1], t0[2], cPet2, role);
    g.quad(bp[k0], bp[k1], bm[k1], bm[k0]);
    g.quad(bm[k0], bm[k1], T, bq[k1]);
    g.tri(bq[k0], bm[k0], T);
  }
}
// ------------------------------------------------------------------ the six crops
// All heights are unit (0..1); the shader multiplies y by CROPS[crop].height. WIDTHS are metres.
//
// ROUND 4 triangle budget (DESIGN 22.5, cap 1 300 000 for the WHOLE frame - and only the chunks
// inside LOD.near carry the dense shape, see chunks.js). Counted from `index.count / 3`:
//
//   wheat      4 x (2 stem + 30 ear) + 4 blades       = 132     barley  132 + 4 whiskers = 136
//   lavender   6 x (2 + 4 + 6) + 6 foliage            =  42     sunflower 2 + 4 + 48     =  54
//   corn       2 x (2 + 6 + 6 + 2 + 2)                =  36     pumpkin 8 + 4 + 4 + 34   =  80
//   MID band: 3 stalks x (2 stem + 4 ear) = 18 for the cereals, the near shape for the rest.

const TAU = 6.2831853;

/**
 * The shared body of wheat and barley. FOUR stalks: 0.016-0.017 m thick, 0.95-1.15 of the crop
 * height, leaning +-6 degrees, stalkBase at the foot, each carrying ONE compact grain spike.
 *
 * ROUND 6 (c63.1) - two changes:
 *   * the stalk is a ROUND TAPERED SECTION (two crossed tapered quads) and not one flat ribbon.
 *     A single 0.017 m quad is edge-on to half the cameras in the field and reads as "thin orange
 *     wire"; two crossed quads have the same silhouette from every azimuth and cost 2 more tris.
 *   * the three wide basal blades are FOLDED (a midrib, two halves, +-13 % jitter) and 0.078 m
 *     wide instead of 0.105 m. They are the largest single surface between an eye-level camera and
 *     the ground, and a flat one is the "cream sheet a sixth of the frame" the brief is about.
 *
 * ROUND 7 (c71) - the ear is a RACHIS plus 9 FOLDED TENT spikelets on a golden-angle helix, not
 * 12 flat quads: 4 x (4 stem + 6 rachis + 36 spikelets + 2 awns) = 192, 2 short blades x 2 = 4,
 * 3 folded wide blades x 4 = 12                                    ->  208 triangles a clump.
 * The ear is also HALF the length and less than half the width it was (0.125 m x 0.042 m against
 * 0.245 m x 0.094 m): DESIGN 25.3 rule 3, measured against a 1.7 m eye height. A wheat ear is
 * 8-12 cm; round 6's was 28 cm tall including its awns.
 */
function cerealNear(g, rnd, o) {
  const ch = o.ch, ih = 1 / ch;
  for (let s = 0; s < o.stalks; s++) {
    const a = (s / o.stalks) * TAU + (rnd() - 0.5) * 0.85;
    // The four stalks leave the ground over a 0.26 m circle and lean up to 6 degrees, so the HEAD
    // of the clump is ~0.55 m across. Clumps are 0.55 x 0.75 m apart, which is what makes the
    // neighbours' heads touch and the field read as one mass instead of 28 400 separate darts.
    const rr = 0.030 + rnd() * 0.100;
    const ox = Math.cos(a) * rr, oz = Math.sin(a) * rr;
    const la = a + (rnd() - 0.5) * 1.3;
    const lean = 0.050 + rnd() * 0.055;                    // tan of the lean: 2.9 - 6.0 deg
    const h = 0.95 + rnd() * 0.20;                          // 0.95 - 1.15 of the crop height
    const H = h * ch;
    const topX = ox + Math.cos(la) * H * lean;
    const topZ = oz + Math.sin(la) * H * lean;
    // the stem: a round tapered section, stalkBase at the foot to stalk at the shoulder
    roundStem(g, ox, 0, oz, topX, h, topZ, la + 1.5708,
      o.stemW, o.stemW * 0.60, o.cStem0, o.cStem1, 0);
    // the ear: it keeps the stalk's lean but stands more upright, the way a ripe head does
    let dx = Math.cos(la) * lean * 0.55, dy = ch, dz = Math.sin(la) * lean * 0.55;
    const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
    const len = o.earLen * (0.92 + rnd() * 0.16);
    earSpike(g, rnd, topX, h, topZ, [dx, dy, dz], len, o.earW * (0.92 + rnd() * 0.16),
      o.ears, o.cEar, o.cEar2, o.cTip, o.cCore, 1, ih);
    if (o.whisk) {
      // barley: the awn is LONGER THAN THE EAR (PROMPT 4) - 0.30-0.38 m of whisker off a 0.25 m head
      const wl = len + 0.30 + rnd() * 0.08;
      whisker(g, topX + dx * len, h + dy * len * ih, topZ + dz * len,
        topX + dx * wl, h + dy * (wl + 0.05) * ih, topZ + dz * wl,
        0.005, -dz, dx, o.cTip, 1);
    }
  }
  // two short dark blades at the foot: enough to stop four bare sticks, cheap enough to ignore
  for (let b = 0; b < o.blades; b++) {
    const a = b * 2.4 + 0.6 + (rnd() - 0.5) * 0.9;
    blade(g, a, 0.015 + rnd() * 0.05, 0.20 + rnd() * 0.08, 0.16 + rnd() * 0.10,
      0.030, 0.008, a + 1.4 + (rnd() - 0.5) * 0.8, o.cBlade, o.cBlade2, 0);
  }
  // ROUND 4 kept three wide blades lying almost flat across the foot of the clump: at 2.8 clumps/m2
  // a tuft that splays to 0.6 m makes the neighbours interleave, and from directly overhead every
  // vertical quad in the clump is edge-on, so these are the only surfaces a top-down camera sees.
  // ROUND 6 folds them and narrows them (see `bladeFold`) so they stop being paper at eye level.
  for (let b = 0; b < 3; b++) {
    const a = b * 2.0944 + 0.7 + (rnd() - 0.5) * 0.7;
    bladeFold(g, rnd, a, 0.02 + rnd() * 0.06, 0.33 + rnd() * 0.07, 0.05 + rnd() * 0.05,
      0.078, 0.024, a + 1.35 + (rnd() - 0.5) * 0.6, o.cBlade, o.cBlade2, 0);
  }
}

/**
 * The MID band version of the same clump: three stalks, each a stem and a SMALL SPIKE - the same
 * `earSpike` as the near band with two whorls of two kernels instead of four of three, and no
 * awns. 3 x (2 stem + 9 core + 8 kernels) = 57 triangles.
 *
 * ROUND 4 fix: round 3's mid band was `crossQ`, two crossed tapered quads - which is the round 3
 * paper dart at 20-60 m, and since the mid band is most of the visible field that is what the
 * whole field read as. A spike with a dark core and four kernels costs 39 more triangles a clump
 * and stops the field turning into a field of darts.
 */
function cerealMid(g, rnd, o) {
  const ih = 1 / o.ch;
  for (let s = 0; s < 3; s++) {
    const a = (s / 3) * TAU + (rnd() - 0.5) * 0.9;
    const rr = 0.030 + rnd() * 0.095;
    const ox = Math.cos(a) * rr, oz = Math.sin(a) * rr;
    const la = a + (rnd() - 0.5) * 1.2;
    const lean = 0.05 + rnd() * 0.055;
    const h = 0.94 + rnd() * 0.20;
    const H = h * o.ch;
    const topX = ox + Math.cos(la) * H * lean, topZ = oz + Math.sin(la) * H * lean;
    g.slab(ox, 0, oz, topX, h, topZ, Math.cos(la + 1.5708), Math.sin(la + 1.5708),
      o.stemW * 1.7, o.stemW, o.cStem0, o.cStem1, 0);
    let dx = Math.cos(la) * lean * 0.55, dy = o.ch, dz = Math.sin(la) * lean * 0.55;
    const dl = Math.hypot(dx, dy, dz); dx /= dl; dy /= dl; dz /= dl;
    // ROUND 7: the mid band keeps the same tent spikelet, just five of them instead of nine - at
    // 18-42 m a spikelet is 3-6 px and the helix cannot be told from a solid spike anyway.
    earSpike(g, rnd, topX, h, topZ, [dx, dy, dz], o.earLen * 1.05, o.earW * 0.95,
      5, o.cEar, o.cEar2, o.cTip, o.cCore, 1, ih, true);
  }
  return g;
}

// ---------------------------------------------------------------- the round 6 COLOUR TABLE
// DESIGN 24.3: "These hexes are fixed. Nobody invents a colour for a crop again." Every colour a
// clump is built from now comes out of `PAL(crop)`, which reads `CROPS[id].pal` from core's
// data.js. The two tables below are SHAPE only - counts, widths, lengths - plus which of the seven
// table entries each part uses. There is not one hex left in this section.
//
// Round 5's failure was a COLOUR failure as much as a shape one: the head ran #d9a94f -> #e8c46a ->
// #f3d98a, which is cream, and the measured `r - b` at 3 m was under the 55 the brief asks for.
// Wheat's table head is #d9a63f (r-b 152 in sRGB) with headLit #f0cd74 and headDark #9c6f26, so the
// kernel ramp now runs dark -> head -> headLit and the spine is headDark.
function cerealOpts(crop, shape) {
  const p = PAL(crop);
  const o = Object.assign({}, shape, {
    // the stalk: stalkBase at the foot to stalk at the shoulder, and a ROUND section (see below)
    cStem0: p.stemFoot, cStem1: p.stemTop,
    // the two short foot blades and the three wide folded ones: leaf/stalkBase family
    cBlade: p.blade0, cBlade2: p.blade1,
    // the ear: headDark spine, head -> headLit kernels
    cCore: p.kernelLo, cEar: p.kernel, cEar2: p.kernelHi, cTip: p.kernelTip,
  });
  return o;
}

// ROUND 7 (c71, DESIGN 25.3 rule 3) - REAL-WORLD SCALE. Round 6's ear was 0.245 m long and 0.094 m
// wide, which at 1.5 m from a 1.7 m eye is a third of the frame: a wheat ear is 8 to 12 cm and
// about 1.5 cm across the spikelets. These are 0.125 m x 0.042 m for wheat - still generous, so
// the field keeps its gold at 4-18 m, but a tenth of the frame at 1.5 m instead of a third.
const WHEAT_SHAPE = {
  stalks: 4, stemW: 0.017, earW: 0.042, earLen: 0.125, ears: 9, blades: 2,
};
const BARLEY_SHAPE = {
  // Barley is PALER than wheat (PROMPT 4 - it reads that way from its own table: head #e6cf92
  // against wheat's #d9a63f) and its awns are longer than the ear - see `whisk` below.
  stalks: 4, stemW: 0.016, earW: 0.040, earLen: 0.130, ears: 9, blades: 2, whisk: true,
};

function wheatGeo(ch) {
  const g = new GB(), rnd = mulberry(11);
  cerealNear(g, rnd, cerealOpts('wheat', Object.assign({ ch: ch }, WHEAT_SHAPE)));
  return g.build();
}
function wheatMid(ch) {
  const g = new GB(), rnd = mulberry(12);
  cerealMid(g, rnd, cerealOpts('wheat', Object.assign({ ch: ch }, WHEAT_SHAPE)));
  return g.build();
}
function barleyGeo(ch) {
  const g = new GB(), rnd = mulberry(23);
  cerealNear(g, rnd, cerealOpts('barley', Object.assign({ ch: ch }, BARLEY_SHAPE)));
  return g.build();
}
function barleyMid(ch) {
  const g = new GB(), rnd = mulberry(24);
  cerealMid(g, rnd, cerealOpts('barley', Object.assign({ ch: ch }, BARLEY_SHAPE)));
  return g.build();
}

// LAVENDER - six woody sprigs over a mound of GREY-GREEN foliage. Round 5 read as BLACK SPECKLES
// for two reasons and both are fixed here (b91): the spike was two crossed 0.040 m quads in a
// mid violet, which at 3 m is a few dark pixels, and the foliage was darker than the spike so the
// whole clump collapsed into one value.
//
// ROUND 6: the spike is now a real SPIKE - a dark violet core plus SIX narrow floret quads per
// sprig (0.026-0.036 m wide, 0.030-0.044 m long) in head/headLit with +-12 % jitter, over a
// grey-green stem from the table's stalk/stalkBase, and the foliage mound is a step LIGHTER than
// the spike so the violet sits on top of it instead of disappearing into it.
//   6 foliage x2 + 6 x (2 stem + 6 core + 12 florets) = 12 + 120 = 132 triangles a clump.
function lavenderGeo(ch) {
  const g = new GB(), rnd = mulberry(37);
  const p = PAL('lavender');
  const cStem = p.stemFoot, cStem2 = NL3(MIX(p.stalk, p.leaf, 0.45));
  // the foliage mound: leaf lifted towards the dry tone so it is LIGHTER than the spike
  const cFoam = NL3(MIX(p.leaf, p.stalk, 0.30)), cFoam2 = NL3(MIX(p.leaf, p.headLit, 0.24));
  const cSp = p.kernel, cSp2 = NL3(MIX(p.head, p.headLit, 0.70)), cSp3 = p.headDark;
  const ih = 1 / ch;
  for (let b = 0; b < 6; b++) {
    const a = b * 1.0472 + 0.3 + (rnd() - 0.5) * 0.6;
    bladeFold(g, rnd, a, 0.01 + rnd() * 0.05, 0.21 + rnd() * 0.09, 0.10 + rnd() * 0.09,
      0.050, 0.014, a + 1.5 + (rnd() - 0.5) * 0.7, cFoam, cFoam2, 3);
  }
  for (let s = 0; s < 6; s++) {
    const a = s * 1.0472 + 0.5 + (rnd() - 0.5) * 0.6;
    const rr = 0.02 + rnd() * 0.09;
    const ox = Math.cos(a) * rr, oz = Math.sin(a) * rr;
    const lean = 0.03 + rnd() * 0.06;
    const lxr = Math.cos(a) * lean, lzr = Math.sin(a) * lean;
    const yaw = a + 1.5708;
    const h = 0.82 + rnd() * 0.18;
    const sy = h * 0.42;
    // a ROUND tapered stem, not a flat ribbon
    roundStem(g, ox, 0, oz, ox + lxr, sy, oz + lzr, yaw, 0.024, 0.014, cStem, cStem2, 0);
    const d = [lxr * 1.1, ch, lzr * 1.1];
    const l = Math.hypot(d[0], d[1], d[2]);
    d[0] /= l; d[1] /= l; d[2] /= l;
    const y0 = sy * 0.82, len = (h - y0) * ch;
    const bx = ox + lxr * 0.5, bz = oz + lzr * 0.5;
    // the dark core of the spike, then six florets hugging it
    spikeCore(g, bx, y0, bz, d, len, 0.020, 0.026, cSp3, MIX(cSp3, cSp, 0.4), 1, ih, 2);
    for (let w = 0; w < 3; w++) {
      const t = (w + 0.5) / 3.1;
      const shade = (w % 2 ? 0.84 : 1.04) * (0.88 + rnd() * 0.24);
      const base = SC(MIX(cSp3, cSp, t), shade);
      const tip = SC(MIX(cSp, cSp2, t), shade * 1.05);
      for (let k = 0; k < 2; k++) {
        const phi = (k / 2) * 6.2831853 + w * 0.9 + s * 0.4 + rnd() * 0.3;
        grain(g, bx, y0, bz, d, len, 0.30 + t * 0.62, phi, 0.012,
          0.026 + rnd() * 0.010, 0.030 + rnd() * 0.014, 0.80, 0.60, ih, base, tip, 1);
      }
    }
  }
  return g.build();
}

/**
 * A stem with a ROUND section: two tapered quads crossed at 90 degrees in plan instead of one flat
 * ribbon. Round 4's sunflower stem was a single 0.090 m quad, which at 3 m read as a flat green
 * ribbon (round 5 brief, b80). Two crossed quads of 0.058 m have the same silhouette from any
 * azimuth and cost 2 more triangles.
 *
 * ROUND 6 (b91): `shade` darkens the second quad, so the stem has a LIT side and a darker
 * UNDERSIDE instead of two identical planks. 0.80 is a 20 % step - enough to read, not enough to
 * look painted.
 */
function roundStem(g, x0, y0, z0, x1, y1, z1, la, w0, w1, c0, c1, role, shade) {
  const dx = Math.cos(la), dz = Math.sin(la);
  const s = shade === undefined ? 1 : shade;
  g.slab(x0, y0, z0, x1, y1, z1, dx, dz, w0, w1, c0, c1, role);
  g.slab(x0, y0, z0, x1, y1, z1, -dz, dx, w0 * 0.92, w1 * 0.92,
    SC(c0, s), SC(c1, s), role);
}

/**
 * ROUND 14 (R6) - A FOUR-SIDED TAPERED TUBE, the sunflower stalk. `roundStem`'s two crossed quads
 * are width in two axes but read as ONE flat plank from every standing camera (the second quad is
 * edge-on and contributes nothing to the silhouette or the shading), which is the "flat green
 * ribbon stem" of DESIGN 33.1. Four slabs at 0/45/90/135 degrees with a value ladder 1.00 / 0.86 /
 * 0.70 / 0.80 down the four faces give the stalk width in four axes and a lit side, a shaded side
 * and two half-lit sides from any azimuth: 8 triangles instead of 4, on one stem per clump.
 */
function tubeStem(g, x0, y0, z0, x1, y1, z1, la, w0, w1, c0, c1, role) {
  const SH = [1.0, 0.86, 0.70, 0.80];
  for (let q = 0; q < 4; q++) {
    const a = la + q * 0.7853982;
    const dx = Math.cos(a), dz = Math.sin(a);
    const k = SH[q];
    g.slab(x0, y0, z0, x1, y1, z1, dx, dz, w0 * k, w1 * k,
      q === 2 ? SC(c0, 0.82) : c0, q === 2 ? SC(c1, 0.82) : c1, role);
  }
}

/**
 * A leaf with a VISIBLE MIDRIB: two tapered quads meeting along the midrib, each folded slightly up
 * from it, so the crease catches a different light from each half. Round 4's leaves were one flat
 * 0.40 m triangle-pair and read as big flat green triangles (round 5 brief, b80).
 */
function ribbedLeaf(g, bx, by, bz, tx, ty, tz, w, fold, cA, cB, cRib, role) {
  let dx = tx - bx, dy = ty - by, dz = tz - bz;
  const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
  // the midrib direction, perpendicular to the leaf in plan
  let px = -dz, pz = dx;
  const pl = Math.hypot(px, pz) || 1; px /= pl; pz /= pl;
  const hw = w * 0.5;
  const m0 = g.v(bx, by, bz, cRib, role);
  const m1 = g.v(tx, ty, tz, cRib, role);
  for (let s = -1; s <= 1; s += 2) {
    const e0 = g.v(bx + px * hw * s, by + fold * 0.30, bz + pz * hw * s, cA, role);
    const e1 = g.v(tx + px * hw * 0.72 * s, ty + fold, tz + pz * hw * 0.72 * s, cB, role);
    if (s < 0) g.quad(m1, e1, e0, m0); else g.quad(m0, e0, e1, m1);
  }
}

// SUNFLOWER - one stem, two leaves and a head 0.50 m across: a dark domed centre ringed by EIGHT
// two toned yellow petals. It faces out and 35 degrees up so a standing camera at 3 m sees the ring
// and an overhead camera sees the disc.
//
// ROUND 5 (b80): the stem is a ROUND two-quad section now (was a flat 0.090 m ribbon), the leaves
// are 30 % smaller and carry a visible midrib (were big flat triangles), and the head sits at a
// slightly different height and tilt per clump - that last one is done in the VERTEX SHADER
// (`uHeadVar`), because the geometry is shared by every clump of the field and cannot vary by
// itself. 4 stem + 2x4 leaves + (24 centre + 40 petals) = 76 triangles a clump.
function sunflowerGeo(ch) {
  const g = new GB(), rnd = mulberry(51);
  const p = PAL('sunflower');
  // stem: stalkBase at the foot to stalk at the shoulder, and the second quad of the round section
  // 22 % darker so the stem has an UNDERSIDE (b91: "round and tapered with a darker underside")
  const cStem = p.stemFoot, cStem2 = p.stemTop;
  const cLeaf = p.leaf0, cLeaf2 = p.leaf1;
  const cRib = NL3(SC(p.leaf, 0.62));
  // the seed head: headDark domed centre, a step lighter inner ring
  // ROUND 9 (b136): the disc is the dark brown walk of headDark into soil (see PAL above) with a
  // ring of headDark-head at its rim, so the centre reads as a SEED HEAD and not as a gold dot
  const cMid = p.disc, cIn = p.discRim;
  // three petal stops from the centre out, plus the darker BACK tone. ROUND 9: the middle stop was
  // 62 % headLit, which is near-white on every crop table; 0.38 keeps the petal yellow at 2 m.
  /* ROUND 14 (R6): the chroma gain `p.petalChr` (1.22) rides on all three stops. Without it the
     rendered petal measured sat ~0.45 against R6's 0.55 floor - the grade eats 0.31 of saturation
     on this field (core's transfer table) and no amount of geometry gives it back. */
  const chr = p.petalChr || 1;
  const cPet0 = NL3(CHR(MIX(p.head, p.headLit, 0.16), chr));
  const cPet1 = NL3(CHR(MIX(p.head, p.headLit, 0.38), chr));
  const cPet2 = NL3(CHR(MIX(p.headLit, p.head, 0.34), chr));
  const cBack = NL3(CHR(p.back0, chr * 0.8));
  const ih = 1 / ch;
  const ox = (rnd() - 0.5) * 0.10, oz = (rnd() - 0.5) * 0.10;
  const h = 0.90 + rnd() * 0.10;
  const lean = 0.05 + rnd() * 0.05, la = rnd() * 6.28;
  const lx = Math.cos(la) * lean, lz = Math.sin(la) * lean;
  const topY = h * 0.80, topX = ox + lx, topZ = oz + lz;
  /* ROUND 14 (R6) - THE STALK IS A TAPERED TUBE, NOT TWO CROSSED PLANKS. `shots/farm-125253-86502-
     01.png` shows flat green ribbon stems: two crossed quads (round 6's "round section") read as a
     plus-sign from above and as ONE flat face-on plank from every standing camera, because the
     second quad is edge-on and contributes nothing. A four-sided tapered tube (four slabs at 0/45/
     90/135 degrees, each a shade step apart) has width in four axes and reads as a stalk from any
     azimuth. 0.072 at the foot to 0.034 at the shoulder - a real sunflower stem - and the taper is
     what stops it reading as a plank at 3 m. */
  tubeStem(g, ox, 0, oz, topX, topY, topZ, la, 0.072, 0.034, cStem, cStem2, 0);
  /* ROUND 14 (R6) - THE LEAVES DROOP, THEY DO NOT LIE FLAT. Round 12's leaves ran 0.28 m out and
     dropped 0.13 m (25 degrees off horizontal) at 0.235 m wide: from a standing camera that is a
     flat green plate lying on the air (`farm-125253-86502-01.png`). A sunflower leaf hangs off its
     petiole at 45-60 degrees with the tip below the base: the drop is now 0.62 of the reach and
     the blade is 0.20 m wide with a stronger midrib fold, so every leaf shows a lit upper half and
     a shaded lower half instead of one flat face. */
  for (let s = 0; s < 3; s++) {
    const ly = topY * (0.22 + s * 0.21), aa = la + s * 2.1;
    const bx = topX * (ly / topY), bz = topZ * (ly / topY);
    const reach = 0.30 - s * 0.03;
    ribbedLeaf(g, bx, ly, bz,
      bx + Math.cos(aa) * reach, ly - reach * 1.05 * ih, bz + Math.sin(aa) * reach,
      0.20, 0.055, cLeaf, cLeaf2, cRib, 3);
  }
  const hx = topX + lx * 1.7, hy = topY + 0.12 * ih, hz = topZ + lz * 1.7;
  const fx = Math.cos(la), fz = Math.sin(la);
  /* ROUND 13 (F2) - THE HEAD NOW STANDS UP INSTEAD OF LYING FLAT. The head's plane is spanned by
     `u` (horizontal, across the stem) and `v` = (fx*ec, el, fz*ec), so the plane's normal is
     (-el*fx, ec, -el*fz) and its height above the horizon is ec / sqrt(el^2 + ec^2). Round 12 used
     el 0.574 / ec 0.819, which puts the normal 55 degrees above the horizon - the disc lies 35
     degrees off horizontal, i.e. it is a paper parasol seen from any standing camera, exactly
     DESIGN 32.1 F2. DESIGN 32.2 F2 asks for "domed, tilted 10-35 deg off vertical", which is a
     normal 10-35 degrees above the horizon. el 0.925 / ec 0.380 (|v| = 1, so the head is still a
     circle and not an ellipse) puts it at 22 degrees - mid-window - and the per-clump `aRot` yaw
     still varies the azimuth every clump faces.
     The SIZE is unchanged and still inside the row: rIn 0.062, rOut 0.155 -> a 0.31 m head, which
     at 3 m through a 70-degree lens is 53 px against the row's 90 px ceiling. Round 12's cap stands. */
  /* ROUND 14 (R6) - THE HEAD IS 0.26 m ACROSS, NOT 0.32. R6 caps the head at 0.34 m and the shader
     multiplies x and z by `aScale * cChS`, which spans 0.765-1.265 (fields.js `scl` 0.85-1.15 x the
     per-chunk density hash 0.90-1.10): round 13's rOut 0.155 rendered at up to 0.32 x 1.265 =
     0.40 m, over the cap on the biggest clumps. rOut 0.128 puts the nominal head at 0.264 m and the
     worst clump at 0.334 m, inside the row, and at 3 m through a 70-degree lens that is 45 px
     against the row's 90 px ceiling. The tilt is unchanged: el 0.925 / ec 0.380 puts the head's
     normal 22 degrees above the horizon, mid-window for R6's "tilted 15-30 degrees off vertical". */
  /* ROUND 15 (P5) - 20 PETALS, A 0.264 m HEAD, AND A DISC THAT IS 55 % OF IT. Measured before the
     change (`DBG`-free, straight off the geometry): the head's own bounding box was 0.262 m across
     x 0.246 m tall with rIn 0.052 / rOut 0.128 - i.e. the head was ALREADY inside the row's 0.45 m
     cap and 45 px at 3 m against the row's 110 px, and the fault was never size, it was that the
     disc was a small brown dot on a wide yellow sawtooth. rIn 0.073 / rOut 0.132 keeps the head at
     0.264 m (0.334 m on the biggest clump, `aScale` 1.15 x the per-chunk density 1.10) and moves the
     disc to 55 % of the diameter. The calyx colour is the crop's own leaf walked down: the back of a
     sunflower head is green, and nothing here invents a hex. */
  const el = 0.925, ec = 0.380;
  const cCal = NL3(SC(p.leaf1, 0.78));
  /* ROUND 17 (T4, row S1): the head is 0.35 m across at the middle of the clump-scale range
     (0.27-0.44 m over `aScale` 0.765-1.265), inside the 0.30-0.45 m the brief names. Round 14 capped
     it at 0.264 m for a 90 px row ceiling that round 16's own shot showed was the wrong ceiling: at
     1.8-2 m the head was the size of a fist on a ribbon and read as a parasol. rIn stays 55% of rOut
     so the disc keeps its share of the head. */
  sunHead(g, hx, hy, hz, -fz, 0, fx, fx * ec, el, fz * ec, 20, 0.104, 0.175,
    cMid, cIn, cPet0, cPet1, cPet2, cBack, 1, ih, 0.16, cCal);
  return g.build();
}

// CORN - two tall stalks a clump.
//
// ROUND 6 (b91): "round tapered stalks, not flat rectangles; arched leaves with a midrib; visible
// cobs on the middle third; a tassel on top. It must not read as torn streamers." Round 5's leaf
// was ONE flat 0.26 m x 0.66 m quad at a random yaw - from most angles that is a torn streamer,
// and with the rim at 1.06 it was a white one. Each leaf is now TWO FOLDED SEGMENTS (a midrib
// lifted 30 % of the leaf's width above the two edges, so the upper surface catches the sun and the
// underside does not) that ARC: the first segment leaves the stem level, the second drops.
//
//   2 x (4 stem + 3 x 8 leaf + 4 cob + 2 husk + 2 silk + 6 tassel) = 2 x 42 = 84 triangles.
function cornGeo(ch) {
  const g = new GB(), rnd = mulberry(67);
  const p = PAL('corn');
  const cStem = p.stemFoot, cStem2 = p.stemTop;
  const cLeaf = p.leaf0, cLeaf2 = p.leaf1;
  const cRib = NL3(SC(p.leaf, 0.66));
  /* ROUND 9 (b136) - CORN. Three faults at 2 m (shots/farm-072245-19785-03.png): the tassel was
     `MIX(headLit, stalk, 0.35)` which is a pale khaki and rendered as white slivers; the cob was
     `kernelHi`, the palest kernel tone, on a 0.086 m section so it read as a flag; and the leaves
     walked toward headLit (fixed in PAL). The tassel is now the crop's own head walked halfway to
     its stalk and a shade down, and the cob is the DEEP kernel tone, longer and wider. */
  const cCob = p.kernel, cCob2 = NL3(SC(p.kernel, 0.80));
  const cTas = NL3(SC(MIX(p.head, p.stalk, 0.50), 0.86));
  /* ROUND 13 (F4) - THE BLADE RAMPS DARK AT THE BASE TO LIGHT AT THE TIP, IN THREE STOPS. Round 12
     ran `cLeaf -> cLeaf2` on the first segment and then `cLeaf2 -> cLeaf * 0.92` on the second, so
     the blade went dark-mid-DARK-mid and every leaf read as one flat slab of the same green - the
     "wall of flat green slabs" of DESIGN 32.1 F4. core's round-13 corn table carries the three
     rungs the ramp needs and none of them is invented here: `stalkBase` #516c36 (lum 98) for the
     sheath at the stem, `leaf` #78934f (lum 136) for the middle of the blade, and `headLit`
     #c5e388 (lum 214) walked 34 % toward `leaf` for the sun-struck tip. Each stop is a value walk
     of a table entry (DESIGN 27.5). */
  const cLeafD = NL3(SC(p.stalkBase, 1.10));
  const cLeafM = NL3(SC(p.leaf, 0.92));
  const cLeafT = NL3(MIX(p.leaf, p.headLit, 0.34));
  const ih = 1 / ch;
  for (let s = 0; s < 2; s++) {
    const ox = (rnd() - 0.5) * 0.26, oz = (rnd() - 0.5) * 0.26;
    const h = 0.90 + rnd() * 0.10;
    const lean = 0.04 + rnd() * 0.04, la = rnd() * 6.28;
    const lx = Math.cos(la) * lean, lz = Math.sin(la) * lean;
    const topX = ox + lx, topZ = oz + lz;
    // ROUND TAPERED stalk: two crossed quads, 0.088 at the foot to 0.042 at the top, the second
    // quad 20 % darker so it has a shaded side
    roundStem(g, ox, 0, oz, topX, h, topZ, la + 1.5708, 0.088, 0.042, cStem, cStem2, 0, 0.80);
    for (let l = 0; l < 3; l++) {
      const a = l * 2.0944 + 0.6 + rnd() * 0.6;
      const ly = h * (0.26 + l * 0.19);
      const dx = Math.cos(a), dz = Math.sin(a);
      const px = -dz, pz = dx;                       // across the leaf
      const len = 0.62 - l * 0.07;
      const bx = topX * (ly / h), bz = topZ * (ly / h);
      // segment 1 leaves the stem almost level, segment 2 drops: an ARCH, not a straight streamer
      const m1x = bx + dx * len * 0.55, m1z = bz + dz * len * 0.55;
      const m1y = ly + 0.05 * ih;
      const t2x = bx + dx * len, t2z = bz + dz * len;
      const t2y = ly - (0.26 + rnd() * 0.12) * ih;
      const wMid = 0.150 + rnd() * 0.030, wTip = 0.055;
      const lift = wMid * 0.30;
      const j = 0.88 + rnd() * 0.24;                 // +-12 % per leaf
      /* ROUND 13 (F4): the two segments now carry the ramp - sheath dark at the stem, mid green
         through the arch, the light tone on the drooping tip. `wMid` is 0.150-0.180 m, inside F4's
         "arching tapered leaves <= 0.35 m wide", and the tip tapers to 0.055 m. */
      g.fold(bx, ly, bz, m1x, m1y, m1z, px, pz, 0.050, wMid,
        SC(cLeafD, j), SC(cLeafM, j), 0.86, lift, 3);
      g.fold(m1x, m1y, m1z, t2x, t2y, t2z, px, pz, wMid, wTip,
        SC(cLeafM, j), SC(cLeafT, j), 0.86, lift * 0.6, 3);
      // the midrib itself: a thin dark line along the fold so the arch has an edge
      g.slab(bx, ly + lift * 0.9, bz, m1x, m1y + lift * 0.9, m1z, px, pz, 0.014, 0.010, cRib, cRib, 3);
    }
    // the cob: WORLD direction out of the stem and 55 degrees DOWN, on the MIDDLE THIRD of the
    // stalk. A round tapered section (two crossed quads) so it is a cob and not a flag.
    const ca2 = rnd() * 6.28, cy = h * (0.42 + rnd() * 0.16);
    const cx = topX * 0.62, cz = topZ * 0.62;
    const cd = [Math.cos(ca2) * 0.62, -0.79, Math.sin(ca2) * 0.62];
    const cl = Math.hypot(cd[0], cd[1], cd[2]);
    cd[0] /= cl; cd[1] /= cl; cd[2] /= cl;
    crossQ(g, cx, cy, cz, cd, 0.42, 0.112, 0.150, cCob2, cCob, 2, ch);
    // the husk leaf the cob grows out of
    g.slab(cx, cy, cz, cx + cd[0] * 0.26, cy - 0.15 * ih, cz + cd[2] * 0.26,
      -cd[2], cd[0], 0.078, 0.026, cLeaf2, cLeaf, 3);
    // the silks at the tip of the cob
    const ex = cx + cd[0] * 0.42, ey = cy + cd[1] * 0.42 * ih, ez = cz + cd[2] * 0.42;
    g.t3(ex, ey, ez, ex + 0.035, ey + 0.06 * ih, ez, ex - 0.025, ey + 0.08 * ih, ez + 0.035, cTas, 1);
    // TASSEL: three thin blades crossing at the top of the stalk, so it reads as a tassel from any
    // azimuth and not as one flat triangle that vanishes edge-on
    for (let k = 0; k < 3; k++) {
      const ta = k * 2.0944 + 0.4;
      const tx = Math.cos(ta), tz = Math.sin(ta);
      g.t3(topX - tx * 0.016, h * 0.95, topZ - tz * 0.016,
        topX + tx * 0.016, h * 0.95, topZ + tz * 0.016,
        topX + lx * 2.4 + tx * 0.09, h + (0.12 + k * 0.02) * ih, topZ + lz * 2.4 + tz * 0.09, cTas, 1);
    }
  }
  return g.build();
}

/**
 * One chunky pumpkin.
 *
 * ROUND 6 (b91): "round, ribbed, with a stubby stem and a highlight on the sun side." Round 5 was
 * a SIX sided barrel with alternating light/dark facets - at 3 m that is a hexagonal drum with
 * painted stripes, and the vine around it was four flat 0.46 m slabs, which is why the patch read
 * as "bare tan sticks" rather than as fruit. This is now:
 *   * EIGHT sides, so the silhouette is round;
 *   * real RIBS - every other segment is pulled 9 % towards the axis AND a step darker, so the
 *     groove between the ribs is geometry and shading and not a painted stripe;
 *   * a value gradient up the fruit (the shoulder cap is the lightest tone), which is the "highlight
 *     on the sun side" a SHARED geometry can carry: the per-clump `aRot` spins each fruit, so no
 *     two pumpkins in the patch have their lit side in the same place;
 *   * a STUBBY stem, 0.090 m at the shoulder leaning to 0.056 m, in the table's stalk tone so it is
 *     green-brown and not orange;
 *   * the vine leaves FOLDED, so they are leaves and not sheets.
 * `role` 2 = fruit, so the shader drops it once it has been picked.
 */
function pumpkinBody(g, px, pz, y0, r, hgt, cLo, cHi, cTop, role, tiers, sides) {
  const ring = (k, rad, yy) => {
    const a = (k / sides) * TAU + 0.3927;
    return [px + Math.cos(a) * rad, yy, pz + Math.sin(a) * rad];
  };
  /* ROUND 15 (P6) - A SQUASHED SPHERE WITH SEVEN OR MORE RIBS, NOT A CONE AND NOT A PARTY HAT.
     Three faults in the round-14 body, all visible in `shots/farm-132934-34321-01.png`:
       1. THE PROFILE WAS A TENT. [[0.80,0.00],[1.00,0.42],[0.90,0.80]] over a 0.44 m height on a
          0.20 m radius is 1.13 of height to width - TALLER THAN WIDE - with the shoulder running to
          a dish at 0.94 of it, so every fruit was an orange cone with a flat top. A pumpkin is
          0.6-0.9 as tall as it is wide: the profile is a barrel now and the caller passes 0.30 m of
          height on a 0.41 m width (0.73).
       2. EIGHT SIDES MAKE SIX RIBS, AND THE ROW ASKS FOR SEVEN OR MORE RIBS THAT READ AS VALUE
          STEPS ACROSS THE SILHOUETTE. The silhouette is the only place a groove is visible from
          every yaw, so the caller passes 14 sides with the groove on every odd segment: seven
          grooves, pulled 22 % towards the axis at the waist and 12 % at the two ends. The pull is a
          per-RING constant (`DP`), never a per-band one - the two bands that share a ring must pull
          that ring by the same amount or the mesh tears.
       3. THE RIB SHADE WAS 0.84, A PAINTED STRIPE. 0.78 now: with the pull it is a valley with an
          edge you can see. */
  /* The profile is a SQUASHED SPHERE, read off a circle: the radius follows sin and the height
     follows -cos, sampled at five points, so the widest ring sits at 0.52 of the height and both
     ends taper. Round 15's first draft ([[0.62,0],[1.00,0.44],[0.84,0.86]]) flared from 0.62 r at
     the ground to 1.00 r at mid height, and from a standing camera that flare is a SKIRT under the
     fruit (`shots/farm-134255-53380-02.png`): the rib pull turns the flare into vertical fins. The
     bottom ring is 0.40 r now - a pumpkin sits on a small contact patch and bulges above it - and
     the widest ring is at 0.52, so from above the camera sees the dish and the shoulder and the
     flare is hidden underneath. */
  /* THE SIDE IS NEARLY VERTICAL. The second round-15 draft flared from 0.58 r at the ground to 1.00 r
     at mid height and then ran a steep cone to the shoulder, and from a standing camera that flare
     faces UP AND OUT at the viewer: it renders as a bright skirt of alternating rib/groove quads
     hanging under the fruit - the "paper lantern" of `shots/farm-134944-63201-01.png`, third round
     running. A pumpkin's side is a barrel: 0.72 r where it meets the ground, 0.98 r at a quarter of
     the height, 1.00 r at the waist and 0.88 r at the shoulder, so the only surface a standing
     camera sees face-on is the ribbed side and the shallow dish on top. */
  const prof = tiers === 3
    ? [[0.72, 0.00], [0.98, 0.22], [1.00, 0.55], [0.88, 0.82]]
    : [[0.76, 0.00], [1.00, 0.34], [1.00, 0.60], [0.86, 0.86]];
  /* THE PULL IS ONE NUMBER FOR EVERY RING. The first round-15 draft tapered it (0.08 / 0.18 / 0.20 /
     0.10) so the groove would be deepest at the waist, and it produced the worst artefact in the
     patch: a ring pulled 8 % at the bottom and 18 % at the next one up makes every groove quad a
     TWISTED quadrilateral, and the twisted ones render as dark tabs hanging under the fruit like the
     skirt of a paper lantern (`shots/farm-134907-62406-01.png`). A real pumpkin's grooves run the
     whole height of the fruit, so they are pulled by the same amount at every ring: one constant,
     no twist, one clean valley from the ground to the shoulder. */
  const DP = [0.15, 0.15, 0.15, 0.15];
  let prev = null;
  for (let t = 0; t < prof.length; t++) {
    const rad = r * prof[t][0], yy = y0 + hgt * prof[t][1];
    const cur = [];
    for (let s = 0; s < sides; s++) cur.push(ring(s, rad, yy));
    if (prev) {
      const dA = DP[t], dB = DP[t + 1];
      for (let s = 0; s < sides; s++) {
        const q = (s + 1) % sides;
        /* THE RIB: odd segments are a step darker and pulled towards the axis. ROUND 9 (b136):
           round 8 used 0.84 and a 9 % pull, which at 2 m is a painted stripe on a drum - the
           brief asks for "ribbed pumpkins" that read as fruit. 0.74 and a 15 % pull makes the
           groove geometry AND shading, and the shoulder cap is now the mid tone rather than the
           lightest one so the top does not read as a flat lid. */
        /* ROUND 14 (R8): 8 sides with a 0.74 shade step and a 15 % pull read as eight flat folded
           facets - "paper party hats". 12 sides with a 0.84 step and a 22 % pull makes the groove
           geometry a groove: the silhouette is round and every other facet is a shallow valley. */
        const rib = s % 2;
        const c = rib ? SC(cLo, 0.78) : cHi;
        const kA = rib ? 1 - dA : 1, kB = rib ? 1 - dB : 1;
        const a0 = prev[s], a1 = prev[q], b0 = cur[s], b1 = cur[q];
        g.q4(px + (a0[0] - px) * kA, a0[1], pz + (a0[2] - pz) * kA,
          px + (a1[0] - px) * kA, a1[1], pz + (a1[2] - pz) * kA,
          px + (b1[0] - px) * kB, b1[1], pz + (b1[2] - pz) * kB,
          px + (b0[0] - px) * kB, b0[1], pz + (b0[2] - pz) * kB, c, c, role);
      }
    }
    prev = cur;
  }
  /* ROUND 14 (R8) - THE TOP IS A DISH, NOT A POINT. `shots/farm-125232-86227-02.png` shows the
     patch as flat-shaded orange wedges "like paper party hats": round 12's shoulder cap ran every
     top facet to ONE vertex at (px, y0+hgt*0.99, pz), so the fruit converged to a cone and the
     eight flat facets read as folded paper. A pumpkin's top is a shallow dish around the stem
     scar: the cap now runs to a ring at 0.30 r and 0.94 hgt, then a second, flatter ring to the
     scar at 0.99 hgt, so the silhouette is round-shouldered and the top catches the sun as two
     value steps instead of one cone. */
  const capR = [], capY = y0 + hgt * 0.92;
  for (let s = 0; s < sides; s++) capR.push(ring(s, r * 0.40, capY));
  for (let s = 0; s < sides; s++) {
    const q = (s + 1) % sides;
    g.q4(prev[s][0], prev[s][1], prev[s][2], prev[q][0], prev[q][1], prev[q][2],
      capR[q][0], capR[q][1], capR[q][2], capR[s][0], capR[s][1], capR[s][2],
      s % 2 ? NL3(MIX(cTop, cHi, 0.45)) : cTop, s % 2 ? NL3(MIX(cTop, cHi, 0.45)) : cTop, role);
    g.t3(capR[s][0], capR[s][1], capR[s][2], capR[q][0], capR[q][1], capR[q][2],
      px, y0 + hgt * 0.99, pz, NL3(MIX(cTop, cHi, 0.20)), role);
  }
}

// PUMPKINS - one big and one small fruit sitting ON the ground under a visible vine. They are
// PICKED (E), not cut, so the fruit carries aRole 2 and the shader drops it on aCut while the
// vine stays.  4 folded vine leaves x4 + 2 tendrils x2 + (3x8x2 + 8) + (2x8x2 + 8) + 2 stems
function pumpkinGeo(ch) {
  const g = new GB(), rnd = mulberry(83);
  const p = PAL('pumpkin');
  const cLeaf = p.leaf0, cLeaf2 = p.leaf1, cVine = NL3(SC(p.stalkBase, 1.10));
  /* ROUND 15 (P6) - A WOODY STEM, NOT A GREEN STICK. `shots/farm-132934-34321-01.png` shows a green
     pipe cleaner standing on every fruit. A pumpkin's stem is a dry woody axis: `stalkBase` walked
     34 % toward `headDark`, which is the table's own olive-brown pair, and the second face 22 %
     darker so the stem has an underside like every other stalk in this file. */
  const cStem = NL3(MIX(p.stalkBase, p.headDark, 0.34)), cStem2 = NL3(SC(cStem, 0.78));
  /* ROUND 15 (P6) - THE FRUIT KEEPS ITS CHROMA. The round-14 patch rendered as pale salmon
     (sat ~0.40 against the row's 0.45-0.70) because the grade takes 0.3 of saturation off a warm
     albedo - the same fault R6 fixed on the sunflower petal with `CHR`. The rib face is `pal.head`
     pushed 1.28x away from its own luminance, the groove the same walk of `head` toward
     `headDark` at 1.18, and the dish cap `head` toward `headLit` at 1.12. No new hex: three value
     walks of three table entries (DESIGN 27.5). */
  const cHi = NL3(CHR(p.head, 1.18));
  const cLo = NL3(CHR(MIX(p.head, p.headDark, 0.42), 1.10));
  const cTop = NL3(CHR(MIX(p.head, p.headLit, 0.45), 1.06));
  const cHi2 = NL3(CHR(MIX(p.head, p.headLit, 0.28), 1.14));
  /* ROUND 15 (P6) - 0.30 m TALL ON A 0.41 m WIDTH = 0.73, INSIDE THE ROW'S 0.6-0.9. Round 14's
     0.44 m on 0.39 m was 1.13 - a cone standing up. The vine spread is unchanged at 0.58 m. */
  const fh = 0.30 / ch;
  for (let l = 0; l < 4; l++) {
    const a = l * 1.5708 + 0.6 + rnd() * 0.7;
    const dx = Math.cos(a), dz = Math.sin(a);
    // ROUND 12 (W1b): the vine leaves came in with the 0.7 m fruit - 0.42-0.66 m long and 0.40 m
    // wide, i.e. wider than the pumpkin they belong to. 0.30-0.48 m long, 0.26 m wide.
    const len = 0.30 + rnd() * 0.18;
    const j = 0.86 + rnd() * 0.28;
    g.fold(0, 0.04, 0, dx * len, 0.08 + rnd() * 0.05, dz * len, -dz, dx, 0.09, 0.26,
      SC(cVine, j), SC(cLeaf2, j), 0.85, 0.026, 3);
  }
  for (let t = 0; t < 2; t++) {
    const a = rnd() * 6.28, dx = Math.cos(a), dz = Math.sin(a);
    g.slab(dx * 0.14, 0.05, dz * 0.14, dx * 0.40, 0.15 + rnd() * 0.07, dz * 0.40,
      -dz, dx, 0.026, 0.010, cVine, cLeaf, 3);
  }
  /* ROUND 12 (DESIGN 30.1 W1b) - THE FRUIT IS 0.28-0.40 M AND IT LIES ON THE MULCH. Round 9 grew
     the big fruit to a 0.34-0.37 m RADIUS, i.e. a 0.7 m pumpkin, because "0.46 m was a coin on the
     ground"; DESIGN 30.2 caps it at 0.40 m across and asks for 1-3 of them lying on the mulch under
     a vine. 0.185 + 0.135 radii = 0.37 m and 0.27 m fruit, two of them, both on the ground. */
  /* 14 sides = 7 ribs on the big fruit, 10 sides = 5 on the small one: the silhouette of the fruit
     the player walks up to carries seven grooves, the one behind it carries five and stays cheap. */
  pumpkinBody(g, 0, 0, 0.012, 0.200 + rnd() * 0.012, fh, cLo, cHi, NL3(MIX(cTop, cHi, 0.30)), 2, 3, 14);
  // THE WOODY STEM: 0.078 m at the shoulder, leaning 0.034 m over, tapering to 0.050 m
  roundStem(g, 0, fh * 0.90, 0, 0.034, fh * 1.30, 0.024, 0.6, 0.078, 0.050, cStem, cStem2, 2, 0.78);
  const a = rnd() * 6.28, rr = 0.30 + rnd() * 0.10;
  const sx = Math.cos(a) * rr, sz = Math.sin(a) * rr;
  pumpkinBody(g, sx, sz, 0.012, 0.140 + rnd() * 0.012, fh * 0.70, cLo, cHi2, NL3(MIX(cTop, cHi2, 0.4)), 2, 2, 10);
  roundStem(g, sx, fh * 0.62, sz, sx + 0.012, fh * 0.92, sz, 2.1, 0.056, 0.036, cStem, cStem2, 2, 0.78);
  const out = g.build();
  out.userData.pumpkins = 2;
  return out;
}

const GEO_BUILDERS = {
  wheat: wheatGeo, barley: barleyGeo, lavender: lavenderGeo,
  sunflower: sunflowerGeo, corn: cornGeo, pumpkin: pumpkinGeo,
};
// The five non-cereal crops keep their near shape in the mid band: they are few, they are the
// ones the player walks up to, and a sunflower without its head is not a sunflower.
const MID_BUILDERS = {
  wheat: wheatMid, barley: barleyMid,
  lavender: lavenderGeo, sunflower: sunflowerGeo, corn: cornGeo, pumpkin: pumpkinGeo,
};

const geoCache = new Map();
/**
 * The shared NEAR clump geometry of a crop (built once, unit height).
 *
 * `height` matters: the shader multiplies y by CROPS[crop].height and leaves x and z alone, so any
 * feature that must look the same in all three axes - a sunflower head, a corn cob - is built with
 * its y divided by the height.
 */
export function cropGeometry(crop, height) {
  const h = height || 1;
  const key = crop + '@' + h;
  let g = geoCache.get(key);
  if (!g) {
    const b = GEO_BUILDERS[crop] || wheatGeo;
    g = b(h);
    g.userData.band = 'near';
    geoCache.set(key, g);
  }
  return g;
}

/** The MID band clump: the same silhouette with a 2-quad ear. 18 triangles for the cereals. */
export function cropGeometryMid(crop, height) {
  const h = height || 1;
  const key = 'mid:' + crop + '@' + h;
  let g = geoCache.get(key);
  if (!g) {
    const b = MID_BUILDERS[crop] || wheatMid;
    g = b(h);
    g.userData.band = 'mid';
    geoCache.set(key, g);
  }
  return g;
}

/**
 * The cheap distance LOD: ONE trapezoid (2 triangles) with the same silhouette as the near
 * clump - narrow at the ground, as wide as the clump at the top - which the vertex shader
 * billboards towards the camera and paints with the crop's own dark-base / bright-head ramp.
 * A billboard can never turn edge-on, so the far field keeps its shape at any angle.
 */
export function farGeometry(crop, def) {
  const key = 'far:' + crop;
  let g = geoCache.get(key);
  if (g) return g;
  const b = new GB();
  /* ROUND 12 (W3) - THE PUMPKIN BILLBOARD IS A VINE SPREAD, NOT ONE FRUIT. 1613 clumps over 2300 m2
     is 0.7 per square metre, so at a 0.72 m wide trapezoid the far band covered 28 % of the patch
     and the other 72 % of that rectangle was land's terrain: the round-12 aerial measured the box at
     lum 48-53 against the row's 60 floor, and hiding every `crops:pumpkin:*` mesh took it to 33.5.
     A pumpkin patch spreads - the vine runs a metre each way from the fruit - so 1.45 m of silhouette
     per clump is honest and takes the coverage to 56 %. */
  /* ROUND 14 (R7) - THE LAVENDER BILLBOARD IS WIDER. At 60 m above the field centre
     (`cam(-93,60,-38,0,-0.95)`, `boxField(440,260,420,240)`, inFieldPct 88.7) the box read hue 7.0
     sat 0.47 warm: the field IS its floor, not its spikes, because 0.42 m trapezoids at 1.57
     clumps/m2 leave soil between every one. 0.62 m takes coverage from ~56 % to ~78 % of the rect
     so the violet wins the mean (R7 asks hue 265-295 at 60 m). */
  const wide = crop === 'sunflower' ? 0.56 : (crop === 'pumpkin' ? 1.45
    : (crop === 'corn' ? 0.50 : (crop === 'lavender' ? 0.62 : 0.52)));
  const w = wide * 0.5, wb = 0.09;
  const c = [1, 1, 1];
  const p0 = b.v(-wb, 0, 0, c, 0), p1 = b.v(wb, 0, 0, c, 0);
  const p2 = b.v(w, 1, 0, c, 0), p3 = b.v(-w, 1, 0, c, 0);
  b.quad(p0, p1, p2, p3);
  g = b.build();
  g.userData.band = 'far';
  geoCache.set(key, g);
  return g;
}

/** Triangles in one of the three shapes - for the notes and for Crops.chunkStats(). */
export function triCount(geo) {
  return geo && geo.index ? geo.index.count / 3 : 0;
}