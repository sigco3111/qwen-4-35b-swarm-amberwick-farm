// weather.js - owner: land
// ROUND 2: the real weather (DESIGN 20.4). Round 1 was an honest stub that only wrote S.wind and
// S.weather; this file adds everything the player can see:
//   rain    6000 instanced streaks in a 40 m box that follows the camera, slanted by S.wind and
//           wrapped in the vertex shader, so the CPU does literally nothing per frame;
//   storm   the rain plus a lightning flash every 6-18 s (a 0.12 s boost of the sun and the
//           ambient, a bolt quad, thunder 0.4-1.2 s later) and the wind at 1.6x;
//   rainbow an additive arc opposite the sun for 90 s when a shower ends in daylight;
//   clouds  40 chunky voxel puffs drifting with the wind, plus the cloud shadow that rolls over
//           the whole valley (that one lives in the terrain and decal shaders - see terrain.js).
// It still owns S.wind, S.weather and S.rainGrowth and still emits weather:set / wind:set.
import * as THREE from 'three';
import { daylight, sunElevation, sunDirection } from './suntime.js';
import * as Solids from './solids.js';
import { groundAt, POND } from './height.js';

/* ROUND 9 (c93): the ground height under a point, for the splash rings. height.js is pure math and
   imports nothing, so there is no cycle. */
function groundYAt(x, z) {
  try { return groundAt(x, z, false); } catch (e) { return 0; }
}

const sunDirTmp = { x: 0, y: 1, z: 0 };
const probe = { x: 0, y: 0, z: 0 };          // reused: Solids.isIndoor must not allocate
function isIndoorNow(x, z) { probe.x = x; probe.y = 0; probe.z = z; return Solids.isIndoor(probe); }

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ROUND 15 (P1): the live projection scale, px per metre at 1 m. worldcore hands the camera and the
   renderer over with setView(); until then a 70 degree lens at 720 px is the fallback, which is the
   same 514 the splash rings have always used. */
let _viewCam = null, _viewR = null;
function projScale() {
  const cam = _viewCam;
  if (!cam || !cam.projectionMatrix) return 514;
  const h = (_viewR && _viewR.domElement && _viewR.domElement.height)
    || (typeof window !== 'undefined' ? window.innerHeight : 720);
  return 0.5 * h * cam.projectionMatrix.elements[5];
}

/* ROUND 15 (P1): the four ground-haze cards. Azimuths are spread round the player so a turn of the
   head always has one behind it; radii 46-94 m are the brief's band; y sinks each card 8 m into the
   ground so its bottom edge is under the terrain and can never draw a line. */
const HAZE_CARDS = [
  { az: 0.55, r: 48, w: 104, h: 17, y: 2.4 },
  { az: 2.15, r: 62, w: 122, h: 19, y: 2.8 },
  { az: 3.75, r: 78, w: 132, h: 21, y: 3.2 },
  { az: 5.35, r: 92, w: 118, h: 18, y: 2.6 },
];
/* ROUND 9 (c93, PCS P8): "the storm doubles the count". The buffer is allocated for the storm and
   `instanceCount` is written every frame, so a shower runs 8 000 streaks and a storm 16 000. Two
   triangles a streak, so the storm's rain is 32 000 triangles against a 1 300 000 cap. */
const RAIN_N = 16000;
const RAIN_SHOWER = 8000;

/* ------------------------------------------------------------------ rain
   ROUND 3 (brief task 6): the round 2 streaks were long opaque white scratches across the whole
   frame. Now 9000 of them, 0.6-1.1 m long, alpha 0.25-0.45, and each streak TAPERS: the width and
   the alpha fall off towards the tail, so a drop reads as a falling drop and not as a scratch. */
/* ROUND 6 (c65): "long uniform white lines at one angle with no distance fade read as scratches on
   the lens." Four changes, all in the vertex shader so the CPU still does nothing per frame:
     1. DISTANCE FADE. Near (under 7 m) a streak is 0.62x as long, 2.1x as wide and 1.5x as bright -
        a near drop is a short fat blur. Far (over 26 m) it is 0.42x as wide, 0.30x as bright and
        thinned out by a per-streak hash, so the far rain is sparse instead of a screen of lines.
     2. A SOFT EDGE. The fragment now fades across the streak's width with a curve keyed on how near
        the streak is, which is what "slightly blurred" means and what kills the ruled-line look.
     3. WIND SHEAR. The slant is no longer one angle for the whole box: it is sheared by height, so
        the drops near the ground lean further with the wind than the ones overhead, and the gust
        term in update() moves the whole shear instead of only the length.
     4. The sky goes to the storm column of SKY_TABLE on its own, because sky.js now reads `rain`. */
/* ROUND 8 (b119 / c85, DESIGN 26.3, third filing). Round 7's streaks were 0.6-1.1 m quads, 2-5 px
   wide, brightest NEAR the lens (a 1.55x boost) and faded out at 10-15 m - so on screen they were
   thick white opaque dashes with hard heads and no rain past 15 m. The brief's numbers are now the
   shader's numbers:
     - TAPERED: the alpha runs 0 at the head, 0.5 mid, 0 at the tail (a sine profile, pow 1.2) and
       the width tapers to 45% at the tail, so a drop has a soft head and a thin tail;
     - THREE DEPTH LAYERS at 2 / 12 / 30 m: a third of the drops each, with their own fall speed,
       opacity and width in the per-instance `aPar` attribute - the near layer is fast and dense,
       the far layer slow and faint;
     - 1-2 px wide at 10 m: 0.026 m of width is 1.3 px through a 70 degree lens at 720 px;
     - the fade to zero runs 30 -> 55 m, not 10 -> 15, so the rain actually reaches the horizon of
       the box;
     - and NO STREAK PIXEL ABOVE LUM 215: uCol is a mid grey-blue (never white) and the brightest
       layer's alpha is 0.5, so a streak over the storm sky composites under 190. */
/* ROUND 8, second attempt at b119. The first attempt added a fourth instanced attribute (`aPar`, a
   vec4 of per-layer speed/length/width/opacity) and ANY instance of the rain mesh then blacked the
   whole frame through core's render-target path - measured: instanceCount 0 renders, 64 renders
   black, and a manual renderer.render() to the canvas with the same material renders fine. Whatever
   the cause (an attribute-binding fault on the shared PlaneGeometry under MSAA, most likely), the
   fix is to not add an attribute: the three depth layers are chosen from `aSeed`, which round 7
   proved draws, and the per-layer numbers are derived in the shader from it. */
/* ROUND 8, third attempt at b119. Attempts 1 and 2 (a new vec4 attribute, then a rewritten shader
   on round 7's uniform set) BOTH blacked the whole frame through core's render-target path while a
   manual renderer.render() to the canvas with the same material was fine, and swapping the rain
   mesh's material for a MeshBasicMaterial on the same geometry rendered fine - so the fault is in
   THIS ShaderMaterial under the RT path, not in the geometry. Round 7's shader is therefore pasted
   back verbatim and only two pure-math deltas are added on top of it:
     1. the TAPER: the alpha profile along the streak becomes sin(pi t)^1.2 - 0 at the head, 0.5
        mid, 0 at the tail - which is what kills round 7's hard head;
     2. the distance fade moves from 10-15 m to 30-55 m, so the rain reaches the horizon of the box
        instead of stopping 15 m out.
   If even this blacks the frame, the shader goes back to round 7 byte for byte and b119 is filed. */
const RAIN_VS = `
attribute vec3 aOff;
attribute float aSeed;
uniform vec3 uCam, uBox, uDir, uEye;
uniform float uTime, uSpeed, uOpacity, uF, uLenPx, uWidePx, uShear;
varying float vA;
varying float vSoft;
varying float vX;
/* ROUND 15 (P1) - THE METHOD CHANGE, and the reason five rounds of tuning failed.
   (NO BACKTICKS ANYWHERE IN THIS COMMENT - it sits inside a JS template literal and one backtick
   takes the whole world module down. That has happened three times now.)
   Every round since round 6 has specified a rain streak in METRES (uLen, uWide) and then tried to
   cap it with a distance term, wide = min(wide, d * 0.0026). That cannot work, for two reasons
   that are both visible in the round-14 and round-15 storm shots:
     1. A metre cap is not a pixel cap. d * 0.0026 m is 1.3 px only if the projection scale is
        exactly 514 px/radian; change the fov, the window or the pixel ratio and the same number is
        a different blob.
     2. AND THE REAL ONE: shear * position.x was added to mv.xy as if it were a lean, but
        position.x runs -0.5..+0.5 ACROSS the streak, so multiplying it by uShear STRETCHED the quad
        horizontally by uShear metres - 0.89 m in a storm - while wide was capped at 0.034 m.
        0.92 m at 20 m is 24 px and at 52 m is 9 px: exactly the 8-24 px soft discs the orchestrator
        measured, unslanted, over the whole frame. Proved by ablation (shots/farm-133809-47803-01
        with everything on, -04 with only("rain") hidden: every disc is gone; -02 with only("mist")
        hidden: every disc is still there), and by the fact that forcing uWide to 0.0001 in round 14
        changed nothing - because the width never came from uWide.
   So the size is now specified in PIXELS and converted to metres by the live distance:
     wideM = widePx * d / uF      lenM = lenPx * d / uF
   with uF = 0.5 * drawingBufferHeight * projectionMatrix.elements[5] (px per metre at 1 m).
   A streak is then widePx wide and lenPx long at EVERY distance, whatever the fov, and no uniform,
   no cap and no wind term can widen it. The wind lean is now a ROTATION of the screen direction
   (dv2 = normalize(dv + pv * lean)) instead of a stretch, so it slants the streak without
   fattening it. */
void main() {
  vX = position.x;
  /* ---- the three depth layers of DESIGN 26.3, chosen from the seed: 0 = the 2 m layer, 1 = 12 m,
     2 = 30 m. Different speed, width and opacity per layer, no new attribute (a vec4 attribute was
     tried first and is not needed). */
  float lay = floor( aSeed * 3.0 );
  float spd = uSpeed * ( lay < 0.5 ? 1.25 : lay < 1.5 ? 1.0 : 0.82 );
  vec3 p = aOff * uBox + uDir * ( uTime * spd );
  vec3 rel = p - uCam;
  rel = mod( rel + uBox * 0.5, uBox ) - uBox * 0.5;
  vec3 wp = uCam + rel;
  vec4 mv = modelViewMatrix * vec4( wp, 1.0 );
  vec3 sv = ( viewMatrix * vec4( uDir, 0.0 ) ).xyz;
  vec2 dv = sv.xy;
  float dl = length( dv );
  dv = dl > 0.0001 ? dv / dl : vec2( 0.0, 1.0 );
  vec2 pv = vec2( -dv.y, dv.x );
  /* ROUND 12 (W4b): d is the distance from the EYE, not from the wrap centre. uCam is now 16 m
     above the lens so that most of the 112 x 92 x 112 box is in the AIR instead of under the
     ground (at the old centre 57% of the drops were buried in the terrain and the depth test threw
     them away, which is half of why the rain did not reach the field). */
  float d = length( wp - uEye );
  /* ---- 1. the distance fade. nT is 1 near and 0 far. */
  float nT = 1.0 - smoothstep( 20.0, 58.0, d );
  /* ROUND 11 (A9, DESIGN 29.2): "the nearest ones are 60-100 px white smears and two white
     columns stand on the ground". Ablation proved the columns are the STREAK MESH (hiding the
     whole weather group removed them; splash and mist did not): the length cap was d * 0.115,
     which at 25 m is a 2.9 m streak = 106 px of white, and the width cap was d * 0.020 = 18 px at
     every distance. Both caps are now in SCREEN space: the length is 68 px at most and the width
     is 3 px at every distance (wide = d * 0.0033 is 3 px through this lens at any d), so a drop
     can never be a smear or a column at any range. */
  /* ROUND 14 (R1): the length cap was d * 0.075 = 77 px at ANY distance, and with uLen 0.95 the
     near half of the box drew 40-77 px soft rects - the confetti of round 13. The
     cap is d * 0.055 = 56 px at any d and uLen is 0.50-0.76, so a streak is 15-56 px: 20-60 px at
     the distances the brief measures, and the per-streak nT taper keeps the variety.
     (no backticks in this comment - this file is a JS template literal) */
  float lenPx = uLenPx * ( 0.70 + 0.60 * fract( aSeed * 5.7 ) );
  float lenM = lenPx * d / uF;
  /* ROUND 12 (W4b) THE WIDTH WAS THE WHOLE PROBLEM. Round 11 cut uWide to 0.006-0.008 m to kill the
     "60-100 px white smears", and 0.008 m through a 70 degree lens at 720 px is 0.34 px at 12 m and
     0.10 px at 40 m - a SUB-PIXEL line. That is why DBG.rainInfo() said 16 000 drops and the frame
     showed none of them against the field: the smears were never the width, they were the LENGTH,
     and round 11 fixed the length and then starved the width as well. uWide is back up to
     0.055-0.085 m, which is 2.2 px at 20 m and 1.1 px at 40 m - the brief's 1-3 px - and the
     screen-space cap is d * 0.0055, so no streak can be wider than 2.8 px at ANY distance. */
  /* ROUND 14 (R1): round 12's 0.055-0.085 m is 5.7-8.7 px at 10 m and 11 px at 5 m - the 10-30 px
     soft white blobs, not rain. A 70 degree lens at 720 px is 1028 px of numerator, so 1-3 px
     between 8 m and 30 m is uWide 0.010-0.030 m: 0.017 + 0.009 * inten, capped at d * 0.0026
     (2.7 px at any distance). Round 11's 0.006 was sub-pixel because it had NO screen-space cap
     below it and round 12's cap (d * 0.0055) let the near layer through at 11 px; both are fixed
     together here. */
  float widePx = uWidePx * ( 0.85 + 0.30 * fract( aSeed * 11.3 ) )
    * ( lay < 0.5 ? 1.10 : lay < 1.5 ? 1.0 : 0.86 );
  float wideM = widePx * d / uF;
  float tS = position.y + 0.5;                       // 0 at the tail, 1 at the head
  /* ---- 3. wind shear: the slant grows with distance below the camera */
  /* ROUND 15: the lean is a ROTATION of the on-screen fall direction, not a translation of the two
     columns of the quad (that translation was the 0.89 m of horizontal stretch). hAbove is the
     height of the drop over the player's eye, so drops low in the box - the ones near the ground -
     carry the most shear and the ones overhead carry the least. */
  float hAbove = ( uCam.y - uEye.y ) + rel.y;
  float lean = uShear * ( 0.30 + 0.70 * ( 1.0 - clamp( hAbove / 18.0, 0.0, 1.0 ) ) );
  /* ROUND 15: the shear has to lean the streak FURTHER over, not towards the vertical. uShear carries
     the sign of wind.x and so does uDir.x, but pv is perpendicular to dv, so a positive lean rotates
     dv towards +x whichever way dv already points - which CANCELS the slant half the time the wind
     blows the other way, and that is why the measured on-screen slant came out at 2-11 degrees
     against a 34 degree wind. sign(dv.x) makes the lean always push away from the vertical. */
  float ls = lean * ( dv.x >= 0.0 ? 1.0 : -1.0 );
  vec2 dv2 = normalize( dv + pv * ls );
  vec2 pv2 = vec2( -dv2.y, dv2.x );
  mv.xy += pv2 * ( position.x * wideM * ( 0.55 + 0.45 * tS ) ) + dv2 * ( tS * lenM );
  /* ROUND 11 (A9): "fade the nearest layer out inside 3 m". Measured: the 3 px width cap above
     did NOT remove the 25-30 px near smears or the columns standing on the ground (forced
     uWide to 0.0001 and they were unchanged), so the near layer is faded out on ALPHA instead,
     over 6-12 m: inside 6 m no drop is drawn at all, and by 12 m the rain is at full strength.
     What is left on screen is 12-55 m of thin streaks, which is what rain reads as from eye
     level anyway - real drops closer than a few metres are a blur, not a line. */
  /* ROUND 12 (W4b): the near fade moves out to 13-23 m and the far fade to 46-92 m, because the
     rain box grew from 46 x 30 x 46 to 112 x 92 x 112 (1.15 million cubic metres) to answer the
     brief's "400-900 drops inside 25 m of the camera". At the old box's density there were 13 000
     drops inside 25 m and every one of them had to be sub-pixel wide or the frame whited out; at
     the new density there are ~780, which is the number the brief asks for and which a 2 px streak
     can actually carry. */
  /* ROUND 14 (R1): the far fade moved in to 30-52 m. Beyond 52 m a streak is under a pixel wide and
     the box holds ~4 000 drops out there, so their sum is a screen full of soft grey dashes - half
     of what read as blobs in the round-14 storm shots. The distance fade the brief asks for is
     this curve plus the alpha taper below: rain that thins out by 50 m, not rain that ends at 92 m.
     (no backticks in this comment - this file is a JS template literal) */
  /* ROUND 15: the near fade starts at 5 m (a streak inside 5 m is longer than the far ones once the
     size is pixel-locked, and it would be a bar across the lens) and the far fade runs out at 74 m,
     so the rain thins to nothing well before the edge of the 112 m wrap box. */
  vA = smoothstep( 7.0, 14.0, d ) * ( 1.0 - smoothstep( 34.0, 74.0, d ) );
  /* ROUND 9 (c93, PCS P8): "alpha gradient along the length (head bright, tail gone)". Round 8 ran
     a parabola 4t(1-t), which is ZERO AT THE HEAD and brightest in the middle - so every streak was
     a soft dash with no leading edge, and ten of them read as snow. The profile is now monotonic:
     t^2 (0.30 + 0.70 t), which is 0 at the tail, 1 at the head and never negative. It is a product,
     not pow(t, k): on this build pow() with a zero base returns NaN and a NaN alpha blends the whole
     framebuffer to black through the render-target path - measured three times in round 8. */
  vA *= tS * tS * ( 0.25 + 0.75 * tS ) * ( lay < 0.5 ? 1.25 : lay < 1.5 ? 1.0 : 0.62 );
  /* near streaks are BRIGHT, far ones DIM, and a hash thins the far ones out so they are sparse */
  vA *= mix( 0.34, 1.0, nT ) * mix( step( aSeed, 0.26 + 0.74 * nT ), 1.0, 0.62 );
  vSoft = nT;
  gl_Position = projectionMatrix * mv;
}`;

const RAIN_FS = `
uniform vec3 uCol;
uniform float uOpacity;
varying float vA;
varying float vSoft;
varying float vX;
void main() {
  /* ---- 2. the soft edge. A near streak gets a wide gaussian-ish falloff across its width, which
     is the "slightly blurred" the brief asks for; a far streak stays a hard thin line. */
  float x = abs( vX ) * 2.0;
  /* ROUND 15: written as 1 - smoothstep(lo, hi, x) with lo < hi. The old form
     smoothstep(1.0, 0.10, x) has edge0 > edge1, which the GLSL spec calls UNDEFINED; it happened to
     work here, but an undefined smoothstep is exactly the kind of thing that turns into a full-width
     soft blob on another driver. */
  float edge = 1.0 - smoothstep( mix( 0.12, 0.55, vSoft ), 1.0, x );
  float a = uOpacity * vA * edge;
  if ( a < 0.008 ) discard;
  gl_FragColor = vec4( uCol, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/* ------------------------------------------------------- ground haze and splash rings
   ROUND 15 (P1) THE MIST IS DELETED, AND IT WAS THE WRONG TOOL FROM THE START.
   Every round from round 6 to round 14 rebuilt the mist as a THREE.Points cloud and re-tuned its
   size, and every round the orchestrator photographed soft discs, because a point sprite IS a
   screen-space square: `gl_PointSize` cannot be feathered by geometry, so the only feather is the
   one in the fragment shader, and a 6-26 px feathered square reads as a coin at any alpha. Rounds 9,
   12 and 14 each moved it further away and made it smaller, which only moved the coins around.
   The method change: **the mist is now four large soft QUADS at 46-94 m** - a real mesh with a
   painted alpha texture that goes to zero at every border, so there is no sprite, no disc and no
   edge to see. Four yaw-billboards around the player, alpha 0.05-0.08, keyed on `wet`. */
/* The haze texture: one 256 x 128 canvas, alpha a soft ellipse that is zero on all four borders and
   heavy in the lower third, so the card reads as a band of damp air sitting on the ground. */
function hazeTexture() {
  const w = 256, h = 128;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const dt = img.data;
  for (let y = 0; y < h; y++) {
    const v = ((y + 0.5) / h) * 2 - 1;               // -1 at the top, +1 at the bottom
    for (let x = 0; x < w; x++) {
      const u = ((x + 0.5) / w) * 2 - 1;             // -1 left, +1 right
      /* an ellipse pushed DOWN the card (so the mass sits low and the top fades to nothing) and
         squashed in x, feathered to exactly 0 at the border by construction */
      const eu = u * 0.92;
      const ev = (v - 0.34) * 1.30;
      const r = Math.sqrt(eu * eu + ev * ev);
      let a = r >= 1 ? 0 : 1 - r;
      a = a * a * (3 - 2 * a);                       // smoothstep, so the falloff has no ridge
      const i = (y * w + x) * 4;
      dt[i] = 255; dt[i + 1] = 255; dt[i + 2] = 255;
      dt[i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ROUND 8 (b119): the splash is 48 POOLED RINGS on the ground and the yard, 0.1-0.35 m across,
   living 0.35 s (uRate = 1/0.35). Round 7's 900 pips grew to 32 px at 5 m and read as white specks;
   a ring is sized in METRES now - gl_PointSize = diameter_m * uScale / distance - so a splash is
   0.35 m at 6 m and 0.1 m at 3 m, and the ring shader's annulus gives it a hollow middle. */
const PIP_VS = `
attribute float aSeed;
uniform vec3 uCam, uBox;
uniform vec4 uPond;                 // x, z, radius, waterY
uniform float uGroundY;
uniform float uTime, uPR, uRate, uScale;
varying float vA;
void main() {
  float rx = mod( position.x - uCam.x + uBox.x * 0.5, uBox.x ) - uBox.x * 0.5;
  float rz = mod( position.z - uCam.z + uBox.z * 0.5, uBox.z ) - uBox.z * 0.5;
  float wx = uCam.x + rx, wz = uCam.z + rz;
  /* ROUND 9 (c93): "splash rings on the ground AND on the water". Round 8 laid every ring at world
     y = 0, which is under the yard's dirt and 0.55 m above the pond's surface. Each ring now picks
     its own plane: inside the pond's radius it sits on World.waterY, everywhere else on the ground
     under the camera. */
  vec2 dp = vec2( wx - uPond.x, wz - uPond.y );
  float wy = mix( uGroundY, uPond.w, step( dot( dp, dp ), uPond.z * uPond.z ) );
  vec3 wp = vec3( wx, wy + 0.025, wz );
  float d = length( vec2( rx, rz ) );
  vec4 mv = viewMatrix * vec4( wp, 1.0 );
  float t = fract( uTime * uRate + aSeed );       // 0 at the drop, 1 at the end of the ring
  /* ROUND 15 (P1): "splash rings only where a streak lands inside 12 m". The window is now
     4.5-12 m: nothing closer (a ring at 3 m is a coin on the lens) and nothing further (a ring at
     20 m is a speck nobody can see). */
  vA = ( 1.0 - t ) * ( 1.0 - t ) * ( 1.0 - smoothstep( 8.0, 12.0, d ) ) * smoothstep( 2.5, 4.5, d );
  /* 0.08-0.26 m of ring, expanded by t, in pixels, capped at 13 px so no ring can ever be a blob. */
  float diam = ( 0.08 + fract( aSeed * 5.3 ) * 0.18 ) * ( 0.35 + t * 0.65 );
  gl_PointSize = min( diam * uScale * uPR / max( 0.6, -mv.z ), 13.0 * uPR );
  gl_Position = projectionMatrix * mv;
}`;
const PIP_FS = `
uniform vec3 uCol;
uniform float uOpacity;
varying float vA;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r = length( q ) * 2.0;
  float ring = smoothstep( 1.0, 0.62, r ) * smoothstep( 0.18, 0.55, r );
  float a = ring * vA * uOpacity;
  if ( a < 0.01 ) discard;
  gl_FragColor = vec4( uCol, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeRain() {
  const g = new THREE.PlaneGeometry(1, 1);
  const off = new Float32Array(RAIN_N * 3);
  const seeds = new Float32Array(RAIN_N);
  let seed = 7331;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < RAIN_N; i++) {
    off[i * 3] = rnd(); off[i * 3 + 1] = rnd(); off[i * 3 + 2] = rnd();
    seeds[i] = rnd();
  }
  const ig = new THREE.InstancedBufferGeometry();
  ig.index = g.index;
  ig.setAttribute('position', g.attributes.position);
  ig.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 3));
  ig.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  ig.instanceCount = RAIN_SHOWER;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(112, 92, 112) },
      uEye: { value: new THREE.Vector3() },
      uDir: { value: new THREE.Vector3(0.2, -1, 0.1).normalize() },
      /* ROUND 12 (W4b): 0.055-0.085 m of width is 2.2 px at 20 m and 1.1 px at 40 m through a 70
         degree lens at 720 px. Round 11 ran 0.006-0.008 m (0.34 px at 12 m) and the rain was
         invisible against the field; round 9 ran 0.030 m and it read as chalk at 3 m, which the
         13-23 m near fade and the d * 0.0055 cap both prevent now. */
      /* ROUND 15 (P1): the size is in PIXELS now. uLenPx / uWidePx are the numbers the brief asks
         for (20-60 px long, 1-3 px wide) and uF converts them to metres per frame. */
      uTime: { value: 0 }, uSpeed: { value: 13 },
      uLenPx: { value: 34 }, uWidePx: { value: 2.0 },
      uShear: { value: 0 }, uOpacity: { value: 0.30 },
      uF: { value: 514 },
      uCol: { value: new THREE.Color('#aab4c0') },
    },
    vertexShader: RAIN_VS, fragmentShader: RAIN_FS,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const mesh = new THREE.Mesh(ig, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  /* ROUND 15 (P1, DESIGN 34.3 #4): the contract names the rain group `weather:rain*` so DBG.only and
     blobProbe can find it by substring. 'weather:rain' still contains 'rain', so every old probe
     keeps working. */
  mesh.name = 'weather:rain';
  mesh.visible = false;
  return { mesh, mat, geo: ig };
}

/** ROUND 15 (P1): the ground haze (four soft quads) and the splash rings (one THREE.Points).
 *  The return shape is unchanged - `{ mist, splash }`, each `{ points, mat }` - so the update() code
 *  below needs no new plumbing; `mist.points` is now a Group of four yaw-billboarded cards. */
function makeMistAndSplash() {
  const pr = Math.min(window.devicePixelRatio || 1, 2);
  const mkPts = (n, fill, vs, fs, uni) => {
    const pos = new Float32Array(n * 3);
    const sd = new Float32Array(n);
    for (let i = 0; i < n; i++) { sd[i] = fill(i, n, pos); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 200);
    const m = new THREE.ShaderMaterial({
      uniforms: uni, vertexShader: vs, fragmentShader: fs,
      transparent: true, depthWrite: false, fog: false,
    });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    return { points: p, mat: m };
  };
  /* ---- the haze: four yaw-billboarded cards at 46-94 m, one shared material so a single opacity
     write fades the whole layer. Each card is 96-132 m wide and 22-30 m tall, sunk 8 m into the
     ground so its lower edge is always hidden by the terrain and can never read as a line. */
  const hazeGroup = new THREE.Group();
  hazeGroup.name = 'weather:mist';
  const hgeo = new THREE.PlaneGeometry(1, 1);
  const hmat = new THREE.MeshBasicMaterial({
    map: hazeTexture(), transparent: true, depthWrite: false, fog: false,
    side: THREE.DoubleSide, opacity: 0, color: new THREE.Color('#cdd4dc'),
  });
  const cards = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(hgeo, hmat);
    m.frustumCulled = false;
    m.renderOrder = 18;
    m.name = 'weather:mist' + (i + 1);
    m.visible = false;
    cards.push(m);
    hazeGroup.add(m);
  }
  const mist = { points: hazeGroup, mat: hmat, cards };

  /* ROUND 8 (b119): 48 pooled ground rings, nothing on the roofs. The grid is 7 x 7 cells of 4 m
     wrapped around the camera in the vertex shader, so a ring is always within 14 m of the lens. */
  const GN = 48;
  const splash = mkPts(GN, (i, n, pos) => {
    pos[i * 3] = (i % 7) * 4.0;
    pos[i * 3 + 1] = 0;
    pos[i * 3 + 2] = ((i / 7) | 0) * 4.0;
    return (i * 0.6180339887) % 1;
  }, PIP_VS, PIP_FS, {
    uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(28, 1, 28) },
    /* ROUND 9: the pond's own circle and its surface, and the ground height under the camera, so a
       ring lands on whichever plane it is over. */
    uPond: { value: new THREE.Vector4(POND.x, POND.z, POND.r, POND.water) },
    uGroundY: { value: 0 },
    uTime: { value: 0 }, uPR: { value: pr }, uRate: { value: 1 / 0.35 },
    /* 720 px over a 70 degree vertical fov: 720 / (2 tan 35) = 514 px per metre at 1 m */
    uScale: { value: 514 },
    uCol: { value: new THREE.Color('#dfe6ea') }, uOpacity: { value: 0 },
  });
  splash.points.renderOrder = 17;
  splash.points.name = 'weather:splash';
  splash.points.visible = false;
  return { mist, splash };
}

/* --------------------------------------------------------------- lightning */
function boltTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 512;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 512);
  let seed = 4477;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const draw = (x, y, len, w, depth) => {
    g.beginPath();
    g.moveTo(x, y);
    let cx = x, cy = y;
    const steps = 9;
    for (let i = 0; i < steps; i++) {
      cx += (rnd() - 0.5) * 34;
      cy += len / steps;
      g.lineTo(cx, cy);
      if (depth > 0 && rnd() < 0.3) draw(cx, cy, len * 0.4, w * 0.6, depth - 1);
    }
    g.strokeStyle = 'rgba(226,238,255,0.95)';
    g.lineWidth = w; g.lineJoin = 'round'; g.lineCap = 'round';
    g.stroke();
  };
  g.shadowColor = 'rgba(190,215,255,0.9)'; g.shadowBlur = 18;
  draw(64, 6, 500, 7, 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------------------------------------------------------------- rainbow */
function rainbowGeometry(seg) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const a = t * Math.PI * 2;                   // a full ring: the part below the horizon is
    const cx = Math.cos(a), cy = Math.sin(a);    // hidden by the terrain, which is what a real
    pos.push(cx * 0.86, cy * 0.86, 0, cx, cy, 0);// rainbow does too
    uv.push(t, 0, t, 1);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

const RAINBOW_FS = `
uniform float uOpacity;
varying vec2 vUv;
vec3 ramp( float t ) {
  // inner (t=0) violet -> outer (t=1) red, the way a real primary rainbow runs
  vec3 c = vec3( 0.42, 0.16, 0.62 );
  c = mix( c, vec3( 0.20, 0.35, 0.85 ), smoothstep( 0.0, 0.2, t ) );
  c = mix( c, vec3( 0.20, 0.75, 0.55 ), smoothstep( 0.2, 0.42, t ) );
  c = mix( c, vec3( 0.90, 0.85, 0.25 ), smoothstep( 0.42, 0.62, t ) );
  c = mix( c, vec3( 0.95, 0.55, 0.20 ), smoothstep( 0.62, 0.82, t ) );
  c = mix( c, vec3( 0.90, 0.20, 0.16 ), smoothstep( 0.82, 1.0, t ) );
  return c;
}
void main() {
  float t = vUv.y;
  float band = smoothstep( 0.0, 0.18, t ) * ( 1.0 - smoothstep( 0.82, 1.0, t ) );
  float a = band * uOpacity;
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( ramp( t ), a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RAINBOW_VS = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

/* ----------------------------------------------------------------- clouds
   ROUND 4 (c38, DESIGN 22.2). Round 3 was 40 flattened boxes at 260-520 m and 500-1500 m out, which
   read as grey cardboard slabs parked in the top-left corner of the title, the yard, the fields and
   the night. Now:

     - 70 CLOUDS, each 5-9 overlapping rounded puffs (an icosahedron, flat shaded, so it reads as a
       chunky rounded voxel puff), 1.0-2.2 in x/z and 0.35 in y, spanning 40-90 m at 420-900 m;
     - the whole field rides a group that FOLLOW THE CAMERA and turns with the wind, so a cloud's
       elevation above the camera is FIXED BY CONSTRUCTION. It can never drop under the 26 degree
       floor the brief demands, at any time of day, from any camera, without any per-frame test;
     - alpha 0.55 base, faded to 0 below 12 degrees of elevation and within 150 m of the camera;
     - warm #ffd9a8 undersides at golden hour and sunset, #dfe6ee tops by day, #666c76 in a storm,
       and NEVER brown - the round 3 warm grey went brown the moment the storm greyed the sun;
     - 3 wispy cirrus clusters at ~1200 m at alpha 0.25.

   Cloud SHADOWS are untouched: they live in the terrain and decal shaders (uCS/uCST), not here. */
/* ROUND 5 (c53, brief P1-7). Round 4 shipped 70 clusters of 5-9 puffs = ~490 puffs spread evenly
   over the sky, all one brightness with hard silhouettes, and the orchestrator read them as
   "popcorn / dandruff". Now:
     - 32 CLOUDS grouped into 6 CLUSTERS (5-7 clouds per cluster, clustered around a centre rather
       than scattered on a ring), each cloud 80-180 m across and built of 6-12 overlapping puffs;
     - a FLAT TOP and a ROUNDED BOTTOM: within a cloud the puffs are stacked so the upper surface
       is a plateau and the underside bulges, which is what a cumulus actually is;
     - SOFT EDGES: the fragment shader now fades alpha towards the silhouette (see CLOUD_FS), so no
       puff has a hard outline;
     - two tones per puff driven by the normal's Y (lit top / shaded bottom), kept from round 4. */
/* ROUND 6 (b89): "2 or 3 tiny white blobs in an empty sky ... Build 8 to 14 LARGE LAYERED cumulus
   with a lit top, a shaded bottom and a soft silhouette edge, at 420 to 900 m, never projecting
   below 26 deg elevation. At least 3 must be visible in the default view at the spawn."

   Round 5 had 32 clouds in 6 clusters, each 80-180 m across at 420-900 m. From the spawn (fov 70,
   looking north) a 140 m cloud 700 m out subtends 11 degrees - and with alpha faded by the rim
   term it dissolved into the sky, which is why the orchestrator still saw two blobs. Three fixes:
     - **11 clouds**, each 190-320 m across (a 26 degree silhouette at 700 m), in 4 clusters so
       there is clear sky between them;
     - the rim fade is cut from 0.80 to 0.42, so a cloud keeps a readable silhouette instead of
       evaporating;
     - THREE clusters are placed inside the 200-degree arc the spawn actually looks at (north,
       through west and east), so at least three are in the default view by construction. */
/* ROUND 8: the cluster and puff counts moved down to makeClouds() next to the code that uses them
   (CLOUD_CLUSTERS = 10, CLOUD_PUFF_MIN/MAX = 5/9). The round-6/7 constants that lived here -
   CLOUDS_PER_CLUSTER, CLOUD_STRAGGLERS, CLOUD_MAX_PUFF, CIRRUS_CLUSTERS - are gone with the
   placement they described. */

/* ROUND 13 (F6). The attribute aH is the ONE new per-instance float and it is the whole fix for "a stack of
   identical ellipsoids". Every puff of one cumulus carries the normalised height of its own CENTRE
   inside that cumulus (0 = the flat base, 1 = the top of the highest lobe), so the colour ramp is
   evaluated per CLOUD and not per SPHERE. Round 12 ramped on the puff's own normal, which gave
   every one of the 5-9 ellipsoids its own lit crown and its own dark base - and a stack of five
   lit-over-dark balls is exactly the "vertical stack of 4-8 identical ellipsoids" the orchestrator
   photographed. The normal still contributes 0.20 of the ramp (a puff needs SOME modelling or the
   mass is a cardboard cut-out) but the cloud's own height owns the other 0.80, so a whole row of
   base puffs comes out one value and reads as one slab. */
/* ROUND 15 (P2) - THE METHOD CHANGE. Eight rounds of "the clouds are a stack of ellipsoids with
   visible seams" were each answered by re-arranging the ELLIPSOIDS: fewer of them, bigger, more
   overlap, a shallower feather, a four-step ramp on the puff's own height. Every one of those
   answers fought the medium. A convex solid always has a silhouette edge, and two convex solids that
   touch always draw a crease where their surfaces meet - so no arrangement of them can ever be
   "one mass with a feathered edge". The seam is not a tuning problem, it is the geometry.
   So the cumulus geometry is GONE. Each cloud is now a painted card: one 256x256 cell of an atlas
   holding a cumulus silhouette - a flat base, two or three crowns, a four-step value ladder from a
   lit crown to a warm base and an alpha that falls to exactly zero at the border - drawn ONCE per
   cloud from that cloud's own seed, so no two are alike. The shader never sees a normal, so there is
   no crease to draw and no sphere to see. */
/* ROUND 18 (T1) - THE VERTEX SIDE OF THE NEW CARD. Two new per-instance attributes and one uniform:
     aBias  where this card sits in its OWN CLUSTER's value ladder, 0 at the flat base and 1 at the
            crown. This is what lets 3-6 overlapping quads read as ONE cumulus: every card samples
            the same five-rung ladder at its own height in the mass, so an overlap blends two similar
            values instead of drawing two clouds through each other.
     aJit   this cluster's hue/scale jitter, 0..1, applied as a +-6 percent value/hue nudge so no two
            clusters are the same cream (the brief's per-cluster jitter).
     uStorm a storm grows every card about its own centre, so the same field stacks into a mass that
            fills the top band instead of eight tidy lozenges (row K1's storm clause). */
const CLOUD_VS = `
attribute float aCell;
attribute float aBias;
attribute float aJit;
uniform float uStorm;
varying vec2 vUv;
varying float vCell;
varying float vBias;
varying float vJit;
varying vec3 vW;
void main() {
  vUv = uv;
  vCell = aCell;
  vBias = aBias;
  vJit = aJit;
  /* a storm grows each card more in HEIGHT than in width, so the same field stacks UP into a mass
     that fills the top band instead of spreading out into a row (row K1's storm clause) */
  vec3 p = vec3( position.x * ( 1.0 + uStorm * 0.34 ), position.y * ( 1.0 + uStorm * 0.95 ), position.z );
  vec4 wp = modelMatrix * instanceMatrix * vec4( p, 1.0 );
  vW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/* ROUND 8 (c84, DESIGN 26.3). Three changes from round 7, all measured against the brief:
     1. A **BAKED THREE-STEP VALUE RAMP**. Round 7 mixed one cool colour into one pale colour on
        n.y, so every puff came out between two near-whites and read as an unshaded marshmallow.
        Now there are three steps with their own hexes per phase: the TOP lit with the phase's sun
        hue, the SIDES a mid tone, the BOTTOM shaded towards the sky's cool. The steps are placed by
        smoothstep windows on n.y so a puff has a lit crown, a body and a shaded base - the same
        three-value discipline every other surface in the game follows (DESIGN 24.2).
     2. **THE CIRRUS LAYER IS A SEPARATE MESH** and it is the culprit for the two white "petal"
        quads at the top centre of the frame: round 7's cirrus were icosahedra squashed to 7.5% of
        their width in y at 26-40 degrees of elevation, so from inside the view they projected as
        flat lens shapes. Proved by hiding the last 24 instances of the shared mesh (shots
        farm-063748-72703-01 vs -02): the petals vanish, the cumulus do not move. Round 8 builds the
        cirrus from feathered canvas streaks on its own mesh, at 30-38 degrees, and the whole layer
        can be hidden in one line.
     3. **NO GEOMETRY ABOVE 42 DEGREES OR WITHIN 60 M**: the placement caps the cumulus at 30
        degrees of cluster elevation (a puff's own vertical offset adds at most 3), the cirrus sit at
        30-38, and the fragment fades alpha out above sin(42) = 0.669 and inside 60 m, so even a
        camera that looks straight up cannot catch an edge. */
/* ROUND 18 (T1) - THE CARD SHADER, REWRITTEN. Round 15's cards were the right MEDIUM and the wrong
   PAINT, and the two faults are worth writing down because three rounds of tuning fought the medium
   instead of the paint:
     1. `cloudAtlas()` computed the value as `1 - (v - lo)/(hi - lo)`, i.e. 1 at the FLAT BASE and 0
        at the CROWN - the ladder was upside down inside the texture. Round 9 then "fixed" the
        upside-down ramp by turning the top rung COOL and the base rung WARM (see the round-9 comment
        above), which is why every cloud in the game is a dark tan cap on a cream slab. The value is
        now 0 at the base and 1 at the crown, and the ladder is warm-lit on top.
     2. `CLOUD_RAMP.golden` was four tans (#f8e0b6 / #b19878 / #6b5c46 / #5b4530, hue 28-38) with an
        0.85 warm pull dragging the body further into #c98f52. That IS the tan lozenge. The new
        ladder is near-white warm on the crown, pale cream through the body and a COOL GREY-BLUE
        base, and the pull only touches the top rung.
   The value sampled here is the card's own painted height (t.r) mixed with the card's height in its
   cluster (vBias), so 3-6 overlapping quads share one ladder and read as one mass. Five rungs, each
   transition 0.12-0.16 wide in v, so no scanline jumps (cloudProbe's seamMax) and the ladder spans
   at least five 6-luminance bands (steps).
   uDbg is kept from round 12: 0 the real ladder, 1 uTop, 2 uHigh, 3 uMid, 4 the cell's own value. */
const CLOUD_FS = `
uniform sampler2D uAtlas;
uniform vec3 uTop, uHigh, uMid, uLow, uBase, uHaze, uRim, uWarm;
uniform float uAlpha, uAmb, uRimI, uGrid, uDbg, uWarmI;
varying vec2 vUv;
varying float vCell;
varying float vBias;
varying float vJit;
varying vec3 vW;
void main() {
  /* this card's own 256x256 cell, inset by half a texel so bilinear filtering can never reach the
     next card's cell and bleed its silhouette into this one */
  vec2 cell = vec2( mod( vCell, uGrid ), floor( vCell / uGrid ) );
  vec2 uv = ( cell + clamp( vUv, 0.0025, 0.9975 ) ) / uGrid;
  vec4 t = texture2D( uAtlas, uv );
  float a = t.a * uAlpha;
  if ( a < 0.004 ) discard;
  /* the value in the mass: the card's own top-to-bottom ramp, biased by its slot in the cluster */
  float v = clamp( t.r * 0.44 + vBias * 0.56, 0.0, 1.0 );
  vec3 col = uBase;
  col = mix( col, uLow,  smoothstep( 0.08, 0.24, v ) );
  col = mix( col, uMid,  smoothstep( 0.30, 0.48, v ) );
  col = mix( col, uHigh, smoothstep( 0.54, 0.72, v ) );
  col = mix( col, uTop,  smoothstep( 0.78, 0.96, v ) );
  /* the per-cluster jitter: +-6 percent of value, which is the brief's hue/scale jitter in the only
     channel a painted card can actually move */
  col *= 1.0 + ( vJit - 0.5 ) * 0.12;
  /* golden hour warms the LIT TOPS ONLY, by up to 30 percent of one warm hex - enough to say the sun
     is low without putting a tan family anywhere in the cloud (row K1: no cloud pixel at hue 20-45
     with sat above 0.25) */
  col = mix( col, uWarm, smoothstep( 0.70, 1.00, v ) * uWarmI );
  col = uDbg < 0.5 ? col : uDbg < 1.5 ? uTop : uDbg < 2.5 ? uHigh : uDbg < 3.5 ? uMid : vec3( v );
  col *= uAmb;
  vec3 rel = vW - cameraPosition;
  float d = length( rel );
  vec3 vd = rel / max( d, 0.0001 );
  float el = vd.y;
  /* the elevation rule, moved for round 18: the brief puts the clouds at "never below 8 degrees of
     elevation", so the floor came down from 22 to 5 degrees and the cap from 54 to 58. The placement
     keeps every card corner above 10 degrees anyway; this only catches a camera pitched somewhere
     the placement did not plan for. */
  a *= smoothstep( 0.087, 0.139, el );
  a *= 1.0 - smoothstep( 0.848, 0.910, el );
  a *= smoothstep( 120.0, 320.0, d );
  /* the lit rim, on the silhouette only */
  float aa = t.a;
  col += uRim * uRimI * ( 4.0 * aa * ( 1.0 - aa ) );
  col = mix( col, uHaze, smoothstep( 1100.0, 2600.0, d ) * 0.18 );
  gl_FragColor = vec4( col, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/* The cirrus: one feathered streak texture on a plane, so a wisp has a 6 px soft edge baked into
   its own alpha instead of a polygon silhouette. Drawn once at boot. */
function wispTexture() {
  const w = 256, h = 64;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  let seed = 8812;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  /* a chain of soft horizontal blobs, feathered on every side by construction. ROUND 9 (c95): every
     blob is now kept wholly INSIDE the canvas - round 8 placed a blob at x = 18 with a radius of up
     to 58, so its gradient was clipped by the canvas edge and the wisp carried a hard vertical seam
     on one side, which is exactly how a textured plane reads as "a stray quad". */
  for (let i = 0; i < 26; i++) {
    const rx = 14 + rnd() * 30, ry = 3.5 + rnd() * 6;
    const x = rx + 4 + rnd() * (w - 2 * rx - 8);
    const y = h * 0.5 + (rnd() - 0.5) * (h * 0.5 - ry - 2);
    const gr = g.createRadialGradient(x, y, 0, x, y, rx);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)');
    gr.addColorStop(0.55, 'rgba(255,255,255,0.26)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.save();
    g.translate(x, y); g.scale(1, ry / rx); g.translate(-x, -y);
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, rx, 0, 6.3); g.fill();
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ROUND 18 (T1) - THE PAINTER, REWRITTEN. One 256x256 cell per CARD, packed into a single atlas so
   the whole sky is ONE instanced draw call, and a card is now ONE LOBE, not a whole cumulus: a
   cluster of 3-6 of these overlapping cards IS the cumulus (the brief's method change).
     R = this lobe's own vertical ramp: 0 at the lobe's bottom, 1 at its top, mottled by two low
         frequency sines so the rungs are not ruled lines, and eased 8 percent down towards the rim.
         ROUND 15 wrote `1 - height`, i.e. the ramp upside down; that single inversion is why every
         cloud in the game has been a dark cap on a pale slab for four rounds.
     A = the silhouette: the union of 3-5 squashed sub-lobes, feathered to EXACTLY zero well inside
         the cell border (a 0.34-wide smoothstep on the density field), so a card has no hard edge
         and two overlapping cards blend instead of silhouetting each other. The lumpy union edge is
         what makes the mass read as a cauliflower and not as an airbrushed ellipse.
     G, B unused - every rung's colour comes from the phase ladder in the shader, so the same painted
         cell serves golden hour, noon, night and the storm.
   The cell's y runs UP (row 0 is the BOTTOM of the lobe) because a DataTexture is not flipped and
   PlaneGeometry's uv.y = 0 is the bottom of the quad.
   `scan` comes back for cloudProbe(): the value and alpha along the horizontal row and the vertical
   column through the lobe's centre, which is what `steps` and `seamMax` are measured from. */
const CLOUD_CELL = 256, CLOUD_COLS = 4, CLOUD_CELLS = 16;
function cloudAtlas(seedBase) {
  const S = CLOUD_CELL, rows = Math.ceil(CLOUD_CELLS / CLOUD_COLS);
  const W = S * CLOUD_COLS, H = S * rows;
  const data = new Uint8Array(W * H * 4);
  let s = seedBase >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const scan = [];
  for (let ci = 0; ci < CLOUD_CELLS; ci++) {
    const ox = (ci % CLOUD_COLS) * S, oy = ((ci / CLOUD_COLS) | 0) * S;
    /* ---- the sub-lobes of ONE puff: 4-6 wide squashed ellipses inside one cell, in two rows (a
       base row and a crown row) so the cell's vertical extent is used. Every lobe is kept wholly
       INSIDE the cell with room for the feather: centre x in [0.30, 0.70] with rx <= 0.19 and a
       0.11-cell feather, so the union's outer edge is at worst 0.00..1.00 and never crosses the
       border. ROUND 18 first pass ran rx up to 0.34 at x 0.24, which put the lobes THROUGH the cell
       edge - the feather could not bring them back and every card drew a hard rectangle. */
    const lobes = [];
    const n = 4 + ((rnd() * 3) | 0);
    for (let i = 0; i < n; i++) {
      const t = n > 1 ? i / (n - 1) : 0.5;
      const row = i % 2;                                // 0 base, 1 crown
      const rx = 0.13 + rnd() * 0.06;
      lobes.push({
        x: 0.5 + (t - 0.5) * (0.30 + rnd() * 0.12) + (rnd() - 0.5) * 0.05,
        y: (row ? 0.56 : 0.40) + (rnd() - 0.5) * 0.05,
        rx, ry: rx * (0.52 + rnd() * 0.26),
      });
    }
    /* the lumpy edge: two low-frequency sines warp the signed distance so the union's rim is a
       cauliflower, not an ellipse */
    const w1 = 5.0 + rnd() * 6.0, w2 = rnd() * 6.28, w3 = 8.0 + rnd() * 7.0, w4 = rnd() * 6.28;
    let lo = 9, hi = -9;
    for (const L of lobes) {
      if (L.y - L.ry < lo) lo = L.y - L.ry;
      if (L.y + L.ry > hi) hi = L.y + L.ry;
    }
    const rowVal = new Uint8Array(S), rowA = new Uint8Array(S);
    const colVal = new Uint8Array(S), colA = new Uint8Array(S);
    const midRow = Math.round(((lo + hi) * 0.5) * S);
    const midCol = Math.round((0.5 + (rnd() - 0.5) * 0.14) * S);
    for (let y = 0; y < S; y++) {
      const v = (y + 0.5) / S;                        // 0 at the lobe's bottom, 1 at its crown
      for (let x = 0; x < S; x++) {
        const u = (x + 0.5) / S;
        /* the signed distance to the union's boundary, in cell units (0.06 = 15 px of feather) */
        const warp = 1 + 0.13 * Math.sin(u * w1 + w2) * Math.sin(v * w3 - w4);
        let sd = 9;
        for (let k = 0; k < lobes.length; k++) {
          const L = lobes[k];
          const dx = u - L.x, dy = (v - L.y) * (L.rx / L.ry);
          const d = Math.sqrt(dx * dx + dy * dy) - L.rx;
          if (d < sd) sd = d;
        }
        sd *= warp;
        let al = 0, val = 0;
        if (sd < 0.11) {
          /* a 0.11-cell (28 px) feather that reaches exactly zero outside every sub-lobe. CLAMPED:
             inside the lobe `1 - sd/0.11` runs above 1 and the smoothstep of a value above 1 goes
             NEGATIVE, which threw the whole interior away and left only the rim band drawn - the
             "puffy outline" the first round-18 pass showed. */
          al = 1 - sd / 0.11;
          al = al < 0 ? 0 : al > 1 ? 1 : al;
          al = al * al * (3 - 2 * al);
          /* the value: THIS lobe's own height, mottled, eased down at the rim by 8 percent */
          const mott = 0.05 * Math.sin(u * w1 * 1.7 + w2) + 0.03 * Math.sin(v * w3 * 1.3 - w4);
          val = (v - lo) / Math.max(0.08, hi - lo) + mott;
          val *= 0.92 + 0.08 * Math.min(1, Math.max(0, -sd) / 0.10);
          val = val < 0 ? 0 : val > 1 ? 1 : val;
        }
        const i = ((oy + y) * W + (ox + x)) * 4;
        const o = Math.round(val * 255);
        data[i] = o; data[i + 1] = o; data[i + 2] = o;
        data[i + 3] = Math.round(al * 255);
        if (y === midRow) { rowVal[x] = o; rowA[x] = Math.round(al * 255); }
        if (x === midCol) { colVal[y] = o; colA[y] = Math.round(al * 255); }
      }
    }
    scan.push({ rowY: midRow, colX: midCol, rowVal, rowA, colVal, colA, lobes: lobes.length, lo, hi });
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return { tex, scan, W, H };
}

/* The placement history, kept because every round re-derived it and got it wrong in a new way:
   round 7 derived the horizontal distance from the ALTITUDE and every cumulus ended up above the
   top of the frame; round 8 put a cluster every 10 degrees of azimuth and the sky became a sprinkle
   of dough blobs; round 9 merged them into 12 big clusters; round 12 cut it to nine; round 14
   overlapped the puffs until the seams went and the creases came back. Round 15 stops arranging
   solids altogether - see makeClouds() below. */
/* ROUND 9 (c95, PCS P9): "fewer and bigger clusters with real gaps of sky between them". Round 8
   ran 36 clusters of 5-9 puffs of 18-40 m scattered over a 46-90 m span at 380-700 m - which put a
   cluster every 10 degrees of azimuth, i.e. an even sprinkle of dough blobs across the whole sky,
   the exact complaint. Now: 12 clusters, each 7-11 puffs of 22-46 m merged inside a 150-250 m span,
   at 430-780 m. A cluster subtends 12-28 degrees, so a 100 degree frame carries three or four of
   them with 20-40 degrees of open sky between - and each cluster is one shape with a flat top and a
   rounded base instead of a bag of separate balls. */
/* ROUND 18 (T1): SIX clusters of FOUR TO SIX cards - the brief's "4-7 clusters with real gaps" and
   "3-6 overlapping soft-edged quads" - replacing round 15's eight single cards. */
const CLOUD_CLUSTERS = 7;
const CLOUD_CARDS_MIN = 5, CLOUD_CARDS_MAX = 6;

/* ROUND 12: two scratch objects for `cloudProbe()` and for the cluster metadata. Module level so
   neither the boot nor a probe allocates. */
const _cm4 = new THREE.Matrix4();
const _cv3 = new THREE.Vector3();
const _cvc = new THREE.Vector3();
/* ROUND 15 (P2): scratch for the per-frame card billboarding and for cloudProbe()'s corners. */
const _qInv = new THREE.Quaternion(), _qTmp = new THREE.Quaternion();
const _vs3 = new THREE.Vector3(1, 1, 1);
const _viewRight = new THREE.Vector3(1, 0, 0), _viewUp = new THREE.Vector3(0, 1, 0);
/** the camera `cloudProbe()` projects with. worldcore hands it over at init (setCamera). */
let _probeCam = null;

/* ROUND 18 (T1) - THE CLOUD FIELD. Six clusters of four to six camera-facing cards at 420-880 m,
   each card one painted lobe (see cloudAtlas) and each cluster one cumulus. The cards are
   billboarded every frame by cancelling the group's wind yaw and copying the camera's quaternion -
   thirty-odd quaternion writes, no allocation - so a card can never be seen edge-on, and the whole
   field rides a group that follows the camera so no placement ever has to be re-checked.
   The elevation rule is the brief's: never below 8 degrees. The placement targets 12-28 degrees at
   the cluster's foot and every card's own bottom corner lands above 10 (cloudProbe reports `el`,
   the lowest corner of the cluster, so the rule is measured and not assumed). */
function makeClouds() {
  const atlas = cloudAtlas(20260115);
  const uni = {
    uAtlas: { value: atlas.tex },
    /* the five rungs of the ladder, written every frame from CRAMP by update(). ROUND 18 (T1): the
       defaults below are the new NOON ladder - near-white warm crown, pale cream body, cool grey-blue
       base. Round 15's defaults were four tans and they were on screen for every frame before the
       first update() ran. */
    uTop: { value: new THREE.Color('#fdf6e6') },
    uHigh: { value: new THREE.Color('#f0e9da') },
    uMid: { value: new THREE.Color('#d5d4cf') },
    uLow: { value: new THREE.Color('#b3bdcb') },
    uBase: { value: new THREE.Color('#8b98ab') },
    uHaze: { value: new THREE.Color('#f2d2a0') },
    uRim: { value: new THREE.Color('#eaf2fb') },
    uWarm: { value: new THREE.Color('#ffe9c4') },
    uWarmI: { value: 0 },
    uAlpha: { value: 0.93 }, uAmb: { value: 1 }, uRimI: { value: 0.035 },
    uGrid: { value: CLOUD_COLS }, uDbg: { value: 0 }, uStorm: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni, vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS,
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
  });
  const geo = new THREE.PlaneGeometry(1, 1);

  let seed = 90210;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const dummy = new THREE.Object3D();

  /* ROUND 18 (T1) - THE FIELD IS NOW CLUSTERS OF OVERLAPPING QUADS.
     CLOUD_CLUSTERS clusters x CLOUD_CARDS cards = up to 36 instances. Every cluster is 4-7 clusters
     of 3-6 cards (the brief), 400-900 m out, its lowest corner above 10 degrees of elevation, and
     its cards overlap by 30-60 percent so the union reads as ONE cumulus with a lit top and a cool
     shaded base. Within a cluster the cards are stacked base -> crown and written into the instance
     buffer in that order, so the crown is drawn LAST and its lit value is the one that shows
     through the overlaps.
     Per-cluster jitter: the whole cluster gets one `jit` (the hue/value nudge) and one scale, so no
     two clusters are the same cream and no cluster is a circle (the width stretch is 1.15-1.75). */
  const cards = [];
  for (let c = 0; c < CLOUD_CLUSTERS; c++) {
    const az = (c / CLOUD_CLUSTERS) * Math.PI * 2 + 0.42 + (rnd() - 0.5) * 0.34;
    const D = 420 + rnd() * 460;                            // 420-880 m, the brief's band
    const n = CLOUD_CARDS_MIN + ((rnd() * (CLOUD_CARDS_MAX - CLOUD_CARDS_MIN + 1)) | 0);
    const jit = rnd();
    /* ROUND 18: the cluster's size is a FRACTION OF ITS DISTANCE, so every cluster subtends the
       same 15-26 degrees however far it sits. Round 15's fixed 280-520 m at 700-1200 m was the same
       idea; my first round-18 pass fixed the metres and let the near clusters fill half the sky. */
    const spanW = D * (0.26 + rnd() * 0.14);                // the mass, 18-28 degrees across
    const spanH = spanW * (0.34 + rnd() * 0.14);
    const elBase = 16 + rnd() * 14;                         // 16-30 degrees at the cluster's foot
    const cellBase = (c * 5) % CLOUD_CELLS;                 // spread the atlas cells around
    for (let s = 0; s < n; s++) {
      const u = n > 1 ? s / (n - 1) : 0.5;                  // 0 at the base, 1 at the crown
      /* ROUND 18: the cards are 55-80 percent of the mass's width and 22-32 percent of it tall, and
         they are spread over only 56 percent of the width and 78 percent of the height - so they
         overlap by 40-60 percent and the union is ONE mass. My first pass spread them over the whole
         span with cards half that size, which read as a row of popcorn. */
      const w = spanW * (0.55 + rnd() * 0.25) * (1.02 - 0.16 * u);
      const h = spanW * (0.22 + rnd() * 0.10);
      const dx = (u - 0.5) * spanW * 0.56 + (rnd() - 0.5) * spanW * 0.08;
      const dy = u * spanH * 0.78 + (rnd() - 0.5) * spanH * 0.10;
      const dh = D * Math.cos(elBase * Math.PI / 180);
      /* elevation per card: this card's BOTTOM edge sits at the cluster's foot plus its own rise,
         so no corner of any card can fall below elBase (16-30 degrees) and the brief's 8 degree
         floor is never approached. */
      const el = elBase + Math.atan2(dy, dh) * 180 / Math.PI;
      const alt = dh * Math.tan(el * Math.PI / 180) + h * 0.5;
      const cell = (cellBase + s) % CLOUD_CELLS;
      dummy.position.set(Math.cos(az) * dh + dx * Math.sin(az), alt, Math.sin(az) * dh - dx * Math.cos(az));
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(w, h, 1);
      dummy.updateMatrix();
      const idx = cards.length;
      cards.push({
        cluster: c, cell, idx, bias: clamp(0.08 + 0.92 * (dy / Math.max(1, spanH * 0.78)), 0, 1), jit,
        w, h, d: Math.round(dh), el: +el.toFixed(1),
        x: dummy.position.x, y: alt, z: dummy.position.z,
      });
    }
  }
  const CLOUD_N = cards.length;
  const cells = new Float32Array(CLOUD_N);
  const bias = new Float32Array(CLOUD_N);
  const jit = new Float32Array(CLOUD_N);
  for (let i = 0; i < CLOUD_N; i++) {
    cells[i] = cards[i].cell; bias[i] = cards[i].bias; jit[i] = cards[i].jit;
  }
  geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 1));
  geo.setAttribute('aBias', new THREE.InstancedBufferAttribute(bias, 1));
  geo.setAttribute('aJit', new THREE.InstancedBufferAttribute(jit, 1));
  const mesh = new THREE.InstancedMesh(geo, mat, CLOUD_N);
  mesh.frustumCulled = false;
  /* ROUND 15 (P2): named `cumulus` so DBG.only("cumulus") and World.ablate(4) can ablate and
     measure the clouds. Round 18 proved that name is the culprit for the tan lozenges. */
  mesh.name = 'cumulus';
  mesh.renderOrder = -800;
  for (let i = 0; i < CLOUD_N; i++) mesh.setMatrixAt(i, dummy.matrix);
  /* the matrices were overwritten in the loop above; write each card's own matrix in order */
  for (let i = 0; i < CLOUD_N; i++) {
    const c = cards[i];
    dummy.position.set(c.x, c.y, c.z);
    dummy.scale.set(c.w, c.h, 1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  const cumulus = CLOUD_N;
  mesh.count = cumulus;
  mesh.instanceMatrix.needsUpdate = true;

  /* one entry per CLUSTER for cloudProbe(): the union of its cards, their cells and their biases,
     so the probe can project every card and measure the mass instead of one card */
  const cmeta = [];
  for (let c = 0; c < CLOUD_CLUSTERS; c++) {
    const mine = cards.filter((k) => k.cluster === c);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, d = 0, el = 90;
    for (const k of mine) {
      x0 = Math.min(x0, k.x - k.w * 0.5); x1 = Math.max(x1, k.x + k.w * 0.5);
      y0 = Math.min(y0, k.y - k.h * 0.5); y1 = Math.max(y1, k.y + k.h * 0.5);
      d = Math.max(d, k.d); el = Math.min(el, k.el);
    }
    cmeta.push({
      card: mine[0].idx, cells: mine.map((k) => ({ card: k.idx, cell: k.cell, bias: k.bias })),
      n: mine.length, d, x: (x0 + x1) * 0.5, y: (y0 + y1) * 0.5, z: 0,
      w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0), el: +el.toFixed(1),
    });
  }

  /* ---- the cirrus: 5 feathered streaks on their OWN mesh at 30-38 degrees, 1500-2200 m out.
     Round 7's cirrus were squashed icosahedra in the cumulus mesh and they are the two white
     "petal" quads at the top centre of the frame (proved by hiding them, see the report). A textured
     plane has a feathered edge by construction and can never project as a lens. */
  const cgeo = new THREE.PlaneGeometry(1, 1);
  /* MeshBasicMaterial.opacity and .color are plain properties, not uniforms: update() writes the
     material itself, so the factory hands the material out instead of a fake uniform bag. */
  const cmat = new THREE.MeshBasicMaterial({
    map: wispTexture(), transparent: true, depthWrite: false, fog: false,
    side: THREE.DoubleSide, color: new THREE.Color('#f4eee2'), opacity: 0.22,
  });
  const cmesh = new THREE.InstancedMesh(cgeo, cmat, 5);
  cmesh.frustumCulled = false;
  cmesh.name = 'weather:cirrus';
  cmesh.renderOrder = -810;
  for (let c = 0; c < 5; c++) {
    const az = rnd() * Math.PI * 2;
    const D = 1500 + rnd() * 700;
    const el = (30 + rnd() * 8) * Math.PI / 180;          // 30-38 degrees, under the 42 cap
    const alt = D * Math.sin(el), horiz = D * Math.cos(el);
    const len = 260 + rnd() * 200;
    dummy.position.set(Math.cos(az) * horiz, alt, Math.sin(az) * horiz);
    dummy.rotation.set(0, Math.PI / 2 - az, 0);           // the streak runs across the view
    dummy.scale.set(len, 46 + rnd() * 30, 1);
    dummy.updateMatrix();
    cmesh.setMatrixAt(c, dummy.matrix);
  }
  cmesh.instanceMatrix.needsUpdate = true;

  // the group is what follows the camera; the instance matrices are camera-relative and never move
  const group = new THREE.Group();
  group.name = 'cloudField';
  group.add(mesh, cmesh);
  return { group, mesh, uni, cumulus, cards, cirrusMesh: cmesh, cirrusMat: cmat, meta: cmeta, scan: atlas.scan };
}

/* ROUND 7 (b117, PROMPT 3 and 8): "wispy clouds lit warm from below" and a postcard sky. A cumulus
   has a LIT TOP and a SHADED BASE, and the base is not white - it is the colour of the sky it is
   backed by, so at golden hour it is a cool grey-violet and the top is warm white. Round 6 had the
   base as #c9d4e0, a pale blue, which is why the clouds read as flat white blobs. */
/* ROUND 8 (c84, DESIGN 26.3): the three-step ramp's hexes, per phase, verbatim from the brief.
   top = lit with the phase's sun hue, side = the mid tone, cool = shaded towards the sky's cool.
   Night is dark enough that a night cloud box reads lum <= 40 (round 7's brown slabs measured
   60-80): the night set is three values around lum 20-35 and uAmb drops to 0.22 with it. */
/* ROUND 9 (c95, PCS P9/P10): THE RAMP WAS UPSIDE DOWN. Round 8 ran a warm TOP and a cool BASE,
   because that is what a cumulus looks like at noon under a blue sky. At golden hour the sun is at
   11 degrees, so it rakes the SIDES and the UNDERSIDE of a cloud and the top faces the blue dome -
   which is exactly what PCS P9 asks for: "warm-lit underside (hue 25-45), cool top (hue 200-230)".
   Round 8's golden set was top #ffe9c4 (hue 40) over cool #8f9ab8 (hue 222), i.e. the right two
   hues in the wrong order, and the noon set was cool top over cool base, which is the "pale
   blue-white dough blob" the orchestrator photographed.
     golden  base #b98552 hue 30   side #c9a173 hue 33   top #8fb0d2 hue 210
     noon    base #c0a681 hue 35   side #c6d2de hue 209  top #dbe8f5 hue 209
     night   base #3b4562 hue 220  side #455070 hue 220  top #566286 hue 220
     storm   base #6d7480 hue 214  side #7b838e hue 212  top #8b939d hue 210
   The night set is lifted out of round 8's #1a1f2e - with uAmb at 0.22 that rendered at lum 8-11 in
   a cloud box, under the lumMinPx 12 PCS P10 sets, and read as an ink blot. */
/* ROUND 12 (W5). THE THREE HEXES ARE NOW A VALUE RAMP, NOT THREE HUES.
   Round 11 ran top #8ab2ce / side #c9a173 / cool #b98552, which measured (tight box on one cumulus,
   golden, 108 x 64 px): top strip lum 195.3 hue 211, base strip lum 190.9 hue 35. The hue separated
   by 176 degrees and the VALUE separated by 4.4 units - which is why every cloud, at every phase,
   read as one flat smudge however the normals fell. Each hex below is the LINEAR value that lands on
   the stated DISPLAY luminance through core's pipeline (the transfer function sky.js documents:
   linear 0.15 -> 120, 0.30 -> 170, 0.50 -> 201, 0.80 -> 221), and uAmb is 1.0 by day so the ramp is
   the ramp:

     phase   top (lit crown)     side (body)        cool (shaded base)
     golden  #f9e6c5  ~222       #b59e81  ~183      #6a6a81  ~125  hue 240, cool violet-grey
     noon    #ecf2f9  ~229       #9eaab8  ~187      #5d697c  ~121  hue 217
     night   #2b3550  ~34        #222a42  ~28       #1a2133  ~22  hue 218-222, W5 wants 14-45
     storm   #8b929c  ~190       #6b7280  ~150      #4a505c  ~110

   The night column is the one that has to stay UNDER the night sky (W5: "never brighter than the
   sky around it"), so it is three dark blues with uAmb at 0.90 instead of 1.0. */
/* ROUND 18 (T1) - THE LADDER, AND THE TAN IS GONE.
   Every hex below is a DISPLAY sRGB value the rung is meant to land on, and the four rungs per phase
   are a value ladder as well as a hue ladder. Measured target through core's pipeline (the transfer
   function sky.js documents: linear 0.15 -> display 120, 0.30 -> 170, 0.50 -> 201, 0.80 -> 221):

     phase   base (shaded)  low        mid (body)    high       top (lit crown)
     golden  ~150 cool      ~172       ~198 cream    ~216       ~232 warm white
     noon    ~152 cool      ~174       ~200 cream    ~217       ~233 warm white
     night   ~18            ~22        ~27           ~33        ~40   (row K1: lum 14-45, hue 200-250)
     storm   ~95 slate      ~118       ~142          ~163       ~182  (a slate underbelly)

   WHY THE OLD TABLE WAS THE TAN LOZENGE. Round 14 ran golden as #f8e0b6 / #b19878 / #6b5c46 /
   #5b4530 - hue 28-38 on FOUR rungs - and then `WARM_PULL` dragged the body 0.85*0.62 towards
   #c98f52 (hue 28). Combined with the atlas's inverted value (round 15's `1 - height`) the screen
   showed a DARK TAN CAP over a CREAM SLAB: the tan lozenge in every frame of rounds 15-17. The fix
   is both halves - the value now runs base -> crown, and the ladder runs warm-white on top through
   pale cream to a COOL GREY-BLUE base, with the warm only mixed into the top rung (uWarm, 0.35 at
   golden hour), which keeps every cloud pixel out of "hue 20-45 with sat above 0.25". */
const CLOUD_RAMP = {
  golden: { top: new THREE.Color('#fdf4e2'), side: new THREE.Color('#f1e8d6'), cool: new THREE.Color('#d0d2d0'), low: new THREE.Color('#aeb9c9') },
  noon:   { top: new THREE.Color('#fdf8ee'), side: new THREE.Color('#f2eee2'), cool: new THREE.Color('#d6d6d2'), low: new THREE.Color('#b4bfcd') },
  night:  { top: new THREE.Color('#262f4a'), side: new THREE.Color('#1e2740'), cool: new THREE.Color('#182034'), low: new THREE.Color('#131a2b') },
  storm:  { top: new THREE.Color('#9aa2ad'), side: new THREE.Color('#868e9a'), cool: new THREE.Color('#6f7783'), low: new THREE.Color('#565d69') },
};
/* ROUND 9: the lit rim - a cool moonlit / skylit edge added on the silhouette only. At night it is
   the only thing that keeps a cloud from being a hole in the stars; by day it is a faint cool line
   that separates a cloud from the sky behind it. ROUND 18: the intensity came down with the new
   ladder because a near-white body no longer needs a bright rim to be seen. */
const CLOUD_RIM = {
  golden: new THREE.Color('#cfe0f2'), noon: new THREE.Color('#eaf2fb'),
  night: new THREE.Color('#66759b'), storm: new THREE.Color('#8b939d'),
};
const _ct = new THREE.Color(), _cs = new THREE.Color(), _cc = new THREE.Color(), _cr = new THREE.Color();
const _cl = new THREE.Color();
/* ROUND 18 (T1): THE WARM PULL IS DEAD. Round 13 ran it at 0.85 and it dragged the mid and base
   rungs into #c98f52, i.e. into the tan family the brief now forbids. Warmth at golden hour is
   applied to the LIT TOPS ONLY, through uWarm / uWarmI in the shader (0.35 max), which is both what
   a low sun does and the only place a warm hue is allowed. */
const WARM_PULL = { golden: 0, noon: 0, night: 0, storm: 0 };
const WARM_TOP = { golden: 0.35, noon: 0.12, night: 0, storm: 0 };
/* ROUND 16 (T4): the white the lightning lifts the cloud ladder and the dome towards */
const FLASH_WHITE = new THREE.Color('#eef3ff');
/** the scratch the blend writes into; copied into the four uniforms by update() */
const CRAMP = { top: new THREE.Color(), side: new THREE.Color(), cool: new THREE.Color(), low: new THREE.Color(), rim: new THREE.Color() };

/* ROUND 15 (P2): the two helpers `cloudProbe()` needs for its new keys.
   CRAMP_LUM is the same five rungs as uniforms uBase/uLow/uMid/uHigh/uTop, as display luminances,
   refreshed with CRAMP every frame. `rampLum` is the JS mirror of the shader's four smoothstep
   mixes, so the probe measures the cloud the way the screen will draw it.
   `scanMetrics` walks the painted cell's two scanlines:
     steps   the number of distinct 6-luminance bands along the VERTICAL scanline (top to base)
     seamMax the largest per-pixel luminance jump along the HORIZONTAL scanline through the centre
   Only pixels inside the cloud count (alpha over half), so a scanline that runs off the edge of the
   mass does not report the empty sky as a seam. */
const CRAMP_LUM = { base: 0, low: 0, mid: 0, high: 0, top: 0 };
/* ROUND 18: the rungs as DISPLAY luminances (0-255), not linear ones. THREE.Color holds linear
   values, and counting 6-unit bands over a linear luminance measures the ladder in the wrong space;
   sRGB-encoding first is what the screen does. */
const enc = (u) => (u <= 0.0031308 ? u * 12.92 : 1.055 * Math.pow(u, 1 / 2.4) - 0.055);
function lumOf(c) {
  return (0.2126 * enc(Math.min(1, c.r)) + 0.7152 * enc(Math.min(1, c.g))
    + 0.0722 * enc(Math.min(1, c.b))) * 255;
}
function refreshCrampLum() {
  CRAMP_LUM.base = lumOf(CRAMP.low) * 0.87;            // uBase is CRAMP.low x 0.72 in LINEAR
  CRAMP_LUM.low = lumOf(CRAMP.low);
  CRAMP_LUM.mid = lumOf(CRAMP.cool);
  CRAMP_LUM.high = lumOf(CRAMP.side);
  CRAMP_LUM.top = lumOf(CRAMP.top);
}
function ss(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
/* the JS mirror of the shader's four smoothstep mixes, ROUND 18: same windows as CLOUD_FS */
function rampLum(v, L) {
  let l = L.base;
  l += (L.low - l) * ss(0.08, 0.24, v);
  l += (L.mid - l) * ss(0.30, 0.48, v);
  l += (L.high - l) * ss(0.54, 0.72, v);
  l += (L.top - l) * ss(0.78, 0.96, v);
  return l;
}
const _scanSeen = new Uint8Array(256);
/* ROUND 18: `scanMetrics` walks a CLUSTER, not one cell. A cluster is 3-6 cards whose biases span
   0.10-1.00, so the value the screen shows is `cellValue * 0.44 + bias * 0.56` - the same formula
   CLOUD_FS uses - and `steps` has to be counted over the union of the cluster's cards or the probe
   would report one card's four rungs instead of the mass's five. `seamMax` stays a horizontal
   scanline through the crown card's own centre row, which is the row that would show a seam. */
function scanMetrics(cells, L) {
  _scanSeen.fill(0);
  for (let ci = 0; ci < cells.length; ci++) {
    const sc = cells[ci], bias = cells[ci].bias;
    for (let y = 0; y < 256; y++) {
      if (sc.colA[y] < 128) continue;
      const v = clamp((sc.colVal[y] / 255) * 0.44 + bias * 0.56, 0, 1);
      const l = rampLum(v, L);                 // already a DISPLAY luminance, 0-255
      _scanSeen[Math.min(42, (l / 6) | 0)] = 1;
    }
  }
  let steps = 0;
  for (let i = 0; i < 43; i++) steps += _scanSeen[i];
  // ---- seamMax: the largest per-pixel jump along the horizontal scanline of the CROWN card
  const top = cells[cells.length - 1];
  let seamMax = 0, prev = -1;
  for (let x = 0; x < 256; x++) {
    if (top.rowA[x] < 128) { prev = -1; continue; }
    const v = clamp((top.rowVal[x] / 255) * 0.44 + top.bias * 0.56, 0, 1);
    const l = rampLum(v, L);
    if (prev >= 0) { const d = Math.abs(l - prev); if (d > seamMax) seamMax = d; }
    prev = l;
  }
  return { steps, seamMax: +seamMax.toFixed(2) };
}
/** blend the four ramp colours for the current hour and weather into `out` */
function cloudRampFor(daylightK, warm, stormK, out) {
  const g = CLOUD_RAMP.golden, n = CLOUD_RAMP.noon, nt = CLOUD_RAMP.night, st = CLOUD_RAMP.storm;
  _ct.copy(n.top).lerp(g.top, warm).lerp(nt.top, 1 - daylightK).lerp(st.top, stormK);
  _cs.copy(n.side).lerp(g.side, warm).lerp(nt.side, 1 - daylightK).lerp(st.side, stormK);
  _cc.copy(n.cool).lerp(g.cool, warm).lerp(nt.cool, 1 - daylightK).lerp(st.cool, stormK);
  _cl.copy(n.low).lerp(g.low, warm).lerp(nt.low, 1 - daylightK).lerp(st.low, stormK);
  _cr.copy(CLOUD_RIM.noon).lerp(CLOUD_RIM.golden, warm).lerp(CLOUD_RIM.night, 1 - daylightK)
    .lerp(CLOUD_RIM.storm, stormK);
  /* ROUND 18: no warm pull on the body any more. The lit tops keep a little warmth through
     WARM_TOP, which update() writes into uWarmI; nothing below the crown rung moves hue. */
  out.top.copy(_ct); out.side.copy(_cs); out.cool.copy(_cc); out.low.copy(_cl); out.rim.copy(_cr);
}

/* -------------------------------------------------------------- factory */
export function createWeather(S, emit, audio) {
  const wind = S.wind || (S.wind = { x: 0.8, z: 0.35, strength: 0.55, gust: 0 });
  const state = S.weather || (S.weather = { kind: 'clear', intensity: 0, next: 90 });

  const group = new THREE.Group();
  group.name = 'weather';

  const rain = makeRain();
  group.add(rain.mesh);
  const wetFx = makeMistAndSplash();
  group.add(wetFx.mist.points, wetFx.splash.points);

  // ---- lightning: one additive quad that is only visible for 0.12 s
  const boltMat = new THREE.MeshBasicMaterial({
    map: boltTexture(), transparent: true, depthWrite: false, fog: false,
    blending: THREE.AdditiveBlending, opacity: 0,
  });
  const bolt = new THREE.Mesh(new THREE.PlaneGeometry(46, 190), boltMat);
  bolt.frustumCulled = false;
  bolt.visible = false;
  bolt.renderOrder = 21;
  bolt.name = 'bolt';
  group.add(bolt);

  // ---- rainbow
  const rbMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 } },
    vertexShader: RAINBOW_VS, fragmentShader: RAINBOW_FS,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, fog: false,
  });
  const rainbow = new THREE.Mesh(rainbowGeometry(72), rbMat);
  rainbow.frustumCulled = false;
  rainbow.visible = false;
  rainbow.renderOrder = 19;
  rainbow.name = 'rainbow';
  group.add(rainbow);

  // ---- clouds
  const clouds = makeClouds();
  group.add(clouds.group);

  /* ------------------------------------------------------------- state */
  let gustTimer = 6 + Math.random() * 8;
  let gustT = -1, gustDur = 0;
  let emitTimer = 0;
  let dirAngle = 0.4;
  const windMsg = { x: 0.8, z: 0.35, strength: 0.55, gust: 0 };
  const skyEnv = { rain: 0, cloud: 0 };
  let rainT = 0;                 // the rain shader's own clock
  let wet = 0;                   // 0..1, drives the ground and the fog
  let cloudAmt = 0;              // 0..1, drives the sky and the cloud shadow
  let cloudScroll = 0;
  let flash = 0;                 // 0..1, the lightning boost handed to light.js
  let flashT = -1;
  let nextBolt = 8 + Math.random() * 10;
  let thunderIn = -1;
  /* ROUND 19 (W2): where the last bolt struck and how far away it was, so the thunder can be
     delayed and panned instead of arriving instantly down the middle (see the bolt block). */
  const boltAt = { x: 0, z: 0 };
  let boltDist = -1;
  let cloudDrift = 0;            // the cloud field's yaw, advanced by the wind (c38)
  /* ROUND 13 (F7): the persistent ablation overrides `api.ablate(code)` writes. update() ANDs them
     into every visibility test below, so a hidden layer stays hidden across frames. */
  const fxHide = { mist: false, splash: false, rain: false, clouds: false, cirrus: false };
  let rbT = -1;                  // rainbow countdown
  let rainbowOn = false;
  let wasShower = false;

  function pickWeather() {
    const r = Math.random();
    if (r < 0.58) return ['clear', 0];
    if (r < 0.84) return ['cloud', 0.25 + Math.random() * 0.35];
    if (r < 0.95) return ['rain', 0.35 + Math.random() * 0.45];
    return ['storm', 0.7 + Math.random() * 0.3];
  }

  const api = {
    group, wind, state,
    /* ROUND 9: the sky's horizon colour as of the last frame, reused by the rain's streak colour.
       A plain Color, never reallocated, so update() can read it without allocating. */
    hazeCol: new THREE.Color('#f3d9a6'),
    get wet() { return wet; },
    get cloudShadow() { return cloudAmt; },
    get scroll() { return cloudScroll; },
    /* ROUND 16 (T4): the weather's kind and intensity, for the ground's storm hold */
    get kindNow() { return state.kind; },
    get intensityNow() { return state.intensity || 0; },
    /* ROUND 16 (T4): force the next bolt NOW, so a lightning frame can be photographed instead
       of waited for. Console-only; the storm's own 6-18 s cadence is unchanged. */
    forceBolt() { nextBolt = 0.01; return true; },
    get flash() { return flash; },
    get skyEnv() { return skyEnv; },
    /* ROUND 11 (A9, DESIGN 29.5): "land adds its rain count to World.stats()" - core's
       DBG.rainInfo() passes through to World.stats(), which reads this. The streak buffer holds
       16 000 and instanceCount is what is drawn this frame: 0 in clear, 8 000 in a shower,
       16 000 in a storm. */
    get drops() { return rain.mesh.visible ? rain.geo.instanceCount : 0; },
    get rainbow() { return rainbowOn; },
    /* ROUND 12 (W5): the cloud material's uniforms and a screen-space probe for the cumulus, both
       for the report's ablation. `cloudUni.uDbg` 0/1/2/3 = the real ramp / uTop / uSide / uCool.
       `cloudProbe()` -> [{x, y, w, h, cx, cy, d, n, i0}] per cumulus, nearest the frame centre
       first, where x/y/w/h is the TIGHT screen bounding box of that cumulus's own puffs - so
       `DBG.box(c.x, c.y, c.w, c.h)` measures the cloud and nothing else. Reachable as
       `World.cloudProbe()` / `DBG.world.cloudProbe()`; it allocates, so it is a console probe. */
    get cloudUni() { return clouds.uni; },
    /* ROUND 15 (P2). `cloudProbe()` now answers the two keys row P2 asks for as well as the old
       screen box:
         minEl    the LOWEST elevation, in degrees, of any corner of any card of this cloud above the
                  camera. Round 4's rule is 26; the placement builds it in and this proves it.
         steps    how many distinct 6-luminance bands the cloud's own value ladder spans, top to
                  base, measured off the painted cell through the CURRENT phase ramp. Target >= 4.
         seamMax  the largest per-pixel luminance jump along the horizontal scanline through the
                  mass centre - the number that catches "a stack of lozenges with visible seams".
                  Target <= 10.
       steps and seamMax are read off the PAINTED CELL, not off the frame, because that is where the
       structure is decided: the grade and the fog can only soften it, and a probe that measured the
       frame would report whatever the sky behind happens to do. The JS mirror of the shader ladder
       is `rampLum` below - if the two ever disagree, the shader is the one that is on screen. */
    cloudProbe() {
      const cam = _probeCam;
      if (!cam) return null;
      const g = clouds.group, mesh = clouds.mesh;
      g.updateMatrixWorld();
      const out = [];
      const px = (window.innerWidth || 1280), py = (window.innerHeight || 720);
      const L = CRAMP_LUM;
      for (let ci = 0; ci < clouds.meta.length; ci++) {
        const c = clouds.meta[ci];
        /* ROUND 18: a cluster is 3-6 cards, so the box is the UNION of every card's four projected
           corners and the elevation is the lowest corner of the whole mass. */
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, minEl = 90, dz = 0, ok = 0, nc = 0;
        for (let ki = 0; ki < c.cells.length; ki++) {
          const card = c.cells[ki].card;
          const meta = clouds.cards[card];
          mesh.getMatrixAt(card, _cm4);
          _cm4.premultiply(g.matrixWorld);
          const e = _cm4.elements;
          const rx = _viewRight.x * meta.w * 0.5, ry = _viewRight.y * meta.w * 0.5, rz = _viewRight.z * meta.w * 0.5;
          const ux = _viewUp.x * meta.h * 0.5, uy = _viewUp.y * meta.h * 0.5, uz = _viewUp.z * meta.h * 0.5;
          const cxw = e[12], cyw = e[13], czw = e[14];
          for (let k = 0; k < 4; k++) {
            const sx = (k & 1) ? 1 : -1, sy = (k & 2) ? 1 : -1;
            _cv3.set(cxw + rx * sx + ux * sy, cyw + ry * sx + uy * sy, czw + rz * sx + uz * sy);
            const dist = _cv3.distanceTo(cam.position);
            dz += dist; nc++;
            const el = Math.asin(clamp((cyw + ry * sx + uy * sy - cam.position.y)
              / Math.max(1, dist), -1, 1)) * 180 / Math.PI;
            if (el < minEl) minEl = el;
            _cv3.project(cam);
            if (_cv3.z > 1) continue;
            const qx = (_cv3.x * 0.5 + 0.5) * px, qy = (-_cv3.y * 0.5 + 0.5) * py;
            if (qx < x0) x0 = qx; if (qx > x1) x1 = qx;
            if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
            ok++;
          }
        }
        if (!ok || x1 < 0 || x0 > px || y1 < 0 || y0 > py) continue;
        /* the cluster's own cells, each with its bias, walked by scanMetrics */
        const cells = [];
        for (const k of c.cells) {
          const sc = clouds.scan[k.cell];
          cells.push({ colVal: sc.colVal, colA: sc.colA, rowVal: sc.rowVal, rowA: sc.rowA, bias: k.bias });
        }
        const m = scanMetrics(cells, L);
        out.push({
          x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0),
          cx: Math.round((x0 + x1) * 0.5), cy: Math.round((y0 + y1) * 0.5),
          d: Math.round(dz / Math.max(1, nc)), n: c.n, i0: c.card, cell: c.cells[0].cell,
          minEl: +minEl.toFixed(1), steps: m.steps, seamMax: m.seamMax,
        });
      }
      out.sort((a, b) => (Math.abs(a.cx - px * 0.5) + Math.abs(a.cy - py * 0.5))
        - (Math.abs(b.cx - px * 0.5) + Math.abs(b.cy - py * 0.5)));
      return out;
    },
    /* ROUND 13 (F7): the ablation dial the rain row needs. Every one of these five layers has its
       visibility rewritten by update() every frame, so `object.visible = false` from a console does
       not stick - which is how round 11 ended up ablation-proving the wrong mesh. `ablate(code)`
       sets a persistent OVERRIDE that update() honours, so a hide survives the frame:
         1 mist   2 splash pips   3 rain streaks   4 cumulus   5 cirrus   0 restores all five
       Reachable as `World.ablate(1)` / `window.AMBERWICK.world.ablate(1)`. It allocates nothing and
       runs only from the console. */
    ablate(code) {
      const c = code | 0;
      if (c === 0) {
        fxHide.mist = fxHide.splash = fxHide.rain = fxHide.clouds = fxHide.cirrus = false;
        return { mist: 1, splash: 1, rain: 1, clouds: 1, cirrus: 1 };
      }
      const map = [[1, 'mist'], [2, 'splash'], [3, 'rain'], [4, 'clouds'], [5, 'cirrus']];
      for (const m of map) if (m[0] === c) fxHide[m[1]] = true;
      return { mist: !fxHide.mist, splash: !fxHide.splash, rain: !fxHide.rain,
        clouds: !fxHide.clouds, cirrus: !fxHide.cirrus };
    },

    /** worldcore hands the sky's horizon colour every frame so the far clouds melt into it */
    setHaze(col) {
      if (!col) return;
      clouds.uni.uHaze.value.copy(col);
      // ROUND 9 (c93): the rain reads the same colour, lifted, so a streak is always a shade
      // brighter than the sky or the ground it is drawn against at every hour and in every weather
      api.hazeCol.copy(col);
    },
    /** ROUND 12: the camera for `cloudProbe()`. Called once from worldcore.init(). */
    setCamera(cam) { _probeCam = cam; },
    /* ROUND 15 (P1): the rain's size is specified in PIXELS, so it needs the live projection scale.
       worldcore calls this once from init(). */
    setView(cam, renderer) { _viewCam = cam; _viewR = renderer; _probeCam = cam; },
    /** ROUND 15: the rain material's uniform bag, so a probe can read the compiled numbers
     *  (uLenPx, uWidePx, uOpacity, uF, uShear) instead of guessing them from a screenshot. */
    get rainUni() { return rain.mat.uniforms; },
    /* ROUND 15 (P1): the slant the streaks SHOULD show ON SCREEN, in degrees from the vertical, so
       blobProbe's `slantDeg` has something to be compared against instead of a guess.
       The first version of this returned the WORLD slant (21 degrees) plus the lean, and the probe
       measured 2 - because a screen angle is not a view-space angle: three.js divides the x of the
       projection by the aspect ratio, so a 22 degree view-space slant is 13 degrees on a 16:9
       frame. This one runs uDir through the camera's own view matrix and the same aspect the
       projection uses, then adds the shader's mean shear lean, so the two numbers mean the same
       thing and the row's "within 25 degrees of the wind slant" is a real comparison. */
    get rainSlantDeg() {
      const cam = _viewCam;
      const d = rain.mat.uniforms.uDir.value;
      const sh = rain.mat.uniforms.uShear.value;
      if (!cam || !cam.matrixWorldInverse) return 0;
      /* a DIRECTION goes through the upper 3x3 of the view matrix only - applyMatrix4 would also
         translate it, which is what made the first version of this read 65.6 degrees */
      const m = cam.matrixWorldInverse.elements;
      const vx = m[0] * d.x + m[4] * d.y + m[8] * d.z;
      const vy = m[1] * d.x + m[5] * d.y + m[9] * d.z;
      const aspect = cam.aspect || 1.7778;
      const lean = Math.abs(sh) * 0.62 / aspect;
      const mag = Math.atan((Math.abs(vx) / aspect + lean) / Math.max(1e-6, Math.abs(vy)))
        * 180 / Math.PI;
      /* The SIGN convention is blobProbe's `ang`, and it is worth writing down because I got it
         backwards twice. A streak's quad runs from its tail along the FALL direction, so its major
         axis is the fall direction itself: `ang` is positive when the fall direction leans to the
         RIGHT of the screen (which is the same as saying the top of the streak leans left). Two
         measurements that disagreed by 42 degrees were in fact 11 degrees apart - one of them was
         signed the wrong way. */
      return +(vx >= 0 ? mag : -mag).toFixed(1);
    },

    /** core's DBG and the hud call this */
    setWeather(kind, intensity = 0) {
      const k = kind || 'clear';
      const shower = k === 'rain' || k === 'storm';
      // a shower ending in daylight raises a rainbow (DESIGN 8 / 20.4)
      if (wasShower && !shower && daylight(S.t) > 0.12) { rbT = 90; rainbowOn = true; }
      wasShower = shower;
      state.kind = k;
      state.intensity = k === 'clear' ? 0 : Math.max(0, Math.min(1, intensity));
      state.next = 90 + Math.random() * 180;
      if (k === 'storm') nextBolt = 2 + Math.random() * 4;
      if (emit) emit('weather:set', { kind: state.kind, intensity: state.intensity });
      api.applyGrowth();
    },
    applyGrowth() {
      S.rainGrowth = state.kind === 'rain' || state.kind === 'storm'
        ? 1 + 1.5 * state.intensity : 1;
    },

    update(dt, elapsed, px, py, pz) {
      const k = state.kind;
      const inten = state.intensity;
      const storm = k === 'storm';
      const shower = k === 'rain' || storm;

      /* ---- wind: the round 1 gust cycle, 1.6x in a storm */
      gustTimer -= dt;
      if (gustTimer <= 0 && gustT < 0) {
        gustDur = 2.5 + Math.random() * 3.5;
        gustT = 0;
        gustTimer = 8 + Math.random() * 12;
      }
      let g = 0;
      if (gustT >= 0) {
        gustT += dt;
        const kk = gustT / gustDur;
        if (kk >= 1) { gustT = -1; } else { g = Math.sin(Math.PI * kk); }
      }
      dirAngle += dt * 0.02 * (0.5 + g) * (storm ? 1.7 : 1);
      const wetW = shower ? 0.5 * inten : 0;
      const stormMul = storm ? 1.6 : 1;
      wind.strength = (0.45 + 0.30 * g + wetW + 0.05 * Math.sin(elapsed * 0.7)) * stormMul;
      wind.gust = g;
      wind.x = Math.cos(dirAngle);
      wind.z = Math.sin(dirAngle) * 0.55;

      /* ---- the slow weather cycle */
      state.next -= dt;
      if (state.next <= 0) {
        const w = pickWeather();
        api.setWeather(w[0], w[1]);
      }

      /* ---- what the sky, the ground and the fog read. A storm has to turn the sky grey FAST
         (brief task 6): rising is 1.2/s, falling stays slow so a shower still leaves damp ground. */
      const targetWet = shower ? clamp(inten * 1.15, 0, 1) : 0;
      wet += (targetWet - wet) * Math.min(1, dt * (shower ? 1.2 : 0.12));
      const targetCloud = k === 'clear' ? 0.06 : k === 'cloud' ? 0.35 + inten * 0.5 : 0.72 + inten * 0.25;
      cloudAmt += (targetCloud - cloudAmt) * Math.min(1, dt * (targetCloud > cloudAmt ? 0.9 : 0.25));
      skyEnv.rain = wet;
      skyEnv.cloud = cloudAmt;
      cloudScroll += dt * (0.6 + wind.strength * 1.5);

      /* ---- rain */
      const rainA = shower ? clamp(inten * 1.25, 0, 1) : 0;
      rain.mesh.visible = rainA > 0.02 && !fxHide.rain;
      /* ROUND 9 (c93): "the storm doubles the count". The buffer holds 16 000 streaks; a shower
         draws 8 000 and a storm 16 000. instanceCount is a plain write, no upload. */
      rain.geo.instanceCount = storm ? RAIN_N : RAIN_SHOWER;
      if (rain.mesh.visible) {
        rainT += dt;
        const u = rain.mat.uniforms;
        const l = Math.hypot(wind.x, wind.z) || 1;
        /* ROUND 12 (W4b): the slant is capped at tan(13) = 0.231, the top of the brief's 8-14
           degrees. Round 9 capped it at tan(20) = 0.364 and a storm's wind of 1.5 pinned it there,
           so every streak lay over at 20 degrees. */
        /* ROUND 14 (R1): the slant cap was tan(13 deg) = 0.231, which on a 56 px streak is 13 px of
           lean - and the frame showed VERTICAL confetti, because the streaks were also 8-30 px WIDE,
           so a 13 degree lean inside an 11 px blob is invisible. With 2 px streaks the same 13
           degrees reads, but a storm should lean: cap tan(24 deg) = 0.445. */
        /* ROUND 15 (P1): the slant cap went tan(24) = 0.445 -> tan(31) = 0.60 and the rate up, because
           the MEASURED on-screen slant was 2-11 degrees against a wind slant of 34: three.js divides
           the projection's x by the aspect ratio, so a 22 degree world slant is only 13 degrees on a
           16:9 frame and the shear lean was cancelling half of it. The storm now leans hard enough to
           read as wind without going horizontal. */
        const slant = Math.min(0.60, 0.20 + wind.strength * 0.20 + wind.gust * 0.12);
        u.uDir.value.set((wind.x / l) * slant, -1, (wind.z / l) * slant).normalize();
        /* ROUND 12 (W4b): the wrap centre is 16 m ABOVE the lens, so 83% of the box is in the air
           instead of 43%, and `uEye` keeps the distance fades measured from the player. */
        u.uCam.value.set(px, py + 16, pz);
        u.uEye.value.set(px, py, pz);
        u.uTime.value = rainT;
        u.uSpeed.value = 13 + inten * 7;
        /* ROUND 15 (P1): PIXELS, not metres. The brief's 20-60 px long and 1-3 px wide, and uF (the
           live projection scale) turns them into metres in the shader, so a streak is that size at
           every distance and at every fov. */
        /* ROUND 15: 24 + inten*26 measured a 106 px equivalent-rectangle major axis, because slanted
           streaks now overlap and two of them merge into one blob. The brief's band is 20-60 px, so
           the per-streak length is 18-38 px times the 0.70-1.30 seed spread, i.e. 13-49 px. */
        u.uLenPx.value = 19 + inten * 19;
        u.uWidePx.value = Math.min(3.0, 1.45 + inten * 0.85);
        u.uOpacity.value = 0.20 + rainA * 0.13;
        // round 6 (c65): the shear - how much EXTRA lean the drops near the ground carry, and it
        // changes when a gust rolls through instead of only the length. ROUND 15: it is now a
        // rotation of the screen direction, so it can only slant a streak, never widen one.
        u.uShear.value = (wind.x / l) * (0.10 + wind.strength * 0.22 + wind.gust * 0.18) * 1.10;
        /* uF = px per metre at 1 m = 0.5 * drawingBufferHeight * projectionMatrix.elements[5],
           where elements[5] = 1 / tan(fovY / 2). Read every frame so a resize, a fov change or a
           pixel-ratio change cannot turn a 2 px streak back into a blob. */
        u.uF.value = projScale();
        /* ROUND 9 (c93): the streak COLOUR is the sky's own haze lifted 30 percent, so a streak is
           always a shade brighter than whatever it is drawn against - the sky at golden hour, the
           grey of a storm, the indigo of night - and it darkens with the sky by construction instead
           of being a fixed grey-blue that vanished into a grey sky (round 8's fault). */
        const hz = api.hazeCol;
        u.uCol.value.setRGB(
          Math.min(1.05, hz.r * 1.15 + 0.05),
          Math.min(1.05, hz.g * 1.15 + 0.06),
          Math.min(1.05, hz.b * 1.15 + 0.08));
      }

      /* ---- ROUND 15 (P1): the haze. Keyed on `wet`, which keeps rising after the shower stops, so
         the world stays hazed for a minute after the rain does - same as the old mist. Four cards,
         each yaw-billboarded at the player, alpha 0.05-0.08. */
      const mistA = clamp(wet * 1.1, 0, 1);
      wetFx.mist.points.visible = mistA > 0.02 && !api.lowQ && !fxHide.mist;
      if (wetFx.mist.points.visible) {
        wetFx.mist.mat.opacity = mistA * (0.05 + 0.03 * daylight(S.t));
        wetFx.mist.mat.color.copy(api.hazeCol).multiplyScalar(1.10);
        for (let i = 0; i < HAZE_CARDS.length; i++) {
          const c = wetFx.mist.cards[i], h = HAZE_CARDS[i];
          const a = h.az + cloudDrift * 0.05;
          const cx = px + Math.cos(a) * h.r, cz = pz + Math.sin(a) * h.r;
          c.position.set(cx, groundYAt(cx, cz) + h.y, cz);
          c.rotation.set(0, Math.atan2(px - cx, pz - cz), 0);
          c.scale.set(h.w, h.h, 1);
          c.visible = true;
        }
      }
      /* ROUND 9 (c93): "splash rings on the ground and on the water ... feed it from the streaks".
         The ring pool's opacity now follows rainA - the same number that drives the streak count and
         their opacity - so the splashes appear and disappear with the rain instead of lingering on
         `wet` for a minute after it has stopped. */
      const pipA = clamp(Math.max(wet * 1.3, rainA), 0, 1);
      wetFx.splash.points.visible = pipA > 0.02 && !api.lowQ && !fxHide.splash;
      if (wetFx.splash.points.visible) {
        const pu = wetFx.splash.mat.uniforms;
        pu.uCam.value.set(px, 0, pz);
        pu.uTime.value = elapsed;
        pu.uGroundY.value = groundYAt(px, pz);
        /* uRate stays 1/0.35: a ring lives 0.35 s whatever the intensity (DESIGN 26.3) */
        pu.uOpacity.value = pipA * 0.40;
      }

      /* ---- clouds. The field rides a group that FOLLOW the camera and turns with the wind, so a
         cloud's elevation above the camera is fixed by construction and can never drop under the
         26 degree floor (c38).
         ROUND 15 (P2): the cards are billboarded, so the group's wind yaw has to be cancelled per
         card. Eight quaternion writes a frame, no allocation: the local quaternion is the inverse
         of the group's times the camera's, which makes the card's WORLD quaternion the camera's. */
      const cg = clouds.group;
      cg.position.set(px, py, pz);
      cloudDrift += dt * (0.0022 + wind.strength * 0.0055) * (storm ? 1.7 : 1);
      cg.rotation.y = cloudDrift;
      cg.visible = !api.lowQ && !fxHide.clouds;
      clouds.cirrusMesh.visible = !fxHide.cirrus;
      const cam = _viewCam;
      if (cam) {
        _qInv.copy(cg.quaternion).invert().multiply(cam.quaternion);
        const cm = clouds.mesh;
        for (let i = 0; i < clouds.cumulus; i++) {
          cm.getMatrixAt(i, _cm4);
          _cm4.decompose(_cv3, _qTmp, _vs3);
          _qTmp.copy(_qInv);
          _cm4.compose(_cv3, _qTmp, _vs3);
          cm.setMatrixAt(i, _cm4);
        }
        cm.instanceMatrix.needsUpdate = true;
        /* the camera's own right and up, for cloudProbe()'s corner projection */
        _viewRight.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
        _viewUp.setFromMatrixColumn(cam.matrixWorld, 1).normalize();
      }

      // colour: the three-step ramp blended by hour and weather (round 8, DESIGN 26.3)
      const dl = daylight(S.t);
      /* ROUND 12 (W5): the golden ramp only reached 46% at golden hour. `warm` was
         (24 - elev) / 28, and golden hour measures 11 degrees of sun elevation, so CRAMP was
         54% NOON WHITE and 46% golden cream - which is why a forced uTop of #f8e0b6 (a warm cream,
         hue 38) measured hue 206 on screen: the ramp never got there. Over 14 degrees instead of 28
         the golden column owns the cloud from 10 degrees down, and noon still owns it above 24. */
      const warm = clamp((24 - sunElevation(S.t)) / 14, 0, 1);
      const u = clouds.uni;
      /* ROUND 6 (c66/b89) kept: at night the clouds must not be bright grey lozenges in a
         starfield. ROUND 8 (c84): the night set is three dark values and uAmb falls to 0.22, so a
         night cloud box reads lum <= 40 instead of round 7's brown slabs at 60-80. */
      const stormK = clamp(cloudAmt * 0.85 + wet * 0.3, 0, 1) * (storm ? 1 : 0.55);
      cloudRampFor(dl, warm, stormK, CRAMP);
      refreshCrampLum();
      /* ROUND 15 (P2): the five rungs of the card ladder. `uBase` is the shaded base one step under
         `uLow`, so the ladder runs base / low / mid / high / top from the bottom of the painted cell
         to the crown - four value steps, which is what row P2 asks cloudProbe().steps to prove. */
      u.uTop.value.copy(CRAMP.top);
      u.uHigh.value.copy(CRAMP.side);
      u.uMid.value.copy(CRAMP.cool);
      u.uLow.value.copy(CRAMP.low);
      u.uBase.value.copy(CRAMP.low).multiplyScalar(0.72);
      /* ROUND 16 (T4): the lightning lifts the cloud undersides with the rest of the valley -
         the brief asks for "a white lift on the sky and the cloud undersides". Last frame's
         flash is used here; the cloud block runs one block before the lightning block. */
      if (flash > 0.01) {
        u.uTop.value.lerp(FLASH_WHITE, flash * 0.55);
        u.uHigh.value.lerp(FLASH_WHITE, flash * 0.45);
        u.uMid.value.lerp(FLASH_WHITE, flash * 0.40);
        u.uLow.value.lerp(FLASH_WHITE, flash * 0.50);
        u.uBase.value.lerp(FLASH_WHITE, flash * 0.35);
      }
      /* ROUND 9 (c95): uAmb's night floor goes 0.22 -> 0.38. At 0.22 the night ramp rendered at
         lum 8-11 in a cloud box, which is under the lumMinPx 12 PCS P10 sets and is why the night
         sky's clouds were ink blots. 0.38 puts the darkest cloud pixel at ~16 and the lit top at
         ~33, inside P10's 14-45. */
      /* ROUND 12 (W5): uAmb is 1.0 by day and 0.90 at night, so the three ramp hexes ARE the three
         values the cloud shows. Round 11 ran 0.38 + 0.56*dl, which multiplied the whole night ramp
         down to a fifth and forced the night hexes to be lifted out of the dark - and the lift is
         what made a night cloud BRIGHTER than the night sky (W5's "never a black blob" was bought
         with the wrong coin). */
      u.uAmb.value = (0.90 + 0.10 * dl) * (1 - cloudAmt * 0.10) * (storm ? 0.94 : 1);
      /* ROUND 18 (T1): the two new knobs. uWarmI mixes the warm hex into the LIT TOPS ONLY (the
         round-13 warm pull that made every rung tan is gone), and uStorm grows the cards and closes
         the gaps so a storm stacks into one mass with a slate underbelly instead of eight tidy
         lozenges. */
      u.uWarmI.value = (WARM_TOP.golden * warm + WARM_TOP.noon * (1 - warm)) * dl * (1 - stormK);
      u.uStorm.value = stormK;
      u.uAlpha.value = 0.93 + stormK * 0.06;
      /* ROUND 9: the lit rim. It is a RIM, not a highlight: at 0.30 (the first round-9 pass) the
         added colour was twice the body's own and every puff in a cluster drew a bright ring against
         the night sky, so a cloud read as a stack of soap bubbles. */
      u.uRim.value.copy(CRAMP.rim);
      u.uRimI.value = 0.018 + 0.030 * (1 - dl);
      // the cirrus fade with the day: no moonlit wisps, and none through a storm
      clouds.cirrusMat.opacity = 0.22 * dl * (1 - cloudAmt * 0.8);
      clouds.cirrusMat.color.copy(_ct);

      /* ---- lightning */
      flash = 0;
      if (storm) {
        nextBolt -= dt;
        if (nextBolt <= 0 && flashT < 0) {
          flashT = 0;
          nextBolt = 6 + Math.random() * 12;
          /* ROUND 16 (T4): the brief's 0.4-1.5 s, was 0.4-1.2 */
          thunderIn = 0.4 + Math.random() * 1.1;
          // put the bolt somewhere ahead-ish, 260 m out, and face it at the camera
          const a = Math.random() * Math.PI * 2;
          bolt.position.set(px + Math.cos(a) * 260, py + 95, pz + Math.sin(a) * 260);
          bolt.lookAt(px, py + 10, pz);
          bolt.visible = true;
          /* ROUND 19 (W2): remember WHERE it struck. Round 6 built the thunder voice's distance and
             pan (`Audio.play('thunder', {dist, pos})`, 343 m/s delay, 1/(1+d/420) level, panned to
             the strike's side) and this file has been calling `play('thunder')` with NO numbers
             since then, so every thunderclap in the game arrived instantly, centred and at full
             level - `DBG.audio().thunder` read `dist -1, explicit false` in every round that
             measured it. The slant range is the 260 m horizontal plus the 95 m height. */
          boltAt.x = bolt.position.x;
          boltAt.z = bolt.position.z;
          boltDist = Math.sqrt(260 * 260 + 95 * 95);
        }
      }
      if (flashT >= 0) {
        flashT += dt;
        /* ROUND 16 (T4): the brief asks for a flash that lights the WHOLE VALLEY for 0.25 s.
           Round 15's envelope was 0.12 s of two quick pulses - at 60 fps that is seven frames,
           and a png taken on any but the peak frame caught nothing. Now: 0.07 s rise, 0.08 s
           hold at full, 0.10 s decay = 0.25 s, with a second smaller pulse inside the hold so it
           reads as a strike and not a dimmer. */
        const t = flashT;
        flash = t < 0.07 ? t / 0.07
          : t < 0.15 ? 1 - 0.25 * ((t - 0.07) / 0.08)
          : t < 0.19 ? 0.85 + 0.15 * Math.sin((t - 0.15) / 0.04 * Math.PI)
          : t < 0.25 ? 0.75 * (1 - (t - 0.19) / 0.06) : 0;
        boltMat.opacity = clamp(flash * 1.5, 0, 1);
        if (t > 0.27) { flashT = -1; flash = 0; bolt.visible = false; boltMat.opacity = 0; }
      }
      /* ROUND 16 (T4): the sky dome and the fog read the flash off skyEnv, so the whole valley -
         sky, cloud undersides and horizon - lifts together with the sun and the ambient. */
      skyEnv.flash = flash;
      if (thunderIn > 0) {
        thunderIn -= dt;
        if (thunderIn <= 0) {
          thunderIn = -1;
          /* ROUND 19 (W2): the strike's own distance and bearing, so the clap is 0.81 s late,
             quieter by 1/(1+277/420) and panned to the side it came from. */
          if (audio && audio.play) {
            try {
              audio.play('thunder', boltDist > 0 ? { dist: +boltDist.toFixed(1), pos: boltAt } : undefined);
            } catch (e) { /* no audio yet */ }
          }
        }
      }

      /* ---- rainbow: opposite the sun, 520 m out, the ring perpendicular to the sun axis */
      if (rbT > 0) {
        rbT -= dt;
        if (rbT <= 0) { rbT = -1; rainbowOn = false; }
        const left = Math.max(0, rbT);
        const fade = Math.min(1, (90 - left) / 8) * Math.min(1, left / 14);
        // a real rainbow needs the sun under about 42 degrees
        const gate = clamp((40 - sunElevation(S.t)) / 14, 0, 1);
        const op = fade * gate * 0.6;
        rbMat.uniforms.uOpacity.value = op;
        rainbow.visible = op > 0.01;
        if (rainbow.visible) {
          const sd = sunDirTmp;
          sunDirection(S.t, sd);
          const D = 520;
          rainbow.position.set(px - sd.x * D, py - sd.y * D, pz - sd.z * D);
          // the ring's normal is the anti-solar axis, so look further along it
          rainbow.lookAt(px - sd.x * D * 2, py - sd.y * D * 2, pz - sd.z * D * 2);
          rainbow.scale.setScalar(D * 0.92);
        }
      } else if (rainbow.visible) {
        rainbow.visible = false;
      }

      /* ---- the rain sound, muffled indoors */
      if (audio && audio.setRain) {
        try {
          audio.setRain(shower ? clamp(inten, 0, 1) : 0, isIndoorNow(px, pz));
        } catch (e) { /* audio not ready */ }
      }

      /* ---- wind:set on the same 2.5 Hz schedule as round 1 */
      emitTimer -= dt;
      if (emitTimer <= 0) {
        emitTimer = 0.4;
        if (emit) {
          windMsg.x = wind.x; windMsg.z = wind.z;
          windMsg.strength = wind.strength; windMsg.gust = wind.gust;
          emit('wind:set', windMsg);
        }
      }
      return wind;
    },

    setQuality(q) {
      api.lowQ = q === 'low';
      if (api.lowQ) { clouds.mesh.visible = false; clouds.cirrusMesh.visible = false; }
    },
  };
  return api;
}
