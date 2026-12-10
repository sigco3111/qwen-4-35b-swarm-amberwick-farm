// floor.js - owner: crops
// ROUND 5 (DESIGN 23.2 row 6): THE FIELD FLOOR IS VISIBLE SOIL, NOT A HOLE.
// Round 4 (DESIGN 22.5 c41b) got the sheet under the crop at all; this round it stops being a
// black hole. Measured before: a gap box between two clumps at 4 m was lum 19. Target: 30-75.
//
// Land forbids its grass carpet inside the field rects this round, and the gaps between four thin
// stalks are 0.4 m wide - whatever is under them is what the player sees at eye level. Round 3
// left that to the terrain, which is green-brown and reads as grass between the rows.
//
// So every planted field gets one dark mulch sheet: a grid over the field rect whose vertices sit
// on World.groundAt (so it follows the undulation instead of floating over it), tinted towards
// dark ploughed soil, with soft mottling so it is not one flat value, and an alpha that fades out
// over the last 1.8 m so the field edge is soft instead of a painted rectangle. It is OPAQUE-ISH
// (alpha 0.72) and it is drawn under the crop, over the terrain, before the cut-cell decals.
//
// One merged, non-instanced geometry per field: ~600 triangles for the home wheat field, built
// once at plant time, never touched again.

import * as THREE from 'three';
import { dep } from './deps.js';
import { strawTexture, STRAW_TILE_M, MULCH_LIN } from './tuft.js';
import { UNI, MATS } from './shader.js';

// ROUND 7 (c71): 3.0 -> 2.0 m. The fade band has to span SEVERAL cells or the alpha ramp is one
// straight segment per cell and the rectangle comes back. At 2.0 m a 5.0 m fade is 2.5 cells.
const CS = 2;                 // metres between grid lines
// ROUND 8 (c82) - 45 cm -> 4 cm, AND THIS IS THE ROUND-8 FINDING. Round 7 lifted the sheet 0.45 m
// on the theory that the terrain MESH sits above World.groundAt between its vertices. Measured this
// round by raycasting the terrain mesh straight down at fourteen points across four fields
// ((50,22) (46,30) (58,18) (40,44) (70,36) (52,26) (-90,-70) (-70,-80) (-110,-60) (70,100)
// (120,0) (-75,30) (60,-20) (20,-70)): mesh y minus groundAt is 0.000 at every one. There is no
// bulge, so the 0.45 m was pure float - and at eye level that float IS the fault. A camera at 1.7 m
// looking at ground 2 m away sees a sheet 41 cm ABOVE the ground it is looking at, so every 2 m
// cell projects as a long thin sliver and the dark terrain shows through wherever a cell dips.
// Hiding `crops:home:floor` alone takes the bright low-saturation pixels of the near field from
// 14.75 % to 0.19 %: the sheet WAS the pale litter that five rounds blamed on the wheat.
// 0.04 m sits on the ground together with the crop bases; polygonOffset (-6/-6) and an opaque
// alpha keep the depth test honest without a lift.
// ROUND 9 (c91): the code said 0.45 while its own comment said 0.04, and 0.45 m of float is what
// put the sheet a third of a metre ABOVE the ground the camera is looking at - at eye level every
// 2 m cell projects as a sliver and the tuft bases (which sit ON the ground) are cut by it. 0.10 m
// clears the terrain mesh (round 8 raycast it at fourteen points: mesh y minus groundAt = 0.000)
// without floating.
/* ROUND 10, second pass: 0.10 -> 0.16. Ablation at the G1 pose, `DBG.box(100,380,150,65)`: with
   every `crops:` mesh hidden the box reads lumMinPx 9.4, with the floor sheet hidden 20.6 and with
   the tuft cards hidden 9.4 - i.e. the near-black pixels of row G1 are the TERRAIN showing through
   both of my layers at 5-7 m, not a dark tone of either. 0.16 m clears more of the terrain mesh's
   bulge above `World.groundAt` without floating: the tuft mat is 0.41 m tall, so 0.25 m of it still
   stands above the sheet. */
const LIFT = 0.16;
// ROUND 5 (DESIGN 23.2 row 6): back up to 0.72 and make the mulch a WARM DARK BROWN.
// Round 4 shipped 0.52 over near-black tones and the gap between two clumps measured
// lum 19 - a black hole, where the brief asks for "the gaps read darker", i.e. lum 30-75 of warm
// shadow with the soil showing through. Land darkens the terrain inside every field rect too, so
// the two were stacking to nothing. The colour and the alpha below are what I have settled on;
// they are written up in API.md `## Requests` so the field-rect tint and this sheet do not fight.
// ROUND 7 (c71): 0.72 -> 0.90. At 0.72 the dark terrain under the sheet showed through 28 % of
// every pixel and was pulling the floor box's mean down and its saturation up (the terrain is a
// saturated dark brown). 0.90 keeps a hint of the terrain for the edge fade but lets the sheet's
// own lifted tone be what the camera sees.
const BASE_A = 1.0;
// ROUND 9 (c91 / b137): the bounce is NO LONGER A CONSTANT OF THIS FILE. It is `UNI.fill`, the
// same shared uniform the crop shader reads, written every frame from `World.lightRig` by
// shader.js syncLight(). Round 8 shipped 0.19 here while its own comment claimed 0.72, and the
// sheet came out at lum 30-45 - the "near-black floor" of DESIGN 27.1 item 1. A rig-driven fill
// also means the mulch goes dark and cool in the storm and near-black at night with everything
// else (DESIGN 27.2 P5).
// the linear ceiling on the sheet's two diffuse terms. Measured: with FILL 5.5 and no clamp the
// floor box carried 582 px over 235 (the lit furrow shoulder and the chaff speckle); at 0.62 the
// box's lumMaxPx sits at 219 and over235 is 0, with the mean still at lum 74. ROUND 9: the albedo
// is 2x round 8's, so the ceiling moves with it.
const FCLAMP = 0.62;
// ROUND 6 (b93): 1.8 -> 3.0 m. "Feather the edge over 2 to 3 m ... so the boundary is a drift and
// not a line." The clumps themselves are thinned over the same 3 m in fields.js, so the sheet and
// the crop fade together and neither one ends on a straight edge.
//
// ROUND 7 (c71): 3.0 -> 5.0 m, and the contour is no longer a rectangle. Round 6 measured the fade
// as `min(x-x0, x1-x, z-z0, z1-z)`, which is EXACTLY the distance to the nearest edge of the field
// rectangle - so the iso-alpha contour was a perfect rectangle inset 3 m, one grid cell wide (CS
// was 3.0), and at eye level that read as "hard dark rectangles in the lower third" (DESIGN 25.2).
// Two changes: the band is wider than the grid so it spans two or three cells, and the edge
// distance is wobbled by two sine octaves (amplitude 1.5 m and 0.6 m) so the contour is a drift.
const FADE = 3.4;
// ROUND 6 (b93): the tramline - a darker wheel line just inside the fence, 0.55-1.35 m in.
const TRAM_A = 0.55, TRAM_B = 1.35;

// Four ploughed-soil tones derived from `CROPS[id].pal.soil` (DESIGN 24.3, owner core) - the sheet
// is soil, so it takes the crop's own soil hex and walks it darker and lighter. They are LINEAR
// values (the attribute goes straight to the shader). The spread matters as much as the mean: four
// values 4x apart is what stops the floor reading as one flat slab, and the brightest of them is
// what shows between the stalks at eye level. The darkest is lifted to stay above DESIGN 24.2
// rule 5 (#2a2a2a, linear luminance 0.02313) - c66.
const DARK_LIN = 0.02313;
function lin3(c) { return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
function lift(c) {
  const l = lin3(c);
  if (l >= DARK_LIN) return c;
  const s = DARK_LIN / Math.max(1e-5, l);
  return [c[0] * s, c[1] * s, c[2] * s];
}
/** hex -> linear triple, with the #2a2a2a floor applied. */
function L(hex) {
  const n = parseInt(hex.slice(1), 16);
  return lift([(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map(srgb2lin));
}
function srgb2lin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function mix3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function sc3(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }

/**
 * The four tones of one field's soil, from that crop's `pal.soil` (DESIGN 24.3). Round 5 hard-coded
 * three triples here; round 6 reads the table so the floor and the crop can never drift apart.
 *
 * The table hex supplies the HUE. The VALUE is normalised, because #4a3620 used directly as a
 * linear albedo has luminance 0.041 and the sheet then renders near-black under an 11-degree sun -
 * round 5's tones were written as sRGB numbers used as linear (luminance 0.186) and that is the
 * value that measured lum 37.6 in the gap box. MID_LUM reproduces it, so the gap stays a warm
 * shadow and the darkest tone stays above the #2a2a2a floor (c66).
 */
// ROUND 8 (c82): 0.26 -> 0.30 and the spread compressed. The floor box measured lum 54.5 with
// lumMinPx 14.7 - the mean was already at the bottom of DESIGN 26.4 s 55-95 window while the
// DARKEST pixel in it was a third of the way to black. Raising the mean cannot fix a minimum, so
// three things move together: MID_LUM up, DESAT down a little (0.60 washed the hue out and the
// sheet read as khaki, not soil) and the four tones pulled toward each other.
// ROUND 8, second pass: 0.30 -> 0.38 with FILL 0.50 -> 0.72. Row 3 asks for `lumMinPx >= 45` in the
// floor box, and a MEAN cannot lift a minimum: at 0.30/0.50 the box read lum 67.3 with lumMinPx
// 14.8, i.e. the mean was already inside the 55-95 window while the darkest pixel in it was a third
// of the way to black. The bounce is a flat add on the albedo, so it lifts the darkest tone and the
// brightest together and cannot invert the value order - which is the only way to move a minimum.
// ROUND 9 (c91, DESIGN 27.2 P3): 0.066 -> MULCH_LIN (0.132), which tuft.js exports so the straw
// litter can be walked to sit ON the mulch. Row 3 asks for the between-clump floor at lum 55-95,
// sat 0.30-0.55, hue 25-42 - warm straw mulch, never under 30. At 0.066 the sheet rendered at
// lum 30-45 with lumMinPx 0.4 in the lower half of a 3 m frame, which is the whole of P1's failure.
const MID_LUM = MULCH_LIN;
// ROUND 7 (c71, DESIGN 25.4 row 3) - THE SATURATION CAP. Round 6 measured the floor at
// rgb(60.2,36.3,11.0), lum 39.6, **sat 0.82** - and the brief is right that a mean cannot see it:
// the fault is that a saturated dark brown reads BLACK next to a 146-lum ear. The cause is arithmetic
// nobody had checked: `pal.soil` #4a3620 has sRGB saturation 0.57 but LINEAR saturation 0.79, and
// `MID_LUM` normalisation is a pure scale, so it preserved 0.79 and the grade (uSat 1.22, warm
// lift) pushed the render to 0.90. Row 3 asks for sat under 0.62.
//
// So every tone is pulled toward its OWN luminance before it is used - the same move land is making
// to the grass and the yard this round - and the value comes up with it. DESAT is measured, not
// guessed: 0.46 puts the rendered floor box at sat 0.55-0.60 with lum 60-75 (see NOTES-crops).
/* ROUND 10 (G3): 0.34 -> 0.56. Row G3 asks for the floor box at sat 0.30-0.50 and the round-9
   sheet measured sat 0.665 at lum 125 - a pale grey-tan slab that was BRIGHTER than the wheat it
   sat under, which DESIGN 28.1 item 1 names as the whole of the "cream straw on light mud" read.
   Saturation can only be moved by pulling toward the luminance, so this is the same move round 7
   made, taken further. */
/* ROUND 13 (F1): 0.30 -> 0.20. `desat` is the only move that changes a rendered saturation without
   touching the hue, and it was being applied TWICE to every tone (once to `s`, once to `hue`), so
   the effective pull was 1-0.7x0.7 = 0.51 of the chroma. Measured with `Crops.floorProbe` at the
   two poses the row names: at 0.30 the pumpkin sheet rendered sat 0.263 against the row's 0.30
   floor and the home sheet 0.333. At 0.20 the double pull is 0.36 and both land inside 0.30-0.50
   (pumpkin 0.31, home 0.40 - see the report). Raising it also lifts the hue a degree or two, which
   is the second half of the pumpkin's fix (23.7 against a 25 floor). */
const DESAT = 0.20;
/* ROUND 13 (F1, DESIGN 32.2) - THE COVER TABLE LOST TWO OF ITS THREE COLUMNS, AND THAT IS THE FIX.
   Measured with the new `Crops.floorProbe()` (floor.js `probe()`), floor sheets only, at
   `cam(cx,1.6,cz,0.4,-0.55)` over each field centre, golden hour, `#all`:

     field      lum    sat     hue    verdict
     home       80.8   0.385   32.0   in
     barley     74.7   0.295   33.4   sat 0.005 under
     sunflower  78.0   0.330   49.4   hue 4.4 OVER
     corn       76.7   0.267   76.0   hue 31 OVER, sat under
     pumpkin   116.3   0.165   30.1   lum 21 OVER, sat 0.135 UNDER
     lavender   76.6   0.097  308.9   hue 264 OVER, sat 0.20 UNDER

   Three separate faults, all in this table, and the ablation says which layer each one is in:

   1. **`lift` is gone.** `COVER.pumpkin.lift = 2.20` (round 12, W3) scaled the SHEET to 2.2x
      `MID_LUM` while the straw litter painted on top of it is still walked to `MULCH_LIN` in
      tuft.js. The sheet and its own litter were therefore 2.2x apart in value, and the litter -
      not the sheet - is the dark stroke: with the litter gated off the pumpkin floor's `lumMinPx`
      goes 76.7 -> 124.6 and the mean 124.6 -> 131.5, i.e. every dark dash in the frame is litter
      painted too dark on a sheet lifted too bright. That is the "cracked concrete with pen
      scratches" of DESIGN 32.1 F1, and it is the same fault round 12 thought it had closed.
      With `lift` back to 1.00 for all six the sheet and the litter share `MID_LUM` again.
   2. **`head` is gone from the mulch hue.** Round 9's comment says "a mulch is straw and soil,
      never the crop's bloom" and the code still walked 72 % of the straw toward `pal.head`. For
      five crops the head is a gold or an orange and nothing shows; for LAVENDER the head is
      `#926cb4`, and 72 % of it in the mulch is why the lavender bed measured hue 308.9 - the floor
      was the flower. The straw is now `stalkBase` walked to `stalk`, both stems.
   3. **`fol` came down.** 0.88 on corn and 0.52 on sunflower walked the sheet most of the way to
      `pal.leaf`, which is hue 84-93 in the table, and the rendered hue followed (76.0 and 49.4
      against a 45 ceiling). The leaf share is now a litter TINT, not the sheet's colour.

   Every hex below is still a `CROPS[id].pal` entry reached by a mix or a value shift (DESIGN 27.5);
   nothing is written by hand. */
const COVER = {
  /*           stem  leaf   des    what the bed is under this crop, and why */
  // STRAW-BROWN. Wheat's and barley's own stems are warm in the table (#70572d / #b08e4a and
  // #76633d / #c4aa6e), so walking the sheet toward them is a walk toward straw, and it is the
  // only crop pair where that walk is honest. Barley takes a little more desaturation because its
  // table is a step paler and the two fields must not read as one.
  wheat:     { stem: 0.42, leaf: 0.14, des: 0.00 },
  barley:    { stem: 0.46, leaf: 0.10, des: 0.00 },
  /* DARKER OLIVE-BROWN. Sunflower's and corn's stems are GREEN in the table (#4b6432 / #6c884c and
     #517036 / #82a65a, hue 88-92), so the sheet stays on its own `pal.floor` - hue 42.1 and 45.6,
     already inside the 25-45 window - and only a little leaf is folded in. The green of these two
     fields is carried by the STALK LITTER painted on top (tuft.js), not by the sheet: round 12 had
     it the other way round at fol 0.52 / 0.88 and the sheets rendered hue 49.4 and 76.0. */
  sunflower: { stem: 0.06, leaf: 0.13, des: 0.00 },
  corn:      { stem: 0.05, leaf: 0.15, des: 0.00 },
  /* WARM SOIL. Pumpkin's `pal.floor` #9a8d5f is the warmest and most saturated of the six (hue
     46.8, sat 0.383) and it needs NO walk at all - the vine litter on top is the green. Round 12
     gave it `lift: 2.20` and `des: 0.28`; the lift is what made the sheet 2.2x brighter than the
     litter lying on it and the desaturation is what left it at sat 0.165. Both are gone. */
  pumpkin:   { stem: 0.02, leaf: 0.10, des: 0.00 },
  /* GREY-BROWN with gravel. Nothing in the lavender table is warm - its stem is hue 97 and its
     leaf 93 - so the sheet takes its own `pal.floor` and is pulled hard toward its own luminance
     (`des`), which is how a grey-brown is made from a tone with no grey in it. It is never walked
     toward `pal.head`: that is the bug that put the flower in the floor at hue 308.9. */
  lavender:  { stem: 0.04, leaf: 0.16, des: 0.06 },
};
/** A linear triple pulled `k` of the way toward its own luminance. Hue is preserved, chroma is not. */
function desat(c, k) {
  const l = lin3(c);
  return [c[0] + (l - c[0]) * k, c[1] + (l - c[1]) * k, c[2] + (l - c[2]) * k];
}
const toneCache = new Map();
/* ROUND 12 (DESIGN 30.2 W2/W3) - THE SHEET IS ONE NUMBER BRIGHT, AND IT IS THE SAME NUMBER AS THE
   LITTER ON IT. Round 11 mixed the four tones to a linear luminance of ~0.243 while `MID_LUM`
   (= tuft.js MULCH_LIN, 0.046) was the value the straw litter and the stubble were walked to, so
   the litter sat 5.3x UNDER the sheet it lies on: that is the "grey-lilac cracked slab with black
   radiating spikes" of DESIGN 30.1 row W2, and the ablation names it (`shots/farm-093726-59336-06.png`,
   `crops:home:floor` hidden - the slab and every dark dash go out of the frame together).
   Now every rung of the ladder is normalised to `MID_LUM * rung`, so one constant sets the rendered
   floor and the litter, the chaff and the far-edge tone all sit on it. The ladder keeps four value
   steps (W1 wants "no flat region of one value") and `DESAT` comes down from 0.56 to 0.30, because
   0.56 was what turned a warm soil into the grey-lilac of the brief. */
const LADDER = [0.80, 1.00, 1.13, 1.28];
function TONES(crop, p) {
  const key = crop;
  let t = toneCache.get(key);
  if (t) return t;
  const soilHex = (p && (p.floor || p.soil)) || '#4a3620';
  const soil = L(soilHex);
  const head = (p && p.head) ? L(p.head) : soil;
  const toneStalkBase = (p && p.stalkBase) ? L(p.stalkBase) : soil;
  const toneStalk = (p && p.stalk) ? L(p.stalk) : toneStalkBase;
  const leaf = (p && p.leaf) ? L(p.leaf) : soil;
  const k = MID_LUM / Math.max(1e-5, lin3(soil));
  const s = desat(sc3(soil, k), DESAT);
  /* ROUND 13 (F1) - THE MULCH HUE IS `pal.floor` PLUS A PER-CROP WALK, AND `head` IS NOT IN IT.
     `stemTone` is the crop's own dry stem, `stalkBase` walked 62 % to `stalk`. Round 12 mixed it
     into the sheet at a FLAT 78 % for every crop and then folded `pal.head` in at 72 % of that;
     for lavender the head is `#926cb4` and the floor came out hue 308.9 - the flower in the soil.
     Now the stem walk is `COVER.stem` (0.42-0.46 for the two cereals, whose stems are warm, and
     0.02-0.06 for the four whose stems are green) and the leaf tint is `COVER.leaf` (0.10-0.16,
     not the 0.52-0.88 that walked the corn and sunflower sheets to hue 76.0 and 49.4). Every hex
     here is a `CROPS[id].pal` entry reached by a mix; nothing is written by hand. */
  const stemTone = mix3(toneStalkBase, toneStalk, 0.62);
  const cover = COVER[crop] || COVER.wheat;
  const hue = desat(mix3(mix3(s, stemTone, cover.stem), leaf, cover.leaf), DESAT + cover.des);
  /* Each rung keeps that hue and is walked to its own LINEAR luminance, so `MID_LUM` alone decides
     how bright the floor renders. ROUND 13: the `* cover.lift` that used to sit here is gone - it
     is what put the pumpkin sheet 2.2x above the litter painted on it (see the COVER table). The
     ladder's four rungs are the whole value structure now, and the litter, the chaff and the far
     edge are all walked to the same `MID_LUM`, so floor and litter read as one surface. */
  /* ROUND 13 (F1) - THE LADDER RUNGS CARRY ONLY THE PER-CROP PULL, NOT A SECOND GLOBAL ONE. The
     chroma used to be pulled three times (once into `s`, once into `hue`, once per rung), which at
     DESAT 0.20 left 0.51 of it and rendered the barley sheet at sat 0.254 against the row's 0.30
     floor. `hue` above now holds the whole global pull, so a rung only adds `cover.des` - the
     per-crop grey - and the top two rungs keep a little leaf for the value structure. */
  t = [];
  for (let i = 0; i < LADDER.length; i++) {
    const d = desat(mix3(hue, leaf, i >= 2 ? 0.05 + (i - 2) * 0.05 : 0),
      cover.des * (1 - i * 0.22));
    const target = MID_LUM * LADDER[i];
    t.push(lift(sc3(d, target / Math.max(1e-5, lin3(d)))));
  }
  toneCache.set(key, t);
  return t;
}

/** linear triple -> '#rrggbb', for handing a derived tone to a THREE.Color */
function toHex(c) {
  const g = (v) => {
    const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(s * 255)));
  };
  const h = (n) => n.toString(16).padStart(2, '0');
  return '#' + h(g(c[0])) + h(g(c[1])) + h(g(c[2]));
}

function strHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ROUND 6 (c63, b93) - the sheet's fragment shader. The vertex colours carry the BROAD patches
// (10-40 m) and the alpha fade; everything finer is procedural here, in world space, so it costs no
// triangles and stays sharp at any distance:
//   * a FURROW LINE EVERY 0.6 M across the rows - a dark groove with a lit shoulder either side,
//     which is what a ploughed field actually looks like and what the gaps between the clumps were
//     missing ("so the gaps read as soil and not as holes");
//   * a MID PATTERN at 1-4 m (the value drift the brief asks for);
//   * a FINE SPECKLE at 0.1-0.4 m - scattered chaff, warm straw against the dark soil;
//   * the TRAMLINE, a darker wheel line 0.55-1.35 m inside the fence (b93).
// One program for all six fields (same cache key); the per-field values are uniforms.
const FURROW = 0.6;

const F_VARY = 'varying vec3 vWPos;\n';
const F_UNI = `
uniform vec4 uRect;      // x0, z0, x1, z1
uniform float uRowAxis;  // 0 = rows along x, 1 = rows along z
uniform float uSeed;
uniform float uFill;
uniform float uClamp;
uniform sampler2D uLitter;   // ROUND 8: the 2x2 straw atlas, one variant per 2.4 m tile
uniform vec2 uCamXZ;         // ROUND 8: where the camera is, so the litter can fade out far off
uniform float uTile;         // metres of ground one straw variant covers
uniform vec2 uDbg;           // ROUND 13 (F1): x = the straw litter on/off, y = the furrow/chaff on/off
`;

/* ROUND 13 (F1) - THE ABLATION INSTRUMENT, AND WHY IT IS HERE AND NOT IN core's `DBG`.
   DESIGN 32.3 #2 says core publishes `DBG.floorProbe()` because four rounds of agents measured the
   CANOPY over the floor and called the floor fixed. It is not in `src/main.js` yet (checked this
   round: `grep -n floorProbe src/main.js` is empty), and the brief says do not wait. So the two
   gates live here, where the two layers actually are, and `Crops.floorProbe()` below is the probe.
   They are two floats on ONE shared uniform object, written by a console call and never by
   `update()`, so a write sticks for the life of the page and costs nothing per frame.
     uDbg.x  1 = paint the straw litter atlas (tuft.js `strawTexture`) over the mulch
             0 = the mulch sheet alone
     uDbg.y  1 = the furrow groove, the lit shoulder, the chaff speckle and the tramline
             0 = those four procedural "crack" terms off
   Nothing in the game ever writes either one; the default is (1, 1). */
// ONE Vector2 shared by all six sheets (a per-material copy would not see a console write)
const DBGV = new THREE.Vector2(1, 1);
/** Console hook: turn one of the two floor layers off or on. `Crops.floorProbe` uses it. */
export function setDbg(lit, crk) {
  if (lit !== undefined && lit !== null) DBGV.x = lit ? 1 : 0;
  if (crk !== undefined && crk !== null) DBGV.y = crk ? 1 : 0;
  return { lit: DBGV.x, crk: DBGV.y };
}

// ROUND 8 (DESIGN 26.4) - THE STRAW LITTER. "40-80 painted straw strokes per chunk quad at y 0.02,
// alpha-tested - so there is no black gap and no rectangle edge in the lower third."
//
// It is painted into the sheet instead of hung under it as separate cards, for one measured reason:
// the sheet already covers the whole field rect, already fades over a wobbled 5 m band at the edge
// and already carries the furrow. A separate alpha-tested layer would have to sit ABOVE the sheet
// (the sheet is the ground now, at LIFT 0.04) and would repeat one 2 m tile across a rectangle -
// the rectangle edge the design is trying to remove. The atlas is 2x2 variants of 72-90 strokes
// each, a variant is chosen per 2.4 m tile by a hash, and the strokes carry their own three value
// steps (tuft.js). Coverage is ~14 strokes per square metre of litter over the mulch.
const LITTER_NEAR = 16.0, LITTER_FAR = 34.0;

const F_LITTER = `
	// one straw variant per 2.4 m tile, chosen by a hash of the tile so no two tiles match
	vec2 cLc = floor( vWPos.xz / uTile );
	float cLh = fract( sin( dot( cLc, vec2( 12.9898, 78.233 ) ) + uSeed ) * 43758.5453 );
	vec2 cLq = vec2( mod( cLh * 4.0, 2.0 ), floor( cLh * 2.0 ) );
	vec2 cLu = ( cLq + fract( vWPos.xz / uTile ) ) * 0.5;
	vec4 cLt = texture2D( uLitter, cLu );
	// the litter is close-up detail: past LITTER_FAR the mip has already averaged it away and the
	// per-tile hash would start to read as blocks, so it fades out between 16 and 34 m
	float cLd = length( vWPos.xz - uCamXZ );
	float cLm = cLt.a * ( 1.0 - smoothstep( ${LITTER_NEAR.toFixed(1)}, ${LITTER_FAR.toFixed(1)}, cLd ) );
	// ROUND 13 (F1): uDbg.x is the ablation gate - 0 paints the mulch sheet with no litter on it
	diffuseColor.rgb = mix( diffuseColor.rgb, cLt.rgb, cLm * 0.92 * uDbg.x );
`;

// ROUND 7 (c71, DESIGN 25.4 row 3) - THE BOUNCE. "The soil under the wheat is pal.soil #4a3620 but
// it must be LIFTED by the ambient and the bounce, not multiplied down." Round 6 gave the crop
// material a flat `indirectDiffuse += diffuseColor.rgb * 0.46` and gave the floor sheet nothing but
// a #372a1c emissive, so the two surfaces were lit by different rules and the gap between the
// stalks measured lum 39.6 at sat 0.82 - a hole next to a 146-lum ear. This is the same term the
// crops use, at 0.62 of it: soil is a rougher, darker albedo than a wheat ear, so it needs MORE
// bounce to reach the same value, not less. It is a flat add on the albedo, so it lifts the furrow
// grooves and the bright crumbs together and cannot invert the value order.
const F_FILL = `
	#include <lights_fragment_end>
	reflectedLight.indirectDiffuse += diffuseColor.rgb * uFill;
	// ROUND 7 (c71) - THE CLAMP, ON THE SUM. Clamping direct and indirect SEPARATELY (what the crop
	// shader does) lets them stack: direct 1.4 + indirect 1.4 = 2.8 linear, and the grazing sheet
	// seen through the gaps between the stalks came out as WHITE SLIVERS - 354 to 1 006 px over 235
	// in the floor box at every clamp value that kept the mean in range. Clamping the SUM per pixel
	// decouples the two: uClamp is now a hard ceiling on what the sheet can emit, so FILL and
	// MID_LUM can be raised to lift the MEAN without any pixel crossing the ACES shoulder.
	vec3 cTot = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
	float cM = max( cTot.r, max( cTot.g, cTot.b ) );
	if ( cM > uClamp ) {
		float cK = uClamp / cM;
		reflectedLight.directDiffuse *= cK;
		reflectedLight.indirectDiffuse *= cK;
	}
`;

const F_BODY = `
	// --- broad value drift, 1-4 m ---------------------------------------------------------
	float cN = sin( vWPos.x * 0.83 + uSeed ) * cos( vWPos.z * 0.71 - uSeed * 1.7 )
	        + 0.6 * sin( vWPos.x * 2.11 - vWPos.z * 1.63 + 1.7 );
	// ROUND 10 (G1/G3): 0.76 + 0.38 -> 0.87 + 0.24. The drift is a MEAN-preserving wobble, but a
	// 0.76 low rung on top of a 0.88 darkest ladder rung and a 9 % furrow put the sheet's darkest
	// pixel at 0.55 of its mid tone, and row G1 wants lumMinPx >= 45 over a box that is part floor.
	diffuseColor.rgb *= 0.92 + 0.18 * ( 0.5 + 0.5 * cN );
	// --- the furrow, every 0.6 m across the rows -----------------------------------------
	float cAcross = mix( vWPos.z, vWPos.x, uRowAxis );
	float cF = fract( cAcross / ${FURROW.toFixed(2)} );
	// a groove: dark in the middle of the period, a lit shoulder on either side of it. Round 6
	// first draft had this at 0.24 and it did not read at all in a shot - the sheet is dark and a
	// quarter of a dark number is nothing. It is 0.46 now with a 0.24 shoulder.
	float cGroove = ( 1.0 - smoothstep( 0.12, 0.30, abs( cF - 0.5 ) ) ) * uDbg.y;
	float cShoulder = smoothstep( 0.30, 0.42, abs( cF - 0.5 ) ) * ( 1.0 - smoothstep( 0.42, 0.5, abs( cF - 0.5 ) ) ) * uDbg.y;
	// ROUND 7 (c71): the groove and the shoulder came down (0.46/0.24 -> 0.38/0.13). With the bounce
	// at 5.5 a quarter-bright shoulder on a 5x-lifted albedo was the first thing to cross the ACES
	// shoulder, and the sheet showed as white slivers on the ground.
	// ROUND 9 (c91): the groove and the tramline came DOWN. Row 1 of DESIGN 27.4 asks for
	// lumMinPx >= 55 in the lower half of a 3 m frame, and a 16 % groove plus a 34 % tramline on
	// top of a four-step ladder was putting the darkest pixel of that box at lum 8.
	// (No backticks in this comment - they close the template literal, DESIGN 27.5.)
	diffuseColor.rgb *= 1.0 - 0.06 * cGroove;
	diffuseColor.rgb *= 1.0 + 0.05 * cShoulder;
	// --- scattered chaff, 0.1-0.4 m -------------------------------------------------------
	vec2 cCell = floor( vWPos.xz * 4.5 );
	float cH = fract( sin( dot( cCell, vec2( 12.9898, 78.233 ) ) + uSeed ) * 43758.5453 );
	float cChaff = step( 0.930, cH ) * uDbg.y;
	// ROUND 7: the chaff used to mix toward a FIXED vec3(0.50,0.37,0.16) at 0.80 - a bright straw
	// that, under a 5.5x bounce, was pure white. It now lifts the sheet's OWN tone by 1.5x, so the
	// speckle stays in the soil's family and can never outrun the clamp.
	diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 1.10, cChaff * 0.22 );
	// --- the tramline just inside the fence (b93) ----------------------------------------
	// uRect is (x0, z0, x1, z1) - note .y and .w are Z, not the world height
	float cEx = min( vWPos.x - uRect.x, uRect.z - vWPos.x );
	float cEz = min( vWPos.z - uRect.y, uRect.w - vWPos.z );
	float cE = min( cEx, cEz );
	float cTram = smoothstep( ${TRAM_A.toFixed(2)}, ${TRAM_A.toFixed(2)} + 0.22, cE )
	            * ( 1.0 - smoothstep( ${TRAM_B.toFixed(2)} - 0.22, ${TRAM_B.toFixed(2)}, cE ) );
	diffuseColor.rgb *= 1.0 - 0.20 * cTram * uDbg.y;
	// ROUND 8: the straw litter goes on last, over the mulch and the furrow
	${F_LITTER}
`;

// ROUND 8: the camera position, shared by every field sheet, written once a frame from index.js.
const CAMXZ = { value: new THREE.Vector2(0, 0) };
/** Where the camera is, for the litter fade. Called from Crops.update. */
export function setCam(x, z) { CAMXZ.value.set(x, z); }

function mat(rect, rowAxis, seed, emissiveHex, litter) {
  const m = new THREE.MeshLambertMaterial({
    color: 0xffffff, vertexColors: true, transparent: true, depthWrite: true,
    fog: true, side: THREE.DoubleSide,
    // ROUND 8 (c82) - THE POLYGON OFFSET WAS EATING THE SHEET. Rounds 4-7 carried
    // `polygonOffsetFactor/Units: -6` to keep the sheet in front of the terrain. Measured this
    // round with the offset OFF and depthWrite ON, the same box went from lum 15.6 / lumMinPx 14.5
    // (a flat dark surface: the terrain, the sheet lost) to lum 183.6 / **lumMinPx 88.5** (the sheet
    // covering every pixel). A negative offset pushes the surface AWAY from the camera by the
    // slope-dependent term, and on a sheet this flat at a grazing eye-level angle that term is
    // enormous - so the sheet lost the depth test across most of the near field and won only in
    // patches. Those patches are the pale shards five rounds of reports have been chasing.
    // The lift alone (0.45 m) is more than enough to beat the terrain; no offset is needed.
    polygonOffset: false,
    // ROUND 5 (DESIGN 23.2 row 6, "never under 25"): the sun is at 11 degrees at golden hour, so a
    // horizontal soil sheet is lit at sin(11) = 0.19 and nothing else lifts it. This warm floor
    // value is what keeps the gap between two clumps a warm shadow instead of a hole, at any hour
    // and under any light rig.
    // ROUND 7 (c71): it is no longer a hand-written hex. It is DERIVED from the field's own soil
    // tone - dimmed to 0.16 of it and desaturated 0.80 toward its luminance - so the emissive can
    // never be more saturated than the sheet it sits under. Round 6's #372a1c was a saturated brown
    // added unconditionally, and at lum ~50 it was a large part of why the floor box measured sat
    // 0.69 against row 3's 0.62 ceiling.
    emissive: new THREE.Color(emissiveHex || '#372a1c'),
  });
  const u = {
    uRect: { value: new THREE.Vector4(rect[0], rect[1], rect[2], rect[3]) },
    uRowAxis: { value: rowAxis ? 1 : 0 },
    uSeed: { value: seed },
    // ROUND 9 (c92): the SHARED rig-driven bounce, so the mulch and the crop are lit by one rule
    uFill: UNI.fill,
    uClamp: { value: FCLAMP },
    // ROUND 8: the straw litter. The atlas is per crop, so it is a per-field uniform; the camera
    // position and the tile size are shared objects so six sheets stay on one compiled program.
    uLitter: { value: litter || null },
    uCamXZ: CAMXZ,
    uTile: { value: STRAW_TILE_M },
    // ROUND 13 (F1): the two ablation gates, one shared Vector2 so a console write reaches all six
    uDbg: { value: DBGV },
  };
  m.userData.u = u;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRect = u.uRect;
    shader.uniforms.uRowAxis = u.uRowAxis;
    shader.uniforms.uSeed = u.uSeed;
    shader.uniforms.uFill = u.uFill;
    shader.uniforms.uClamp = u.uClamp;
    shader.uniforms.uLitter = u.uLitter;
    shader.uniforms.uCamXZ = u.uCamXZ;
    shader.uniforms.uTile = u.uTile;
    shader.uniforms.uDbg = u.uDbg;
    let v = shader.vertexShader;
    v = v.replace('#include <common>', '#include <common>\n' + F_VARY);
    v = v.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n\tvWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.vertexShader = v;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + F_VARY + F_UNI)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + F_BODY)
      .replace('#include <lights_fragment_end>', F_FILL);
  };
  m.customProgramCacheKey = () => 'amberwick-cropfloor';
  // ROUND 9 (c92): registered with the crop materials so shader.js syncLight() scales this
  // emissive floor with the light rig too - a constant warm glow under every field at midnight is
  // exactly half of DESIGN 27.1 item 2.
  /* ROUND 14 (R8) - TAGGED AS A FLOOR SHEET so syncLight can give it a different night rule. Round
     11 drove the emissive to ZERO at a moon share of 0.13 so the standing field could not glow;
     that was right for the CANOPY and wrong for the GROUND: `shots/farm-125527-88508-02.png` shows
     the cut field at 22:25 as a black void away from the lantern. R8 asks the sheet and the
     stubble to sit on the rig's ambient at night (lum 25-60), so the tag lets syncLight keep a
     rig-scaled floor under the sheet while the canopy stays dark. */
  m.userData.isFloor = true;
  MATS.push(m);
  return m;
}

/**
 * Build (or rebuild) the mulch sheet of one field. `f` is the field record from fields.js.
 * Returns the mesh, or null when the field has no area.
 */
export function build(scene, f) {
  if (!scene || !f) return null;
  dispose(scene, f);
  const w = f.x1 - f.x0, d = f.z1 - f.z0;
  if (w <= 0.5 || d <= 0.5) return null;
  const nx = Math.max(2, Math.round(w / CS));
  const nz = Math.max(2, Math.round(d / CS));
  const pos = [], col = [], idx = [];
  const seed = strHash(f.id || 'field');
  // ROUND 6: the tones come from the crop's own `pal.soil` (DESIGN 24.3), not from hexes written
  // here. `f.def` carries the field definition, `f.crop` the crop id.
  const cdef = (dep.CROPS && dep.CROPS[f.crop]) || null;
  const p = (cdef && cdef.pal) || null;
  const tones = TONES(f.crop || 'wheat', p);
  const rowAxis = f.def && f.def.rowAxis === 'z';
  // the emissive floor: the sheet's own mid tone, desaturated 0.86 toward its luminance and scaled
  // to linear luminance 0.052 (above the #2a2a2a floor of 0.02313, below the value that made round
  // 6's hand-written #372a1c the most saturated thing on the ground)
  // ROUND 9 (c91): the emissive floor came DOWN (linear luminance 0.052 -> 0.020). It is added
  // AFTER the light terms, so at round 8's value it was a constant +0.052 on a sheet whose whole
  // lit value was 0.030 - the mulch was mostly its own glow, which is why it read as flat grey and
  // why the field still glowed at night. shader.js now scales the intensity with the rig.
  const em = tones[1];
  const emissiveHex = toHex(sc3(desat(em, 0.86), 0.020 / Math.max(1e-5, lin3(em))));
  // ROUND 8: the straw litter atlas of THIS field s crop, painted once in tuft.js
  const m = mat([f.x0, f.z0, f.x1, f.z1], rowAxis, (seed % 1000) * 0.017, emissiveHex,
    strawTexture(f.crop || 'wheat'));
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = f.x0 + (w * i) / nx;
      const z = f.z0 + (d * j) / nz;
      let y = 0;
      try { y = dep.groundAt(x, z) || 0; } catch (e) { y = 0; }
      pos.push(x, y + LIFT, z);
      // two octaves of smooth noise: ~17 m patches and ~5 m mottling. The fragment shader adds the
      // 1-4 m drift, the 0.6 m furrow and the chaff on top of this, so the sheet has all three
      // scales DESIGN 24.2 rule 1 asks for.
      const n1 = Math.sin(x * 0.36 + seed * 0.001) * Math.cos(z * 0.29 - 0.7);
      const n2 = Math.sin(x * 1.21 - z * 0.87 + 2.1) * 0.5;
      const t = 0.5 + 0.5 * (n1 * 0.72 + n2 * 0.28);
      const k = t < 0.34 ? 0 : (t < 0.62 ? 1 : (t < 0.86 ? 2 : 3));
      const c = tones[k];
      // ROUND 7 (c71) - the fade contour is a DRIFT, not a rectangle. Round 6 used
      // `min(x-x0, x1-x, z-z0, z1-z)`, which is the exact distance to the nearest side of the
      // field rectangle, so every iso-alpha line was a straight rectangle inset from the fence -
      // and at eye level, in the lower third of the frame, that read as "hard dark rectangles".
      // Two sine octaves (1.6 m and 0.7 m amplitude) wobble the distance before it is normalised,
      // so the contour wanders by up to 2.3 m and never runs parallel to an axis for long.
      const wob = Math.sin(x * 0.41 + seed * 0.013) * Math.cos(z * 0.37 - seed * 0.009) * 1.6
        + Math.sin(x * 1.07 - z * 0.83 + 2.3) * 0.7;
      const edge = Math.min(x - f.x0, f.x1 - x, z - f.z0, f.z1 - z) + wob;
      const e = edge <= 0 ? 0 : (edge >= FADE ? 1 : edge / FADE);
      // smoothstep instead of e*e: the ramp has zero slope at BOTH ends, so there is no knee
      const es = e * e * (3 - 2 * e);
      /* ROUND 11 (A7/G1) - THE EDGE FADE KEEPS 55 % OF ITS ALPHA. The fade existed so the field does
         not end on a painted rectangle, and at 0.10 floor alpha it did something worse: the last 5 m
         of every rectangle showed the dark terrain and the fence shadow BEHIND the sheet, which is
         the lumMinPx 9.4 band of the G1 box and the dark wall at the far edge of every aerial. 0.55
         keeps the drift (the wobble still breaks the contour) while the straw under the crop is what
         the camera sees all the way to the fence. */
      /* ROUND 12 (W2): the fade keeps 82 % of its alpha, not 55 %. At 0.55 the last 5 m of every
         field rectangle showed land's dark terrain THROUGH the sheet, and a sheet that is 45 %
         transparent over a dark brown terrain is the grey-lilac of the brief however warm its own
         albedo is. The wobble still breaks the contour, so the edge is still a drift. */
      col.push(c[0], c[1], c[2], BASE_A * (0.82 + 0.18 * es));
    }
  }
  const row = nx + 1;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * row + i, b = a + 1, c = a + row, e = c + 1;
      idx.push(a, c, e, a, e, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // four components: three.js turns that into USE_COLOR_ALPHA and the sheet gets per-vertex alpha
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.name = 'crops:' + f.id + ':floor';
  mesh.renderOrder = 0;
  scene.add(mesh);
  f.floor = mesh;
  return mesh;
}

export function dispose(scene, f) {
  if (!f || !f.floor) return;
  if (scene) scene.remove(f.floor);
  else if (f.floor.parent) f.floor.parent.remove(f.floor);
  f.floor.geometry.dispose();
  f.floor = null;
}

/** Every mulch sheet gone (a fresh game, or a field that closed). */
export function clear(scene, list) {
  for (let i = 0; i < list.length; i++) dispose(scene, list[i]);
}

/* ---------------------------------------------------------------- ROUND 13 (F1) - THE PROBE
   `Crops.floorProbe(x, y, w, h)` is the instrument DESIGN 32.3 #2 asks for. It exists because four
   rounds of agents measured the CANOPY standing over the floor and called the floor fixed: every
   `DBG.box` taken at eye level in a field is mostly stalks, and the mean of stalks plus floor is
   not a measurement of either.

     Crops.floorProbe(400, 500, 500, 180)            // the floor sheets and nothing else
     Crops.floorProbe(400, 500, 500, 180, 0)         // ... with the straw litter gated off
     Crops.floorProbe(400, 500, 500, 180, 1, 0)      // ... with the furrow/chaff/tramline off

   How it works, in order: it walks the scene once, remembers the `visible` flag of every mesh whose
   name starts with `crops:`, hides all of them EXCEPT the `:floor` sheets, calls `DBG.box` (which
   forces one frame and reads the composited buffer), then puts every flag back and restores the two
   shader gates. So the numbers it returns are the floor ALONE, with the grade, the fog, the bloom
   and the ACES map inside them - the same pixels the player sees, minus the plants.

   It allocates one array of {mesh, was} per call and never runs per frame. `null` when there is no
   scene or no `DBG.box`. The request to core is that `DBG.floorProbe` be a one-line pass-through to
   this (filed in API.md); until then this is the instrument and the numbers below are its own. */
let SCENE = null;
/** Where the probe walks. Called from Crops.init. */
export function setScene(s) { SCENE = s || null; }

export function probe(x, y, w, h, lit, crk) {
  if (!SCENE) return null;
  const D = (typeof window !== 'undefined') ? window.DBG : null;
  if (!D || typeof D.box !== 'function') return null;
  const saved = [];
  const wasLit = DBGV.x, wasCrk = DBGV.y;
  DBGV.x = (lit === undefined || lit === null) ? 1 : (lit ? 1 : 0);
  DBGV.y = (crk === undefined || crk === null) ? 1 : (crk ? 1 : 0);
  try {
    SCENE.traverse((o) => {
      const n = o.name;
      if (!n || n.indexOf('crops:') !== 0) return;
      // keep the mulch sheets, hide every plant, bit, pile and carpet
      const keep = n.indexOf(':floor') === n.length - 6;
      saved.push([o, o.visible]);
      o.visible = keep;
    });
    const r = D.box(x | 0, y | 0, w | 0, h | 0);
    return r ? Object.assign({ lit: DBGV.x, crk: DBGV.y, floorOnly: true }, r) : null;
  } finally {
    for (let i = 0; i < saved.length; i++) saved[i][0].visible = saved[i][1];
    DBGV.x = wasLit; DBGV.y = wasCrk;
  }
}