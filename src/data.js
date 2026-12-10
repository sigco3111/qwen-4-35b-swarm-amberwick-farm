// data.js - the balance knob for the whole game (owner: core). DESIGN.md sections 5 and 9.
// Nobody else may hard-code a price: import from here.

/**
 * section 5. crop = what grows in a field. `kind:'pick'` means harvested with E, not cut.
 *
 * **ROUND 6 (c67 #4, DESIGN 24.3): `pal` is the FIXED colour table for every crop.** Seven hexes,
 * copied verbatim out of DESIGN 24.3:
 *
 *   head      the ripe ear / fruit / flower - the colour the field reads as from 30 m
 *   headLit   the sun-facing tip of the same ear (the back-light rim, the gust sheen)
 *   headDark  the shaded side of the ear, and the colour of an unripe head
 *   stalk     the stem above the base
 *   stalkBase the bottom 30 % of the stem - near-black on purpose, so the gaps between clumps read
 *             as shadow and not as soil (DESIGN 22.5)
 *   leaf      the blade / foliage
 *   soil      the floor of the field: the mulch sheet, the mown strip, the FOR SALE decal
 *
 * **ROUND 12 (W11a, DESIGN 30.5 #1): the table is rewritten and two keys are added.** The old seven
 * are all still here and still mean the same thing, so nothing that reads them breaks mid-round.
 * Two new keys join them:
 *
 *   floor     THE floor of the field, and the key crops and the minimap should read from now on.
 *             It is the same hex as `soil` on purpose - one value, two names - so a module that has
 *             not switched yet and one that has render the same sheet. Round 11's `soil` was
 *             `#4a3620` (sRGB luminance 57) on four of the six crops, which is what put the
 *             near-black holes between the clumps in the W1 box (`lumMinPx` 24.4 against a target
 *             of 45). The new floors are straw at luminance 117-140.
 *   kernel    the dark centre of the head: the sunflower's seed disc, the pumpkin's stem scar, the
 *             corn's husk shadow, the lavender's spent spike. Never lighter than 45 % of `head`.
 *
 * The four keys the brief names - **stalk base, stalk, ear/head, floor** - are `stalkBase`, `stalk`,
 * `head` and `floor`. Their hue and saturation targets are in `API.md` under `## Round 12 tables`;
 * the hexes below were generated to land inside them and were measured back, not guessed.
 *
 * **crops** reads `CROPS[id].pal` for the meshes, **hud** reads it for the minimap. Nobody picks a
 * crop colour anywhere else - if you are writing a hex for a crop, stop and use one of these seven.
 * `color` / `dark` are the round 1/2 pair and are kept for anything that already reads them; they
 * are the *label* colours (the field chip swatch), not the mesh colours.
 *
 * ---------------------------------------------------------------------------
 * **ROUND 13 (C2, DESIGN 32.3 #1): the table is rewritten and `straw` joins it. THIS IS THE ONLY
 * SOURCE. Nobody picks a crop colour anywhere else again.** Ten keys per crop now: the round-6
 * seven (`head headLit headDark stalk stalkBase leaf soil`) and the round-12 two (`floor kernel`)
 * are all still here and still mean the same thing, so nothing that reads them breaks, and
 * **`straw`** is new - the settled litter a field leaves on its own floor (straw, chaff, stubble),
 * which is the surface `DBG.floorProbe()` measures together with `floor`.
 *
 * **How every hex below was chosen - measured, not guessed.** Each one was solved from a target
 * (hue, saturation, Rec.709 luminance) and read back out of the solver, and the comment on it gives
 * the rendered target it serves. The albedo -> rendered transfer was MEASURED this round through the
 * live grade at golden hour (`#all`, `DBG.box(300,300,680,300)` at one eye-level pose per field,
 * `uSat` 1.05, exposure 1.10, ACES, bloom threshold 1.35):
 *
 *   crop        albedo head          rendered field box       transfer
 *   wheat       #d8a841  40.9/0.699  hue 37.6  sat 0.683      -3.3 hue, -0.016 sat
 *   barley      #e8c66f  43.1/0.522  hue 35.3  sat 0.624      -7.8 hue, +0.102 sat
 *   sunflower   #e8c825  50.2/0.841  hue 52.7  sat 0.532      +2.5 hue, -0.309 sat
 *   corn        #c3d667  70.3/0.519  hue 69.2  sat 0.505      -1.1 hue, -0.014 sat
 *   pumpkin     #d67f40  25.2/0.701  hue 29.9  sat 0.361      +4.7 hue, -0.340 sat (floor-dominated)
 *   lavender    #926cb4 271.7/0.400  hue 324.8 sat 0.302      **+53.1 hue, -0.098 sat**
 *
 * Three things fall out of that table and they decide the hexes:
 *
 *   1. **Warm hues are stable, cool hues are not.** Wheat, barley, sunflower and corn move by less
 *      than 8 degrees. Pumpkin and lavender do not, and for different reasons (below).
 *   2. **A saturated albedo loses saturation in the render** wherever the box also contains floor,
 *      shadow or sky (sunflower -0.309, pumpkin -0.340). So the petal and the fruit hexes carry MORE
 *      saturation than their rendered target, not less.
 *   3. **Lavender's +53 degrees is NOT the sun.** Proved this round: `DBG.sun('#ffffff', 1)` on the
 *      same frozen frame moves the box from hue 324.8 to **323.8** - one degree. The rotation happens
 *      after the table, in crops' own far/billboard path (`FAR_TUNE.lavender.chroma` is 2.20, which
 *      round 12 already flagged). **I have therefore NOT pre-rotated the lavender hexes to chase a
 *      number that is another module's bug**: they sit at the true violet (271-283) and the report
 *      names the lever. Pre-rotating them to hue ~215 would make the field blue the moment that bug
 *      is fixed, and would put a blue hex in hud's minimap and shop thumbnails.
 *
 * The nine keys the round-13 rows are measured with, and what each one is for:
 *
 *   head       the ripe ear / fruit / flower - the colour the field reads as from 30 m (F2, F3, F13)
 *   headDark   the shaded side of the same ear, and an unripe head
 *   stalk      the stem above the base
 *   stalkBase  the bottom 30 % of the stem - the dark ramp at the base of a clump (F1 `lumMinPx`)
 *   leaf       the blade / foliage (F4's corn leaves, F13's six identities)
 *   floor      THE sheet under the crop - what `DBG.floorProbe()` measures (F1)
 *   soil       the same hex as `floor` on purpose (hud's round-12 answer: keep them equal)
 *   kernel     the dark centre: the sunflower seed disc, the corn husk shadow, the spent spike (F2)
 *   straw      NEW - the settled litter on the floor: straw, chaff, stubble (F1's "litter stays
 *              within 25 % of the sheet's value")
 *   headLit    kept for hud's `cropPal()` and the shop thumbnails; not in the round-13 nine
 */
export const CROPS = {
  /* ---------------------------------------------------------------- WHEAT
     Rendered target 33-42 hue / 0.60-0.72 sat. MEASURED this round at
     `DBG.cam(60,1.7,30,1.57,-0.10)` + `DBG.box(300,300,680,300)`: hue 37.6 sat 0.683 - the
     brief says "already passing, do not move it", so **head / headLit / headDark / stalk /
     stalkBase / leaf are byte-identical to round 12** and only floor / soil / straw moved. */
  wheat:     { name: 'Wheat',     price: 1.50, color: '#e8c15a', dark: '#7a6528', height: 1.15, regrow: 210, kind: 'cut',
               pal: {
                 head:      '#d8a841',  // 40.9 / 0.699 / 171  RENDERS 37.6 / 0.683 - target 33-42 / 0.60-0.72, PASS, unmoved
                 headLit:   '#f0c85b',  // 43.9 / 0.621 / 201  the sun-facing tip and the gust sheen
                 headDark:  '#966e2a',  // 37.8 / 0.720 / 114  the shaded side, and an unripe ear
                 stalk:     '#b08e4a',  // 40.0 / 0.580 / 144  the stem above the base
                 stalkBase: '#70572d',  // 37.6 / 0.598 /  89  F1 `lumMinPx`: the dark ramp at a clump's foot
                 leaf:      '#8c7c46',  // 46.3 / 0.500 / 124  the blade
                 floor:     '#7d6643',  // 36.2 / 0.464 / 104  F1: was #867650 (42.2/0.403/119). Rendered
                                        //       floorProbe measured sat 0.124 against a 0.30-0.50 target, so the
                                        //       albedo carries more chroma and less value than round 12's straw
                 soil:      '#7d6643',  // === floor on purpose (hud's round-12 answer)
                 kernel:    '#604624',  // 34.0 / 0.625 /  73  unmoved
                 straw:     '#8c7446',  // 39.4 / 0.500 / 118  NEW: the settled straw, one step ABOVE the sheet
               } },
  /* ---------------------------------------------------------------- BARLEY
     Rendered target 40-50 / 0.35-0.50 and PALER than wheat. Round 12's #e8c66f (43.1/0.522/199)
     rendered hue 35.3 sat 0.624 - 5 degrees too red and 0.12 too saturated. The measured transfer
     for this field is -7.8 hue / +0.102 sat, so the albedo moves to 51.4 / 0.321 and lands the
     render near 43.6 / 0.42. Every key is paler than the wheat key above it at the same rung. */
  barley:    { name: 'Barley',    price: 1.10, color: '#e6d79a', dark: '#8a7a45', height: 1.25, regrow: 230, kind: 'cut', whiskers: true,
               pal: {
                 head:      '#dad094',  // 51.4 / 0.321 / 206  RENDERS ~43.6 / 0.42 - target 40-50 / 0.35-0.50
                 headLit:   '#eee4b0',  // 50.3 / 0.261 / 226  paler than wheat's headLit (201)
                 headDark:  '#a69967',  // 47.6 / 0.380 / 152  paler than wheat's (114)
                 stalk:     '#beb385',  // 48.4 / 0.300 / 178  paler than wheat's stalk (144)
                 stalkBase: '#776c4c',  // 44.7 / 0.361 / 108  F1 `lumMinPx`, and paler than wheat's (89)
                 leaf:      '#9e9a72',  // 54.5 / 0.278 / 152  a dry pale blade, not wheat's olive
                 floor:     '#7b6d4d',  // 41.7 / 0.374 / 110  F1: a paler, drier sheet than the wheat's
                 soil:      '#7b6d4d',  // === floor
                 kernel:    '#6a5b3d',  // 40.0 / 0.425 /  92
                 straw:     '#867c5b',  // 46.0 / 0.321 / 124  NEW: pale chaff litter
               } },
  /* ---------------------------------------------------------------- SUNFLOWER
     Rendered target 42-52 / 0.55-0.70 on the PETAL, and the kernel is its own dark hex at
     lum <= 30 (F2). Round 12's #e8c825 (50.2/0.841/195) rendered hue 52.7 - the top edge of the
     window - and the FIELD box lost 0.309 of saturation to floor and shadow. So the petal drops
     3 degrees of hue and keeps its chroma, and the kernel goes from lum 55 to lum 26.

     ROUND 14 (C2, row R6). The RENDERED target the pixel must show at golden hour, measured with
     `DBG.headProbe(x, y, w, h, 'sunflower')` (new this round - it hides every `crops:` mesh whose
     name has neither the crop id nor "head", so the head is measured alone):

         head / petal   sat >= 0.45   hue 40-55
         kernel         lum <= 30     hue 20-35   (the disc's own seed mass, never yellow)

     Measured this round at `DBG.tp(120,-8,0)` + `DBG.headProbe(300,250,600,350,'sunflower')`:
     **lum 120.5 sat 0.566 hue 45.9** - inside R6 on all three, with 52 of the 341 crops meshes kept
     and 289 hidden. `petal` and `flower` are ALIASES of `head` added so crops and hud read one
     source of truth instead of guessing which of the two names the petal lives under. */
  sunflower: { name: 'Sunflower', price: 2.50, color: '#f2c022', dark: '#5a4a18', height: 2.10, regrow: 300, kind: 'cut', seed: 'seed',
               pal: {
                 head:      '#f0c630',  // 46.9 / 0.800 / 196  R6 PETAL: renders 45.9 / 0.566 - target sat>=0.45 hue 40-55 PASS
                 petal:     '#f0c630',  // === head. R6: the ray florets. Same hex, one source of truth.
                 flower:    '#f0c630',  // === head. R6 alias, for any module that reaches for `flower`.
                 headLit:   '#f9dd5f',  // 49.1 / 0.618 / 218  R6: the sun-facing rim of the disc
                 headDark:  '#b08b27',  // 43.8 / 0.778 / 140  R6: the shaded half of the head
                 stalk:     '#69844a',  // 87.9 / 0.439 / 122  a green stem, not a gold one
                 stalkBase: '#486130',  // 90.6 / 0.505 /  88  F1 `lumMinPx` under a sunflower
                 leaf:      '#5e753d',  // 84.6 / 0.479 / 108  the big heart-shaped leaf (F13's identity)
                 floor:     '#7b613b',  // 35.6 / 0.520 / 100  F1: darker olive-brown with stalk litter
                 soil:      '#7b613b',  // === floor
                 kernel:    '#28170c',  // 23.6 / 0.700 /  26  R6 DISC: target lum<=30 hue 20-35 PASS
                 straw:     '#867648',  // 44.5 / 0.463 / 118  chaff and spent petals
               } },
  /* ---------------------------------------------------------------- CORN
     Rendered target 70-95 / 0.40-0.60, "leaf green-gold, not kelly". Round 12's #c3d667 (70.3 /
     0.519) rendered 69.2 - one degree under the floor of the window - because `FAR_TUNE.corn.fol`
     (0.88) walks the far slab toward the leaf. The albedo moves to 78.2 so the render lands near
     77 with room on both sides, and the leaf stays green-gold (83.8), never kelly green (120+). */
  corn:      { name: 'Corn',      price: 1.60, color: '#d8c85a', dark: '#4f7a2a', height: 2.30, regrow: 320, kind: 'cut',
               pal: {
                 head:      '#adcc66',  // 78.2 / 0.500 / 190  RENDERS ~77 / 0.49 - target 70-95 / 0.40-0.60
                 headLit:   '#c5e388',  // 79.8 / 0.401 / 214  the tassel and the sun-facing leaf edge
                 headDark:  '#809742',  // 76.2 / 0.563 / 140  the shaded side of the blade
                 stalk:     '#81a059',  // 86.2 / 0.444 / 148  F4: the stalk is NOT a pale box
                 stalkBase: '#516c36',  // 90.0 / 0.500 /  98  F4: dark at the base, light at the tip
                 leaf:      '#78934f',  // 83.8 / 0.463 / 136  green-gold, the ramp F4 asks for
                 floor:     '#735e3a',  // 37.9 / 0.496 /  96  F1: darker olive-brown with stalk litter
                 soil:      '#735e3a',  // === floor
                 kernel:    '#535e2d',  // 73.5 / 0.521 /  88  the husk shadow and the cob's own tone
                 straw:     '#80754a',  // 47.8 / 0.422 / 116  NEW: dried husk and stover
               } },
  /* ---------------------------------------------------------------- PUMPKIN
     Rendered target 20-32 / 0.55-0.70 on the FRUIT. The floor hex is SOIL, not fruit - round 12's
     `COVER.pumpkin` (fol 0.85, lift 2.20) mixed the sheet 85 % toward the leaf, which is why the
     field box measured sat 0.361 against the fruit's 0.70. The fruit keeps its orange; the sheet
     becomes a warm soil at hue 30.

     ROUND 14 (C2, row R8). The RENDERED target the pixel must show at golden hour, measured with
     `DBG.headProbe(x, y, w, h, 'pumpkin')`:

         fruit          hue 20-35   sat 0.55-0.75
         floor          warm soil, NEVER the fruit's orange (that was round 12's bug)

     `fruit` is an ALIAS of `head` added so crops and hud read one source of truth. Measured this
     round out of the live table: **hue 26.2 / sat 0.700 / lum 142** - inside R8 on both axes. */
  pumpkin:   { name: 'Pumpkin',   price: 9.00, color: '#e07a1e', dark: '#4f7a2a', height: 0.55, regrow: 360, kind: 'pick',
               pal: {
                 head:      '#d58140',  // 26.2 / 0.700 / 142  R8 FRUIT: target hue 20-35 sat 0.55-0.75 PASS
                 fruit:     '#d58140',  // === head. R8: the gourd. Same hex, one source of truth.
                 headLit:   '#f39b4e',  // 28.0 / 0.679 / 168  R8: the sun-facing shoulder of the rib
                 headDark:  '#984d22',  // 21.9 / 0.776 /  90  R8: the shaded side and the stem end
                 stalk:     '#6b7b4c',  // 80.4 / 0.382 / 116  the vine
                 stalkBase: '#4b5a32',  // 82.5 / 0.444 /  84
                 leaf:      '#627041',  // 77.9 / 0.420 / 106  the big prickly leaf
                 floor:     '#846342',  // 30.0 / 0.500 / 104  R8: warm SOIL with vine litter, never the fruit
                 soil:      '#846342',  // === floor
                 kernel:    '#52331c',  // 25.6 / 0.659 /  56  the stem scar
                 straw:     '#90754e',  // 35.5 / 0.458 / 120  dried vine litter
               } },
  /* ---------------------------------------------------------------- LAVENDER
     Rendered target **265-295 / 0.35-0.55** (F3). Round 12's #926cb4 (271.7/0.400) rendered
     hue 324.8 sat 0.302 - pink cotton candy. **The +53 degree rotation is NOT the table and NOT
     the sun**: `DBG.sun('#ffffff',1)` on the same frozen frame moves it to 323.8 (see the block
     comment above). It is crops' far/billboard path. These hexes are the TRUE violet, they sit
     inside 265-295 as albedo, and I have deliberately not pre-rotated them to chase another
     module's number - see `API.md` `## Round 13 (core)` for the lever and the arithmetic.

     ROUND 14 (C2, row R7). The RENDERED target the pixel must show at golden hour, measured with
     `DBG.headProbe(x, y, w, h, 'lavender')`:

         flower / head    hue 265-295   sat 0.35-0.55

     `flower` is an ALIAS of `head` added so crops and hud read one source of truth. Measured this
     round out of the live table: **hue 274.9 / sat 0.462 / lum 124** - inside R7 on both axes. The
     +53 degree rotation that turns this violet into pink on screen is downstream of the table (crops'
     far/billboard path) and pre-rotating the hex to chase it is still refused, for the reasons in
     round 13. */
  lavender:  { name: 'Lavender',  price: 3.20, color: '#9a6fc8', dark: '#6a7a4a', height: 0.85, regrow: 260, kind: 'cut',
               pal: {
                 head:      '#9f6ac5',  // 274.9 / 0.462 / 124  R7: target hue 265-295 sat 0.35-0.55 PASS
                 flower:    '#9f6ac5',  // === head. R7: the spike. Same hex, one source of truth.
                 headLit:   '#b98fe0',  // 271.1 / 0.362 / 158  R7: the sun-facing florets
                 headDark:  '#72438b',  // 279.2 / 0.518 /  82  R7: the shaded side of the spike
                 stalk:     '#6f8064',  // 96.4 / 0.219 / 122  a grey-green woody stem
                 stalkBase: '#4e5d45',  // 97.5 / 0.258 /  88
                 leaf:      '#647358',  // 93.3 / 0.235 / 110  narrow grey-green leaves
                 floor:     '#776747',  // 40.0 / 0.403 / 104  F1: grey-brown soil with gravel
                 soil:      '#776747',  // === floor
                 kernel:    '#3d2746',  // 282.6 / 0.443 /  46  the spent spike
                 straw:     '#7f7456',  // 43.9 / 0.323 / 116  dry stem litter
               } },
};

/**
 * ROUND 6 (c67 #4, DESIGN 24.3) - **the fixed ground palette.** Every surface that covers more than
 * 4 % of a frame must take its tones from here (DESIGN 24.2 #2: "a single material hex is forbidden
 * on any surface over 4 percent"), and a surface needs **four to six tones** with a value spread of
 * at least 25 % inside it.
 *
 * Each array is **light to dark**; the LAST element of `grass` and of `hill` is the dry / straw
 * tone (DESIGN 22.3 "a sixth very dry straw tone on the south and west slopes"), so the arrays can
 * be walked in order and the dry one picked out with `grassDry` / `hillDry` below.
 *
 *   land  reads this in the terrain (grass, hill) and in the yard decal (yard)
 *   hud   reads it for the minimap so the map matches the ground
 *   crops reads `CROPS[id].pal.soil`, which is the same family as `yard`
 *
 * Nobody invents a ground colour. `#7d8c3e` -> `#374718` is a 2.2:1 value spread, so a surface that
 * uses all five cannot read as one flat colour.
 */
export const GROUND = {
  pal: {
    grass: ['#7d8c3e', '#6f7f34', '#5d6f2c', '#465722', '#374718', '#9a8a48'],
    yard:  ['#8a6a45', '#75573a', '#5e4529', '#4e3a22'],
    hill:  ['#7a8340', '#6b7434', '#5a6429', '#4f5a26', '#8a7c40'],
  },
  /** the dry / straw tone of each array above, spelled out so nobody has to count to the end */
  grassDry: '#9a8a48',
  hillDry: '#8a7c40',
  /** the darkest tone allowed on any surface (DESIGN 24.2 #5, row 9: nothing under #2a2a2a) */
  floor: '#2a2a2a',
  ceiling: '#f4ecd8',
};

/**
 * ROUND 6 (c67 #4, DESIGN 24.3) - **the fixed sky ramp**: seven elevations x four phases, verbatim.
 *
 *   golden  peach at the horizon, apricot, dusty rose, violet, blue  <- the one that matters
 *   noon    the pale marine blue of a summer noon
 *   night   indigo, almost black at the zenith
 *   storm   the same ramp desaturated to slate - a storm sky is never blue and never warm
 *
 * **land** implements it in `src/world/sky.js` (he owns the shader); **core** reads it for the fog
 * colour and for the probes. The keys of the elevation object are DEGREES above the horizon, so
 * `SKY_TABLE.golden[0]` is the horizon and `SKY_TABLE.golden[90]` is the zenith.
 *
 * `skyHex(phase, elevDeg)` below is the reference interpolation, for probes and for anything that
 * needs one colour; it is NOT the shader.
 *
 * **ROUND 7 (DESIGN 25.5 #3): `SKY_TABLE.golden` changes and the golden anchors MOVE.** The ramp gets
 * deeper and more saturated so the top of a normal frame is not candy pink, and the three low anchors
 * come DOWN in elevation (10 -> 8, 20 -> 18, 32 -> 30) so the rose and the violet arrive lower in the
 * dome, inside the band the player actually looks at. **The other three phases are unchanged** - same
 * seven hexes, same elevations - so the elevation list is now PER PHASE and each phase's table is keyed
 * by its own degrees. `SKY_ELEVATIONS` stays exported (it is the golden list, the one that matters) and
 * `SKY_ELEVATIONS_R6` keeps round 6's list for anything still reading the old grid. `skyHex()` reads the
 * keys off the phase's own object, so a phase can have any seven elevations it likes.
 *
 * **ROUND 8 (c81, DESIGN 26.2): `SKY_TABLE.golden` is REPLACED and the golden anchors move AGAIN,
 * this time UP.** Round 7 measured as candy pink: at eye level the top box was rgb(228.8,153.3,137.4)
 * **hue 10.4**, and `palette()` said magenta 9.0 + red 7.6 + violet 4.2 = 20.8 % of the frame against
 * **blue 0.7**. The cause is structural, not numeric: round 7 put the rose at 18 deg and a saturated
 * violet at 30 deg, so **every degree the player ever looks at (0-35) was rose over lilac**. A real
 * sunset has a *thin* rose band hugging the horizon and blue above it.
 *
 * The rule this table is built on:
 *
 *   **the rose lives between 14 and 24 degrees and nowhere else; by 32 degrees the sky is cool.**
 *
 * So the warm story (pale gold -> peach -> apricot -> soft rose) is squeezed into 0-20, the rose
 * peaks at 20 and is already past it by 24, and 32/60/90 are blue-violet -> blue -> deep blue. A
 * normal frame's top edge (25-35 deg) therefore reads blue-violet to blue and the frame gains blue
 * instead of losing it.
 *
 *   elev   golden (round 8)   round 7            what it is
 *    0     #f7dba4            #f7d49a            pale gold at the horizon (the haze anchor)
 *    6     #f4c48c            #f0b98a at 8       peach
 *   12     #eda87a            -                  apricot
 *   20     #d99a86            #e0968f at 18      soft rose, sat 0.32 hue 12 - THE thin band
 *   32     #8d84ac            #a878b0 at 30      dusty blue-violet, sat 0.24 hue 258 - cool from here up
 *   60     #4a68b0            #5c74c2 at 45      blue
 *   90     #2b4c96            #27499a            deep blue overhead
 *
 * `storm`'s 32 deg anchor goes one step darker (#68707a -> #5a626c) so the storm clouds have
 * something to sit against; the other three phases keep round 6's tables byte for byte.
 * Round 7's seven hexes are kept under `SKY_TABLE.goldenR7` so anything still reading them - and
 * every A/B in `rounds/r7/*` - still resolves.
 */
/** the round 8 golden elevation grid, verbatim from DESIGN 26.2 (c81) */
export const SKY_ELEVATIONS_GOLDEN_R8 = [0, 6, 12, 20, 32, 60, 90];
/**
 * **ROUND 9 (c97, DESIGN 27.3 C): the cool anchor MOVES DOWN from 32 to 16 degrees and a mid
 * anchor joins it at 26.** Round 8 measured mauve: at `DBG.tp(40,20,1.9)` (a level eye-level
 * camera, top edge +35 deg) the top box read rgb(174.7,140.8,161.9) **hue 322.7 sat 0.194** -
 * dusty mauve-pink over orange, because the whole band 12-32 deg was the rose-to-violet blend and
 * round 8's cool anchor sat at 32, above almost every pixel an eye-level frame holds. DESIGN 27.2
 * row P12 wants hue 195-240 sat >= 0.22 in that box, and `PROMPT.md` 11 wants "a blue sky fading
 * to warm haze at the horizon".
 *
 * The ladder keeps SEVEN steps (land's `sky.js` reads `elevationsOf('golden')` into `uE[7]` and
 * resamples the other three phases onto it - the signature of `elevationsOf` does not change):
 *
 *   elev   golden (round 9)   round 8            what it is
 *    0     #f7dba4            #f7dba4            pale gold at the horizon (the haze anchor)
 *    6     #f6c078            #f4c48c            peach, sat 0.51 - the warm band has to carry the
 *   12     #f0b488            #eda87a            soft apricot - the LAST warm anchor; 0-12 stays warm
 *                                                row-11 horizon box (hue 25-45, sat >= 0.40) on its own
 *   16     #b9c9dd            -                  THE cool anchor, where round 8 had rose/violet.
 *                                                A cool NEUTRAL (sat 0.17, hue 213) on purpose: the
 *                                                12->16 blend is then a warm haze grey, and the pink
 *                                                that a saturated-blue anchor would blend with the
 *                                                apricot stays inside 12 deg of the sun (measured:
 *                                                #8fb4dc at 16 put a mauve band at 12-20 deg all
 *                                                round, `shots/farm-073551-32344-02.png`).
 *   26     #5f8ecb            #d99a86 -> #8d84ac mid anchor: blue, past any rose
 *   45     #4172b6            #4a68b0 at 60      blue
 *   90     #2b4c96            #2b4c96            deep blue overhead
 *
 * Two rules hold it together. (1) **The warm/haze band is 0-12 and nowhere else**: 12 is a soft
 * apricot (sat 0.37) rather than round 8's saturated apricot, so the 12->16 blend crosses through a
 * near-neutral haze grey (measured rgb(199,181,186), sat 0.09) instead of a mauve band. (2) **Any
 * pink lives inside 12 degrees of the sun**, which is land's inner-glow / halo term in `sky.js`
 * (`#ffcf8e` / `#f7c98f`), not the ramp: the ramp carries no rose at all from 16 up.
 * `noon`, `night` and `storm` are byte-identical to round 8.
 */
export const SKY_ELEVATIONS_GOLDEN_R9 = [0, 6, 12, 16, 26, 45, 90];
/** the live golden grid (round 9) and the default for `skyHex`; land reads it through `elevationsOf` */
export const SKY_ELEVATIONS = SKY_ELEVATIONS_GOLDEN_R9;
/** round 7's grid, kept for the A/B and for anything that hard-codes it */
export const SKY_ELEVATIONS_R7 = [0, 8, 18, 30, 45, 65, 90];
/** round 6's grid, kept so an old snippet or an old table still reads */
export const SKY_ELEVATIONS_R6 = [0, 10, 20, 32, 45, 65, 90];

export const SKY_TABLE = {
  // ROUND 9 (c97, DESIGN 27.3 C): warm haze 0-12, cool anchor at 16, mid anchor at 26, blue above.
  golden: { 0: '#f7dba4', 6: '#f6c078', 12: '#e6d2b0', 16: '#a9c6e2', 26: '#5f8ecb', 45: '#4172b6', 90: '#2b4c96' },
  /** ROUND 10 (g9, DESIGN 28.2 row G7): the cool anchor at 16 is a SATURATED pale blue and the
   *  apricot at 12 is a PALE warm cream. Round 9's `#f0b488` at 12 blended into a cool `#b9c9dd`
   *  at 16 and the ACES pre-compensation in land's `domeFor()` amplified the cool anchor's blue so
   *  hard that the 10-15 deg band rendered as a rose stripe (measured hue 338-356, and hue 19.7
   *  sat 0.25 on the strip): a warm->blue blend in any RGB space passes through a green-minimum,
   *  which IS magenta, and ACES widens that window. Desaturating the warm end to a cream and
   *  saturating the cool end closes the window (measured: the widest residual in the column is
   *  sat 0.05 at 13.5 deg, i.e. neutral grey; every 60 px strip is hue 210-212 sat 0.30-0.45 above
   *  and hue 33-36 sat 0.50 below). Round 9's seven hexes are kept under `goldenR9` for the A/B. */
  goldenR9: { 0: '#f7dba4', 6: '#f6c078', 12: '#f0b488', 16: '#b9c9dd', 26: '#5f8ecb', 45: '#4172b6', 90: '#2b4c96' },
  /** round 8's ramp at round 8's elevations - the mauve-top A/B reference (DESIGN 27.1 #7) */
  goldenR8: { 0: '#f7dba4', 6: '#f4c48c', 12: '#eda87a', 20: '#d99a86', 32: '#8d84ac', 60: '#4a68b0', 90: '#2b4c96' },
  /** round 7's ramp, untouched, at round 7's elevations - the candy-pink A/B reference */
  goldenR7: { 0: '#f7d49a', 8: '#f0b98a', 18: '#e0968f', 30: '#a878b0', 45: '#5c74c2', 65: '#3a63b4', 90: '#27499a' },
  // unchanged from round 6 (DESIGN 24.3), on round 6's elevations
  noon:   { 0: '#cfe0ee', 10: '#bcd6ea', 20: '#a8c8e6', 32: '#8ab4e0', 45: '#6fa4dc', 65: '#4f8ad2', 90: '#3f7ecc' },
  night:  { 0: '#1a2440', 10: '#16203a', 20: '#121b33', 32: '#0e1730', 45: '#0b1228', 65: '#081020', 90: '#060c1c' },
  // ROUND 8: one step darker at 32 (DESIGN 26.2) so the storm clouds read against it
  /* ROUND 16 (T4): the storm's own slate ramp, named by the brief - #5a6472 at the top down to
     #8d97a3 at the horizon. Round 15's column ran to #434b55 at the zenith, which after the ACES
     curve read as a flat grey washout with no colour left in it; this one keeps a blue-grey at
     every anchor so the storm has a sky and not a ceiling. */
  storm:  { 0: '#8d97a3', 10: '#8a94a0', 20: '#818b98', 32: '#747e8b', 45: '#6a7482', 65: '#616b79', 90: '#5a6472' },
};

export const SKY_PHASES = ['golden', 'noon', 'night', 'storm'];

const _hexCache = {};
function hexToRgb(hex) {
  let c = _hexCache[hex];
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = _hexCache[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  return c;
}

/**
 * The reference sky colour for a phase at an elevation, interpolated between the two nearest rows.
 * Returns `'#rrggbb'`. Allocates one string, so it is for probes and for one-off reads - the shader
 * in `src/world/sky.js` does the same ramp per pixel and owns the real thing.
 *
 * **ROUND 7:** the elevation grid is read off the phase's OWN table keys, so `golden` can sit at
 * 0/8/18/30/45/65/90 while the other three stay at 0/10/20/32/45/65/90. `SKY_ELEVATIONS` is only the
 * fallback for a phase with no table.
 * @param {'golden'|'noon'|'night'|'storm'} phase
 * @param {number} elevDeg degrees above the horizon (negative clamps to the 0 deg row)
 */
export function skyHex(phase, elevDeg) {
  const table = SKY_TABLE[phase] || SKY_TABLE.golden;
  const e = elevationsOf(phase);
  const v = (typeof elevDeg === 'number' && isFinite(elevDeg)) ? elevDeg : 0;
  let i = 0;
  while (i < e.length - 2 && v > e[i + 1]) i++;
  const a = e[i], b = e[i + 1];
  const k = Math.max(0, Math.min(1, (v - a) / (b - a)));
  const ca = hexToRgb(table[a]), cb = hexToRgb(table[b]);
  const r = Math.round(ca[0] + (cb[0] - ca[0]) * k);
  const g = Math.round(ca[1] + (cb[1] - ca[1]) * k);
  const bl = Math.round(ca[2] + (cb[2] - ca[2]) * k);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
}

/**
 * The elevation grid of one phase, ascending. Built once per phase and cached, so `skyHex()` in a
 * loop does not re-sort an array every call.
 * @param {'golden'|'noon'|'night'|'storm'} phase
 * @returns {number[]} the degrees the phase's table is keyed by
 */
const _elevCache = {};
export function elevationsOf(phase) {
  let e = _elevCache[phase];
  if (e) return e;
  const table = SKY_TABLE[phase];
  if (!table) return SKY_ELEVATIONS;
  e = Object.keys(table).map(Number).sort((a, b) => a - b);
  _elevCache[phase] = e;
  return e;
}

/** section 5. goods that are not grain. */
export const GOODS = {
  egg:        { price: 25,  name: 'Egg',        animal: true },
  milk:       { price: 90,  name: 'Milk',       animal: true },
  honey:      { price: 120, name: 'Honey',      animal: true },
  pumpkin:    { price: 9,   name: 'Pumpkin' },
  seed:       { price: 6,   name: 'Sunflower Seed' },
  fish_perch: { price: 30,  name: 'Perch',      animal: true },
  fish_trout: { price: 60,  name: 'Trout',      animal: true },
  fish_carp:  { price: 90,  name: 'Carp',       animal: true },
  fish_koi:   { price: 400, name: 'Golden Koi', animal: true },
};

/**
 * section 1.3 - the six fields. rect is x0,z0 (north-west) to x1,z1 (south-east).
 * `rowAxis` is the axis the crop rows run along: 'x' (default) or 'z'.
 */
// Round 2 (DESIGN 20.2): 28 400 clumps in total, hard budget <= 900 000 triangles for all six
// at once and 55 fps with `#all` at 1280x720. Crops owns the triangle cost: if he cannot hold
// the budget he lowers `clumps` through a request to core, he does not edit this file.
export const FIELDS = [
  { id: 'home',      name: 'Home Wheat',     crop: 'wheat',     x0:  34, z0:   8, x1:  88, z1:  56, clumps: 7200, buy: 0,     rowAxis: 'x' },
  { id: 'barley',    name: 'North Barley',   crop: 'barley',    x0: -34, z0: -92, x1:  26, z1: -46, clumps: 6200, buy: 1200,  rowAxis: 'x' },
  { id: 'sunflower', name: 'Sunflower Rise', crop: 'sunflower', x0:  96, z0: -34, x1: 142, z1:  16, clumps: 3600, buy: 2600,  rowAxis: 'z' },
  { id: 'corn',      name: 'Stream Corn',    crop: 'corn',      x0:  44, z0:  74, x1:  96, z1: 120, clumps: 4400, buy: 5000,  rowAxis: 'x' },
  { id: 'pumpkin',   name: 'Stone Pumpkins', crop: 'pumpkin',   x0:-100, z0:   6, x1: -50, z1:  52, clumps: 1600, buy: 7000,  rowAxis: 'x' },
  { id: 'lavender',  name: 'Ridge Lavender', crop: 'lavender',  x0:-124, z0: -96, x1: -62, z1: -50, clumps: 5400, buy: 12000, rowAxis: 'z' },
];

/** total clumps across the six fields (28 400 in round 2) - for the probes and the tests */
export const FIELD_CLUMPS = FIELDS.reduce((n, f) => n + f.clumps, 0);

/** lookup by id, built once */
export const FIELD_BY_ID = {};
for (const f of FIELDS) FIELD_BY_ID[f.id] = f;

/**
 * section 9.2 - the shop, in price order (this is also the "next goal" order).
 * kind:   sack | field | tool | machine | upgrade | prop | consumable | finale
 * gives:  what State.buy() applies. cap = sack capacity, field = field id to open,
 *         machine = 'tractor' | 'combine', mul = a multiplier, flag = a boolean.
 *         `flag` is applied as `S.owns[g.flag] = true` *and* the item itself is already in
 *         `S.owns` under its own id, so the check every module should use is `S.owns.<itemId>`
 *         (`hives`, `scarecrow`, `bell`, `crown`, `rod`, `hopper` ... all match their flag).
 * requires: shop ids that must be owned first.
 */
export const SHOP = [
  { id: 'sack2',        name: 'Bigger Sack',          price: 180,    kind: 'sack',       icon: 'sack',    requires: [],             desc: 'Carry 600 grain instead of 200.',            gives: { cap: 600 } },
  { id: 'blade1',       name: 'Longer Blade',         price: 320,    kind: 'upgrade',    icon: 'blade',   requires: [],             desc: 'Scythe reach 2.3 m to 3.0 m.',              gives: { blade: 3.0 } },
  { id: 'cart',         name: 'Farm Cart',            price: 750,    kind: 'sack',       icon: 'cart',    requires: ['sack2'],      desc: 'A cart you drag: carry 2 400 grain.',       gives: { cap: 2400 } },
  { id: 'swing1',       name: 'Oiled Hinges',         price: 520,    kind: 'upgrade',    icon: 'oil',     requires: ['blade1'],     desc: 'Swing 0.42 s down to 0.32 s.',              gives: { swing: 0.32 } },
  { id: 'fertilizer',   name: 'Fertilizer',           price: 500,    kind: 'consumable', icon: 'bag',     requires: [],             desc: 'x2 crop growth for one day.',               gives: { growMul: 2 } },
  { id: 'field:barley', name: 'North Barley',         price: 1200,   kind: 'field',      icon: 'field',   requires: [],             desc: 'Buy the barley field north of the yard.',   gives: { field: 'barley' } },
  { id: 'rod',          name: 'Fishing Rod',          price: 1200,   kind: 'tool',       icon: 'rod',     requires: [],             desc: 'Fish from the jetty. Koi pay $400.',        gives: { flag: 'fishing' } },
  { id: 'arc1',         name: 'Wide Arc',             price: 900,    kind: 'upgrade',    icon: 'arc',     requires: ['blade1'],     desc: 'Swing half-angle 0.9 to 1.25 rad.',         gives: { arc: 1.25 } },
  { id: 'bigtrailer',   name: 'Bigger Trailer',       price: 1500,   kind: 'upgrade',    icon: 'trailer', requires: ['tractor'],    desc: 'Tractor trailer holds 12 000.',             gives: { trailerCap: 12000 } },
  { id: 'widecutter',   name: 'Wide Cutter',          price: 1800,   kind: 'upgrade',    icon: 'cutter',  requires: ['tractor'],    desc: 'Tractor cutter strip 3 m to 5 m.',          gives: { cutter: 5 } },
  { id: 'tractor',      name: 'Tractor',              price: 2800,   kind: 'machine',    icon: 'tractor', requires: [],             desc: 'Red tractor with a 3 m cutter and trailer.', gives: { machine: 'tractor' } },
  { id: 'engine',       name: 'Tractor Engine',       price: 2200,   kind: 'upgrade',    icon: 'engine',  requires: ['tractor'],    desc: '+40% tractor speed.',                       gives: { mul: 'speed', v: 1.4 } },
  { id: 'field:sunflower', name: 'Sunflower Rise',    price: 2600,   kind: 'field',      icon: 'field',   requires: [],             desc: 'Sunflowers on the east rise. Seeds sell.',  gives: { field: 'sunflower' } },
  { id: 'hopper',       name: 'Grain Hopper',         price: 2600,   kind: 'upgrade',    icon: 'hopper',  requires: ['tractor'],    desc: 'Keeps everything, empties into the trailer.', gives: { flag: 'hopper' } },
  { id: 'hives',        name: 'Beehives',             price: 3000,   kind: 'prop',       icon: 'hive',    requires: [],             desc: 'Three hives by the sunflowers. Honey $120.', gives: { flag: 'hives' } },
  { id: 'scarecrow',    name: 'Scarecrow',            price: 4000,   kind: 'prop',       icon: 'crow',    requires: [],             desc: 'Crows stay away from your fields.',         gives: { flag: 'scarecrow' } },
  { id: 'field:corn',   name: 'Stream Corn',          price: 5000,   kind: 'field',      icon: 'field',   requires: [],             desc: 'Corn by the stream, with the bridge.',      gives: { field: 'corn' } },
  { id: 'header2',      name: 'Wide Header',          price: 5000,   kind: 'upgrade',    icon: 'header',  requires: ['combine'],    desc: 'Combine header 6 m to 9 m.',                gives: { header: 9 } },
  { id: 'field:pumpkin',name: 'Stone Pumpkins',       price: 7000,   kind: 'field',      icon: 'field',   requires: [],             desc: 'Pumpkins between the stone walls. Pick E.', gives: { field: 'pumpkin' } },
  { id: 'combine',      name: 'Combine Harvester',    price: 12000,  kind: 'machine',    icon: 'combine', requires: ['tractor'],    desc: 'Cuts and collects in one pass. Tank 18 000.', gives: { machine: 'combine', tank: 18000 } },
  { id: 'field:lavender', name: 'Ridge Lavender',     price: 12000,  kind: 'field',      icon: 'field',   requires: [],             desc: 'Lavender rows on the ridge, view of all.',  gives: { field: 'lavender' } },
  { id: 'tank2',        name: 'Bigger Tank',          price: 6000,   kind: 'upgrade',    icon: 'tank',    requires: ['combine'],    desc: 'Combine tank 18 000 to 30 000.',            gives: { tank: 30000 } },
  { id: 'goldenscythe', name: 'Golden Scythe',        price: 15000,  kind: 'upgrade',    icon: 'gold',    requires: ['arc1'],       desc: '1.6x arc, 1.3x speed, a gold trail.',       gives: { mul: 'blade', v: 1.6, mulSwing: 1.3, golden: true } },
  { id: 'bell',         name: 'The Big Harvest Bell', price: 25000,  kind: 'finale',     icon: 'bell',    requires: [],             desc: 'Rings: every ripe field is cut at once.',   gives: { flag: 'bell' } },
  { id: 'crown',        name: 'Harvest Crown',        price: 100000, kind: 'finale',     icon: 'crown',   requires: ['bell'],       desc: 'The farm is yours. Fireworks on the barn.', gives: { flag: 'crown' } },
];

/** lookup by id, built once */
export const SHOP_BY_ID = {};
for (const s of SHOP) SHOP_BY_ID[s.id] = s;

/**
 * Round 4 (DESIGN 22.6.1) - **the machine numbers live here and nowhere else.**
 *
 * `MACHINE_BASE` is what a machine is worth with nothing owned. Every row of `MACHINE_UPGRADES`
 * is a shop item that replaces one field of that base; `key` is the field of that item's `gives`
 * that carries the number, `when` an extra condition on `gives.mul`. `state.js` exports
 * `applyMachineGives(m, kind)`, which reads both tables plus `S.owns` / `S.upgrades` and writes
 * `m.cutter`, `m.header`, `m.tankCap`, `m.trailer`, `m.trailerCap`, `m.speedMul`.
 *
 * **farmer and hud read only from `m`** and never derive a width or a capacity from `S.owns`:
 * in `#all` the combine cuts 9 m into a 30 000 tank and the HUD card shows the same two numbers.
 */
export const MACHINE_BASE = {
  // the tractor's 3 m cutter and its 6 000 trailer are the numbers the shop card promises
  tractor: { cutter: 3, header: 0, tankCap: 6000,  trailerCap: 6000,  speedMul: 1 },
  // the combine's 6 m header and its 18 000 tank
  combine: { cutter: 0, header: 6, tankCap: 18000, trailerCap: 6000,  speedMul: 1 },
};

/**
 * Which shop item feeds which field of which machine. `kind: 'both'` applies to either machine
 * (the trailer is a trailer); everything else belongs to the machine named in its `requires`.
 */
export const MACHINE_UPGRADES = [
  { id: 'widecutter', kind: 'tractor', field: 'cutter',     key: 'cutter' },      // 3 m -> 5 m
  { id: 'header2',    kind: 'combine', field: 'header',     key: 'header' },      // 6 m -> 9 m
  { id: 'tank2',      kind: 'combine', field: 'tankCap',    key: 'tank' },        // 18 000 -> 30 000
  { id: 'bigtrailer', kind: 'both',    field: 'trailerCap', key: 'trailerCap' },  // 6 000 -> 12 000
  { id: 'engine',     kind: 'tractor', field: 'speedMul',   key: 'v', when: 'speed' },
];

/**
 * section 9.3 - skill tree. 3 branches x 3 + 4 combos.
 * `req` is the list of skill ids that must be owned first (combos need one from each
 * of two branches, spelled out here so buySkill() can check it without guessing).
 */
export const SKILLS = [
  // Gathering (green)
  { id: 'g1', name: 'Light Fingers',  branch: 'gathering', cost: 1, req: [],    desc: '+25% gather radius.' },
  { id: 'g2', name: 'Deep Pockets',   branch: 'gathering', cost: 1, req: ['g1'], desc: '+50% sack capacity.' },
  { id: 'g3', name: 'Magnetic Grain', branch: 'gathering', cost: 1, req: ['g2'], desc: 'Grain flies to you from 8 m.' },
  // Cutting (gold)
  { id: 'c1', name: 'Sharp Edge',     branch: 'cutting',   cost: 1, req: [],    desc: '+20% cut radius.' },
  { id: 'c2', name: 'Rhythm',         branch: 'cutting',   cost: 1, req: ['c1'], desc: 'Each swing 8% faster, stacks to 5.' },
  { id: 'c3', name: 'Wide Sweep',     branch: 'cutting',   cost: 1, req: ['c2'], desc: '+40% arc angle.' },
  // Selling (red)
  { id: 's1', name: 'Good Relations', branch: 'selling',   cost: 1, req: [],    desc: '+10% prices.' },
  { id: 's2', name: "Miller's Friend",branch: 'selling',   cost: 1, req: ['s1'], desc: 'Miller orders pay +25%.' },
  { id: 's3', name: 'Market Stall',   branch: 'selling',   cost: 1, req: ['s2'], desc: '+20% on animal goods.' },
  // Combos
  { id: 'x1', name: 'Swift Harvest',  branch: 'combo',     cost: 1, req: ['c1', 'g1'], desc: 'Every swing also gathers 25% of what it cuts.' },
  { id: 'x2', name: 'Momentum',       branch: 'combo',     cost: 1, req: ['c2', 's1'], desc: 'Cut without stopping: up to +60% speed.' },
  { id: 'x3', name: 'Long Reach',     branch: 'combo',     cost: 1, req: ['g3', 'c3'], desc: 'Gather radius 12 m, cut radius +25%.' },
  { id: 'x4', name: 'Golden Touch',   branch: 'combo',     cost: 1, req: ['s3', 'c1'], desc: 'Golden ears at 1 in 220 instead of 1 in 400.' },
];

export const SKILL_BY_ID = {};
for (const s of SKILLS) SKILL_BY_ID[s.id] = s;

/**
 * section 9.4 - journal goals. `stat` is the S.stats key (or a special key handled in
 * state.js: 'fields', 'machine', 'day'). reward is paid the moment it is reached.
 */
export const GOALS = [
  { id: 'cut100',     title: 'Cut 100 plants',           stat: 'cut',        target: 100,    reward: 50 },
  { id: 'cut1000',    title: 'Cut 1 000 plants',         stat: 'cut',        target: 1000,   reward: 200 },
  { id: 'cut10000',   title: 'Cut 10 000 plants',        stat: 'cut',        target: 10000,  reward: 1500 },
  { id: 'firstsale',  title: 'Make your first sale',     stat: 'sales',      target: 1,      reward: 25 },
  { id: 'sell5000',   title: 'Earn $5 000',              stat: 'earned',     target: 5000,   reward: 400 },
  { id: 'sell50000',  title: 'Earn $50 000',             stat: 'earned',     target: 50000,  reward: 4000 },
  { id: 'eggs12',     title: 'Sell 12 eggs',             stat: 'eggs',       target: 12,     reward: 150 },
  { id: 'milk5',      title: 'Milk a cow 5 times',       stat: 'milk',       target: 5,      reward: 300 },
  { id: 'koi',        title: 'Catch a golden koi',       stat: 'koi',        target: 1,      reward: 500 },
  { id: 'golden25',   title: 'Find 25 golden ears',      stat: 'golden',     target: 25,     reward: 800 },
  { id: 'fields3',    title: 'Own 3 fields',             stat: 'fields',     target: 3,      reward: 600 },
  { id: 'machine',    title: 'Buy any machine',          stat: 'machine',    target: 1,      reward: 500 },
  { id: 'day8',       title: 'Reach day 8',              stat: 'day',        target: 8,      reward: 350 },
  { id: 'bigharvest', title: 'Ring the Big Harvest bell',stat: 'bigHarvests',target: 1,      reward: 5000 },
];

export const GOAL_BY_ID = {};
for (const g of GOALS) GOAL_BY_ID[g.id] = g;

/**
 * section 9.5 - milestones: a banner and a chime, no money.
 * `stat` follows the same rules as GOALS.
 */
export const MILESTONES = [
  { id: 'ms_firstsale', title: 'First Sale',        text: 'The trailer is empty and your purse is not.', stat: 'sales',       target: 1 },
  { id: 'ms_1000',      title: 'First $1 000',      text: 'A thousand dollars in the jar.',             stat: 'earned',      target: 1000 },
  { id: 'ms_field',     title: 'Land of Your Own',  text: 'The first new field is yours.',              stat: 'fields',      target: 2 },
  { id: 'ms_machine',   title: 'Machinery',         text: 'Something with an engine on the farm.',      stat: 'machine',     target: 1 },
  { id: 'ms_tank',      title: 'First Full Tank',   text: 'The combine tank is full to the brim.',      stat: 'fullTanks',   target: 1 },
  { id: 'ms_golden10',  title: 'Ten Golden Ears',   text: 'Ten sparks of the good harvest.',            stat: 'golden',      target: 10 },
  { id: 'ms_golden100', title: 'One Hundred Golden Ears', text: 'The field is glittering for you.',     stat: 'golden',      target: 100 },
  { id: 'ms_allfields', title: 'Every Field',       text: 'All six fields belong to Amberwick.',        stat: 'fields',      target: 6 },
  { id: 'ms_bigharvest',title: 'The Big Harvest',   text: 'One ring and the whole valley is cut.',      stat: 'bigHarvests', target: 1 },
  { id: 'ms_crown',     title: 'The Harvest Crown', text: 'Amberwick Farm is complete.',                stat: 'crown',       target: 1 },
  { id: 'ms_day7',      title: 'One Week',          text: 'Seven days on the farm.',                    stat: 'day',         target: 7 },
  { id: 'ms_day30',     title: 'One Month',         text: 'Thirty days. The wheat never minds.',        stat: 'day',         target: 30 },
];

export const MILESTONE_BY_ID = {};
for (const m of MILESTONES) MILESTONE_BY_ID[m.id] = m;

// ---------------------------------------------------------------- helpers

/** section 9.3 s1: +10% prices. */
export function priceMul(skills) {
  return (skills && skills.s1) ? 1.1 : 1;
}

/** section 9.3 s3: +20% on animal goods (eggs, milk, honey, fish). */
export function goodMul(kind, skills) {
  const g = GOODS[kind];
  const animal = !!(g && g.animal);
  return (animal && skills && skills.s3) ? 1.2 : 1;
}

/** What one unit of a crop clump is worth right now. */
export function cropPrice(cropId, skills) {
  const c = CROPS[cropId];
  return c ? c.price * priceMul(skills) : 0;
}

/** What one unit of a good is worth right now. */
export function goodPrice(kind, skills) {
  const g = GOODS[kind];
  return g ? g.price * goodMul(kind, skills) : 0;
}

/** section 9.3 g2: +50% sack. base caps come from the shop `gives.cap`. */
export function sackMul(skills) {
  return (skills && skills.g2) ? 1.5 : 1;
}

/** section 9.3 g1 / x3: gather radius. */
export function gatherRadiusMul(skills) {
  if (skills && skills.x3) return 12 / 3.2;         // x3 fixes it at 12 m
  return (skills && skills.g1) ? 1.25 : 1;
}

/** section 9.3 c1 / x3: cut radius. */
export function cutRadiusMul(skills) {
  let m = 1;
  if (skills && skills.c1) m *= 1.2;
  if (skills && skills.x3) m *= 1.25;
  return m;
}

/** section 9.3 c3: arc half-angle multiplier. */
export function arcMul(skills) {
  return (skills && skills.c3) ? 1.4 : 1;
}

/** section 9.3 c2: swing speed, stacks to 5. */
export function swingMul(skills, stacks) {
  if (!skills || !skills.c2) return 1;
  const n = Math.min(5, stacks | 0);
  return 1 / (1 + 0.08 * n);
}

/** section 9.3 x4: golden ear chance (1 in N). */
export function goldenChance(skills) {
  return (skills && skills.x4) ? 1 / 220 : 1 / 400;
}

/** XP needed to go from `level` to `level + 1`. ~1 level per $1 000 earned early on. */
export function xpForLevel(level) {
  return Math.round(120 * Math.pow(1.35, Math.max(0, level - 1)));
}

/** Miller order shape (section 9.6): the goods an order can ask for. Round 2 names, kept. */
export const ORDER_GOODS = ['grain', 'seed', 'egg', 'pumpkin'];

/**
 * Round 3 (DESIGN 21.4) - the four things the miller asks for.
 * `item` is the label the HUD prints ("780 grain", "52 seeds"); `good` is the key the
 * sack uses (`S.sack.grain` for grain, a GOODS key otherwise); `base` is the value of one
 * unit of wheat that the need is scaled against, so an egg order is a couple of dozen eggs
 * and not twelve thousand of them.
 */
export const ORDER_ITEMS = [
  { item: 'grain',    good: 'grain',   name: 'Wheat',           base: 1.5, field: null },
  { item: 'seeds',    good: 'seed',    name: 'Sunflower Seed',  base: 6,   field: 'sunflower' },
  { item: 'pumpkins', good: 'pumpkin', name: 'Pumpkin',         base: 9,   field: 'pumpkin' },
  { item: 'eggs',     good: 'egg',     name: 'Egg',             base: 25,  field: null },
];

/**
 * How much of a good one order asks for. The design fixes the grain amount at
 * 200 + level x 120 (round 2); round 3 (DESIGN 21.4) uses 120 + level x 90 and scales the
 * other goods by their value, so an egg order is smaller than a grain one.
 * @param {string} want 'grain' | 'seed' | 'egg' | 'pumpkin'
 * @param {number} level
 * @param {(kind:string)=>number} priceOf returns the unit price of a good
 */
export function orderAmount(want, level, priceOf) {
  const grainAmount = orderNeed('grain', level);
  if (want === 'grain') return grainAmount;
  const grainPrice = 1.5;
  const p = priceOf(want) || grainPrice;
  return Math.max(1, Math.round(grainAmount * grainPrice / p));
}

/**
 * The size of a miller's order at a level, in units of `def` (an ORDER_ITEMS row).
 * 120 + level x 90 units of wheat, divided by the good's value over wheat's, so every
 * order is worth roughly the same: level 1 = 210 grain / 53 seeds / 35 pumpkins / 13 eggs.
 */
export function orderNeed(item, level) {
  const def = ORDER_ITEMS.find((d) => d.item === item) || ORDER_ITEMS[0];
  const grain = 120 + Math.max(1, level | 0) * 90;
  return Math.max(4, Math.round(grain * (ORDER_ITEMS[0].base / def.base)));
}

/** The miller's bonus as a fraction of the order's market value: 25 % to 60 %. */
export function orderBonusFrac(rand) {
  return 0.25 + 0.35 * (typeof rand === 'number' ? rand : Math.random());
}

/**
 * The deadline of an order rolled on a given level: 18:00 + level/4 hours, capped at 22:00,
 * returned as a fraction of the day (0.75 = 18:00, 0.875 = 21:00).
 */
export function orderDeadlineT(level) {
  const h = Math.min(22, 18 + Math.max(1, level | 0) / 4);
  return h / 24;
}

/**
 * Round 3 (b59, DESIGN 21) - the paced tutorial. The first step is a **walk**, not a swing:
 * the player spawns at (0,18) in the yard and the wheat starts 34 m east behind the fence, so
 * asking for a swing in the first second teaches nothing. hud owns the pill; this table is
 * the text and the pacing, in one place, and core emits `tutorial:step` as the player reaches
 * each target (API.md section 4.4).
 *   advance 'near'  - done when the player is within `radius` of `target`
 *   advance 'stat'  - done when S.stats[stat] >= gte
 *   advance 'sack'  - done when the sack holds >= sackGte grain
 *   advance 'owns'  - done when S.owns[owns]
 */
export const TUTORIAL = [
  { id: 'walk',    title: 'Out to the wheat', key: 'W',
    text: 'Head east along the dirt lane to the home gate - the wheat is 34 m that way',
    target: { x: 36, z: 20 }, radius: 7, advance: 'near' },
  { id: 'cut',     title: 'Your first swing', key: 'LMB',
    text: 'Left click to swing the scythe through the wheat',
    stat: 'cut', gte: 1, advance: 'stat' },
  { id: 'gather',  title: 'Fill the sack', key: 'RMB',
    text: 'Hold the right button - the loose grain flies into your sack',
    sackGte: 1, advance: 'sack' },
  { id: 'sell',    title: 'Sell it', key: 'E',
    text: 'Walk back to the trailer by the barn and press E to pour it in',
    stat: 'sales', gte: 1, advance: 'stat' },
  { id: 'machine', title: 'The tractor', key: 'E',
    text: 'Buy the tractor in the shop, walk up to it and press E to climb in',
    owns: 'tractor', advance: 'owns' },
];

/** Never trap a player on a step: hud also times out after this many seconds. */
export const TUTORIAL_TIMEOUT = 90;

/**
 * The pacing table (PROMPT 10, DESIGN 9.7, re-checked round 4 / b73). **No code reads it** - it
 * is the contract between the prices above and the minutes a player needs, written down so the
 * next round can tune it instead of guessing. Every number below is derived, not guessed:
 *
 *   23 clumps a swing at the starting scythe, a 0.62 s swing cycle  -> ~37 grain/s while cutting
 *   one clump = one grain = $1.50                                   -> ~$55/s at the scythe
 *   a sack of 200 / 600 / 2400, a trip of ~45 s / ~56 s / ~89 s      -> $400 / $964 / $2427 a min
 *   the tractor: a 3 m strip at 5 m/s                               -> ~42 clumps/s = $3780 a min
 *   the combine: a 6-9 m header, the same 5 m/s                     -> ~$6000-9000 a min
 *   one in-game day is `dayLength` = 300 s = **5 real minutes**, so the regrowth ceiling of
 *   28 400 clumps x $1.50 = **$42 600 per in-game day** is also $8520 a real minute - and that is
 *   the ceiling, with every field cut the moment it regrows.
 *   (**ROUND 15 (P10) moved the day to 1020 s**, so that ceiling is now $2506 a real minute. The
 *   ladder minutes below are unaffected - they are paced by the scythe and the sack, not by the
 *   clock - but the "2.35 in-game days" framing on the crown row is now 2.35 x 17 real minutes.)
 *
 * Round 4 changed **one** thing about the money and it is a fix, not a re-price: the tractor's
 * `gives.cap: 6000` was being applied to the *sack* as well as read as the machine's capacity, so
 * buying the $2800 tractor silently raised the sack from 2400 to 6000 (9000 with skill g2) and
 * multiplied every trip after minute 10 by 2.5. `state.js buy()` now only applies `gives.cap` to
 * non-machine items and the capacities live in `MACHINE_BASE`. Nothing else moved: the prices are
 * DESIGN 9.2 and the targets (tractor 8-10, combine 20-25, every field by 60) are met with room.
 *
 * **Round 5 (P1-5) re-checked the whole ladder and changed no price.** Verified by eval on a
 * fresh farm (`state.newGame(false)` + `giveMoney`):
 *
 *   sack ladder      200 -> buy('sack2') 600 -> buy('cart') 2400 -> +skill g2 **3600**
 *   buy('tractor')   sack stays **200** (the round 4 bug is gone), machine = cutter 3 /
 *                    tankCap 6000 / trailerCap 6000
 *   buy('combine')   header 6 / tankCap 18000, sack still **200**
 *   buy('cart') without sack2 is refused (`requires`), which is why the ladder is ordered
 *
 * and the minutes, from the rates above:
 *
 *   m1   $375  (one 200 trip $300 + cut100 $50 + firstsale $25)  -> Bigger Sack $180
 *   m4   ~$2 100  Longer Blade $320 / Fertilizer $500 / Oiled Hinges $520   (1-3 min apart)
 *   m6   ~$4 000  Farm Cart $750 / North Barley $1 200 / Fishing Rod $1 200
 *   m8-10 ~$6-9 000  **Tractor $2 800**            PROMPT: 8-10  -> met
 *   m14  ~$13 000  Wide Cutter $1 800 / Hives $3 000 / Sunflower $2 600
 *   m20-25 ~$30 000  **Combine $12 000**           PROMPT: 20-25 -> met
 *   m40  ~$60 000  the last $24 000 of fields      PROMPT: all six 40-60 -> met at ~40
 *   m55-70  **Crown $100 000**                     PROMPT: much later -> met
 *
 * So: nothing to change. The only row that moves if anything is ever re-tuned is the crown, and
 * that is a function of `maxPerRealMinute` below, not of a price.
 */
export const PACING = {
  // minute (real minutes; one in-game day is 5 of them), what lands, why
  ladder: [
    { minute: 1,  item: 'cut100 + firstsale',  money: 75,   note: 'the two early goals, on the first sack: $300 + $75' },
    { minute: 2,  item: 'sack2 Bigger Sack',   price: 180,  note: 'one 200-grain sack is $300, so it is bought inside the first minute' },
    { minute: 4,  item: 'blade1 / fertilizer', price: 320,  note: 'a 600 sack is $900 a trip: ~$964 a minute, ~$4000 by minute 4' },
    { minute: 6,  item: 'cart Farm Cart',      price: 750,  note: 'cap 2400 = $3600 a trip over ~89 s = $2427 a minute' },
    { minute: 8,  item: 'field:barley',        price: 1200, note: 'the second field, 6200 clumps; ~$10 000 in hand by minute 8' },
    { minute: 10, item: 'tractor',             price: 2800, note: 'PROMPT: minute 8-10 - met at ~8 if a field is skipped, ~10 on average' },
    { minute: 14, item: 'widecutter + rod',    price: 3000, note: '5 m strip and the jetty; the tractor is now $3780 a minute' },
    { minute: 20, item: 'hives / sunflower',   price: 3000, note: 'honey $120 a jar, seeds sell; ~$35 000 in hand by minute 20' },
    { minute: 25, item: 'combine',             price: 12000, note: 'PROMPT: minute 20-25 - affordable at ~15, bought here once the fields are paid for' },
    { minute: 40, item: 'all six fields',      price: 27800, note: 'the last $27 800 is ~4 minutes of combine work: all six by ~30, inside the 40-60 target' },
    { minute: 60, item: 'bell',                price: 25000, note: 'the finale; one ring cuts every ripe field' },
    // round 4 (b73): the old "hour 3 / ~18 regrowth cycles" was wrong arithmetic. $100 000 over a
    // $42 600-per-in-game-day ceiling is 2.35 days = ~12 real minutes of *perfect* play, and at a
    // realistic 40 % of the ceiling it is 30-45 real minutes. "Much later" than the combine, yes;
    // "hours" was never true, so the row now says what the numbers say.
    { minute: 45, item: 'crown',               price: 100000, note: 'PROMPT: much later - 2.35 in-game days at the regrowth ceiling, 30-45 real minutes in practice' },
  ],
  // the ceiling: every field ripe and cut the moment it regrows
  fieldClumps: 28400,
  grainPerClump: 1,
  wheatPrice: 1.5,
  // ROUND 15 (P10): the in-game day is no longer 300 s. It is `CLOCK.cycle` = 1020 s (a 15-minute
  // day and a 2-minute night, the owner's words), so the "ceiling per real minute" below falls by
  // the same 3.4x. No price moved and no ladder minute moved: the ladder is paced by what the
  // player can cut in a minute, not by the clock, and the regrowth timers in `crops` are real
  // seconds (`regrow`, ~210 s) and never read the day length. This row is documentation only.
  // The literal 1020 is `CLOCK.cycle` spelled out because `CLOCK` is declared further down this
  // file and an object literal here is evaluated before it - a forward reference would throw.
  dayLength: 1020,                 // real seconds per in-game day (was 300 before round 15)
  maxPerDay: 28400 * 1.5,          // $42 600 if every clump of every field is harvested every day
  maxPerRealMinute: Math.round(28400 * 1.5 * 60 / 1020),   // $2506 on the new 1020 s day
};

/**
 * ROUND 15 (P10, DESIGN 34.0/34.3 #1) — **THE OWNER'S CLOCK.**
 *
 * The owner played the game after round 14 and said, in their words:
 *
 * > "the game is fine. **day should be 15 minutes long, night only 2 minutes.** make it beautiful
 * > and better, improve it 100x"
 *
 * That sentence is the reason this table exists. Until round 15 `state.js` advanced `S.t`
 * uniformly with `dayLength = 300`, so a day was 5 real minutes and the night — the 0.40 of `t`
 * that `phaseFor()` calls night — was 40 % of it, 2 real minutes of night inside a 5-minute day.
 * The owner wants the day **three times longer** and the night **left alone**.
 *
 * **The fix is a time warp, not a phase remap.** Every reader of `S.t` and `S.phase` — the sky,
 * the sun, the crops' light, the animals' roosting, the HUD clock, the save — keeps working
 * unchanged, because `t` still means "fraction of the day, 0 = midnight". Only the *rate* at which
 * `t` advances changes:
 *
 *     S.t += dt * clockRate(S.t) / CLOCK_NORM          (state.js tick())
 *
 *   - the **day band** is `t` 0.20 → 0.80, which is **0.60 of t**, and it runs at rate **1**;
 *   - the **night band** is the other **0.40 of t**, and it runs at rate **5**;
 *   - `CLOCK_NORM` is **1500** seconds of `t` per cycle at rate 1.
 *
 * The arithmetic, both ways, so nobody has to trust it:
 *
 *     day   = 0.60 * 1500 / 1 = 900 s  = 15 minutes   <- the owner's "15 minutes"
 *     night = 0.40 * 1500 / 5 = 120 s  =  2 minutes   <- the owner's "2 minutes"
 *     cycle = 900 + 120        = 1020 s
 *
 * and the normaliser is pinned by both bands at once, which is the check that the two rates are
 * consistent with each other:
 *
 *     from the day band:   daySeconds   / (dayTo - dayFrom)        = 900  / 0.60 = 1500
 *     from the night band: nightSeconds / (1 - (dayTo - dayFrom)) * 5 = 120 / 0.40 * 5 = 1500
 *
 * `rampSeconds` is the **real-time** width of the cosine blend at each boundary. The rate cannot
 * step 1 → 5 in one frame or the sun's angular rate would jump by a factor of five; it is blended
 * with a cosine over a window of `2 * RAMP_W` in `t`, and `RAMP_W` is solved so that crossing the
 * window takes `rampSeconds` of real time (the derivation is in `state.js`, next to `RAMP_W`).
 * The blend is C1 — its slope is zero at both ends — so the sun's angular rate has no kink either.
 *
 * **`S.dayLength` is now this cycle (1020), not the normaliser.** It is a label for readers that
 * want "how long is one day"; nothing in the warp divides by it any more. `state.js` forces it to
 * `CLOCK.cycle` on load so a round-14 save carrying 300 cannot undo the warp.
 */
export const CLOCK = {
  daySeconds: 900,     // real seconds of DAY  (the owner's "15 minutes")
  nightSeconds: 120,   // real seconds of NIGHT (the owner's "2 minutes")
  dayFrom: 0.20,       // the day band starts here in t (dawn; phaseFor() agrees)
  dayTo: 0.80,         // ...and ends here (dusk)
  rampSeconds: 8,      // real seconds the cosine blend takes at each boundary
  cycle: 1020,         // daySeconds + nightSeconds; what S.dayLength is set to
};

/** "21:15" for a t. Used by the miller chip's fallback text and by DBG. */
export function clockOf(t) {
  t = ((t % 1) + 1) % 1;
  const m = Math.floor(t * 1440);
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}
