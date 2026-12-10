// shader.js - owner: crops
// One MeshLambertMaterial per crop with the whole wheat effect injected through onBeforeCompile,
// so lights, fog, tone mapping, colour space and (if ever enabled) shadows all keep working for
// free. Everything crop-specific happens in the VERTEX shader: sway, travelling gusts with a pale
// head sheen, wind lean, up to 12 pushers (player, machines, dog, animals), cut -> stubble,
// growth -> green shoots to gold, golden ears. The FRAGMENT shader gains exactly one thing in
// round 4: the back-light rim (DESIGN 22.5 b63b), one dot product against the sun.
//
// ROUND 4 (DESIGN 22.5, c42) - the distance LOD moved out of the shader and onto the CPU. Round 3
// drew one InstancedMesh per field with frustumCulled = false and let the vertex shader throw
// away the clumps that belonged to the other band, so the whole 1.03 M triangles of crop
// geometry were submitted every frame no matter where the camera looked. Now fields.js splits
// every field into CHUNKS on the grid in LOD below, chunks.js gives each chunk a near mesh and a
// mid mesh with a real bounding sphere (so the frustum culls them) and this shader only has to
// keep the far billboard mesh from drawing the clumps a chunk mesh is already drawing.
//
// All crop materials share ONE compiled program (same onBeforeCompile source, no defines).

import * as THREE from 'three';

// ---------------------------------------------------------------- the LOD contract (c42)
// Both sides read these, so the near/mid meshes and the far billboard can never overlap or gap.
// ROUND 5 (P1-5): these are the DEFAULTS; `Crops.setQuality()` overwrites near/mid at init with
// the same numbers (see index.js). Measured from 20 m up over the home field at the round-4 values
// (22 / 46) the frame was 1 305 091 triangles against the 1 300 000 cap - 5 091 OVER - because
// every chunk inside `mid` submits its dense clump AND the six far billboard meshes submit all
// 28 400 clumps (56 800 triangles) on top of that. 18 / 42 takes the worst measured view back
// under the cap with room to spare, and 42 m is still well past the point where a 0.09 m grain
// spike is more than two pixels wide.
export const LOD = {
  chunk: 14,     // metres - the chunk grid (fields.js partitions on it, the shader measures on it)
  near: 18,      // metres - the dense grain-spike ear lives inside this
  mid: 42,       // metres - chunked out to here; beyond it one field mesh of 2-triangle billboards
  hyst: 7,       // metres of stickiness on the near/mid change, so walking cannot thrash it
};

// ---------------------------------------------------------------- shared uniforms (one object
// per value, mutated in place every frame - never re-created, never allocated in update())
export const PUSH_CAP = 12;

export const UNI = {
  time: { value: 0 },
  windDir: { value: new THREE.Vector2(0.8, 0.35).normalize() },
  windStr: { value: 0.55 },
  gust: { value: 0.5 },
  cam: { value: new THREE.Vector3(0, 1.7, 18) },
  chunkSize: { value: LOD.chunk },
  chunkCut2: { value: LOD.mid * LOD.mid },
  pushN: { value: 0 },
  push: { value: [] },
  // the back-light (b79): the sun direction in VIEW space, the warm rim colour, its strength and
  // `sunBack` = how much the camera looks towards the sun (0 = sun behind the camera, 1 = in front)
  sunView: { value: new THREE.Vector3(0.4, 0.5, -0.7).normalize() },
  rim: { value: new THREE.Color('#ffcf94') },
  rimOn: { value: 1 },
  sunBack: { value: 1 },
  // ROUND 6 (c63.3): the rim ceiling (linear, per channel) and the whole-fragment ceiling. The rim
  // ceiling is a DESIGN 24.2 rule 5 constant. The fragment ceiling is a SAFETY NET, not a grade:
  // at 0.92 it clipped ordinary sunlit diffuse (a gold head at intensity 2.5 reaches 1.5-3 linear)
  // and the whole field went down to lum 82. It is 2.6 now - high enough that no ordinary surface
  // ever touches it, low enough that nothing in a field can reach lum 250 after the ACES map.
  rimCap: { value: 0.13 },
  clamp: { value: 1.7 },
  // ROUND 8 (c82) - THE TWO TERMS THAT MADE THE FIELD READ AS PAPER. Both used to be literals in
  // the fragment source; they are uniforms now so the round-8 measurement could move one at a time
  // (see NOTES-crops.md, "the pale darts were a LIGHTING fault"). `fill` is the flat warm bounce
  // added to the albedo and `knee` the hue-preserving ceiling on direct+indirect SUMMED.
  fill: { value: 0.50 },
  // ROUND 10 (G1): 3.40 -> 2.95. The knee is the hue-preserving ceiling on direct+indirect summed,
  // and at 3.40 a sun-struck ear reached the ACES shoulder and came out cream (lumMaxPx 224.1).
  knee: { value: 2.95 },
  /* ---- ROUND 9 (DESIGN 27.5, c92) - THE FIELD OBEYS THE WEATHER. Until this round every crop
     surface was lit by a fixed fake sun inside its own shader: `fill` was a flat 0.50 of the
     albedo, `emissive` a flat #3a2a12 and the rim a constant, so at t = 0.92 and in a storm the
     field stayed bright saturated gold while the sky, the yard and the buildings went grey (DESIGN
     27.1 item 2). index.js now reads `World.lightRig` every frame and writes all of these. */
  sunCol: { value: new THREE.Color(1, 1, 1) },   // linear rgb of the sun (or the moon at night)
  sunAmt: { value: 1 },                          // the sun's share of the light, 0 at night
  ambCol: { value: new THREE.Color(0.4, 0.4, 0.45) },
  ambAmt: { value: 0.4 },
  wet: { value: 0 },                             // 0-1, rain
  wetCol: { value: new THREE.Color(0.62, 0.68, 0.78) }, // what wet does to an albedo
  transCol: { value: new THREE.Color(1, 0.82, 0.52) },  // the colour light comes through a stem in
  transAmt: { value: 0.0 },                      // the two-sided translucency, 0 at night
  transCap: { value: 0.34 },                     // its linear ceiling, so no stem can blow out
  /* ROUND 15 (T6) - THE ROLE GATE, asked for by core since round 14. `DBG.headProbe(..., cropId,
     role)` calls `Crops.setIsoRole(role)` and measures with everything else out; this is the other
     half of that: one shared uniform object, written once, read by every crop material's fragment
     shader, which discards every fragment whose own `aRole` is not the one asked for. 0 = off (the
     normal frame), 1 = head/flower, 2 = fruit, 3 = foliage. It is a SHARED object so one write
     reaches all ~20 materials without touching any of their uniform maps. */
  isoRole: { value: 0 },
};

/** Every crop material built by `makeCropMaterial`, so index.js can drive the shared light terms. */
export const MATS = [];
for (let i = 0; i < PUSH_CAP; i++) UNI.push.value.push(new THREE.Vector4(0, 0, 0, 0));

// colours used by the shader (linear working space - THREE.Color from a hex already converts)
export const COL = {
  shoot: new THREE.Color('#7fc24a'),
  gold: new THREE.Color('#ffd75e'),
  // ROUND 6 (c66): the sweep. Nothing here may be darker than #2a2a2a (linear 0.02313) or brighter
  // than #f4ecd8 (linear 0.906/0.838/0.685). `white` is gone - it was the last pure-white constant
  // in the file and nothing referenced it.
  // A cut field is straw stubble, never bare soil. Round 4 (DESIGN 22.5 c41c): it is WARM GOLD
  // now, because the Big Harvest bell has to leave a golden carpet. The mown strip is still
  // legible from the air - that contrast comes from the dark soil decal under a cut cell
  // (loose.js carpetAt), not from a pale stubble.
  stubble: new THREE.Color('#cfa955'),
  // the pale WARM wave that rolls over the heads in a gust. Round 4 used #fff4d2 (almost white)
  // and mixed it over the whole field at all times, which is half of why the heads read bleached;
  // it is a warm cream now and it only fires inside the crest.
  sheen: new THREE.Color('#ffe9b4'),
};

const VERT_HEAD = `
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStr;
uniform float uGust;
uniform vec3 uCam;
uniform float uChunkSize;
uniform float uChunkCut2;
uniform bool uFar;
uniform float uHeight;
uniform float uInvH;
uniform float uBend;
uniform float uHeadVar;
// ROUND 13 (F3): how warm this crop's own head tone is, 0..1. 1.0 for a gold ear, 0.24 for the
// lavender violet. It scales the per-clump hue rotation so a cool crop is not rotated into magenta.
uniform float uWarm;
uniform vec3 uShoot;
uniform vec3 uGold;
uniform vec3 uStubble;
uniform vec3 uSheen;
uniform vec3 uFarDark;
uniform vec3 uFarHead;
uniform vec3 uHeadLean;
// ROUND 10 (G5): the field's own rect (x0, z0, x1, z1), the direction its rows run along, and the
// tone the far edge fades into - all written per material at build time from the crop palette.
// (No backticks in this comment: it lives inside a template literal - DESIGN 27.5.)
uniform vec4 uRect;
uniform vec2 uRowDir;
uniform vec3 uFarEdge;
// ROUND 11 (A8): the bloom tone and its share of billboards (the pumpkin's orange dots)
uniform vec3 uBloom;
uniform float uDot;
// ROUND 9 (c92 / b135)
uniform float uSunAmt;    // the sun's share of the light - the sheen and the sparkle die with it
uniform float uWet;       // rain: a wet field is darker, cooler and slightly shiny
uniform vec4 uPush[ ${PUSH_CAP} ];
uniform int uPushN;
attribute vec3 aOffset;
attribute float aRot;
attribute float aScale;
attribute float aPhase;
attribute float aTint;
attribute float aCut;
attribute float aGrowth;
attribute float aGolden;
attribute float aRole;
// ROUND 10 (G2): the cut amount, carried to the fragment so the tuft card can swap its silhouette
// for the stubble card. Written in VERT_BODY, read in MAP_FRAG.
varying float vCut;
// ROUND 15 (T6): the role of this vertex, carried to the fragment so uIsoRole can discard it.
// (No backticks in this comment - it lives inside a template literal.)
varying float vRole;
uniform float uIsoRole;
/* ROUND 21 (B1) - THE CANOPY RAMPS, carried to the fragment. 0 at the foot of a clump, 1 at its
   head. The vertex stage uses it to darken the albedo; the fragment stage uses it again on the
   AMBIENT only, because ambient occlusion in a wheat canopy is an ambient effect: the light that
   reaches the bottom third of a stalk has already been eaten by the two metres of heads above it,
   while the sun side of a head is lit exactly as much as before. Without the second use the ramp
   was a flat albedo multiply and the whole clump went one value darker instead of gaining depth. */
varying float vAO;
`;

// ---------------------------------------------------------------- the gust crest (round 5, b79)
// PROMPT 4: "Gusts roll across the field as visible waves with a pale sheen." Round 4 used
// `max(0, sin)` over a 15 m and a 19 m wavelength, which is positive over half the field at any
// instant: it washed the whole field pale at once and no BAND was ever visible in a shot.
//
// ROUND 6 (b106) - the crest did not READ in a screenshot pair, so it is wider and slower. Round 5
// had wavelength 28.0 m, period 8.7 s and `smoothstep(0.42, 1.0, sin)`, which is a third of a
// wavelength wide: at 20-60 m that band is 200-400 px across a 1280 px frame and the sheen inside
// it was 22 %, so two shots 4 s apart looked the same.
//
// Now: wavelength 2pi/0.1650 = 38.1 m, phase speed 0.52/0.1650 = 3.15 m/s, period 12.1 s (still
// inside the 6-12 s the brief asks for, at the slow end), and `smoothstep(0.10, 0.95, sin)` so the
// band is over HALF a wavelength wide - 19 m of moving field with 19 m of calm either side. The
// sheen went 0.22 -> 0.34 and the head lift 0.15 -> 0.24, and the bend inside it 0.95 -> 1.45.
//
//   cCrest  0..1, the band.
//   cG2     a slow 22 m swell underneath, so the field is never perfectly calm between crests.
const VERT_GUST = `
	/* ROUND 11 (A4/G11) - THE GUST HAS TO MOVE BETWEEN TWO FRAMES 1.5 s APART. At 0.52 rad/s over a
	   0.1650 rad/m wave the crest travels 0.52/0.1650 = 3.15 m/s, so two pngs 1.5 s apart differ by
	   4.7 m and the row's "moved >= 8 m" cannot be seen. The phase speed is 0.95 now: 5.76 m/s, 8.6 m
	   in 1.5 s, and the period is 2pi/0.95 = 6.6 s - still inside the 6-12 s the design names. */
	float cGp = dot( aOffset.xz, uWindDir ) * 0.1650 - uTime * 0.95;
	float cCrest = smoothstep( 0.10, 0.95, sin( cGp ) );
	float cG2 = sin( aOffset.x * 0.12 - aOffset.z * 0.25 - uTime * 0.40 );
	float cSheen = clamp( cCrest + max( 0.0, cG2 ) * 0.16, 0.0, 1.0 );
`;

// injected after <begin_vertex>: displacement first, then all the colour work into vColor
const VERT_BODY = VERT_GUST + `
	// ---- crops -------------------------------------------------------------
	vec2 cRel = aOffset.xz - uCam.xz;
	float cD2 = dot( cRel, cRel );
	float cRnd = fract( sin( aTint * 91.7 + aPhase * 3.1 ) * 43758.5453 );
	vCut = aCut;
	// ROUND 15 (T6): the role gate. A varying, not a uniform test in the vertex stage, because the
	// discard has to happen per FRAGMENT (a whole triangle can straddle two roles on a shared edge).
	vRole = aRole;
	/* ROUND 10 (DESIGN 28.3, G5) - THE FIELD'S FAR EDGE FADES INTO THE GROUND. Round 9 ended every
	   field on the edge of its own rectangle: a hard gold wall against the fence, visible from 60 m
	   and at eye level (shots/farm-075355-51691-02.png). uRect is the field's own rect, written per
	   material at build time, and a 7 m band inside it walks the colour toward the crop's soil tone.
	   Both bands use it - the billboard and the chunked clumps - so the fade does not stop at the
	   LOD ring. A rect of zeros means "no field", and the smoothstep is 1 everywhere then. */
	float cEx = min( aOffset.x - uRect.x, uRect.z - aOffset.x );
	float cEz = min( aOffset.z - uRect.y, uRect.w - aOffset.z );
	float cEdge = 1.0 - smoothstep( 0.0, 7.0, min( min( cEx, cEz ), 9.0 ) );

	/* ---- ROUND 9 (b135) - PER-CHUNK PATCHWORK. From 45 m up the home wheat was one pale-yellow
	   rectangle and the corn was green-yellow static (DESIGN 27.1 item 9). Two hashes over the same
	   14 m grid the chunker uses, and a third over three chunks (42 m) for the broad patches:
	     cChH  a 3-step tint per 14 m chunk, +-7.5 %   - the swath rows
	     cAh   a broad +-8 % patch per 42 m            - the header turns and the wet corners
	     cChS  a per-chunk scale 0.90-1.10             - head DENSITY, the other half of the ask
	   All three are free: the hash is three multiplies and the clumps of one chunk share it. */
	vec2 cCh = floor( aOffset.xz / uChunkSize );
	float cChH = fract( sin( dot( cCh, vec2( 21.7, 91.3 ) ) + 3.1 ) * 43758.5453 );
	float cChS = 0.90 + cChH * 0.20;
	vec2 cCa = floor( aOffset.xz / ( uChunkSize * 3.0 ) );
	float cAh = fract( sin( dot( cCa, vec2( 7.3, 43.1 ) ) + 1.7 ) * 43758.5453 );
	float cPatch = ( cAh - 0.5 ) * 0.24 + ( floor( cChH * 3.0 ) - 1.0 ) * 0.115;

	vec3 cWp;
	vec3 cCol;

	if ( uFar ) {
		// ---- the far LOD: one camera-facing trapezoid with the same silhouette -----------
		// A clump whose CHUNK is inside LOD.mid is drawn by that chunk's near or mid mesh, so
		// the billboard drops it. Same grid, same radius, same camera as chunks.js - the two
		// can never overlap and the far mesh never draws geometry the frustum should cull.
		vec2 cCell = floor( aOffset.xz / uChunkSize );
		vec2 cCen = ( cCell + 0.5 ) * uChunkSize;
		vec2 cCr = cCen - uCam.xz;
		if ( dot( cCr, cCr ) < uChunkCut2 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }

		vec3 cTo = uCam - aOffset;
		cTo.y = 0.0;
		float cL = length( cTo );
		vec3 cRt = cL > 0.001 ? vec3( cTo.z, 0.0, -cTo.x ) / cL : vec3( 1.0, 0.0, 0.0 );
		float cYf = transformed.y * uHeight * mix( 0.22, 1.0, aGrowth ) * mix( 1.0, 0.17, aCut );
		cWp = aOffset + cRt * ( transformed.x * aScale * cChS ) + vec3( 0.0, cYf, 0.0 );
		// the far band bends with the crest too, or the wave would stop at the 62 m ring
		cWp.xz += uWindDir * ( uWindStr * 0.30 + cCrest * 0.52 * uGust * ( 0.34 + uWindStr )
		           + cG2 * 0.18 * uGust * ( 0.34 + uWindStr ) ) * uBend;
		float cFy = smoothstep( 0.30, 0.80, position.y );
		cCol = mix( uFarDark, uFarHead, cFy );
		cCol = mix( uShoot * ( 0.45 + 0.75 * cCol ), cCol, aGrowth );
		cCol *= 0.84 + 0.32 * cRnd;
		/* ROUND 9 (b135) - THE FAR LOD KEEPS FOUR VALUE STEPS. Round 7/8 painted every billboard
		   with one ramp and one per-clump jitter, so from 45 m up a field was one pale slab. A
		   fourth hash on the same 14 m grid picks one of four plateaus (0.86 / 0.95 / 1.05 / 1.14)
		   per chunk, which is what makes the aerial read as a patchwork of swaths. */
		float cFarH = fract( sin( dot( cCh, vec2( 13.1, 57.7 ) ) + 5.3 ) * 43758.5453 );
		cCol *= 0.80 + floor( cFarH * 4.0 ) * 0.130;
		/* ROUND 21 (B1): THE FAR LOD KEEPS THE RAMP. The billboard already walks uFarDark -> uFarHead
		   over position.y, but the walk started at 0.30 of the card and ended at 0.80, so the
		   bottom 30 % of every distant clump was one flat dark tone and the field lost its depth
		   exactly where the brief says it must not (DESIGN 38.0 row 1, the title card's wheat). The
		   foot is now 0.58 of the head and the walk starts at the very bottom of the card. */
		cCol *= mix( 0.58, 1.0, smoothstep( 0.0, 0.72, position.y ) );
		vAO = mix( 0.58, 1.0, smoothstep( 0.0, 0.72, position.y ) );
		cCol *= 1.0 + cPatch * 0.9;
		/* ROUND 10 (G5) - SWATH ROWS. The per-chunk steps above are 14 m wide, which from 60 m is
		   120 px: a patchwork of rectangles, not a field. A machine's passes are 2.4-3 m apart, so
		   a stripe on the field's own row axis at +-9 % reads as ROWS from the air and as nothing
		   at all at ground level (it is in the uFar branch only). */
		cCol *= 1.0 + 0.16 * sin( dot( aOffset.xz, uRowDir ) * 2.0944 );
		cCol = mix( cCol, uStubble, aCut * 0.8 );
		/* ROUND 11 (A8) - THE BLOOM DOTS. uDot is the share of a field's billboards that keeps the
		   crop's own bloom colour instead of the foliage-walked slab: the pumpkin field reads as a
		   straw-olive slab with orange pumpkin dots from 60 m instead of one chocolate rectangle.
		   The share is a per-clump hash of aTint/aPhase, so the dots never move and never pop. */
		if ( uDot > 0.0 ) {
			float cDh = fract( aTint * 17.137 + aPhase * 3.711 );
			cCol = mix( cCol, uBloom, step( cDh, uDot ) * 0.85 );
		}
		// the far edge walks into the ground instead of ending on the fence (G5)
		cCol = mix( cCol, uFarEdge, cEdge * 0.55 );
		// the crest lifts the far heads too, so the band does not stop at the LOD ring
		cCol *= 1.0 + cCrest * 0.24 * cFy * uSunAmt;
		cCol = mix( cCol, uSheen, cCrest * 0.30 * uGust * cFy * uSunAmt );
		// ROUND 7 (b116): the far boundary of a field read as a SOLID WHITE-YELLOW LINE at every
		// hour. The billboards carried the crop's full head colour with no distance term at all,
		// and fog cannot darken what the fog is hiding. The far band now falls to 0.52 of its
		// colour by 70 m, so the far edge is always DARKER than the near field (brief task 2).
		// ROUND 9 (b116, second round): 0.52 at 70 m was still a pale band from 45 m up, so the
		// fall starts sooner and goes deeper - 0.42 by 58 m.
		cCol *= mix( 1.0, 0.42, smoothstep( 18.0, 58.0, cL ) );
	} else {
		// ---- the full clump ---------------------------------------------------------
		float cHead = step( 0.5, aRole ) - step( 1.5, aRole );
		float cGrow = mix( 0.22, 1.0, aGrowth );
		float cPick = aCut * step( 1.5, aRole ) * step( aRole, 2.5 );
		// a cut clump becomes a short, WIDE, warm stubble: a quarter of the height but nearly
		// twice the width, so a mown patch reads as cut wheat and never as a bare hole in the
		// ground. Round 4 (c41c) widened it again: the Big Harvest bell has to leave a GOLDEN
		// CARPET, and at 0.17 x 1.35 the stubble left too much dark mulch showing between it.
		float cStub = aCut * ( 1.0 - cPick );
		/* ROUND 10 (G2) - THE CUT CLUMP WAS A STAR. Round 9 took a cut clump to 25 % of its height
		   and 175 % of its width, which turns three fanned stalks with an ear on each into a flat
		   orange asterisk 27 cm wide - DESIGN 28.1 calls it the ugliest object in the game. It is
		   10.5 % of the height now (12 cm of a 1.15 m wheat, inside the 8-14 cm the brief names) and
		   0.86 of the width, so what is left is a tight tuft of short stems and not a spray. */
		float cCut = mix( 1.0, 0.16, cStub );
		/* ROUND 21 (B3) - THE FIELD'S EDGE WAS A RULED LINE. cEdge is 1 at the boundary of the
		   field's own rect and 0 seven metres inside it, and until now it only walked the COLOUR
		   towards the soil tone, so the silhouette still ended on a straight line against the hedge
		   (DESIGN 38.0 row 5, farm-171806-96390-01). The last 0.8-1.5 m of a real wheat field is
		   wilder than the middle: taller, thicker, and gone to seed. Every clump inside 1.6 m of the
		   boundary is now stretched 1.34x in height and 1.18x in width, with a per-clump amount so
		   the fringe is ragged and not a band of equal spikes. No triangles: it is the same card. */
		float cWild = cEdge * step( aOffset.x - uRect.x, 1.6 ) * step( uRect.z - aOffset.x, 1.6 )
			* step( aOffset.z - uRect.y, 1.6 ) * step( uRect.w - aOffset.z, 1.6 );
		float cWm = 0.72 + 0.56 * fract( aTint * 13.77 + aPhase * 2.31 );
		float cY = transformed.y * uHeight * cGrow * mix( cCut, 0.0, cPick )
			* ( 1.0 + cWild * 0.34 * cWm );
		float cHF = clamp( cY * uInvH, 0.0, 1.0 );
		float cBW = cHF * cHF;
		// ROUND 9 (b135): the per-chunk density scale goes on here too, so a dense chunk's clumps
		// are both taller and wider than their neighbour's and the aerial sees the difference
		float cS = aScale * cChS * mix( 1.0, 0.05, cPick ) * mix( 1.0, 0.86, cStub )
			* ( 1.0 + cWild * 0.18 * cWm );
		float cr = cos( aRot );
		float sr = sin( aRot );
		vec3 cLp = vec3( transformed.x * cS, cY * cS, transformed.z * cS );
		cWp = vec3( cLp.x * cr - cLp.z * sr + aOffset.x,
		            cLp.y + aOffset.y,
		            cLp.x * sr + cLp.z * cr + aOffset.z );

		// wind: a steady lean, a per-plant sway and the travelling gust crest.
		// ROUND 5 (b79): inside the crest the stalks bend up to 1.95x harder than outside it, which
		// is what makes the band read as a WAVE and not as the whole field leaning together.
		float cSw = sin( uTime * 1.7 + aPhase + aOffset.x * 0.06 + aOffset.z * 0.045 );
		float cBase = uWindStr * 0.30 + cSw * 0.070 * ( 0.45 + uWindStr );
		float cMag = cBase * ( 1.0 + cCrest * 1.45 )
		           + ( cCrest * 0.30 + cG2 * 0.20 ) * uGust * ( 0.34 + uWindStr );
		vec2 cBend = uWindDir * cMag;

		// pushers: the player, the machines, the dog and the animals bend the stalks away
		for ( int i = 0; i < ${PUSH_CAP}; i ++ ) {
			if ( i >= uPushN ) break;
			vec4 cP = uPush[ i ];
			vec2 cD = aOffset.xz - cP.xy;
			float cDD = dot( cD, cD );
			if ( cDD < cP.z * cP.z ) {
				float cDL = sqrt( cDD );
				float cF = 1.0 - cDL / max( cP.z, 0.001 );
				vec2 cDir = cDL > 0.0001 ? cD / cDL : vec2( 0.0, 1.0 );
				cBend += cDir * ( cF * cF * cP.w * 0.9 );
			}
		}
		cWp.xz += cBend * ( cBW * uBend );
		cWp += uHeadLean * ( cHead * cHF * cHF );

		// ---- per-clump head variation (round 5, b80) -------------------------------
		// The geometry is built ONCE and shared by every clump of the field, so a row of sunflowers
		// was a comb: every head at the same height and the same tilt. uHeadVar (1 for the
		// sunflower, 0.45 for corn, 0 for the cereals) shears the top of the clump by a per-clump
		// amount taken from aPhase/aTint. It scales with cHF squared so the foot never moves and
		// the stem stays attached - it is a lean and a height, not a detach.
		if ( uHeadVar > 0.0 ) {
			float cHv = fract( aPhase * 0.15915494 + aTint * 0.73131 );
			float cHa = fract( aPhase * 0.61803399 + aTint * 1.31731 ) * 6.2831853;
			float cM = cHF * cHF;
			cWp.y += ( cHv - 0.5 ) * 0.30 * uHeadVar * uHeight * cM;
			/* ROUND 17 (T4, row S1): the per-clump lean is 0.18-0.40 m at the top of a ~1.9 m stem,
			   i.e. 5-12 degrees, and its AMOUNT varies per clump as well as its direction - round 5's
			   0.17 m was a 5 degree comb of identical tilts. Together with the head's own 22 degrees
			   off vertical and the per-clump yaw, no two heads in a row face the same way. */
			float cHm = 0.45 + 0.55 * cHv;
			cWp.x += cos( cHa ) * 0.40 * uHeadVar * cM * cHm;
			cWp.z += sin( cHa ) * 0.40 * uHeadVar * cM * cHm;
		}

		// ---- colour ------------------------------------------------------------
		// (vColor is a vec4 in r187 - always write .rgb and leave the alpha alone)
		//
		// ROUND 5 (DESIGN 23.2 row 5) - the head has to MEASURE gold, not read as gold. Round 4
		// put r - b at about 40 on a head box at 4 m; the target is 65 at lum 150-205. Three terms
		// were draining the saturation and all three are gone or rewritten:
		//
		//   * the per-clump tint used to MIX towards a cool vec3(0.88,1.00,1.14), which pulled the
		//     blue up on half the clumps. It is a VALUE and a HUE rotation now, and the hue rotation
		//     preserves saturation instead of averaging towards grey.
		//   * the old "cCol += vec3(0.05) * cHead * cHF" added pure white to every head, which is
		//     exactly "bleached straw". It is a warm lift now and it is a third of the size.
		//   * the sheen used to fire on max(0, sin) - positive over half the field at every
		//     instant - so every head in the valley was being mixed 26 % towards #fff4d2 all the
		//     time. It only fires inside the travelling crest now (see VERT_GUST).
		float cT = aTint * 0.5 + 0.5;
		/* ROUND 21 (B1) - THE PER-CLUMP JITTER, WIDENED. +-20 % of value and a +-0.15 hue swing was
		   invisible at 8 m: DESIGN 38.0 row 5 calls the standing wheat "one beige value". The value
		   span is now 0.70..1.30 (a 1.86x ratio against 1.50x) and the hue swing is +-0.26 of the
		   red against the blue, which at a gold albedo is about 9 degrees - enough that two clumps
		   side by side at 8 m are visibly different wheat and not the same wheat twice. */
		cCol = vColor.rgb * ( 0.70 + 0.60 * cT );
		// ROUND 9 (b135): the broad patch and the per-chunk swath step
		cCol *= 1.0 + cPatch;
		/* ROUND 21 (B1) - THE VALUE RAMP, 25-35 % DARKER AT THE FOOT. cHF is this vertex's height
		   through the clump, 0 at the soil and 1 at the top of the head. The bottom third of every
		   stalk is now 0.66 of the head (a 34 % drop, inside the brief's 25-35 %), reached by 0.60 of
		   the clump's height so the ramp is a shoulder and not a gradient. vAO carries the same
		   number to the fragment, where it is applied to the AMBIENT only - see FRAG_FILL. */
		float cRamp = mix( 0.66, 1.0, smoothstep( 0.0, 0.60, cHF ) );
		cCol *= cRamp;
		vAO = cRamp;
		/* ROUND 13 (F3) - THE HUE ROTATION IS NOW SCALED BY THE CROP'S OWN WARMTH, uWarm. It was a
		   flat +-0.15 on the red and blue channels, which is a small hue shift on a gold ear and a
		   46-degree swing on a violet: pal.lavender.head #926cb4 is linear (0.29, 0.15, 0.45), and
		   multiplying the red by 1.15 while the blue goes to 0.83 lands it at hue 317 - the magenta
		   of DESIGN 32.1 F3. It has to be a UNIFORM and not a read of vColor, because the tuft
		   card's vertex colour is WHITE (the painted texture carries the hue), so a vColor test
		   reads 0.5 for every crop and changes nothing - which is exactly what the first draft of
		   this line did. uWarm is written per material by chunks.js from pal(crop).head: 1.0 for a
		   gold ear, 0.24 for a violet. (No backticks in this comment - they close the template
		   literal this whole block lives inside, DESIGN 27.5.) */
		/* ROUND 21 (B1): 0.30 -> 0.52. A gold ear at +-0.15 swings about 5 degrees of hue, which at
		   8 m is nothing; +-0.26 is about 9 degrees and two clumps side by side read as different
		   wheat. uWarm still scales it, so the lavender's 0.24 keeps its own small swing. */
		float cHue = ( cT - 0.5 ) * 0.52 * uWarm;
		cCol *= vec3( 1.0 + cHue, 1.0 - cHue * 0.35, 1.0 - cHue * 1.15 );
		// growth: green shoots turning to the ripe colour
		cCol = mix( uShoot * ( 0.45 + 0.75 * cCol ), cCol, aGrowth );
		// cut: warm straw stubble, so a cut patch reads as cut wheat and not as bare soil
		cCol = mix( cCol, uStubble, cStub * 0.80 );
		// ROUND 10 (G5): the same far-edge fade the billboard carries, so the boundary of a field
		// does not jump when the camera crosses the 42 m LOD ring. ROUND 11: 0.80 -> 0.55, because
		// the edge tone is now straw and not black - a full mix buried the near field's own colour
		// in a 7 m band of mulch value at every boundary.
		cCol = mix( cCol, uFarEdge, cEdge * 0.55 );
		// golden ear: bright head, slow pulse and a sparkle
		float cPulse = 0.5 + 0.5 * sin( uTime * 2.1 + aPhase * 3.0 );
		float cSpark = pow( max( 0.0, sin( uTime * 1.9 + aPhase * 7.3 + aOffset.x * 2.7 ) ), 26.0 );
		// ROUND 6 (c63.3): the sparkle used to add 1.6 to EVERY channel of a golden head, which is a
		// pure-white pixel by itself. It is 0.55 and warm-tinted now, and the fragment clamp behind it
		// (uClamp 1.7) is what keeps the last bright pixel of a field under lum 250.
		cCol = mix( cCol, uGold * ( 1.05 + 0.35 * cPulse ) + vec3( cSpark * 0.55, cSpark * 0.42, cSpark * 0.18 ), aGolden * cHead );
		// the gust crest: a pale WARM sheen that only exists inside the band, and it lifts the head
		// value 15 % as well (PROMPT 4: "a pale sheen" on a visible rolling wave)
		// ROUND 7 (c71): 0.24/0.34 -> 0.12/0.14. cHead is true for role 1, which includes the AWNS
		// - 3.5 mm triangles at random angles - and a 34 % mix toward #ffe9b4 turned every awn inside
		// the crest into a pale cream sliver: the scattered paper look at 1-3 m. The wave still reads
		// (it is a 19 m band over half a wavelength) at less than half the strength.
		// (No backticks in this comment - they close the template literal.)
		// ROUND 9 (c92): all three of these are sun-lit effects, so they are scaled by the light
		// rig's sun share. At night and in a storm there is no crest sheen and no warm lift.
		cCol *= 1.0 + cCrest * 0.12 * cHead * uSunAmt;
		cCol = mix( cCol, uSheen, cCrest * 0.14 * uGust * cHead * uSunAmt );
		// a little extra warm light on the very top so the field sparkles in the sun.
		// ROUND 10 (G1): 0.030/0.020/0.004 -> 0.019/0.012/0.002. Row G1 asks for lumMaxPx <= 215 and
		// the round-9 frame measured 224.1: the brightest pixels were the ear tips, and this add plus
		// the rim plus the fill is what pushed them over the ACES shoulder into cream.
		cCol += vec3( 0.019, 0.012, 0.002 ) * cHead * cHF * uSunAmt;
		// ROUND 7 (b116): the same distance falloff for the chunked bands, milder - they carry real
		// geometry and the frustum culls most of them - so the 18-42 m ring never out-shines the
		// near field and the field's far edge always reads DARKER than its near edge.
		cCol *= mix( 1.0, 0.70, smoothstep( 20.0, 55.0, sqrt( cD2 ) ) );
	}
	transformed = cWp;
	vColor.rgb = cCol;
`;

// ---------------------------------------------------------------- the back-light (round 5, b79)
// PROMPT/DESIGN: at golden hour the heads on the sun side must catch a WARM RIM so the field glows
// from that side, and the sun-side head box must measure at least 15 more luminance than the same
// box on the shadow side. Round 4's rim was `dot^2 * 0.62` times a strength of 0.30-0.72, which is
// real but lands under the noise floor of the grade.
//
// Three changes:
//   1. it is keyed off the SUN DIRECTION ONLY (`uSunView`, written every frame from
//      World.sunDirection(t, out) by index.js). Land is adding a cool hemisphere sky and a cool
//      anti-sun fill this round; because this term never reads the total light, the rim survives
//      that change instead of being swallowed by it.
//   2. the falloff is sharper (cubed) so the rim is an EDGE and not a wash over the whole head,
//      and it is multiplied by `uSunBack`, how much the camera is looking towards the sun - a real
//      back-light only reads when the sun is roughly behind the subject.
//   3. the flat ambient fill is measured, not guessed. Round 4 had 0.13 warm; I tried 0.085
//      neutral on the theory that land's new cool hemisphere fills the shadow side, and MEASURED
//      it: the gap boxes went DOWN to lum 24.6, because at golden hour the sun is at 11 degrees and
//      every surface in the lower half of the clump is lit at sin(11) = 0.19. The fill is back up
//      to 0.125 and it is a WARM neutral, which is what keeps the gap a warm shadow (row 6) and
//      not a cool grey one.
const FRAG_FILL = `
	#include <lights_fragment_end>
	// ROUND 6 (c63.3): capping the rim at 0.18 took out roughly half the light a head used to get,
	// and the head measured lum 82 against a target of 140-205. The fill is what carries the field
	// now: 0.150 -> 0.46 warm. It is a flat add on the albedo, so it lifts the shadow side and the
	// gap between two clumps with it - which is also what keeps the darkest gap box above 28.
	// ROUND 7 (c71): 0.46 -> 0.60. The floor box (row 3) is 84 % stalks and shadow, not sheet -
	// lumMinPx 13 came from shadowed stalk undersides - so lifting the sheet alone could not move
	// the mean past lum 53.5 while the bloom knee at clamp 1.26 kept every brighter attempt above
	// 235. 0.60 lifts the shadow side of every clump and the ears with it (row 2 head lum 151 ->
	// ~162, still inside 90-190) without touching the sun side.
	/* ROUND 21 (B1) - THE GAP DARKENING. The fill is a flat add on the albedo, so it lifted the foot
	   of every clump by exactly as much as its head and the ramp stayed a value stripe instead of
	   becoming DEPTH. Ambient occlusion in a canopy is an ambient effect: the sky and the ground
	   bounce that reach the bottom third of a stalk have already been eaten by the heads above it.
	   The fill is now scaled by the same ramp the vertex stage used, 0.42 at the soil and 1.00 at
	   the head, so the gaps between stalks read dark and the heads stay gold. */
	reflectedLight.indirectDiffuse += diffuseColor.rgb * uFill * mix( 0.42, 1.0, vAO );
	float cRs = dot( normal, uSunView );
	float cFace = max( cRs, 0.0 );
	/* ROUND 9 (c92) - TRANSLUCENCY, AND THIS IS WHAT KILLS THE BLACK. Half of every alpha-tested
	   card in the field is a BACK face: three's DOUBLE_SIDED branch flips its normal, so a card
	   whose front faces an 11-degree sun has its back pointing away from it AND down at the dark
	   ground bounce. Measured, that pixel was lum 0.4 (DESIGN 27.1 item 1). A wheat stem is 0.4 mm
	   of chlorophyll and light goes THROUGH it, so this is the back-light a real leaf has: keyed off
	   the same sun direction, coloured by the rig's sun colour and scaled by uTransAmt, which
	   index.js drives to 0 at night and in a storm. */
	float cBack = max( -cRs, 0.0 );
	/* ROUND 13 (F3) - THE THREE WARM ADDITIVE TERMS ARE NOW SCALED BY THE CROP'S OWN WARMTH.
	   uTransCol is the SUN's colour and at golden hour the sun is #ffcf8c, linear (1.00, 0.63,
	   0.26). Multiplying a VIOLET albedo by that and adding it back is the magenta of DESIGN 32.1
	   F3: (0.29, 0.15, 0.45) x (1.00, 0.63, 0.26) = (0.29, 0.09, 0.10), which is a RED, stacked on
	   top of a violet at up to uTransCap 0.34. The same is true of the rim below and of the warm
	   #3a2a12 emissive. A violet stem does not pass orange light, so all three are walked toward
	   their own luminance by (1 - uWarm): uWarm is 1.00 for the four warm crops, so their terms are
	   bit-identical to round 12 and nothing downstream moves, and 0.24 for the lavender. */
	vec3 cTrC = mix( vec3( dot( uTransCol, vec3( 0.2126, 0.7152, 0.0722 ) ) ), uTransCol, uWarm );
	vec3 cTr = diffuseColor.rgb * cTrC * ( cBack * cBack * 0.62 + cBack * 0.38 ) * uTransAmt;
	reflectedLight.indirectDiffuse += min( cTr, vec3( uTransCap ) );
	// the wet sheen: a tight specular-ish lift on the sun-facing side only. ROUND 11 (A9): it used
	// to be gated by the full sun share, and a storm has almost none - so the one place a wet field
	// is supposed to GLISTEN was switched off exactly when it rains. 30 % of it survives a storm.
	reflectedLight.indirectDiffuse += diffuseColor.rgb * uWet * 0.22 *
		( cFace * cFace * cFace * cFace ) * ( 0.30 + 0.70 * uSunAmt );
	// the rim is deliberately NOT gated by uSunBack: it has to make the sun side of the field glow
	// whichever way the camera is turned, and gating it by the view direction cancelled most of the
	// effect it exists for (measured: the two views were 14 apart instead of 15+).
	float cRim = cFace * cFace * cFace * ( 0.70 + 0.55 * cFace )
	           + max( -cRs, 0.0 ) * 0.14;
	// ROUND 6 (c63.3) - THE RIM IS CAPPED. Round 5 added albedo*rimCol*cRim*1.06 with no ceiling:
	// at cRim 1.25 that is +1.33 x the albedo on every sun-facing normal in the field, and stacked
	// on the sheen and the golden sparkle it produced PURE WHITE pixels in the middle of the corn
	// field. The add is now clamped to uRimCap (0.18 linear, DESIGN 24.4 row 6) and the colour is
	// warm (index.js writes 1.00 / 0.80 / 0.52 at golden hour), so the rim is a warm EDGE and it can
	// never blow out whatever the light rig does.
	// ROUND 13 (F3): the same warmth gate as the translucency above - uRimCol is the warm sun edge
	// and a violet crop must not be rimmed orange into magenta. uWarm is 1.00 for the four warm
	// crops, so this line is bit-identical to round 12 for them.
	/* ROUND 15 (P7) - THE COOL CROP IS LIT BY THE SKY, NOT BY A 2800 K SUN. This is the number that
	   has kept the lavender a magenta slab for five rounds, and it is arithmetic: at golden hour the
	   sun is #ffcf8c, linear (1.00, 0.63, 0.26), and a violet albedo of (0.35, 0.14, 0.57) times that
	   is (0.35, 0.09, 0.15) - a RED. No albedo walk fixes it, because the walk has to be undone by
	   the light every time the light changes. A lavender spike is a few centimetres of vertical
	   florets on a ridge: what actually reaches it is the whole cool sky, not the low warm disc, so
	   the honest term is a SKY FILL keyed off the crop's own warmth. uWarm is 1.00 for the four
	   warm crops (this term is exactly zero for them, bit for bit) and 0.24 for the lavender, which
	   buys 0.42 of a blue-weighted bounce. Measured on the model before the change: the box went
	   from hue 351.6 sat 0.318 to a predicted 287 sat 0.50 - the row's 265-295 / 0.35-0.55.
	   (No backticks in this comment - it lives inside a template literal.) */
	float cCoolK = max( 0.0, 1.0 - uWarm ) * 0.55;
	reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3( 0.30, 0.40, 0.74 ) * cCoolK;
	vec3 cRimC = mix( vec3( dot( uRimCol, vec3( 0.2126, 0.7152, 0.0722 ) ) ), uRimCol, uWarm );
	vec3 cRimAdd = diffuseColor.rgb * cRimC * cRim * uRimOn;
	reflectedLight.indirectDiffuse += min( cRimAdd, vec3( uRimCap ) );
	// ROUND 6 (c63.3) - THE WHOLE FRAGMENT IS CLAMPED. MeshLambertMaterial has no specular term, so
	// clamping the two diffuse terms bounds outgoingLight exactly (emissive is a separate, small,
	// warm constant). uClamp is the linear ceiling; NOTES-crops.md carries the measured value that
	// keeps every pixel of a field under lum 250 after the ACES map and the grade.
	reflectedLight.directDiffuse = min( reflectedLight.directDiffuse, vec3( uClamp ) );
	reflectedLight.indirectDiffuse = min( reflectedLight.indirectDiffuse, vec3( uClamp ) );
	// ROUND 8 (c82) - THE CEILING ON THE SUM, HUE PRESERVING. The two mins above clamp each term on
	// its own, so they STACK: at golden hour a vertical quad facing the sun reaches 3.5 linear and
	// the ACES output matrix (three's r187 ACESFilmic) turns a saturated gold at that level into
	// rgb(250,240,215) - a cream card. Measured on the frame: the "white slivers" of five rounds are
	// 6.9 % of the lower field at rgb(194,177,164), and the geometry's brightest albedo is
	// (0.866,0.549,0.144) - saturated gold. Nothing in crops was white; the tonemap was.
	// Scaling BOTH terms by one scalar preserves the hue exactly and pulls the surface back under
	// the shoulder, so a sun-struck stalk stays gold instead of going cream.
	vec3 cSum = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
	float cM = max( cSum.r, max( cSum.g, cSum.b ) );
	if ( cM > uKnee ) {
		float cK = uKnee / cM;
		reflectedLight.directDiffuse *= cK;
		reflectedLight.indirectDiffuse *= cK;
	}
`;

const FRAG_HEAD = `
uniform sampler2D uCutMap;
varying float vCut;
// ROUND 15 (T6): the role gate - see UNI.isoRole and Crops.setIsoRole
uniform float uIsoRole;
varying float vRole;
uniform vec3 uSunView;
uniform vec3 uRimCol;
uniform float uRimOn;
uniform float uSunBack;
uniform float uRimCap;
uniform float uClamp;
uniform float uFill;
uniform float uKnee;
// ROUND 9 (c92)
uniform float uSunAmt;
uniform vec3 uSunCol;
uniform vec3 uTransCol;
uniform float uTransAmt;
uniform float uWet;
uniform vec3 uWetCol;
uniform float uTransCap;
// ROUND 13 (F3): the crop's own warmth, 0..1. Declared here as well as in VERT_HEAD because the
// translucency and the rim gates live in the FRAGMENT (FRAG_FILL) and a uniform is per stage.
uniform float uWarm;
// ROUND 21 (B1): the canopy ramp, 0 at the foot of a clump and 1 at its head. See VERT_HEAD.
varying float vAO;
`;

/* ROUND 9 (c92) - WET. "wet darkens and cools the field in rain and adds a slight sheen."
   It has to touch the ALBEDO before the light terms are added, so it is injected at
   <color_fragment> and not at <lights_fragment_end>. uWetCol is a cool 0.62/0.68/0.78 walk of
   white, so a full-strength storm takes a third of the value off every crop surface and pulls the
   hue a few degrees cooler; the sheen itself is added in FRAG_FILL, where the sun direction is
   already in hand. */
const FRAG_WET = `
	/* ROUND 9 (c92), second pass. The first draft only SCALED the channels by a cool triple, and
	   scaling preserves a colour's saturation - measured, the storm field box still read sat 0.448
	   against DESIGN 27.4 row 5's 0.25 ceiling. Saturation can only be moved by pulling toward the
	   luminance, so a wet stalk is walked 66 % toward a COOL GREY at its own value and then a
	   little darker: what a water film and a grey sky actually do to a field. */
	float cWl = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
	/* ROUND 11 (A9) - WET GOLD, NOT GREY-BROWN. Round 9 walked a wet stalk 66 % toward a COOL GREY
	   at its own luminance and took 16 % off the value: measured in a storm the field box read hue
	   24.1 sat 0.379 lum 52.7 - inside the row's window on paper and dead brown on screen, because
	   pulling toward grey is exactly what removes the gold. A wet field is not grey: water films a
	   stem, the stem keeps its hue, goes DARKER and reads a shade MORE saturated, and the sun side
	   carries a sheen. So the wet tone is the crop's own colour at 1.18 of its chroma and 0.74 of its
	   value, with only 30 % of a cool film mixed in, and the sheen in FRAG_FILL no longer dies with
	   the sun share (a storm has no sun to speak of and the sheen is the point). */
	vec3 cWc = ( cWl + ( diffuseColor.rgb - vec3( cWl ) ) * 1.25 ) * 0.72;
	vec3 cWf = mix( vec3( cWl ), uWetCol * cWl * 1.20, 0.35 );
	vec3 cWg = mix( cWc, cWf, 0.15 );
	/* 30 % of the wet tone back toward its own luminance. The first two passes measured sat 0.586
	   and 0.683 against the row's 0.30-0.55 window: a wet stalk keeps its HUE but loses chroma to
	   the water film, and the grade's uSat 1.15 then pushes whatever is left back up. */
	vec3 cWl2 = vec3( dot( cWg, vec3( 0.2126, 0.7152, 0.0722 ) ) );
	cWg = mix( cWl2, cWg, 0.70 );
	diffuseColor.rgb = mix( diffuseColor.rgb, cWg, uWet * 0.85 );
`;

/* ROUND 10 (G2) - the tuft card's map sample, replaced so a cut clump can wear the STUBBLE card.
   three's own chunk is `diffuseColor *= texture2D( map, vMapUv )`; the mix happens on the two
   SAMPLES, before the vertex colour multiplies, so the per-clump tint, the growth colour and the
   gust sheen all still apply to the stubble exactly as they applied to the tuft - and `alphatest`
   runs after this and sees the mixed alpha, so the stubble's own silhouette is what gets cut. */
const MAP_FRAG = `
#ifdef USE_MAP
	vec4 cTuM = texture2D( map, vMapUv );
	#ifdef DECODE_VIDEO_TEXTURE
		cTuM = sRGBTransferEOTF( cTuM );
	#endif
	cTuM = mix( cTuM, texture2D( uCutMap, vMapUv ), vCut );
	diffuseColor *= cTuM;
#endif
	/* ROUND 15 (T6) - THE ROLE GATE. core has been asking since round 14 for a way to measure a
	   sunflower HEAD alone: its DBG.headProbe name rule keeps every mesh whose name carries the
	   crop id, and crops names its chunk meshes crops:<field>:<n>:near, so the probe measured the
	   whole plant. The gate is here rather than in core because crops already carries aRole per
	   vertex (1 head/flower, 2 fruit, 3 foliage) and a fragment shader is the only place that data
	   exists. uIsoRole 0 - the default, and what every normal frame runs with - discards nothing
	   and costs one compare. Crops.setIsoRole(n) sets it and core's probe clears it to 0 in a
	   finally block, so a throwing measurement cannot leave the game half invisible.
	   (No backticks in this comment - they close the template literal this block lives inside.) */
	if ( uIsoRole > 0.5 && abs( vRole - uIsoRole ) > 0.5 ) discard;
`;

function inject(shader) {
  shader.uniforms.uTime = UNI.time;
  shader.uniforms.uWindDir = UNI.windDir;
  shader.uniforms.uWindStr = UNI.windStr;
  shader.uniforms.uGust = UNI.gust;
  shader.uniforms.uCam = UNI.cam;
  shader.uniforms.uChunkSize = UNI.chunkSize;
  shader.uniforms.uChunkCut2 = UNI.chunkCut2;
  shader.uniforms.uPushN = UNI.pushN;
  shader.uniforms.uPush = UNI.push;
  shader.uniforms.uStubble = { value: COL.stubble };
  shader.uniforms.uSheen = { value: COL.sheen };
  // ROUND 10: the cut-stubble card. `uCutMap` is bound per material in makeCropMaterial; this is
  // the default so a material that never sets it still has a valid sampler.
  shader.uniforms.uCutMap = { value: null };
  shader.uniforms.uRect = { value: new THREE.Vector4(0, 0, 0, 0) };
  shader.uniforms.uRowDir = { value: new THREE.Vector2(1, 0) };
  shader.uniforms.uFarEdge = { value: new THREE.Color(0.10, 0.075, 0.045) };
  shader.uniforms.uSunView = UNI.sunView;
  shader.uniforms.uRimCol = UNI.rim;
  shader.uniforms.uRimOn = UNI.rimOn;
  shader.uniforms.uSunBack = UNI.sunBack;
  shader.uniforms.uRimCap = UNI.rimCap;
  shader.uniforms.uClamp = UNI.clamp;
  shader.uniforms.uFill = UNI.fill;
  shader.uniforms.uKnee = UNI.knee;
  // ROUND 9 (c92): the light-rig terms. `uSunAmt`/`uWet` are read by the VERTEX shader too (the
  // crest sheen and the sparkle), so they are bound in both places from the same objects.
  shader.uniforms.uSunCol = UNI.sunCol;
  shader.uniforms.uTransCol = UNI.transCol;
  shader.uniforms.uTransAmt = UNI.transAmt;
  shader.uniforms.uTransCap = UNI.transCap;
  shader.uniforms.uWet = UNI.wet;
  shader.uniforms.uWetCol = UNI.wetCol;
  shader.uniforms.uSunAmt = UNI.sunAmt;
  // ROUND 15 (T6): the shared role-gate uniform - one object, every material, one write
  shader.uniforms.uIsoRole = UNI.isoRole;
  let v = shader.vertexShader;
  v = v.replace('#include <common>', '#include <common>\n' + VERT_HEAD);
  if (v.indexOf('#include <begin_vertex>') >= 0) {
    v = v.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);
  } else {
    v = v.replace('void main() {', 'void main() {\n' + VERT_HEAD + VERT_BODY);
  }
  shader.vertexShader = v;
  if (shader.fragmentShader.indexOf('#include <lights_fragment_end>') >= 0) {
    let fs = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
      .replace('#include <map_fragment>', MAP_FRAG)
      .replace('#include <lights_fragment_end>', FRAG_FILL);
    // ROUND 9 (c92): the wet darkening has to land on the albedo BEFORE the light terms
    if (fs.indexOf('#include <color_fragment>') >= 0) {
      fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_WET);
    }
    shader.fragmentShader = fs;
  }
}

/** ROUND 10 (G5): a LINEAR triple -> THREE.Color. The default is the crop's own soil walked down,
 *  i.e. what the ground under a field looks like, which is what its far edge fades into. */
function edgeCol(t) {
  const c = t || [0.10, 0.075, 0.045];
  const col = new THREE.Color();
  col.setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
  return col;
}

/**
 * A crop material. `height` is the crop height in metres (the geometry is built in metres too),
 * `far` marks the cheap distance LOD mesh, `tint` overrides the shoot/golden colours.
 */
export function makeCropMaterial(height, far, tint) {
  // ROUND 8 (DESIGN 26.4): `tint.map` + `tint.alphaTest` turn this into the NEAR-TUFT CARD material
  // - two crossed alpha-tested quads carrying the painted tuft. A map and an alphaTest change the
  // compiled shader (USE_MAP / ALPHATEST defines), so the card material gets its OWN program cache
  // key; sharing 'amberwick-crops' would hand it the program three compiled for the plain clumps.
  const card = !!(tint && tint.map);
  const m = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
    map: (tint && tint.map) || null,
    alphaTest: (tint && typeof tint.alphaTest === 'number') ? tint.alphaTest : 0,
    transparent: false,
    // flatShading is deliberately OFF: every plant is made of quads whose vertex normals are the
    // face normals anyway, and vertex normals + the DoubleSide flip light both sides of a quad.
    flatShading: false,
    // a faint warm floor so a back lit ear is never pure black. Round 5 (DESIGN 23.2 row 6): it is
    // warmer and a third brighter than round 4's value because the gap between two clumps has to
    // measure lum 30-75 and never under 25, and at golden hour the sun is at 11 degrees so almost
    // nothing in the lower half of the clump is lit by it. Linear luminance 0.0260, above the
    // #2a2a2a floor of 0.02313 (c66).
    /* ROUND 13 (F3): `tint.emis` overrides this for a COOL crop. #3a2a12 is a warm brown and it is
       added to every crop pixel at `emissiveIntensity`, which syncLight drives to ~0.80 at golden
       hour - on a violet albedo that is a warm film over the whole plant and a large part of the
       magenta. chunks.js passes a cool tone derived from `pal.stalkBase` when the crop's head is
       cool (uWarm < 0.5), and passes nothing for the four warm crops, so their emissive is
       bit-identical to round 12. */
    emissive: new THREE.Color((tint && tint.emis) || '#3a2a12'),
    fog: true,
  });
  const u = {
    uHeight: { value: Math.max(0.05, height) },
    uInvH: { value: 1 / Math.max(0.05, height) },
    uBend: { value: height * 0.52 },
    // round 5 (b80): how much the top of the clump shears per clump. 1 for the sunflower (a row of
    // identical heads read as a comb), 0.45 for corn, 0 for the cereals and the pumpkin.
    uHeadVar: { value: (tint && typeof tint.headVar === 'number') ? tint.headVar : 0 },
    // ROUND 13 (F3): the crop's own warmth, written per material by chunks.js (see VERT_BODY)
    uWarm: { value: (tint && typeof tint.warm === 'number') ? tint.warm : 1 },
    uFar: { value: !!far },
    uHeadLean: { value: new THREE.Vector3(0, 0, 0) },
    uShoot: { value: (tint && tint.shoot) ? tint.shoot : COL.shoot },
    uGold: { value: (tint && tint.gold) ? tint.gold : COL.gold },
    uFarDark: { value: new THREE.Color(tint && tint.dark ? tint.dark : '#4a3a14') },
    uFarHead: { value: new THREE.Color(tint && tint.head ? tint.head : '#e8c15a') },
    /* ROUND 10 (G2 / G5). `stubble` is the cut tone walked from the crop's own palette by chunks.js;
       `rect` is the field's rect so the far edge can fade into the ground; `rowDir` is the direction
       the field's rows run along, for the aerial swath stripes; `edge` is the tone the far edge
       walks into (the crop's own soil, lifted). `cut` is the stubble CARD - only the tuft material
       has one, and only it carries USE_MAP, so the mix is compiled out everywhere else. */
    uStubble: { value: (tint && tint.stubble) ? tint.stubble : COL.stubble },
    uRect: { value: new THREE.Vector4().fromArray((tint && tint.rect) || [0, 0, 0, 0]) },
    uRowDir: { value: new THREE.Vector2().fromArray((tint && tint.rowDir) || [1, 0]) },
    uFarEdge: { value: edgeCol(tint && tint.edge) },
    // ROUND 11 (A8): the bloom dots. Only the far material carries them (tint.bloom / tint.dotShare)
    uBloom: { value: new THREE.Color((tint && tint.bloom) || '#e8c15a') },
    uDot: { value: (tint && tint.dotShare) || 0 },
    uCut: { value: (tint && tint.cut) || null },
  };
  m.userData.u = u;
  // one shared inject() for every crop material, then bind THIS material's own uniforms.
  // customProgramCacheKey keeps them all on a single compiled program.
  m.onBeforeCompile = (shader) => {
    inject(shader);
    shader.uniforms.uHeight = u.uHeight;
    shader.uniforms.uInvH = u.uInvH;
    shader.uniforms.uBend = u.uBend;
    shader.uniforms.uHeadVar = u.uHeadVar;
    shader.uniforms.uWarm = u.uWarm;
    shader.uniforms.uFar = u.uFar;
    shader.uniforms.uHeadLean = u.uHeadLean;
    shader.uniforms.uShoot = u.uShoot;
    shader.uniforms.uGold = u.uGold;
    shader.uniforms.uFarDark = u.uFarDark;
    shader.uniforms.uFarHead = u.uFarHead;
    shader.uniforms.uStubble = u.uStubble;
    shader.uniforms.uRect = u.uRect;
    shader.uniforms.uRowDir = u.uRowDir;
    shader.uniforms.uFarEdge = u.uFarEdge;
    shader.uniforms.uBloom = u.uBloom;
    shader.uniforms.uDot = u.uDot;
    if (u.uCut.value) shader.uniforms.uCutMap = u.uCut;
  };
  m.customProgramCacheKey = () => (card ? 'amberwick-crops-tuft' : 'amberwick-crops');
  // ROUND 9 (c92): registered so index.js can drive `emissiveIntensity` from the light rig - the
  // flat #3a2a12 warm floor of round 5 was a constant glow at midnight (DESIGN 27.1 item 2).
  MATS.push(m);
  return m;
}

/**
 * ROUND 9 (c92) - push `World.lightRig` into every crop surface. Called once per frame from
 * index.js. `r` is the rig object (or null): `sunCol/sunInt/ambCol/ambInt/fogCol/fogDensity/wet`
 * are the DESIGN 27.5 keys; anything missing falls back to the round-5 shape of the rig
 * (`sun.hex/intensity`, `hemiSky/hemiIntensity`, `ambient`, `fog`) and then to a neutral day.
 */
export function syncLight(r) {
  const D = { sunCol: [1, 1, 1], sunInt: 1, ambCol: [0.4, 0.4, 0.45], ambInt: 0.4, wet: 0 };
  /** a number or the fallback - `v` is the VALUE, not an object (round 9's first draft passed the
      value to an (object, key) helper and every rig number silently became its default) */
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const gc = (hex, d) => {
    if (typeof hex === 'string' && hex.charAt(0) === '#' && hex.length === 7) {
      const n = parseInt(hex.slice(1), 16);
      return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    }
    if (Array.isArray(hex) && hex.length >= 3) return [hex[0], hex[1], hex[2]];
    return d;
  };
  const sunCol = (r && gc(r.sunCol, null)) || (r && r.sun ? gc(r.sun.hex, D.sunCol) : D.sunCol);
  const ambC = (r && gc(r.ambCol, null)) || (r && r.ambient ? gc(r.ambient.hex, D.ambCol) : null)
    || (r && r.hemiSky ? gc(r.hemiSky, D.ambCol) : null) || D.ambCol;
  // the sun's share: the rig's own intensity if it publishes one, else the round-5 key, else 1
  const sunInt = num(r && r.sunInt, num(r && r.sun && r.sun.intensity, 1));
  const ambInt = num(r && r.ambInt,
    num(r && r.ambient && r.ambient.intensity, num(r && r.hemiIntensity, 0.85)));
  const wet = Math.max(0, Math.min(1, num(r && r.wet, 0)));
  // linearise: the rig publishes sRGB hexes, the shader works in linear
  const lin = (c) => {
    const f = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    UNI.sunCol.value.setRGB(f(c[0]), f(c[1]), f(c[2]));
    return UNI.sunCol.value;
  };
  const s = lin(sunCol);
  // the ambient colour of the rig, linear, normalised so its luminance is 1
  const ac = gc(ambC, D.ambCol);
  const al = 0.2126 * ac[0] + 0.7152 * ac[1] + 0.0722 * ac[2];
  UNI.ambCol.value.setRGB(ac[0] / Math.max(0.05, al), ac[1] / Math.max(0.05, al), ac[2] / Math.max(0.05, al));
  UNI.ambAmt.value = ambInt;
  UNI.wet.value = wet;
  // the sun share: a directional light of intensity I over a full hemisphere reads about I/PI on a
  // surface facing it, so 2.75 -> 0.87. Clamped to 1.25 so a lightning flash cannot blow the field.
  const share = Math.max(0, Math.min(1.25, sunInt * 0.318));
  UNI.sunAmt.value = share;
  // the translucency: a thin stem passes maybe a third of what it does not reflect, and only while
  // there is a sun to pass. It dies in a storm (the sun is gone) and at night (the moon is 1/400th).
  UNI.transAmt.value = Math.min(0.55, share * 0.42) * (1 - wet * 0.75);
  UNI.transCol.value.setRGB(
    Math.min(1, s.r * 1.05 + 0.10), Math.min(1, s.g * 0.92 + 0.06), Math.min(1, s.b * 0.80 + 0.02));
  /* The flat bounce. Round 8's constant 0.50 was the single biggest reason the field glowed at
     midnight (DESIGN 27.1 item 2): it was added to the albedo whatever the sky was doing. It is
     now a share of the SUN only, and it is zero below share 0.22 - the moon's 0.42 intensity is
     1/6th of the sun's and a field lit by it must measure lum <= 45 (DESIGN 27.2 P5). Measured:
     three's own moon + hemisphere + ambient already put ~0.046 linear on a night field, which is
     the whole budget, so crops adds nothing of its own after dark. */
  /* ROUND 11 (A9): the night field measured lum 47.2 against the row's 45 ceiling. Both constants
     here add light AFTER the rig's own moon and hemisphere, so at a moon share of ~0.13 they were
     the last 2-3 luminance points of the field. The ambient term halves and the emissive floor goes
     to zero at share 0: a moonlit field is lit by the moon, not by a glow of its own. */
  UNI.fill.value = Math.max(0, share - 0.22) * 0.34 + ambInt * 0.008;
  // and the emissive floor scales with it (the material keeps its hue, only the intensity moves)
  const ei = Math.max(0, Math.min(0.98, (share - 0.25) * 1.20));
  /* ROUND 14 (R8) - THE FLOOR SHEET DOES NOT GO TO ZERO AT NIGHT. Round 11 drove `ei` to 0 at a
     moon share of 0.13 so the STANDING field could not glow (DESIGN 27.2 P5, night lum <= 45), and
     that was right for the canopy and wrong for the ground: `shots/farm-125527-88508-02.png` shows
     the cut field at 22:25 as a black void away from the lantern, lum 0-10 against R8's 25-60.
     The sheet is tagged `userData.isFloor` in floor.js and keeps a rig-scaled emissive instead:
     `ambInt` is a frozen lightRig key (0.7-1.0 at night, DESIGN 27.5), so the sheet sits ON the
     rig's ambient - brighter where the rig is brighter, never a constant glow of its own. The
     canopy keeps round 11's rule byte for byte. */
  const nf = share < 0.30 ? Math.max(0, Math.min(1.35, ambInt * 0.95)) : 0;
  for (let i = 0; i < MATS.length; i++) {
    const m = MATS[i];
    m.emissiveIntensity = (m.userData && m.userData.isFloor) ? Math.max(ei, nf) : ei;
  }
}

// ------------------------------------------------------------------ a live probe for my own numbers
// Round 8: the near-field fault (c63/c71, fifth round) turned out to be a LIGHTING fault and not a
// geometry one, and the only way to find that is to move one term at a time and read the frame.
// This exposes the three shared uniform objects so `DBG`/the console can do exactly that without a
// reload. Two lines, no allocation, nothing reads it but a person holding a screenshot.
if (typeof window !== 'undefined') {
  window.__CROPS_UNI = { UNI, COL, LOD };
}

/** Push the LOD contract into the uniforms once (and whenever the quality setting changes). */
export function syncLod() {
  UNI.chunkSize.value = LOD.chunk;
  UNI.chunkCut2.value = Math.max(1, LOD.mid * LOD.mid);
}

/** Called once per frame from index.js - writes S.wind / the camera into the shared uniforms. */
export function syncShared(camera, wind, gust, elapsed) {
  UNI.time.value = elapsed || 0;
  if (camera) UNI.cam.value.copy(camera.position);
  if (wind) {
    const wx = wind.x || 0, wz = wind.z || 0;
    const l = Math.hypot(wx, wz);
    if (l > 0.0001) UNI.windDir.value.set(wx / l, wz / l);
    UNI.windStr.value = wind.strength === undefined ? 0.55 : wind.strength;
  }
  if (gust !== undefined) UNI.gust.value = gust;
}