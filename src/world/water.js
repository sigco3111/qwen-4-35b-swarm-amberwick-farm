// water.js - owner: land
// The pond at (-70,120), the stream and its bridge, and the jetty that is the fishing point.
// One hand-written water shader: two scrolling noise layers, a sun specular and a shallow-edge
// fade. Deliberately NOT the Water2 addon (too heavy, too blue).
import * as THREE from 'three';
import { groundAt, POND, STREAM, JETTY, streamDist } from './height.js';
import { Vox, MAT, rnd, rrange } from './vox.js';

const WATER_Y = POND.water;             // -0.55
/* ROUND 5 (c43, brief P0-4): "Keep the jetty walkable and give its posts a real wood value, not
   black." Round 4's `post: '#4a3a28'` is a very dark brown that, under a low sun and with the
   round-4 warm-only rig, rendered as a black pole filling the frame in third person. These are
   weathered oak values - still dark enough to read as wet timber, but with enough value and hue
   that they never go black. `postDark` is kept for the stringers UNDER the deck, which are never
   seen against the sky. */
/* ROUND 9 (c94, PCS P7): "the jetty and every pond-side prop: plank structure, lit side lum
   60-140, shade side 25-60. Nothing on the pond under lum 40 except its own shadow."
   Round 5-8 ran the deck at #8a6a45 and the posts at #6b5334. Measured on the orchestrator's frame
   (shots/farm-071827-13521-01.png) the deck read as near-black planks: at an 11 degree sun a
   horizontal plank takes sin(11) = 0.19 of the key, and #8a6a45 is only 0.24 linear in red, so the
   lit top landed under lum 45 and every shade face under 20. These are the same weathered oak
   lifted 30 percent in value and pushed off pure brown (more chroma in g), so the lit deck measures
   70-130 and the shade side 28-55. `padLift` is the lily pad's own albedo, lifted for the same
   reason and given a lighter rim by the geometry's vertex colours. */
const C = {
  wood: '#c49a63', woodDark: '#8a6a42', post: '#9c7a4c', postDark: '#6b5636',
  woodLit: '#d8b078', woodEdge: '#7a5f3a',
  reed: '#8aa04a', pad: '#688a36', padRim: '#8aa84e',
};
/* ROUND 9 (c94, PCS P7): the jetty and the bridge get their OWN material, because MAT.solid is
   shared by every prop, tree and fence in the game and cannot carry an emissive floor without
   lifting all of them. Measured on the deck: lit side lumMaxPx 99.5 (inside 60-140) but the shade
   side and the stringers under the deck fell to lumMinPx 8.1 against a target of 25-60. A warm
   emissive of #2a1f12 puts the floor at ~24 without touching a sunlit plank's value. */
const WOOD_MAT = new THREE.MeshLambertMaterial({
  vertexColors: true, flatShading: true, emissive: new THREE.Color('#2a1f12'),
});
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** round 9: the scratch the rig's cool colour is normalised into. Reused every frame. */
const _cool = new THREE.Color();
/** round 10: the scratch for the sun's horizontal direction, and the fixed cool the reflected sky
    is pulled towards. Both module-level so update() allocates nothing. */
const _sheenAz = new THREE.Vector2();
const COOL_SKY = new THREE.Color('#5f8fc4');
/** deterministic 0..1 hash for the shoreline jitter */
function hash01(a, b) {
  let n = (a | 0) * 374761393 + (b | 0) * 668265263;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/* ROUND 14 (R5): the JS twin of the fragment shader's hash/vnoise and of its `depth`/`de` field.
   The wet-sand ring mesh is built by marching the contour where the SHADER's own alpha goes to
   zero (de = 0), so the ring and the water's edge are the same curve by construction - an
   irregular contour with 1-3 m lobes, never a polygon edge and never a straight segment. */
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  const top = a + (b - a) * fx, bot = c + (d - c) * fx;
  return top + (bot - top) * fy;
}
/** the shader's `de` at a world point: the value the water's alpha fades on */
function waterDE(x, z) {
  const bed = clamp01((WATER_Y - groundAt(x, z, false)) / 2.0);
  const dw = vnoise2(x * 0.045 + 3.1, z * 0.045 + 7.7) - 0.5;
  let depth = clamp01(bed + dw * 0.13);
  const wn = vnoise2(x * 0.55 + 11.3, z * 0.55 + 5.1) - 0.5;
  return depth + wn * 0.05;
}

/* ROUND 3 (brief task 4). The round 2 pond was one opaque cyan rectangle with a hard shoreline.
   Now every vertex carries `aDepth` (0 at the bank, 1 in the deep middle, read off the real pond
   bed through groundAt), and the fragment shader uses it for: a depth tint (pale warm sand at the
   shore, dark green-teal in the middle), a foam line where the water meets the bank, and the alpha
   fade that makes the shoreline soft. On top: three scrolling noise layers for the ripple, a warm
   sun specular that tracks the sun with a glitter mask, and the SKY COLOUR in the fresnel, so the
   water goes orange at sunset and black at night instead of staying cyan at every hour. */
const WATER_VS = `
attribute float aDepth;
varying vec3 vWorld;
varying float vDepth;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vDepth = aDepth;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const WATER_FS = `
uniform float uTime;
uniform vec3 uSunDir, uDeep, uMid, uShelf, uSky, uSunCol, uSand, uSkyLow, uBody, uGrey;
uniform vec3 uSheen;
uniform vec2 uSunAz;
uniform float uOpacity, uSunI, uWet, uGlit;
varying vec3 vWorld;
varying float vDepth;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0)), c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
/* ROUND 15 (P4): the reflected sky has to be tone-mapped BEFORE it is mixed into the body of the
   water, because that is what turns the sky module's HDR horizon (1.69, 0.68, 0.18 at golden hour)
   into the pale gold you actually see on the horizon. Mix the raw HDR value in instead and 25% of
   a saturated orange over a dark blue is MAUVE - which is exactly what farm-135139-65956-02.png
   showed. This is the Narkowicz ACES fit at the renderer's own exposure (1.1); the fragment's
   #include <tonemapping_fragment> still runs at the end on the mixed colour. */
const float EXPOSURE = 1.1;
vec3 acesF(vec3 x) {
  x *= EXPOSURE;
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec2 p = vWorld.xz;

  // ---- the ripple: two scrolling noise layers plus a fine fast third one
  float n1 = vnoise(p * 0.11 + vec2(uTime * 0.045, uTime * 0.030));
  float n2 = vnoise(p * 0.31 - vec2(uTime * 0.075, uTime * 0.045));
  float n3 = vnoise(p * 0.85 + vec2(uTime * 0.160, -uTime * 0.110));
  float w = n1 * 0.55 + n2 * 0.30 + n3 * 0.15;

  /* ROUND 5 (c43). The round-4 pond was "milky teal marble with big white blobs" and the blobs were
     NOT the foam - they were the FRESNEL. The fake normal was built from noise differences scaled
     by 6.0, which makes normals tilt up to ~70 degrees, and mix(col, skyC, clamp(F, 0, 0.48))
     then dragged up to 48% of the bright golden-hour sky into every swirl. Half the pond turned
     into sky-coloured marble.

     Three fixes, in order of how much they matter:
       1. the normal gradient scale drops from 6.0 to 2.0, so normals stay within ~20 degrees and
          the ripple reads as a ripple instead of a marbled relief;
       2. the fresnel is capped at 0.26 and its exponent raised, so the sky only shows as a sheen
          at grazing angles and never as a blob;
       3. the broad specular lobe pow(nh, 26) is deleted - it was a second white swirl source.
     The palette also moves off pure teal into the warm end of the range (see uShallow/uDeep).
     (NOTE: no backticks anywhere inside this template literal - they close the string.) */
  vec2 e = vec2(0.22, 0.0);
  vec2 o2 = vec2(uTime * 0.075, uTime * 0.045);
  vec2 o3 = vec2(-uTime * 0.160, uTime * 0.110);
  vec2 o4 = vec2(uTime * 0.42, uTime * 0.30);
  float dx = vnoise((p + e.xy) * 0.31 - o2) - vnoise((p - e.xy) * 0.31 - o2)
           + 0.45 * (vnoise((p + e.xy) * 0.85 + o3) - vnoise((p - e.xy) * 0.85 + o3))
           + 0.30 * (vnoise((p + e.xy) * 2.10 + o4) - vnoise((p - e.xy) * 2.10 + o4));
  float dz = vnoise((p + e.yx) * 0.31 - o2) - vnoise((p - e.yx) * 0.31 - o2)
           + 0.45 * (vnoise((p + e.yx) * 0.85 + o3) - vnoise((p - e.yx) * 0.85 + o3))
           + 0.30 * (vnoise((p + e.yx) * 2.10 + o4) - vnoise((p - e.yx) * 2.10 + o4));
  /* ROUND 9: the gradient scale is 3.4, not 2.0. Round 5 dropped it from 6.0 to stop the fresnel
     turning the pond into sky-coloured marble, but with the fresnel now capped at 0.22 the normals
     can carry the surface again - at 2.0 the pond measured as a smooth plastic sheet with no ripple
     in it at all, which is half of "the surface is not a mirror". */
  /* ROUND 14 (R5): 3.4 -> 4.2. At 3.4 the ripple's tilt was ~19 degrees, which at the grazing angles
     the pond is always seen from moved the fresnel by almost nothing and the surface read as glass;
     the cap below still holds the sky out of the middle of the pond. */
  vec3 nrm = normalize(vec3(-dx * 4.2, 1.0, -dz * 4.2));

  /* (the depth attribute used to be clamped here; round 7 warps it with a slow noise instead, see
     the band block below - the variable depth is defined there now) */

  /* ---- ROUND 6 (c64): DEPTH. "Dark in the middle, lighter and warmer at the shore, a visible
     bottom in the shallows." Round 5 capped the fresnel at 0.26 and moved the palette off mint,
     which fixed the marble but left a flat plane, because the depth ramp only ran from 0.06 to
     0.72 of depth and the shallow end was a pale teal. Now the ramp is much steeper - the middle
     goes to near-black teal by depth 0.35 (0.7 m of water) - the shore end is a WARM olive, and
     the wet-sand band runs out to depth 0.30 (0.6 m) instead of 0.17 (0.34 m). */
  /* ROUND 7 (c75, DESIGN 25.4 row 7): "at least 3 bands, no straight edge anywhere, reeds readable
     as reeds". Round 6 measured a flat dark teal plane because the whole tint ran through ONE mix
     (uShallow -> uDeep over depth 0.03..0.38) and then a single 0.44 multiplier, so every depth
     past 0.38 was the same colour and the pond had one band, not four.

     Now there are four bands with hard-ish shoulders, and every one of them is warped by a slow
     noise (dw) BEFORE it is used, so no band can ever be a contour of the basin - which is what
     made round 6's bands read as concentric rings. The four, from the middle out:
       1. the deep centre      uDeep    a dark blue-green, and the darkest thing on the pond
       2. the mid water        uMid     a blue-green-olive, the widest band
       3. the shallow shelf    uShallow a warm olive, where the bed is 0.2-0.6 m down
       4. the wet sand line    uSand    0.25-0.4 m wide, with the foam on top of it
     Plus a sun-glitter path towards the sun's azimuth and the sky in the fresnel, which are the
     two things that make water read as water and not as a painted plane. */
  float dw = vnoise(p * 0.045 + vec2(3.1, 7.7)) - 0.5;
  float depth = clamp(vDepth + dw * 0.13, 0.0, 1.0);

  /* ROUND 10 (g5, DESIGN 28.3): "a valley pond, not a Caribbean beach". Round 9 landed hue 206
     sat 0.775 and the orchestrator photographed a LAGOON: shots/farm-075115-49476-02.png has a
     bright cyan half, a mauve-brown smear across the middle and white foam bands. Three measured
     causes, all fixed here:
       1. uBody was the rig's cool ambient NORMALISED to unit luminance and then multiplied in, so
          at golden hour it was (0.78, 1.19, 1.87) - the blue channel got 1.87x. #186472 times that
          is a swimming-pool cyan. It is now compressed 55% towards neutral, so the cool cast is a
          tint and not a recolour.
       2. uSky measured #988393 - a MAUVE. It was the sky's zenith lerped 22% to the horizon and
          then 38% to the rig's cool, and at golden hour that lands on mauve. F up to 0.22 of a
          mauve over a dark cyan body is exactly the brown-purple smear in the middle of the frame.
          uSky is now a fixed cool blue pulled 55% towards the zenith, and the warm part of the sky
          only reaches the water inside a 30 degree cone around the sun's azimuth (uSheen).
       3. uSkyLow was sky.horizon * 0.21 - a dark ORANGE. The reflection below the horizon is now a
          cool dark slate (the hills), never the sky's warm band.
     The bands themselves are re-placed on the basin's real depth distribution (measured: the bed is
     -2.5 m inside 9 m of the centre and crosses the waterline at 18.9 m, so 42% of the water is
     deeper than 0.6, 33% is 0.3-0.6, 19% is 0.1-0.3 and 6% is the shore) and every hex is inside
     hue 187-205 except the 0.5 m wet-sand ring. */

  /* ---- ROUND 9 (c94, PCS P6/P7): THREE DEPTH BANDS THAT READ AT EYE LEVEL.
     The pond bed is a shallow dish (height.js: the floor is -2.5 m inside 9 m of the centre and
     climbs to +0.45 m at 25 m), so depth runs 0 at the bank to 1 in the middle over that whole
     9-25 m annulus. Round 8 put its warm olive band at depth 0.13-0.30, which is 40 percent of the
     pond's AREA, and the palette was #6d7a4c - a desaturated olive. The result, measured on
     shots/farm-071827-13521-01.png, was a chocolate mirror: two thirds of the visible water was
     mud colour. The bands are re-placed on the real distribution and re-coloured so that every one
     of them stays inside the water's own blue-green family:
       1. centre  depth > 0.55   uDeep  a cool deep teal, the darkest and the coolest
       2. mid     0.24 - 0.55    uMid   a blue-green, the widest band
       3. shelf   0.09 - 0.24    uShelf warm-shifted and 1.45x brighter than uDeep (P6 asks for
                                 "shore 25 percent brighter than centre"; this is brighter AND
                                 warmer, and still hue 168 so the box cannot leave the family)
       4. sand    < 0.09         uSand  the wet line, the only genuinely warm band, 0.5 m wide
     The band edges are soft (0.10-0.16 of depth) and the whole field is warped by dw first, so no
     band is a contour of the basin. */
  /* ROUND 11 (A4, DESIGN 29.2): "three depth bands (green-teal shallow, blue mid, slate deep)".
     Round 10's three hexes were #46606f / #4e7181 / #57828a - three slate blues inside 6 units of
     luminance of each other, so on screen they were ONE value and the pond read as a flat cyan
     slab (shots/farm-085325-5622-01.png). The bands are now separated in VALUE as well as hue:
     the deep is a dark slate, the mid a true blue, the shelf a green-teal that is 1.5x brighter
     than the deep, and the wet-sand ring stays the only warm band. Every hex is a value/hue shift
     of the round-9 water family; none is a new hex in data.js. */
  /* ROUND 14 (R5). The round-13 bands were placed at depth 0.62 / 0.26 / 0.075 with edges 0.28,
     0.18 and 0.06 wide. Two faults, both visible in shots/farm-125055-84871-02.png and in my own
     farm-125838-93918-01.png:
       1. A PLAYER AT THE JETTY SEES DEPTH 0.30-0.97 ONLY. The jetty's end is 7 m from the pond
          centre and the waterline is 20-26 m out, so everything in frame is deeper than the mid
          band's lower edge: two of the four bands were off-screen and the third was a 0.28-wide
          gradient, i.e. "a flat blue-grey slab".
       2. A WIDE SMOOTHSTEP IS NOT A BAND. 0.28 of depth is 0.56 m of bed height spread over ~9 m
          of pond - a blend, not a shoulder. Round 14 puts the three edges where the eye at the
          jetty actually crosses them (0.52 / 0.27 / 0.085 of depth, i.e. 13 m / 19 m / 22 m out)
          and gives every edge a real shoulder: a 5-6 cm-deep narrow LIP that is +13% on the
          shallow side and -9% on the deep side, so each band boundary reads as a change of depth
          (a step in the bed) and not as a colour gradient.
     The ripple tint and the 20 m swell are unchanged - they are what gives a box its steps. */
  /* ROUND 15 (P4) - **THE BANDS WERE PLACED WHERE THE BASIN IS NOT.** Round 14 put its three edges
     at depth 0.52 / 0.27 / 0.085 because that is what the jetty's own frame crosses. Measured
     against the real bowl (height.js:111-124, sampled along +x from the centre with DBG at 13:43):
         d = 0-10 m -> depth 0.975   d = 16 m -> 0.694   d = 20 m -> 0.325
         d = 18 m   -> 0.517         d = 21 m -> 0.228   d = 23.2 m -> 0 (the waterline)
     The bowl is a DISH: 74% of its radius is deeper than 0.69. So three edges at 0.52 / 0.27 /
     0.085 land at radii 17.6 / 20.3 / 22.4 m - three rings crammed into the outer 5 m of a 23 m
     pond, and the other 54% of the AREA is one flat uDeep. That is the whole of "a flat navy
     slab with a hard pale-blue shore band": the pale band IS uMid (#4a6c7c, lum 81 on screen),
     and everything else is uDeep (lum 31). Proved by painting the four uniforms pure R/G/Y/B
     (shots/farm-134043-50717-02.png): blue everywhere, a yellow ring and a green ring at the
     shore, red a hairline.
     The edges are therefore re-placed on the MEASURED profile so each band owns a real slice of
     the bowl - 0.66 (d 16.4 m), 0.40 (d 19.2 m) and 0.15 (d 21.8 m) - which gives 47% of the
     area to the deep, 20% to the mid and 21% to the shelf instead of 54/12/1. */
  float wn = vnoise(p * 0.55 + vec2(11.3, 5.1)) - 0.5;
  float de = clamp(depth + wn * 0.05, 0.0, 1.0);
  vec3 col = uDeep;
  col = mix(col, uMid, smoothstep(0.72, 0.60, de));
  col = mix(col, uShelf, smoothstep(0.46, 0.34, de));
  col = mix(col, uSand, smoothstep(0.20, 0.10, de));
  /* ROUND 14: the lips are wide enough to survive the pond disc's piecewise-linear aDepth (1.2 m
     triangles at the shore, +-0.05 of per-vertex jitter), which turned a narrow lip into a zig-zag
     of straight 30-80 px segments. Round 15 keeps that width and moves the lips onto the new edges. */
  float e1 = de - 0.66, e2 = de - 0.40, e3 = de - 0.15;
  float l1 = smoothstep(0.075, 0.0, abs(e1));
  float l2 = smoothstep(0.060, 0.0, abs(e2));
  float l3 = smoothstep(0.045, 0.0, abs(e3));
  col *= 1.0 + l1 * (e1 < 0.0 ? 0.17 : -0.12)
           + l2 * (e2 < 0.0 ? 0.16 : -0.11)
           + l3 * (e3 < 0.0 ? 0.13 : -0.09);
  /* the ripple in the tint, and a slow 20 m swell so the surface is never one value even when the
     wind is flat - this is what gives a 600 px box its steps */
  col *= 0.86 + 0.22 * w + 0.09 * vnoise(p * 0.021 - vec2(uTime * 0.010, uTime * 0.008));

  /* ---- ROUND 9: THE LIGHT RIG. DESIGN 27.5 freezes World.lightRig; the water takes its COOL
     terms (the ambient and the sky dome) as a multiplier on the body of the water and its warm sun
     ONLY as a specular. Round 10 compresses that multiplier 55% towards neutral (see the band
     block above): the rig's cool is a cast on the water, not a recolour of it. */
  col *= uBody;
  col = mix(col, uGrey, uWet * 0.34);

  /* ---- ROUND 10 (g5): THE REFLECTION, CAPPED AND COOL. The fresnel is 0.020 head-on and 0.090 at
     a truly grazing angle - round 9 ran 0.028 + 0.20*pow(graze,6) capped at 0.22, which at the
     grazing angles a 50 m pond is always seen at put 22% of the sky over the whole surface. The
     sky it reflects is uSky, a cool blue, above the horizon and uSkyLow, a cool dark slate (the
     reflected hills), below it. The only WARM thing the water may borrow is uSheen, and only inside
     a 30 degree cone around the sun's azimuth - that is the "soft warm sheen" DESIGN 28.3 asks for
     and it is what keeps the peach sky out of the middle of the pond. */
  vec3 v = normalize(cameraPosition - vWorld);
  /* ROUND 15 (P4) third pass, measured on farm-134547-58000-02 and farm-134624-58736-02.
     THE MIRROR'S ELEVATION MUST NOT COME FROM THE RIPPLE NORMAL. At a grazing view a 5 degree tilt
     moves the reflected ray by 0.16 of y - which is the whole width of the warm band - so every
     ripple crest flipped between "gold sky" and "cool zenith" and the pond turned into mottled
     marble twice running (0.45 damping: salmon marble; 0.20 damping: gold-and-navy patches).
     The mirror now reads the GEOMETRIC elevation, v.y, which varies with DISTANCE only and is
     therefore a smooth band; the ripple keeps its full tilt for the specular and the glitter below,
     and the reflection's STRENGTH takes a little of the ripple so the sheen still breathes. */
  vec2 vh = normalize(v.xz + vec2(0.0001, 0.0001));
  float sheenGate = smoothstep(0.866, 0.988, dot(vh, uSunAz));
  float graze = 1.0 - clamp(v.y, 0.0, 1.0);
  /* ROUND 14 (R5) BUG FIX, found by ablation (hiding the 'pond' mesh made it vanish, so it was the
     shader's own): the reflected sky was chosen by refl.y ALONE, and refl.y is LARGEST when you
     look steeply DOWN - i.e. at the water at your own feet. Measured on farm-130235-97817-01:
     DBG.box(480,620,180,80) on that wedge = lum 85.6 against 50.9 for the water 4 m to the right,
     with straight edges where the smoothstep boundary crossed the pond disc's triangles. A real
     pond is the other way round: looking down you see the BOTTOM, and the sky only mirrors at
     GRAZING angles. So the sky/low mix is now gated by the same grazing term as the fresnel: the
     bright cool sky lands on the FAR water (which is what makes a pond read as water from the
     jetty) and the near water goes back to its own depth colour. */
  /* ROUND 15 (P4) - **THE MIRROR WAS CAPPED AT A NINTH AND THE SKY IT SHOWED WAS NEVER THE SKY.**
     Two separate faults, and the second is the one the owner saw:
       1. F was 0.020 + 0.070*pow(graze,5) and then clamped to 0.16. A real water surface is a
          2% mirror head-on and a 35-55% mirror at 80-89 degrees of incidence (Schlick, n=1.33),
          and a pond seen from 6 m IS seen at 73-85 degrees everywhere but at your own feet. At
          0.074 the far water carried 7% of a sky whose linear luminance is 0.18 - i.e. nothing.
          Measured on farm-133916-49103: every box on the pond read warm -30 to -35 at golden
          hour. The water reflected no sky at all.
       2. The colour it would have reflected was mix(uSkyLow, uSky, refl.y): a fixed cool blue
          and a fixed dark slate, with the ONLY warm term (uSheen) locked inside a 30 degree cone
          around the sun's azimuth. Looking anywhere else - which is most of a 23 m pond - the
          reflection could not be warm even in principle. That is why the round-10 "mauve smear"
          fix over-corrected into "no response to the golden sky".
     The mirror is now built the way a mirror is built: the reflected RAY picks the sky at its own
     elevation. Below the horizon it is the hills (uSkyLow); just above it is the sky's warm
     horizon band (uSheen - the sky module's own colour, so it goes gold at sunset and grey in a
     storm for free); higher up it is the cool zenith (uSky). The grazing gate of round 14 is
     KEPT - it is what stopped the water at the player's feet being the brightest thing on the
     pond - but it now scales a physically-shaped fresnel instead of capping one.
         D = 10 m -> graze 0.49 -> F 0.09      D = 20 m -> 0.71 -> 0.17
         D = 30 m -> 0.80 -> 0.22              D = 40 m -> 0.85 -> 0.25
     and the shallow end is multiplied down (a 20 cm-deep shore shows its BOTTOM, not the sky),
     which is also a second, honest separation between the three depth bands. */
  /* ROUND 15 (P4) fourth pass, measured on farm-135219-66746-02: the mirror was still a PINK wash.
     The cause was the ORDER of the two operations. uSheen is the sky module's HDR horizon (1.69,
     0.68, 0.18) and uSky is a cool blue (0.09, 0.19, 0.38); mixing them in LINEAR space gives a
     saturated orange-red, and tone-mapping THAT gives (0.84, 0.64, 0.60) - a pink, because the blue
     channel of uSky had already been pulled into the mix. Tone-mapping each sky colour FIRST and
     blending the results gives (0.86, 0.71, 0.31): the pale gold the horizon actually is.
     The warm band is then narrow and sits just above the hills, because that is where the sky's own
     warm band is - peach within a few degrees of the horizon, blue by 25 degrees up. */
  vec3 sLow = acesF(uSkyLow);
  vec3 sSky = acesF(uSky);
  /* the sky's own warm band, tone-mapped, then pushed a little warmer: ACES desaturates a 1.7x
     orange into a cream, and a cream mirrored on dark water measures warm +19 to +25 - under the
     row's 25. The nudge is 14% red and -14% blue, which is the difference between "a pale sheen"
     and "the golden sky is on the water", and it costs nothing at noon because uSheen is then a
     pale blue the same way. */
  vec3 sWarm = acesF(uSheen);
  sWarm = vec3(sWarm.r * 1.14, sWarm.g, sWarm.b * 0.86);
  float warm = 1.0 - smoothstep(0.13, 0.40, v.y);
  vec3 skyC = mix(sSky, sWarm, warm * 0.92);
  skyC = mix(skyC, sWarm, sheenGate * 0.35);
  skyC = mix(sLow, skyC, smoothstep(-0.12, 0.03, v.y));
  /* and never brighter than the sky it is reflecting */
  float scl = 0.2126 * skyC.r + 0.7152 * skyC.g + 0.0722 * skyC.b;
  if (scl > 0.88) skyC *= 0.88 / scl;
  /* the strength breathes with the ripple (±10%) so the sheen is alive without changing colour.
     The depth gate is MILD (0.62 at the waterline): round 15's first pass cut it to 0.35 on the
     argument that "a shallow shore shows its bottom", and that deleted the reflection exactly
     where the far water is - which is the one place the row asks for the warm sky. The bottom
     still shows: the water's own alpha is 0.62 there, so 38% of the bed comes through. */
  /* the exponent is 3.6, not 2.2, because the curve was tuned on a 6 m camera and the PLAYER is at
     1.7-2.0 m: at pow 2.2 the water 3 m from the lens reflected 17% of the sky where a real surface
     reflects 5%, and the jetty frame (farm-141940-97697-04.png) came out a pale wash. At pow 3.6
     it is 5.7% at 3 m, 18% at 20 m and 34% at 40 m - weak near, strong far, which is the shape a
     pond actually has. */
  float F = (0.028 + 0.56 * pow(graze, 3.6)) * mix(0.66, 1.0, smoothstep(0.02, 0.40, de));
  F *= 0.90 + 0.20 * w;
  F = min(F, 0.40);
  col = mix(col, skyC, F);

  /* ---- ROUND 10 (g5): THE GLITTER, as sparkle and not as bands. Round 9's spark was
     vnoise(p * 2.3), i.e. a feature every 0.43 m - 46 px at 10 m - multiplied by (0.20 + 1.30x)
     and added at 1.30x, so every ripple crest became a white BLOB; those are the white bands in
     shots/farm-075115-49476-02.png. Now the sparkle noise runs at p * 26 (a feature every 3.8 cm,
     1-4 px at 5-25 m), it is thresholded so only the top 15% of the noise lights at all, and the
     broad path lobe is 0.045 instead of 0.13 and narrowed to a 25 degree cone (pow 22, was 9). */
  vec3 h = normalize(uSunDir + v);
  float nh = max(dot(nrm, h), 0.0);
  vec2 toP = vWorld.xz - cameraPosition.xz;
  float dc = length(toP);
  float pathA = pow(max(dot(normalize(toP + vec2(0.0001, 0.0001)), uSunAz), 0.0), 22.0);
  /* ROUND 11 (A4): "glitter is 1-2 px and never a blob over 4 px". Round 10's sparkle ran at a
     FIXED world frequency (p * 26, a feature every 3.8 cm), so at 5 m from the lens one speckle
     was a 7-12 px white disc - the dots in shots/farm-090157-17026-01.png, which survived hiding
     life's motes, so they were always the water's own. The frequency is now divided by the
     distance to the camera (clamped), which makes every sparkle the SAME size on screen (~2 px)
     at 5 m and at 60 m, and the threshold is raised so only the top few percent of the noise
     lights at all. The broad pow(nh,300) lobe is multiplied by the same speckle, so it can only
     ever brighten a speckle and never paint a patch. */
  float gf = 26.0 * clamp(16.0 / max(dc, 5.0), 0.34, 2.4);
  float spark = vnoise(p * gf + vec2(uTime * 0.85, uTime * 0.60));
  float spk = smoothstep(0.905, 0.990, spark);
  col += uSunCol * spk * pathA * 0.42 * uSunI * uGlit;
  col += uSunCol * spk * pow(nh, 120.0) * 0.22 * uSunI * uGlit;
  col += uSunCol * pathA * 0.035 * uSunI * uGlit;
  /* ROUND 14 (R5): "sun sparkle at 1-2 px only". Round 13 gated ALL of the sparkle inside the 30
     degree sun cone (pathA), so at the jetty - looking away from a low sun - the pond had no
     sparkle at all and read as painted glass. This fourth line is the same 1-2 px speckle at a
     whisper (5%) everywhere on the water: glitter you can see without a single blob, because spk
     is already thresholded to the top few percent of the noise and gf keeps the speckle 2 px. */
  col += uSunCol * spk * 0.05 * uSunI * uGlit;

  /* ---- ROUND 7 (c75) SHORELINE, kept but softened: DESIGN 28.3 asks for "a soft wet-sand shore
     ring", and the ring is now carried by the uSand band above. The foam is a thin broken line at
     0.26 strength instead of 0.40, so it reads as a waterline and not as a white collar. */
  /* ROUND 14 (R5): the foam rides the wobbled edge de, and it is thinner and weaker than round 13's
     - a foam LINE on the wet sand, not a white collar. The ring mesh outside this shader carries
     the sand, so the foam only has to say where the water is. */
  float foamBand = smoothstep(0.085, 0.014, de);
  float foamN = vnoise(p * 1.7 + vec2(uTime * 0.22, uTime * 0.15)) * 0.55
              + vnoise(p * 4.1 - vec2(uTime * 0.34, uTime * 0.26)) * 0.45;
  float foam = foamBand * smoothstep(0.62, 0.90, foamN) * (0.45 + 0.55 * n3);
  /* ROUND 15 (P4): 0.20 -> 0.11 and the band narrowed. The foam is a NEUTRAL grey (0.80,0.85,0.84)
     and at 0.20 over the stream's shallow edge it read as a flat warm-white slab - the pale
     polygon at (430-620,440-520) of farm-135605-71437-01, measured lum 136 sat 0.195, i.e. almost
     no colour at all. A foam line is a hint, not a coat. */
  col = mix(col, vec3(0.80, 0.85, 0.84), foam * 0.11);

  /* ---- opacity: 0.62 at the very edge so the bed and the wet sand read THROUGH the first half
     metre, rising to 0.95 mid-pond. ROUND 14: the edge is the WOBBLED one (de), so the waterline
     itself is an irregular contour with 1-3 m lobes instead of a smooth arc - the "hard straight
     shoreline" of the round-12/13 frames was the water's own alpha edge, which ran on the raw bed
     depth and therefore followed the basin's smooth bowl. */
  /* ROUND 15 (P4) BUG FOUND BY PICTURE, farm-135408-69086-01 at (880-1280, 545-720): the pond disc
     runs to POND.r * 1.20 so the terrain occludes its excess, and on that excess the bed is DRY -
     but depth is warped by the slow noise BEFORE it is used (dw, +-0.065), so on dry ground the
     warp alone pushed depth to 0.065, de to 0.09 and the alpha to a full 0.62. The disc was
     therefore painting a pale angular film over the dry bank wherever dw happened to be positive -
     the pale polygon in the corner of the 40 m frame, and part of the "hard pale-blue shore band"
     at 6 m. The gate is now the RAW vertex attribute, which the builders push UNCLAMPED so a dry
     vertex carries a negative bed and the fade can straddle the waterline: -0.06 to +0.02 of depth
     is 0.3 m of bed, i.e. a 1.5-3 m soft, wobbly waterline instead of a hard polygon edge. */
  float bedA = smoothstep(-0.06, 0.02, vDepth);
  float alpha = mix(0.62, 0.95, smoothstep(0.0, 0.30, de)) * smoothstep(0.0, 0.05, de) * bedA;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function waterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.4, 0.3, 0.6) },
      /* ROUND 5 (c43, brief P0-4): "the water colour must sit in the warm palette: a green-teal
         shallow edge going to a deep blue-green middle... It must not be the only cyan thing in a
         warm frame." Round 4's uShallow #6f9a86 was a pale MINT - desaturated, cool, and the only
         cyan in the frame. These push the shallow end towards a warm olive-teal and keep the deep
         end a genuine blue-green, so the pond reads as water in a golden field and not as a pool
         tile. uSand is the wet line at the very edge. */
      /* ROUND 9 (c94, PCS P6): "a sky-reflecting blue-green (hue 165-235, sat >= 0.22 at golden)".
         Four bands on the real depth distribution of the basin, all four inside the blue-green
         family except the 0.5 m wet-sand line. Hexes are sRGB; three.js converts them to the linear
         working space, which is the space the shader and the ACES curve live in.
           uDeep  #0c3742  hue 193  the cool deep centre, the darkest band
           uMid   #1b5c66  hue 188  the mid water, the widest band
           uShelf #3d7a70  hue 169  the shelf: warm-shifted and 1.45x brighter than uDeep
           uSand  #b3a173  hue  45  the wet line only, the one warm band
         Round 8 ran #123c44 / #3f6455 / #6d7a4c / #c9b184. The olive #6d7a4c covered 40 percent of
         the pond's area and is the chocolate in the orchestrator's frame. */
      /* ROUND 11 (A4): value-separated bands. uDeep is the round-10 slate pulled 22% down in value
         and 12% towards its own luminance (a shaded slate, not a pool tile); uMid is the round-10
         mid lifted 8% in value and pushed 6 degrees towards blue so it is a true mid blue; uShelf
         is the round-9 shelf #3d7a70 lifted 6% - a green-teal 1.5x brighter than uDeep, which is
         the "shore 25 percent brighter than centre" of PCS P6; uSand is unchanged wet sand. */
      /* ROUND 11 (A4) second pass, measured: the first set read hue 203.2 (pass) but sat 0.62 and
         lum 46 against the probe's sat <= 0.50 and lum 50-95. Each hex is now pulled 25% towards
         its own luminance and lifted 18% in value - a value/hue shift of the same three bands, no
         new hex - which lands them at sat 0.33-0.37 on the albedo (0.40-0.45 after core's uSat)
         and a body luminance inside the box's 50-95 window. */
      /* third pass, measured: sat 0.515 against the probe's 0.50. Each hex pulled a further 8%
         towards its own luminance - still the same three bands, still hue 168-204. */
      /* ROUND 14 (R5) third pass, MEASURED: farm-130601-2518-01 with DBG.box on the water at the
         three depths the jetty sees gave lum 54.2 / 51.6 / 55.9 - three bands inside 4 lum of each
         other, i.e. still one slab at eye level even with the shoulders in. The round-11 hexes were
         value-separated on the ALBEDO (0.08 / 0.16 / 0.21 linear) but ACES plus the rig's 0.6
         multiplier plus the fresnel compress that to nothing on screen. The bands are now separated
         by a factor of ~2.5 in linear luminance (0.030 / 0.115 / 0.30) so they survive the curve:
           uDeep  #263a44  hue 200  the deep centre, the darkest thing on the pond
           uMid   #4a6c7c  hue 197  the mid water, the widest band
           uShelf #6d9c92  hue 168  the shelf: green-teal, 2.6x the deep's luminance
           uSand  #ad9668  hue  45  the wet line only, the one warm band
         Same four-band structure and same blue-green family as round 11 - only the value spread
         changed, which is what R5's picture clause asks for. */
      /* ROUND 15 (P4): three bands that SEPARATE on the screen, not on the albedo. Round 14's three
         hexes were value-separated 2.5x in linear luminance and measured 33.9 / 40.5 / 36.8 on
         screen, because two of the three bands were 1-3 m wide and off the frame (see the band
         block). The placement is fixed there; here the three are re-valued so that the shallow end
         is a WARM GREEN (PROMPT: "shallow warm-green at the shore"), the mid a true TEAL and the
         deep a dark SLATE, each one a clear value step below the next:
           uDeep  #22343f  hue 202  the deep centre, the darkest thing on the pond
           uMid   #3d6070  hue 197  the mid water, teal, the widest band
           uShelf #6f9159  hue  92  the shelf: a warm yellow-green, the brightest band
           uSand  #a8946a  hue  42  the wet line only, the one truly warm band
         The shelf is deliberately pushed out of the blue-green family: a shore that reflects the
         same blue as the middle is what made the round-14 pond read as one slab. */
      uDeep: { value: new THREE.Color('#1d2f3b') },
      uMid: { value: new THREE.Color('#35586a') },
      uShelf: { value: new THREE.Color('#5e8145') },
      uSand: { value: new THREE.Color('#a08c62') },
      uSky: { value: new THREE.Color('#6f9dc0') },      // overwritten every frame from the sky
      uSkyLow: { value: new THREE.Color('#3a4a34') },   // the reflected hills below the horizon
      /* ROUND 10 (g5): the ONE warm thing the water may reflect, and only inside a 30 degree cone
         around the sun's azimuth. It is the sky's own warm band, not an authored orange, so it goes
         with the hour; uSunAz is its horizontal direction, written every frame. */
      uSheen: { value: new THREE.Color('#e8c79a') },
      uSunAz: { value: new THREE.Vector2(0.7, 0.7) },
      uSunCol: { value: new THREE.Color('#ffd9a0') },
      /* ROUND 9: the rig's cool multiplier on the body of the water (normalised to 1.0 at golden
         hour) and the storm's grey. Both written every frame from World.lightRig - see update(). */
      uBody: { value: new THREE.Color(1, 1, 1) },
      uGrey: { value: new THREE.Color('#7d8791') },
      uOpacity: { value: 0.9 },
      uSunI: { value: 1 },
      uWet: { value: 0 },
      uGlit: { value: 1 },
    },
    vertexShader: WATER_VS, fragmentShader: WATER_FS,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

/* ROUND 7 (c75): round 6's splash was a smooth additive ring - a perfect circle of pale white on
   the water, which the orchestrator read as "a pale concentric ring that reads as a stain" and
   asked to be deleted or reworked. A real splash ring is BROKEN: it is a crown of droplets, it is
   thin, and it is gone in under a second. This texture is drawn per pixel as an annulus with a
   per-angle noise so it has gaps, a soft inner falloff and no hard outer edge. */
function splashTexture() {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d');
  const img = g.createImageData(s, s);
  let sd = 7717;
  const rr = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
  const gaps = [];
  for (let i = 0; i < 24; i++) gaps.push(rr());
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (x + 0.5) / s * 2 - 1, dy = (y + 0.5) / s * 2 - 1;
      const d = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx) / 6.28318 + 0.5;
      // a broken ring: sample the gap table by angle, smoothly
      const fi = a * 24, i0 = Math.floor(fi) % 24, i1 = (i0 + 1) % 24, ft = fi - Math.floor(fi);
      const gap = gaps[i0] * (1 - ft) + gaps[i1] * ft;
      let al = 0;
      if (d > 0.30 && d < 1.0) {
        const t = (d - 0.30) / 0.70;
        al = Math.sin(t * Math.PI) * (0.35 + 0.65 * gap);      // soft inside and out, broken round
      }
      const o = (y * s + x) * 4;
      img.data[o] = 232; img.data[o + 1] = 240; img.data[o + 2] = 238;
      img.data[o + 3] = Math.round(Math.max(0, Math.min(1, al)) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* --------------------------------------------------------- the jetty
   ROUND 3 (brief task 7, life asked twice): the jetty now STARTS ON THE BANK at (-58,97), where
   groundAt is +0.35 m of dry land, and runs 20 m out over the deep water. The deck top is at 0.30 m
   and groundAt() reports that height inside 1.1 m of the centre line (height.js JETTY), so a player
   who walks out stands on the planks instead of sinking to the -2.5 m bed. The posts are driven
   from the real bed up through the water into the deck, so they sit IN the water, not on it. */
function buildJetty(v) {
  const ax = JETTY.ax, az = JETTY.az, bx = JETTY.bx, bz = JETTY.bz;
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  const ux = dx / len, uz = dz / len;
  const ry = Math.atan2(-uz, ux);
  const deck = JETTY.y;
  /* ROUND 9 (c94, PCS P7): "the jetty and every pond-side prop: plank structure, lit side lum
     60-140, shade side 25-60." Round 8 laid 0.42 m planks every 0.45 m, so the deck was a 3 cm
     seam - from 3 m it was one dark slab with no plank reading at all, and at an 11 degree sun the
     slabs' tops measured under lum 45. Now:
       - a 0.40 m plank every 0.48 m, a 0.08 m gap, so the stringers and the water show through and
         the deck has a rhythm;
       - each plank is TWO boxes: the body in `wood`, and a 0.05 m nosing strip on its leading edge
         in `woodLit`, which is the sun-catching lip that makes a plank read as a plank;
       - a 0.12x colour jitter instead of 0.12 on a single tone, so no two planks are the same;
       - the posts get a lit cap and a wet foot, and the barrel and the lantern post are lifted out
         of the near-black range. */
  const n = Math.round(len / 0.48);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = ax + dx * t, z = az + dz * t;
    const lit = i % 2 ? C.wood : C.woodLit;
    v.boxR(x, deck - 0.05, z, 0.40, 0.10, 2.0, lit, 0, ry, 0, 0.14);
    // the nosing: a thin lighter lip on the leading edge of every plank
    v.boxR(x + ux * 0.185, deck + 0.005, z, 0.05, 0.035, 2.0, C.woodLit, 0, ry, 0, 0.08);
  }
  // stringers under the planks, and a darker underside so the gap between planks is not a void
  for (const s of [-0.8, 0.8]) {
    const px = -uz * s, pz = ux * s;
    v.boxR((ax + bx) / 2 + px, deck - 0.19, (az + bz) / 2 + pz, len, 0.18, 0.16, C.woodDark, 0, ry, 0);
  }
  v.boxR((ax + bx) / 2, deck - 0.30, (az + bz) / 2, len, 0.06, 1.9, C.postDark, 0, ry, 0);
  // posts: from the bed, up through the water, into the deck. Six pairs over 20 m.
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    for (const s of [-0.85, 0.85]) {
      const px = -uz * s, pz = ux * s;
      const x = ax + dx * t + px, z = az + dz * t + pz;
      const bed = groundAt(x, z, false);
      const top = deck - 0.10;
      v.box(x, bed - 0.35, z, 0.2, top - bed + 0.35, 0.2, C.post, 0, 0.12);
      // a lit cap above the deck line and a wet, darker foot in the water
      v.box(x, top, z, 0.26, 0.07, 0.26, C.woodLit, 0, 0.1);
      v.box(x, bed - 0.35, z, 0.24, 0.34, 0.24, C.postDark, 0, 0.08);
    }
  }
  // a barrel and a lantern at the end
  const ex = bx + ux * 0.4, ez = bz + uz * 0.4;
  v.cyl(ex - 0.9, deck + 0.05, ez - 0.3, 0.36, 0.3, 0.8, 9, '#8a6440');
  v.cyl(ex - 0.9, deck + 0.28, ez - 0.3, 0.375, 0.375, 0.07, 9, '#6d5233');
  v.cyl(ex - 0.9, deck + 0.62, ez - 0.3, 0.345, 0.345, 0.07, 9, '#6d5233');
  v.box(ex + 0.7, deck, ez + 0.4, 0.12, 1.1, 0.12, C.post);
  v.box(ex + 0.7, deck + 1.1, ez + 0.4, 0.34, 0.4, 0.34, '#ffe9b0');
  v.box(ex + 0.7, deck + 1.5, ez + 0.4, 0.44, 0.1, 0.44, '#5a554a');
  // a mooring post and a rope coil at the bank end, so the near end is not a bare ramp
  v.box(ax - ux * 1.2 - uz * 1.5, groundAt(ax - uz * 1.5, az + ux * 1.5) - 0.1,
    az - uz * 1.2 + ux * 1.5, 0.22, 1.0, 0.22, C.post, 0, 0.12);
  v.cyl(ax - uz * 1.5, groundAt(ax - uz * 1.5, az + ux * 1.5) + 0.86, az + ux * 1.5,
    0.16, 0.16, 0.09, 8, C.woodLit);
  return { x: bx, z: bz, y: deck };
}

/* -------------------------------------------------------------- factory */
export function createWater() {
  const group = new THREE.Group();
  group.name = 'water';
  const mat = waterMaterial();

  /* ---- the pond: a disc with an irregular edge. Every vertex carries the real bed depth under
     it, so the shader can tint and fade by depth instead of by radius (brief task 4). */
  {
    /* ROUND 7 (c75): 128 segments x 12 rings and a 1.20 r overshoot. Round 6 ran 80 x 8 at 1.10 r,
       which put the outer ring 2.2 m of chord per segment at r = 28.6 m - and wherever the basin
       was still under water past that ring the water simply STOPPED, on a straight 2.2 m polygon
       edge. That is the "perfectly straight shoreline" the orchestrator saw. 128 x 12 puts the
       chord at 1.05 m and the overshoot at 5.7 m past the nominal radius, so the visible waterline
       is always the terrain contour. 1 537 verts, 3 584 tris. */
    /* ROUND 14 (R5): 160 segments x 20 rings, and the rings BUNCH toward the shore. The bed's
       depth changes fastest in the last 8 m before the waterline, and that is exactly where a
       player at the jetty looks; with 12 uniform rings the triangles there were 2.6 x 1.05 m and
       every band edge crossed them as straight segments. tt = 1-(1-t)^1.55 puts 40% of the rings
       in the outer 30% of the radius (1.2 m spacing at the shore) and keeps the deep centre coarse
       (it is flat there anyway). 6 561 verts, 6 400 tris - +2 800 tris on a 1.1 M frame. */
    const SEG = 160, RINGS = 20;
    const pos = [], uvs = [], dep = [], idx = [];
    const bed = (lx, lz) => clamp01((WATER_Y - groundAt(POND.x + lx, POND.z + lz, false)) / 2.0);
    pos.push(0, WATER_Y, 0); uvs.push(0.5, 0.5); dep.push(bed(0, 0));
    for (let r = 1; r <= RINGS; r++) {
      for (let i = 0; i < SEG; i++) {
        const a = (i / SEG) * Math.PI * 2;
        /* ROUND 5 (c43): the shoreline wobble. Round 4 used three sine harmonics (3, 7, 11) which
           from 2 m across the water still read as a smooth ruled curve, and the orchestrator saw a
           "hard straight shoreline cutting across the right of the frame". Five harmonics with
           irrational-ish frequencies plus a per-vertex jitter give a contour with no repeated
           segment anywhere on it. */
        const wob = 1
          + 0.085 * Math.sin(a * 3 + 0.7)
          + 0.060 * Math.sin(a * 7 - 1.2)
          + 0.042 * Math.sin(a * 11 + 2.3)
          + 0.030 * Math.sin(a * 17 - 0.4)
          + 0.022 * Math.sin(a * 23 + 1.9)
          + 0.030 * (hash01(i * 7 + 3, 91) - 0.5);
        /* ROUND 5: the disc now runs to 1.10 * POND.r instead of 0.94. Round 4 stopped short of the
           waterline, so wherever the basin was still under water past the disc edge there was no
           water mesh at all and the shoreline ended on a straight polygon segment - the "hard
           straight shoreline cutting across the right of the frame". Overshooting means the terrain
           occludes the excess (those vertices have depth <= 0, so alpha is 0) and the visible
           waterline is always the terrain contour, which is irregular by construction. */
        const tt = 1 - Math.pow(1 - r / RINGS, 1.55);
        const rr = POND.r * 1.20 * wob * tt;
        const lx = Math.cos(a) * rr, lz = Math.sin(a) * rr;
        pos.push(lx, WATER_Y, lz);
        uvs.push(0.5 + Math.cos(a) * 0.5 * (r / RINGS), 0.5 + Math.sin(a) * 0.5 * (r / RINGS));
        /* ROUND 7: the depth attribute carries a per-vertex wobble of up to +-0.09 (0.18 m of water)
           on top of the real bed, so even if the basin were perfectly radially symmetric the bands
           in the shader could not be concentric rings. */
        const jit = (hash01(i * 13 + r * 7, r * 29 - i) - 0.5) * 0.10;
        /* ROUND 15: NOT clamped at 0 any more - a dry vertex carries its (negative) bed so the
           shader's waterline fade can straddle it. Clamped at -0.30 so the attribute stays small. */
        dep.push(Math.max(-0.30, Math.min(1, bed(lx, lz) + jit)));
      }
    }
    for (let i = 0; i < SEG; i++) idx.push(0, 1 + ((i + 1) % SEG), 1 + i);
    for (let r = 0; r < RINGS - 1; r++) {
      for (let i = 0; i < SEG; i++) {
        const a = 1 + r * SEG + i, b = 1 + r * SEG + ((i + 1) % SEG);
        const c = a + SEG, d = b + SEG;
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const pond = new THREE.Mesh(g, mat);
    pond.position.set(POND.x, 0, POND.z);
    pond.renderOrder = 3;
    pond.name = 'pond';
    group.add(pond);
  }

  /* ---- ROUND 14 (R5): THE WET-SAND RING ON THE REAL SHORELINE.
     The complaint in DESIGN 33.1 - "a flat blue-grey slab, a hard straight shoreline, no wet-sand
     ring at eye level" - has a concrete cause I can now name: terrain.js DOES paint a 4.2 m sand
     band (terrain.js:177), but it paints it per VERTEX of a terrain mesh whose facets are 12-16 m
     across, so a 4 m band on a 14 m grid is interpolated away to nothing. The ring cannot live on
     the terrain; it has to be its own mesh, resolved at the contour.

     The contour is marched from the SHADER's own alpha field (waterDE), 256 rays, each bisected to
     1 cm, so the ring is the water's edge and not a circle.

     WHY THE RING IS SUBMERGED AND NOT PAINTED ON THE BANK (round 14, measured): terrain.js is a
     RADIAL grid whose facets at the pond are ~6.6 m across the grain and ~13 m up it (terrain.js
     segOf/rings), and it paints its own sand band PER VERTEX - so a 4 m band on a 13 m grid is
     interpolated into nothing, which is half of "no wet-sand ring at eye level". My first attempt
     laid the ring ON the terrain (groundAt + 3.5 cm) and it was worse: the faceted mesh dips up to
     ~0.8 m away from groundAt between vertices, so the ring showed its flat underside as dark
     angular plates over the water (shots/farm-130342-98998-01.png at (100-400,400-500)). Conforming
     to a 13 m facet mesh from a 0.5 m contour mesh is not possible; the ring has to live in the
     water instead, where it is exact:
       row 0  3.2 m inside the waterline - the submerged shelf, wet olive-sand
       row 1  1.4 m inside - damp sand
       row 2  0.2 m inside - the wettest sand, brightest
       row 3  AT the waterline - the dark lap line, where the water meets the bank
     All four rows sit 2 cm UNDER the surface at y = WATER_Y - 0.02, so the water tints them and the
     eye reads a warm sand shelf hugging an irregular contour through 30-40% alpha. On the bank side
     (row 3 and beyond) the ground is above the water, so the flat ring is simply buried there and
     never floats. Opaque material, no sorting; renderOrder 4 keeps the frozen ladder 3/5/6/7
     untouched - 4 is a new rung between the water and the splash, and nothing else uses it. */
  {
    const SEG = 256;
    const rc = [];                                   // the waterline radius per angle
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      let lo = 4, hi = POND.r * 1.15;                // de(lo) > 0 > de(hi) by construction
      if (waterDE(POND.x + ca * lo, POND.z + sa * lo) < 0) { lo = 2; }
      for (let k = 0; k < 14; k++) {
        const mid = (lo + hi) * 0.5;
        if (waterDE(POND.x + ca * mid, POND.z + sa * mid) > 0) lo = mid; else hi = mid;
      }
      /* ROUND 14 fourth pass, measured on farm-131525-13386-01: the stream's first segment is
         extended INTO the basin (water.js stream block), so along the north / north-east rays the
         channel keeps waterDE > 0 far past the pond's own bowl and the march ran out to the channel
         end - the ring's rows landed on the dry bank 27-30 m out as dark straight-edged plates
         (the triangles at (450-560,265-330) and (790-850,270-350)). The march is now clamped to
         the pond's own radius: beyond that the water belongs to the stream mesh, not to the ring. */
      rc.push(Math.min((lo + hi) * 0.5, POND.r * 0.96));
    }
    const pos = [], col = [], idx = [];
    const c = new THREE.Color();
    const RING_Y = WATER_Y - 0.02;
    /* ROUND 14 second pass, measured on farm-131422-12228-01 (40 m): the first ring's hexes were
       chosen as "wet sand" albedos but the ring is a LAMBERT surface lying flat under an 11 degree
       sun, so it took sin(11) = 0.19 of the key and read as dark angular plates lying in the
       waterline (the triangles at (450-560,265-330) and (300-500,430-520)) while the water shader
       next to it - which is not lit the same way - read bright. The albedos are lifted ~1.6x and
       the material carries an emissive floor, so the band reads as sand in its own light. */
    /* ROUND 14 third pass, measured on farm-131502-12919-01 (the ring hidden): with the ring gone
       the dark angular plates at the north shore disappear, so they WERE the ring - specifically
       its row at off +0.5. That row sits 0.5 m OUTSIDE the marched waterline, i.e. on the bank,
       where the flat ring at y = WATER_Y - 0.02 is only hidden if the terrain mesh is above it;
       the terrain's facets interpolate across the shore break and dip below the water line between
       vertices, so the flat ring poked through them as dark brown plates lying on the bank. Every
       row is now INSIDE the waterline (the outermost at -0.4 m, and rr is clamped to rc - 0.15),
       so the ring can never reach ground that is supposed to be dry. */
    /* ROUND 15 (P4): **THE RING WAS 3.2 M WIDE AND OPAQUE; THE ROW ASKS FOR 0.5 M AT ALPHA <= 0.35.**
       Round 14's three rows sat at -3.2 / -1.6 / -0.4 m inside the waterline - a 2.8 m band of
       submerged sand - and the material was opaque. On screen that read as a hard-edged collar
       hugging the shore, which is half of the orchestrator's "a hard pale-blue shore band".
       It is now what a shoreline actually is: a wet film and a foam line, half a metre wide,
       laid ON the water's edge at 32% alpha so the water's own colour still comes through it.
       The rows are 0.44 m apart in total, radially jittered by +-0.11 m so no row is an arc, and
       the outermost row is the foam (a pale grey-white) while the inner two are wet sand. */
    const ROWS = [
      { off: -0.44, hex: '#5f5d45', a: 0.30 },   // the wet olive-sand just inside the water
      { off: -0.24, hex: '#8d7c58', a: 0.34 },   // damp sand
      { off: -0.05, hex: '#b6c0b8', a: 0.30 },   // the foam line, at the waterline itself
    ];
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const jit = 0.90 + 0.20 * hash01(i * 5 + 1, i * 11 + 3);
      for (let r = 0; r < ROWS.length; r++) {
        const row = ROWS[r];
        /* the rows are jittered radially by up to +-0.11 m, independently per angle, so no band
           edge of the ring is a smooth arc either - the ring's own contours get the same
           irregularity as the waterline they follow */
        const rr = Math.min(rc[i] - 0.06,
          Math.max(1.5, rc[i] + row.off + (hash01(i * 13 + r * 7, r * 29 + 5) - 0.5) * 0.22));
        const x = POND.x + ca * rr, z = POND.z + sa * rr;
        pos.push(x, RING_Y, z);
        c.set(row.hex).multiplyScalar(jit * (0.95 + 0.10 * hash01(i * 3 + r, 77)));
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < SEG; i++) {
      const i2 = (i + 1) % SEG;
      for (let r = 0; r < ROWS.length - 1; r++) {
        const a = i * ROWS.length + r, b = i * ROWS.length + r + 1;
        const d = i2 * ROWS.length + r, e = i2 * ROWS.length + r + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    /* ROUND 15: the ring never had normals. A MeshLambertMaterial with no `normal` attribute gets
       the zero vector, so dotNL is 0 everywhere and the ring drew as its EMISSIVE floor alone - a
       flat #2e281c plate. That is the "dark angular plates lying in the waterline" round 14 chased
       for three passes and blamed on the terrain's facets. Normals now exist. */
    g.computeVertexNormals();
    g.computeBoundingSphere();
    /* ROUND 15: transparent, 0.32 (the row's ceiling), and it draws AFTER the water - the pond is
       `transparent` with depthWrite false, so the ring at renderOrder 4 is depth-tested against the
       terrain only and lands on top of the water's edge as a wet film. Round 14's opaque ring was
       a solid plate lying in the waterline; this one is 32% and reads through. */
    const ringMat = new THREE.MeshLambertMaterial({
      vertexColors: true, flatShading: true, side: THREE.DoubleSide,
      transparent: true, opacity: 0.32, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      emissive: new THREE.Color('#20242a'),
    });
    const ring = new THREE.Mesh(g, ringMat);
    ring.renderOrder = 4;
    ring.name = 'shoreRing';
    ring.userData.seg = SEG;
    group.add(ring);
  }

  /* ---- the stream. ROUND 10 (g6, DESIGN 28.3): "the stream reads as a thin white wire on the
     grass ... give it a wet bed, banks and >= 2 m of visible width, and let it meet the pond with a
     soft edge." Three faults, all in this block:
       (1) THE DEPTH ATTRIBUTE WAS ALWAYS ZERO. It was written as
           clamp01((1 - abs(side)) * 0.9) * clamp01((WATER_Y - bed) / 1.2)
           and `side` is -1 or +1, so (1 - abs(side)) is 0 at EVERY vertex. The shader's alpha is
           mix(0.62,0.95,..) * smoothstep(0.0, 0.05, depth), so the only reason the ribbon drew at
           all was the depth-warping noise (dw up to +0.065) pushing depth off zero - which painted
           a pale teal-and-foam band, at up to 0.69 alpha, over whatever was under it. Where the
           channel ran through a flat pad the ground is at y = 0 and the ribbon at -0.50 was hidden,
           but everywhere else it lay ON the grass as a pale strip: those are the two pale-blue quads
           near the corn field in shots/farm-075122-49616-02.png. The depth is now read off the real
           bed at every one of seven columns across the ribbon, so alpha is exactly 0 wherever the
           ground is at or above the water line and the ribbon can never paint on dry grass.
       (2) THE WIDTH. 3.5 m of half-width with a 0.15 sine wobble is 7 m of ribbon in a channel that
           is 13 m wide where the bed is at -1.0. Seven columns over a 7.6 m half-width, with the
           real bed under each, gives a waterline that is the terrain contour: 4-9 m of visible water
           along the whole run, never under 2 m.
       (3) THE MEETING WITH THE POND. The polyline starts at (-60,150), 31.6 m from the pond centre
           and 12 m of dry bank short of the pond's waterline. The first segment is therefore
           extended 16 m south-west into the basin (-60,150) -> (-66,134); the part over dry ground
           is alpha 0 and the part over the basin merges into the pond's own water with the same
           soft depth fade, so the two share one waterline instead of touching on a seam.
     The banks themselves (a wet dark bed, a damp shoulder, a dry lip) are painted on the TERRAIN by
     terrain.js groundColor(), which now uses the real polyline distance instead of a straight line. */
  {
    const pos = [], uvs = [], dep = [], idx = [];
    /* ROUND 11 (A5): nine columns over a 9.0 m half-width instead of seven over 7.6. The channel
       in height.js is now carved to -1.15 m inside 2.5 m and blends back by 6.5 m, so the
       waterline sits ~4.5 m from the centre line on a flat floor: 9 m of visible water, and the
       two outer columns always land on dry ground so the alpha-0 edge is off the visible bank. */
    /* ROUND 15 (P4): HALF 9.0 -> 7.0. height.js carves the channel to -1.15 m inside 2.5 m and
       blends it back to the valley floor by 6.5 m, so an 18 m ribbon reaches 2.5 m past the last
       carved metre on each side - and the valley floor undulates by +-1.2 m, so in the hollows the
       ribbon laid water over ground that was never a channel. That is the pale angular plate at
       (400-630,440-520) of farm-135716-72782-01 (ablation: hiding `stream` takes it from lum 136
       sat 0.195 to the dark bank). At 7.0 m the waterline still sits ~4.5 m from the centre line -
       9 m of visible water, the row's ">= 2 m" with room - and nothing is drawn off the channel. */
    const COLS = 9, HALF = 7.0;
    /* the polyline, with the first segment extended into the pond basin so the stream and the pond
       share a waterline (see the comment above) */
    const poly = [[-66, 134], [-60, 150], [0, 132], [60, 112], [140, 96], [240, 90]];
    let row = 0;
    for (let s = 0; s + 1 < poly.length; s++) {
      const ax = poly[s][0], az = poly[s][1];
      const bx = poly[s + 1][0], bz = poly[s + 1][1];
      const len = Math.hypot(bx - ax, bz - az);
      /* ROUND 15 (P4): 4 m -> 2 m along the channel. At 40 m a 4 m segment is 9 px and the ribbon's
         edge was a 9 px straight step (the "angular" read of the stream in the 40 m frame); at 2 m
         it is 4-5 px and the wobble of the centre line shows as a curve. +1 600 tris. */
      const steps = Math.max(3, Math.round(len / 2));
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      const start = row;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx = ax + (bx - ax) * t, cz = az + (bz - az) * t;
        /* the wobble moves the whole ribbon sideways a little, so the banks are not ruled lines */
        const off = 2.4 * Math.sin(t * 5.1 + s * 2.3) + 1.3 * Math.sin(t * 11.7 + s);
        for (let c = 0; c < COLS; c++) {
          const u = (c / (COLS - 1)) * 2 - 1;                 // -1 .. 1 across the ribbon
          const hw = HALF * (1 + 0.10 * Math.sin(t * 7.3 + s * 1.7));
          const vx = cx + nx * (u * hw + off), vz = cz + nz * (u * hw + off);
          pos.push(vx, WATER_Y + 0.05, vz);
          uvs.push((u + 1) * 0.5, t * len * 0.1);
          /* THE REAL BED UNDER EACH COLUMN. The channel is carved to -1.0 m inside 3.6 m of the
             polyline and blends back to the valley floor by 9.6 m, and the valley floor itself
             undulates by +/-1.2 m, so the waterline is an irregular contour 4-9 m from the centre
             line. Anything at or above the surface gets depth 0 and therefore alpha 0. */
          const bed = WATER_Y - groundAt(vx, vz, false);
          /* ROUND 15: unclamped at the bottom for the same reason as the pond - the ribbon's outer
             columns land on dry bank and their bed must read NEGATIVE, or the noise warp paints the
             stream over dry grass (round 10's "two pale-blue quads near the corn field").
             And the divisor is 1.1, not 1.6: the channel is 0.60 m deep, so /1.6 put its whole
             surface in the SHELF band (depth 0.375) and the stream read as a pale mint ribbon
             (farm-135523-70580-01 at (880-1280,545-720), lum 97 hue 112). /1.1 puts the middle of
             the channel in the MID band - a dark teal, which is what a 60 cm stream over a mud bed
             looks like - and keeps the shallow edges on the wet-sand line. */
          /* ROUND 16 (T1.4): THE PALE ANGULAR PLATE, named. It was this mesh (`stream`), and
             it was not the depth mask: HALF 7.0 laid a 14 m ribbon over valley hollows that sit
             below the water line but are NOT the channel. There the bed is positive, so depth
             and alpha went up and the ribbon painted water-coloured film over dry grass with
             the polyline's straight edges - the plate at (400-630,440-520) of
             farm-135716-72782-01, measured lum 136 sat 0.195. height.js already knows where
             the channel is: streamDist(). Outside 4.2 m of the centre line the vertex depth is
             forced negative, the shader's bedA gate is exactly 0, and the ribbon can only draw
             inside the carved channel. */
          const sd = streamDist(vx, vz);
          dep.push(sd > 4.2 ? -0.35 : Math.max(-0.30, Math.min(1, bed / 1.1)));
        }
      }
      for (let i = 0; i < steps; i++) {
        for (let c = 0; c < COLS - 1; c++) {
          const a = start + i * COLS + c, b = a + 1, d = a + COLS, e = d + 1;
          idx.push(a, b, d, b, e, d);
        }
      }
      row += steps + 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const stream = new THREE.Mesh(g, mat);
    stream.renderOrder = 3;
    stream.name = 'stream';
    stream.userData.cols = COLS;
    group.add(stream);
  }

  /* ---- reeds and lily pads */
  const v = new Vox();
  {
    /* ROUND 6 (c64): "24 lily pads and 50 reed clumps that read at 5 m". Round 5 had three clumps
       of 40-70 stems and 12-18 pads. 50 CLUMPS - each a tight bunch of 9-16 stems - spread around
       the whole shoreline, which is what reads at 5 m: a single stem 0.16 m wide is a hair at 5 m,
       but a 1.6 m bunch of them is a shape. Clumps are placed on the real contour (where
       groundAt crosses the waterline) and kept clear of the jetty. */
    /* ROUND 7 (c75): "individual stems with a head, 0.8-1.6 m, in clumps of 7-15, leaning with the
       wind, and never darker than #2a2a2a". Round 6 used a 0.16 x 1.0 m plane scaled to 1.1-2.1 m,
       which at 2 m from the camera is a 0.3 m wide black bar - the reeds in the probe frame filled
       the right half of the screen with nothing readable in them. Now:
         - a BLADE 0.085 m wide and 1.0 m tall, scaled 0.8-1.6, so a stem is 0.8-1.6 m tall and
           7-14 cm across. A reed is a blade, not a plank;
         - a CATTAIL HEAD on 45% of the stems: a 0.075 x 0.26 m capsule of russet at the top, which
           is the silhouette that says "reed" in grey;
         - the whole clump leans ONE way (the wind), 0.10-0.30 rad, instead of every stem leaning at
           its own random angle, which is what made a clump read as a spray of sticks;
         - three LIT tones (#96a854, #a89a58, #6f7f34) at 0.92-1.22 of the albedo, plus a small
           emissive floor, so a backlit clump is dark olive and never a black bar (row 9 of 24.4). */
    const reedMat = new THREE.MeshLambertMaterial({
      color: C.reed, flatShading: true, side: THREE.DoubleSide,
      emissive: new THREE.Color('#232a12'),
    });
    /* ROUND 7: the blade is a shallow V, not a flat card. A single plane is invisible edge-on and
       a flat rectangle face-on, which is why round 6's reeds read as black bars from one side and
       vanished from the other. Two folded faces catch the sun differently and the silhouette stays
       a blade from every angle. 4 tris a stem, 750 stems, 3 000 tris. */
    const g = (() => {
      const w = 0.052, f = 0.030;             // half width, and the fold depth
      const p = [], nz = [];
      const tri = (a, b, c, nx, ny2, nzz) => {
        p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
        for (let k = 0; k < 3; k++) nz.push(nx, ny2, nzz);
      };
      // left face and right face of the fold, base at y=0 and tip at y=1
      tri([-w, 0, 0], [0, 0, -f], [0, 1, -f * 0.5], -0.5, 0.86, -0.1);
      tri([-w, 0, 0], [0, 1, -f * 0.5], [-w * 0.35, 1, -f * 0.4], -0.5, 0.86, -0.1);
      tri([0, 0, -f], [w, 0, 0], [w * 0.35, 1, -f * 0.4], 0.5, 0.86, -0.1);
      tri([0, 0, -f], [w * 0.35, 1, -f * 0.4], [0, 1, -f * 0.5], 0.5, 0.86, -0.1);
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      bg.setAttribute('normal', new THREE.Float32BufferAttribute(nz, 3));
      return bg;
    })();
    const MAXS = 50 * 15;
    const reeds = new THREE.InstancedMesh(g, reedMat, MAXS);
    reeds.frustumCulled = false;
    const headGeo = new THREE.CylinderGeometry(0.038, 0.030, 0.26, 6);
    headGeo.translate(0, 0.13, 0);
    const headMat = new THREE.MeshLambertMaterial({
      color: '#7a5a34', flatShading: true, emissive: new THREE.Color('#241a10'),
    });
    const heads = new THREE.InstancedMesh(headGeo, headMat, MAXS);
    heads.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const rc = new THREE.Color();
    const hc = new THREE.Color();
    const _hm = new THREE.Matrix4(), _ht = new THREE.Matrix4(), _hs = new THREE.Vector3();
    let n = 0, clumps = 0, nh = 0;
    for (let c = 0; c < 60 && clumps < 50; c++) {
      // walk the rim: the waterline is where groundAt(-70,120 + 26*cos/sin) crosses WATER_Y
      const a = (c / 60) * Math.PI * 2 + hash01(c * 7, 3) * 0.5;
      let rr = 14;
      for (let k = 0; k < 26; k++) {
        const t = 14 + k * 0.8;
        if (groundAt(POND.x + Math.cos(a) * t, POND.z + Math.sin(a) * t) > WATER_Y) { rr = t - 0.6; break; }
        rr = t;
      }
      if (rr < 12) continue;
      const cx = POND.x + Math.cos(a) * rr, cz = POND.z + Math.sin(a) * rr;
      // keep clear of the jetty, which runs (-58,97) -> (-71,113)
      if (Math.abs(cx + 64) < 6 && Math.abs(cz - 105) < 8) continue;
      clumps++;
      const count = 7 + ((rnd() * 9) | 0);                  // 7-15 stems a clump
      // the wind direction of this clump: one lean for the whole bunch
      const lean = 0.10 + rnd() * 0.20;
      const leanA = rnd() * Math.PI * 2;
      const lx = Math.cos(leanA) * lean, lz = Math.sin(leanA) * lean;
      for (let i = 0; i < count && n < MAXS; i++) {
        const sa = rnd() * Math.PI * 2, sr = Math.pow(rnd(), 0.6) * 1.05;
        const x = cx + Math.cos(sa) * sr, z = cz + Math.sin(sa) * sr;
        const y = Math.max(groundAt(x, z), WATER_Y - 0.55);
        const hgt = 0.8 + rnd() * 0.8;                      // 0.8-1.6 m
        const yaw = rnd() * 3.14;
        dummy.position.set(x, y, z);
        dummy.rotation.set(lz, yaw, -lx);
        dummy.scale.set(0.85 + rnd() * 0.5, hgt, 1);
        dummy.updateMatrix();
        reeds.setMatrixAt(n, dummy.matrix);
        // three LIT weathered tones so a clump is not one flat green
        rc.set(rnd() < 0.4 ? '#96a854' : rnd() < 0.62 ? '#a89a58' : '#6f7f34');
        rc.multiplyScalar(0.92 + rnd() * 0.30);
        reeds.setColorAt(n, rc);
        n++;
        /* the head: on 45% of the stems, sitting ON the tip of that stem. Round 7's first pass put
           it at an estimated offset and the capsules floated beside the blades; this multiplies the
           blade's own matrix by a translation of one blade-length up its local +Y, so the head
           inherits the lean and the yaw exactly, and then divides the height scale back out so a
           1.6 m reed does not get a 0.42 m head. */
        if (rnd() < 0.45 && nh < MAXS) {
          _hm.copy(dummy.matrix).multiply(_ht.makeTranslation(0, 1, 0));
          _hm.scale(_hs.set(1, 1 / hgt, 1));
          heads.setMatrixAt(nh, _hm);
          hc.set(rnd() < 0.5 ? '#7a5a34' : '#6b4f2e');
          hc.multiplyScalar(0.9 + rnd() * 0.3);
          heads.setColorAt(nh, hc);
          nh++;
        }
      }
    }
    reeds.count = n;
    reeds.instanceMatrix.needsUpdate = true;
    if (reeds.instanceColor) reeds.instanceColor.needsUpdate = true;
    reeds.name = 'reeds';
    reeds.userData.clumps = clumps;
    heads.count = nh;
    heads.instanceMatrix.needsUpdate = true;
    if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
    heads.name = 'reedHeads';
    group.add(reeds, heads);

    /* ROUND 9 (c94, PCS P6): "8-14 lily pads (notched discs, 2-3 with a small flower) within 8 m of
       the jetty." Round 8 had 24 plain 9-gon discs of 0.4-0.7 m in three groups at (-78,110),
       (-63,128) and (-56,108) - the last of those is 9 m from the jetty's centre line, so from the
       probe camera at (-72,1.3,104) not one pad was inside 8 m and the pond had none at all in
       frame. Now:
         - the pad is a NOTCHED DISC: a 17-vertex fan with a 0.55 rad wedge cut out, a raised centre
           and a lighter rim in its vertex colours, so it reads as a lily pad and not as a coin;
         - 13 of them are placed by walking the jetty's own centre line and stepping 1.6-7.5 m out
           to each side, kept in water (groundAt at least 0.20 m under the surface) and off the
           planks, so every one of them is inside 8 m of the jetty by construction;
         - 7 more spread over the rest of the pond so the far water is not bare;
         - three water-lily flowers on three of the near pads: a six-petal flattened cone plus a
           gold centre, 0.20 m across.
       Albedo is C.pad lifted 18 percent with a rim at 1.06-1.10, and the material carries a small
       emissive floor, so a pad in the jetty's own shadow still measures over lum 40 (P7). */
    const padG = (() => {
      /* ROUND 14 (R5): "lily pads with a real leaf shape (a notched circle is a pac-man - give the
         notch a tapered wedge and a vein, or use a heart-shaped pad)". Round 11's notch was a
         0.95 rad (54 degree) wedge of CONSTANT radius: on screen that is exactly a pac-man mouth,
         the shape the orchestrator photographed five rounds running (shots/farm-125055-84871-02.png,
         and my own farm-125838-93918-01.png at (660,500) and (790,650)).

         A real lily pad's cut is a narrow SLIT: two edges that run from the rim almost to the
         centre, tapering, with the leaf's outline otherwise a slightly wavy circle. So:
           - the slit is 0.26 rad total (15 degrees) and its radius falls to 0.10 of the leaf at
             the mouth, on a power curve, so the cut is a tapered V and not a mouth;
           - seven VEINS run from the hub to the rim as raised ridges (4 verts, 2 tris each), which
             is the detail that says "leaf" at 3-8 m and breaks the flat disc;
           - the face is a shallow CUP (hub 0.034 up, rim at 0.004, skirt 0.034 down) so the rim
             catches the sun as a lip and the hub reads as the pad's centre;
           - the outline carries a 3-harmonic wavy edge so no two pads are the same circle. */
      /* ROUND 15 (P4): the round-14 leaf was right in principle and invisible in practice - at
         0.62-1.02 m across and 8-20 m from the camera it is 20-60 px, and a 15 degree slit with a
         4% rim lift is under a pixel of relief. Three changes, all size:
           - the slit opens to 0.52 rad (30 degrees) and its mouth falls to 0.07 of the leaf, so
             the cut is a visible V notch in the silhouette even at 40 px;
           - the rim is LIFTED 0.020 above the face and the face is a deeper cup (hub 0.046, rim
             0.020, skirt -0.040), so the edge catches the sky as a lip and the middle reads as a
             bowl instead of a plate;
           - eight veins, 0.026 wide at the hub and 0.010 at the rim, lifted 0.026 - a ridge you
             can see, not a colour you have to guess.
         Plus a per-instance colour (below) so no two pads are the same green. */
      const SEG = 34, slit = 0.52;
      const pos = [0, 0.046, 0], nor = [0, 1, 0], col = [0.86, 0.92, 0.74];
      const ring = [];
      const outline = (a) => {
        const w = Math.abs(((a + Math.PI) % (Math.PI * 2)) - Math.PI);   // 0 at the slit
        if (w < slit * 0.5) {
          const t = w / (slit * 0.5);
          return 0.5 * (0.07 + 0.93 * Math.pow(t, 1.5));
        }
        return 0.5 * (1 + 0.070 * Math.sin(a * 3.0 + 0.6) + 0.034 * Math.sin(a * 7.0 - 1.1)
          + 0.020 * Math.sin(a * 11.0 + 2.4));
      };
      for (let i = 0; i <= SEG; i++) {
        const a = slit * 0.5 + (Math.PI * 2 - slit) * (i / SEG);
        const rr = outline(a);
        pos.push(Math.cos(a) * rr, 0.020, Math.sin(a) * rr);
        nor.push(0, 1, 0);
        col.push(1.26, 1.32, 1.02);
        ring.push(pos.length / 3 - 1);
      }
      // a short skirt so the pad has thickness at its edge and is not a sheet of paper
      const skirt = [];
      for (let i = 0; i <= SEG; i++) {
        const k = ring[i];
        pos.push(pos[k * 3] * 0.88, -0.040, pos[k * 3 + 2] * 0.88);
        nor.push(0, 1, 0);
        col.push(0.40, 0.44, 0.30);
        skirt.push(pos.length / 3 - 1);
      }
      const idx = [];
      for (let i = 0; i < SEG; i++) {
        idx.push(0, ring[i + 1], ring[i]);
        idx.push(ring[i], ring[i + 1], skirt[i]);
        idx.push(ring[i + 1], skirt[i + 1], skirt[i]);
      }
      // ---- the veins: raised ridges from the hub to the rim, lifted in colour ----
      for (let k = 0; k < 8; k++) {
        const a = slit * 0.5 + 0.26 + (Math.PI * 2 - slit - 0.52) * (k / 7);
        const ca = Math.cos(a), sa = Math.sin(a);
        const px = -sa, pz = ca;                       // across the vein
        const base = pos.length / 3;
        const vr = (t, side, y) => {
          const rr = outline(a) * t;
          pos.push(ca * rr + px * side, y, sa * rr + pz * side);
          nor.push(0, 1, 0);
          col.push(1.30, 1.36, 1.06);
        };
        vr(0.09, 0, 0.042);                            // hub
        vr(0.50, 0.026, 0.034);                        // mid, left of the ridge
        vr(0.50, -0.026, 0.034);                       // mid, right
        vr(0.95, 0, 0.022);                            // tip at the rim
        idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      return g;
    })();
    const NP = 20, NEAR = 13;
    /* ROUND 15: the material's own colour goes to white so the per-instance leaf tone (below) is
       the albedo and not a second multiply - C.pad x a green instance tone landed at 0.2 linear,
       i.e. a near-black pad. C.pad stays in the table for the reeds' neighbour values. */
    const padMat = new THREE.MeshLambertMaterial({
      color: '#ffffff', vertexColors: true, flatShading: true,
      emissive: new THREE.Color('#2b3517'), side: THREE.DoubleSide,
    });
    const pads = new THREE.InstancedMesh(padG, padMat, NP);
    pads.frustumCulled = false;
    const padAt = [];
    /* (1) the near pads, walked off the jetty's own centre line */
    {
      const jdx = JETTY.bx - JETTY.ax, jdz = JETTY.bz - JETTY.az;
      const jl = Math.hypot(jdx, jdz);
      const jux = jdx / jl, juz = jdz / jl;               // along the jetty
      const jnx = -juz, jnz = jux;                        // across it
      let placed = 0, tries = 0;
      while (placed < NEAR && tries < 400) {
        tries++;
        const t = 0.06 + hash01(tries * 7 + 3, 41) * 0.92;
        const side = hash01(tries * 13, 77) < 0.5 ? -1 : 1;
        const off = 2.3 + hash01(tries * 5, tries * 3) * 4.9;      // 2.3-7.2 m off the line
        const x = JETTY.ax + jdx * t + jnx * off * side;
        const z = JETTY.az + jdz * t + jnz * off * side;
        if (groundAt(x, z, false) > WATER_Y - 0.20) continue;      // must be under water
        if (Math.hypot(x - POND.x, z - POND.z) > POND.r * 0.92) continue;
        let ok = true;
        for (const q of padAt) if (Math.hypot(q[0] - x, q[1] - z) < 0.85) { ok = false; break; }
        if (!ok) continue;
        padAt.push([x, z]);
        placed++;
      }
    }
    /* (2) the far pads, over the rest of the pond */
    {
      let placed = 0, tries = 0;
      while (padAt.length < NP && tries < 500) {
        tries++;
        const a = hash01(tries * 11 + 5, 19) * 6.283;
        const rr = 6 + hash01(tries * 3, tries * 7) * (POND.r * 0.72);
        const x = POND.x + Math.cos(a) * rr, z = POND.z + Math.sin(a) * rr;
        if (groundAt(x, z, false) > WATER_Y - 0.25) continue;
        let ok = true;
        for (const q of padAt) if (Math.hypot(q[0] - x, q[1] - z) < 1.1) { ok = false; break; }
        if (!ok) continue;
        padAt.push([x, z]);
        placed++;
      }
    }
    /* ROUND 15 (P4): a per-instance colour. Round 14 gave every pad the same C.pad and let the
       vertex colours do the work, so at 10-20 m twenty identical green ellipses sat on the water -
       "flat green ellipse lily pads", the orchestrator's words. Each pad now takes one of five
       leaf greens (young yellow-green to deep blue-green) times a 0.9-1.1 value jitter, and the
       pads are 0.78-1.24 m across so the slit and the veins survive minification. */
    const PAD_TONES = ['#7fa63f', '#68903a', '#587f36', '#89ad4c', '#4f7a3c'];
    const pc = new THREE.Color();
    for (let i = 0; i < padAt.length; i++) {
      const q = padAt[i];
      dummy.position.set(q[0], WATER_Y + 0.012, q[1]);
      /* ROUND 11 (A4): a slight tilt on two axes, so a pad is never perfectly parallel to the
         water and its lit rim reads as a rim. */
      dummy.rotation.set((hash01(i * 23, 7) - 0.5) * 0.17, hash01(i * 17, i * 5) * 6.283,
        (hash01(i * 29, 11) - 0.5) * 0.17);
      dummy.scale.setScalar(0.78 + hash01(i * 3, i * 11) * 0.46);   // 0.78-1.24 m across
      dummy.updateMatrix();
      pads.setMatrixAt(i, dummy.matrix);
      pc.set(PAD_TONES[(hash01(i * 41, 13) * PAD_TONES.length) | 0]);
      pc.multiplyScalar(0.90 + 0.20 * hash01(i * 19, 5));
      pads.setColorAt(i, pc);
    }
    pads.count = padAt.length;
    pads.instanceMatrix.needsUpdate = true;
    if (pads.instanceColor) pads.instanceColor.needsUpdate = true;
    pads.name = 'lilypads';
    pads.userData.count = padAt.length;
    group.add(pads);

    /* three water-lily flowers on the first three NEAR pads: a six-petal flattened cone and a gold
       centre, 0.20 m across. Two instanced meshes, two draw calls. */
    {
      const NF = Math.min(3, padAt.length);
      const petal = new THREE.ConeGeometry(0.105, 0.075, 6, 1, true);
      petal.rotateX(Math.PI);
      petal.translate(0, 0.038, 0);
      const petalMat = new THREE.MeshLambertMaterial({
        color: '#f2dfe6', flatShading: true, side: THREE.DoubleSide,
        emissive: new THREE.Color('#2a2028'),
      });
      const pm = new THREE.InstancedMesh(petal, petalMat, NF);
      const cg = new THREE.SphereGeometry(0.036, 6, 4);
      const cm = new THREE.InstancedMesh(cg, new THREE.MeshLambertMaterial({
        color: '#e8c04a', flatShading: true, emissive: new THREE.Color('#2e2408'),
      }), NF);
      pm.frustumCulled = cm.frustumCulled = false;
      for (let i = 0; i < NF; i++) {
        const q = padAt[i];
        dummy.position.set(q[0] + 0.10, WATER_Y + 0.055, q[1] - 0.06);
        dummy.rotation.set(0, hash01(i * 31, 7) * 6.283, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        pm.setMatrixAt(i, dummy.matrix);
        dummy.position.y += 0.045;
        dummy.updateMatrix();
        cm.setMatrixAt(i, dummy.matrix);
      }
      pm.count = cm.count = NF;
      pm.instanceMatrix.needsUpdate = cm.instanceMatrix.needsUpdate = true;
      pm.name = 'lilyPetals';
      cm.name = 'lilyCentres';
      group.add(pm, cm);
    }
  }

  /* ---- ROUND 6 (c64): FISH JUMPS. "Two or three fish jumps visible from the jetty." life owns
     the fish BEHAVIOUR; this is the water-side splash - one additive ring that expands and fades,
     plus a short dark fish arc - so it reads whether or not life has a jump on foot. Three of
     them, on independent 6-14 s timers, all inside 18 m of the jetty end so the fishing spot is
     never quiet. */
  const splashMat = new THREE.MeshBasicMaterial({
    map: splashTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    color: new THREE.Color('#cfe4ea'),
  });
  const splashGeo = new THREE.RingGeometry(0.25, 1.0, 20);
  splashGeo.rotateX(-Math.PI / 2);
  const splashes = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(splashGeo, splashMat.clone());
    m.position.set(-69 + i * 4.5, WATER_Y + 0.05, 108 + (i % 2) * 6);
    m.visible = false;
    m.renderOrder = 5;
    m.name = 'fishSplash' + i;
    group.add(m);
    splashes.push({ mesh: m, t: -1 - i * 3.4, life: 0.85 });
  }

  /* ---- the jetty, the bridge and the wooden bits */
  const jetty = buildJetty(v);
  {
    // a small wooden bridge where the stream runs south of the corn field
    const bx = 56, bz = 112;
    const along = 0.35;                       // the stream runs roughly east-south-east here
    const ry = -along;
    /* ROUND 11 (A5): the channel is wider now (9 m of water), so the deck spans 13 planks and the
       rails run 11.6 m - the bridge has to actually cross the stream it is named after. */
    for (let i = -6; i <= 6; i++)
      v.boxR(bx + Math.cos(ry) * i * 0.9, 0.1, bz + Math.sin(ry) * i * 0.9, 0.8, 0.12, 2.6, i % 2 ? C.wood : '#8a6a45', 0, ry + Math.PI / 2, 0, 0.12);
    for (const s of [-1.2, 1.2]) {
      const px = -Math.sin(ry) * s, pz = Math.cos(ry) * s;
      v.boxR(bx + px, 0.62, bz + pz, 11.6, 0.12, 0.12, C.woodDark, 0, ry + Math.PI / 2, 0);
      for (let i = -1; i <= 1; i++)
        v.box(bx + px + Math.cos(ry) * i * 5.2, 0.1, bz + pz + Math.sin(ry) * i * 5.2, 0.16, 1.1, 0.16, C.post);
    }
  }
  const wood = v.build('waterProps', WOOD_MAT, true, true);
  group.add(wood);

  return {
    group, mat, jetty,
    fishPoint: { x: jetty.x, z: jetty.z, y: jetty.y },
    /**
     * sky is the object sky.update() returned: { sunDir, zenith, horizon, sunI, day, night }.
     * rig is World.lightRig (DESIGN 27.5's frozen keys) and `wetNow` the weather's 0..1, so the
     * water cools at night and greys in the storm instead of keeping one authored colour.
     */
    update(dt, elapsed, sky, day, rig, wetNow) {
      const u = mat.uniforms;
      u.uTime.value = elapsed;
      const sd = (sky && sky.sunDir) || { x: 0.4, y: 0.3, z: 0.6 };
      u.uSunDir.value.set(sd.x, Math.max(0.05, sd.y), sd.z);
      const night = sky && sky.night ? sky.night : 1 - day;
      const wet = wetNow || 0;
      /* ---- ROUND 9 (c94): the body multiplier comes from the rig's COOL terms only. The frozen
         keys are ambCol (a linear rgb array) and ambInt; ambCol is light.js's whole non-sun ambient
         (ambient + hemisphere + fill, weighted), so its hue is the sky's hue at this hour - blue at
         noon, cool violet at night, grey in a storm. Its value is normalised and then scaled by how
         much light there is, so the pond is 1.0 at golden hour, 0.30 at night and never warm. */
      const ac = (rig && rig.ambCol) || [0.42, 0.56, 0.86];
      const ai = (rig && rig.ambInt != null) ? rig.ambInt : 0.6;
      let al = 0.2126 * ac[0] + 0.7152 * ac[1] + 0.0722 * ac[2];
      if (!(al > 1e-4)) { ac[0] = 0.42; ac[1] = 0.56; ac[2] = 0.86; al = 0.58; }
      const si = (rig && rig.sunInt != null) ? rig.sunInt : 2.7;
      const dayK = Math.max(0, Math.min(1, si / 2.9));
      /* ROUND 10 (g5). Round 9 wrote (ac/al)*k straight into uBody, which at golden hour is
         (0.78, 1.19, 1.87): the blue channel 1.87x, and #186472 times that is a pool cyan. The
         normalised cool is now mixed 55% back towards neutral and the overall scale dropped, so the
         rig still cools the water without recolouring it. k also loses the ai term, which was
         doubling up with the normalisation. */
      const k = (0.30 + 0.30 * dayK) * (1 - wet * 0.22) * Math.min(1.22, 0.72 + ai * 0.30);
      _cool.setRGB(ac[0] / al, ac[1] / al, ac[2] / al);
      u.uBody.value.setRGB(
        Math.min(2.0, (1 + (_cool.r - 1) * 0.30) * k),
        Math.min(2.0, (1 + (_cool.g - 1) * 0.30) * k),
        Math.min(2.0, (1 + (_cool.b - 1) * 0.30) * k));
      /* the storm's grey, taken from the rig's own fog colour so the two can never disagree.
         ROUND 10: clamped to 0..1 - the fog colour is an HDR value (1.86 at golden) and the old
         0.62x + 0.10 pushed it to a bright WARM grey, so a storm would have greyed the pond towards
         peach. It is now a flat neutral slate. */
      u.uGrey.value.setRGB(0.34, 0.38, 0.42);
      u.uWet.value = wet;
      u.uGlit.value = 1 - wet * 0.75;

      /* ROUND 10 (g5): the reflected sky is COOL by construction. Round 9 measured uSky at
         #988393 - a mauve - because the zenith was lerped 22% towards the horizon (peach at golden
         hour) and the result then lerped 38% towards the rig's cool. That mauve, at a fresnel of up
         to 0.22, is the brown-purple smear across the middle of shots/farm-075115-49476-02.png.
         Now: the zenith pulled 55% towards a fixed cool blue, the rig's cool mixed in at 25% and
         the HORIZON never enters uSky at all. The warm part of the sky reaches the water only
         through uSheen, inside the 30 degree sun cone in the shader. */
      _sheenAz.set(sd.x, sd.z);
      if (_sheenAz.lengthSq() > 1e-6) u.uSunAz.value.set(_sheenAz.x, _sheenAz.z).normalize();
      if (sky && sky.zenith) {
        u.uSky.value.copy(sky.zenith).lerp(COOL_SKY, 0.55);
        _cool.setRGB(ac[0] / al, ac[1] / al, ac[2] / al);
        const sl = 0.2126 * u.uSky.value.r + 0.7152 * u.uSky.value.g + 0.0722 * u.uSky.value.b;
        const cl = 0.2126 * _cool.r + 0.7152 * _cool.g + 0.0722 * _cool.b;
        if (cl > 1e-4 && sl > 1e-4) {
          _cool.multiplyScalar(sl / cl);
          u.uSky.value.lerp(_cool, 0.25);
        }
        // the reflection BELOW the horizon: the hills in their own shadow, cool and dark. Round 9
        // used sky.horizon * 0.21, which at golden hour is a dark ORANGE (#a16937) - the second half
        // of the warm smear. A reflected hillside is never the sky's colour.
        u.uSkyLow.value.setRGB(0.055 + 0.055 * day, 0.075 + 0.075 * day, 0.070 + 0.070 * day);
        // the warm sheen: the sky's own horizon colour, capped so it can never blow out
        if (sky.horizon) {
          u.uSheen.value.copy(sky.horizon);
          const hl = 0.2126 * u.uSheen.value.r + 0.7152 * u.uSheen.value.g + 0.0722 * u.uSheen.value.b;
          if (hl > 1.15) u.uSheen.value.multiplyScalar(1.15 / hl);
        }
      } else {
        u.uSky.value.setRGB(0.16 + 0.24 * day, 0.30 + 0.28 * day, 0.44 + 0.26 * day);
      }
      // the sun specular: the rig's own sun colour by day, a cool moon glint at night
      if (night > 0.5) u.uSunCol.value.setRGB(0.55, 0.62, 0.78);
      else if (rig && rig.sunCol) u.uSunCol.value.setRGB(
        Math.min(1.6, rig.sunCol[0]), Math.min(1.6, rig.sunCol[1]), Math.min(1.6, rig.sunCol[2]));
      else u.uSunCol.value.setRGB(1.0, 0.85, 0.62);
      u.uSunI.value = night > 0.5 ? 0.30 : 0.5 + 0.5 * dayK;
      u.uOpacity.value = 0.90 + 0.06 * day;

      /* ---- round 6 (c64): the fish-jump splashes. Each one is a 1.5 s expanding ring; the three
         timers are offset so there is always one about to fire and never two at once. */
      for (let i = 0; i < splashes.length; i++) {
        const s = splashes[i];
        s.t += dt;
        if (s.t < 0) { s.mesh.visible = false; continue; }
        if (s.t > s.life) {
          s.t = -6 - Math.random() * 8;
          s.mesh.position.set(
            -74 + Math.random() * 14, WATER_Y + 0.05, 102 + Math.random() * 16);
          s.mesh.visible = false;
          continue;
        }
        const k = s.t / s.life;
        // ROUND 7: round 6 grew this to 3.8 m of radius, which on a 52 m pond read as a pale tyre
        // lying on the water. A fish jump throws a ring about a metre across and it is gone in
        // under a second, so this is 0.9 m of radius over 0.85 s at a third of the opacity.
        const sc = 0.22 + k * 0.72;
        s.mesh.scale.set(sc, 1, sc);
        /* ROUND 14 (R5): 0.30 -> 0.18. At 0.30 additive the fish-jump ring read as a clean white
           ellipse outline ~60 px wide on the pond (farm-130423-208-02 at (1100,435)); a splash is a
           broken, almost-gone ring, and 0.18 keeps it a hint. */
        s.mesh.material.opacity = (1 - k) * (1 - k) * 0.18;
        s.mesh.visible = true;
      }
    },
    setQuality() { /* one shader, cheap enough */ },
  };
}