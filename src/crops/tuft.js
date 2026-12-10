// tuft.js - owner: crops
// ROUND 8 (DESIGN 26.4, c82) - THE NEAR FIELD CHANGES METHOD, NOT NUMBERS.
//
// Five rounds of moving quads failed because the fault was never the quad. Two measurements name
// the real causes (full numbers in rounds/r8/crops.report.md):
//
//   1. The FLOOR SHEET sat 0.45 m above a terrain that matches World.groundAt to the millimetre
//      (raycast against the terrain mesh at eight points: difference 0.000). At eye level a 2 m
//      sheet cell seen from 30 cm above it projects as a long thin sliver, and the whole lower
//      third of the frame was those slivers plus the dark terrain showing where the sheet dipped
//      under the mesh. Hiding `crops:home:floor` alone takes the bright low-saturation pixels in
//      the near field from 14.75 % to 0.19 %.
//   2. The crop fragment let a sun-facing quad reach ~3.5 linear, and three r187 ACESFilmicTone-
//      Mapping runs its output matrix over that: a saturated gold at that level comes out as
//      rgb(250,240,215) - a cream card. Nothing in crops was white; the tonemap was.
//
// So within 11 m of the camera a clump is TWO CROSSED ALPHA-TESTED QUADS carrying a tuft this file
// PAINTS on a canvas at boot - 128x256 for a cereal, no external images, and not one hex that is
// not walked off `CROPS[id].pal` (DESIGN 26.10). Beyond that the round-7 geometry stays exactly
// as it was, because at 14-45 m it already reads well.
//
// Two things live here: the tuft card texture and the straw litter atlas. Both are drawn once per
// crop and shared by every chunk of that crop.

import * as THREE from 'three';
import { pal } from './deps.js';

// ------------------------------------------------------------------ colour helpers (sRGB space)
// The canvas is sRGB and the texture is flagged SRGBColorSpace, so three converts on sample. That
// means every tone below is the table own hex walked by VALUE only - exactly DESIGN 26.10 rule.
function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function css(c, a) {
  const f = (v) => Math.max(0, Math.min(255, Math.round(v)));
  if (a === undefined) return `rgb(${f(c[0])},${f(c[1])},${f(c[2])})`;
  return `rgba(${f(c[0])},${f(c[1])},${f(c[2])},${a})`;
}
/** Multiply a tone by `k` in sRGB - the value step the whole file is built from. */
function vs(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }
/** Mix two sRGB tones. */
function mx(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
/** The luminance of an sRGB triple (0-255 in, 0-255 out) - the same Rec.709 weighting DBG.box uses. */
function slum(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
function s2l(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
function l2s(v) { v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return v * 255; }
/** A linear triple's luminance. */
function llum(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
/**
 * Walk an sRGB tone to a TARGET LINEAR luminance, keeping its hue. This is how the straw litter is
 * tied to the mulch it lies on: the litter is painted on an sRGB canvas while the mulch is a linear
 * vertex colour, so the only honest way to say "the litter sits within 25 % of the mulch's value"
 * (DESIGN 27.3 A, b137) is to convert one into the other.
 */
function toLinLum(c, target) {
  const l = llum([s2l(c[0]), s2l(c[1]), s2l(c[2])]);
  if (l <= 1e-5) return c;
  const k = target / l;
  return [l2s(s2l(c[0]) * k), l2s(s2l(c[1]) * k), l2s(s2l(c[2]) * k)];
}

/** Pull an sRGB tone `k` of the way toward its OWN luminance. Hue is kept, chroma is not - the
 *  move that takes a rendered saturation off the grade's uSat without touching the hue. Module
 *  level because both the tuft card and the cut stubble (round 10, G2) need it. */
function des(c, k) {
  const q = k === undefined ? 0.30 : k;
  const l = slum(c);
  return [c[0] + (l - c[0]) * q, c[1] + (l - c[1]) * q, c[2] + (l - c[2]) * q];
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

/* ROUND 9 (b136) - BARLEY IS PALER THAN WHEAT, NOT WHITE. PROMPT 4 asks for "barley paler with
   whiskers"; its table head #e6cf92 is 21 % lighter in value than wheat's #d9a63f and its headLit
   #f6e8bc is 92 % of white, so at 2 m the whole field rendered as a cream mop-head
   (shots/farm-072245-19785-06.png). Every tone of a shifted crop is walked DOWN in value - a value
   shift of the table's own hexes, which DESIGN 27.5 allows, never a new one. */
const VSHIFT = { barley: 0.82 };
/* ROUND 13 (F3) - how much of the ear's own chroma survives `des()`. 1.00 for a warm crop, 0.30
   for the lavender: see the ear block below for the measurement behind it. */
const CHROMA = { lavender: 0.10 };

/** The seven table tones of one crop as sRGB triples. */
function tones(crop) {
  const p = pal(crop);
  const k = VSHIFT[crop] || 1;
  return {
    head: vs(rgb(p.head), k), headLit: vs(rgb(p.headLit), k), headDark: vs(rgb(p.headDark), k),
    stalk: vs(rgb(p.stalk), k), stalkBase: vs(rgb(p.stalkBase), k),
    leaf: vs(rgb(p.leaf), k), soil: vs(rgb(p.soil), k),
  };
}

// ------------------------------------------------------------- the tuft card texture (128 x 256)
// DESIGN 26.4, item by item:
//   * 7-9 stalks fanning from a common base, 2-3 px at the base tapering to 1 px;
//   * a three-step ramp base -> mid -> top;
//   * 3-5 curved leaf blades in the mid tone;
//   * the head: a 10-14 px spike of overlapping kernel ovals, a crevice line, lit kernels on the
//     sun-facing side, 2-3 awn hairs;
//   * THREE VALUE STEPS BAKED IN - left third lit, middle base, right third shaded;
//   * a hard alpha edge.
// The ramp the design names (#6d5a26 -> #b9903a -> #e3bc55) IS the table own walk for wheat:
// stalkBase #5a4318 -> stalk #c08f38 -> head #d9a63f. The texture therefore reads the table and
// the numbers agree without a hex being invented here.
//
// **ROUND 9 (DESIGN 27.3 A, c91) - THE CANVAS IS SQUARE AND THE CARD IS WIDE.** Round 8 painted a
// 128 x 256 canvas onto a 0.95 x 1.15 m card, which stretched every horizontal detail 1.65x: a
// "2 px" stalk was 0.014 m of card, four times a real wheat stem, and the whole fan read as fat
// pale lines with a pompom on top (shots/farm-072151-18861-01.png). A 256 x 256 canvas on a
// 1.22 x 1.15 m card is 206 px/m across and 223 px/m up - within 8 % - so a 2 px blade is 0.010 m
// and the plant is the plant.
//
// The card is 1.22 m wide against 0.55 m between clumps along a row, so a card overlaps its two
// neighbours on each side and the canopy closes (DESIGN 27.2 P1). The bottom 0.34 m of the card is
// a dense basal MAT of straw and leaf litter across the FULL width: that is the surface the eye
// meets in the lower half of a 3 m frame, and it is what stops the floor showing between the
// stalks.
/* ROUND 10 (DESIGN 28.2 G1, DESIGN 28.3 "the wheat"). Three measured faults, one card.
   The orchestrator's probe at `#all`, `DBG.tp(60,30,3.14)` + `DBG.box(100,380,600,260)` read
   hue 39.1 sat 0.671 lum 148.4 **lumMaxPx 224.1 lumMinPx 10.3** (shots/farm-075737-57474-01.png).
   The mean is gold and the READ is cream straw on light mud, because the two ends of the card are
   both outside the window: the brightest pixel is 224 (the ACES shoulder turns a sun-struck kernel
   into cream) and the darkest is 10 (a gap between two cards shows the terrain, not the mulch).
   So the card changes in three ways, and every one of them is a VALUE walk of `CROPS[id].pal`:
     (a) the ramp gets a FLOOR. The root used to be `soil*1.34` mixed 86 % with `stalkBase` -
         linear luminance 0.060 - which under an 11 degree sun renders at lum 10-30. It is now a
         lifted olive-brown that renders in the 50-85 band DESIGN 28.3 names for the base;
     (b) the ear gets a CEILING. Round 9 painted the sun-side kernels `mx(head, headLit, 0.42)`,
         0.42 of the way to a tone that is 92 % of white, and the shader then added a rim, a fill
         and a warm top light on top of it. The lit stop is 0.22 now and the tip kernel is the
         body tone, so nothing on the card can reach the shoulder;
     (c) the canopy CLOSES. 7 stalks over 0.55 m of a 1.22 m card left 55 % of the card's width
         transparent above the mat, so every gap was a sight line to the ground. The card is
         1.54 m wide now (chunks.js), the fan runs 1.25 m of it, there are 16 stalks in two depth
         layers and the basal mat is 0.41 m of straw across the FULL width. */
/* ROUND 12 (DESIGN 30.2) - THE CARD IS 0.58 m WIDE, NOT 1.54 m. Round 11 painted a 1.54 x 1.15 m
   two-quad card and replaced the dense clump out to 40 m, so at 1.5 m the player stood inside a
   MAGNIFIED PAINTING (`shots/farm-093204-51950-01.png`: pale cream torn ribbons, sawtooth edges,
   near-black holes between the clumps). The canvas is now 256 x 512 for a card whose width is
   HALF its world height - 0.575 m for a 1.15 m wheat, 0.625 m for a 1.25 m barley, 0.425 m for a
   0.85 m lavender - so the pixel is SQUARE (445 px/m) and nothing on it is stretched, which is
   round 9's lesson. Every size below is written in METRES and converted with `pm`, so the brief's
   numbers (0.10-0.14 m ear, 0.22-0.30 m tall) are the numbers on the canvas. */
/* 288 x 512, not 256 x 512. DESIGN 30.2 names 256 x 512 and also names the escape hatch - "if the
   floor still shows through as black holes, add clumps or widen the quads" - and the first measured
   frame of the new card (`shots/farm-094341-65171-03.png`) needed it: 2.42 clumps per square metre
   with 27 % opaque 0.575 m quads left the W1 box at lumMinPx 9-24, the terrain showing between the
   clumps. 288 keeps the pixel square at `height * TW/TH` metres wide, which lands the card on
   0.647 m for a 1.15 m wheat and 0.703 m for a 1.25 m barley - DESIGN 30.2's own 0.62 / 0.70. */
const TW = 288, TH = 512;
const CX = TW * 0.5;                     // the middle of the card
/** The card is TW x TH px for a world card of `height` metres, so a metre is `TH / height` px on
 *  BOTH axes (width = height * TW/TH by construction). */
function pmOf(height) { return TH / Math.max(0.2, height || 1.15); }
/** The card width in metres for one crop height: half the height, i.e. the 256 x 512 aspect. */
export function cardWidth(height) { return Math.max(0.30, (height || 1.15) * (TW / TH)); }

/** The linear luminance the field floor sits at (floor.js lifts `pal.soil` to it). Exported so the
 *  straw litter painted below can be walked to sit ON the mulch within 25 % of its value - DESIGN
 *  27.3 A and b137. floor.js imports this; tuft.js never imports floor.js.
 *  ROUND 12 (DESIGN 30.2 W2/W3) - ONE NUMBER FOR THE SHEET AND THE LITTER ON IT, AND IT IS THE
 *  NUMBER THAT DECIDES THE RENDERED FLOOR. Round 11 had TWO: `MULCH_LIN` 0.046 for the litter and
 *  the straw atlas, and a sheet whose own four tones were mixed to a linear luminance of ~0.243 -
 *  5.3x brighter. That is the whole of the "grey-lilac cracked slab with black radiating spikes":
 *  the slab was the sheet and the spikes were the litter, painted seven times too dark on top of it
 *  (proved by ablation - `shots/farm-093726-59336-06.png`, `crops:home:floor` hidden, takes the
 *  slab AND every dark dash out of the frame at once). Both now read this one constant, and 0.095
 *  is the value that puts a horizontal soil sheet at golden hour inside row W3's lum 45-85. */
export const MULCH_LIN = 0.125;
/** ROUND 10 (G2), ROUND 12: the linear luminance the CUT straw mulch sits at - brighter than the
 *  sheet it lies on (a mown patch has to read as mown) and darker than a ripe ear. DESIGN 30.3 puts
 *  the cut floor at lum 55-95 against the standing floor's 45-85, so this is 1.4x MULCH_LIN. */
export const STUB_LIN = 0.175;

function tuftCanvas(crop, height) {
  const t = tones(crop);
  /* ROUND 14 (R7): declared at the top because the basal-litter mat below reads it, and a `const`
     in the middle of the function is a temporal dead zone for anything above it (this cost one
     run: "Cannot access 'lav' before initialization"). */
  const lav = crop === `lavender`;
  const cv = document.createElement(`canvas`);
  cv.width = TW; cv.height = TH;
  const g = cv.getContext(`2d`);
  const rnd = mulberry(crop.length * 7919 + 13);
  g.clearRect(0, 0, TW, TH);
  // pixels per metre. The card is TW x TH px for a world card of `height` metres and
  // `height * TW/TH` metres wide, so this is the same number on both axes and nothing is stretched.
  const pm = pmOf(height);

  /* ---- ROUND 12 (DESIGN 30.2) - THE RAMP IS A FRACTION OF THE EAR'S OWN VALUE, IN LINEAR SPACE.
     DESIGN 30.2 names it: "a dark base ramp at 40-45 % of the ear's value, a mid stalk, and a
     compact ear". The percentage is read in LINEAR luminance, because that is the space the dense
     clump's vertex colours live in (meshes.js) and the only one where "45 % of the ear" is the same
     sentence for both the card and the geometry. Wheat's ear #d9a63f is linear luminance 0.424, so
     the base is walked to 0.178 - an sRGB triple of about (117, 96, 47), which is a lit olive-brown
     and not the round-11 root (sRGB luminance 86, rendered at lum 19-27 in the y 440-500 strip).
     Every tone is `CROPS[id].pal` walked by value - no hex is invented here (DESIGN 27.5). */
  const earLin = llum([s2l(t.head[0]), s2l(t.head[1]), s2l(t.head[2])]);
  const atFrac = (c, f) => toLinLum(des(mx(c, t.head, 0.22), 0.22), earLin * f);
  const cRoot = atFrac(t.stalkBase, 0.42);      // the dark base ramp, 42 % of the ear
  const cLow = atFrac(mx(t.stalkBase, t.leaf, 0.40), 0.56);
  const cMid = atFrac(mx(t.stalk, t.leaf, 0.26), 0.74);
  const cTop = atFrac(t.stalk, 0.90);           // the shoulder of the stalk
  const cLeaf = des(mx(t.leaf, t.stalk, 0.26), 0.20);
  const cCre = t.headDark;
  // the three ear tones: `headLit` is reserved for the sun side of the top kernels (round 7, c71).
  // ROUND 12, second pass: the first draft ran headDark at 0.34 into the shade column and the whole
  // spike came out as one pale paddle (`shots/farm-094444-66232-01.png` - a lollipop on a stick).
  // The shade column is now headDark at 0.58 and the crevice sliver is opaque, so the three columns
  // of a spike are three values and the spike reads as grains.
  /* ROUND 13 (F3) - THE EAR KEEPS MORE OF ITS OWN CHROMA ON A COOL CROP. `des` exists to keep a
     rendered saturation under the grade's uSat, and it was tuned on gold ears. On the lavender the
     same 0.18-0.20 pull took a table head of sat 0.400 down to a rendered 0.271 against DESIGN
     32.2 F3's 0.35 floor. `CHROMA` scales the pull per crop: 1.00 for the four warm crops (their
     tones are bit-identical to round 12) and 0.30 for the lavender, whose headDark #66437c is the
     most saturated tone in its own table (sat 0.460) and is now folded into the body as well. */
  const chroma = CHROMA[crop] === undefined ? 1 : CHROMA[crop];
  /* ROUND 14 (R7) - A CHROMA GAIN FOR THE COOL CROP, IN sRGB. `des` pulls toward luminance and was
     tuned on gold ears; on lavender the rendered sat measured 0.343 against R7's 0.35 floor at
     `cam(-93,1.6,-73,1.57,-0.02)` + `box(300,400,600,250)`. The grade takes saturation off a cool
     albedo more than off a warm one, so the lavender ear tones get pushed 1.20x AWAY from their own
     luminance - a hue-preserving walk of `pal.head`/`headLit`/`headDark`, no new hex. */
  const satg = (c, k) => {
    const l = slum(c);
    return [l + (c[0] - l) * k, l + (c[1] - l) * k, l + (c[2] - l) * k];
  };
  /* ROUND 15 (P8) - THE EAR BAND HAS TO MEASURE hue 35-50, sat >= 0.50, lum <= 215, AND ROUND 14'S
     CARD MEASURED PALE CREAM. Two of the three tones walked toward `headLit`, the palest tone in
     every table, and `des()` then pulled 0.18-0.20 of the chroma back out - so the body was a light
     gold at low saturation, which under the fill and the rim renders cream. The body is `head`
     walked 30 % toward `headDark` now (a step darker than the table's own head), the lit stop is
     reserved for the top third, the shade is 66 % toward `headDark`, the desaturating pull is 0.10
     instead of 0.18, and a 1.14 chroma gain pushes what is left back away from the luminance - the
     same hue-preserving walk `meshes.js` CHR() makes on the sunflower petal, and the same reason:
     the grade takes about 0.3 of saturation off a warm albedo. */
  const gain = crop === `lavender` ? 1.15 : 1.14;
  const cLit = satg(des(mx(t.head, t.headLit, 0.10), 0.10 * chroma), gain);
  const cBod = satg(des(mx(t.head, t.headDark, 0.30), 0.10 * chroma), gain);
  const cShd = satg(des(mx(t.head, t.headDark, 0.66), 0.12 * chroma), gain);

  /* ---- THE BASAL LITTER (0.17 m of the card's height, across its full width). DESIGN 30.2 forbids
     the pompom and the broadside blade, not the dead leaves and straw at the foot of a real clump,
     and it is the one thing that closes the canopy at eye level: the first measurement of the new
     card (`shots/farm-094105-62658-01.png`) had five thin stalks over 0.46 m of a 0.575 m card and
     the lower half of the frame was BARE FLOOR - 2.42 clumps per square metre cannot cover the
     ground with 27 % opaque quads. The band is 0.17 m of a 1.15 m plant, i.e. the bottom sixth, so
     every stalk and every ear above it stays countable while the ground stops showing between the
     clumps. Tones are the base ramp walked by +-22 %, so it reads as litter and not as a slab. */
  /* ROUND 14 (R7): the basal litter mat closes the canopy for the cereals, but on lavender it is
     what put the fluff carpet on the floor - R7 asks for soil between the rows at 10 m. The
     lavender mat is half as tall, a third as many strokes and confined to the middle 62 % of the
     card, so the floor shows between the clumps. */
  const matH = Math.round(TH * 0.20);
  const matN = 340;
  const matX0 = 1;
  const matX1 = TW - 1;
  for (let i = 0; i < matN; i++) {
    const x = matX0 + rnd() * (matX1 - matX0);
    const y = TH - matH + rnd() * (matH - 1);
    const ang = (rnd() - 0.5) * 1.15 + (rnd() < 0.45 ? 3.14159 : 0);
    const len = pm * (0.035 + rnd() * 0.075);
    const w = pm * (0.005 + rnd() * 0.008);
    const f = (y - (TH - matH)) / matH;
    const base = mx(cRoot, cLow, 0.25 + f * 0.55);
    const k = 0.78 + rnd() * 0.44;
    const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len;
    const nx = -dy / len, ny = dx / len;
    const bend = (rnd() - 0.5) * 5;
    g.beginPath();
    g.moveTo(x - nx * w * 0.5, y - ny * w * 0.5);
    g.quadraticCurveTo(x + dx * 0.5 + nx * bend, y + dy * 0.5 + ny * bend, x + dx, y + dy);
    g.quadraticCurveTo(x + dx * 0.5 - nx * bend * 0.4, y + dy * 0.5 - ny * bend * 0.4,
      x + nx * w * 0.5, y + ny * w * 0.5);
    g.closePath();
    g.fillStyle = css(vs(base, k));
    g.fill();
  }

  /* ---- FIVE SEPARATE STALKS, each with its own ear at its own height and tilt. DESIGN 30.2:
     "4-6 separate stalks ... and a compact ear - an 8-11 grain spike 0.10-0.14 m wide and
     0.22-0.30 m tall - at a different height and tilt on every stalk. No pompom, no single
     broadside blade." The fan runs over 80 % of the card's width, i.e. 0.46 m of a 0.575 m card,
     so the ears (0.10-0.14 m) sit 0.09 m apart and just overlap: the canopy closes across the card
     and every stalk is still a separate stalk with a gap of sky or floor between its ear and its
     neighbour's. */
  /* ROUND 14 (R7) - LAVENDER IS SPIKES IN CLUMPS, NOT A FAN OF GRAIN EARS. `shots/farm-125232-
     86227-03.png` and my own `shots/farm-130421-99541-01.png` show pink-lilac cotton candy: the
     wheat ear painter (9-11 grain ovals 0.10-0.14 m wide) on a lavender stalk is a pompom, and
     six of them fanned over 80 % of the card close every gap so no soil shows. A lavender plant is
     a WOODY STEMMED CLUMP of narrow vertical spikes: 4 stalks, each carrying a 0.04-0.06 m wide,
     0.20-0.30 m tall column of small floret pairs, clustered in the middle half of the card so the
     floor shows between the clumps and between the rows at 10 m. */
  /* ROUND 15 (P8) - SEVEN STALKS IN FRONT, FOUR BEHIND. The row asks for a clump silhouette of
     5-9 thin stalks and `shots/farm-133106-36369-01.png` reads as "three crossed cards with one
     blob on each", because six stalks fanned over 0.46 m put an ear every 0.076 m and each of the
     three crossed quads carried twelve of them. Seven over the same fan is an ear every 0.066 m
     with a 0.030-0.042 m ear on it, so every stalk is a stalk, and the four behind at 0.86 of the
     value are the depth layer that keeps the canopy closed without adding a second row of ears. */
  const N_STALK = lav ? 4 : 7;
  const N_BACK = lav ? 3 : 4;
  /* ROUND 14 (R7), second pass: the first spike card narrowed the fan to 0.52 and thinned the basal
     mat, and the 1.6 m box went to hue 301.8 sat 0.188 - WORSE than round 13's 290.9/0.343, because
     at eye level the open card shows soil under every spike and soil+violation desaturates the mean
     toward magenta. The fan and the mat go back to the round-13 closing values; the SPIKE painting
     and the chroma gain stay, so the card is spikes on a closed base rather than cotton candy on a
     closed base. Soil between the rows at 10 m comes from the row pitch (0.478 m card on the field's
     own row spacing), not from punching holes in the near card. */
  const FAN = lav ? 0.80 : 0.80;
  const baseY = TH - 2;
  /** One lavender spike: a narrow column of floret pairs up a thin stem. `h`/`w` in metres. */
  function lavSpike(x, yTop, h, w, k) {
    const n = 7 + ((rnd() * 4) | 0);
    g.strokeStyle = css(vs(mx(t.stalkBase, t.stalk, 0.5), k));
    g.lineWidth = Math.max(1.2, pm * 0.006);
    g.beginPath();
    g.moveTo(x, yTop + h * 0.55);
    g.lineTo(x, yTop - h * 0.5);
    g.stroke();
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      const y = yTop - h * 0.5 + f * h * 0.62;
      const ww = w * (0.55 + 0.45 * Math.sin(f * 2.4)) * (1 - f * 0.35);
      for (let s = -1; s <= 1; s += 2) {
        g.beginPath();
        g.ellipse(x + s * ww * 0.30, y, ww * 0.34, h * 0.055, s * 0.5, 0, 6.2831853);
        g.fillStyle = css(vs(s < 0 ? cShd : (f > 0.55 ? cLit : cBod), k * (0.94 + rnd() * 0.12)));
        g.fill();
      }
    }
    // the tip floret, the lightest tone on the spike
    g.beginPath();
    g.ellipse(x, yTop - h * 0.52, w * 0.16, h * 0.05, 0, 0, 6.2831853);
    g.fillStyle = css(vs(cLit, k));
    g.fill();
  }
  /** One stalk: a tapered strip along a quadratic curve in ten value steps (base ramp -> mid ->
   *  shoulder), then one compact ear standing at its own height and tilt. `u` is -0.5..0.5 across
   *  the fan and `k` is a per-stalk value scalar (the back-ish stalks are a step darker). */
  function stalk(u, k) {
    const bx = CX + u * TW * FAN + (rnd() - 0.5) * pm * 0.03;
    const topY = TH * (0.035 + rnd() * 0.085) + Math.abs(u) * TH * 0.055;
    const topX = bx + u * TW * 0.11 + (rnd() - 0.5) * pm * 0.06;
    const bendX = bx + (topX - bx) * 0.45 + (rnd() - 0.5) * pm * 0.07;
    const bendY = baseY - (baseY - topY) * 0.60;
    const wB = pm * 0.020 * k, wT = pm * 0.009 * k;
    const steps = 10;
    for (let s = 1; s <= steps; s++) {
      const t0 = (s - 1) / steps, t1 = s / steps;
      const q = (tt) => {
        const a = (1 - tt) * (1 - tt), b = 2 * (1 - tt) * tt, c = tt * tt;
        return [a * bx + b * bendX + c * topX, a * baseY + b * bendY + c * topY];
      };
      const p0 = q(t0), p1 = q(t1);
      const w0 = wB + (wT - wB) * t0, w1 = wB + (wT - wB) * t1;
      g.beginPath();
      g.moveTo(p0[0] - w0 * 0.5, p0[1]);
      g.lineTo(p0[0] + w0 * 0.5, p0[1]);
      g.lineTo(p1[0] + w1 * 0.5, p1[1]);
      g.lineTo(p1[0] - w1 * 0.5, p1[1]);
      g.closePath();
      const c = t0 < 0.42 ? mx(cRoot, cLow, t0 / 0.42)
        : (t0 < 0.80 ? mx(cLow, cMid, (t0 - 0.42) / 0.38) : mx(cMid, cTop, (t0 - 0.80) / 0.20));
      g.fillStyle = css(vs(c, k));
      g.fill();
    }
    /* ---- THE EAR: a rachis in `headDark` ringed by 8-11 grain ovals in two offset rows, on a
       golden-angle-free tilt so no two stalks carry theirs the same way. `el` 0.22-0.30 m and `ew`
       0.10-0.14 m are DESIGN 30.2's numbers in metres. */
    /* ROUND 15 (P8) - THE EAR IS A WHEAT EAR, NOT A POPCORN BALL. `shots/farm-133106-36369-01.png`
       at 1-3 m shows 0.3-0.5 m rounded pale-cream blobs on thin wires. Two numbers caused it and
       both are in this one place: the spike was `pm * (0.22 + rnd()*0.08)` = 0.22-0.30 m LONG and
       `pm * (0.10 + rnd()*0.04)` = 0.10-0.14 m WIDE, i.e. a blob as wide as it was half as long,
       and nine to eleven 0.034-0.048 m ovals packed into it merged into one mass. A wheat ear is
       0.10-0.12 m long and 0.02-0.03 m across. It is 0.11-0.16 m long and 0.030-0.042 m wide now -
       the row's 0.10-0.18 m spike - carrying 10-14 florets in three columns with a dark rachis
       between them and three awns, on the 0.020 m stalk the row names. */
    /* ROUND 21 (B2) - THE EAR WAS A DOTTED LINE, AND THE REASON IS ARITHMETIC. Round 15 made the
       spike 0.11-0.16 m long and 0.030-0.042 m wide carrying 10-14 florets in THREE columns, which
       is a correct wheat ear at 1:1 and an unreadable one at 2 m: 0.13 m of ear at 2 m with a 70
       degree lens is 33 px, so ten florets in three columns are 3 px each and the eye reads a dotted
       line (DESIGN 38.0 row 5, "the ear is a dotted line"). A game ear at 1-3 m has to be bigger
       than a real one. It is now 0.17-0.22 m long and 0.052-0.068 m across - 44-56 px at 2 m - and
       it carries 9-12 kernel PAIRS, i.e. 18-24 kernels in TWO columns of 8-12 px, which is the
       brief's "8-12 kernel pairs". The awns are six, longer, and a step WARMER than the body. */
    const el = pm * (0.145 + rnd() * 0.040);
    const ew = pm * (0.046 + rnd() * 0.013);
    const tilt = (rnd() - 0.5) * 0.36;
    g.save();
    g.translate(topX, topY);
    g.rotate(tilt);
    if (lav) {
      /* ROUND 14 (R7): three narrow spike columns fanning off the stem top instead of one grain
         ear. 0.042-0.058 m wide against the wheat ear's 0.10-0.14 m: at 1.6 m that is the
         difference between a cotton-candy pompom and a lavender spike. */
      for (let q = -1; q <= 1; q++) {
        lavSpike(q * pm * 0.028, -el * 0.30 - (q === 0 ? pm * 0.06 : 0),
          el * (1.45 + rnd() * 0.55), pm * (0.042 + rnd() * 0.016), k * (q === 0 ? 1 : 0.86));
      }
      g.restore();
    } else {
    /* THE RACHIS, then 9-11 grains in THREE offset columns. Round 12's first draft put eight to
       eleven grains in TWO columns 0.074 x 0.044 m each, which at 1.5 m is a 91 px pale coin per
       grain - `shots/farm-094341-65171-03.png` reads as a string of beads, not as a spike. A wheat
       grain is longer than it is wide, so three columns of 0.038 x 0.055 m give the spike its
       0.10-0.14 m width with a dark rachis and a crevice line showing between every column. */
    g.strokeStyle = css(cCre);
    g.lineWidth = Math.max(1.4, ew * 0.10);
    g.beginPath();
    g.moveTo(0, el * 0.48);
    g.lineTo(0, -el * 0.54);
    g.stroke();
    /* ROUND 15 (P8): 10-14 florets, not 9-11, and each one NARROWER and LONGER than a grain - a
       wheat spikelet is longer than it is wide, and that is the whole difference between a spike and
       a bead. `kw` is 0.30 of the ear's width at the foot tapering to 0.17 at the tip and `kh` is
       0.15 of its length, so three columns of them read as three rows of grains round a rachis. */
    /* ROUND 21 (B2): TWO columns of 9-12 kernels, not three columns of 10-14. A pair straddling the
       rachis is the shape the eye knows as a wheat ear; three narrow columns merged into one mass at
       every distance but 1 m. Each kernel is 0.46 of the ear's width at the foot tapering to 0.30 at
       the tip, so the pair reads as two grains and the crevice between them stays a crevice. */
    const n = 9 + ((rnd() * 4) | 0);
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      for (let col = 0; col < 2; col++) {
        const sd = col === 0 ? -1 : 1;
        const ky = el * 0.44 - f * el * 1.00 - (col === 1 ? el * 0.05 : 0);
        const kw = ew * (0.46 - f * 0.16) * (0.90 + rnd() * 0.20);
        const kh = el * (0.135 - f * 0.030);
        /* ROUND 21 (B2), second pass. The first pass at 0.17-0.22 m with `cLit` on half the kernels
           read as a field of pale corn cobs (`farm-173131-6244-03.png`): the kernels were too big,
           too pale and too close, so they merged into one flat slab. Back to 0.145-0.185 m and
           0.046-0.059 m across, the LIT tone only on the upper outer kernel of the top third, and a
           dark crescent under EVERY kernel so the pairs separate at 1-3 m instead of blending. */
        const lit = col === 1 && f < 0.34;
        g.beginPath();
        g.ellipse(sd * ew * 0.235, ky, kw * 0.5, kh * 0.5, sd * 0.34, 0, 6.2831853);
        g.fillStyle = css(lit ? cLit : (f > 0.58 ? cShd : cBod));
        g.fill();
        // the shadow crescent under every kernel: what keeps 18 kernels from becoming one slab
        g.beginPath();
        g.ellipse(sd * ew * 0.235, ky + kh * 0.40, kw * 0.44, kh * 0.20, sd * 0.34, 0, 6.2831853);
        g.fillStyle = css(vs(cCre, 0.78));
        g.fill();
        // and the crevice down the middle of the pair
        if (col === 0) {
          g.beginPath();
          g.ellipse(0, ky + kh * 0.10, kw * 0.16, kh * 0.44, 0, 0, 6.2831853);
          g.fillStyle = css(vs(cCre, 0.70));
          g.fill();
        }
      }
    }
    // the tip grain: the BODY tone, the smallest on the spike (round 9 lightened it and it was the
    // first pixel of the field to cross the ACES shoulder)
    g.beginPath();
    g.ellipse(0, -el * 0.54, ew * 0.13, el * 0.075, 0, 0, 6.2831853);
    g.fillStyle = css(cBod);
    g.fill();
    /* ROUND 21 (B2) - SIX AWNS, and they are a step WARMER than the body, not a step paler. Round 7
       (c71) was right that a pale awn is a paper sliver, but "warmer gold" is not "paler": the awn
       is the kernel's own hue walked 12 % towards the lit tone and 8 % up in value, so at 1-3 m the
       spike carries a fringe of gold hair instead of a fringe of cream. They leave the shoulder of
       every pair, which is where an awned floret actually carries one. */
    const cAwn = mx(cBod, cLit, 0.34);
    for (let a2 = 0; a2 < 6; a2++) {
      const sd = a2 % 2 === 0 ? -1 : 1;
      const f = 0.16 + ((a2 / 2) | 0) * 0.26;
      g.strokeStyle = css(vs(cAwn, 1.06));
      g.lineWidth = Math.max(1, pm * 0.0028);
      g.beginPath();
      g.moveTo(sd * ew * 0.26, -el * f);
      g.quadraticCurveTo(sd * ew * 0.62, -el * (f + 0.30),
        sd * ew * 0.86, -el * (f + 0.62));
      g.stroke();
    }
    g.restore();
    }
    // two leaf sheaths out of the lower stalk, so the foot is a plant and not a stick
    for (let b = 0; b < 2; b++) {
      const side = (u < 0 ? 1 : -1) * (b ? 1 : -1);
      const y0 = baseY - pm * (0.04 + rnd() * 0.10);
      const len = pm * (0.10 + rnd() * 0.09);
      const rise = pm * (0.06 + rnd() * 0.09);
      g.beginPath();
      g.moveTo(bx, y0);
      g.quadraticCurveTo(bx + side * len * 0.6, y0 - rise * 0.7, bx + side * len, y0 - rise);
      g.quadraticCurveTo(bx + side * len * 0.45, y0 - rise * 0.25, bx + side * 1.5, y0 + 1.5);
      g.closePath();
      g.fillStyle = css(vs(cLeaf, 0.72 + rnd() * 0.30));
      g.fill();
    }
  }
  // the back stalk first at 0.86 of the value (it is the layer that closes the gaps), then the front
  for (let i = 0; i < N_BACK; i++) stalk((i / (N_BACK - 1)) - 0.5 + 0.10, 0.86);
  for (let i = 0; i < N_STALK; i++) stalk((i / (N_STALK - 1)) - 0.5, 1);

  /* ---- THREE VALUE STEPS BAKED IN. `source-atop` paints inside the drawn alpha only, so the hard
     edge and the gaps between the stalks survive it. ROUND 10: the lit lift is derived from the
     crop's own `headLit` instead of a written `rgba(255,240,206,...)`, and it came down from 7 % to
     5 % - a warm cream wash over the left third was part of the "cream straw" read. The shade drop
     is unchanged at 11 % and it is what keeps the right third of the card dark. */
  g.globalCompositeOperation = `source-atop`;
  g.fillStyle = css(vs(t.headLit, 1.02), 0.035);           // +3.5 % value on the lit third
  g.fillRect(0, 0, TW / 3, TH);
  g.fillStyle = css(vs(t.headDark, 0.22), 0.03);           // -3 % value on the shaded third
  g.fillRect(TW - TW / 3, 0, TW / 3, TH);
  g.globalCompositeOperation = `source-over`;

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const tuftCache = new Map();
/** The painted tuft card texture of one crop, built once. ROUND 12: `height` is the crop's world
 *  height in metres - the card is that tall - so the canvas can convert the brief's metre sizes
 *  (0.10-0.14 m ear, 0.22-0.30 m tall) into pixels at a square-pixel scale. */
export function tuftTexture(crop, height) {
  const key = crop + `@` + (height || 0);
  let t = tuftCache.get(key);
  if (!t) { t = tuftCanvas(crop, height); tuftCache.set(key, t); }
  return t;
}

// ------------------------------------------------- ROUND 10 (DESIGN 28.2 G2) - THE CUT STUBBLE
/* DESIGN 28.1 item 2: "Every cut clump leaves a radiating orange star on bare mud. It is the single
   ugliest object in the game and it is what the player stares at for the whole first hour."
   The star was the DENSE clump: `shader.js` scaled a cut clump to 25 % of its height and 175 % of
   its width, which turns three fanned stalks with an ear on each into a flat orange asterisk 27 cm
   wide (shots/farm-075048-49042-02.png). Two fixes, one here and one in the shader:
     * this canvas - 3 to 4 SHORT VERTICAL pale-gold strokes 8-14 cm up from the ground, a few flat
       fallen straws and a scatter of settled grain, on nothing else. It replaces the tuft card's
       whole silhouette when `aCut` is 1 (shader.js mixes the two maps by aCut), so the cut clump is
       a stubble and not a star at any distance inside the tuft radius;
     * the dense and mid clumps outside the radius collapse instead of splaying (shader.js cStub).
   Every tone is `pal` walked by VALUE: the strokes are desaturated and walked to STUB_LIN in LINEAR
   luminance (the same `toLinLum` the litter uses, so the stubble and the mulch it lies on are tied
   by one number), and the grain specks are walked to within 25 % of the mulch.

   ROUND 12 (DESIGN 30.3) - THE CANVAS IS THE TUFT CARD'S OWN 288 x 512, NOT 256 x 256. The stubble
   is sampled with the tuft card's UVs, so a 1:1 canvas on a 0.647 x 1.15 m card stretched every
   stroke 1.78x sideways. And the cut is now exactly what DESIGN 30.3 names and nothing else: a
   straw-mulch patch at STUB_LIN, TWO TO FOUR short pale-gold vertical strokes 0.10-0.16 m up, and
   settled grain as gold specks. Round 11's six to eight strokes were a workaround for a sheet that
   was five times darker than its own litter; with one luminance for both, three strokes read. */
const SBW = TW, SBH = TH;

function stubbleCanvas(crop, height) {
  const t = tones(crop);
  const cv = document.createElement(`canvas`);
  cv.width = SBW; cv.height = SBH;
  const g = cv.getContext(`2d`);
  g.clearRect(0, 0, SBW, SBH);
  const rnd = mulberry(crop.length * 15485863 + 29);
  const pm = pmOf(height);
  /* linear-desaturate an sRGB tone, then walk it to a target LINEAR luminance. STUB_LIN is 1.4x
     MULCH_LIN, so a cut patch is brighter than the sheet it stands on (DESIGN 30.3: straw mulch at
     lum 55-95 against the standing floor's 45-85) and darker than a ripe ear. */
  const walk = (c, target, ds) => toLinLum(des(c, ds === undefined ? 0.42 : ds), target);
  /* The stroke: pale gold. Round 11 mixed 30 % `pal.leaf` into it to fight a rendered hue of 31;
     that was compensation for a sheet whose litter was seven times too dark. With one luminance the
     leaf share comes down to 12 % and the head share to 78 %, which is the hue DESIGN 30.3 names
     (40-52) rather than the mulch's brown. */
  const cStem = [
    walk(mx(mx(t.stalk, t.head, 0.78), t.leaf, 0.12), STUB_LIN * 0.90),
    walk(mx(mx(t.stalk, t.head, 0.88), t.leaf, 0.12), STUB_LIN * 1.04),
    walk(mx(mx(t.stalk, t.headLit, 0.62), t.leaf, 0.12), STUB_LIN * 1.16),
  ];
  // the settled grain: gold, within 25 % of the mulch's own value (DESIGN 30.3)
  const cGrain = [
    toLinLum(mx(t.head, t.headLit, 0.18), MULCH_LIN * 1.18),
    toLinLum(mx(t.head, t.headDark, 0.22), MULCH_LIN * 0.86),
  ];
  /* THE STRAW MULCH the strokes stand on: a band 0.16 m up the card, across its full width, walked
     to STUB_LIN. Without it a cut clump was three strokes on a transparent card and the sheet
     showed between them - which is what made the round-11 cut floor read as concrete. */
  const mulchH = Math.round(pm * 0.16);
  for (let i = 0; i < 150; i++) {
    const x = 1 + rnd() * (SBW - 2);
    const y = SBH - mulchH + rnd() * (mulchH - 1);
    const ang = (rnd() - 0.5) * 0.9 + (rnd() < 0.5 ? 0 : 3.14159);
    const len = pm * (0.030 + rnd() * 0.055);
    const w = pm * (0.005 + rnd() * 0.007);
    const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len;
    const nx = -dy / len, ny = dx / len;
    const bend = (rnd() - 0.5) * 4;
    g.beginPath();
    g.moveTo(x - nx * w * 0.5, y - ny * w * 0.5);
    g.quadraticCurveTo(x + dx * 0.5 + nx * bend, y + dy * 0.5 + ny * bend, x + dx, y + dy);
    g.quadraticCurveTo(x + dx * 0.5 - nx * bend * 0.4, y + dy * 0.5 - ny * bend * 0.4,
      x + nx * w * 0.5, y + ny * w * 0.5);
    g.closePath();
    g.fillStyle = css(vs(cStem[(rnd() * 3) | 0], 0.80 + rnd() * 0.30));
    g.fill();
  }
  const baseY = SBH - 4;
  // 2-4 vertical strokes, 0.10-0.16 m up, each a slightly splayed taper
  const nS = 2 + ((rnd() * 3) | 0);
  for (let i = 0; i < nS; i++) {
    const x0 = SBW * 0.5 + (i - (nS - 1) * 0.5) * pm * 0.14 + (rnd() - 0.5) * pm * 0.05;
    const len = pm * (0.10 + rnd() * 0.06);
    const lean = (rnd() - 0.5) * 6;
    const w0 = pm * 0.016 + rnd() * pm * 0.006, w1 = pm * 0.008 + rnd() * pm * 0.004;
    const y1 = baseY - len;
    g.beginPath();
    g.moveTo(x0 - w0 * 0.5, baseY);
    g.lineTo(x0 + w0 * 0.5, baseY);
    g.lineTo(x0 + lean + w1 * 0.5, y1);
    g.lineTo(x0 + lean - w1 * 0.5, y1);
    g.closePath();
    g.fillStyle = css(cStem[i % 3]);
    g.fill();
    // the cut face: a darker cap on the top few px, the way a mown stem reads
    g.fillStyle = css(vs(cStem[0], 0.74));
    g.fillRect(x0 + lean - w1 * 0.5, y1, w1, pm * 0.008);
  }
  // a few straws lying flat on the mulch, so the patch is not four sticks on nothing
  for (let i = 0; i < 16; i++) {
    const x = 8 + rnd() * (SBW - 16), y = baseY - 2 - rnd() * pm * 0.06;
    const ang = (rnd() - 0.5) * 0.7 + (rnd() < 0.5 ? 0 : 3.14159);
    const len = pm * (0.04 + rnd() * 0.07), w = pm * 0.006;
    const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len * 0.35;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + dx, y + dy);
    g.lineTo(x + dx, y + dy + w);
    g.lineTo(x, y + w);
    g.closePath();
    g.fillStyle = css(cStem[(rnd() * 3) | 0], 0.9);
    g.fill();
  }
  // settled grain: gold specks within 25 % of the mulch's value
  for (let i = 0; i < 110; i++) {
    const x = rnd() * SBW, y = baseY - rnd() * pm * 0.11;
    const s = pm * (0.004 + rnd() * 0.006);
    g.fillStyle = css(cGrain[(rnd() * 2) | 0], 0.9);
    g.beginPath();
    g.ellipse(x, y, s, s * 0.62, rnd() * 3.14, 0, 6.2831853);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const stubCache = new Map();
/** The cut-stubble card of one crop - what a clump's silhouette becomes when `aCut` is 1. It is
 *  sampled with the tuft card's UVs, so it is the same 288 x 512 canvas for the same crop height. */
export function stubbleTexture(crop, height) {
  const key = crop + `@` + (height || 0);
  let t = stubCache.get(key);
  if (!t) { t = stubbleCanvas(crop, height); stubCache.set(key, t); }
  return t;
}

// ------------------------------------------------------- the straw litter (256 x 256 = 4 tiles)
// DESIGN 26.4: a straw litter layer, 40-80 painted straw strokes per chunk quad, alpha-tested, so
// there is no black gap and no rectangle edge in the lower third. One canvas holds FOUR 128 px
// variants in a 2x2 atlas so a field of 2 m cells does not repeat one tile; floor.js picks a
// quadrant per cell. Every stroke is a tapered curve with a lit top edge and a dark underside, and
// the tones come from the crop own table: a dry stalk is `stalk` walked toward `headLit`, the
// crevice line is `headDark`, and the three value steps are 0.80 / 1.00 / 1.18 of it.
const SW = 256, SS = 128;

function strawCanvas(crop) {
  const t = tones(crop);
  const cv = document.createElement(`canvas`);
  cv.width = SW; cv.height = SW;
  const g = cv.getContext(`2d`);
  g.clearRect(0, 0, SW, SW);
  const rnd = mulberry(crop.length * 104729 + 7);
  // ROUND 9 (b137): the litter is walked to the mulch's OWN linear luminance, so the straw sits ON
  // the sheet within 25 % of its value instead of being pale sticks on black. The three stops are
  // 0.78 / 1.00 / 1.24 of MULCH_LIN - three value steps, the spread row 3 asks for.
  /* ROUND 10 (G3): the litter is desaturated with the sheet it lies on (0.42 toward its own
     luminance) - round 9 walked saturated straw onto a desaturated mulch and the two read as
     different materials - and it is denser (110-140 strokes per 2.4 m tile instead of 72-90), which
     is the other half of "no floor visible between clumps". */
  const cStraw = [
    toLinLum(des(mx(mx(t.stalk, t.head, 0.22), t.leaf, 0.24), 0.36), MULCH_LIN * 0.80),
    toLinLum(des(mx(mx(t.stalk, t.head, 0.50), t.leaf, 0.24), 0.36), MULCH_LIN),
    toLinLum(des(mx(mx(t.stalk, t.headLit, 0.42), t.leaf, 0.24), 0.36), MULCH_LIN * 1.10),
  ];
  const cDark = toLinLum(des(t.headDark, 0.50), MULCH_LIN * 0.80);

  for (let v = 0; v < 4; v++) {
    const ox = (v % 2) * SS, oy = ((v / 2) | 0) * SS;
    // 110-140 strokes per variant, i.e. per 2.4 m of ground: 20-24 per square metre
    const n = 110 + ((rnd() * 30) | 0);
    for (let i = 0; i < n; i++) {
      const x = rnd() * SS, y = rnd() * SS;
      const ang = rnd() * 6.2831853;
      const len = 9 + rnd() * 17;
      const w = 0.8 + rnd() * 1.0;
      const bend = (rnd() - 0.5) * 7;
      const k = (rnd() * 3) | 0;
      const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len;
      const nx = -dy / len, ny = dx / len;
      g.beginPath();
      g.moveTo(ox + x - nx * w * 0.5, oy + y - ny * w * 0.5);
      g.quadraticCurveTo(ox + x + dx * 0.5 + nx * bend, oy + y + dy * 0.5 + ny * bend,
        ox + x + dx, oy + y + dy);
      g.quadraticCurveTo(ox + x + dx * 0.5 - nx * bend * 0.4, oy + y + dy * 0.5 - ny * bend * 0.4,
        ox + x + nx * w * 0.5, oy + y + ny * w * 0.5);
      g.closePath();
      g.fillStyle = css(cStraw[k]);
      g.fill();
      // the dark underside: a thin line along the lower edge of the stroke
      g.strokeStyle = css(cDark, 0.55);
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(ox + x - nx * w * 0.5, oy + y - ny * w * 0.5);
      g.quadraticCurveTo(ox + x + dx * 0.5 - nx * bend * 0.4, oy + y + dy * 0.5 - ny * bend * 0.4,
        ox + x + dx, oy + y + dy);
      g.stroke();
    }
    // a scatter of darker mulch flecks, so the straw is litter and not confetti
    for (let i = 0; i < 30; i++) {
      g.fillStyle = css(cDark, 0.28 + rnd() * 0.26);
      const s = 1 + rnd() * 2.4;
      g.fillRect(ox + rnd() * SS, oy + rnd() * SS, s, s * 0.6);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const strawCache = new Map();
/** The 2x2 straw litter atlas of one crop (each variant covers STRAW_TILE_M of ground). */
export function strawTexture(crop) {
  let t = strawCache.get(crop);
  if (!t) { t = strawCanvas(crop); strawCache.set(crop, t); }
  return t;
}

/** metres of ground one straw atlas variant covers - floor.js tiles the litter on this. */
export const STRAW_TILE_M = 2.4;

// ------------------------------------------------------------------ the crossed card geometry
// Six quads (three crossed + a second, smaller, turned clump), built in UNIT HEIGHT (y 0..1) with
// the widths in metres, exactly like the round-7 clumps, because the crop shader scales y by the
// crop height and scales x/z by aScale. 12 triangles a clump against 208 for the dense near clump.
/* ROUND 12 (DESIGN 30.2) - THE METHOD CHANGE. Round 11 drew TWO crossed quads 1.54 m wide and
   replaced the dense clump out to 40 m, so at 1.5 m the player stood inside a magnified painting.
   The near tuft is now THREE crossed quads at yaw 0 / 60 / 120 degrees PLUS a second, smaller
   clump offset 0.26 m and turned 30 degrees, so the silhouette is never one plane from any yaw and
   the clump reads as a tuft of stalks instead of a fan of ribbons. 6 quads = 12 triangles a clump,
   against round 11's 4 and the dense clump's 208. */
const CARD_ANGLES = [0, 1.0471976, 2.0943951];            // 0 / 60 / 120 degrees
const CARD_ANGLES_2 = [0.5235988, 1.5707963, 2.6179939];  // the second clump, +30 degrees
const CARD_OFF = [0.26, 0.10];                            // metres, DESIGN 30.2's 0.22-0.30 m
const CARD_S2 = 0.72;                                     // the second clump's scale

/**
 * The near-card clump: three crossed alpha-tested quads plus a second smaller, turned clump, all
 * carrying the painted tuft. `role` marks the whole card as a head (1) so the golden-ear pulse, the
 * gust sheen and the cut stubble all work on it. `width` is metres; `height` is only used for the
 * bounding-box hint - the shader scales y by the crop height.
 */
export function tuftGeometry(role, width, height) {
  const pos = [], nor = [], col = [], uv = [], idx = [];
  const r = role === undefined ? 1 : role;
  const CARD_W = Math.max(0.25, Math.min(1.2, width || cardWidth(height)));
  const set = [[CARD_ANGLES, 1, 0, 0], [CARD_ANGLES_2, CARD_S2, CARD_OFF[0], CARD_OFF[1]]];
  for (let s = 0; s < set.length; s++) {
    const angles = set[s][0], sc = set[s][1], ox = set[s][2], oz = set[s][3];
    for (let k = 0; k < angles.length; k++) {
      const a = angles[k], ca = Math.cos(a), sa = Math.sin(a);
      // the quad width runs along (ca, sa) in plan, the height is +y
      const hx = ca * CARD_W * 0.5 * sc, hz = sa * CARD_W * 0.5 * sc;
      const b = pos.length / 3;
      /* The normal is the face normal lifted toward +y. ROUND 9: 0.62 up / 0.78 across - a card
         seen from behind has its normal flipped by three's DOUBLE_SIDED branch, so a normal with
         too little +y in it leaves the back face pointing at the dark ground. ROUND 12: 0.74 up /
         0.66 across, because the W1 box's darkest pixels after the canopy closed were the BACK
         faces of the near cards, and a back face whose normal points 39 degrees below the horizon
         collects nothing but the ground bounce. */
      let nx = -sa * 0.66, ny = 0.74, nz = ca * 0.66;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const y1 = sc;
      pos.push(ox - hx, 0, oz - hz, ox + hx, 0, oz + hz,
        ox + hx, y1, oz + hz, ox - hx, y1, oz - hz);
      nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
      col.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute(`position`, new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute(`normal`, new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute(`color`, new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute(`uv`, new THREE.Float32BufferAttribute(uv, 2));
  // one role per VERTEX, so its length follows the vertex count instead of being typed by hand
  const roles = new Float32Array(pos.length / 3);
  roles.fill(r);
  g.setAttribute(`aRole`, new THREE.BufferAttribute(roles, 1));
  g.setIndex(idx);
  g.userData.band = `tuft`;
  return g;
}
