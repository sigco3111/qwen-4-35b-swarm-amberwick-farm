// chunks.js - owner: crops
// ROUND 4 (DESIGN 22.5, c42): the frame must not depend on geometry the frustum cannot cull.
//
// Round 3 drew one InstancedMesh per field with `frustumCulled = false` and let the vertex shader
// throw away the clumps that belonged to the other distance band. The result was 1 037 400
// triangles submitted every frame - measured at 1 225 196 with the camera pitched up at the SKY -
// and three agents measured 30 fps under load.
//
// Now every field is cut into CHUNKS on the grid in LOD (shader.js): 14 m cells over the field
// rect, and the clumps are SORTED into chunk order at plant time (fields.js), so a chunk is one
// contiguous slice of the field's typed arrays. Each chunk gets:
//
//   a NEAR mesh  - the dense grain-spike clump, drawn while the chunk centre is inside LOD.near
//   a MID mesh   - the same silhouette with a 2-quad ear, out to LOD.mid
//   nothing      - beyond LOD.mid the field's own one-mesh billboard band draws it (2 tris/clump)
//
// Both chunk meshes carry a real bounding sphere, so three.js frustum-culls them and
// `renderer.info.render.triangles` finally follows the camera. The band change has LOD.hyst
// metres of stickiness, so walking through a field cannot thrash it.
//
// The instance attributes of a chunk are SUBARRAY VIEWS of the field's master arrays, so a cut
// writes the master array once and the chunk sees it; marking a chunk dirty is one
// `addUpdateRange` on that chunk's attribute (see fields.js markCut / markAll).

import * as THREE from 'three';
import { LOD, syncLod, makeCropMaterial } from './shader.js';
import { cropGeometry, cropGeometryMid, farGeometry, triCount } from './meshes.js';
import { tuftGeometry, tuftTexture, stubbleTexture, MULCH_LIN, cardWidth } from './tuft.js';
import { fields } from './fields.js';
import { pal } from './deps.js';

const matCache = new Map();

/* ROUND 9 (b136) - barley's table is 21 % lighter in value than wheat's and rendered as a cream
   slab from the air. The shift lives in meshes.js PAL() and tuft.js tones(); the far billboard
   reads the table directly, so it walks the same hexes here. A value shift, never a new hex. */
const VSHIFT = { barley: 0.82 };
function shiftHex(hex, crop) {
  const k = VSHIFT[crop];
  if (!k || typeof hex !== `string` || hex.charAt(0) !== `#` || hex.length !== 7) return hex;
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  const h = (v) => v.toString(16).padStart(2, `0`);
  return `#` + h(f((n >> 16) & 255)) + h(f((n >> 8) & 255)) + h(f(n & 255));
}

// ROUND 8 (DESIGN 26.4, c82) - THE NEAR TUFT. Inside this radius a clump is two crossed alpha-
// tested quads carrying the painted tuft instead of the 208-triangle dense clump, and the dense
// clump is not drawn at all for that chunk.
// ROUND 9 (DESIGN 27.3 A, c91): 11 -> 12.5 m. The card grew from 0.95 m to 1.22 m wide (+28 % of
// the covered area) and this radius grew with it (+28 % again), which is the "raise the tuft count
// inside TUFT_R by up to 40 %" the brief asks for without touching `def.clumps` in core's data.js:
// the same clumps simply cover more ground each. A card is 4 triangles, so 12.5 m of card costs
// less than 2 m of the dense clump it replaces.
/* ROUND 12 (DESIGN 30.2) - THE CARD ONLY EXISTS WHERE IT READS AS A TUFT. 40 -> 10 m. Round 11 put
   a 1.47 m wide painted card everywhere inside 40 m, so the plant the player stands in at 1.3-1.7 m
   was a magnified painting (`shots/farm-093204-51950-01.png`) and the gaps between the clumps were
   near-black holes (the W1 box measured lumMinPx 4-24 against a floor of 45). Inside 10 m the card
   is now 0.575 m wide with six quads and a second clump, and beyond 10 m the DENSE round-7 clump is
   back - the geometry that already read well at 8-20 m in rounds 6-10. */
export const TUFT_R = 10;
export const TUFT_HYST = 2;
// which crops get cards. DESIGN 26.5: barley and lavender join the cereals; the sunflower keeps a
// modelled stem, corn keeps its arched leaves and the pumpkin stays modelled.
const TUFT_CROPS = { wheat: 1, barley: 1, lavender: 1 };

// Round 5 (b80): how much the TOP of the clump shears per clump, so a row of identical plants is
// not a comb. The sunflower is the one that showed it (every head at the same height and tilt);
// corn gets a little because its cobs and tassel repeat too. The cereals and the pumpkin stay 0 -
// a wheat head at a random height would read as a broken field, not as variation.
const HEAD_VAR = { sunflower: 1, corn: 0.45, wheat: 0, barley: 0, lavender: 0, pumpkin: 0 };

/* ROUND 10 (DESIGN 28.2 G5, DESIGN 28.3 "the air's identity"). From 60 m every field has to show
   its crop, and two of the six did not: measured at `DBG.cam(0,60,150,0,-0.4)` at noon, the
   sunflower box read hue 43.4 sat 0.838 (the same gold as the wheat - no identity at all) and the
   pumpkin box read hue 26.0 sat 0.609 lum 40.3 (chocolate). Row G5 wants the sunflower at hue
   60-110 sat >= 0.35 and the pumpkin at hue 40-70 sat <= 0.45 lum >= 60.
   Both are fixed the same way: walk the far tone and the field's own mulch toward the crop's
   FOLIAGE (`pal.leaf` / `pal.stalk`, both green in the table) by `fol`, and lift the value by
   `lift`. Every number below is a value shift and a mix of `CROPS[id].pal` entries - no new hex
   anywhere (DESIGN 27.5). The measured column is what the box read after the change. */
/* ROUND 11 (DESIGN 29 A8) - the noon aerial, measured box by box on the six projected field
   centres (`DBG.cam(0,60,150,0,-0.4)`, `DBG.setTime(0.5)`): wheat hue 40.8 sat 0.775 lum 125,
   barley hue 51.2 **sat 0.060** lum 133 (a grey slab), sunflower hue 55.1 sat 0.445 (under the 60
   the row asks for), corn hue 54.5 sat 0.838 (too gold), pumpkin hue 38.9 sat 0.396 **lum 58.2**
   (under the 60), lavender hue 217.1 sat 0.234 (a blue-grey slab - purple washed out by the cool
   noon fog). Two knobs therefore join `fol` and `lift`: `chroma`, which pulls the far tone away
   from its own luminance (the only move that raises a rendered saturation without touching the
   hue), and `dot`, the share of clumps whose billboard keeps the crop's own bloom colour instead of
   the foliage-walked one - the pumpkin's "orange dots on a straw-olive slab". */
const FAR_TUNE = {
  /* ROUND 12 (DESIGN 30.1 W3) - MEASURED AT `DBG.cam(30,60,150,0,-0.55)`, `setTime(0.5)`, one box
     per projected field centre, against the row's window:
       wheat      42.2 / 0.893 / 125.8   want hue 38-45 sat 0.50-0.70   -> SAT 0.19 OVER
       barley     41.2 / 0.387 / 113.6   want 40-48 / 0.35-0.55          -> in
       sunflower  60.8 / 0.697 / 109.6   want 45-60 / 0.45-0.70          -> hue 0.8 OVER
       corn       62.3 / 0.602 / 116.4   want 60-95 / 0.30-0.55          -> SAT 0.05 OVER
       pumpkin    28.8 / 0.467 /  50.6   want 35-55 / 0.30-0.45 lum>=60  -> BOTH UNDER
       lavender  269.7 / 0.207 /  92.8   want 260-290 / 0.25-0.50        -> SAT UNDER
     So two knobs join `fol`, `lift`, `chroma` and `dot`: **`des`**, which pulls the far tone toward
     its OWN luminance (the only move that lowers a rendered saturation without touching the hue -
     the same move `meshes.js` DES() and `floor.js` desat() make), and the pumpkin's sheet lift in
     `floor.js` COVER, because with 0.7 clumps per square metre that field IS its mulch. */
  //            fol  lift  chroma  des   dot   note
  wheat:     { fol: 0.06, lift: 1.00, chroma: 1.00, des: 0.34, dot: 0.00 },
  barley:    { fol: 0.06, lift: 0.98, chroma: 1.90, des: 0.00, dot: 0.00 },
  /* ROUND 13 (F3/F13) - `chroma` 5.60 -> 1.30 AND `lift` 1.70 -> 1.15. 5.60 was arithmetic, not a
     taste: `farHex` pulls the tone away from its own luminance and then CLAMPS to 0-255, and
     `pal.lavender.head` #926cb4 has luminance 121 with a blue that is 59 above it. 121 + 59*5.60
     asks for 450 and clamps to 255, while the red asks for 260 and clamps to 255 and the green is
     pulled DOWN to 47 - so the far billboard was the literal hex #ff2fff, pure magenta, and the
     60 m lavender field has been a magenta slab since round 11 for that one number. Crops filed
     this in round 12 ("bring chroma down to about 1.3"); it was never actioned. 1.30 keeps the
     head's own hue 271.7 and lands the far tone at sat ~0.50, inside DESIGN 32.2 F3's 0.35-0.55.
     The `lift` comes down with it: it existed to compensate for a tone the chroma had already
     washed out, and at 1.30 a 1.70 lift blows the blue channel back into the clamp. */
  /* ROUND 14 (R7): 60 m over the field centre read hue 7.0 (soil) against a 265-295 target, because
     the billboards covered only ~56 % of the rect. lift 1.15 -> 1.50 and chroma 1.30 -> 1.70 put
     the far violet above the soil's value and chroma so the mean of the box is the flower. */
  /* ROUND 15 (P7): `cool` 0.40 rad. See the `cool` block in `farHex` for the ablation and the
     arithmetic - the far billboard renders 46 degrees warmer than its albedo under the golden sun,
     so the albedo has to start 23 degrees cooler for the field to read violet from the air. */
  lavender:  { fol: 0.00, lift: 1.50, chroma: 1.70, des: 0.00, dot: 0.00, cool: 0.40 },
  /* ROUND 14 (R9): `fol` 0.58 walked the far tone 58 % of the way to `pal.leaf`, which from 45 m
     made the sunflower field OLIVE WITH DOTS (`shots/farm-125055-84871-04.png`). The identity of
     a sunflower field from the air is its GOLD DISCS, not its foliage: fol comes down to 0.20,
     chroma goes up to 1.35 (the bloom colour, not the leaf) and des to 0.08 so the grade does not
     take the gold back off. */
  /* ROUND 15 (P9) - `fol` 0.20 -> 0.05. Measured at 45 m over the field (`cam(119,26,36,0,-0.52)`,
     `boxField(340,250,600,250)`, inFieldPct 73.2): hue **55.7** sat 0.796 - the row asks for 40-55
     and 55.7 is olive, exactly the fault round 14 was meant to close. `fol` walks the far tone toward
     `pal.leaf`, and 20 % of the way to a green is enough to drag a 46.9 hue past 55. The identity of
     a sunflower field from the air is its GOLD DISCS, so the foliage walk goes to almost nothing and
     the chroma comes up instead: 1.35 -> 1.45 buys the saturation back without moving the hue. */
  sunflower: { fol: 0.05, lift: 1.10, chroma: 1.45, des: 0.08, dot: 0.00 },
  corn:      { fol: 0.97, lift: 1.04, chroma: 1.06, des: 0.30, dot: 0.00 },
  /* ROUND 12, third pass. The pumpkin's `chroma` came DOWN and its `lift` with it: `chroma` pulls a
     tone away from its own luminance in sRGB and then the hex is clamped to 0-255, and at chroma
     0.85 / lift 2.80 the green channel of a dark orange CLIPPED, which is why raising `fol` from
     0.70 to 0.80 moved the rendered hue DOWN (32.8 -> 28.4) instead of up. 0.55 of chroma on a
     1.35 lift does not clip, and the orange identity is carried by the `dot` share. */
  /* ROUND 14 (R9): `lift` 6.00 was a leftover from the round-12 clamp hunt (the comment above it
     still says 1.35) and `fol` 0.92 painted the far tone almost entirely leaf-green, so from 45 m
     the patch read as a near-black/olive slab with a few orange dots. The fruit is the identity:
     fol 0.30 (vine green only in the grooves), lift 1.55, chroma 1.05, des 0.16, and the bloom-dot
     share up to 0.22 so the ORANGE reads at 45 m instead of hiding in 6 % of the billboards. */
  pumpkin:   { fol: 0.30, lift: 1.55, chroma: 1.05, des: 0.16, dot: 0.22 },
};

/** `pal` walked toward the crop's own foliage, chroma-pulled, optionally desaturated and lifted, as
 *  an sRGB hex. Every number is a value shift and a mix of `CROPS[id].pal` entries - no new hex
 *  anywhere (DESIGN 27.5). */
function farHex(crop, key, tune) {
  const fol = tune.fol, lift = tune.lift, chroma = tune.chroma === undefined ? 1 : tune.chroma;
  const des = tune.des === undefined ? 0 : tune.des;
  const p = pal(crop);
  const hex = (h) => {
    const n = parseInt(String(h).slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = hex(p[key]);
  const b = hex(fol > 0.3 ? p.leaf : p.stalk);
  let c = [a[0] + (b[0] - a[0]) * fol, a[1] + (b[1] - a[1]) * fol, a[2] + (b[2] - a[2]) * fol];
  // chroma: pull away from the tone's own luminance. sRGB space, so it is a value shift of the
  // table's own hex and not a new colour.
  let l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  c = [l + (c[0] - l) * chroma, l + (c[1] - l) * chroma, l + (c[2] - l) * chroma];
  // des: the other direction, toward the luminance - the rendered saturation cap of row W3
  if (des > 0) {
    l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    c = [c[0] + (l - c[0]) * des, c[1] + (l - c[1]) * des, c[2] + (l - c[2]) * des];
  }
  /* ROUND 15 (P7) - `cool`, RADIANS OF HUE TOWARD BLUE, APPLIED TO THE CHROMA VECTOR ALONE.
     The ablation that named it (`cam(-93,26,-28,0,-0.52)`, `boxField(400,260,480,240)`, inField
     91.4): everything hue 321.1 sat 0.322; the floor hidden 323.8 sat 0.380; the floor AND the far
     billboards hidden 23.3 sat 0.513. So the floor is not the culprit and the billboards ARE the
     whole violet - and they render 46 degrees WARMER than the albedo they are built from, because
     the golden sun is (1.00, 0.63, 0.26) and its blue channel is a quarter of its red. No violet
     albedo survives that: to render at hue 280 the ALBEDO has to sit near 254, not at the table's
     275. `cool` rotates the tone's (r-l, b-l) chroma vector toward blue and leaves the luminance
     and the green alone, so it is a hue walk of a table entry (DESIGN 27.5) and not a new colour -
     and it is per crop, so the four warm crops pass nothing and are untouched. 0.40 rad = 23
     degrees, the value the arithmetic above asks for. */
  const cool = tune.cool || 0;
  if (cool > 0) {
    const l0 = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const dr = c[0] - l0, db = c[2] - l0;
    const R = Math.hypot(dr, db), ph = Math.atan2(db, dr) + cool;
    c = [l0 + R * Math.cos(ph), c[1], l0 + R * Math.sin(ph)];
  }
  /* ROUND 12 (W3) - THE LIFT HAPPENS IN LINEAR SPACE, AND THIS IS THE BUG THAT HAS KEPT THE
     PUMPKIN FIELD A SLAB SINCE ROUND 9. `lift` used to multiply the sRGB triple and THEN clamp to
     0-255. The pumpkin's mix at fol 0.85 is sRGB (95, 97, 51) - luminance 95 - so `lift` 2.80 asked
     for (266, 272, 143) and the clamp turned it into (255, 255, 143), a pale yellow-white: the
     value was thrown away, the hue was destroyed and the field rendered as whatever was left.
     Round 11's 3.40 was worse. Scaling the LINEAR triple instead brightens 2.8x without clipping
     (the same tone comes out (150, 153, 84), an olive with the hue intact) and only a tone that is
     genuinely over 1.0 linear can clip any more. */
  const s2l = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const l2s = (v) => { v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return v * 255; };
  /* ROUND 15 (P7) - A CLAMP THAT PRESERVES THE HUE. Both stages of this function used to clamp each
     channel on its own, and a per-channel clamp is a HUE CHANGE, not a brightness change: the
     lavender's far tone at chroma 1.70 / lift 1.50 came out (223, 112, 255) - the blue asked for
     450, clamped to 255, while the red asked for 260 and clamped to 223 after the lift - so the
     billboard was a pinker violet than the albedo it came from, and the 45 m field measured hue
     351.6 (`shots/farm-134643-59215-01.png`, a cotton-candy slab). Now each stage scales the whole
     triple down when the top channel overflows, which keeps the ratios - and the hue - exactly. */
  const clip = (arr) => {
    let m = 0;
    for (let i = 0; i < 3; i++) if (arr[i] > m) m = arr[i];
    if (m <= 255) return arr;
    const k = 255 / m;
    return [arr[0] * k, arr[1] * k, arr[2] * k];
  };
  const cc = clip(c);
  const lin = [s2l(cc[0]) * lift, s2l(cc[1]) * lift, s2l(cc[2]) * lift];
  const lm = Math.max(lin[0], lin[1], lin[2]);
  const lk = lm > 1 ? 1 / lm : 1;
  const f = (v) => Math.max(0, Math.min(255, Math.round(l2s(v * lk))));
  const h2 = (v) => v.toString(16).padStart(2, `0`);
  return `#` + h2(f(lin[0])) + h2(f(lin[1])) + h2(f(lin[2]));
}

/** ROUND 10 (G2) - the cut stubble tone of one crop. `pal.stalk` and `pal.head` mixed 62/38,
 *  pulled 34 % toward their own luminance (row G2 wants sat <= 0.50 after the grade's uSat) and
 *  walked 0.90 in value, so a cut patch is never the brightest thing in the frame. */
function stubHex(crop) {
  const p = pal(crop);
  const k = VSHIFT[crop] || 1;
  const hex = (h) => {
    const n = parseInt(String(h).slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = hex(p.stalk), b = hex(p.head);
  let c = [a[0] * 0.45 + b[0] * 0.55, a[1] * 0.45 + b[1] * 0.55, a[2] * 0.45 + b[2] * 0.55];
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  c = [c[0] + (l - c[0]) * 0.44, c[1] + (l - c[1]) * 0.44, c[2] + (l - c[2]) * 0.44];
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k * 0.90)));
  const h2 = (v) => v.toString(16).padStart(2, `0`);
  return `#` + h2(f(c[0])) + h2(f(c[1])) + h2(f(c[2]));
}

/* ROUND 13 (F3) - the emissive floor of a cool crop, as an '#rrggbb'. #3a2a12 (the warm crop
   emissive) has linear luminance 0.0262; `pal.stalkBase` is walked to that same luminance and then
   desaturated 0.55 toward its own luminance, so the glow keeps the crop's own hue and sits at the
   same brightness the warm crops get. Derived from the table by a value walk (DESIGN 27.5). */
const EMISSIVE_LIN = 0.0262;
function coolEmisHex(p) {
  const hex = (h) => {
    const n = parseInt(String(h).slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };
  const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const l2s = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  const c = hex(p.stalkBase || p.soil).map(s2l);
  const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const k = EMISSIVE_LIN / Math.max(1e-5, l);
  let o = [c[0] * k, c[1] * k, c[2] * k];
  const ol = 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
  o = [o[0] + (ol - o[0]) * 0.55, o[1] + (ol - o[1]) * 0.55, o[2] + (ol - o[2]) * 0.55];
  const f = (v) => Math.max(0, Math.min(255, Math.round(l2s(Math.min(1, v)) * 255)));
  const h2 = (v) => v.toString(16).padStart(2, '0');
  return '#' + h2(f(o[0])) + h2(f(o[1])) + h2(f(o[2]));
}

/** Two materials per crop (near+mid share one, the billboards have their own), one program. */
function cropMaterials(crop, def, field) {
  let m = matCache.get(crop);
  if (!m) {
    const h = (def && def.height) || 1.1;
    const hv = HEAD_VAR[crop] || 0;
    const tune = FAR_TUNE[crop] || { fol: 0.06, lift: 1.0 };
    const p = pal(crop);
    // the field's own rect and row axis, for the far-edge fade and the aerial swath stripes
    const rect = field ? [field.x0, field.z0, field.x1, field.z1] : [0, 0, 0, 0];
    const rowDir = (def && def.rowAxis === `z`) ? [0, 1] : [1, 0];
    /* ROUND 11 (A7/A8) - THE FAR EDGE WALKS INTO STRAW, NOT INTO BLACK. Round 10 set this to
       `pal.soil / 255 * 0.42` read as LINEAR, i.e. linear luminance ~0.02 - darker than the terrain
       beyond the fence - so the field ended every rectangle on a dark band: the G1 box's lumMinPx
       9.4 and the aerial's "hard gold wall against the fence". The edge tone is now the crop's own
       soil walked 55 % toward its `stalkBase` and scaled to the mulch sheet's own linear luminance
       (MULCH_LIN, tuft.js), so the boundary fades into the straw the floor is made of. */
    const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const sn = parseInt(String(p.soil).slice(1), 16);
    const tn = parseInt(String(p.stalkBase || p.soil).slice(1), 16);
    const e0 = [s2l(((sn >> 16) & 255) / 255), s2l(((sn >> 8) & 255) / 255), s2l((sn & 255) / 255)];
    const e1 = [s2l(((tn >> 16) & 255) / 255), s2l(((tn >> 8) & 255) / 255), s2l((tn & 255) / 255)];
    const em = [e0[0] + (e1[0] - e0[0]) * 0.55, e0[1] + (e1[1] - e0[1]) * 0.55, e0[2] + (e1[2] - e0[2]) * 0.55];
    const el = 0.2126 * em[0] + 0.7152 * em[1] + 0.0722 * em[2];
    const ek = (MULCH_LIN * 1.15) / Math.max(1e-5, el);
    const edge = [em[0] * ek, em[1] * ek, em[2] * ek];
    /* ROUND 13 (F3) - `warm`, how warm this crop's own head tone is. It scales the shader's
       per-clump hue rotation (shader.js VERT_BODY) so a VIOLET crop is not rotated into magenta:
       the rotation multiplies the red by up to 1.15 and the blue by 0.83, which is a 6-degree hue
       shift on a gold ear and 46 degrees on `pal.lavender.head` #926cb4. Measured from the head
       hex's sRGB channels as (r - b) / 255 mapped through clamp(x * 2 + 0.5, 0, 1): wheat 1.00,
       barley 1.00, sunflower 1.00, corn 0.87, pumpkin 1.00, LAVENDER 0.24. A value derived from
       the table, never a hand-written one. */
    const hn = parseInt(String(p.head).slice(1), 16);
    const warm = Math.max(0, Math.min(1,
      (((hn >> 16) & 255) - (hn & 255)) / 255 * 2 + 0.5));
    /* ROUND 13 (F3) - the emissive floor of a COOL crop. `warm` above is 0.24 for the lavender, so
       for it the warm #3a2a12 emissive is replaced by `pal.stalkBase` (#506047, hue 98.4) walked to
       the same linear luminance and desaturated 0.55 toward its own luminance - a dim grey-green
       under-violet glow instead of a warm brown film. A value walk of a table entry, no new hex.
       The four warm crops pass nothing and keep #3a2a12 exactly as round 12 had it. */
    const emis = warm < 0.5 ? coolEmisHex(p) : null;
    const common = {
      headVar: hv,
      warm,
      emis,
      stubble: new THREE.Color(stubHex(crop)),
      rect, rowDir, edge,
    };
    m = {
      near: makeCropMaterial(h, false, Object.assign({}, common)),
      // ROUND 8 (c82): the near-tuft card. alphaTest 0.5, no blending, depthWrite on - DESIGN 26.4.
      // The vertex colour of the card geometry is white, so the painted texture is the colour and
      // the shader tints, sheens and cut-mixes it exactly as it does the dense clump.
      // ROUND 10 (G2): `cut` is the stubble card - shader.js mixes it in by aCut.
      /* ROUND 12 (DESIGN 30.2): "per clump: yaw, scale 0.85-1.15, hue jitter +-4 degrees, and a
         lean of 0-6 degrees." Yaw is `aRot` and scale is `aScale` (fields.js already writes
         0.85-1.15). The lean and the per-clump height come from the shader's `uHeadVar` shear,
         which the cereals used to leave at 0 because a wheat head at a random height reads as a
         broken field - on a 0.575 m CARD it is the only thing that stops five identical stalks
         repeating. 0.35 is +-1.6 degrees of shear plus +-1.6 cm of height on top of the wind. */
      tuft: TUFT_CROPS[crop]
        ? makeCropMaterial(h, false, Object.assign({}, common, {
          map: tuftTexture(crop, h), alphaTest: 0.5, cut: stubbleTexture(crop, h), headVar: 0.35,
        }))
        : null,
      // ROUND 7 (b116): the billboard used to carry `def.color` (#e8c15a for wheat) - BRIGHTER than
      // the crop's own head hex - which is why the far boundary blew out to a white-yellow line.
      // It now carries the crop table's own head and headDark, and the vertex shader's distance
      // falloff takes it down to 52 % by 70 m.
      far: makeCropMaterial(h, true, Object.assign({}, common, {
        // ROUND 9 (b136): the same 0.82 value shift meshes.js and tuft.js apply to barley, or the
        // far band of a barley field stayed a white-cream slab from 45 m up (b135)
        dark: shiftHex(farHex(crop, `headDark`, tune), crop),
        head: shiftHex(farHex(crop, `head`, tune), crop),
        // ROUND 11 (A8): the bloom tone the `dot` share of billboards keep - the pumpkin's orange
        // fruit read from 60 m. Same palette entry, no lift, so the dot is the crop's own colour.
        bloom: shiftHex(farHex(crop, `head`, { fol: 0, lift: tune.lift, chroma: 1.1 }), crop),
        dotShare: tune.dot || 0,
        headVar: 0,
      })),
    };
    matCache.set(crop, m);
  }
  return m;
}

function stat(arr, size) { return new THREE.InstancedBufferAttribute(arr, size); }
function dyn(arr, size) {
  const a = new THREE.InstancedBufferAttribute(arr, size);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

/** The ten per-instance attributes of one chunk, as views into the field's master arrays. */
function chunkAttrs(f, i0, i1) {
  return {
    aOffset: stat(f.pos.subarray(i0 * 3, i1 * 3), 3),
    aRot: stat(f.rot.subarray(i0, i1), 1),
    aScale: stat(f.scl.subarray(i0, i1), 1),
    aPhase: stat(f.phase.subarray(i0, i1), 1),
    aTint: stat(f.tint.subarray(i0, i1), 1),
    aCut: dyn(f.cut.subarray(i0, i1), 1),
    aGrowth: dyn(f.growth.subarray(i0, i1), 1),
    aGolden: dyn(f.golden.subarray(i0, i1), 1),
  };
}

function instGeo(base, attrs, n, sphere) {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(base.index);
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('normal', base.attributes.normal);
  g.setAttribute('color', base.attributes.color);
  g.setAttribute('aRole', base.attributes.aRole);
  g.setAttribute('aOffset', attrs.aOffset);
  g.setAttribute('aRot', attrs.aRot);
  g.setAttribute('aScale', attrs.aScale);
  g.setAttribute('aPhase', attrs.aPhase);
  g.setAttribute('aTint', attrs.aTint);
  g.setAttribute('aCut', attrs.aCut);
  g.setAttribute('aGrowth', attrs.aGrowth);
  g.setAttribute('aGolden', attrs.aGolden);
  g.instanceCount = n;
  // a chunk's positions live in aOffset, so the bounding sphere has to be set by hand or three
  // would cull the mesh with the base geometry's own (unit sized) sphere and lose the field
  g.boundingSphere = sphere;
  return g;
}

/** The tuft card needs a `uv` attribute the plain clump geometries do not carry. */
function instGeoT(base, attrs, n, sphere) {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(base.index);
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('normal', base.attributes.normal);
  g.setAttribute('color', base.attributes.color);
  g.setAttribute('uv', base.attributes.uv);
  g.setAttribute('aRole', base.attributes.aRole);
  g.setAttribute('aOffset', attrs.aOffset);
  g.setAttribute('aRot', attrs.aRot);
  g.setAttribute('aScale', attrs.aScale);
  g.setAttribute('aPhase', attrs.aPhase);
  g.setAttribute('aTint', attrs.aTint);
  g.setAttribute('aCut', attrs.aCut);
  g.setAttribute('aGrowth', attrs.aGrowth);
  g.setAttribute('aGolden', attrs.aGolden);
  g.instanceCount = n;
  g.boundingSphere = sphere;
  return g;
}

function mkMesh(geo, mat, name) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = true;          // <- the whole point of this file
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.name = name;
  mesh.visible = false;
  return mesh;
}

/**
 * Build the near and mid meshes of every chunk of one field plus the field's far billboard mesh.
 * `f` must already be partitioned (fields.js `partition()`), i.e. carry chunkStart / nChunks.
 */
export function buildField(scene, f, crop, def) {
  const height = (def && def.height) || 1.1;
  const mats = cropMaterials(crop, def, f);
  const nearGeo = cropGeometry(crop, height);
  const midGeo = cropGeometryMid(crop, height);
  // ROUND 8: one tuft geometry per crop, shared by every chunk of it (4 triangles a clump).
  // ROUND 10 (G1): the card width follows the crop height at 1.34x, clamped to 1.62 m - wheat
  // 1.54 m, barley 1.62 m, lavender 1.14 m. Clumps are 0.6 m apart along a row, so a card now
  // overlaps its two neighbours on each side and the canopy closes at 1-6 m. The canvas is 352 x
  // 256 for a 1.54 x 1.15 m card, within 3 % of the aspect, so nothing on it is stretched.
  /* ROUND 11 (A8) - THE LAVENDER CARD IS NARROW ON PURPOSE. At 10 m the lavender field was one
     purple static band (`shots/farm-085402-6091-02.png`): a 1.14 m card on 0.75 m between rows
     covers the gap, so from 3 m to 30 m the eye got one continuous purple slab. The row gap is the
     identity - a real lavender field is spikes with bare soil between - so the lavender card is
     0.62 m wide: 0.13 m of mulch shows between two rows at every distance, which is 27 px at 3 m
     and 3 px at 30 m, i.e. ROWS. The cereals keep the wide overlapping card that closes the canopy
     (A7); only the row crop gets the gap. */
  /* ROUND 12 (DESIGN 30.2): the card width is NOT a free knob any more - the canvas is 256 x 512,
     so a card that is not `height * 0.5` metres wide stretches every painted stalk (round 9's
     lesson). `cardWidth()` in tuft.js is the one answer: 0.575 m for a 1.15 m wheat, 0.625 m for a
     1.25 m barley, 0.425 m for a 0.85 m lavender - and the narrow lavender card is exactly what
     leaves soil between the rows, which row W3 asks for. */
  const tuftGeo = mats.tuft ? tuftGeometry(1, cardWidth(height), height) : null;
  const tN = triCount(nearGeo), tM = triCount(midGeo);
  const tT = tuftGeo ? triCount(tuftGeo) : 0;
  const cs = LOD.chunk;
  const rad = cs * 0.75 + 2.0 + height * 0.7;
  const chunks = [];

  for (let ci = 0; ci < f.nChunks; ci++) {
    const i0 = f.chunkStart[ci], i1 = f.chunkStart[ci + 1];
    const n = i1 - i0;
    if (n <= 0) { chunks.push(null); continue; }
    const cellX = Math.floor((f.pos[i0 * 3]) / cs), cellZ = Math.floor((f.pos[i0 * 3 + 2]) / cs);
    const cx = (cellX + 0.5) * cs, cz = (cellZ + 0.5) * cs;
    const sphere = new THREE.Sphere(new THREE.Vector3(cx, height * 0.5, cz), rad);
    const attrs = chunkAttrs(f, i0, i1);
    const gN = instGeo(nearGeo, attrs, n, sphere);
    const gM = instGeo(midGeo, attrs, n, sphere);
    const meshN = mkMesh(gN, mats.near, 'crops:' + f.id + ':' + ci + ':near');
    const meshM = mkMesh(gM, mats.near, 'crops:' + f.id + ':' + ci + ':mid');
    scene.add(meshN); scene.add(meshM);
    // ROUND 8 (c82): the near-tuft card mesh. It is drawn INSTEAD OF meshN inside TUFT_R, so the
    // dense clump inside 11 m costs 4 triangles a clump instead of 208 - which is what keeps the
    // frame under the cap while the near field gets more detail, not less.
    let meshT = null, gT = null;
    if (tuftGeo) {
      gT = instGeoT(tuftGeo, attrs, n, sphere);
      meshT = mkMesh(gT, mats.tuft, 'crops:' + f.id + ':' + ci + ':tuft');
      scene.add(meshT);
    }
    chunks.push({
      i0, i1, n, cx, cz, band: 2, tN, tM, tT, meshN, meshM, meshT, geoN: gN, geoM: gM, geoT: gT, attrs,
    });
  }
  f.chunks = chunks;

  // ---- the far band: ONE mesh per field, every clump, two triangles each, frustum culled -----
  const farGeo = farGeometry(crop, def);
  const fSphere = new THREE.Sphere(
    new THREE.Vector3((f.x0 + f.x1) * 0.5, height * 0.5, (f.z0 + f.z1) * 0.5),
    Math.hypot(f.x1 - f.x0, f.z1 - f.z0) * 0.5 + 8);
  const fAttrs = {
    aOffset: stat(f.pos, 3), aRot: stat(f.rot, 1), aScale: stat(f.scl, 1),
    aPhase: stat(f.phase, 1), aTint: stat(f.tint, 1),
    aCut: dyn(f.cut, 1), aGrowth: dyn(f.growth, 1), aGolden: dyn(f.golden, 1),
  };
  const fg = instGeo(farGeo, fAttrs, f.total, fSphere);
  const farMesh = mkMesh(fg, mats.far, 'crops:' + f.id + ':far');
  farMesh.visible = true;
  scene.add(farMesh);
  f.farMesh = farMesh; f.farGeo = fg; f.farAttrs = fAttrs; f.farTris = triCount(farGeo);
  f.attr = fAttrs;                    // the far mesh's attributes are the whole-field ones
  return chunks;
}

/**
 * The band pass. Called once per frame from index.js with the camera position. Allocates nothing:
 * it only flips `mesh.visible` when a chunk changes band, and the change is sticky by
 * LOD.hyst metres so a player standing on a boundary cannot make it flicker.
 */
export function update(camX, camZ) {
  const nearR = LOD.near, midR = LOD.mid, hys = LOD.hyst;
  const tR = TUFT_R, tH = TUFT_HYST;
  for (let fi = 0; fi < fields.length; fi++) {
    const f = fields[fi];
    if (!f.planted || !f.chunks) continue;
    const ch = f.chunks;
    for (let ci = 0; ci < ch.length; ci++) {
      const c = ch[ci];
      if (!c) continue;
      const dx = c.cx - camX, dz = c.cz - camZ;
      const d = Math.sqrt(dx * dx + dz * dz);
      // ROUND 8 (c82): is this chunk inside the near-tuft radius? Sticky by TUFT_HYST metres so a
      // player standing on the boundary cannot make the whole field flicker between cards and
      // dense geometry. `tuft` is only ever true for a chunk that HAS a card mesh.
      const wasTuft = c.tuft === true;
      const tuft = c.meshT ? (d < tR || (wasTuft && d < tR + tH)) : false;
      let band;
      if (d < nearR) band = 0;
      else if (c.band === 0 && d < nearR + hys) band = 0;
      else if (d < midR) band = 1;
      else band = 2;
      if (band !== c.band || tuft !== wasTuft) {
        c.band = band;
        c.tuft = tuft;
        // the card REPLACES the dense clump inside TUFT_R; outside it the dense clump is back
        c.meshN.visible = band === 0 && !tuft;
        // ROUND 11 (A7): the card REPLACES the mid clump too, not just the dense one. With TUFT_R at
        // 40 m the mid mesh would otherwise draw a second, sparser silhouette on top of every card
        // between 14 and 40 m - twice the triangles and twice the gaps.
        c.meshM.visible = band === 1 && !tuft;
        if (c.meshT) c.meshT.visible = tuft;
      }
    }
  }
}

/** Everything the orchestrator asked to be able to read back (c42, housekeeping). */
export function stats() {
  const out = {
    chunk: LOD.chunk, near: LOD.near, mid: LOD.mid, hyst: LOD.hyst, cap: 1300000,
    chunks: 0, meshes: 0,
    bands: {
      near: { chunks: 0, clumps: 0, tris: 0 },
      mid: { chunks: 0, clumps: 0, tris: 0 },
      far: { chunks: 0, clumps: 0, tris: 0 },
    },
    submitted: 0,
    fields: [],
  };
  for (let fi = 0; fi < fields.length; fi++) {
    const f = fields[fi];
    if (!f.planted || !f.chunks) continue;
    const rec = { id: f.id, crop: f.crop, clumps: f.total, chunks: f.chunks.length,
      near: 0, mid: 0, far: 0, tris: 0 };
    for (let ci = 0; ci < f.chunks.length; ci++) {
      const c = f.chunks[ci];
      if (!c) continue;
      out.chunks++; out.meshes += 2;
      if (c.band === 0) {
        // ROUND 8: a chunk inside TUFT_R submits the CARD (4 tris a clump), not the dense clump
        const t = c.tuft ? (c.tT || 0) : c.tN;
        out.bands.near.chunks++; out.bands.near.clumps += c.n; out.bands.near.tris += c.n * t;
        rec.near++;
      } else if (c.band === 1) {
        // ROUND 11: a chunk inside TUFT_R draws the card, not the mid clump (chunks.js update())
        out.bands.mid.chunks++; out.bands.mid.clumps += c.n;
        out.bands.mid.tris += c.tuft ? 0 : c.n * c.tM;
        rec.mid++;
      } else {
        out.bands.far.chunks++; out.bands.far.clumps += c.n;
        rec.far++;
      }
      rec.tris += c.n * (c.band === 0 ? (c.tuft ? (c.tT || 0) : c.tN)
        : c.band === 1 ? (c.tuft ? (c.tT || 0) : c.tM) : 0);
    }
    // the field's own billboard band submits every clump (two triangles each) and the shader
    // throws away the ones whose chunk is inside LOD.mid, so the SUBMITTED number is the whole
    // field and the DRAWN number is what is left. Both are worth being able to read.
    const fTris = f.total * (f.farTris || 2);
    out.bands.far.tris += fTris;
    out.submitted += rec.tris + fTris;
    out.fields.push(rec);
  }
  out.bands.total = out.bands.near.tris + out.bands.mid.tris + out.bands.far.tris;
  return out;
}

/** Drop every mesh of one field (a re-plant, or a field that is no longer open). */
export function disposeField(scene, f) {
  if (!f) return;
  const kill = (m) => { if (m) { scene.remove(m); m.geometry.dispose(); } };
  if (f.chunks) {
    for (let ci = 0; ci < f.chunks.length; ci++) {
      const c = f.chunks[ci];
      if (!c) continue;
      kill(c.meshN); kill(c.meshM); kill(c.meshT);
    }
  }
  if (f.farMesh) { scene.remove(f.farMesh); f.farMesh.geometry.dispose(); f.farMesh = null; }
  f.chunks = null;
}

export function setLod(near, mid) {
  LOD.near = near; LOD.mid = mid;
  syncLod();
}