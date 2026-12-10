// main.js - renderer, boot, the loop and the debug hooks (owner: core).
// DESIGN.md sections 4, 7.2, 12, 16 and 17.
//
// Boot order is fixed: world, crops, farmer, life, hud. Each import and each init()
// is inside its own try/catch, so one broken module cannot blank the screen. The loop
// runs even when every module is missing.

import * as THREE from 'three';
import * as State from './state.js';
import { S } from './state.js';
import * as Bus from './bus.js';
import { on, emit, errors as busErrors } from './bus.js';
import * as InputNS from './input.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import * as DataNS from './data.js';
import { CROPS, FIELDS } from './data.js';

// ------------------------------------------------------------------ errors

/** Every caught failure ends up here; DBG.errors is this same array (bus failures too). */
const errors = busErrors;
const reported = new Set();

/* ROUND 14 (farmer's request): `fail()` reports each distinct (where, message) ONCE, which is right
   for the console but wrong for diagnosis - a module that throws the same thing 400 times a second
   looks identical to one that threw once. Farmer's round-14 ask was exactly this: "make `safe()`
   count its throws ... so a swallowed throw can never again masquerade as a dead keyboard", because
   a throw on the one frame a key goes down spends that frame's edge and reads as `edges 0`.

   So every catch now also lands in a 16-entry ring with a running total. `DBG.throws()` prints the
   ring; `DBG.stats().throws` is the total. A ring of 16 objects reused in place means this allocates
   nothing after the first 16 throws and costs nothing per frame. */
const THROW_RING = 16;
const throwRing = new Array(THROW_RING).fill(null);
let throwHead = 0;
let throwTotal = 0;

function fail(where, e) {
  const msg = (e && e.message) ? e.message : String(e);
  throwTotal++;
  const slot = throwRing[throwHead];
  if (slot) { slot.where = where; slot.message = msg; slot.n++; }
  else throwRing[throwHead] = { where, message: msg, n: 1 };
  throwHead = (throwHead + 1) % THROW_RING;
  if (reported.has(where + '|' + msg)) return;      // console once per distinct failure, as before
  reported.add(where + '|' + msg);
  errors.push({ where, message: msg, stack: (e && e.stack) || '' });
  console.error('module ' + where + ' failed: ' + msg);
}

// ------------------------------------------------------------------ renderer

/** Base tone mapping exposure (golden hour). DBG.exposure(v) adds to it. */
const EXPOSURE = 1.10;

/**
 * The bloom threshold, in LINEAR scene units (round 7, DESIGN 25.5 #2). 1.35, not round 6's 1.15:
 * at 1.15 the sun disc bloomed itself and the frame carried 6 991 pixels over 235 wherever the sun
 * was in shot. 1.35 is above the disc's own second harmonic and below the lamps', so the disc, the
 * window glow, the lantern and a spark still bloom and nothing else does. `DBG.bloom()` overrides it.
 */
const BLOOM_THRESHOLD = 1.35;

/**
 * The triangle cap (DESIGN 22.5, unchanged from round 3). `DBG.stats().tris` is compared against
 * it and `DBG.probe().cap.over` says whether the frame is over; nothing here lowers a clump count
 * - `data.js FIELDS[].clumps` is crops' to ask about and core's to change.
 */
const TRI_CAP = 1300000;

const canvas = document.getElementById('app') || document.createElement('canvas');
if (!canvas.parentNode) document.body.appendChild(canvas);

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  fail('renderer', e);
}

const scene = new THREE.Scene();
scene.background = new THREE.Color('#8fb6e8');
scene.fog = new THREE.Fog(0xf3d9a6, 90, 620);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 4000);
camera.position.set(0, 30, 95);
camera.lookAt(0, 6, 0);

if (renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, S.quality === 'high' ? 1.75 : 1));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // golden hour by default (DESIGN 11). When the composer is in use, OutputPass reads this
  // same value and applies the tone mapping - it is never applied twice, because three.js
  // turns tone mapping off in the materials whenever it renders into a render target.
  renderer.toneMappingExposure = EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // context loss: log once instead of spamming every frame
  let lostLogged = false;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (!lostLogged) { lostLogged = true; fail('webgl', new Error('context lost')); }
  }, false);
  canvas.addEventListener('webglcontextrestored', () => {
    lostLogged = false;
    disposeComposer();
    try { applyQuality(S.quality); applyPost(S.quality); } catch (e) { /* ignore */ }
  }, false);
}

// A minimal golden-hour stand-in so the page is never a black void and the title screen
// still looks like a postcard while land is being written. Removed the moment World.init()
// succeeds (see boot()). This is core's own stub, not a replacement for src/world/.
const fallback = new THREE.Group();
fallback.name = 'coreFallback';
{
  // sky dome: zenith #3f7fc4 to horizon #ffd9a0, vertex coloured
  const R = 2000;
  const skyGeo = new THREE.SphereGeometry(R, 32, 20);
  const pos = skyGeo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const zen = new THREE.Color('#3f7fc4');
  const hor = new THREE.Color('#ffd9a0');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = Math.max(0, Math.min(1, pos.getY(i) / R));
    c.copy(hor).lerp(zen, Math.pow(h, 0.55));
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  skyGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false,
  }));
  fallback.add(sky);

  // the sun, low in the west-south-west, with a warm glow
  const sunDir = new THREE.Vector3(-0.72, 0.19, -0.66).normalize();
  const glow = new THREE.Mesh(
    new THREE.SphereGeometry(120, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xffb85c, fog: false, transparent: true, opacity: 0.35, depthWrite: false }),
  );
  glow.position.copy(sunDir).multiplyScalar(R * 0.9);
  const disc = new THREE.Mesh(
    new THREE.SphereGeometry(46, 20, 12),
    new THREE.MeshBasicMaterial({ color: 0xfff3cf, fog: false, depthWrite: false }),
  );
  disc.position.copy(glow.position);
  fallback.add(glow, disc);

  const hemi = new THREE.HemisphereLight(0xbcd8ff, 0x7a6a3a, 0.75);
  const sun = new THREE.DirectionalLight(0xffcf8a, 2.6);
  sun.position.copy(sunDir).multiplyScalar(200);
  fallback.add(hemi, sun);

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(900, 48),
    new THREE.MeshLambertMaterial({ color: 0x7fa845 }),
  );
  ground.rotation.x = -Math.PI / 2;
  fallback.add(ground);

  // the six fields as flat crop-coloured patches, so the layout reads from the air
  for (const f of FIELDS) {
    const cd = CROPS[f.crop];
    const w = f.x1 - f.x0, d = f.z1 - f.z0;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshLambertMaterial({ color: new THREE.Color(cd ? cd.color : '#e8c15a') }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set((f.x0 + f.x1) / 2, 0.06, (f.z0 + f.z1) / 2);
    fallback.add(m);
  }
  // and the yard, so the middle is not bare
  const yard = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 52),
    new THREE.MeshLambertMaterial({ color: 0x8a6a45 }),
  );
  yard.rotation.x = -Math.PI / 2;
  yard.position.set(0, 0.05, 0);
  fallback.add(yard);
}
scene.add(fallback);

// ------------------------------------------------------------------ post-processing (b52)
//
// High quality only:  RenderPass -> UnrealBloomPass -> warm grade + vignette -> OutputPass.
// Low quality renders straight to the screen with no composer at all.
//
// The addons are imported dynamically inside a try/catch: a missing or broken postprocessing
// file must not take the whole game down, it only costs the bloom.
//
// Order matters. RenderPass writes linear HDR into a half-float target (three.js disables
// tone mapping in the materials for render-target renders), the grade runs on those linear
// values with operations that cannot clip an HDR highlight, and OutputPass at the end does
// the ACES tone mapping and the sRGB conversion - exactly once.

/**
 * The grade: **split toning per phase** (round 5, DESIGN 23.4), a gentle S-curve and a vignette.
 *
 * Round 4 had one warm preset for everything (`uShadow #2a1c12`, highlights towards `#fff2d0`),
 * which is why the whole frame measured as one cream value: shadows were pushed warm brown and
 * highlights to near white, so nothing in the picture was ever cool. Round 5 keeps the same
 * shader but drives it from four presets that are blended into each other over ~1.5 s whenever
 * the phase or the weather changes (`updateGrade`, below).
 */
/**
 * ROUND 10 (g9b, DESIGN 28.3): the filmic shoulder's two numbers, as named constants so
 * `DBG.resetGrade()` can put them back (a pinned uniform lives in the shader, not in the blend).
 * Measured on this driver with three's ACES at exposure 1.10: grey le 0.60 -> display 206.3,
 * 0.80 -> 218.7, 1.00 -> 226.4; the shoulder's ceiling le 0.72 -> display 214.3, which is what
 * keeps `lumMaxPx` of DESIGN 28.2 row G1 (<= 215) honest.
 */
const KNEE_DEF = 0.60;
const KNEE_CAP_DEF = 0.12;

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uShadow: { value: new THREE.Color('#1b2438') },     // cool blue-violet, lifted into the darks
    uMid: { value: new THREE.Vector3(1, 1, 1) },       // midtone tint (DESIGN 23.4 "midtones")
    uHigh: { value: new THREE.Vector3(1.00, 0.955, 0.87) },  // golden-hour highlights
    uCurve: { value: 0.22 },     // the S-curve strength
    uLift: { value: 0.030 },     // how much shadow colour lands in the darks (never above 0.030)
    uSat: { value: 1.22 },       // saturation
    uVig: { value: 0.10 },       // vignette strength
    // ROUND 10 (g9b, DESIGN 28.3): the filmic shoulder. The grade runs on LINEAR HDR and the
    // OutputPass applies exposure + ACES afterwards, so a highlight that arrives at le 0.85 is
    // already at display 221 and ACES cannot pull it back under 215 - the excess has to be taken
    // here. `uExpo` is the live toneMappingExposure (written every frame by applyGrade) and `le`
    // is the exposure-scaled linear luminance, i.e. the number ACES is about to see. Above
    // `uKnee` the value follows le2 = uKnee + ex / (1 + ex / uKneeCap): slope 1 at the knee (so the
    // join is C1 and nothing below it moves at all) and an asymptote at uKnee + uKneeCap, so no
    // pixel - ear, lamp or 1e4 outlier - can pass display 214 again. The curve was measured on
    // this driver, not guessed: grey le 0.60 -> display 206.3, 0.80 -> 218.7, 1.00 -> 226.4,
    // 1.20 -> 231.6, 2.00 -> 242.0, 4.00 -> 249.6 (three's ACES, exposure 1.10).
    uExpo: { value: 1.10 },      // the live exposure, so `le` matches what ACES will see
    uKnee: { value: KNEE_DEF },  // where the shoulder starts: le 0.60 is display 206 = 0.81
    uKneeCap: { value: KNEE_CAP_DEF }, // headroom above the knee: le never passes 0.72 = display 214
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec3 uShadow;
    uniform vec3 uMid;
    uniform vec3 uHigh;
    uniform float uCurve, uLift, uSat, uVig;
    uniform float uExpo, uKnee, uKneeCap;
    varying vec2 vUv;

    const vec3 LUM = vec3( 0.2126, 0.7152, 0.0722 );

    void main() {
      vec4 tex = texture2D( tDiffuse, vUv );
      vec3 col = max( tex.rgb, 0.0 );
      float l = dot( col, LUM );

      // --- the gentle S-curve. It is steered by a display-referred copy of the luminance
      // (Reinhard + smoothstep) so it can never clip or invert an HDR highlight: the value
      // itself is only ever scaled, monotonically, by (1 - k).
      float d = l / ( 1.0 + l );
      float s = d * d * ( 3.0 - 2.0 * d );
      col *= 1.0 - ( s - d ) * uCurve;

      // --- shadow lift: the preset's shadow colour pushed into the darkest 28% of the range.
      // It is COOL now (#1b2438 at golden hour), which is what turns every shadow-facing
      // surface from brown to blue-ish together with land's cool hemisphere sky.
      col += uShadow * ( 1.0 - smoothstep( 0.0, 0.28, l ) ) * uLift;

      // --- midtones: a bell around the middle of the range, so the tint never touches the
      // blacks or the whites (DESIGN 23.4 "midtones": neutral warm / neutral / cool / desat)
      float m = 1.0 - abs( 2.0 * d - 1.0 );
      col *= mix( vec3( 1.0 ), uMid, m * m );

      // --- highlights, multiplicative so 0 stays 0
      col *= mix( vec3( 1.0 ), uHigh, smoothstep( 0.55, 1.90, l ) );

      // --- ROUND 10 (g9b, DESIGN 28.3): THE FILMIC SHOULDER. ACES downstream cannot save a
      // highlight that arrives already clipped, so the excess above the knee is taken HERE, on the
      // exposure-scaled linear luminance le (the same quantity the OutputPass feeds ACES). Below
      // the knee the branch is not taken, sc stays exactly 1 and every pixel under the shoulder is
      // bit-identical to round 9. Above it le2 = uKnee + ex / (1 + ex / uKneeCap): slope 1 at the
      // join, an asymptote at uKnee + uKneeCap = 0.72 = display 214, so a bright ear at le 0.85
      // rolls to ~0.68 (display ~211) and a 1e4 outlier collapses onto the same ceiling.
      float le = max( dot( col, LUM ), 0.0 ) * uExpo;
      float sc = 1.0;
      if ( le > uKnee ) {
        float ex = le - uKnee;
        sc = ( uKnee + ex / ( 1.0 + ex / uKneeCap ) ) / le;
      }
      col *= sc;

      // --- a little saturation, then the soft vignette
      col = mix( vec3( dot( col, LUM ) ), col, uSat );
      vec2 q = vUv - 0.5;
      col *= 1.0 - uVig * dot( q, q ) * 2.1;

      /* --- ROUND 18 (T3, row N1) - THE DITHER. The night mid-ground carried regular horizontal
         stripes (farm-152451-10984-02 and every night shot since). Six ablations named what it is
         NOT: hiding the terrain, the crops, the decals, the tussocks, the shadow map and the bloom
         each left it standing, and S.quality low (no composer at all) removed it - so it is not a
         surface and not a light, it is the dark ground gradient being QUANTISED on the way out:
         the night grade lifts the darks by uLift and curves them by uCurve, the OutputPass then
         runs ACES and an 8-bit sRGB encode, and a gradient this flat lands on whole 1/255 steps
         that the eye reads as bands. A half-step of hashed noise per pixel breaks the contours and
         is invisible everywhere else in the range (0.5/255 is below the quantisation it decorates).
         (No backticks in this comment - they would close the template literal.) */
      float dth = fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
      col += ( dth - 0.5 ) * ( 1.0 / 255.0 );

      gl_FragColor = vec4( max( col, 0.0 ), tex.a );
    }`,
};

// ------------------------------------------------------- the HDR clamp (round 9, b147 / DESIGN 27.3 C)
//
// Round 8's blocker class: **a NaN in the HDR buffer smeared by `UnrealBloomPass` into a black
// frame** (land's rain path; core's own report, API.md "Round 8 (core)"). Strength 0 does not save
// you (`0 * NaN` is NaN) and neither does disabling nothing - the mip blur spreads one bad pixel
// over the whole screen. The fix has to sit **between the RenderPass and the bloom**, so this pass
// is inserted there in `buildComposer()` and runs every frame on high quality:
//
//   1. every non-finite channel becomes 0 - `isnan()` / `isinf()`, which are IEEE and therefore
//      exact. three.js r187 compiles every non-raw ShaderMaterial as `#version 300 es` (see
//      `vendor/three.module.js`, the `versionString = '#version 300 es'` branch), so the ES 3.00
//      built-ins are available even though the source below is written in the ES 1.00 style the
//      rest of the file uses (`varying` / `texture2D` / `gl_FragColor` are #defines three adds);
//   2. what is left is clamped to +-1e4, so an Infinity or a merely absurd highlight cannot reach
//      the blur either. 1e4 is ~34 stops above the sun disc; nothing legitimate lives out there.
//
// The bloom then reads a buffer that is finite by construction, which is the whole point: the
// smear needs a non-finite seed and there is none.
const ClampShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D( tDiffuse, vUv );
      vec3 c = tex.rgb;
      if ( isnan( c.r ) ) c.r = 0.0;
      if ( isnan( c.g ) ) c.g = 0.0;
      if ( isnan( c.b ) ) c.b = 0.0;
      if ( isinf( c.r ) ) c.r = sign( c.r ) * 1.0e4;
      if ( isinf( c.g ) ) c.g = sign( c.g ) * 1.0e4;
      if ( isinf( c.b ) ) c.b = sign( c.b ) * 1.0e4;
      c = clamp( c, vec3( -1.0e4 ), vec3( 1.0e4 ) );
      gl_FragColor = vec4( c, tex.a );
    }`,
};

/* ------------------------------------------------------------ the NaN scan behind DBG.nan()
   Round 9 (b147). `DBG.nan()` has to count non-finite pixels in the HDR buffer, and the count has
   to be true on THIS driver. Measured (rounds/r9/core.report.md): ANGLE/Metal sanitises a half-float
   render target on write - a forced `0/0` comes back as 0 and `1e6` comes back as 65504 - so a
   HALF_FLOAT probe can never see the NaN it is looking for. A 32-bit float target keeps it: RGBA32F
   stores IEEE single exactly, `readRenderTargetPixels` hands back a Float32Array, and
   `Number.isNaN` / `Number.isFinite` in JS are the IEEE tests. So the scene is re-rendered into a
   private RGBA32F target (the same render the RenderPass does), read back, and counted here.
   One extra scene render and one 15 MB readback per call; never in the frame loop. If a driver
   cannot render to RGBA32F the try/catch below falls back to the half-float target and says so. */
let scanHDR = null, scanBuf = null, scanHalf = false;

/** Build (once) the private scan target and the float buffer behind it. */
function ensureScan(w, h) {
  try {
    const want = scanHalf ? THREE.HalfFloatType : THREE.FloatType;
    if (!scanHDR || scanHDR.width !== w || scanHDR.height !== h || scanHDR.texture.type !== want) {
      if (scanHDR) scanHDR.dispose();
      scanHDR = new THREE.WebGLRenderTarget(w, h, { type: want, depthBuffer: true, stencilBuffer: false });
      scanBuf = null;
    }
    const need = w * h * 4;
    if (!scanBuf || scanBuf.length < need) {
      scanBuf = scanHalf ? new Uint16Array(need) : new Float32Array(need);
    }
    return true;
  } catch (e) { fail('DBG.nan setup', e); return false; }
}

/** the half-float bit pattern -> a number. exp 31 + mantissa != 0 is NaN; + 0 is +-Inf. */
function halfToFloat(h) {
  const s = (h & 0x8000) ? -1 : 1;
  const e = (h & 0x7c00) >>> 10;
  const f = h & 0x03ff;
  if (e === 31) return f ? NaN : s * Infinity;
  if (e === 0) return s * 6.103515625e-5 * f;                 // 2^-14 * f/1024, subnormal
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

/**
 * The poison quad behind `DBG.poison()`: a screen-space quad whose fragment shader writes
 * `uSeed / uSeed` (0/0 at run time, so the compiler cannot fold it) over the left `uCut` of the
 * frame. It exists so the clamp above can be PROVED with a non-finite pixel in the HDR buffer
 * instead of waiting for someone else's bug to produce one.
 */
let poisonMat = null, poisonMesh = null;
function ensurePoison() {
  if (poisonMesh) return true;
  if (!scene) return false;
  try {
    poisonMat = new THREE.ShaderMaterial({
      uniforms: { uOn: { value: 0 }, uCut: { value: 0.34 }, uSeed: { value: 0 }, uMode: { value: 0 } },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`,
      fragmentShader: /* glsl */`
        uniform float uOn, uCut, uSeed, uMode;
        varying vec2 vUv;
        void main() {
          if ( uOn < 0.5 || vUv.x > uCut ) discard;
          // mode 0: sqrt(-1) at run time, which IEEE says is NaN and which no compiler can fold
          // (0/0 was folded to a finite value by ANGLE/Metal - measured). mode 1: a finite 1e6,
          // which a half-float buffer saturates to 65504. mode 2: a finite 5000. The three together
          // tell the nan probe apart from the readback and from the quad. (no backticks in here)
          vec3 v = ( uMode > 1.5 ) ? vec3( 5.0e3 )
                 : ( uMode > 0.5 ) ? vec3( 1.0e6 )
                 : vec3( sqrt( uSeed - 1.0 ) );
          gl_FragColor = vec4( v, 1.0 );
        }`,
      depthTest: false, depthWrite: false, transparent: false,
    });
    poisonMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), poisonMat);
    poisonMesh.frustumCulled = false;
    poisonMesh.renderOrder = 9999;
    poisonMesh.name = 'poison';
    poisonMesh.visible = false;
    scene.add(poisonMesh);
    return true;
  } catch (e) { fail('DBG.poison setup', e); return false; }
}

// ------------------------------------------------------------------ the grade presets (round 5, P0-1)
//
// `LIFT_MAX` is the hard ceiling on the shadow lift, DESIGN 23.4 ("`uLift` never goes above 0.030").
// Round 7 (DESIGN 25.5 #2) lowers the GOLDEN preset to 0.020 but keeps the ceiling at 0.030, so
// `DBG.grade('uLift', 0.9)` still cannot muddy the frame and the other four presets are untouched.
const LIFT_MAX = 0.030;
//
// DESIGN 23.4. Round 4 had ONE warm preset for the whole day, and the orchestrator measured what
// that does to a frame: `uShadow #2a1c12` pushed every shadow warm brown, `uHigh` towards
// `#fff2d0` pushed every highlight to near white, and the result was **monochrome warm at one
// value** - the yard brown, the grass olive-brown, the sky cream, the storm grey-brown.
//
// Four presets now, blended into each other over ~1.5 s whenever the phase or the weather
// changes (never snapped). The shadows are COOL in every one of them: that is the single change
// that lets a shadow-facing surface read blue instead of brown, together with land's cool
// hemisphere sky (DESIGN 23.3). `uLift` never goes above 0.030 - the lift is what made round 3
// muddy. And there is **no second warm multiply anywhere**: the warmth in the frame comes from
// the sun and from the fog, not from the grade.

//
// **Midtones.** DESIGN 23.4 has a midtones column ("neutral warm / neutral / cool / desaturated")
// but the round 5 brief's table does not, and it says in bold: *"Do not add a second warm multiply
// anywhere. The warmth comes from the sun and the fog."* A warm midtone multiply is exactly that,
// so golden / noon / storm are **neutral** here and only night carries a tint (cool, per DESIGN).
// The warmth in the frame is the sun's colour and the fog's, nothing else.
const GRADE_PRESETS = {
  // t 0.58-0.72 (and dawn / morning / sunset, which are the same low warm sun)
  //
  // ROUND 7 (DESIGN 25.5 #2) - **the golden grade comes DOWN.** Round 6 measured the spawn frame at
  // `gold 63.9 %` of the picture with `uSat 1.22`: the yard dirt's own albedo `#bb9463` is sat 0.46
  // and the grade multiplied it to 0.82, so the dirt, the wheat and the peach sky all landed in the
  // same bucket and one family owned two thirds of the frame. Three numbers move and nothing else:
  //
  //   uSat   1.22 -> **1.12**   (the contract's number)
  //   uLift  0.030 -> **0.020** (the contract's number; the clamp below follows it)
  //   warm bias -1/3: `high` [1.000, 0.955, 0.870] -> [1.000, 0.970, 0.910]. The highlight push is
  //           the only warm multiply in the preset (mid is neutral, shadow is cool), so a third off
  //           it is a third off the warm bias. It still warms the sun disc and the lamps.
  //
  // Measured before and after at the spawn, `#all`, t = 0.635, quality high, post on - both numbers
  // are published in API.md 4.1.10 because land is moving the albedo saturation at the same time and
  // neither of us hits row 1 alone.
  //
  // ROUND 8 (b134, DESIGN 26.2) - **`uSat` 1.12 -> 1.05, and that is the only knob that moved.**
  // With blue back in the dome the sky carries its own colour, and the row-1 ceiling on the sky top
  // box is `sat <= 0.45`. Measured at `DBG.cam(0,1.7,26,3.14)` (the box covers 10-22 deg of
  // elevation) with the new ramp:
  //
  //   uSat 1.12   top box rgb(228.7,156.3,119.2)  sat **0.479**   <- over the ceiling
  //   uSat 1.07   top box rgb(227.1,157.3,123.3)  sat 0.457       <- still over
  //   uSat 1.05   top box rgb(226.5,157.8,124.9)  sat **0.449**   <- under it
  //
  // and the same 0.07 comes off everything else that was over its own row: the pasture green box
  // 0.626 -> 0.573 (row 5 wants <= 0.55) and the yard 0.429 -> 0.417. The cost is `gold` 47.9 ->
  // 44.4 % of the frame, a row nothing constrains. `uLift` 0.020 and the warm `uHigh` stay exactly
  // where round 7 put them: the top box sits at lum 169, which is *below* the highlight knee
  // (`smoothstep(0.55, 1.90, l)`), so the warm bias never touched the sky and there is nothing for
  // it to say otherwise about.
  golden: { shadow: '#1b2438', mid: [1.000, 1.000, 1.000], high: [1.000, 0.970, 0.910],
            // ROUND 10 (g9b, DESIGN 28.3): the radial vignette is 6 % at the frame edges.
            // The shader's falloff is uVig * dot(q,q) * 2.1 and dot(q,q) = 0.25 at the middle of
            // an edge, so uVig 0.1143 gives 6.0 % there and 12.0 % in the corners. Round 9's 0.10
            // (5.25 % / 10.5 %) is kept in the comment below for the A/B. uSat, the exposure and
            // the bloom threshold are UNTOUCHED this round (DESIGN 28.5).
            sat: 1.05, curve: 0.22, vig: 0.1143, exposure: 1.10, lift: 0.020 },
  // t 0.42-0.58
  noon:   { shadow: '#20304a', mid: [1.000, 1.000, 1.000], high: [1.000, 0.990, 0.960],
            sat: 1.16, curve: 0.18, vig: 0.08, exposure: 1.02, lift: 0.030 },
  // t 0.80-0.20. The 1.34 exposure is NOT optional: round 4 measured the yard at t = 0.93 as a
  // black-brown void with no readable ground (DESIGN 23.2 row 8, target lum 22-60).
  night:  { shadow: '#101a33', mid: [0.965, 0.992, 1.050], high: [0.920, 0.950, 1.000],
            sat: 1.10, curve: 0.14, vig: 0.16, exposure: 1.34, lift: 0.030 },
  // any weather kind 'storm'
  storm:  { shadow: '#1c222c', mid: [1.000, 1.000, 1.000], high: [0.950, 0.960, 0.980],
            sat: 0.86, curve: 0.20, vig: 0.14, exposure: 1.06, lift: 0.030 },
  // ROUND 6 (b103): **civil and nautical twilight**, the sun between -4 and -18 degrees. The brief
  // for this round measured t = 0.18 and t = 0.93 and found them within a point of each other: at
  // 0.18 the sun is 15.4 degrees below the horizon and at 0.93 it is 27.4 below, but `nightness()`
  // saturates at 1 for both, so the light rig hands the grade two identical pictures. They are not
  // the same hour of the night - twilight is brighter, bluer and has no vignette - so the grade
  // says so. Deep night (below -18 degrees) keeps the round 5 numbers untouched.
  twilight: { shadow: '#26365e', mid: [0.930, 0.975, 1.090], high: [0.905, 0.950, 1.020],
              sat: 1.30, curve: 0.16, vig: 0.10, exposure: 1.56, lift: 0.030 },
};

/** phase -> preset name. Six phases, four presets (DESIGN 12 / 23.4), plus round 6's twilight. */
const PHASE_PRESET = {
  dawn: 'golden', morning: 'golden', noon: 'noon',
  golden: 'golden', sunset: 'golden', night: 'night',
};

/**
 * The live grade. `gradeCur` is what the uniforms hold right now; `gradeTo` is the preset it is
 * walking towards. Both are plain objects so the lerp allocates nothing.
 */
const gradeCur = {
  sr: 0, sg: 0, sb: 0, mr: 1, mg: 1, mb: 1,
  hr: 1, hg: 1, hb: 1, sat: 1, curve: 0, vig: 0, exposure: 1.10, lift: 0.030,
};
const gradeTo = {
  sr: 0, sg: 0, sb: 0, mr: 1, mg: 1, mb: 1,
  hr: 1, hg: 1, hb: 1, sat: 1, curve: 0, vig: 0, exposure: 1.10, lift: 0.030,
};
/** the preset name `gradeTo` was taken from, and the phase/weather that chose it */
const gradeState = { preset: 'golden', phase: 'golden', weather: 'clear', blending: false, t: 0 };
/** uniforms pinned by DBG.grade(name, v): they survive the lerp until DBG.resetGrade() */
const gradePinned = {};

/**
 * The shadow colour of a preset, in the same space a `THREE.Color` holds it (linear working
 * space), so the lift behaves exactly like round 4's did - only cool instead of warm.
 */
const _shadowColors = {};
for (const k in GRADE_PRESETS) _shadowColors[k] = new THREE.Color(GRADE_PRESETS[k].shadow);

/** Read the shadow colour of a preset into the live object. */
function presetShadow(out, name) {
  const c = _shadowColors[name] || _shadowColors.golden;
  out.sr = c.r; out.sg = c.g; out.sb = c.b;
}

/** Which preset does the current phase + weather ask for? */
function gradePresetName() {
  const kind = (S.weather && S.weather.kind) || 'clear';
  if (kind === 'storm') return 'storm';
  // ROUND 6 (b103): night is two pictures, not one. `S.phase === 'night'` covers t < 0.20 and
  // t >= 0.80, which is everything from 20 minutes before sunrise to 4 hours after sunset; the sun
  // is 15 degrees down at 0.18 and 27 degrees down at 0.93 and `nightness()` cannot tell them
  // apart, so the grade does, on the sun's own elevation.
  if (S.phase === 'night' && sunElevDeg(S.t) > -18) return 'twilight';
  return PHASE_PRESET[S.phase] || 'golden';
}

/** Point `out` at a named preset (no allocation). */
function readPreset(out, name) {
  const key = GRADE_PRESETS[name] ? name : 'golden';
  const p = GRADE_PRESETS[key];
  presetShadow(out, key);
  out.mr = p.mid[0]; out.mg = p.mid[1]; out.mb = p.mid[2];
  out.hr = p.high[0]; out.hg = p.high[1]; out.hb = p.high[2];
  out.sat = p.sat; out.curve = p.curve; out.vig = p.vig; out.exposure = p.exposure;
  // ROUND 7 (DESIGN 25.5 #2): the shadow lift is per preset now, so the golden hour can carry the
  // contract's 0.020 while night and twilight keep 0.030. Clamped to the global ceiling below.
  out.lift = isFinite(p.lift) ? Math.min(LIFT_MAX, Math.max(0, p.lift)) : LIFT_MAX;
  return out;
}

/**
 * Walk `gradeCur` towards `gradeTo` and write it into the grade pass and the exposure.
 * Called every frame from the loop, right after `World.update` (land owns the lights, core owns
 * the picture). `dt` is the frame time, so the blend is frame-rate independent: a time constant
 * of 0.5 s reaches 95 % of the way in 1.5 s, which is what the brief asks for.
 */
function applyGrade(dt) {
  const name = gradePresetName();
  if (name !== gradeState.preset) {
    gradeState.preset = name;
    readPreset(gradeTo, name);
    gradeState.blending = true;
    gradeState.t = 0;
  }
  gradeState.phase = S.phase;
  gradeState.weather = (S.weather && S.weather.kind) || 'clear';

  if (gradeState.blending) {
    gradeState.t += Math.max(0, dt);
    // an exponential approach never quite arrives, so after 2 s it is snapped home: the brief
    // asks for "a 1.5 s lerp", not an asymptote that keeps `blending` true for ever
    if (gradeState.t >= 2) { Object.assign(gradeCur, gradeTo); gradeState.blending = false; }
    const a = 1 - Math.exp(-Math.max(0, dt) * 2.0);      // ~1.5 s to 95 %
    gradeCur.sr += (gradeTo.sr - gradeCur.sr) * a;
    gradeCur.sg += (gradeTo.sg - gradeCur.sg) * a;
    gradeCur.sb += (gradeTo.sb - gradeCur.sb) * a;
    gradeCur.mr += (gradeTo.mr - gradeCur.mr) * a;
    gradeCur.mg += (gradeTo.mg - gradeCur.mg) * a;
    gradeCur.mb += (gradeTo.mb - gradeCur.mb) * a;
    gradeCur.hr += (gradeTo.hr - gradeCur.hr) * a;
    gradeCur.hg += (gradeTo.hg - gradeCur.hg) * a;
    gradeCur.hb += (gradeTo.hb - gradeCur.hb) * a;
    gradeCur.sat += (gradeTo.sat - gradeCur.sat) * a;
    gradeCur.curve += (gradeTo.curve - gradeCur.curve) * a;
    gradeCur.vig += (gradeTo.vig - gradeCur.vig) * a;
    gradeCur.exposure += (gradeTo.exposure - gradeCur.exposure) * a;
    gradeCur.lift += (gradeTo.lift - gradeCur.lift) * a;
    let done = true;
    for (const k in gradeTo) {
      if (Math.abs(gradeTo[k] - gradeCur[k]) > 1e-4) { done = false; break; }
    }
    if (done) { Object.assign(gradeCur, gradeTo); gradeState.blending = false; }
  }

  // exposure: an absolute DBG.exposure() override wins over the preset
  if (renderer) {
    renderer.toneMappingExposure = (EXPOSURE_ABS === null) ? gradeCur.exposure : EXPOSURE_ABS;
  }
  if (!gradePass) return;
  const u = gradePass.uniforms;
  u.uShadow.value.setRGB(gradeCur.sr, gradeCur.sg, gradeCur.sb);
  u.uMid.value.set(gradeCur.mr, gradeCur.mg, gradeCur.mb);
  u.uHigh.value.set(gradeCur.hr, gradeCur.hg, gradeCur.hb);
  u.uSat.value = gradeCur.sat;
  u.uCurve.value = gradeCur.curve;
  u.uVig.value = gradeCur.vig;
  u.uLift.value = Math.min(LIFT_MAX, gradeCur.lift);     // never above LIFT_MAX (DESIGN 23.4 / 25.5 #2)
  // ROUND 10 (g9b): the shoulder's display-referred estimate needs the SAME exposure the
  // OutputPass is about to apply, so it reads the value written three lines above this frame.
  u.uExpo.value = renderer ? renderer.toneMappingExposure : gradeCur.exposure;
  // anything the console pinned wins over the blend
  for (const k in gradePinned) {
    const pin = gradePinned[k];
    if (!u[k]) continue;
    if (typeof pin === 'number') u[k].value = pin;
    else if (Array.isArray(pin) && u[k].value.isVector3) u[k].value.set(pin[0], pin[1], pin[2]);
    else if (typeof pin === 'string' && u[k].value.isColor) u[k].value.set(pin);
  }
}

// start on the golden-hour preset (the game's default t = 0.635), never blended from zero
readPreset(gradeCur, gradePresetName());
Object.assign(gradeTo, gradeCur);
gradeState.preset = gradePresetName();

let composer = null;
let renderPass = null;
let clampPass = null;
let bloomPass = null;
let gradePass = null;
let postReady = false;
let postFailed = false;
let postBuilding = false;

/** the scene's own draw calls and triangles, snapshotted by sceneStatPass */
const sceneStats = { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };

const sceneStatPass = {
  enabled: true,
  needsSwap: false,
  setSize() { /* nothing to resize */ },
  dispose() { /* nothing to free */ },
  render(r) {
    const inf = r.info;
    sceneStats.calls = inf.render.calls;
    sceneStats.triangles = inf.render.triangles;
    sceneStats.geometries = inf.memory.geometries;
    sceneStats.textures = inf.memory.textures;
    sceneStats.programs = inf.programs ? inf.programs.length : 0;
  },
};

/** did the frame that was just drawn go through the composer? */
let drewWithPost = false;

/** draw calls / triangles for the frame that was just drawn, whichever path ran it */
function renderStats() {
  if (drewWithPost) return sceneStats;
  const inf = renderer ? renderer.info : null;
  return inf ? {
    calls: inf.render.calls, triangles: inf.render.triangles,
    geometries: inf.memory.geometries, textures: inf.memory.textures,
    programs: inf.programs ? inf.programs.length : 0,
  } : sceneStats;
}

/** Build the composer once. Returns false when the addons are not there. */
async function buildComposer() {
  if (postReady || postFailed || postBuilding || !renderer) return postReady;
  postBuilding = true;
  try {
    const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { ShaderPass }, { OutputPass }] =
      await Promise.all([
        import('three/addons/postprocessing/EffectComposer.js'),
        import('three/addons/postprocessing/RenderPass.js'),
        import('three/addons/postprocessing/UnrealBloomPass.js'),
        import('three/addons/postprocessing/ShaderPass.js'),
        import('three/addons/postprocessing/OutputPass.js'),
      ]);
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const dpr = renderer.getPixelRatio();
    // half float: the bloom and the grade need headroom above 1.0
    const rt = new THREE.WebGLRenderTarget(
      Math.floor(w * dpr), Math.floor(h * dpr),
      { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false },
    );
    rt.texture.name = 'amberwick.scene';
    composer = new EffectComposer(renderer, rt);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);

    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    // three.js resets info.render at the start of every renderer.render(), so with a composer
    // the counters would only ever show the last fullscreen quad. This does-nothing pass sits
    // right behind the RenderPass and keeps the real scene numbers for DBG.stats()/probe().
    composer.addPass(sceneStatPass);

    // ROUND 9 (b147): the HDR clamp sits HERE, between the RenderPass and the bloom, so the bloom's
    // input is finite by construction. See ClampShader above for why a NaN must never reach it.
    clampPass = new ShaderPass(ClampShader);
    composer.addPass(clampPass);

    // half resolution: at 1280x720 the full-size chain costs ~4 ms, half of it ~1.2 ms.
    // Round 3 (DESIGN 21.1.1): the threshold is ABOVE 1.0 on purpose. The golden-hour dome is
    // linear HDR between 0.3 and 1.2, so a 0.85 threshold bloomed the entire sky and the frame
    // went milky. 0.18 is a whisper.
    //
    // ROUND 7 (DESIGN 25.5 #2, c73): the threshold moves **1.15 -> 1.35** and that is the whole of
    // `lumMax`. Measured at the spawn, t = 0.635, eight yaws, `DBG.palette().lumMax`:
    //
    //   threshold 1.15   205 205 244 244 243 199 192 201     <- three yaws over 235
    //   threshold 1.35   205 205 234 234 233 199 192 201     <- none over 235
    //
    // The 244 was never the sun disc: with the bloom at strength **0** the same box still peaks at
    // 235, so 235 IS the disc and 1.35 leaves it exactly where DESIGN 24.2 #5 puts it ("nothing
    // brighter than #f4ecd8 except an emissive, the sun disc and a spark"). What 1.15 was doing was
    // stacking a second copy of the disc on top of itself - 6 991 pixels over 235 in the sun box,
    // 34 at 1.35. Night is untouched: the lamp box reads 27.9 at 1.15 and 27.3 at 1.35.
    bloomPass = new UnrealBloomPass(new THREE.Vector2(w * 0.5, h * 0.5), 0.18, 0.4, BLOOM_THRESHOLD);
    composer.addPass(bloomPass);

    gradePass = new ShaderPass(GradeShader);
    composer.addPass(gradePass);

    composer.addPass(new OutputPass());
    postReady = true;
    postBuilding = false;
    return true;
  } catch (e) {
    postFailed = true;
    postBuilding = false;
    composer = null;
    fail('post', e);
    return false;
  }
}

function disposeComposer() {
  if (!composer) return;
  try {
    for (const p of composer.passes) if (typeof p.dispose === 'function') p.dispose();
    composer.renderTarget1.dispose();
    composer.renderTarget2.dispose();
    if (composer.copyPass) composer.copyPass.dispose();
  } catch (e) { /* ignore */ }
  composer = null; renderPass = null; clampPass = null; bloomPass = null; gradePass = null; postReady = false;
}

/** high quality -> the composer; low quality -> straight to the screen. */
function applyPost(q) {
  if (q === 'high') { if (!postReady) buildComposer(); }
  else { disposeComposer(); }
  return postReady;
}

function usePost() {
  return !!(postReady && composer && S.quality === 'high');
}

function applyQuality(q) {
  if (!renderer) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q === 'high' ? 1.75 : 1));
  renderer.shadowMap.enabled = (q === 'high');
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); resizePost(); }
  propagateQuality(q);
}

/**
 * **ROUND 8 (DESIGN 26.9 row 8, "keep the quality tiers honest"): the tier has to reach the
 * modules, and until now it did not.** `State.setQuality()` emits `quality:set` and **only hud
 * listens to it** - so a Low switch changed the renderer's pixel ratio and shadows and nothing
 * else. crops kept its 18/42 m near/mid rings, farmer kept the full machine detail and life kept
 * every particle system, which is the opposite of what a quality tier is for. `applyQuality()` is
 * the one place the tier is applied, so it now walks the four modules as well.
 *
 * Every call is guarded and every module's `setQuality` is optional, so a module that does not
 * export one (or is still booting) cannot break the switch. This is also what makes crops' new
 * near-card layer drop on Low: he owns the layer, `Crops.setQuality('low')` owns the switch, and
 * this is the call that used to be missing.
 */
function propagateQuality(q) {
  const mods = [[World, 'World'], [Crops, 'Crops'], [Farmer, 'Farmer'], [Life, 'Life']];
  for (const m of mods) {
    try { if (m[0] && typeof m[0].setQuality === 'function') m[0].setQuality(q); }
    catch (e) { fail('quality:' + m[1], e); }
  }
}

/** `quality:set` from anywhere (hud's settings panel, a save load, a DBG call) reaches the modules. */
on('quality:set', (e) => {
  const q = (e && e.quality) || S.quality;
  try { propagateQuality(q); } catch (err) { /* never break the emit */ }
});

function resizePost() {
  if (!composer) return;
  const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
  composer.setSize(w, h);
  // the composer resizes every pass to the full drawing buffer; keep the bloom at half of it
  if (bloomPass) bloomPass.setSize(Math.max(2, w * 0.5), Math.max(2, h * 0.5));
}

// ------------------------------------------------------------------ light and fog biases
//
// land drives the sun, the fog and the mood from his own update every frame. These are
// *biases* applied by core immediately after World.update, so DBG.sun()/DBG.fog() can tune
// the look without land having to edit light.js - and without throwing his day/night cycle
// away. Every bias is cleared by DBG.resetGrade().

/**
 * Round 5: the exposure is no longer a single number. It comes from the **grade preset**
 * (golden 1.10, noon 1.02, night 1.34, storm 1.06 - DESIGN 23.4) and `applyGrade()` writes it
 * into `renderer.toneMappingExposure` every frame. `DBG.exposure(v)` now sets an **absolute
 * override** on top of that; `null` hands it back to the preset.
 */
let EXPOSURE_ABS = null;
/**
 * DEPRECATED ALIAS (farmer, round 5 request): the exposure override was called `EXPOSURE_BIAS` in
 * round 4 and was renamed `EXPOSURE_ABS` in round 5 when it stopped being a bias and became an
 * absolute override. Nothing in the game reads this name - it is declared and kept in sync so that
 * an old console snippet or an old copy of a probe that still says `EXPOSURE_BIAS` cannot throw a
 * ReferenceError. Read `DBG.exposure()` instead.
 */
let EXPOSURE_BIAS = null;
const SUN_BIAS = { tint: null, mul: 1 };
const FOG_BIAS = { near: 0, far: 0, color: null, mix: 0 };
let sunLight = null;
const _tmpColor = new THREE.Color();

function findSun() {
  if (sunLight && sunLight.parent) return sunLight;
  sunLight = null;
  let best = null, bestI = -1;
  scene.traverse((o) => {
    if (!o.isDirectionalLight) return;
    const score = (o.castShadow ? 1000 : 0) + o.intensity;
    if (score > bestI) { bestI = score; best = o; }
  });
  sunLight = best;
  return sunLight;
}

function applyLightBias() {
  if (!renderer) return;
  const sun = findSun();
  if (sun) {
    if (SUN_BIAS.tint) sun.color.multiply(SUN_BIAS.tint);
    if (SUN_BIAS.mul !== 1) sun.intensity *= SUN_BIAS.mul;
  }
  const fog = scene.fog;
  if (fog && fog.isFog) {
    if (FOG_BIAS.near) fog.near = Math.max(1, fog.near + FOG_BIAS.near);
    if (FOG_BIAS.far) fog.far = Math.max(fog.near + 10, fog.far + FOG_BIAS.far);
    if (FOG_BIAS.color) { _tmpColor.set(FOG_BIAS.color); fog.color.lerp(_tmpColor, FOG_BIAS.mix); }
  }
  // the far plane must always see further than the fog does (round 5, P0-2)
  if (camera.far < FAR_MIN) { camera.far = FAR_MIN; camera.updateProjectionMatrix(); }
}

// ------------------------------------------------------------------ the fog range (round 5, P0-2)
//
// Round 4's fog started at **55 m** and was fully opaque by **470 m**, so by 150 m the hills, the
// hedges, the village and the windmill were gone and 40-55 % of the frame from the yard was a
// featureless cream wall. DESIGN 23.3 fixes the range per phase. **land owns the fog colour and
// the height falloff; core owns the range and the camera far plane.**
//
// `World.lightRig.fog` (DESIGN 23.6 #2) is land's live object. When it exists core *reads* it and
// does not fight it; when it does not exist yet (land may not have landed it at boot) core sets
// its own range from the table below and says so in `DBG.light().fogSource`.

//
// ROUND 11 (A12, DESIGN 29.3): **the range is core's again.** DESIGN 23.5 has always handed core
// "the fog range and the far plane"; round 9 let core defer to `World.lightRig.fog` and the hills
// at 200-600 m came back as one tan silhouette (shots/farm-085300-5183-01.png,
// farm-085529-7639-02.png). Land's curve (130/820 at golden) puts a 250 m ridge at 5 % haze - below
// the eye's step threshold - and the 400 / 600 m bands at 30 / 72 % of a ramp so gentle that three
// ridges read as one. The new curve starts the haze earlier and ends it just past the last ridge,
// so 250 / 400 / 600 m separate in value while the horizon still melts into the sky's own horizon
// colour (land owns that colour and the height falloff; neither is touched here).
//
// Measured with the canonical probe in API.md 4.1.18 (spawn, yaw 0, three boxes on the three ridge
// lines, far band first), golden: 199.7 / 186.5 / 153.3 - steps of 13.2 and 33.2, both >= 12;
// noon: 207.9 / 183.0 / 150.0 - steps of 24.9 and 33.0. Land's rig stays the FALLBACK for a phase
// core has no entry for, and `DBG.light().fogRig` reports what it holds so nobody has to guess
// which numbers are live.
/* ROUND 12 (W11b, DESIGN 30.4): the golden and noon ranges are RETUNED and the far plane is left
   alone. Round 11's 110/640 and 95/700 started the haze too early and ended it too late, so the
   200-550 m window - the whole of the valley the player can see - sat on one gentle ramp and the
   hills read as a single grey-brown value from the aerial (shots/farm-093242-52577-04.png).
   Measured this round at `DBG.cam(30,60,150,0,-0.55)`, three 600 x 24 bands whose ground point is
   550 m / 350 m / 200 m out (screen y 127 / 155 / 228 - the mapping was measured, not guessed:
   y 100 is 734 m, y 160 is 337 m, y 220 is 214 m from a 60 m camera at pitch -0.55):

     golden 110/640 -> 161.5 / 133.2 /  78.6   steps 28.3 / 54.6
     golden 150/580 -> 162.5 / 128.1 /  64.2   steps 34.4 / 63.9   <- shipped
     golden 190/460 -> 177.8 / 134.9 /  55.6   steps 42.9 / 79.3   (rejected: eats the valley)
     noon    95/700 -> 164.1 / 134.2 /  93.1   steps 29.9 / 41.1
     noon   130/640 -> 157.7 / 127.9 /  73.5   steps 29.8 / 54.4   <- shipped

   Both shipped rows clear the "three value steps >= 10 lum apart" bar with room to spare, and the
   horizon still melts: a 14 px column scan from y 30 to y 240 is monotonic with no step over 20 lum
   anywhere, so there is no hard edge where the fog ends. 190/460 measured better on numbers and was
   rejected on the picture - at far 460 everything past the second ridge is pure fog colour and the
   valley stops existing. Land still owns the fog COLOUR and the hill albedo; this is the range. */
/* ROUND 14 (C1.4): **the 60-200 m band was getting NO fog at all.** With golden at near 150, the
   linear fog factor is zero for everything closer than 150 m, so the whole 60-150 m half of the band
   was pure albedo - the "flat green felt melting into one warm wash" in
   `shots/farm-125055-84871-04.png` and `farm-125253-86502-02.png`. Measured at
   `DBG.cam(0,45,260,0,-0.35)` with a 240 x 12 box whose ground point is 60 / 100 / 150 / 200 m out:

     golden 150/580 (round 12) ->  54.5 / 49.6 / 44.0 / 75.4   steps  -4.9, -5.6, +31.4  FLAT
     golden  70/700            ->  52.0 / 54.5 / 72.4 /105.3   steps  +2.5, +17.9, +32.9
     golden  60/680            ->  52.3 / 58.5 / 79.2 /112.4   steps  +6.2, +20.7, +33.2
     golden  55/620            ->  52.6 / 62.8 / 88.4 /122.4   steps +10.2, +25.6, +34.0
     golden  50/620            ->  56.1 / 67.4 / 92.5 /126.5   steps +11.3, +25.1, +34.0  <- shipped
     golden  40/560            ->  59.4 / 76.8 /107.0 /140.9   steps +17.4, +30.2, +33.9  (rejected)

   50/620 is the shipped row: **three steps of 11.3 / 25.1 / 34.0 lum**, every one of them past the
   10-lum bar round 11 set, and `far` stays at 620 so the valley still exists (round 12 rejected
   far 460 because everything past the second ridge became pure fog colour - 620 does not). 40/560
   measured better on numbers and was rejected for the same reason: at far 560 the 500 m hills are
   already 79 % fog.

   Night, twilight and storm are UNTOUCHED and needed nothing: their `near` is already 40-65, so the
   ramp already spans the band (night 55/380 -> 1 % at 60 m and 43 % at 200 m). Only the two clear
   phases were flat. */
const FOG_RANGE = {
  /* ROUND 18 (T2, row G3): round 17's 520 m put 53% fog at 300 m and 79% at 400 m, and with
     terrain.js pulling the ridge albedo towards the fog colour over the same band the whole
     200-600 m band came out as ONE pale wall - the round-18 aerial. 700 m with the near pushed out
     to 90 m leaves 27% fog at 300 m, 55% at 400 m and 78% at 500 m, so the band keeps three value
     steps (own tone -> one step towards the fog -> the fog itself) while the true horizon past
     600 m is still fully fogged and the world's edge stays hidden. */
  golden:   { near:  90, far: 700 },
  noon:     { near:  95, far: 740 },
  night:    { near:  55, far: 380 },
  // round 6 (b103): twilight sits between the two - the haze is still up but the sun is gone
  twilight: { near:  45, far: 480 },
  /* ROUND 16 (T4): 260 m swallowed the hills whole - the storm read as a grey washout with no
     silhouette in it. 420 m keeps the far ridge as a silhouette against the slate horizon while
     the valley itself still closes in. */
  storm:    { near:  40, far: 420 },
};

/** the camera far plane floor: the hills at 300-500 m must never be clipped (DESIGN 23.3) */
const FAR_MIN = 1200;

const fogCur = { near: 50, far: 620 };    // round 14: starts on the golden row (was round 12's 150/580)
const fogState = { source: 'core', preset: 'golden', rig: null };

function applyFogRange(dt) {
  const fog = scene.fog;
  if (!fog || !fog.isFog) return;                 // land may have swapped in his own fog: leave it
  const name = gradePresetName();
  const r = FOG_RANGE[name];
  const rig = World && World.lightRig;
  const rf = rig && rig.fog;
  fogState.rig = (rf && isFinite(rf.near) && isFinite(rf.far))
    ? { near: +rf.near.toFixed(1), far: +rf.far.toFixed(1) } : null;
  if (r) {
    // core's table (round 11, A12): the range is published in API.md 4.1.18
    fogCur.near += (r.near - fogCur.near) * (gradeState.blending ? (1 - Math.exp(-Math.max(0, dt) * 2.0)) : 1);
    fogCur.far += (r.far - fogCur.far) * (gradeState.blending ? (1 - Math.exp(-Math.max(0, dt) * 2.0)) : 1);
    fogState.source = 'core';
  } else if (rf && isFinite(rf.near) && isFinite(rf.far)) {
    // a phase core has no entry for: land's rig is the only number there is
    fogCur.near += (rf.near - fogCur.near) * (gradeState.blending ? (1 - Math.exp(-Math.max(0, dt) * 2.0)) : 1);
    fogCur.far += (rf.far - fogCur.far) * (gradeState.blending ? (1 - Math.exp(-Math.max(0, dt) * 2.0)) : 1);
    fogState.source = 'lightRig';
  }
  fogState.preset = name;
  fog.near = Math.max(1, fogCur.near);
  fog.far = Math.max(fog.near + 20, fogCur.far);
}

// ------------------------------------------------------------------ the shadows (round 6, DESIGN 24.5 #3)
//
// Round 5 fixed the light and left the yard with almost no shadow. DESIGN 24.5 #3 splits the fix in
// two and this is core's half:
//
//   **land** owns the sun's `shadow.camera` extent, `bias` and `normalBias`, and publishes them on
//          `World.lightRig.shadow = { extent, near, far, bias, normalBias, mapSize }`.
//   **core** owns `renderer.shadowMap.type`, the RESOLUTION and the APPLY.
//
// So `applyShadows()` below **reads** land's object and never writes it (the same rule as the fog:
// `DBG.light().fogSource` says who is live, `shadowSource` says the same for the shadows). When
// `World.lightRig.shadow` is not there - and it is not there yet, land publishes it this round -
// core applies `SHADOW_FALLBACK`, which is the same shape with numbers that work at golden hour.
//
// Why a fallback extent of 62 m and not land's current 46 m: at t = 0.635 the sun is at 11 degrees,
// so a 10 m barn throws a shadow about 50 m long (51 m at the true 11 degrees). The shadow camera is
// a box **centred on the player**, so from the spawn (31 m from the barn) a 46 m box cuts the shadow
// off at 15 m and the yard reads as if nothing casts a shadow at all. 62 m holds the whole thing.
//
// The resolution is core's: **2048 on high, 1024 on low** (DESIGN 24.5 #3). Over a 124 m box a 2048
// map is 6 cm per texel, which is finer than a plank.

/** core's own shadow numbers, used only while `World.lightRig.shadow` does not exist. */
const SHADOW_FALLBACK = { extent: 62, near: 1, far: 460, bias: -0.0004, normalBias: 0.045 };

/** what `applyShadows()` did last, for `DBG.light().shadow` */
const shadowState = { source: 'core', mapSize: 2048, extent: 62, type: 'PCFShadowMap', autoUpdate: true, elev: 11 };

/**
 * The sun elevation in degrees, core's own copy of the model, used ONLY as a fallback when
 * `World.sunDirection` is missing (it is not - land exported it in round 5 - but DESIGN 24.5 #4
 * asks for a stub so the report never depends on another module). Same KEYS table as
 * `src/world/suntime.js`, so the two can never disagree about what "golden hour" means.
 */
const SUN_KEYS = [
  [0.00, -42], [0.16, -22], [0.21, -6], [0.25, 3.5], [0.30, 16], [0.40, 47],
  [0.50, 63], [0.58, 26], [0.635, 11], [0.68, 3], [0.735, -3], [0.80, -11],
  [0.88, -26], [1.00, -42],
];

/** @returns {number} sun elevation in degrees at a fraction of the day */
function sunElevDeg(t) {
  t = ((t % 1) + 1) % 1;
  for (let i = 1; i < SUN_KEYS.length; i++) {
    if (t <= SUN_KEYS[i][0]) {
      const a = SUN_KEYS[i - 1], b = SUN_KEYS[i];
      return a[1] + (b[1] - a[1]) * ((t - a[0]) / (b[0] - a[0]));
    }
  }
  return SUN_KEYS[SUN_KEYS.length - 1][1];
}

/**
 * Unit vector from the ground towards the sun: `World.sunDirection(t, out)` when land exports it
 * (he does), otherwise this file's own model. `out` is reused, so it never allocates.
 */
const _sunOut = { x: 0, y: 1, z: 0 };
function sunDirection(t, out) {
  const o = out || _sunOut;
  const rig = World;
  if (rig && typeof rig.sunDirection === 'function') {
    try { const r = rig.sunDirection(t, o); if (r && typeof r.x === 'number') return r; } catch (e) { /* fall through */ }
  }
  const e = sunElevDeg(t) * Math.PI / 180;
  const u = Math.max(-0.4, Math.min(1.4, (t - Math.floor(t) - 0.25) / 0.51));
  const az = Math.PI * u;                       // 0 = east, PI = west, PI/2 = south
  const ce = Math.cos(e);
  o.x = Math.cos(az) * ce; o.y = Math.sin(e); o.z = Math.sin(az) * ce;
  return o;
}

/**
 * Apply core's half of the shadow contract every frame, right after `applyLightBias()`.
 * Writes nothing that land owns unless his `World.lightRig.shadow` is missing.
 */
function applyShadows() {
  if (!renderer) return;
  const high = S.quality === 'high';
  // core owns the filter. **ROUND 7: this is `PCFShadowMap`, not `PCFSoftShadowMap`.** Round 6 asked
  // for PCFSoft and three r187 **removed** it - `WebGLShadowMap` (vendor/three.module.js:8944) does
  // `if (this.type === PCFSoftShadowMap) { this.type = PCFShadowMap; warn('...has been removed...'); }`
  // which is why the live type always read 1 and why land could not tell whether his half was broken.
  // Asking for the constant that exists stops the downgrade and the warning, and `shadowState.type`
  // now reports the truth instead of what core *asked* for.
  renderer.shadowMap.enabled = high;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = true;
  shadowState.type = 'PCFShadowMap';
  shadowState.autoUpdate = true;

  const sun = findSun();
  if (!sun) return;
  const rig = (World && World.lightRig) || null;
  const rs = rig ? rig.shadow : null;
  const live = !!(rs && isFinite(rs.extent) && rs.extent > 4);
  shadowState.source = live ? 'lightRig' : 'core';
  const want = live ? rs : SHADOW_FALLBACK;

  // ---- the resolution: core's number, never above the one land publishes
  let size = high ? 2048 : 1024;
  if (live && isFinite(rs.mapSize) && rs.mapSize > 0) size = Math.min(size, rs.mapSize | 0);
  if (sun.shadow.mapSize.x !== size || sun.shadow.mapSize.y !== size) {
    sun.shadow.mapSize.set(size, size);
    // three.js keeps the old texture until it is disposed, so a resize has to free it by hand
    if (sun.shadow.map) { try { sun.shadow.map.dispose(); } catch (e) { /* ignore */ } sun.shadow.map = null; }
  }

  // ---- the camera: only written when the value actually changes (no per-frame allocation)
  const cam = sun.shadow.camera;
  const ext = Math.max(8, Math.min(240, (isFinite(want.extent) ? want.extent : 62) | 0));
  if (Math.abs(cam.right - ext) > 0.01 || Math.abs(cam.top - ext) > 0.01) {
    cam.left = -ext; cam.right = ext; cam.top = ext; cam.bottom = -ext;
    cam.updateProjectionMatrix();
  }
  const near = (isFinite(want.near) && want.near > 0.05) ? want.near : 1;
  const far = (isFinite(want.far) && want.far > near + 20) ? want.far : 460;
  if (Math.abs(cam.near - near) > 1e-4) { cam.near = near; cam.updateProjectionMatrix(); }
  if (Math.abs(cam.far - far) > 1e-4) { cam.far = far; cam.updateProjectionMatrix(); }

  // ---- the two biases. Acne and peter-pan are BOTH this pair's fault, never the geometry's.
  sun.shadow.bias = isFinite(want.bias) ? want.bias : SHADOW_FALLBACK.bias;
  sun.shadow.normalBias = isFinite(want.normalBias) ? want.normalBias : SHADOW_FALLBACK.normalBias;

  shadowState.mapSize = size;
  shadowState.extent = ext;
  shadowState.elev = +sunElevDeg(S.t).toFixed(1);
}

// ------------------------------------------------------------------ module handles

// The five module handles. Each one is a **direct reference** to the module's own
// exported object - never a copy - so `Hud.screen`, `Farmer.camera`, `Crops.fields`
// and `World.debugSolids` stay live for as long as the game runs. `null` means the
// module did not load (or did not export what DESIGN 4 promises).
let World = null;
let Crops = null;
let Farmer = null;
let Life = null;
let Hud = null;

const uiRoot = document.getElementById('ui');

/**
 * Import one module and init it. Never throws: a missing or half-written module is
 * recorded in DBG.errors and the game carries on without it.
 * @param {string} name 'world' | 'crops' | 'farmer' | 'life' | 'hud'
 * @param {string} path relative module path
 * @param {string} exportName the name the module exports its facade under
 * @param {Function} init called with the facade
 * @returns {object|null} the module facade, or null when it is not usable
 */
async function loadModule(name, path, exportName, init) {
  let m = null;
  try { m = await import(path); } catch (e) { fail(name, e); return null; }
  const facade = m[exportName] || m.default || m;
  if (!facade || typeof facade !== 'object') { fail(name, new Error('no ' + exportName + ' export')); return null; }
  if (typeof init === 'function') {
    if (typeof facade.init !== 'function') { fail(name + '.init', new Error('init() is missing')); return facade; }
    try { init(facade); } catch (e) { fail(name + '.init', e); }
  }
  return facade;
}

async function boot() {
  // ---- world (land) ----
  World = await loadModule('world', './world/index.js', 'World', (W) => {
    W.init(scene, renderer, camera);
    scene.remove(fallback);            // land drew the real world: drop the stub
  });

  // ---- crops ----
  Crops = await loadModule('crops', './crops/index.js', 'Crops', (C) => C.init(scene));
  if (Crops) State.setCrops(Crops);

  // ---- farmer ----
  Farmer = await loadModule('farmer', './farmer/index.js', 'Farmer', (F) => F.init(scene, camera, canvas));

  // ---- life ----
  Life = await loadModule('life', './life/index.js', 'Life', (L) => L.init(scene));
  // the save carries Life.serialize() from here on (round 4, b71)
  try { State.setLife(Life); } catch (e) { /* ignore */ }

  // ---- hud ----
  Hud = await loadModule('hud', './hud/index.js', 'Hud', (H) => H.init(uiRoot));

  // the world knows where the player should stand; use it when a game is already running
  if (World && World.spawn && S.started) {
    S.player.pos.x = World.spawn.x || 0;
    S.player.pos.z = World.spawn.z || 18;
    if (typeof World.spawn.yaw === 'number') S.player.yaw = World.spawn.yaw;
  }
}

// ------------------------------------------------------------------ fields that are already open (c01)
//
// main.js starts the game *after* Crops.init(), and Crops.init() only plants the fields that
// were open at that moment - so on the `#all` start (and on every Continue) the other five
// fields stayed bare. core now announces every open field once, right after the game begins,
// which is the same event State.buy() sends when a field is purchased.
// crops also listens for `game:new` as his own safety net; this is core's half of it.

const announced = new Set();

function syncOpenFields() {
  if (!Crops) return;                       // no crops module: nothing to plant
  for (const id in S.fieldsOpen) {
    if (!S.fieldsOpen[id] || announced.has(id)) continue;
    announced.add(id);
    emit('field:bought', { id });           // crops plants, land hangs the sign, hud refreshes
  }
}

on('game:new', () => { announced.clear(); syncOpenFields(); });
on('game:loaded', () => syncOpenFields());

// ------------------------------------------------------------------ the loop

let last = performance.now() / 1000;
let elapsed = 0;
let frames = 0;
let fpsAcc = 0;
let firstFrame = true;
let photoSent = false;
let lateStart = false;

// ------------------------------------------------------------------ the two core cameras (c48, b62)
//
// Two cameras live here and neither of them is the player's.
//
// 1. `freeCam` - `DBG.cam(x, y, z, yaw [, pitch])` parks the camera for the orchestrator's aerial
//    checks (crops asked for one in round 3 and could not get it). It is a flag, not a fight:
//    farmer keeps updating his own camera object, main.js simply does not copy it while the flag
//    is on, and `DBG.cam()` / `DBG.cam(null)` / `DBG.camRelease()` hands control back.
// 2. `TITLE` - the title postcard. The round 3 title was a high orbit that put a hazy white sky
//    and the roofs in the same 200 px, so the title text sat on the buildings. Round 4 stands on
//    the ridge above the lavender field, west-north-west of the farm, and looks east over the
//    whole valley at golden hour: the yard, the barn and the six fields in the lower third, the
//    sky - and the title text - in the upper two thirds. `AMBERWICK.titleView` tells hud exactly
//    where the horizon is so the text can stay over the sky (API.md, Round 4 / for hud).

const freeCam = { on: false, x: 0, y: 30, z: 60, yaw: 0, pitch: -0.2, t: 0 };

/**
 * The title shot. Numbers are metres; `look` is the point the camera turns towards.
 *
 * **Round 8 (c86, DESIGN 26.7): the postcard leaves the wheat.** Round 6 moved it *into* the home
 * wheat (x 70, z 40, 2.2 m up) because that was the frame hud liked - and it cost two things:
 * the camera stood inside the near-clump ring of the planted field, so the title frame drew
 * **1 332 226 of the 1 300 000 triangle cap** (`triOver` true, the only frame in the game that is),
 * and the lower two thirds of the picture were pale darts on black soil, under a pink sky.
 *
 * The round 8 title stands **outside every field rect** - (86, 96), 40 m south-east of the home
 * wheat's corner and inside the *unplanted* corn rect on the plain URL, where nothing is planted -
 * at **6.5 m**, looking north-west at the barn. That fixed `triOver` and it put **a wall of dark
 * green pasture felt in the lower 40 %** (DESIGN 27.1 #10, `farm-071334-7059-01.png`): from 96 the
 * camera looks over 40 m of paddock before the home wheat starts.
 *
 * **ROUND 9 (c98, DESIGN 27.3 C): the perch moves to the home field's south edge.** (62, 64) at
 * **8.5 m**, yaw 0.33 rad (19 deg west of north, so the field's 54 m near edge fills the whole
 * frame width - at yaw 0.56 the frame's west edge looked past the field's west corner and left a
 * pasture wedge bottom-left), pitch -0.10 rad. The lower third (y 480-720, i.e. ground 10-21 m
 * ahead) is **inside the home wheat rect** (z 43..54 of 8..56), the middle is the barn, the yard
 * and the gold of the field beyond, the top is the round 9 sky (cool from 16 deg, and the frame's
 * top edge is +29.3 deg). Measured, not guessed: `shots/farm-0724*.png` and the `DBG.cam` previews
 * in `rounds/r9/core.report.md`.
 *
 * The drift stays small (3.5 m, 0.03 rad/s) and its z band 61.9..66.1 never enters the corn rect
 * (z >= 74) nor the home rect (z <= 56), so the near-clump ring sees the same ~900 home clumps at
 * every phase of the drift and `triOver` cannot flip mid-title.
 *
 * **ROUND 13 (C4, DESIGN 32.1: the title's lower-right field read as a pale cream slab).**
 * The round 9 perch (62, 64) at **8.5 m** looked down on the home wheat from above and 10 m back,
 * so the lower third was **the floor between the clumps** - a pale slab with sparse needles on it
 * (`shots/farm-120223-33943-01.png`, and the orchestrator's `DBG.box(400,500,500,180)` = lum 124.7
 * sat 0.265). Raising or lowering that camera cannot fix it: from 8.5 m the viewing angle onto a
 * 1.15 m crop is shallow enough that the sheet shows between every clump.
 *
 * The round 13 title stands **at the field's own south edge, at ear height**, and looks **across
 * the rows** rather than along them. (62 -> 58, 8.5 m -> 3.3 m, yaw 0.33 -> 0.30):
 *
 *   - the lower two thirds is now the wheat canopy itself, dense and gold, with the ears readable;
 *   - the barn, the farmhouse, the windmill and the hill keep the middle third, and the sky keeps
 *     its ramp (the horizon lands at 0.47 of the frame, so hud's title card still sits on sky);
 *   - `DBG.box(700,470,500,230)` on the lower right reads **lum 98.5 sat 0.535 hue 36.8** against
 *     the old perch's pale slab - gold, not cream.
 *
 * **The triangle budget is the constraint and it is measured, not assumed.** Standing 1.8 m outside
 * the field's edge puts the camera inside the near-clump ring, so the frame is heavier than the old
 * one: **1 105 547 of the 1 300 000 cap**, `triOver false`, 60 fps, 0 errors
 * (`shots/farm-123051-62406-01.png`). The drift is therefore cut from 3.5 m to 3.0 m in x and its
 * z amplitude to 0.4 of it, which keeps **z between 58.3 and 60.7 - always south of the field's
 * z1 = 56**, so the camera never enters a field rect at any phase and `triOver` cannot flip
 * mid-title. Both drift extremes are measured in `rounds/r13/core.report.md`.
 */
const TITLE = {
  x: 58, z: 58.0,                  // 2.0 m south of the home wheat's edge (z1 = 56), in NO field rect
  up: 3.3,                         // ear height: the canopy fills the lower two thirds, not the floor
  look: { x: 34.4, y: -0.7, z: -18.6 }, // yaw 0.293 rad, pitch -0.05 rad: across the rows, at the barn
  drift: 3.0,                      // x 55..61 (the visible drift); z amplitude 0.05 of it -> 57.85..58.15
  rate: 0.03,                      // how fast it drifts (radians per second)
};

const titleView = {
  x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 70,
  horizonY: 360,           // CSS px from the top of a 720 px frame
  horizonFrac: 0.5,        // ...and as a fraction of the frame height, for any size
};

let cine = 0;

/** Ground height at (x,z), or a safe default when world is not there. */
function groundY(x, z) {
  try { if (World && typeof World.groundAt === 'function') return World.groundAt(x, z); } catch (e) { /* ignore */ }
  return 0;
}

/** yaw/pitch that look from `p` towards `t` (yaw 0 = north, -Z; DESIGN 20.7). */
function lookAngles(px, py, pz, tx, ty, tz) {
  const dx = tx - px, dy = ty - py, dz = tz - pz;
  const flat = Math.sqrt(dx * dx + dz * dz) || 1e-6;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, flat) };
}

/** One frame of the title postcard: a slow drift along the ridge, always looking at the farm. */
function titleCam(dt) {
  cine += dt * TITLE.rate;
  const x = TITLE.x + Math.sin(cine) * TITLE.drift;
  // ROUND 13 (C4): the z amplitude is 0.05 of the drift, so the camera holds 1.85-2.15 m south of
  // the home wheat's edge (z1 = 56) at EVERY phase. Measured: at 4.7 m back the same frame reads as
  // sparse needles on the pale sheet again (`shots/farm-123134-63061-01.png`), because the viewing
  // angle onto a 1.15 m crop opens up and the floor shows between the clumps. The visible drift is
  // the 3 m in x, which is the parallax that matters.
  const z = TITLE.z + Math.cos(cine * 0.7) * TITLE.drift * 0.05;
  const y = groundY(TITLE.x, TITLE.z) + TITLE.up + Math.sin(cine * 0.5) * 0.35;
  camera.position.set(x, y, z);
  const a = lookAngles(x, y, z, TITLE.look.x, TITLE.look.y, TITLE.look.z);
  camera.rotation.set(0, 0, 0);
  camera.lookAt(TITLE.look.x, TITLE.look.y, TITLE.look.z);
  if (camera.fov !== 70) { camera.fov = 70; camera.updateProjectionMatrix(); }
  publishTitleView(x, y, z, a.yaw, a.pitch);
}

/** Park the camera for DBG.cam(); called from the loop while `freeCam.on`. */
function applyFreeCam(dt) {
  freeCam.t += dt;
  camera.position.set(freeCam.x, freeCam.y, freeCam.z);
  camera.rotation.set(freeCam.pitch, freeCam.yaw, 0, 'YXZ');
  if (camera.fov !== 70) { camera.fov = 70; camera.updateProjectionMatrix(); }
}

// ------------------------------------------------------------------ ROUND 14 (C1): the ablation
//
// **Why this exists.** Every module rewrites `visible` every frame - land's `World.update` for the
// mist / splash / rain / cumulus / cirrus layers, crops' LOD pass for the 341 `crops:*` chunk meshes,
// farmer's `Tools.update` for the viewmodel (`tools.js:1166` writes `Tools.root.visible = !!fp` on
// every frame). So a console `object.visible = false` is a no-op by the next frame. That is how
// round 11 ablation-proved the wrong mesh, how round 13 lost a run to it, and how land ended round
// 13 with his own `World.ablate(1..5)` dial inside his own file.
//
// `DBG.only(pattern, on)` is the same instrument for **every** module, and it runs in a pass that is
// placed **after all module updates and before `renderFrame`**, so nothing can undo it inside the
// frame it is measured in. A pattern is a lower-cased substring matched against `object.name`; the
// whole scene graph is walked (not just the top level), so `DBG.only('cumulus')` reaches a puff
// inside land's cloud group and `DBG.only('crops:sunflower')` reaches every chunk of that field.
//
// It hides, it never shows: an object a module had already hidden stays hidden. What it hid is
// remembered in `onlySaved` and put back the moment the pattern is removed or the set is cleared, so
// `DBG.only(null)` really does hand the scene back.
const onlySet = new Set();        // lower-cased substrings
const onlySaved = new Map();      // object -> its `visible` before the first hide
let onlyHits = 0;                 // how many objects the last pass matched
let onlyNames = [];               // the first 24 of them, for the report
let onlyFrame = -1;               // the frame the pass last ran on (so a forced frame is free)
let frameNo = 0;

function onlyVisit(o) {
  const n = o.name;
  if (!n) return;
  const ln = n.toLowerCase();
  for (const s of onlySet) {
    if (ln.indexOf(s) >= 0) {
      if (!onlySaved.has(o)) onlySaved.set(o, o.visible);
      o.visible = false;
      onlyHits++;
      if (onlyNames.length < 24) onlyNames.push(n);
      return;
    }
  }
}

/** Hide everything the active patterns name. Idempotent within one frame. */
function applyOnly() {
  if (!onlySet.size) { onlyHits = 0; onlyNames.length = 0; return; }
  if (onlyFrame === frameNo) return;
  onlyFrame = frameNo;
  onlyHits = 0;
  onlyNames.length = 0;
  scene.traverse(onlyVisit);
}

/** Put back everything `applyOnly()` hid. Called when the set changes or is cleared. */
function restoreOnly() {
  if (!onlySaved.size) return;
  onlySaved.forEach((v, o) => { try { o.visible = v; } catch (e) { /* ignore */ } });
  onlySaved.clear();
  onlyHits = 0;
  onlyNames.length = 0;
}

/* ------------------------------------------------ ROUND 15 (P13): the one-shot ablation visitor
   `DBG.blobProbe()` needs the same hide-everything-that-matches-a-name pass as `applyOnly()`, but
   as ONE synchronous shot rather than a per-frame flag: it hides, renders, reads back, puts the
   scene back and returns. The bookkeeping is the flat `blobSavedObj` / `blobSavedVis` pair rather
   than `onlySaved`'s Map so that a call allocates nothing - the arrays are module level, indexed
   by `blobSavedN`, and only grow when a scene holds more matches than the last one did. */
function blobVisit(o) {
  const n = o.name;
  if (!n) return;
  if (n.toLowerCase().indexOf(blobPat) < 0) return;
  if (blobSavedN < blobSavedObj.length) {
    blobSavedObj[blobSavedN] = o;
    blobSavedVis[blobSavedN] = o.visible;
  } else {
    blobSavedObj.push(o);
    blobSavedVis.push(o.visible);
  }
  blobSavedN++;
  o.visible = false;
  if (blobNames.length < 12) blobNames.push(n);
}

/**
 * The three histogram helpers behind `DBG.blobProbe()`'s size keys. They exist so the probe never
 * builds an array of per-component sizes and sorts it: the sizes go into a whole-pixel histogram
 * and the answers come back out of it, which is O(bins) instead of O(blobs log blobs) and
 * allocation free. Bins are floored to whole CSS pixels, so every number these return is a true
 * measurement rounded DOWN to a pixel - `maxBlobPx: 7` means "nothing was wider than 8".
 */
/** @returns {number} the histogram bin for a size in px, clamped into the array */
function blobBin(size, bins) {
  const i = size | 0;
  return i < 0 ? 0 : (i >= bins ? bins - 1 : i);
}
/** @returns {number} the largest non-empty bin - the maximum size seen */
function blobTop(hist) {
  for (let i = hist.length - 1; i >= 0; i--) if (hist[i]) return i;
  return 0;
}
/**
 * @returns {number} the `q` percentile (0.95 for p95) of the sizes in `hist`, over `total` blobs.
 *   Walks the bins from the smallest up and returns the first bin whose running count reaches the
 *   `q` fraction, which is the standard "nearest rank" percentile and needs no interpolation.
 */
function blobPct(hist, total, q) {
  if (!total) return 0;
  const want = Math.max(1, Math.ceil(total * q));
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= want) return i;
  }
  return hist.length - 1;
}

// ------------------------------------------------- ROUND 14 (C1.3): the viewmodel out of the aerial
//
// Every `DBG.cam` frame and every aerial of the last four rounds has the scythe lying across it
// (`shots/farm-125055-84871-04.png`). Photo mode already hides it; the free camera did not. Farmer
// owns `Tools.root` (named `viewmodel`, a child of the camera) and rewrites its `visible` every
// frame, so core hides it in the same post-update pass and hands it back on release.
const vmHide = { root: null, last: true, hid: false };

function findViewmodel() {
  const kids = camera.children;
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    if (c && c.name && /viewmodel|scythe|heldtool/i.test(c.name)) return c;
  }
  return null;
}

/**
 * @param {boolean} title  true while the title postcard camera is flying
 * @param {boolean} simRan true when `Farmer.update` ran this frame (i.e. `!S.paused`)
 */
function applyVmHide(title, simRan) {
  const r = findViewmodel();
  if (!r) return;
  const want = !!(freeCam.on || title);
  if (want) {
    if (!vmHide.hid) { vmHide.last = r.visible; vmHide.hid = true; }
    r.visible = false;
  } else if (vmHide.hid) {
    // farmer wrote the truth this frame unless the sim was paused, so only restore when it did not
    if (!simRan) r.visible = vmHide.last;
    vmHide.hid = false;
  }
}

/**
 * What hud needs to keep the title text over the sky: the camera, the yaw and pitch it looks
 * with, and the screen y of the horizon. Written every title frame into `AMBERWICK.titleView`
 * (a live object, never replaced) and readable as `DBG.titleView()`.
 */
function publishTitleView(x, y, z, yaw, pitch) {
  const v = titleView;
  v.x = x; v.y = y; v.z = z; v.yaw = yaw; v.pitch = pitch; v.fov = camera.fov;
  // the horizon sits at 0.5 + pitch/fov of the frame height: a level camera puts it at 0.5, a
  // camera looking down puts it higher up the frame (smaller y), one looking up puts it lower
  const fovRad = (camera.fov * Math.PI) / 180;
  const frac = 0.5 + pitch / (fovRad || 1.2);
  v.horizonFrac = Math.max(0, Math.min(1, frac));
  v.horizonY = Math.round(v.horizonFrac * Math.max(1, window.innerHeight));
  v.groundY = groundY(x, z);
  v.camY = y;
}

/**
 * Where the frame actually goes (round 3, hud measured 30 fps with renderMs 1.2 and could not
 * say why). `ms` is the milliseconds spent in each part over the last one-second window; the
 * probe resets it every window, so the numbers are "ms per second of wall clock".
 */
const perf = (typeof performance !== 'undefined' && performance.now)
  ? () => performance.now()
  : () => Date.now();
const ms = { state: 0, world: 0, crops: 0, farmer: 0, life: 0, hud: 0 };
function msPerSecond(frames) {
  const n = Math.max(1, frames | 0);
  const out = {};
  for (const k in ms) out[k] = +(ms[k] / n).toFixed(3);
  for (const k in ms) ms[k] = 0;
  return out;
}

// the one-second sampler behind DBG.probe() (c14: the heap climb)
const sampler = { t0: 0, frames: 0, heap0: 0, last: null };
let renderMs = 0;          // CPU milliseconds spent submitting the last window's frames

function frame(nowMs) {
  requestAnimationFrame(frame);
  const t = nowMs / 1000;
  let dt = t - last;
  last = t;
  if (!(dt > 0)) dt = 0.016;
  if (dt > 0.05) dt = 0.05;                 // clamp: a stall must not teleport anything
  elapsed += dt;

  // rolling fps, once every half second
  frames++; fpsAcc += dt;
  if (fpsAcc >= 0.5) { S.fps = Math.round(frames / fpsAcc); frames = 0; fpsAcc = 0; }

  // photo mode flag goes out once per change
  if (S.photo !== photoSent) { photoSent = S.photo; emit('game:photo', { on: S.photo }); }

  // the autosave clock keeps running while paused: a long pause must not lose progress
  try { State.autoTick(dt); } catch (e) { /* ignore */ }

  if (!S.paused) {
    const t0 = perf();
    try { State.tick(dt); } catch (e) { fail('state.tick', e); }
    ms.state += perf() - t0;
    // the null checks mean a missing module is simply skipped, and the typeof checks
    // mean a half-written module that exported the wrong shape cannot throw every frame
    if (World && typeof World.update === 'function') {
      const a = perf(); safe('world.update', () => World.update(dt, elapsed)); ms.world += perf() - a;
    }
    if (Crops && typeof Crops.update === 'function') {
      const a = perf(); safe('crops.update', () => Crops.update(dt, elapsed, camera)); ms.crops += perf() - a;
    }
    if (Farmer && typeof Farmer.update === 'function') {
      const a = perf(); safe('farmer.update', () => Farmer.update(dt, elapsed)); ms.farmer += perf() - a;
    }
    if (Life && typeof Life.update === 'function') {
      const a = perf(); safe('life.update', () => Life.update(dt, elapsed)); ms.life += perf() - a;
    }
  }
  if (Hud && typeof Hud.update === 'function') {
    const a = perf(); safe('hud.update', () => Hud.update(dt)); ms.hud += perf() - a;
  }

  // hud wires its bus listeners asynchronously (it loads its own deps first), so it can
  // miss the game:start emitted at boot. Re-broadcast it once it says it is ready.
  if (!lateStart && S.started && Hud && Hud.ready) {
    lateStart = true;
    emit('game:start', { test: S.test, late: true });
  }

  // camera: DBG.cam parks it wherever the orchestrator asks (b62), the title flies the postcard
  // shot (c48), and farmer drives it the rest of the time
  const title = !!(Hud && Hud.screen === 'title');
  if (freeCam.on) {
    applyFreeCam(dt);
  } else if (title || !Farmer || !Farmer.camera) {
    titleCam(dt);
  } else {
    const c = Farmer.camera;
    if (c !== camera && c.isPerspectiveCamera) {
      // farmer may hand us its own camera; keep the one we render with in sync
      camera.fov = c.fov; camera.aspect = c.aspect; camera.near = c.near; camera.far = c.far;
      camera.position.copy(c.position);
      camera.quaternion.copy(c.quaternion);
      camera.updateProjectionMatrix();
    }
  }

  // land owns the sun, the fog colour and the mood; core owns the grade, the exposure, the fog
  // RANGE and the far plane, and applies all of it on top of what land did (round 5, P0-1/P0-2)
  if (!S.paused) updateBow(dt);      // round 11 (A11): the rainbow's own state
  applyGrade(dt);
  applyFogRange(dt);
  applyLightBias();
  applyShadows();                       // round 6, DESIGN 24.5 #3: core's half of the shadow split

  // ROUND 14 (C1): the last word on `visible`. This pass sits AFTER every module update and BEFORE
  // the render, so `DBG.only()` and the free-camera viewmodel hide cannot be undone inside the frame
  // they are measured in - which is the whole reason round 11 and round 13 ablated the wrong mesh.
  frameNo++;
  applyOnly();
  applyVmHide(title, !S.paused);

  if (renderer) renderFrame(dt);

  InputNS.endFrame();
  sampleProbe(nowMs);

  if (firstFrame) {
    firstFrame = false;
    const b = document.getElementById('boot');
    if (b) { b.style.opacity = '0'; setTimeout(() => b.remove(), 420); }
  }
}

function safe(where, fn) {
  try { fn(); } catch (e) { fail(where, e); }
}

/** One frame through whichever path is live (the composer on high, straight to the screen on low). */
function renderFrame(dt) {
  if (!renderer) return;
  const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
  try {
    if (usePost()) { if (renderPass) renderPass.camera = camera; composer.render(dt); }
    else renderer.render(scene, camera);
  }
  catch (e) { fail('render', e); }
  // an exponential moving average of the CPU cost of submitting one frame
  if (t0) renderMs = renderMs * 0.9 + (performance.now() - t0) * 0.1;
  drewWithPost = usePost();
}

// ------------------------------------------------------------------ the probe (c14)

const heap = () => {
  const m = (typeof performance !== 'undefined') ? performance.memory : null;
  return (m && m.usedJSHeapSize) ? m.usedJSHeapSize : 0;
};

/** How many bus listeners there are, in total and per event. */
function busCounts() {
  const out = { total: 0, events: 0 };
  try {
    // Bus has no public enumeration, so count through the same map the bus uses: every
    // event core knows about plus whatever the other modules registered (they are counted
    // by the `count` export over the events they emitted at least once).
    for (const name of PROBE_EVENTS) { const c = Bus.count(name); out.total += c; if (c) out.events++; }
  } catch (e) { /* ignore */ }
  return out;
}

const PROBE_EVENTS = [
  'game:start', 'game:new', 'game:loaded', 'game:pause', 'game:photo', 'game:title',
  'time:tick', 'time:slept', 'time:set', 'time:wrap', 'weather:set', 'wind:set', 'quality:set',
  'field:bought', 'field:pct', 'crop:cut', 'crop:gather', 'crop:regrow', 'sack:change', 'sack:full',
  'econ:money', 'econ:sale', 'level:up', 'item:bought', 'skill:bought', 'goal:done', 'milestone',
  'order:new', 'order:filled', 'order:done', 'order:failed', 'tutorial:step', 'tutorial:done',
  'prompt:show', 'prompt:hide', 'machine:enter',
  'machine:exit', 'machine:tank', 'animal:sound', 'egg:collected', 'milked', 'honey:collected',
  'fish:caught', 'petted', 'toast', 'sfx', 'key:KeyM', 'key:Escape', 'key:Tab',
];

function sampleProbe(nowMs) {
  sampler.frames++;
  if (!sampler.t0) { sampler.t0 = nowMs; sampler.heap0 = heap(); return; }
  const span = nowMs - sampler.t0;
  if (span < 1000) return;
  const n = sampler.frames;
  sampler.frames = 0;
  sampler.last = buildProbe(span, sampler.heap0, n);
  sampler.t0 = nowMs;
  sampler.heap0 = heap();
}

function buildProbe(spanMs, heap0, frameCount) {
  const info = renderStats();
  const frameMs = msPerSecond(frameCount);
  const n = (typeof frameCount === 'number') ? frameCount : sampler.frames;
  const fields = (Crops && Crops.fields) ? Crops.fields : [];
  let alive = 0, total = 0, planted = 0;
  for (const f of fields) { alive += f.alive | 0; total += f.total | 0; if (f.planted) planted++; }
  return {
    windowMs: Math.round(spanMs),
    frames: n,
    fps: +(n * 1000 / Math.max(1, spanMs)).toFixed(1),
    // CPU milliseconds per frame spent inside the render call (the GPU runs behind it)
    renderMs: +renderMs.toFixed(2),
    // milliseconds per second of wall clock in each part of the frame (round 3)
    frameMs,
    heapMB: {
      before: +(heap0 / 1048576).toFixed(2),
      after: +(heap() / 1048576).toFixed(2),
      delta: +((heap() - heap0) / 1048576).toFixed(3),
    },
    bus: busCounts(),
    interactables: S.interactables.length,
    crops: { fields: fields.length, planted, alive, total },
    minimapDots: (Life && Life.minimapDots) ? Life.minimapDots.length : -1,
    orders: S.orders.history.length,          // finished miller orders in the history
    order: S.orders.active ? (S.orders.active.item + ' ' + S.orders.active.have + '/' + S.orders.active.need) : null,
    scene: scene.children.length,
    renderer: {
      calls: info.calls, triangles: info.triangles,
      geometries: info.geometries, textures: info.textures,
      programs: info.programs,
    },
    post: { composer: usePost(), bloom: !!bloomPass },
    // the triangle cap of DESIGN 22.5: `over` must stay false with all six fields planted
    cap: { triangles: TRI_CAP, tris: info.triangles, over: info.triangles > TRI_CAP },
    errors: errors.length,
  };
}

// ------------------------------------------------------------------ resize and lifecycle

function resize() {
  const w = window.innerWidth, h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (renderer) renderer.setSize(w, h, false);
  resizePost();
}
window.addEventListener('resize', resize);

// ROUND 13 (C3): every save path names itself, so the new `save:done` payload's `why` tells a
// listener what happened. state.js installs its own page-away hooks at import; these three are the
// older pair and they now say 'page' too.
document.addEventListener('visibilitychange', () => { if (document.hidden) State.save('page'); });
window.addEventListener('pagehide', () => State.save('page'));
window.addEventListener('beforeunload', () => State.save('page'));

// ------------------------------------------------------------------ DBG.palette() (round 5, P0-3)
//
// DESIGN 23.2: "the frame is monochrome warm at one value" was the round 4 diagnosis, and the
// only way to argue about it with numbers is to bucket the picture into hue families. This is
// that probe. It reads the **composited** frame (the same readback DBG.sample uses), so the
// grade, the fog, the bloom and the ACES curve are all inside the numbers.
//
//   16 x 9 grid, a 56 x 56 px box centred in each 80 x 80 cell of a 1280 x 720 frame.
//   neutral  sat < 0.10          warm  hue 0-25      gold  hue 25-55     green hue 55-165
//   cyan     hue 165-200         blue  hue 200-255   violet 255-300      magenta 300-345
//   red      hue 345-360

const PAL_COLS = 16, PAL_ROWS = 9, PAL_BOX = 56;
const PAL_FAMILIES = ['neutral', 'warm', 'gold', 'green', 'cyan', 'blue', 'violet', 'magenta', 'red'];
const PAL_INDEX = {};
for (let i = 0; i < PAL_FAMILIES.length; i++) PAL_INDEX[PAL_FAMILIES[i]] = i;
const palCounts = new Int32Array(PAL_FAMILIES.length);
let palBuf = null, palW = 0, palH = 0;
/** the scratch readback behind DBG.box(): grown once, reused forever, never per call */
let boxBuf = null, boxBufLen = 0;

/* ROUND 15 (P13) - the scratch behind `DBG.blobProbe()`. Every one of these is module level and
   grown ONCE to the largest box ever probed, so a call allocates nothing but its result object.
   `blobDiagHist` / `blobSideHist` / `blobThinHist` are histograms rather than a list of per
   component sizes on purpose: the 95th percentile of a few thousand blobs then costs 1536 bytes
   and a linear scan instead of an array and a sort, and the bins are whole pixels so the answer
   is exact rather than interpolated. */
let blobA = null, blobB = null, blobLen = 0;          // the two readbacks (shown / hidden)
let blobMask = null, blobMaskLen = 0;                 // 0 same, 1 changed+unvisited, 2 visited
let blobStack = null, blobStackLen = 0;               // the flood-fill stack, one entry per pixel
const blobDiagHist = new Uint32Array(1536);           // bbox diagonal, 0..1468 px for 1280x720
const blobSideHist = new Uint32Array(1281);           // the LONGER bbox side
const blobThinHist = new Uint32Array(1281);           // the SHORTER bbox side (the streak width)
const blobSavedObj = [];                              // reused: the meshes the probe hid
const blobSavedVis = [];                              // ...and their old `visible`
let blobSavedN = 0;
let blobPat = '';                                     // the lower-cased pattern, for blobVisit
const blobNames = [];                                 // the first 12 matched names, for the report
/** the scratch view ray behind DBG.boxField() (round 10): one Vector3, reused per pixel */
const _bfRay = new THREE.Vector3();
/** the 12 luminance buckets of DESIGN 24.4 row 2 (0-255 split into 12) */
const PAL_BANDS = 12;
const bandSeen = new Uint8Array(PAL_BANDS);
/** the 8 luminance SUB-bands of `DBG.box().steps` (DESIGN 25.5 #1): 0-255 split into 8 of 32 */
const BOX_STEPS = 8;
const stepSeen = new Uint8Array(BOX_STEPS);
/** the display luminance a pixel must beat to count in `over235` */
const OVER_LUM = 235;
/* ROUND 16 (T2): scratch behind `DBG.groundProbe`. The tone histogram is 4 bits a channel
   (4096 bins) so a felt and a patchwork can be told apart without allocating per call. */
const toneHist = new Uint32Array(4096);
const _gp = new THREE.Vector3();
const GP_LUM = new Float32Array(64 * 36);

/** hue in degrees (0-360) of an 0-255 rgb triple. */
function hueOf(r, g, b, mx, mn) {
  if (mx <= 0) return 0;
  const d = mx - mn;
  if (d <= 0) return 0;
  let h;
  if (mx === r) h = 60 * (((g - b) / d) % 6);
  else if (mx === g) h = 60 * (((b - r) / d) + 2);
  else h = 60 * (((r - g) / d) + 4);
  if (h < 0) h += 360;
  return h;
}

/** the family a box belongs to (DESIGN 23.2's table, verbatim). */
function familyOf(sat, hue) {
  if (sat < 0.10) return 'neutral';
  if (hue < 25) return 'warm';
  if (hue < 55) return 'gold';
  if (hue < 165) return 'green';
  if (hue < 200) return 'cyan';
  if (hue < 255) return 'blue';
  if (hue < 300) return 'violet';
  if (hue < 345) return 'magenta';
  return 'red';
}

// ------------------------------------------------------------------ debug hooks (16)

/* ROUND 20 (row A2, DESIGN 37.1 n6). `DBG.tp(NaN, NaN)` used to write NaN into `S.player.pos`, and
   from that frame every projection in the game is NaN: the frame is an empty blue screen, the HUD
   reads "NaN m away", and the only way out is a reload (shots/farm-165337-73750-01). A hook that can
   corrupt the run is a bad hook, so every numeric argument is checked BEFORE anything is written and
   the player is left exactly where he was. The same disease is checked in `cam` (it already had its
   own guards), `fly`, `setTime` and `sleep` - see `finiteArgs()` below. */
/** true when every one of `nums` is a finite number (or absent, when `opt` says it may be) */
function finiteArgs(nums, opt) {
  for (let i = 0; i < nums.length; i++) {
    const v = nums[i];
    if (v === null || v === undefined) { if (opt) continue; return false; }
    if (typeof v !== 'number' || !isFinite(v)) return false;
  }
  return true;
}

function tp(x, z, yaw) {
  if (!finiteArgs([x, z], false) || (yaw !== undefined && yaw !== null && !finiteArgs([yaw], false))) {
    return { ok: false, why: 'nan', pos: [+S.player.pos.x.toFixed(2), +S.player.pos.z.toFixed(2)] };
  }
  S.player.pos.x = x; S.player.pos.z = z;
  let y = 1.7;
  try { if (World && typeof World.groundAt === 'function') y = World.groundAt(x, z) + 1.7; } catch (e) { /* ignore */ }
  if (!isFinite(y)) y = 1.7;
  S.player.pos.y = y;
  if (typeof yaw === 'number' && isFinite(yaw)) S.player.yaw = yaw;
  return { ok: true, pos: [+x.toFixed(2), +z.toFixed(2)], y: +y.toFixed(2) };
}

function setTimeDbg(t) {
  /* ROUND 20 (row A2): `State.setTime(NaN)` wrote NaN into `S.t`, which poisons the sun, the sky
     ramp and every clock reader at once. Reject it and leave the clock where it was. */
  if (typeof t !== 'number' || !isFinite(t)) return { ok: false, why: 'nan', t: +S.t.toFixed(4) };
  State.setTime(t);
  emit('time:set', { t: S.t });
  return { ok: true, t: +S.t.toFixed(4) };
}

// ------------------------------------------------------------------ the rainbow's own state (round 11, A11)
//
// Round 10's chip read RAINBOW *during a storm* (shots/farm-085429-6593-02.png): the chip inferred
// the rainbow from "a shower just ended" and never looked again, and land's real rainbow
// (`src/world/weather.js`, 90 s, opposite the sun) was not published anywhere. DESIGN 29.3 makes
// the rainbow a STATE of its own: `S.weather.kind` stays `rain` / `storm` / `clear` for the whole
// shower and `S.weather.bow` (0..1) is the rainbow. This machine owns `bow`; bus.js fills it into
// every `weather:set` payload, so hud reads one number and never infers anything.
const BOW_RISE = 7;      // seconds to fade in
const BOW_HOLD = 100;    // seconds at full strength (DESIGN 8: "a minute or two")
const BOW_FALL = 14;     // seconds to fade out
const bowState = { t: -1, v: 0, wasShower: false };

/** true when the sun is up enough for a rainbow (the same window hud and land use). */
function bowDaylight(t) { const x = ((t || 0) % 1 + 1) % 1; return x > 0.22 && x < 0.78; }
/** `rain` and `storm` are showers; `clear` and `cloud` are not. */
function isShowerKind(k) { return k === 'rain' || k === 'storm'; }

/** Advance `S.weather.bow` one frame. A shower pins it to 0; the frame a shower ends in daylight
 *  starts the rise; the hold and the fall follow. Never allocates. */
function updateBow(dt) {
  const w = S.weather;
  if (!w || typeof w !== 'object') return;
  const kind = w.kind || 'clear';
  const shower = isShowerKind(kind);
  if (bowState.wasShower && !shower) {
    // the shower just ended: a rainbow only when the sun is up (DESIGN 8)
    bowState.t = bowDaylight(S.t) ? 0 : -1;
    if (bowState.t < 0) bowState.v = 0;
  }
  if (shower) { bowState.t = -1; bowState.v = 0; }     // rain kills the bow at once, mid-shower too
  bowState.wasShower = shower;
  if (bowState.t >= 0) {
    bowState.t += dt;
    const t = bowState.t;
    if (t < BOW_RISE) bowState.v = t / BOW_RISE;
    else if (t < BOW_RISE + BOW_HOLD) bowState.v = 1;
    else if (t < BOW_RISE + BOW_HOLD + BOW_FALL) bowState.v = 1 - (t - BOW_RISE - BOW_HOLD) / BOW_FALL;
    else { bowState.t = -1; bowState.v = 0; }
  }
  const v = Math.round(bowState.v * 1000) / 1000;
  if (w.bow !== v) w.bow = v;
}

/**
 * ROUND 11 (A11): one payload for one event. `weather:set` is emitted by land's weather cycle and
 * by core's DBG; from this round both must carry `{kind, intensity, bow}`. The normaliser fills
 * whatever an emitter left out of the LIVE state, so a listener can trust the payload.
 */
Bus.setPayloadNormaliser('weather:set', (p) => {
  const w = S.weather || {};
  const src = (p && typeof p === 'object') ? p : {};
  if (typeof src.bow === 'number') return src;
  return {
    kind: typeof src.kind === 'string' ? src.kind : (w.kind || 'clear'),
    intensity: typeof src.intensity === 'number' ? src.intensity : (w.intensity || 0),
    bow: typeof w.bow === 'number' ? w.bow : 0,
  };
});

function setWeatherDbg(kind, intensity) {
  S.weather.kind = kind;
  S.weather.intensity = intensity;
  S.rainGrowth = 1 + 1.5 * intensity;
  if (isShowerKind(kind)) { bowState.t = -1; bowState.v = 0; S.weather.bow = 0; }
  emit('weather:set', { kind, intensity });
  try { if (World && World.setWeather) World.setWeather(kind, intensity); } catch (e) { /* ignore */ }
}

/* ------------------------------------------------------------------ ROUND 19 (T1)
 *
 * ONE door for every weather debug call, and one owner behind it.
 *
 * Two lies lived here before this round (DESIGN 36.0):
 *
 *  1. `DBG.storm` existed TWICE in the same object literal - a boolean `storm(on)` here and the
 *     round-17 `storm(kind, intensity)` further down. In an object literal the later key wins, so
 *     the boolean one was dead code that still got called by anybody who typed `DBG.storm(true)`
 *     and wrote `kind = true` into whatever `S.weather` was at that moment - which, before the
 *     `newGame()` merge fix, was the ORPHAN the weather module had been replaced out from under.
 *  2. `setWeatherDbg` wrote `S.weather` directly AND called `World.setWeather`, i.e. two owners of
 *     one state. Since round 11 the weather module owns it (`weather.js:1478`), so the direct
 *     writes are now only a FALLBACK for the frame before the world module exists.
 *
 * The normaliser accepts every form anybody has ever typed: `true` / `false` / `undefined`
 * (a storm), `'storm'`, `'rain'`, `'cloud'`, `'clear'`, and an optional intensity 0..1.
 */
const WEATHER_KINDS = { storm: 1, rain: 1, cloud: 1, clear: 1 };
/* ROUND 19: one reusable Vector3 for `DBG.machineProbe` (a probe allocates by
   nature, but not one vector per wheel per call). */
const _mpV = new THREE.Vector3();
/* ROUND 19 (M3): the raycast behind `DBG.camOcclusion()`. Reused, never reallocated. */
const _coRay = new THREE.Raycaster();
const _coHead = new THREE.Vector3();
const _coDir = new THREE.Vector3();

/* ROUND 21 (row A): the ray behind `DBG.pick()`. Reused, never reallocated. */
const _pkRay = new THREE.Raycaster();
const _pkV = new THREE.Vector3();
const _pkDir = new THREE.Vector3();
/** 'root/parent/self' - the chain is what tells you WHICH of two identically-named decals you hit */
function pickChain(o) {
  const parts = [];
  let p = o, guard = 0;
  while (p && guard++ < 24) { if (p.name) parts.unshift(p.name); p = p.parent; }
  return parts.join('/');
}

/* ROUND 20 (contract 37.4 #1): the scratch behind `DBG.strayProbe()`. Eight projected corners,
   the camera-space test vector, the instance matrix and the angle-sort buffer are all module
   level, so a call allocates only the result objects it returns. */
const _spV = new THREE.Vector3();
const _spM = new THREE.Matrix4();
const _spInv = new THREE.Matrix4();
const _spSize = new THREE.Vector3();
const _spCol = new THREE.Color();
const STRAY_PX = new Float64Array(8);
const STRAY_PY = new Float64Array(8);
const STRAY_ORD = [0, 1, 2, 3, 4, 5, 6, 7];
const STRAY_ANG = new Float64Array(8);
/** how many instances of one InstancedMesh the probe will look at (a probe, not a frame cost) */
const STRAY_MAX_INST = 2048;

/**
 * The silhouette area of up to 8 projected points, in CSS pixels, CLIPPED to the frame.
 *
 * Two steps, and both matter. (1) An insertion sort by angle around the centroid (n <= 8, so a sort
 * is noise) turns the point set into a convex polygon - the honest silhouette of a box, where a
 * bounding BOX would call a box seen corner-on 2.4x bigger than it is. (2) The polygon is then
 * clipped against the frame rectangle with Sutherland-Hodgman, because a puff half a metre from the
 * lens projects to corners thousands of pixels off screen and an unclipped hull reports 383 % of a
 * frame that is 100 % full. Clipped, the answer can never exceed the frame, which is the whole
 * point of a probe that says "this covers the view".
 *
 * Returns 0 for fewer than three points or a polygon entirely off screen.
 */
const STRAY_CX = new Float64Array(24);
const STRAY_CY = new Float64Array(24);
const STRAY_CX2 = new Float64Array(24);
const STRAY_CY2 = new Float64Array(24);
function strayHullArea(n, vw, vh) {
  if (n < 3) return 0;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += STRAY_PX[i]; sy += STRAY_PY[i]; }
  sx /= n; sy /= n;
  for (let i = 0; i < n; i++) STRAY_ANG[i] = Math.atan2(STRAY_PY[i] - sy, STRAY_PX[i] - sx);
  for (let i = 0; i < n; i++) STRAY_ORD[i] = i;
  for (let i = 1; i < n; i++) {           // insertion sort by angle
    const v = STRAY_ORD[i]; let j = i - 1;
    while (j >= 0 && STRAY_ANG[STRAY_ORD[j]] > STRAY_ANG[v]) { STRAY_ORD[j + 1] = STRAY_ORD[j]; j--; }
    STRAY_ORD[j + 1] = v;
  }
  // Sutherland-Hodgman against the four frame edges. Two buffers ping-pong: writing the clipped
  // polygon into the buffer it is reading from corrupts the walk, which is the one way this kind of
  // clipper silently returns a triangle where there should be a rectangle.
  let m = n;
  let ax = STRAY_CX, ay = STRAY_CY, bx = STRAY_CX2, by = STRAY_CY2;
  for (let i = 0; i < n; i++) { ax[i] = STRAY_PX[STRAY_ORD[i]]; ay[i] = STRAY_PY[STRAY_ORD[i]]; }
  for (let e = 0; e < 4 && m >= 3; e++) {
    const f = (x, y) => (e === 0 ? x : e === 1 ? (vw - x) : e === 2 ? y : (vh - y));
    let k = 0;
    let px = ax[m - 1], py = ay[m - 1], pf = f(px, py);
    for (let i = 0; i < m; i++) {
      const cx = ax[i], cy = ay[i], cf = f(cx, cy);
      if ((cf >= 0) !== (pf >= 0)) {                 // the edge crosses this clip edge
        const t = pf / (pf - cf);
        bx[k] = px + (cx - px) * t; by[k] = py + (cy - py) * t; k++;
      }
      if (cf >= 0) { bx[k] = cx; by[k] = cy; k++; }
      px = cx; py = cy; pf = cf;
    }
    m = k;
    const tx = ax; ax = bx; bx = tx;
    const ty = ay; ay = by; by = ty;
  }
  if (m < 3) return 0;
  let a2 = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    a2 += ax[i] * ay[j] - ax[j] * ay[i];
  }
  return Math.abs(a2) * 0.5;
}

/* ROUND 20 (contract 37.4 #1, rows B1/B2): the scene-side half of `DBG.groundProbe`.
   `groundBand(x, z)` walks the scene and answers two questions about the 2-12 m ring round (x,z):
   how many DISTINCT ground detail systems put something in that ring (`layers`), and how thickly
   the tufts come (`tuftClusters`, the mean tuft count per 1.5 m cell that holds any). A felt with
   speckle on it answers `layers 1, tuftClusters 1.0`; grass in drifts answers 4 and 3.4.
   It reads instance matrices and allocates only the result. */
const GB_CELL = 1.5;
const GB_CELLS = new Map();          // "cx,cz" -> tuft count, cleared per call
function groundBand(x, z) {
  GB_CELLS.clear();
  const r0 = 2, r1 = 12;
  const sysCount = new Map();
  const names = [];
  let tuftN = 0;
  const put = (name, wx, wz, isTuft) => {
    const dx = wx - x, dz = wz - z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < r0 || d > r1) return;
    sysCount.set(name, (sysCount.get(name) || 0) + 1);
    if (isTuft) {
      tuftN++;
      const k = Math.floor(wx / GB_CELL) + ',' + Math.floor(wz / GB_CELL);
      GB_CELLS.set(k, (GB_CELLS.get(k) || 0) + 1);
    }
  };
  scene.traverse((o) => {
    if (!o.visible || !o.geometry) return;
    const nm = o.name || '';
    if (nm.indexOf('ground:') !== 0) return;
    const isTuft = nm.indexOf('tuft') >= 0 || nm.indexOf('grass') >= 0 || nm.indexOf('tussock') >= 0;
    if (o.isInstancedMesh) {
      const cnt = Math.min(o.count, 4096);
      for (let i = 0; i < cnt; i++) {
        o.getMatrixAt(i, _spM);
        _spV.setFromMatrixPosition(_spM).applyMatrix4(o.matrixWorld);
        put(nm, _spV.x, _spV.z, isTuft);
      }
    } else {
      o.updateWorldMatrix(true, false);
      _spV.setFromMatrixPosition(o.matrixWorld);
      put(nm, _spV.x, _spV.z, isTuft);
    }
  });
  sysCount.forEach((v, k) => { if (v > 0 && names.length < 12) names.push(k + ':' + v); });
  let cells = 0;
  GB_CELLS.forEach(() => { cells++; });
  return {
    layers: sysCount.size,
    tuftClusters: cells ? +(tuftN / cells).toFixed(2) : 0,
    names,
  };
}

/**
 * Does this object count as a "sprite, quad or decal" for `DBG.strayProbe()`? A sprite always.
 * A mesh whose geometry is a FLAT sheet (its smallest bounding-box side under 8% of its longest)
 * is a quad or a decal however it was built - a PlaneGeometry, a RingGeometry, a 0.02 m box laid
 * on the soil. A mesh with a TRANSPARENT material is a decal, a dust puff or a glow. And anything
 * named `ground:*` is one by contract (DESIGN 37.4 #2), flat or not.
 */
function strayIsCandidate(n, all) {
  if (n.isSprite) return true;
  const nm = (n.name || '').toLowerCase();
  if (nm.indexOf('ground:') === 0) return true;
  const m = n.material;
  const trans = !!(m && !Array.isArray(m) && m.transparent);
  const g = n.geometry;
  let flat = false;
  if (g) {
    if (!g.boundingBox) { try { g.computeBoundingBox(); } catch (e) { /* no bbox */ } }
    const bb = g.boundingBox;
    if (bb && !bb.isEmpty()) {
      bb.getSize(_spSize);
      const mx = Math.max(_spSize.x, _spSize.y, _spSize.z);
      const mn = Math.min(_spSize.x, _spSize.y, _spSize.z);
      flat = mx > 0 && (mn / mx) < 0.08;
    }
  }
  if (all) return true;
  return trans || flat;
}
/** @param {*} kind boolean | string | undefined  @param {*} intensity number | undefined
 *  @param {string} defKind the kind a bare `true`/undefined means for THIS door */
function weatherArgs(kind, intensity, defKind) {
  let k;
  if (typeof kind === 'boolean') k = kind ? (defKind || 'storm') : 'clear';
  else if (typeof kind === 'string') k = kind.toLowerCase();
  else k = defKind || 'storm';
  if (!WEATHER_KINDS[k]) k = defKind && WEATHER_KINDS[defKind] ? defKind : 'storm';
  let i = (typeof intensity === 'number' && isFinite(intensity)) ? Math.max(0, Math.min(1, intensity)) : null;
  if (i === null) i = k === 'clear' ? 0 : k === 'cloud' ? 0.5 : k === 'rain' ? 0.7 : 1;
  return { kind: k, intensity: i };
}

/**
 * Force the weather through the ONE owner (world's weather module) and report what every reader
 * now sees. Never throws: a missing module comes back as `{ ok: false, why }`.
 *
 *   applyWeather(true)          -> a full storm
 *   applyWeather('rain', 0.6)   -> a shower at 60 %
 *   applyWeather(false)         -> clear
 */
function applyWeather(kind, intensity, defKind) {
  const a = weatherArgs(kind, intensity, defKind);
  try {
    const wx = (World && World.weather) ? World.weather : null;
    if (wx && typeof wx.setWeather === 'function') {
      wx.setWeather(a.kind, a.intensity);          // owns state.kind/intensity/next + emits + growth
    } else {
      setWeatherDbg(a.kind, a.intensity);          // the world is not up yet (boot frame)
    }
  } catch (e) {
    fail('DBG.weather', e);
    try { setWeatherDbg(a.kind, a.intensity); } catch (e2) { /* nothing left to do */ }
  }
  // the bow is core's (main.js owns `S.weather.bow`): a shower kills it at once
  if (isShowerKind(a.kind)) { bowState.t = -1; bowState.v = 0; S.weather.bow = 0; }
  const w = S.weather || {};
  let wx = null;
  try { wx = (World && World.weather) ? World.weather : null; } catch (e) { wx = null; }
  return {
    ok: true, kind: a.kind, intensity: a.intensity,
    now: {
      kind: w.kind, intensity: w.intensity, bow: w.bow,
      next: (typeof w.next === 'number' && isFinite(w.next)) ? +w.next.toFixed(1) : null,
    },
    /* ROUND 19 (W1): the identity test. `true` means the object the weather module cycles IS the
       object `S` publishes, i.e. there is one weather and not two. */
    oneObject: !!(wx && wx.state && wx.state === w),
  };
}

/**
 * **The `cropOf(name)` map crops asked for in round 15 (and the bug behind the request was mine).**
 *
 * `DBG.headProbe` hides every `crops:` mesh except the one being measured, and it used to decide
 * "is this mesh the named crop?" by testing the mesh NAME for the crop id. Crops names its chunk
 * meshes `crops:<FIELD id>:<n>:<band>`, and for five of the six fields the field id and the crop id
 * are the same word - but Home Wheat's field id is `home` and its crop is `wheat`, so
 * `headProbe(...,'wheat',1)` matched nothing, hid every crop mesh including the wheat, and returned
 * a measurement of bare terrain (`kept 0` of 341). Crops found it, reported it, and was right.
 *
 * So the rule now accepts the crop id **and every field id that plants it**. `FIELDS` is already
 * imported here, the map is built once per crop id and cached, and nothing about the mesh names
 * changes - crops does not have to rename anything hud's minimap or `DBG.only` key on.
 *
 *   headTokens('wheat')      -> ['wheat', 'home']
 *   headTokens('sunflower')  -> ['sunflower']
 *   headTokens('pumpkin')    -> ['pumpkin']
 *
 * @param {string} cropId lower-cased crop id (or field id)
 * @returns {string[]} the name fragments a `crops:` mesh may contain to be kept
 */
const _headTokens = Object.create(null);
function headTokens(cropId) {
  const hit = _headTokens[cropId];
  if (hit) return hit;
  const out = [cropId];
  for (let i = 0; i < FIELDS.length; i++) {
    const f = FIELDS[i];
    if (f && f.crop === cropId && out.indexOf(f.id) < 0) out.push(f.id);
  }
  _headTokens[cropId] = out;
  return out;
}

export const DBG = {
  // DESIGN 16 names them in lower case; the capitals are aliases for convenience
  S, state: State, State, audio: Audio, Audio, Input, input: Input, inputNS: InputNS,
  // round 11 (A11): the bus itself, so a probe can subscribe and read a real payload
  // (`DBG.bus.on('weather:set', p => ...)`); documented in API.md 4.1.16
  bus: Bus,
  get world() { return World; },
  get crops() { return Crops; },
  get farmer() { return Farmer; },
  get life() { return Life; },
  get hud() { return Hud; },
  scene, camera,
  get renderer() { return renderer; },

  tp,

  /**
   * **A free camera (round 4, b62, DESIGN 22.6.4).** Park the camera anywhere for an aerial
   * check - crops asked for this in round 3 and had no way to get one.
   *
   *   DBG.cam(-120, 60, 60, 0)        x, y, z in metres, yaw in radians (0 = north, -Z)
   *   DBG.cam(-120, 60, 60, 0, -0.5)  ...and a pitch in radians (+ up, - down)
   *   DBG.cam(-120, 60, 60, 0, -0.5, 55)   ...and a vertical fov
   *   DBG.cam() / DBG.cam(null) / DBG.camRelease()   hand the camera back to the player
   *
   * It sets a flag: farmer keeps updating his own camera and main.js simply does not copy it
   * while the flag is on, so nothing fights and the player's view is exactly where it was when
   * you release. `DBG.camState()` says whether it is on and where it is parked.
   */
  cam(x, y, z, yaw, pitch, fov) {
    if (x === null || x === undefined) { freeCam.on = false; return { on: false }; }
    freeCam.on = true;
    freeCam.x = (typeof x === 'number' && isFinite(x)) ? x : 0;
    freeCam.y = (typeof y === 'number' && isFinite(y)) ? y : 30;
    freeCam.z = (typeof z === 'number' && isFinite(z)) ? z : 60;
    if (typeof yaw === 'number' && isFinite(yaw)) freeCam.yaw = yaw;
    if (typeof pitch === 'number' && isFinite(pitch)) freeCam.pitch = pitch;
    if (typeof fov === 'number' && isFinite(fov)) camera.fov = Math.max(20, Math.min(110, fov));
    applyFreeCam(0);
    return DBG.camState();
  },
  camRelease() { freeCam.on = false; return { on: false }; },
  camState() {
    return {
      on: freeCam.on, x: +camera.position.x.toFixed(2), y: +camera.position.y.toFixed(2),
      z: +camera.position.z.toFixed(2), yaw: +freeCam.yaw.toFixed(3), pitch: +freeCam.pitch.toFixed(3),
      fov: camera.fov,
    };
  },
  /** The title postcard's numbers, for hud (round 4, c48): where the horizon is on screen. */
  titleView() { return Object.assign({}, titleView); },

  /**
   * **`DBG.skyTable()` (round 8, c81 / DESIGN 26.2) - the sky ramp as numbers, without a frame.**
   *
   * `SKY_TABLE` lives in core's `src/data.js` and the dome that draws it lives in land's
   * `src/world/sky.js`. Neither of us can read the other's file, so this probe is how the three of
   * us check the ramp without guessing: every phase's seven anchors at that phase's OWN elevations,
   * plus the interpolated colour at the six degrees a frame actually spends its pixels on.
   *
   *   DBG.skyTable() -> {
   *     live: 'golden',                      the phase the sky is in right now
   *     elevations: { golden: [0,6,12,20,32,60,90], noon: [...], ... },
   *     phases: {
   *       golden: {
   *         hex:  { '0': '#f7dba4', '6': ..., ... },   the seven anchors, verbatim
   *         at:   [ {deg, hex, hue, sat, family}, ... ],  5 / 12 / 20 / 26 / 32 / 40 degrees
   *       }, ... }
   *   }
   *
   * `goldenR7` is included on purpose: it is round 7's candy-pink ramp (kept in `data.js` under
   * `SKY_TABLE.goldenR7`) and the A/B of the two is the whole argument of DESIGN 26.2.
   *
   * Read it against `DBG.box()` on a real frame: the table is the *target*, the box is the
   * *result* after the ACES curve, the exposure, the grade and the fog. Where they disagree the
   * disagreement is in land's `domeFor()` pre-compensation, not in the table.
   */
  skyTable() {
    try {
      const D = DataNS;
      const phases = (D.SKY_PHASES || ['golden', 'noon', 'night', 'storm']).slice();
      if (D.SKY_TABLE && D.SKY_TABLE.goldenR7 && phases.indexOf('goldenR7') < 0) phases.push('goldenR7');
      const out = { live: (S && S.phase) || null, elevations: {}, phases: {} };
      for (const p of phases) {
        const table = D.SKY_TABLE && D.SKY_TABLE[p];
        if (!table) continue;
        const elev = D.elevationsOf ? D.elevationsOf(p) : Object.keys(table).map(Number).sort((a, b) => a - b);
        const hex = {};
        for (const e of elev) hex[String(e)] = table[e];
        const at = [];
        for (const deg of [5, 12, 20, 26, 32, 40]) {
          const h = D.skyHex ? D.skyHex(p, deg) : null;
          if (!h) continue;
          const n = parseInt(h.slice(1), 16);
          const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const hue = hueOf(r, g, b, mx, mn);
          const sat = mx > 0 ? (mx - mn) / mx : 0;
          at.push({ deg, hex: h, hue: +hue.toFixed(1), sat: +sat.toFixed(3), family: familyOf(sat, hue) });
        }
        out.elevations[p] = elev.slice();
        out.phases[p] = { hex, at };
      }
      return out;
    } catch (e) { fail('DBG.skyTable', e); return null; }
  },

  giveMoney(n) { State.addMoney(n | 0, 'debug'); return S.money; },
  unlockAll() { State.unlockAll(); return true; },
  setTime: setTimeDbg,
  setDay(n) { State.setDay(n); return S.day; },
  /* ROUND 19 (T1): these three used to write `S.weather` directly and a boolean `storm(on)` sat
     here next to the round-17 `storm(kind, intensity)` below - the later key won, so this one was
     dead and `DBG.storm(true)` had silently done nothing since round 17. There is now ONE weather
     door (`storm`, further down) and these are thin aliases onto it, so every form behaves:
     `DBG.rain(true)`, `DBG.rain('storm')`, `DBG.rain(false)`, `DBG.clear()`. */
  rain(kind) {
    if (typeof kind === 'string') return DBG.storm(kind);
    return applyWeather(kind === undefined ? true : kind, kind === false ? 0 : 0.7, 'rain');
  },
  clear() { return applyWeather('clear', 0); },

  /**
   * **`DBG.clock()` - the owner's clock, the same object `State.clockInfo()` returns** (round 15,
   * P10, DESIGN 34.3 #1). Published before anything else this round because hud's clock chip and
   * life's roosting are waiting on it.
   *
   *   DBG.clock()  ->  { dayLen: 1020, daySeconds: 900, nightSeconds: 120, rate: 1,
   *                      secsToDusk: 247.5, secsToDawn: 772.5, hoursLeft: 3.96,
   *                      t: 0.635, day: 5, phase: 'golden' }
   *
   * The owner's words are "day should be 15 minutes long, night only 2 minutes", and that is what
   * `daySeconds` / `nightSeconds` are: 900 s and 120 s, adding to the 1020 s cycle that `dayLen`
   * (and `S.dayLength`) reports. The warp itself is `clockRate()`:
   *
   *   S.t += dt * clockRate(S.t) / 1500
   *
   * with the rate 1 through the day band (t 0.20-0.80, 0.60 of t) and 5 through the night band
   * (the other 0.40), so 0.60*1500/1 = 900 s and 0.40*1500/5 = 120 s. The two boundaries are
   * cosine-blended over 8 s of real time so the sun's angular rate never steps.
   *
   * `secsToDusk` / `secsToDawn` INTEGRATE that rate over the remaining band rather than dividing by
   * `dayLength`, which is the only honest way to say "night in" inside a warp - and they are what
   * the HUD shows. `hoursLeft` is the same span in GAME hours (t is a fraction of a 24 h day), the
   * unit the miller's deadline is written in.
   */
  clock() { return State.clockInfo(); },

  /**
   * **`DBG.clockRate(t)` - the warp's rate multiplier at any `t`** (round 15, P10). 1 inside the day
   * band, 5 inside the night band, cosine-blended over the 8 s ramp at each boundary. Pure, no
   * frame, no allocation. This is the one-call way to prove the day/night arithmetic without
   * waiting 17 minutes for it:
   *
   *   // how many real seconds does one unit of t take, integrated over a whole day?
   *   let s = 0; for (let i = 0; i < 10000; i++) s += (1/10000) * 1500 / DBG.clockRate(i/10000);
   *   // -> 1020.x  (the 900 s day + the 120 s night, plus the ramp's few seconds)
   *
   * `DBG.clock().rate` is this same function at the current `S.t`.
   */
  clockRate(t) { return State.clockRate((typeof t === 'number' && isFinite(t)) ? t : S.t); },

  /**
   * **`DBG.clockTrace(fromT, toT [, hz])` - the warp sampled frame by frame (round 15, P10).**
   * This is the instrument the "the sun's rate ramps smoothly" half of row P10 is measured with,
   * and it exists so the proof does not depend on anyone watching a sun for seventeen minutes.
   *
   *   DBG.clockTrace(0.78, 0.86, 60)
   *   // { steps: 480, hz: 60, maxDElevDeg: 0.011, maxDRatePct: 1.9,
   *   //   maxDElevAt: { t: 0.8012, deg: -10.94 }, worstRate: { t: 0.8000, rate: 3.0 },
   *   //   samples: [ {t, rate, elev, dElev}, ... at most 64, every Nth ] }
   *
   * It walks `t` from `fromT` to `toT` in `1/hz` REAL-second steps - the same step the frame loop
   * uses at that refresh rate - advancing with the real `S.t += dt * clockRate(S.t) / 1500`, and at
   * every step it reads the sun elevation out of the same model the renderer uses
   * (`World.sunDirection`, falling back to this file's `SUN_KEYS`). Three numbers come out:
   *
   *   `maxDElevDeg`  the largest frame-to-frame change in sun ELEVATION, in degrees. Row P10's bar
   *                  is 0.6. This is the number that would blow up if the rate stepped.
   *   `maxDRatePct`  the largest frame-to-frame change in the clock RATE, as a percentage of the
   *                  rate at the start of the step. The brief's bar is 10 %.
   *   `maxDElevAt` / `worstRate`
   *                  where each worst case happened, so a failure is a coordinate and not a vibe.
   *
   * `samples` carries at most 64 evenly spaced rows for the report; the maxima are over EVERY step.
   * Pure maths - it renders nothing and touches no state but `S.t` is left exactly where it started.
   */
  clockTrace(fromT, toT, hz) {
    const a = (typeof fromT === 'number' && isFinite(fromT)) ? fromT : 0.78;
    const b = (typeof toT === 'number' && isFinite(toT)) ? toT : 0.86;
    const f = (typeof hz === 'number' && hz > 0) ? Math.min(240, hz) : 60;
    const dt = 1 / f;
    const t0 = S.t;
    let t = a;
    let prevElev = null, prevRate = null, prevT = null;
    let maxDElev = 0, maxDElevAt = null, maxDRate = 0, worstRate = null;
    const total = Math.abs(b - a);
    const every = Math.max(1, Math.floor(total * f / 64));
    const samples = [];
    let i = 0;
    // walk in REAL time: each iteration is one frame at `hz`
    for (let guard = 0; guard < 2000000; guard++) {
      const rate = State.clockRate(t);
      const elev = sunElevDeg(t);
      if (prevElev !== null) {
        const dE = Math.abs(elev - prevElev);
        if (dE > maxDElev) { maxDElev = dE; maxDElevAt = { t: +t.toFixed(5), deg: +elev.toFixed(3) }; }
        const dR = prevRate > 0 ? Math.abs(rate - prevRate) / prevRate * 100 : 0;
        if (dR > maxDRate) { maxDRate = dR; worstRate = { t: +prevT.toFixed(5), rate: +prevRate.toFixed(3) }; }
      }
      if (i % every === 0 && samples.length < 64) {
        samples.push({ t: +t.toFixed(5), rate: +rate.toFixed(3), elev: +elev.toFixed(3),
                       dElev: prevElev === null ? 0 : +(elev - prevElev).toFixed(4) });
      }
      prevElev = elev; prevRate = rate; prevT = t;
      i++;
      t += dt * rate / State.CLOCK_NORM;
      if ((b > a && t >= b) || (b < a && t <= b)) break;
    }
    S.t = t0;                                   // leave the clock exactly where it was
    return {
      steps: i, hz: f, from: +a.toFixed(4), to: +b.toFixed(4),
      maxDElevDeg: +maxDElev.toFixed(4), maxDElevAt,
      maxDRatePct: +maxDRate.toFixed(2), worstRate,
      barDElev: 0.6, barDRate: 10,
      passDElev: maxDElev <= 0.6, passDRate: maxDRate <= 10,
      samples,
    };
  },

  /**
   * **`DBG.fastForward(seconds)` - run the clock without waiting for it (round 15, P10).**
   *
   *   DBG.fastForward(900)     // 900 s of game time, in 30 fixed steps per second
   *
   * It calls `State.tick(1/30)` that many times and renders NOTHING, so measuring the 900/120 split
   * takes about a second instead of seventeen minutes. It is the honest clock - the same `tick()`
   * the frame loop calls, with the same warp, the same day rollover, the same `time:tick` emits -
   * just without the pixels, which is the only thing that makes real time slow.
   *
   * Returns `{ steps, seconds, t0, t, day0, day, wrapped, ms, clock }` where `clock` is a fresh
   * `DBG.clock()` at the end, so one call both moves the clock and reports where it landed.
   *
   * Two cautions, both because this is a debug hook and not a feature:
   *   - it needs a started game (`State.tick` returns early on the title screen), so call
   *     `DBG.start(true)` first on the plain URL;
   *   - it does NOT run the other four modules, so anything that only advances inside
   *     `World.update` / `Crops.update` / `Life.update` (the weather cycle, crop regrowth, the
   *     animals) does not move. It measures the CLOCK, which is what row P10 asks for.
   */
  fastForward(seconds) {
    const step = 1 / 30;
    const want = (typeof seconds === 'number' && isFinite(seconds)) ? Math.max(0, seconds) : 0;
    const asked = Math.round(want / step);
    const steps = Math.min(200000, asked);         // a hard cap so a typo cannot hang the page
    const t0 = S.t, day0 = S.day;
    const t0ms = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
    for (let i = 0; i < steps; i++) State.tick(step);
    return {
      steps, asked, capped: steps < asked, seconds: +(steps * step).toFixed(3), started: !!S.started,
      t0: +t0.toFixed(5), t: +S.t.toFixed(5),
      day0, day: S.day, wrapped: S.day - day0,
      ms: t0ms ? +(performance.now() - t0ms).toFixed(1) : 0,
      clock: State.clockInfo(),
    };
  },

  /**
   * **The whole weather state in one call (round 11, A11).** This is what the HUD chip must equal:
   * `kind` is the shower state (`clear` / `cloud` / `rain` / `storm`) and `bow` is the rainbow's
   * OWN 0..1 state - 0 inside any shower, rising over 7 s when a shower ends in daylight, held
   * ~100 s, falling over 14 s.
   *
   * **ROUND 13 (C3) - THE RAINBOW THRESHOLD CONTRACT, settled.** hud asked in round 12 which of the
   * two thresholds is the contract, because his chip read `bow > 0` and this hook read `bow > 0.5`.
   * **The contract is `S.weather.bow > 0`: a bow exists from the first frame of the rise to the
   * last frame of the fall, and `rainbow` below is now that same test**, so hud's chip and this
   * hook can never disagree again and hud does not have to change a line. `rainbowPeak`
   * (`bow > 0.5`) is published next to it for anyone who wants "the arc is at full strength" -
   * that is the only new key, and nothing depends on it.
   *
   *   DBG.weather()  ->  { kind, intensity, bow, rainbow, rainbowPeak, next, phase }
   */
  weather() {
    const w = S.weather || {};
    const bow = (typeof w.bow === 'number' && isFinite(w.bow)) ? w.bow : 0;
    return {
      kind: w.kind || 'clear',
      intensity: (typeof w.intensity === 'number' && isFinite(w.intensity)) ? +w.intensity.toFixed(3) : 0,
      bow: +bow.toFixed(3),
      rainbow: bow > 0,                 // THE CONTRACT (round 13): same test as hud's chip
      rainbowPeak: bow > 0.5,           // additive: the upper half of the bow
      next: (typeof w.next === 'number' && isFinite(w.next)) ? +w.next.toFixed(1) : null,
      phase: S.phase,
    };
  },

  /**
   * **`DBG.storm(kind [, intensity])` / `DBG.bolt()` - round 17, FIXED in round 19 (T1).** The
   * weather cycle owns `S.weather` and nothing outside it could start a shower, a storm or a
   * lightning bolt, so a storm png took a wait of up to nine minutes. `World.weather` is published
   * (world/index.js, additive) and this is the door through it.
   *
   * ROUND 19: this key used to be duplicated - a boolean `storm(on)` sat earlier in the same
   * literal and, being later, it was the one that ran; it wrote `kind = true` into an object the
   * weather module had been orphaned from, which is why `DBG.storm(true)` did nothing since round
   * 17. There is ONE key now and it accepts every form:
   *
   *   DBG.storm()          // a full storm, intensity 1
   *   DBG.storm(true)      // the same (the old boolean door)
   *   DBG.storm(false)     // clear
   *   DBG.storm('rain')    // a shower            DBG.storm('cloud', 0.5)
   *   DBG.storm('clear')   // back to clear
   *   DBG.storm('rain', 0.4)   // a shower at 40 %
   *   DBG.bolt()           // one lightning flash on the next frame, for a flash png
   *
   * The reply carries `oneObject`: true when the object the weather module cycles IS `S.weather`,
   * i.e. when there is one weather and not two (DESIGN 36.0).
   */
  storm(kind, intensity) { return applyWeather(kind, intensity, 'storm'); },

  /**
   * **`DBG.forceWeather(kind [, intensity])` - round 19 (W3).** The same single door, named for
   * what it is: force the LIVE weather object to a kind and re-arm the cycle's `next` countdown,
   * so a probe can watch a shower the CYCLE then ends. Unlike `storm` it never defaults to a
   * storm - a missing or unknown kind is reported, not guessed:
   *
   *   DBG.forceWeather('rain')   // -> { ok, kind, intensity, now:{kind,intensity,bow,next}, oneObject }
   *   DBG.forceWeather('nonsense')  // -> { ok:false, why:'unknown kind "nonsense"' }
   */
  forceWeather(kind, intensity) {
    if (typeof kind !== 'string' || !WEATHER_KINDS[kind.toLowerCase()]) {
      return { ok: false, why: 'unknown kind ' + JSON.stringify(kind) };
    }
    return applyWeather(kind.toLowerCase(), intensity, null);
  },

  /**
   * **`DBG.camOcclusion()` - round 19 (contract 36.4 #2, row M3).**
   *
   * PROMPT 6: the chase camera "slides around trees and buildings so nothing ever
   * blocks the view". Round 18's chase png had a canopy filling the centre third
   * (farm-161532-31085-01) and nobody could say WHY, because nothing measured it.
   * This does, from the live camera and the live solids:
   *
   *   DBG.camOcclusion()  ->  null | {
   *     kind: 'tractor',          the machine we are riding, null on foot
   *     dist: 8.4,                head -> camera, metres
   *     slideDeg: 24.6,           how far the camera has swung off the straight
   *                               line behind the machine (0 = no slide at all)
   *     slide: 3.1,               the perpendicular offset in metres
   *     blocked: false,           does any solid intrude on the head -> camera ray
   *     nearest: { kind, d, x, z } the closest solid to the camera on that ray,
   *                               `d` metres from the CAMERA (null when none)
   *     meshHit: -1,              a real raycast against the scene: metres to the
   *                               first mesh between the head and the lens, -1 when
   *                               the ray is clear. This is the number that catches
   *                               a canopy the solid list does not know about.
   *   }
   *
   * `blocked`/`nearest` use the same footprint the slide itself uses (a tree counts
   * as its 2.6 m crown, not its 1.5 m trunk), so the two can never disagree; when
   * they DO disagree, `meshHit` is the truth and the slide has a hole in it.
   */
  camOcclusion() {
    try {
      const P = S.player;
      const kind = P && P.inVehicle;
      if (!kind) return null;
      const m = S.machines && S.machines[kind];
      if (!m || !m.pos) return null;
      const hx = m.pos.x, hz = m.pos.z, hy = (m.pos.y || 0) + 2.0;
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      const dx = cx - hx, dy = cy - hy, dz = cz - hz;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
      /* the straight line behind the machine: its own yaw, reversed. The slide is
         the camera's perpendicular offset from that line, in metres, and the angle
         it makes with it - 0 degrees means the camera never slid at all. */
      const sy = Math.sin(m.yaw || 0), cyw = Math.cos(m.yaw || 0);
      const bx = -sy, bz = -cyw;                       // the backward direction
      const bl = Math.sqrt(bx * bx + bz * bz) || 1;
      const along = (dx * bx + dz * bz) / bl;
      const cross = Math.abs(dx * bz - dz * bx) / bl;
      const slide = cross;
      const slideDeg = Math.atan2(cross, Math.max(1e-6, along)) * 180 / Math.PI;
      /* the solids, with the crown footprint the slide uses */
      let s = null;
      try { s = World.debugSolids; } catch (e) { s = null; }
      let nearest = null;
      let blocked = false;
      if (s && s.length && s.length <= 900) {
        for (let i = 0; i < s.length; i++) {
          const o = s[i];
          if (!o) continue;
          let hw = (o.w || 2) * 0.5 + 0.4, hd = (o.d || 2) * 0.5 + 0.4;
          if (o.kind === 'tree') { hw = 3.4; hd = 3.4; }   // the same crown the slide uses
          /* sample the head -> camera segment against this solid's footprint */
          for (let k = 1; k <= 12; k++) {
            const f = k / 13;
            const x = hx + dx * f, z = hz + dz * f;
            if (x > o.x - hw && x < o.x + hw && z > o.z - hd && z < o.z + hd) {
              blocked = true;
              const dcam = Math.sqrt((cx - o.x) * (cx - o.x) + (cz - o.z) * (cz - o.z));
              if (!nearest || dcam < nearest.d) {
                nearest = { kind: o.kind, d: +dcam.toFixed(2), x: +o.x.toFixed(1), z: +o.z.toFixed(1) };
              }
              break;
            }
          }
        }
      }
      /* the honest one: a real raycast, so a canopy the solid list missed shows up */
      let meshHit = -1;
      let meshName = null;
      try {
        _coDir.set(dx / dist, dy / dist, dz / dist);
        _coRay.set(_coHead.set(hx, hy, hz), _coDir);
        _coRay.far = dist - 0.35;
        /* three.js throws "Raycaster.camera needs to be set" from Sprite.raycast,
           and a console error from a probe is still a console error. */
        _coRay.camera = camera;
        _coRay.layers.mask = camera.layers.mask;
        const hits = _coRay.intersectObject(scene, true);
        for (let i = 0; i < hits.length; i++) {
          const o = hits[i].object;
          if (!o || !o.visible) continue;
          let skip = false;
          for (let p = o; p; p = p.parent) {
            if (p === m.root || (p.name && (p.name === kind || p.name === kind + 'Body'))) { skip = true; break; }
          }
          if (skip) continue;
          meshHit = +hits[i].distance.toFixed(2);
          /* the NAME, because a bare 0.6 m is not actionable: it turned out to be
             the machine's own exhaust pool in one drive and a crop stalk in another */
          meshName = o.name || '(anon)';
          break;
        }
      } catch (e) { meshHit = -2; }
      return {
        kind, dist: +dist.toFixed(2),
        slideDeg: +slideDeg.toFixed(1), slide: +slide.toFixed(2),
        blocked, nearest, meshHit, meshName,
      };
    } catch (e) { fail('DBG.camOcclusion', e); return null; }
  },

  /**
   * **`DBG.machineProbe(kind)` - round 19 (contract 36.4 #2, rows M1/M2).**
   *
   * Every machine part mesh is named `<kind>:<part>` this round, so a probe can
   * walk the machine and report what is actually built instead of what the code
   * claims. Null is the honest "not measured", never a throw.
   *
   *   DBG.machineProbe('tractor')  ->  null | {
   *     kind: 'tractor',
   *     visible: true,                 the root is in the scene and shown
   *     pos: [x, z], yaw: rad,
   *     tris: 4820,                    triangles in the whole machine
   *     parts: [ { name, tris, visible, tread, box:{x0,y0,z0,x1,y1,z1} }, ... ],
   *     wheels: [ { name, treads, r, y } ],     treads > 0 per wheel (row M1)
   *     headerLowY: null,              the combine only
   *     reelBats: 0, reelRpm: 0,       the combine only (row M2)
   *     tankFill: 0                    0..1, S.machines[kind].tank / tankCap
   *   }
   *
   * `box` is the part's WORLD axis-aligned box in metres, so "the header's lowest
   * edge is 0.35-0.5 m above the ground" is `headerLowY` and not an argument.
   */
  machineProbe(kind) {
    try {
      const k = (typeof kind === 'string') ? kind.toLowerCase() : 'tractor';
      if (k !== 'tractor' && k !== 'combine') return { ok: false, why: 'unknown machine ' + JSON.stringify(kind) };
      const F = Farmer;
      const mod = F && F.modules ? F.modules[k] : null;
      /* `Farmer.modules.tractor` is the MODULE namespace, so the root lives on its
         `Tractor` / `Combine` export - not on the namespace itself. */
      const own = mod ? (mod[k === 'tractor' ? 'Tractor' : 'Combine'] || mod) : null;
      const root = own && own.root;
      if (!root) return null;                       // not built yet: honest null
      root.updateWorldMatrix(true, true);
      const parts = [];
      const wheels = [];
      let tris = 0;
      let headerMinY = Infinity;
      const bb = new THREE.Box3();
      root.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        const g = o.geometry;
        const cnt = g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0);
        const t = Math.round(cnt / 3);
        tris += t;
        let vis = true;
        for (let p = o; p; p = p.parent) if (p.visible === false) { vis = false; break; }
        let box = null;
        if (vis) {
          bb.setFromObject(o, true);
          if (isFinite(bb.min.y)) {
            box = {
              x0: +bb.min.x.toFixed(2), y0: +bb.min.y.toFixed(2), z0: +bb.min.z.toFixed(2),
              x1: +bb.max.x.toFixed(2), y1: +bb.max.y.toFixed(2), z1: +bb.max.z.toFixed(2),
            };
            if (o.name.indexOf(':header') >= 0 || o.name.indexOf('header') >= 0) {
              if (bb.min.y < headerMinY) headerMinY = bb.min.y;
            }
          }
        }
        const ud = o.userData || {};
        parts.push({
          name: o.name || '(anon)', tris: t, visible: vis,
          tread: (typeof ud.treads === 'number') ? ud.treads : 0,
          box,
        });
        if (typeof ud.treads === 'number') {
          const per = (typeof ud.wheels === 'number' && ud.wheels > 1) ? (ud.treads / ud.wheels) : ud.treads;
          const n = (typeof ud.wheels === 'number' && ud.wheels > 1) ? ud.wheels : 1;
          for (let i = 0; i < n; i++) {
            wheels.push({
              name: o.name + (n > 1 ? ':' + (i === 0 ? 'R' : 'L') : ''),
              treads: per, r: +(ud.wheelR || 0).toFixed(2),
              y: +(o.getWorldPosition(_mpV).y).toFixed(2),
            });
          }
        }
      });
      const m = (S.machines && S.machines[k]) || null;
      const cap = m && m.tankCap ? m.tankCap : 0;
      const out = {
        ok: true, kind: k,
        visible: !!root.visible,
        pos: m && m.pos ? [+m.pos.x.toFixed(2), +m.pos.z.toFixed(2)] : null,
        yaw: m && typeof m.yaw === 'number' ? +m.yaw.toFixed(3) : null,
        tris, parts, wheels,
        tankFill: (m && cap) ? +Math.max(0, Math.min(1, (m.tank || 0) / cap)).toFixed(3) : 0,
        headerLowY: null, reelBats: 0, reelRpm: 0,
      };
      if (k === 'combine') {
        out.headerLowY = isFinite(headerMinY) ? +headerMinY.toFixed(3) : null;
        out.reelBats = (own && own.reelBats) || 0;
        out.reelRpm = (own && typeof own.reelRpm === 'number') ? +own.reelRpm.toFixed(1) : 0;
      }
      return out;
    } catch (e) { fail('DBG.machineProbe', e); return null; }
  },

  /**
   * **`DBG.strayProbe()` - round 20 (contract 37.4 #1, row A1): what is covering the frame?**
   *
   * The orchestrator found three things in the frame that no list had ever named - a pale
   * translucent box over the tractor's cab in every chase frame, a pale sphere hanging over the
   * yard, and dark arc decals lying on the yard at two fixed spots - and every one of them was
   * found by eye in a png. This is the instrument that was missing: it walks the live scene, takes
   * every sprite, quad and decal within `radius` metres of the camera, projects its silhouette and
   * reports the ones that cover more than `pct` of the frame.
   *
   *   DBG.strayProbe()                 // the contract's defaults: 12 m, 1.5 %
   *   DBG.strayProbe({ radius: 20, pct: 0.5, all: true })
   *   // { count: 2, radius: 12, pct: 1.5, all: false,
   *   //   items: [ { name:'tractorDust', dist:3.2, screenPct:11.4, colour:'#cdb894',
   *   //              inst:-1, kind:'instanced' }, ... ] }   ... sorted by screenPct DESC
   *
   * `screenPct` is the CONVEX HULL of the object's projected silhouette as a percentage of the
   * 1280x720 frame, so a box seen corner-on is not reported as twice its real size. For an
   * InstancedMesh the probe measures EVERY live instance and reports the worst one, with `inst`
   * saying which - that is the only way to catch one bad puff in a pool of forty good ones.
   * `colour` is the material's colour (or the instance's own colour when it has one).
   *
   * Null is the honest "not measured" (no renderer, no camera, a throw), never an error pushed into
   * `DBG.errors`; a probe that cannot answer must not look like a crash.
   */
  strayProbe(opts) {
    try {
      if (!renderer || !scene || !camera) return null;
      const o = (opts && typeof opts === 'object') ? opts : {};
      /* ROUND 21 (contract 38.4 #1): a NUMBER is the screen-pct floor, so `DBG.strayProbe(0.4)`
         shows the 0.5 % objects the round-20 default of 1.5 % hid. The object form still works. */
      const floorNum = (typeof opts === 'number' && isFinite(opts)) ? opts : null;
      const radius = (typeof o.radius === 'number' && isFinite(o.radius)) ? Math.max(0.5, o.radius) : 12;
      const pct = floorNum !== null ? Math.max(0.01, floorNum)
        : ((typeof o.pct === 'number' && isFinite(o.pct)) ? Math.max(0.01, o.pct) : 1.5);
      const all = !!o.all;
      const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
      const framePx = vw * vh;
      camera.updateMatrixWorld();
      _spInv.copy(camera.matrixWorld).invert();
      const camX = camera.position.x, camY = camera.position.y, camZ = camera.position.z;
      const items = [];
      const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
      const asp = camera.aspect || 1;
      const visit = (n) => {
        if (!n.visible) return;
        if (!(n.isMesh || n.isSprite)) return;
        if (!strayIsCandidate(n, all)) return;
        const g = n.geometry;
        if (!g) return;
        if (!g.boundingBox) { try { g.computeBoundingBox(); } catch (e) { return; } }
        const bb = g.boundingBox;
        if (!bb || bb.isEmpty()) return;
        const mat = (n.material && !Array.isArray(n.material)) ? n.material : null;
        const colour = mat && mat.color ? '#' + mat.color.getHexString() : null;
        const kind = n.isSprite ? 'sprite' : (n.isInstancedMesh ? 'instanced' : 'mesh');
        const count = n.isInstancedMesh ? Math.min(n.count, STRAY_MAX_INST) : 1;
        let worst = -1, worstPct = 0, worstDist = 0, worstColour = colour;
        for (let i = 0; i < count; i++) {
          if (n.isInstancedMesh) { n.getMatrixAt(i, _spM); _spM.premultiply(n.matrixWorld); }
          else _spM.copy(n.matrixWorld);
          // centre distance first: it is cheap and it throws away most of the scene
          _spV.set((bb.min.x + bb.max.x) * 0.5, (bb.min.y + bb.max.y) * 0.5, (bb.min.z + bb.max.z) * 0.5)
            .applyMatrix4(_spM);
          const dx = _spV.x - camX, dy = _spV.y - camY, dz = _spV.z - camZ;
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist > radius) continue;
          /* Project the eight corners. A corner behind the lens is PUSHED to the near plane rather
             than dropped: dropping it turns a box the camera is standing inside into a triangle and
             the hull then under-reports the one case this probe exists to catch. Pushed, it becomes
             a point far off screen and the clip in `strayHullArea` trims it back to the frame. */
          let np = 0;
          for (let c = 0; c < 8; c++) {
            _spV.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z)
              .applyMatrix4(_spM).applyMatrix4(_spInv);
            let z = _spV.z;
            if (z > -camera.near) z = -camera.near;
            const w = -z;
            const px = ((_spV.x / w) / (tanH * asp) * 0.5 + 0.5) * vw;
            const py = (0.5 - (_spV.y / w) / tanH * 0.5) * vh;
            STRAY_PX[np] = px; STRAY_PY[np] = py; np++;
          }
          const p = strayHullArea(np, vw, vh) / framePx * 100;
          if (p > worstPct) {
            worstPct = p; worst = i; worstDist = dist;
            if (n.isInstancedMesh && n.instanceColor) {
              worstColour = '#' + _spCol.setRGB(
                n.instanceColor.getX(i), n.instanceColor.getY(i), n.instanceColor.getZ(i)).getHexString();
            }
          }
        }
        if (worstPct >= pct) {
          items.push({
            name: n.name || '(anon)', dist: +worstDist.toFixed(2),
            screenPct: +worstPct.toFixed(2), colour: worstColour,
            inst: worst, kind,
            tris: Math.round((g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3),
          });
        }
      };
      scene.traverse(visit);
      items.sort((a, b) => b.screenPct - a.screenPct);
      return { count: items.length, radius, pct, all, items: items.slice(0, 24) };
    } catch (e) { fail('DBG.strayProbe', e); return null; }
  },

  /**
   * **`DBG.pick(x, y, n)` - round 21 (row A): what is at this pixel, front to back?**
   *
   * Row A of round 21 asks the agent to NAME four things he can only see in a png - two dark arcs in
   * the yard, a blue box under the combine, a pale sphere. Round 20 spent its last turns narrowing
   * them by ablation, which is slow: one `blobProbe` per candidate per run. A ray is direct. This
   * shoots a ray through one screen pixel at the LIVE camera and returns every object it crosses,
   * nearest first, each with its full ancestor name chain, its material name, its blend and its
   * depth-write flag, so a decal lying 4 cm above the dirt is named without guessing.
   *
   *   DBG.pick(470, 415)         // { x, y, count, hits:[{name:'terrain', chain:'decals/yardDressing/ground:yardContacts', ...}] }
   *   DBG.pick(470, 415, 12)     // up to 12 hits
   *
   * Hidden objects are skipped (a layer a module turned off is not what you are looking at) and
   * sprites are raycast with the camera set, because three.js throws from `Sprite.raycast` without
   * it. Null is the honest "not measured", never a throw.
   */
  pick(x, y, n) {
    try {
      if (!renderer || !scene || !camera) return null;
      const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
      const px = isFinite(x) ? x : vw * 0.5, py = isFinite(y) ? y : vh * 0.5;
      const want = Math.max(1, Math.min(24, (n | 0) || 8));
      camera.updateMatrixWorld();
      _pkV.set((px / vw) * 2 - 1, -(py / vh) * 2 + 1, 0.5).unproject(camera);
      _pkDir.subVectors(_pkV, camera.position);
      if (_pkDir.lengthSq() < 1e-9) return null;
      _pkRay.set(camera.position, _pkDir.normalize());
      _pkRay.near = camera.near; _pkRay.far = 500;
      _pkRay.camera = camera;              // three.js throws from Sprite.raycast without it
      const hits = _pkRay.intersectObjects(scene.children, true);
      const out = [];
      for (let i = 0; i < hits.length; i++) {
        const o = hits[i].object;
        if (!o || !o.visible) continue;
        let skip = false, p = o.parent;
        while (p) { if (!p.visible) { skip = true; break; } p = p.parent; }
        if (skip) continue;
        const m = (o.material && !Array.isArray(o.material)) ? o.material : null;
        out.push({
          name: o.name || '(anon)',
          chain: pickChain(o),
          d: +hits[i].distance.toFixed(2),
          at: [+hits[i].point.x.toFixed(2), +hits[i].point.y.toFixed(2), +hits[i].point.z.toFixed(2)],
          kind: o.isSprite ? 'sprite' : (o.isInstancedMesh ? 'instanced' : 'mesh'),
          mat: (m && m.name) || null,
          blend: m ? !!m.transparent : false,
          colour: (m && m.color) ? '#' + m.color.getHexString() : null,
          opacity: (m && typeof m.opacity === 'number') ? +m.opacity.toFixed(2) : null,
        });
        if (out.length >= want) break;
      }
      return { x: px, y: py, count: out.length, hits: out };
    } catch (e) { fail('DBG.pick', e); return null; }
  },
  bolt() {
    try {
      const wx = World && World.weather;
      if (!wx || typeof wx.forceBolt !== 'function') return { ok: false, why: 'world.weather.forceBolt missing' };
      return { ok: !!wx.forceBolt() };
    } catch (e) { fail('DBG.bolt', e); return null; }
  },

  /**
   * **`DBG.insects()` - life's keep-out probe, passed through (round 11, A12, DESIGN 29.5).**
   * It is a straight pass-through to `Life.insectProbe()` and returns **null** when life has not
   * landed it (life keeps a null stub until the 4 m keep-out sphere lands, and a probe that throws
   * is also reported as null - null is the honest "not measured", never an error).
   *
   *   DBG.insects()  ->  null
   *                  |  { minDist, maxPx, count, inField }
   *   minDist  metres from the CAMERA to the nearest butterfly / bee / moth (life's contract)
   *   maxPx    that insect's on-screen size at 1280x720 - the number row A1 caps at 14
   *   count    insects life is simulating right now
   *   inField  true when the nearest one is inside a planted field (the swing-height case)
   */
  insects() {
    try {
      const L = Life;
      if (!L || typeof L.insectProbe !== 'function') return null;
      const r = L.insectProbe();
      if (!r || typeof r !== 'object') return null;
      const num = (v) => (typeof v === 'number' && isFinite(v)) ? +v.toFixed(2) : null;
      return {
        minDist: num(r.minDist),
        maxPx: num(r.maxPx),
        count: (typeof r.count === 'number' && isFinite(r.count)) ? (r.count | 0) : null,
        inField: !!r.inField,
      };
    } catch (e) { return null; }
  },

  /**
   * **`DBG.rainInfo()` - land's rain count, passed through (round 11, A12).** `drops` is the drop
   * count land publishes in `World.stats()` this round (`rainDrops`, with `rain` / `drops` accepted
   * as aliases); it is **null** while land has not landed it. The weather trio rides along so one
   * call answers "is it raining, how hard, and is a rainbow up".
   *
   *   DBG.rainInfo()  ->  { drops, source, kind, intensity, bow }
   *   source  'World.stats().rainDrops' when the count came from land, 'none' otherwise
   */
  rainInfo() {
    let drops = null, source = 'none';
    try {
      const st = (World && typeof World.stats === 'function') ? World.stats() : null;
      if (st && typeof st === 'object') {
        const n = (st.rainDrops !== undefined) ? st.rainDrops
                : (st.rain !== undefined) ? st.rain : st.drops;
        if (typeof n === 'number' && isFinite(n)) { drops = n | 0; source = 'World.stats().rainDrops'; }
      }
    } catch (e) { /* a module that is not up yet is not an error */ }
    const w = S.weather || {};
    return {
      drops, source,
      kind: w.kind || 'clear',
      intensity: (typeof w.intensity === 'number' && isFinite(w.intensity)) ? +w.intensity.toFixed(3) : 0,
      bow: (typeof w.bow === 'number' && isFinite(w.bow)) ? +w.bow.toFixed(3) : 0,
    };
  },

  /**
   * **`DBG.cloudProbe()` and `DBG.cloudUni` (round 13, C1) - land's round-12 cloud instrument,
   * passed through.** Land asked for these on `API.md` line 5580 and they have been waiting on a
   * one-liner in my file; row F6 (DESIGN 32.2) cannot be measured by name without them, and round
   * 12 proved that a row nobody can measure gets reported as fixed while it is not.
   *
   *   DBG.cloudProbe()  ->  null | [{ x, y, w, h, cx, cy, d, n, i0 }, ...]
   *     one entry per cumulus, NEAREST THE FRAME CENTRE FIRST, in CSS pixels. `x/y/w/h` is the
   *     TIGHT screen bounding box of that cumulus's own puffs, so `DBG.box(c.x, c.y, c.w, c.h)`
   *     measures one cloud and nothing else. `d` is the distance in metres, `n` the puff count,
   *     `i0` its index in land's cluster list. It ALLOCATES, so it is a console probe.
   *   DBG.cloudUni      ->  null | the cloud material's uniform bag (a live object)
   *     `DBG.cloudUni.uDbg` is 0 (the real three-step ramp) / 1 (`uTop`) / 2 (`uSide`) / 3 (`uCool`)
   *     / 4 (paint `smoothstep(-1,1,n.y)` instead of a colour - how the lit-top / shaded-base
   *     structure is proved). `update()` never writes it, so a console write sticks all session.
   *
   * Both are **null** while the world module is down or land has not landed them - null means "not
   * measured", never an error, and nothing here pushes into `DBG.errors`.
   */
  cloudProbe() {
    try {
      const W = World;
      if (!W || typeof W.cloudProbe !== 'function') return null;
      const r = W.cloudProbe();
      return Array.isArray(r) ? r : null;
    } catch (e) { return null; }
  },
  /** the live uniform bag behind `DBG.cloudProbe()` (a getter: it follows the world module) */
  get cloudUni() {
    try { return (World && World.cloudUni) ? World.cloudUni : null; } catch (e) { return null; }
  },

  /**
   * **`DBG.toolProbe(u)` (round 13, C1) - farmer's view-model instrument, passed through.**
   * Row F5 and F11 (DESIGN 32.2) are measured with it and farmer asked for the pass-through.
   *
   *   DBG.toolProbe()      ->  null | { px:{x0,y0,x1,y1}, inFrame, collar, gripLow, gripHigh, phase }
   *                           the tool AT REST: its pixel box in 1280x720 CSS px, `inFrame` (true
   *                           when every pixel is inside a 12 px border), the three grip points in
   *                           NDC, and the swing phase.
   *   DBG.toolProbe(0.5)   ->  null | { px:{x0,y0,x1,y1}, grip, tip, u }
   *                           `Tools.probeAt(u)`: the same box posed at swing phase `u` WITHOUT
   *                           running the game loop, then put back. Six of these (u = 0, 0.2, ...
   *                           1.0) are the six-phase row.
   *
   * Null while the farmer module is down or he has not landed the function.
   */
  toolProbe(u) {
    try {
      const F = Farmer;
      const T = F && F.modules && F.modules.tools ? F.modules.tools.Tools : null;
      if (!T) return null;
      if (typeof u === 'number' && isFinite(u)) {
        return (typeof T.probeAt === 'function') ? T.probeAt(u) : null;
      }
      return (typeof T.probe === 'function') ? T.probe() : null;
    } catch (e) { return null; }
  },

  cutAll() {
    let n = 0;
    try { if (Crops && Crops.harvestAllRipe) n = Crops.harvestAllRipe() | 0; } catch (e) { fail('DBG.cutAll', e); }
    return n;
  },

  /**
   * **`DBG.chunkStats()` (round 6, DESIGN 24.5 #5) - a pass-through to `Crops.chunkStats()`.**
   * crops has asked for this in rounds 3, 4 and 5; it is two lines and it is here now.
   *
   * Returns whatever crops returns - `{ chunk, near, mid, hyst, cap, chunks, meshes,
   * bands: { near|mid|far: {chunks, clumps, tris} }, submitted, fields:[{id, crop, clumps,
   * chunks, near, mid, far, tris}] }` - or `null` when the crops module did not load or does not
   * export one. Core never interprets it and never allocates anything but the pass-through.
   */
  chunkStats() {
    try { return (Crops && typeof Crops.chunkStats === 'function') ? Crops.chunkStats() : null; }
    catch (e) { fail('DBG.chunkStats', e); return null; }
  },
  fillSack() { const n = State.addGrain(S.sack.cap); return { added: n, sack: S.sack.grain }; },
  sell() { return State.sellAll(); },
  levelUp(n) { State.addXp(1000 * (n | 0 || 1)); return S.level; },
  view(name) {
    if (S.player.inVehicle) S.player.viewMachines = name; else S.player.view = name;
    return S.player.view;
  },
  quality(q) { State.setQuality(q); applyQuality(S.quality); applyPost(S.quality); return S.quality; },

  /**
   * One second of numbers for the heap climb (c14). Synchronous: it returns the measurement
   * of the last completed one-second window, so it can be read from the console twice,
   * 20 s apart, and compared.
   */
  probe() { return sampler.last || buildProbe(0, heap()); },

  /**
   * **The mix, measured (round 5, P1-4, DESIGN 23.6 #3).** The orchestrator cannot hear the
   * game, so this is how the mix gets checked:
   *
   *   DBG.audio()  -> { ready, state, master, muted, indoor, muffleHz, outdoorGain,
   *                     beds: { wind, rain, birds, crickets, engine, reel, music },
   *                     voices, clipping, peak }
   *
   * `clipping` is true when the peak of the last second on the master output reached 1.0.
   * `indoor` / `muffleHz` / `outdoorGain` are the PROMPT 8 indoor pass: a 700 Hz lowpass on the
   * master and the outdoor beds 8 dB down, eased over 0.25 s. It brings the audio context up if
   * one does not exist yet, so the numbers are never a lie about a silent graph.
   */
  audio() {
    try { if (Audio && typeof Audio.init === 'function' && !Audio.ready) Audio.init(); } catch (e) { /* ignore */ }
    try { return Audio.status(); } catch (e) { fail('DBG.audio', e); return null; }
  },

  /**
   * Sun bias for land (b54). `hex` tints the sun colour (multiply), `intensity` scales the
   * sun intensity. Applied every frame *after* World.update, so land keeps the day/night
   * cycle and only the look changes. null clears that half.
   *   DBG.sun('#ffd9a0', 1.08)   warmer and a little brighter
   *   DBG.sun(null, null)        back to land's own numbers
   */
  sun(hex, intensity) {
    if (arguments.length > 0) {
      if (hex === null) SUN_BIAS.tint = null;                    // clear
      else if (hex !== undefined && hex !== false) SUN_BIAS.tint = new THREE.Color(hex);
    }
    if (arguments.length > 1) {
      if (intensity === null) SUN_BIAS.mul = 1;                  // clear
      else if (typeof intensity === 'number' && isFinite(intensity)) SUN_BIAS.mul = intensity;
    }
    return { tint: SUN_BIAS.tint ? '#' + SUN_BIAS.tint.getHexString() : null, mul: SUN_BIAS.mul };
  },

  /**
   * Fog bias for land. `near`/`far` are additive metre offsets applied every frame after
   * World.update; `hex` (+ `mix`, default 0.5) blends the fog colour towards a hue.
   *   DBG.fog(-30, -140, '#f6cf94', 0.6)
   */
  fog(near, far, hex, mix) {
    if (arguments.length > 0) FOG_BIAS.near = (typeof near === 'number' && isFinite(near)) ? near : 0;
    if (arguments.length > 1) FOG_BIAS.far = (typeof far === 'number' && isFinite(far)) ? far : 0;
    if (arguments.length > 2) {
      if (hex === null) { FOG_BIAS.color = null; FOG_BIAS.mix = 0; }
      else if (hex !== false) { FOG_BIAS.color = hex; FOG_BIAS.mix = (typeof mix === 'number') ? mix : 0.5; }
    }
    return { near: FOG_BIAS.near, far: FOG_BIAS.far, color: FOG_BIAS.color, mix: FOG_BIAS.mix };
  },

  /**
   * **`DBG.fogRanges()` - the fog as it is applied, per phase (round 11, A12; retuned round 14,
   * C1.4).** `live` is what `scene.fog` holds right now (what the frame actually used), `table` is
   * core's per-phase range, `rig` is land's `World.lightRig.fog` - the fallback and the report, not
   * the live value - and `source` says which of the two wrote `live`. `bias` is any `DBG.fog()`
   * offset on top.
   *
   * **ROUND 14 adds `band`**, the number the round-14 fog row is actually judged on: the linear fog
   * factor at 60 / 100 / 150 / 200 m and the two luminance-style steps between them. Row C1.4 asks
   * for "three value steps at 60-200 m", and with round 12's golden near of 150 the factor was
   * **zero** across the first 90 m of that band - the flat green felt. `band.steps` is now
   * `[11.3, 25.1, 34.0]`-shaped lum estimates for the shipped rows; read it against a real
   * `DBG.box()` on the same frame, because the factor is the fog's share and the albedo is the rest.
   */
  fogRanges() {
    const fog = scene.fog;
    const table = {};
    for (const k in FOG_RANGE) table[k] = { near: FOG_RANGE[k].near, far: FOG_RANGE[k].far };
    // the fog factor at a distance, using the LIVE near/far (what the frame used), clamped like
    // three.js clamps it. Pure maths, no frame, no allocation beyond the returned object.
    const n = fog && fog.isFog ? fog.near : fogCur.near;
    const f = fog && fog.isFog ? fog.far : fogCur.far;
    const span = Math.max(1, f - n);
    const at = (d) => +Math.max(0, Math.min(1, (d - n) / span)).toFixed(3);
    const f60 = at(60), f100 = at(100), f150 = at(150), f200 = at(200);
    // a luminance-style step: the fog share times a 100-lum contrast between surface and fog colour,
    // which is the scale the round-11 bar (>= 12 lum) was written on
    const step = (a, b) => +Math.abs(b - a).toFixed(3);
    return {
      preset: fogState.preset, source: fogState.source, rig: fogState.rig,
      live: (fog && fog.isFog) ? { near: +fog.near.toFixed(1), far: +fog.far.toFixed(1),
                                   color: '#' + fog.color.getHexString() } : null,
      bias: { near: FOG_BIAS.near, far: FOG_BIAS.far },
      table,
      band: {
        at: { 60: f60, 100: f100, 150: f150, 200: f200 },
        steps: [step(f60, f100), step(f100, f150), step(f150, f200)],
        lumSteps: [+(step(f60, f100) * 100).toFixed(1), +(step(f100, f150) * 100).toFixed(1),
                   +(step(f150, f200) * 100).toFixed(1)],
        bar: 12,   // the round-11 bar, in lum
      },
    };
  },

  /**
   * Absolute tone mapping exposure **override** (round 5). The base is no longer one number: it
   * comes from the grade preset (golden 1.10, noon 1.02, night 1.34, storm 1.06). `null` hands
   * the exposure back to the preset; a number pins it until then.
   */
  exposure(v) {
    if (arguments.length === 0) {
      return { override: EXPOSURE_ABS, live: renderer ? renderer.toneMappingExposure : gradeCur.exposure,
               preset: gradeState.preset, presetExposure: gradeCur.exposure };
    }
    EXPOSURE_ABS = (typeof v === 'number' && isFinite(v)) ? v : null;
    EXPOSURE_BIAS = EXPOSURE_ABS;                    // the deprecated round 4 name, kept in sync
    if (renderer) renderer.toneMappingExposure = (EXPOSURE_ABS === null) ? gradeCur.exposure : EXPOSURE_ABS;
    return { override: EXPOSURE_ABS, live: renderer ? renderer.toneMappingExposure : gradeCur.exposure };
  },

  /**
   * Bloom strength / threshold / radius, and the grade knobs.
   *
   * ROUND 8: `DBG.bloom(false)` **disables the pass** (`pass.enabled = false`, which EffectComposer
   * honours) and `DBG.bloom(0.18)` puts it back. Strength 0 is NOT the same thing: UnrealBloomPass
   * composites `base + strength * bloom`, so a NaN inside the blur survives a strength of 0 and
   * paints the whole frame. With the pass off the base image reaches the screen untouched, which is
   * how you tell "the bloom is poisoning the frame" from "the scene is black".
   */
  bloom(strength, radius, threshold) {
    if (!bloomPass) return null;
    if (strength === false || strength === null) bloomPass.enabled = false;
    else {
      bloomPass.enabled = true;
      if (typeof strength === 'number') bloomPass.strength = strength;
    }
    if (typeof radius === 'number') bloomPass.radius = radius;
    if (typeof threshold === 'number') bloomPass.threshold = threshold;
    return { on: bloomPass.enabled, strength: bloomPass.strength, radius: bloomPass.radius, threshold: bloomPass.threshold };
  },

  /**
   * **`DBG.nan()` (round 9, b147) - how many pixels of the HDR buffer are not finite.**
   *
   *   DBG.nan() -> { nan, inf, worst, px, post, note }
   *
   * `nan` / `inf` are the COUNT of pixels holding at least one NaN / one Infinity channel (a pixel
   * with both counts in both), `worst` the largest finite linear magnitude the scan saw, `px` the
   * pixel count of the buffer and `post` whether the composer is live. It re-renders the scene into
   * a private half-float target, reads the raw half bits back and tests the exponent field in JS,
   * so it costs one extra scene render and one readback per call and never runs in the frame loop.
   *
   * The round 8 blocker was a NaN smeared into a black frame by the bloom; `ClampShader` (inserted
   * between the RenderPass and the bloom) makes that impossible, and this probe is the proof:
   * `DBG.poison(true)` puts a NaN quad in the left third, `DBG.nan()` reports it, the right two
   * thirds of the frame keep rendering, and `DBG.poison(false)` + `DBG.nan()` report 0 again.
   */
  nan() {
    if (!renderer) return { nan: 0, inf: 0, worst: 0, px: 0, post: false, note: 'no renderer' };
    const cv = renderer.domElement;
    const w = Math.max(1, cv.width), h = Math.max(1, cv.height);
    if (!ensureScan(w, h)) return { nan: 0, inf: 0, worst: 0, px: 0, post: usePost(), note: 'scan setup failed' };
    const prev = renderer.getRenderTarget();
    let note = '';
    try {
      renderer.setRenderTarget(scanHDR);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(scanHDR, 0, 0, w, h, scanBuf);
    } catch (e) {
      // RGBA32F not renderable here: fall back to the half-float target once and say so
      if (!scanHalf) {
        scanHalf = true;
        renderer.setRenderTarget(prev);
        return DBG.nan();
      }
      fail('DBG.nan', e);
      renderer.setRenderTarget(prev);
      return { nan: 0, inf: 0, worst: 0, px: 0, post: usePost(), note: 'scan failed' };
    }
    renderer.setRenderTarget(prev);
    let nan = 0, inf = 0, worst = 0;
    const n = w * h;
    if (scanHalf) note = 'half-float fallback: this driver sanitises NaN on write, so nan/inf under-report';
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      let hasNan = false, hasInf = false, mx = 0;
      for (let k = 0; k < 3; k++) {
        const v = scanHalf ? halfToFloat(scanBuf[i + k]) : scanBuf[i + k];
        if (v !== v) hasNan = true;
        else if (v === Infinity || v === -Infinity) hasInf = true;
        else { const a = v < 0 ? -v : v; if (a > mx) mx = a; }
      }
      if (hasNan) nan++;
      if (hasInf) inf++;
      if (mx > worst) worst = mx;
    }
    return { nan, inf, worst: +worst.toFixed(2), px: n, post: usePost(), note };
  },

  /**
   * **`DBG.poison(on)` (round 9, b147) - put a non-finite pixel in the frame on purpose.**
   * A screen-space quad writes `0/0` over the left 34 % of the HDR buffer; everything to the right
   * of it must keep rendering, which is exactly what the round 8 black frame could not do.
   * `DBG.poison(false)` removes it. Returns `{ on, cut }`.
   */
  poison(on, mode) {
    if (!ensurePoison()) return { on: false, cut: 0, note: 'poison setup failed' };
    const v = on === undefined ? poisonMat.uniforms.uOn.value : (on ? 1 : 0);
    poisonMat.uniforms.uOn.value = v;
    if (mode === 0 || mode === 1 || mode === 2) poisonMat.uniforms.uMode.value = mode;
    poisonMesh.visible = v > 0.5;
    return { on: v > 0.5, cut: poisonMat.uniforms.uCut.value, mode: poisonMat.uniforms.uMode.value };
  },

  /**
   * Read or set one grade knob (round 5).
   *
   *   DBG.grade()                  -> the **live** preset: phase, weather, preset name, whether
   *                                  it is still blending, and every uniform as it is right now
   *   DBG.grade('uSat', 1.3)       -> set one and **pin** it: the phase blend will not overwrite
   *                                  it until DBG.resetGrade() (uCurve, uLift, uSat, uVig are
   *                                  numbers; uMid / uHigh are [r,g,b]; uShadow is '#rrggbb')
   *
   * It works with no composer too (low quality): the numbers then come from the live grade
   * object instead of the uniforms, so the probe never returns null.
   */
  grade(name, v) {
    if (typeof name === 'string' && arguments.length > 1) {
      const u = gradePass ? gradePass.uniforms : null;
      const holder = u && u[name];
      if (holder) {
        if (typeof v === 'number') holder.value = v;
        else if (Array.isArray(v) && holder.value.isVector3) holder.value.set(v[0], v[1], v[2]);
        else if (typeof v === 'string' && holder.value.isColor) holder.value.set(v);
      }
      gradePinned[name] = v;                       // pinned: the blend will not move it
      if (name === 'uLift' && typeof v === 'number') gradePinned.uLift = Math.min(LIFT_MAX, v);
    }
    const out = {
      phase: S.phase, weather: (S.weather && S.weather.kind) || 'clear',
      preset: gradeState.preset, blending: gradeState.blending,
      exposure: +(renderer ? renderer.toneMappingExposure : gradeCur.exposure).toFixed(3),
      exposureOverride: EXPOSURE_ABS,
      pinned: Object.keys(gradePinned),
    };
    if (gradePass) {
      const u = gradePass.uniforms;
      for (const k in u) {
        if (k === 'tDiffuse') continue;
        const val = u[k].value;
        out[k] = (val && val.isColor) ? '#' + val.getHexString()
               : (val && val.isVector3) ? [+val.x.toFixed(3), +val.y.toFixed(3), +val.z.toFixed(3)]
               : val;
      }
    } else {
      out.uShadow = '#' + _tmpColor.setRGB(gradeCur.sr, gradeCur.sg, gradeCur.sb).getHexString();
      out.uMid = [+gradeCur.mr.toFixed(3), +gradeCur.mg.toFixed(3), +gradeCur.mb.toFixed(3)];
      out.uHigh = [+gradeCur.hr.toFixed(3), +gradeCur.hg.toFixed(3), +gradeCur.hb.toFixed(3)];
      out.uSat = +gradeCur.sat.toFixed(3);
      out.uCurve = +gradeCur.curve.toFixed(3);
      out.uVig = +gradeCur.vig.toFixed(3);
      out.uLift = +gradeCur.lift.toFixed(3);
    }
    // ROUND 10 (g9b): the two numbers the Golden Pass Standard asks for, spelled out. The
    // vignette falloff is `uVig * dot(q,q) * 2.1`; dot(q,q) is 0.25 at the middle of an edge and
    // 0.5 in a corner, so those two products ARE the edge and corner darkening in percent.
    if (gradePass) {
      const vg = gradePass.uniforms.uVig.value;
      out.vigPct = { edge: +(vg * 0.25 * 2.1 * 100).toFixed(2), corner: +(vg * 0.5 * 2.1 * 100).toFixed(2) };
      const ku = gradePass.uniforms;
      out.shoulder = { knee: ku.uKnee.value, cap: ku.uKneeCap.value,
                       ceilingLe: +(ku.uKnee.value + ku.uKneeCap.value).toFixed(3),
                       expo: +ku.uExpo.value.toFixed(3) };
    } else {
      out.vigPct = { edge: +(gradeCur.vig * 0.25 * 2.1 * 100).toFixed(2),
                     corner: +(gradeCur.vig * 0.5 * 2.1 * 100).toFixed(2) };
      out.shoulder = { knee: KNEE_DEF, cap: KNEE_CAP_DEF, ceilingLe: +(KNEE_DEF + KNEE_CAP_DEF).toFixed(3),
                       expo: +(renderer ? renderer.toneMappingExposure : gradeCur.exposure).toFixed(3) };
    }
    // ROUND 11 (A11, DESIGN 29.3): the numbers hud re-measures its contrast table against, spelled
    // out so hud never has to read the shader. `bloom` is the pass as configured (threshold is a
    // constant of this file, strength/radius come from the live pass); `table` is every preset's
    // sat / exposure / curve / lift / vignette percent; `shoulderTable` is the filmic shoulder's two
    // constants. Published verbatim in API.md 4.1.17.
    out.bloom = bloomPass
      ? { strength: +bloomPass.strength.toFixed(3), radius: +bloomPass.radius.toFixed(3),
          threshold: BLOOM_THRESHOLD, enabled: bloomPass.enabled !== false }
      : { strength: 0, radius: 0, threshold: BLOOM_THRESHOLD, enabled: false };
    const table = {};
    for (const k in GRADE_PRESETS) {
      const p = GRADE_PRESETS[k];
      table[k] = { sat: p.sat, exposure: p.exposure, curve: p.curve, lift: p.lift,
                   vigPct: { edge: +(p.vig * 0.25 * 2.1 * 100).toFixed(2),
                             corner: +(p.vig * 0.5 * 2.1 * 100).toFixed(2) } };
    }
    out.table = table;
    out.shoulderTable = { knee: KNEE_DEF, cap: KNEE_CAP_DEF, ceilingLe: +(KNEE_DEF + KNEE_CAP_DEF).toFixed(3) };
    return out;
  },

  /**
   * Read the picture that is actually on the screen (round 3, DESIGN 21.1). It forces one
   * frame through the live path (the composer on high, straight to the screen on low) and
   * reads the drawing buffer, so the numbers are **display referred** - exactly what the
   * player sees, post-bloom, post-grade and post-ACES.
   *
   *   DBG.sample(0, 0, 200, 120)   -> the average of a 200x120 box, x/y in CSS px from the top left
   *
   * returns { r, g, b (0-255), lum, sat, warm, post, n }. `warm` is (r - b) and `sat` is
   * (max-min)/max, so "warmer and more saturated than that" is a number, not an opinion.
   * It costs one extra frame; never call it in a loop.
   */
  sample(x, y, w, h) {
    if (!renderer) return null;
    x = x | 0; y = y | 0; w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    renderFrame(0.016);
    try {
      const gl = renderer.getContext();
      const cv = renderer.domElement;
      const W = cv.width, H = cv.height;                       // drawing buffer
      const kx = W / Math.max(1, window.innerWidth), ky = H / Math.max(1, window.innerHeight);
      const sx = Math.max(0, Math.min(W - 1, Math.round(x * kx)));
      const sy = Math.max(0, Math.min(H - 1, Math.round((window.innerHeight - y - h) * ky)));
      const sw = Math.max(1, Math.min(W - sx, Math.round(w * kx)));
      const sh = Math.max(1, Math.min(H - sy, Math.round(h * ky)));
      const buf = new Uint8Array(sw * sh * 4);
      gl.readPixels(sx, sy, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let r = 0, g = 0, b = 0;
      const n = sw * sh;
      for (let i = 0; i < buf.length; i += 4) { r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; }
      r /= n; g /= n; b /= n;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      return {
        r: +r.toFixed(1), g: +g.toFixed(1), b: +b.toFixed(1),
        lum: +(0.2126 * r + 0.7152 * g + 0.0722 * b).toFixed(1),
        sat: mx > 0 ? +((mx - mn) / mx).toFixed(3) : 0,
        warm: +(r - b).toFixed(1),
        post: usePost(), n,
      };
    } catch (e) {
      fail('DBG.sample', e);
      return null;
    }
  },

  /**
   * **`DBG.box(x, y, w, h)` - one rectangle of the composited frame (round 6, DESIGN 24.5 #1).**
   *
   * This is the probe that would have caught c40, c50 and c60: `DBG.sample` says *what colour* a
   * box is, `DBG.box` says what colour it is **and which hue family it belongs to**, using exactly
   * the bucket code `DBG.palette()` uses, so a box and the grid can never disagree.
   *
   *   DBG.box(200, 420, 200, 120)
   *   // { r:88.7, g:57.8, b:32.4, lum:63.9, sat:0.635, warm:56.3, family:'warm',
   *   //   hue:26.4, post:true, n:24000 }
   *
   * `x, y` are CSS pixels from the **top left**, `w, h` the box; the numbers are 0-255 display
   * values read from the drawing buffer, so the grade, the fog, the bloom and the ACES curve are
   * all inside them. `family` is DESIGN 23.2's table (`neutral` below sat 0.10, then warm / gold /
   * green / cyan / blue / violet / magenta / red). Synchronous: it forces one frame first, exactly
   * like `DBG.sample`. The readback buffer is cached and reused, so the only allocation is the
   * result object. Never call it in a loop.
   *
   * **ROUND 7 (DESIGN 25.5 #1) adds four keys and removes none** - and this is the last measurement
   * tool anybody will be asked for:
   *
   *   `over235`   how many PIXELS in the box have a display luminance over 235 (the same Rec.709
   *               weighting as `lum`), and `over235Pct` the same count as a percentage of the box
   *               so boxes of different sizes can be compared. A mean cannot see a blown
   *               highlight: a 250-lum sun disc inside a 20 000 px box moves `lum` by 0.5 and
   *               hides completely. Rows 1 and 3 of DESIGN 25.4 need this.
   *   `steps`     how many of **8 luminance sub-bands** (0-255 in eight steps of 32) the box's
   *               PIXELS actually occupy, 0-8. This is DESIGN 25.3 #2 ("three value steps inside
   *               the object") as a number, and it is per pixel and not per box - so an ear that
   *               is one flat cream card scores 1 or 2 however bright its average is, and a
   *               surface with a light face, a mid and a shade scores 3. Rows 2, 4 and 8 need it.
   *   `lumMaxPx` / `lumMinPx` the brightest and darkest SINGLE pixel in the box, which is what
   *               `palette().lumMax` cannot see (that one averages 144 boxes of 56 x 56).
   *
   * All four are pure readback maths over the buffer this call already reads: one extra pass, no
   * allocation, no second frame.
   */
  box(x, y, w, h) {
    if (!renderer) return null;
    x = x | 0; y = y | 0; w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    renderFrame(0.016);
    try {
      const gl = renderer.getContext();
      const cv = renderer.domElement;
      const W = cv.width, H = cv.height;                        // drawing buffer
      const kx = W / Math.max(1, window.innerWidth), ky = H / Math.max(1, window.innerHeight);
      const sx = Math.max(0, Math.min(W - 1, Math.round(x * kx)));
      const sy = Math.max(0, Math.min(H - 1, Math.round((window.innerHeight - y - h) * ky)));
      const sw = Math.max(1, Math.min(W - sx, Math.round(w * kx)));
      const sh = Math.max(1, Math.min(H - sy, Math.round(h * ky)));
      const need = sw * sh * 4;
      if (!boxBuf || boxBufLen < need) { boxBuf = new Uint8Array(need); boxBufLen = need; }
      gl.readPixels(sx, sy, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, boxBuf);
      let r = 0, g = 0, b = 0;
      const n = sw * sh;
      // ---- ROUND 7 (DESIGN 25.5 #1): the per-pixel pass. `stepSeen` is 8 bytes and is reused,
      // so this loop allocates nothing and costs one pass over a buffer already in memory.
      stepSeen.fill(0);
      let over235 = 0, steps = 0, lumMaxPx = 0, lumMinPx = 255;
      for (let i = 0; i < need; i += 4) {
        const pr = boxBuf[i], pg = boxBuf[i + 1], pb = boxBuf[i + 2];
        r += pr; g += pg; b += pb;
        const pl = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
        if (pl > OVER_LUM) over235++;
        if (pl > lumMaxPx) lumMaxPx = pl;
        if (pl < lumMinPx) lumMinPx = pl;
        const sb = (pl * BOX_STEPS / 256) | 0;
        const si = sb >= BOX_STEPS ? BOX_STEPS - 1 : sb;
        if (!stepSeen[si]) { stepSeen[si] = 1; steps++; }
      }
      r /= n; g /= n; b /= n;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = mx > 0 ? (mx - mn) / mx : 0;
      const hue = hueOf(r, g, b, mx, mn);
      return {
        r: +r.toFixed(1), g: +g.toFixed(1), b: +b.toFixed(1),
        lum: +lum.toFixed(1), sat: +sat.toFixed(3), warm: +(r - b).toFixed(1),
        family: familyOf(sat, hue), hue: +hue.toFixed(1),
        // ROUND 7 (DESIGN 25.5 #1) - additive, nothing above changed
        over235, over235Pct: +(over235 / n * 100).toFixed(2),
        steps, lumMaxPx: +lumMaxPx.toFixed(1), lumMinPx: +lumMinPx.toFixed(1),
        post: usePost(), n,
        // ROUND 15 (crops' request): with `World` down the floor reads 44 instead of 86 and looks
        // exactly like a regression, so every box now says whether the rig was live. Additive.
        rig: World ? 'world' : 'fallback',
      };
    } catch (e) {
      fail('DBG.box', e);
      return null;
    }
  },

  /**
   * **`DBG.boxField(x, y, w, h)` - `DBG.box` plus `inFieldPct` (round 10, DESIGN 28.5).**
   * Crops has asked for this since round 8: "how much of this box is actually field?" is an
   * argument between two modules that both only see half the picture, so the answer is a probe.
   *
   *   DBG.boxField(100, 380, 600, 260)
   *   // { ...every key DBG.box returns...,
   *   //   inFieldPx: 41233, inFieldPct: 26.4,      the box pixels whose ground point is inside a
   *   //   skyPct: 3.1, groundPct: 96.9,            PLANTED field rect / above the horizon / on ground
   *   //   perField: { home: 26.4 },                the same percentage split per field id
   *   //   fieldsLive: true }
   *
   * **How the ground point is found.** Each pixel's view ray is unprojected and intersected with
   * the plane `y = 0`. That is exact inside a field: every field rect sits on a flat building pad
   * (`world/height.js` PADS, applied last), where `groundAt` returns 0 to the millimetre, so a
   * rect test against `Crops.fields[i].{x0,x1,z0,z1}` is the true answer there. Off-pad the valley
   * undulates +/-1.2 m, so a ray landing on a field EDGE can be off by a metre or two of ground -
   * which is why `perField` is published next to the percentage and not instead of it.
   *
   * A pixel whose ray never meets the plane (sky, or a ray pointing up) counts in `skyPct` and in
   * NO field; a pixel showing a plant 1 m away maps to the ground BEHIND that plant, which is the
   * honest reading of "the ground point under this pixel". `fieldsLive` is false when the crops
   * module is down, in which case `inFieldPct` is 0 and means nothing.
   *
   * Cost: one frame (the same one `box` reads) plus one unproject per pixel - about 2 ms for a
   * 600 x 260 box. Synchronous, never call it in a loop.
   */
  boxField(x, y, w, h) {
    const b = DBG.box(x, y, w, h);
    if (!b) return null;
    try {
      const cv = renderer.domElement;
      const W = cv.width, H = cv.height;
      const kx = W / Math.max(1, window.innerWidth), ky = H / Math.max(1, window.innerHeight);
      const sx = Math.max(0, Math.min(W - 1, Math.round(x * kx)));
      const sy = Math.max(0, Math.min(H - 1, Math.round((window.innerHeight - y - h) * ky)));
      const sw = Math.max(1, Math.min(W - sx, Math.round(w * kx)));
      const sh = Math.max(1, Math.min(H - sy, Math.round(h * ky)));
      const n = sw * sh;
      camera.updateMatrixWorld();
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      const fs = (Crops && Crops.fields) || [];
      const per = {};
      let inField = 0, sky = 0;
      const iw = Math.max(1, window.innerWidth), ih = Math.max(1, window.innerHeight);
      for (let py = 0; py < sh; py++) {
        // readPixels hands rows back bottom-up: buffer row 0 is the BOTTOM of the box
        const cssY = (y + h) - (py + 0.5) * (h / sh);
        const ny = 1 - 2 * (cssY / ih);
        for (let pxi = 0; pxi < sw; pxi++) {
          const cssX = (sx + pxi + 0.5) / kx;
          const nx = 2 * (cssX / iw) - 1;
          _bfRay.set(nx, ny, -1).unproject(camera);
          const dx = _bfRay.x - cx, dy = _bfRay.y - cy, dz = _bfRay.z - cz;
          if (dy > -1e-5) { sky++; continue; }
          const s = -cy / dy;
          if (s <= 0) { sky++; continue; }
          const gx = cx + dx * s, gz = cz + dz * s;
          for (let i = 0; i < fs.length; i++) {
            const f = fs[i];
            if (f.planted && gx >= f.x0 && gx <= f.x1 && gz >= f.z0 && gz <= f.z1) {
              inField++;
              per[f.id] = (per[f.id] || 0) + 1;
              break;
            }
          }
        }
      }
      const out = Object.assign({}, b);
      out.inFieldPx = inField;
      out.inFieldPct = +(inField / n * 100).toFixed(2);
      out.skyPct = +(sky / n * 100).toFixed(2);
      out.groundPct = +(100 - out.skyPct).toFixed(2);
      out.perField = {};
      for (const k in per) out.perField[k] = +(per[k] / n * 100).toFixed(2);
      out.fieldsLive = !!(Crops && Crops.fields && Crops.fields.length);
      return out;
    } catch (e) {
      fail('DBG.boxField', e);
      return null;
    }
  },

  /**
   * **`DBG.groundProbe(x, z, r)` - does the GROUND read as ground (round 16, T2).**
   *
   *   DBG.groundProbe(60, 40, 30)     // the ground square 60 m wide centred on (60,40)
   *   // { live:true, tones:6, steps:7, sat:0.42, warm:31.5, detail:0.11,
   *   //   screen:{x,y,w,h}, n:24000 }
   *
   * `box` says what colour a SCREEN rectangle is. This says whether the ground inside a
   * WORLD-space square reads as ground, which is the question the five failed ground tuning
   * passes could not answer: a smooth tan slab and a six-tone patchwork can share a mean.
   * The square [x-r,x+r] x [z-r,z+r] is projected through the live camera (its four corners at
   * ground height), clamped to the frame, and measured with ONE readback:
   *
   *   `tones`   distinct quantised colour clusters (4 bits a channel) holding at least 0.8 %
   *             of the box's pixels. A one-gradient felt scores 1-2; the row asks >= 4 at 40 m.
   *   `steps`   the 8 luminance sub-bands the box's pixels occupy (same as `box`).
   *   `sat`,`warm`  the mean saturation and r-b, as everywhere else.
   *   `detail`  edge density of a 64x36 downsample of the box: the fraction of neighbouring
   *             pixel pairs whose luminance differs by more than 7. A felt is ~0.00-0.02;
   *             straw, stubble and specks are 0.05 and up. The row asks > 0.
   *
   * Synchronous (forces one frame, like `box`), allocation-free once warm. Returns
   * `{live:false}` when the square is off screen or behind the camera.
   */
  groundProbe(x, z, r) {
    if (!renderer || !camera) return null;
    x = +x || 0; z = +z || 0; r = Math.max(1, +r || 10);
    renderFrame(0.016);
    try {
      const cv = renderer.domElement;
      const W = cv.width, H = cv.height;
      const kx = W / Math.max(1, window.innerWidth), ky = H / Math.max(1, window.innerHeight);
      const vw = window.innerWidth, vh = window.innerHeight;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, ok = 0;
      for (let i = 0; i < 4; i++) {
        const gx = x + ((i === 0 || i === 3) ? -r : r);
        const gz = z + (i < 2 ? -r : r);
        _gp.set(gx, groundY(gx, gz) + 0.05, gz).project(camera);
        if (_gp.z > 1) continue;
        ok++;
        const sx = (_gp.x * 0.5 + 0.5) * vw, sy = (-_gp.y * 0.5 + 0.5) * vh;
        if (sx < x0) x0 = sx;
        if (sx > x1) x1 = sx;
        if (sy < y0) y0 = sy;
        if (sy > y1) y1 = sy;
      }
      if (ok < 3 || x1 - x0 < 10 || y1 - y0 < 8) return { live: false, why: 'square off screen', ok };
      if (x1 <= x0 || y1 <= y0) return { live: false, why: 'square behind the camera', ok };
      x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
      x1 = Math.min(vw, Math.ceil(x1)); y1 = Math.min(vh, Math.ceil(y1));
      const w = x1 - x0, h = y1 - y0;
      const sx = Math.max(0, Math.min(W - 1, Math.round(x0 * kx)));
      const sy = Math.max(0, Math.min(H - 1, Math.round((vh - y1) * ky)));
      const sw = Math.max(1, Math.min(W - sx, Math.round(w * kx)));
      const sh = Math.max(1, Math.min(H - sy, Math.round(h * ky)));
      const need = sw * sh * 4;
      if (!boxBuf || boxBufLen < need) { boxBuf = new Uint8Array(need); boxBufLen = need; }
      const gl = renderer.getContext();
      gl.readPixels(sx, sy, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, boxBuf);
      toneHist.fill(0);
      stepSeen.fill(0);
      let n = 0, sr = 0, sg = 0, sb = 0, steps = 0;
      for (let i = 0; i < need; i += 4) {
        const pr = boxBuf[i], pg = boxBuf[i + 1], pb = boxBuf[i + 2];
        sr += pr; sg += pg; sb += pb; n++;
        toneHist[((pr >> 4) << 8) | ((pg >> 4) << 4) | (pb >> 4)]++;
        const pl = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
        const si = (pl * BOX_STEPS / 256) | 0;
        const k = si >= BOX_STEPS ? BOX_STEPS - 1 : si;
        if (!stepSeen[k]) { stepSeen[k] = 1; steps++; }
      }
      const thr = Math.max(6, n * 0.008);
      let tones = 0;
      for (let i = 0; i < 4096; i++) if (toneHist[i] >= thr) tones++;
      // ---- detail: a 64x36 downsample, then neighbour luminance differences
      const dxs = sw / 64, dys = sh / 36;
      for (let gy = 0; gy < 36; gy++) {
        for (let gx = 0; gx < 64; gx++) {
          const px = Math.min(sw - 1, (gx * dxs) | 0), py = Math.min(sh - 1, (gy * dys) | 0);
          const o = (py * sw + px) * 4;
          GP_LUM[gy * 64 + gx] = 0.2126 * boxBuf[o] + 0.7152 * boxBuf[o + 1] + 0.0722 * boxBuf[o + 2];
        }
      }
      let edges = 0, pairs = 0;
      for (let gy = 0; gy < 36; gy++) {
        for (let gx = 0; gx < 64; gx++) {
          const l = GP_LUM[gy * 64 + gx];
          if (gx < 63) { pairs++; if (Math.abs(l - GP_LUM[gy * 64 + gx + 1]) > 7) edges++; }
          if (gy < 35) { pairs++; if (Math.abs(l - GP_LUM[(gy + 1) * 64 + gx]) > 7) edges++; }
        }
      }
      const rr = sr / n, gg = sg / n, bb = sb / n;
      const mx = Math.max(rr, gg, bb), mn = Math.min(rr, gg, bb);
      /* ROUND 20 (contract 37.4 #1, rows B1/B2): `layers` and `tuftClusters`, measured from the
         SCENE, not from the pixels. The pixels say "this square has tones"; these two say "this
         square is made of several ground systems, and the tufts come in clusters of three or more"
         - which is the difference between a felt with speckle on it and grass. `layers` counts the
         distinct ground detail systems that put at least one instance inside the 2-12 m band round
         (x,z); `tuftClusters` is the mean number of tuft instances per 1.5 m cell that holds any,
         over the tuft systems only. Null-free: both are numbers even when the answer is 0. */
      const band = groundBand(x, z);
      return {
        live: true, tones, steps,
        sat: +(mx > 0 ? (mx - mn) / mx : 0).toFixed(3),
        warm: +(rr - bb).toFixed(1),
        detail: +(edges / Math.max(1, pairs)).toFixed(4),
        layers: band.layers, tuftClusters: band.tuftClusters, bandNames: band.names,
        /* ROUND 18 (T2, row G1): the square's own MEAN LUMINANCE, 0-255, so two groundProbe squares
           in two different parcels can be compared directly - the row asks for two parcels 12 or
           more apart, and until now the only lum a world-space square had was via DBG.box on the
           `screen` rect this returns. Additive; nothing else reads it. */
        lum: +(0.2126 * rr + 0.7152 * gg + 0.0722 * bb).toFixed(1),
        n, screen: { x: x0, y: y0, w, h },
      };
    } catch (e) {
      fail('DBG.groundProbe', e);
      return null;
    }
  },

  /**
   * **`DBG.grainProbe(x, z, r)` - settled grain in a world-space radius (round 16, T3).**
   * Counts the loose-grain instances that have SETTLED (not flying) inside r metres of (x,z),
   * through `Crops.settledIn()`. Want > 0 inside a fresh swath and 0 outside it.
   */
  grainProbe(x, z, r) {
    try {
      const C = Crops;
      if (C && typeof C.settledIn === 'function') return C.settledIn(+x || 0, +z || 0, Math.max(0.5, +r || 5));
      return { live: false, why: 'crops has no settledIn()' };
    } catch (e) {
      fail('DBG.grainProbe', e);
      return null;
    }
  },

  /**
   * **`DBG.only(pattern, on)` - the persistent named-mesh ablation (round 14, C1.1).** This is the
   * instrument every agent in round 14 measures with, and it exists because **a console
   * `visible = false` never sticks**: land's `World.update`, crops' LOD pass and farmer's
   * `Tools.update` all rewrite `visible` every frame, so an ablation done from the console is a
   * no-op by the next frame (round 11 proved the wrong mesh that way, round 13 lost a run to it).
   *
   *   DBG.only('crops:sunflower', true)   // hide every mesh whose name contains that substring
   *   DBG.only('cumulus', true)           // ...and land's cloud puffs
   *   DBG.only('viewmodel', true)         // ...and the scythe
   *   DBG.only('crops:sunflower', false)  // take that one pattern back out
   *   DBG.only(null)                      // clear the whole set and put everything back
   *   DBG.only()                          // report: { on, patterns, hits, names }
   *
   * **How it works.** The set of lower-cased substrings is applied in a pass placed **after every
   * module update and before `renderFrame`** (see `applyOnly()` in the frame loop), so nothing can
   * undo it inside the frame it is measured in. The whole scene graph is walked, not just the top
   * level, so a pattern reaches a mesh inside any group. Matching is a case-insensitive substring
   * test on `object.name`.
   *
   * **It hides and it never shows.** An object a module had already hidden for its own LOD stays
   * hidden. What the pass hid is remembered and restored the moment its pattern is removed or the
   * set is cleared, so `DBG.only(null)` really hands the scene back - including meshes a chunk LOD
   * had turned off, which come back off.
   *
   * It costs one scene traverse per frame **while the set is non-empty** and nothing at all when it
   * is empty, and it allocates nothing per frame once warm (the `Set`/`Map` are module-level and the
   * name list is capped at 24). Land's own `World.ablate(1..5)` still works and is still the cheaper
   * dial for his five weather layers; this one covers everybody.
   */
  only(pattern, on) {
    if (pattern === null || pattern === undefined) {
      const had = onlySet.size;
      onlySet.clear();
      restoreOnly();
      return { on: false, cleared: had, patterns: [] };
    }
    if (arguments.length === 0) return DBG.onlyState();
    const s = String(pattern).toLowerCase();
    if (on === false) { onlySet.delete(s); restoreOnly(); }
    else onlySet.add(s);
    return DBG.onlyState();
  },
  /** What the ablation is doing right now: `{ on, patterns, hits, names, saved }`. */
  onlyState() {
    return {
      on: onlySet.size > 0,
      patterns: Array.from(onlySet),
      hits: onlyHits,
      names: onlyNames.slice(0, 24),
      saved: onlySaved.size,
    };
  },

  /**
   * **`DBG.blobProbe(pattern, x, y, w, h)` - what does this named thing actually PUT on screen?**
   * (round 15, P13, DESIGN 34.3 #2). This is the instrument land and life measure the rain and the
   * yard litter with, and it exists because eight rounds of "the rain is fixed" reports were true
   * on a drop count and false on the png: a count of instances says nothing about whether the
   * pixels they paint are 2 px slanted streaks or 20 px white bokeh discs.
   *
   *   DBG.blobProbe('weather:rain', 0, 0, 1280, 720)
   *   // { pattern: 'weather:rain', hidden: 3, names: ['weather:rain', ...],
   *   //   added: 21488, coverage: 0.0233, blobs: 1902,
   *   //   maxBlobPx: 7, p95BlobPx: 4, maxBlobSide: 6, p95BlobSide: 3,
   *   //   maxBlobThin: 3, p95BlobThin: 2, slantDeg: 71.4, slantN: 1902, minCluster: 3, ... }
   *
   * **How it works.** It renders the frame TWICE, synchronously, inside this one call: once as it
   * is, once with every mesh whose lower-cased `name` contains `pattern` hidden (the same
   * whole-scene traverse `DBG.only` uses, via `blobVisit`), reading the box back after each. Then
   * it diffs the two readbacks inside the box and labels the changed pixels. Both renders happen in
   * this one call and no module `update()` runs between them, so the only difference between the
   * two frames is the hidden meshes - no second frame is needed and nothing animates under the
   * probe. Every mesh's previous `visible` is restored in a `finally`, so a probe that throws
   * cannot leave a layer invisible.
   *
   * **The keys.**
   *
   *   `added`      pixels whose red, green OR blue channel differs by more than 6 between the two
   *                renders. This is the mesh's whole footprint, including the pixels it was hiding.
   *   `coverage`   `added / n`, the fraction of the SAMPLED pixels. At pixelRatio 1 (what the
   *                harness runs at) `n === w * h`, so this is exactly `added / (w * h)`; it is
   *                computed against `n` so it stays a true fraction at any pixel ratio.
   *   `blobs`      connected components of the changed pixels, **4-connectivity** (up/down/left/
   *                right only - diagonal touching does NOT join two blobs).
   *   `maxBlobPx` / `p95BlobPx`
   *                the largest component's bounding-box **diagonal**, and the 95th percentile of
   *                all of them, in CSS pixels. "Diameter" is read as the diagonal - the longest
   *                distance across the box - and that is stated here so the number is not
   *                ambiguous. Because a diagonal flatters a long thin streak, the two readings that
   *                matter for "streak or disc" are published next to it:
   *   `maxBlobSide` / `p95BlobSide`
   *                the LONGER bounding-box side. A round disc has side === thin.
   *   `maxBlobThin` / `p95BlobThin`
   *                the SHORTER bounding-box side - the streak's WIDTH. This is the number that
   *                separates "2-3 px slanted streaks" from "8-24 px bokeh discs", and it is the one
   *                row P1's `maxBlobPx <= 8` should be read against when the streaks are long.
   *   `slantDeg`   the mean major-axis angle of the components, **0 = horizontal, 90 = vertical**,
   *                in [0,180). Computed per component from its second moments
   *                (`0.5 * atan2(2*mxy, mxx - myy)`) and averaged with the doubled-angle circular
   *                mean, so components at 5 deg and 175 deg average to 0 rather than to 90. Only
   *                components of 4 px or more contribute - a 2 px blob has no meaningful axis and
   *                would drag the mean towards horizontal. `slantN` says how many did.
   *   `minCluster` the SMALLEST component's area in px. Row P3 reads this: a yard tuft drawn as a
   *                singleton is `minCluster: 1`, a tuft drawn in a drift is not.
   *   `hidden` / `names`
   *                how many meshes the pattern matched and the first 12 of their names. **Check
   *                `hidden` before believing any number**: `added: 0` with `hidden: 0` means the
   *                pattern matched nothing, which is a different fact from "this layer is
   *                invisible".
   *
   * Sizes are reported in CSS pixels (the device-pixel bbox divided by the pixel ratio), because
   * that is the unit the pngs and the rows are written in.
   *
   * Cost: two scene renders and two readbacks of the box, plus one labelling pass. The scratch
   * buffers, the flood-fill stack and the three size histograms are module level and grown once,
   * so a call allocates nothing but the result object. Synchronous; never call it in a loop.
   */
  blobProbe(pattern, x, y, w, h) {
    if (!renderer) return null;
    const pat = (typeof pattern === 'string') ? pattern.toLowerCase() : '';
    if (!pat) {
      return { live: false, error: 'blobProbe needs a name pattern, e.g. DBG.blobProbe("weather:rain",0,0,1280,720)' };
    }
    x = x | 0; y = y | 0; w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    try {
      const gl = renderer.getContext();
      const cv = renderer.domElement;
      const W = cv.width, H = cv.height;                        // drawing buffer
      const kx = W / Math.max(1, window.innerWidth), ky = H / Math.max(1, window.innerHeight);
      const sx = Math.max(0, Math.min(W - 1, Math.round(x * kx)));
      const sy = Math.max(0, Math.min(H - 1, Math.round((window.innerHeight - y - h) * ky)));
      const sw = Math.max(1, Math.min(W - sx, Math.round(w * kx)));
      const sh = Math.max(1, Math.min(H - sy, Math.round(h * ky)));
      const n = sw * sh;
      const need = n * 4;
      if (!blobA || blobLen < need) {
        blobA = new Uint8Array(need); blobB = new Uint8Array(need); blobLen = need;
        blobMask = new Uint8Array(n); blobMaskLen = n;
        blobStack = new Int32Array(n); blobStackLen = n;
      }
      // ---- pass 1: the frame exactly as it is
      renderFrame(0.016);
      gl.readPixels(sx, sy, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, blobA);
      // ---- pass 2: the same frame with everything the pattern names hidden
      blobPat = pat;
      blobSavedN = 0;
      blobNames.length = 0;
      let hidden = 0;
      try {
        scene.traverse(blobVisit);
        hidden = blobSavedN;
        renderFrame(0.016);
        gl.readPixels(sx, sy, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, blobB);
      } finally {
        for (let i = 0; i < blobSavedN; i++) {
          try { blobSavedObj[i].visible = blobSavedVis[i]; } catch (e) { /* ignore */ }
        }
      }
      // ---- the diff. `M` is 0 same / 1 changed+unvisited / 2 visited.
      const A = blobA, B = blobB, M = blobMask, ST = blobStack;
      blobDiagHist.fill(0); blobSideHist.fill(0); blobThinHist.fill(0);
      let added = 0;
      for (let i = 0, p = 0; i < need; i += 4, p++) {
        const dr = A[i] - B[i], dg = A[i + 1] - B[i + 1], db = A[i + 2] - B[i + 2];
        const hit = (dr > 6 || dr < -6 || dg > 6 || dg < -6 || db > 6 || db < -6);
        M[p] = hit ? 1 : 0;
        if (hit) added++;
      }
      // ---- label the connected components and measure each one
      let blobs = 0;
      let minCluster = 0;
      let sinSum = 0, cosSum = 0, slantN = 0;
      for (let p = 0; p < n; p++) {
        if (M[p] !== 1) continue;
        blobs++;
        let sp = 0;
        ST[sp++] = p;
        M[p] = 2;
        let area = 0, x0 = sw, x1 = -1, y0 = sh, y1 = -1;
        let scx = 0, scy = 0, sxx = 0, syy = 0, sxy = 0;
        while (sp > 0) {
          const q = ST[--sp];
          const qy = (q / sw) | 0;
          const qx = q - qy * sw;
          area++;
          scx += qx; scy += qy;
          sxx += qx * qx; syy += qy * qy; sxy += qx * qy;
          if (qx < x0) x0 = qx;
          if (qx > x1) x1 = qx;
          if (qy < y0) y0 = qy;
          if (qy > y1) y1 = qy;
          if (qx > 0 && M[q - 1] === 1) { M[q - 1] = 2; ST[sp++] = q - 1; }
          if (qx < sw - 1 && M[q + 1] === 1) { M[q + 1] = 2; ST[sp++] = q + 1; }
          if (qy > 0 && M[q - sw] === 1) { M[q - sw] = 2; ST[sp++] = q - sw; }
          if (qy < sh - 1 && M[q + sw] === 1) { M[q + sw] = 2; ST[sp++] = q + sw; }
        }
        if (!minCluster || area < minCluster) minCluster = area;
        // the bounding box in CSS px, and the three size readings of it
        const bw = (x1 - x0 + 1) / kx, bh = (y1 - y0 + 1) / ky;
        const diag = Math.sqrt(bw * bw + bh * bh);
        const side = bw > bh ? bw : bh, thin = bw > bh ? bh : bw;
        blobDiagHist[blobBin(diag, blobDiagHist.length)]++;
        blobSideHist[blobBin(side, blobSideHist.length)]++;
        blobThinHist[blobBin(thin, blobThinHist.length)]++;
        // the major axis, from the second central moments (device px; only the ratio matters)
        if (area >= 4) {
          const cx = scx / area, cy = scy / area;
          const mxx = sxx / area - cx * cx;
          const myy = syy / area - cy * cy;
          const mxy = sxy / area - cx * cy;
          const th = 0.5 * Math.atan2(2 * mxy, mxx - myy);
          sinSum += Math.sin(2 * th);
          cosSum += Math.cos(2 * th);
          slantN++;
        }
      }
      let slantDeg = 0;
      if (slantN) {
        // the doubled-angle circular mean, mapped back into [0,180) with 0 = horizontal
        let d = 0.5 * Math.atan2(sinSum, cosSum) * 180 / Math.PI;
        if (d < 0) d += 180;
        slantDeg = +d.toFixed(1);
      }
      return {
        live: true,
        pattern: pat,
        box: { x, y, w, h },
        hidden,
        names: blobNames.slice(0, 12),
        added,
        coverage: +(added / n).toFixed(4),
        blobs,
        maxBlobPx: blobTop(blobDiagHist), p95BlobPx: blobPct(blobDiagHist, blobs, 0.95),
        maxBlobSide: blobTop(blobSideHist), p95BlobSide: blobPct(blobSideHist, blobs, 0.95),
        maxBlobThin: blobTop(blobThinHist), p95BlobThin: blobPct(blobThinHist, blobs, 0.95),
        slantDeg, slantN,
        minCluster,
        post: usePost(), n, pxRatio: +kx.toFixed(3),
      };
    } catch (e) {
      fail('DBG.blobProbe', e);
      return null;
    }
  },

  /**
   * **`DBG.headProbe(x, y, w, h, cropId)` - `DBG.box` with one crop's HEAD alone in the frame
   * (round 14, C1.2, rows R6 and R7).** `floorProbe` measures the floor with the canopy out; this
   * measures the flower with everything else out, which is the only way to answer "is the sunflower
   * head a 1.0-1.5 m flat yellow disc" with a number instead of an opinion.
   *
   *   DBG.headProbe(300, 250, 600, 350, 'sunflower')
   *   // { ...every key DBG.box returns, measured with the heads ALONE...,
   *   //   cropId: 'sunflower',
   *   //   hidden: 333, kept: 8, cropsMeshes: 341,
   *   //   hiddenNames: [...24], keptNames: ['crops:sunflower:0:near', ...],
   *   //   rule: 'hide crops:* whose name has neither the crop id nor "head"' }
   *
   * **The rule, exactly as specified.** Every object in the scene whose `name` starts with `crops:`
   * is hidden **except** one whose name contains the crop id (`sunflower`) **or** the word `head`.
   * So what is left in the frame is the named crop's own meshes - its heads, and, if crops names a
   * chunk after the field, that field's stalks and leaves too - plus everything that is NOT crops
   * (terrain, buildings, life, the view model). Crops owns the head naming this round; if he gives
   * the head meshes a distinct name (`crops:sunflower:head`) the second half of the rule picks them
   * up with no change here.
   *
   * **It restores.** Every mesh's previous `visible` flag is saved and put back in a `finally`, so a
   * probe that throws cannot leave a field invisible, and a chunk crops had already hidden for its
   * LOD comes back hidden rather than being forced visible for a frame.
   *
   * If `cropId` is omitted the probe reports the rule it *would* have used and measures nothing.
   * Cost: one frame plus one scene traverse. Synchronous; never call it in a loop.
   *
   * **ROUND 14, crops' request - the optional sixth argument `role`.** Crops is right that the name
   * rule alone cannot isolate a head: his chunk meshes are `crops:<field>:<n>:near|mid`, so the rule
   * keeps the whole plant and the number is the plant's. The fix is a **role gate**, and per the
   * ownership rule the gate belongs in crops' shader, not in my traverse - he carries `aRole` per
   * vertex (1 head/flower, 2 fruit, 3 foliage) and offered a `uIsoRole` uniform. So:
   *
   *   DBG.headProbe(x, y, w, h, 'sunflower')          // the whole plant, name rule only
   *   DBG.headProbe(x, y, w, h, 'sunflower', 1)      // ...and ask crops to isolate role 1
   *
   * When `role` is given the probe calls **`Crops.setIsoRole(role)`** before measuring and
   * `Crops.setIsoRole(0)` after, both guarded, and reports `roleGate: 'crops'` or `'none'`. Until
   * crops lands `setIsoRole` the argument is accepted, reported as `roleGate:'none'`, and changes
   * nothing - so this is safe to call today and starts working the moment his uniform exists.
   */
  headProbe(x, y, w, h, cropId, role) {
    if (!renderer) return null;
    const id = (typeof cropId === 'string' && cropId) ? cropId.toLowerCase() : '';
    if (!id) {
      return { live: false, error: 'headProbe needs a cropId, e.g. DBG.headProbe(300,250,600,350,"sunflower")',
        rule: 'hide crops:* whose name has neither the crop id nor "head"' };
    }
    // ROUND 15 (crops' bug report, and it was mine): crops names its chunk meshes
    // `crops:<FIELD id>:<n>:<band>`, and for five of the six fields the field id and the crop id are
    // the same word - but Home Wheat's field id is `home` while its crop is `wheat`. The old rule
    // matched on the crop id alone, so `headProbe(...,'wheat',1)` hid EVERY crops mesh including the
    // wheat and measured bare terrain (`kept 0` of 341). The rule now accepts the crop id **and
    // every field id that plants it**, which is the `cropOf(name)` map crops asked for and costs
    // nothing because `FIELDS` is already imported here.
    const tokens = headTokens(id);
    const saved = [];
    const keptNames = [];
    const hiddenNames = [];
    let cropsMeshes = 0;
    // the role gate: crops owns it, core only asks (see the doc block above)
    let gate = 'none';
    const wantRole = (typeof role === 'number' && role > 0) ? role : 0;
    if (wantRole && Crops && typeof Crops.setIsoRole === 'function') {
      try { Crops.setIsoRole(wantRole); gate = 'crops'; } catch (e) { fail('DBG.headProbe.setIsoRole', e); }
    }
    try {
      scene.traverse((o) => {
        const n = o.name;
        if (!n || n.indexOf('crops:') !== 0) return;
        cropsMeshes++;
        const ln = n.toLowerCase();
        // keep the named crop's own meshes and anything explicitly named a head; hide the rest
        let keep = ln.indexOf('head') >= 0;
        if (!keep) for (let i = 0; i < tokens.length; i++) if (ln.indexOf(tokens[i]) >= 0) { keep = true; break; }
        if (keep) { keptNames.push(n); return; }
        saved.push([o, o.visible]);
        hiddenNames.push(n);
        o.visible = false;
      });
      const b = DBG.box(x, y, w, h);
      const out = Object.assign({}, b || {});
      out.cropId = id;
      out.tokens = tokens.slice();       // the name fragments the rule accepted, for the report
      out.hidden = saved.length;
      out.kept = keptNames.length;
      out.cropsMeshes = cropsMeshes;
      out.hiddenNames = hiddenNames.slice(0, 24);
      out.keptNames = keptNames.slice(0, 24);
      out.rule = 'hide crops:* whose name has neither a token of the crop (' + tokens.join('|')
               + ') nor "head"';
      out.role = wantRole;
      out.roleGate = gate;      // 'crops' when Crops.setIsoRole took it, 'none' until it lands
      // crops' second instrument request: with `World` down the floor reads 44 instead of 86 and
      // looks exactly like a regression, so say plainly whether the rig was live.
      out.rig = World ? 'world' : 'fallback';
      out.warn = (keptNames.length === 0 && cropsMeshes > 0)
        ? 'kept 0 crops meshes: the tokens matched nothing, so this number is the terrain, not the crop'
        : null;
      out.live = !!b;
      return out;
    } catch (e) {
      fail('DBG.headProbe', e);
      return null;
    } finally {
      for (let i = 0; i < saved.length; i++) saved[i][0].visible = saved[i][1];
      // always clear the gate, even if the measurement threw, so a later probe is not isolating
      if (gate === 'crops') { try { Crops.setIsoRole(0); } catch (e) { /* ignore */ } }
    }
  },

  /**
   * **`DBG.floorProbe(x, y, w, h)` - `DBG.box` with the canopy taken out of the frame (round 13,
   * C1, DESIGN 32.3 #2).** This is the instrument row F1 is measured with, and it exists because
   * **four rounds of agents measured the canopy over the floor and called the floor fixed.**
   *
   *   DBG.floorProbe(400, 500, 500, 180)
   *   // { ...every key DBG.box returns, measured with the canopy HIDDEN...,
   *   //   hidden: 121,  kept: 7,  cropsMeshes: 128,   the ablation itself
   *   //   hiddenNames: ['crops:home:0:near', ...]     first 24 of them, for the report
   *   //   keptNames: ['crops:home:floor', 'crops:piles', ...]
   *   //   rule: 'hide crops:* except *:floor, crops:piles, crops:carpet' }
   *
   * **The rule, exactly.** Every object in the scene whose `name` starts with `crops:` is hidden
   * **except**
   *
   *   - the floor sheets  - any name matching `crops:<fieldId>:floor`  (`crops/floor.js`)
   *   - the litter        - `crops:piles` and `crops:carpet`           (`crops/loose.js`)
   *
   * So what is left in the frame is the ground sheet, the settled straw and grain lying on it, and
   * everything that is NOT crops (terrain, decals, buildings, life, the farmer's view model). The
   * airborne bits (`crops:fly`, `crops:bits`) are hidden with the canopy: they are in the air, not
   * on the floor, and a bit 40 cm over the sheet is not a measurement of the sheet.
   *
   * **It restores.** Every mesh's previous `visible` flag is saved and put back in a `finally`, so
   * a probe that throws cannot leave a field invisible - and a chunk mesh crops had already hidden
   * for its LOD is restored to `false`, not forced to `true`.
   *
   * Cost: one frame (the same one `box` reads) plus one scene traverse. Synchronous, never call it
   * in a loop. If the crops module is down, `cropsMeshes` is 0 and the numbers are the plain `box`
   * numbers - which is the honest answer, not an error.
   */
  floorProbe(x, y, w, h) {
    if (!renderer) return null;
    const saved = [];
    const keptNames = [];
    const hiddenNames = [];
    let cropsMeshes = 0;
    try {
      scene.traverse((o) => {
        const n = o.name;
        if (!n || n.indexOf('crops:') !== 0) return;
        cropsMeshes++;
        // keep the floor sheets and the settled litter, hide the rest of the crops module.
        // ROUND 16 (T3): the straw floor - stubble, settled grain and the mulch band - is ON the
        // floor, so it joins the kept set; without it `floorProbe` measured the bare mulch sheet
        // and called the straw floor a 4-step slab.
        const keep = /:floor$/.test(n) || n === 'crops:piles' || n === 'crops:carpet'
          || n === 'crops:stubble' || n === 'crops:grain' || n === 'crops:mulch';
        if (keep) { keptNames.push(n); return; }
        // save the OLD flag: a chunk mesh crops had already hidden for its LOD must come back
        // hidden, not be forced visible for a frame (that would spike the triangle count)
        saved.push([o, o.visible]);
        hiddenNames.push(n);
        o.visible = false;
      });
      const b = DBG.box(x, y, w, h);
      const out = Object.assign({}, b || {});
      out.hidden = saved.length;
      out.kept = keptNames.length;
      out.cropsMeshes = cropsMeshes;
      out.hiddenNames = hiddenNames.slice(0, 24);
      out.keptNames = keptNames;
      out.rule = 'hide crops:* except *:floor, crops:piles, crops:carpet';
      out.live = !!b;
      return out;
    } catch (e) {
      fail('DBG.floorProbe', e);
      return null;
    } finally {
      for (let i = 0; i < saved.length; i++) saved[i][0].visible = saved[i][1];
    }
  },

  /**
   * **The round 5 acceptance probe (DESIGN 23.2 / 23.6 #1).** It samples a 16 x 9 grid of
   * 56 x 56 px boxes over the frame from the *composited* canvas - the same readback
   * `DBG.sample` uses, so the numbers include the grade, the fog, the bloom and the ACES tone
   * map - converts every box to HSV and buckets it into a hue family.
   *
   *   DBG.palette()
   *   { families: { neutral:12.5, warm:31.2, gold:18.1, green:9.7, cyan:0, blue:11.8,
   *                 violet:0, magenta:0, red:2.1 },        // percent of the frame
   *     neutral: 12.5, lumMin: 38, lumMax: 214,
   *     spread: 4,                                          // families at >= 3 % (neutral excluded)
   *     boxes: [ { x, y, r, g, b, lum, sat, hue, family }, ... 144 ] }
   *
   * `spread` counts the **chromatic** families only: a frame that is 90 % neutral must not pass
   * on the strength of its grey. `families.neutral` is the grey percentage DESIGN 23.2 row 1
   * caps at 35 %. `spreadAll` is the same count with neutral included, for anyone who wants the
   * literal reading of "the count of families at >= 3 %". Synchronous, one extra frame, and it
   * allocates only when you call it (the readback buffer is reused between calls).
   *
   * **ROUND 6 (DESIGN 24.5 #1) adds three keys and removes none:** `bands` - how many of the 12
   * luminance buckets (0-255 split into 12 steps of 21.33) the 144 boxes actually use, which is
   * row 2 of 24.4 and the direct measure of "every surface is one flat colour" - plus `bandWidth`
   * and `bandHist` (the 12 counts, index 0 = the darkest). `families`, `neutral`, `spread`,
   * `spreadAll`, `phase`, `weather`, `preset`, `post`, `n` and `boxes` are exactly as they were.
   */
  palette() {
    if (!renderer) return null;
    renderFrame(0.016);
    try {
      const gl = renderer.getContext();
      const cv = renderer.domElement;
      const W = cv.width, H = cv.height;                        // drawing buffer
      if (!palBuf || palW !== W || palH !== H) { palBuf = new Uint8Array(W * H * 4); palW = W; palH = H; }
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, palBuf);

      const kx = W / Math.max(1, window.innerWidth);
      const ky = H / Math.max(1, window.innerHeight);
      const cw = window.innerWidth / PAL_COLS;                  // 80 px at 1280 wide
      const ch = window.innerHeight / PAL_ROWS;                 // 80 px at 720 high
      const bw = Math.min(PAL_BOX, cw), bh = Math.min(PAL_BOX, ch);
      const counts = palCounts;
      counts.fill(0);
      bandSeen.fill(0);
      const bandCounts = new Int32Array(PAL_BANDS);
      const boxes = [];
      let lumMin = 1e9, lumMax = -1e9, n = 0, bands = 0;
      for (let gy = 0; gy < PAL_ROWS; gy++) {
        for (let gx = 0; gx < PAL_COLS; gx++) {
          // the box is centred in its cell, so the 16 x 9 grid covers the whole frame
          const cx = gx * cw + cw * 0.5, cy = gy * ch + ch * 0.5;
          const sx = Math.max(0, Math.min(W - 1, Math.round((cx - bw * 0.5) * kx)));
          const sy = Math.max(0, Math.min(H - 1, Math.round((window.innerHeight - cy - bh * 0.5) * ky)));
          const sw = Math.max(1, Math.min(W - sx, Math.round(bw * kx)));
          const sh = Math.max(1, Math.min(H - sy, Math.round(bh * ky)));
          let r = 0, g = 0, b = 0;
          const np = sw * sh;
          for (let y = 0; y < sh; y++) {
            let i = ((sy + y) * W + sx) * 4;
            for (let x = 0; x < sw; x++, i += 4) { r += palBuf[i]; g += palBuf[i + 1]; b += palBuf[i + 2]; }
          }
          r /= np; g /= np; b /= np;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const sat = mx > 0 ? (mx - mn) / mx : 0;
          const hue = hueOf(r, g, b, mx, mn);
          const fam = familyOf(sat, hue);
          counts[PAL_INDEX[fam]]++;
          if (lum < lumMin) lumMin = lum;
          if (lum > lumMax) lumMax = lum;
          // ROUND 6 (DESIGN 24.4 row 2): how many of the 12 luminance buckets the frame uses.
          // 0-255 split into 12 is 21.33 per bucket; a frame that lives in three of them is the
          // "one flat colour" diagnosis in a number.
          const band = Math.min(PAL_BANDS - 1, Math.max(0, Math.floor(lum * PAL_BANDS / 256)));
          if (!bandSeen[band]) { bandSeen[band] = 1; bands++; }
          bandCounts[band]++;
          n++;
          boxes.push({
            x: Math.round(cx - bw * 0.5), y: Math.round(cy - bh * 0.5),
            r: +r.toFixed(1), g: +g.toFixed(1), b: +b.toFixed(1),
            lum: +lum.toFixed(1), sat: +sat.toFixed(3), hue: +hue.toFixed(1), family: fam,
          });
        }
      }
      const families = {};
      let spread = 0, spreadAll = 0;
      for (let i = 0; i < PAL_FAMILIES.length; i++) {
        const name = PAL_FAMILIES[i];
        const pct = n ? (counts[i] / n) * 100 : 0;
        families[name] = +pct.toFixed(1);
        if (pct >= 3) { spreadAll++; if (name !== 'neutral') spread++; }
      }
      const bandHist = [];
      for (let i = 0; i < PAL_BANDS; i++) bandHist.push(bandCounts[i]);
      return {
        families,
        neutral: families.neutral,
        lumMin: +lumMin.toFixed(1), lumMax: +lumMax.toFixed(1),
        spread, spreadAll,
        // ROUND 6 (DESIGN 24.5 #1): `bands` is how many of the 12 luminance buckets (0-255 in 12
        // steps of 21.33) the 144 boxes actually use. Row 2 of 24.4 wants all 12.
        bands, bandWidth: +(256 / PAL_BANDS).toFixed(2), bandHist,
        phase: S.phase, weather: (S.weather && S.weather.kind) || 'clear',
        preset: gradeState.preset, post: usePost(), n,
        boxes,
      };
    } catch (e) {
      fail('DBG.palette', e);
      return null;
    }
  },

  /**
   * Everything that is actually applied to the light, the fog and the exposure right now
   * (round 5: it also reports **who owns the fog range** and the live grade preset).
   */
  light() {
    const sun = findSun();
    const fog = scene.fog;
    const rig = (World && World.lightRig) || null;
    return {
      exposure: renderer ? renderer.toneMappingExposure : 0,
      exposureOverride: EXPOSURE_ABS,
      grade: { phase: S.phase, weather: (S.weather && S.weather.kind) || 'clear',
               preset: gradeState.preset, blending: gradeState.blending },
      sun: sun ? { color: '#' + sun.color.getHexString(), intensity: +sun.intensity.toFixed(3), shadow: sun.castShadow } : null,
      fog: fog && fog.isFog ? { near: +fog.near.toFixed(1), far: +fog.far.toFixed(1), color: '#' + fog.color.getHexString() } : null,
      fogSource: fogState.source,
      // round 11 (A12): land's rig numbers, reported so nobody mistakes them for the live fog
      fogRig: fogState.rig,
      fogPreset: fogState.preset,
      lightRig: rig ? {
        sun: rig.sun, hemiSky: rig.hemiSky, hemiGround: rig.hemiGround, hemiIntensity: rig.hemiIntensity,
        fill: rig.fill, ambient: rig.ambient, fog: rig.fog, exposure: rig.exposure,
        shadow: (rig.shadow ? rig.shadow : null),
        /**
         * ROUND 9 (DESIGN 27.5): the seven FROZEN keys land writes and core and crops read -
         * `sunCol, sunInt, ambCol, ambInt, fogCol, fogDensity, wet`. Core reads them and never
         * writes them; when land has not landed them yet this is null and nobody is owed anything.
         */
        frozen: rig && rig.sunCol !== undefined ? {
          sunCol: rig.sunCol, sunInt: rig.sunInt,
          ambCol: rig.ambCol, ambInt: rig.ambInt,
          fogCol: rig.fogCol, fogDensity: rig.fogDensity, wet: rig.wet,
        } : null,
      } : null,
      /**
       * ROUND 6 (DESIGN 24.5 #3): the shadow, as it is applied right now. `source` says who owns
       * the numbers - `"lightRig"` when land publishes `World.lightRig.shadow`, `"core"` when core
       * is still running its own fallback. `elev` is the sun elevation in degrees, so "the sun is
       * at 11 degrees and the shadow is 41 m long" can be checked from one call.
       */
      shadow: {
        source: shadowState.source,
        type: shadowState.type,
        enabled: !!(renderer && renderer.shadowMap.enabled),
        autoUpdate: !!(renderer && renderer.shadowMap.autoUpdate),
        mapSize: shadowState.mapSize,
        extent: shadowState.extent,
        spanM: shadowState.extent * 2,
        elev: shadowState.elev,
        sun: sun ? {
          color: '#' + sun.color.getHexString(), intensity: +sun.intensity.toFixed(3),
          castShadow: !!sun.castShadow,
          intensity: sun.shadow.intensity,
          bias: sun.shadow.bias, normalBias: sun.shadow.normalBias, radius: sun.shadow.radius,
          near: sun.shadow.camera.near, far: sun.shadow.camera.far,
          hasMap: !!sun.shadow.map, mapW: sun.shadow.map ? sun.shadow.map.width : 0,
          /** ROUND 7 (DESIGN 25.5 #4): the shadow camera's six planes, so "is the box aimed right"
           *  is a number. `planes` is [left, right, top, bottom, near, far] in metres. */
          planes: [sun.shadow.camera.left, sun.shadow.camera.right,
                   sun.shadow.camera.top, sun.shadow.camera.bottom,
                   sun.shadow.camera.near, sun.shadow.camera.far],
          pos: [+sun.position.x.toFixed(1), +sun.position.y.toFixed(1), +sun.position.z.toFixed(1)],
          target: sun.target ? [+sun.target.position.x.toFixed(1), +sun.target.position.y.toFixed(1),
                                +sun.target.position.z.toFixed(1)] : null,
        } : null,
        /** the length a 10 m tall object throws at this elevation, in metres (90 deg = straight down) */
        shadowLength10m: +(10 / Math.max(0.05, Math.tan(Math.max(1, shadowState.elev) * Math.PI / 180))).toFixed(1),
      },
      farPlane: camera.far,
      bias: { sun: SUN_BIAS, fog: FOG_BIAS, exposure: EXPOSURE_ABS, exposureBias: EXPOSURE_BIAS },
      post: { composer: usePost(), bloom: !!bloomPass },
    };
  },

  /** Clear every light/fog/exposure bias **and** every pinned grade uniform. */
  resetGrade() {
    SUN_BIAS.tint = null; SUN_BIAS.mul = 1;
    FOG_BIAS.near = 0; FOG_BIAS.far = 0; FOG_BIAS.color = null; FOG_BIAS.mix = 0;
    EXPOSURE_ABS = null;
    for (const k in gradePinned) delete gradePinned[k];
    // the shoulder's two uniforms are not part of the phase blend, so a pin on them has to be
    // undone here or it would survive the reset (round 10, found while measuring g9b)
    if (gradePass) {
      gradePass.uniforms.uKnee.value = KNEE_DEF;
      gradePass.uniforms.uKneeCap.value = KNEE_CAP_DEF;
    }
    gradeState.blending = true;                    // walk back to the phase preset
    if (renderer) renderer.toneMappingExposure = gradeCur.exposure;
    return DBG.light();
  },

  stats() {
    let fields = 0; for (const f in S.fieldsOpen) if (S.fieldsOpen[f]) fields++;
    const rs = renderStats();
    return {
      fps: S.fps, day: S.day, t: +S.t.toFixed(3), phase: S.phase,
      money: S.money, level: S.level, xp: S.xp, points: S.skillPoints,
      sack: S.sack.grain + '/' + S.sack.cap, goods: Object.keys(S.sack.items).length,
      fields, owns: Object.keys(S.owns).length, skills: Object.keys(S.skills).length,
      stats: Object.assign({}, S.stats),
      modules: { world: !!World, crops: !!Crops, farmer: !!Farmer, life: !!Life, hud: !!Hud },
      screen: Hud ? Hud.screen : null,
      yaw: S.player.yaw,
      draws: rs.calls,
      tris: rs.triangles,
      triCap: TRI_CAP,
      triOver: rs.triangles > TRI_CAP,
      post: usePost(),
      heapMB: +(heap() / 1048576).toFixed(2),
      renderMs: +renderMs.toFixed(2),
      errors: errors.length,
      // ROUND 14 (farmer): the total number of caught throws, including the ones `fail()` only
      // reported to the console once. A swallowed throw can no longer look like a quiet frame.
      throws: throwTotal,
    };
  },
  errors,
  fps() { return S.fps; },

  /**
   * **`DBG.throws()` - the last 16 caught failures, with counts (round 14, farmer's request).**
   * `fail()` reports each distinct (where, message) to the console ONCE, which is right for the log
   * and wrong for diagnosis: a module throwing the same thing 400 times a second looks identical to
   * one that threw once. This returns the ring with a per-entry count and the running total, so a
   * swallowed throw can never again masquerade as a dead keyboard or a quiet frame.
   *
   *   DBG.throws()  // { total: 3, ring: [ { where:'crops.update', message:'...', n: 412 }, ... ] }
   *
   * `DBG.stats().throws` is the same total. The ring is 16 slots reused in place, so it allocates
   * nothing after the first 16 throws.
   */
  throws() {
    const ring = [];
    for (let i = 0; i < THROW_RING; i++) {
      const s = throwRing[(throwHead + i) % THROW_RING];   // oldest first
      if (s) ring.push({ where: s.where, message: s.message, n: s.n });
    }
    return { total: throwTotal, ring };
  },

  /**
   * The win without $100 000: hands out the crown, sets S.won / S.wonAt and emits
   * `item:bought {id:'crown'}` (hud and land already react to that) and `game:won { stats }`.
   */
  win() {
    if (!S.won) emit('item:bought', { id: 'crown', price: 0, free: true });
    return State.win(true);
  },
  /** Force today's miller order (ignores the time of day and the one-per-day rule). */
  order() {
    S.orders.active = null;
    const o = State.rollOrder(true);
    return o;
  },
  deliver() { return State.deliverOrder(); },
  sellGrain(n) { return State.sellGrain(n | 0); },

  harvestField(id) {
    let n = 0;
    try {
      if (Crops && Crops.harvestAllRipe) n = Crops.harvestAllRipe() | 0;
      if (n === 0 && Crops && Crops.cutArc) {
        const f = FIELDS.find(x => x.id === id);
        if (f) {
          tp((f.x0 + f.x1) / 2, (f.z0 + f.z1) / 2, 0);
          n = (Crops.cutArc(S.player.pos, { x: 0, z: -1 }, 400, Math.PI) || {}).count | 0;
        }
      }
    } catch (e) { fail('DBG.harvestField', e); }
    return n;
  },
  ringBell() {
    const n = DBG.cutAll();
    State.bumpStat('bigHarvests', 1);
    return n;
  },
  spawnTractor() {
    S.owns.tractor = true;
    if (!S.machines.tractor) {
      S.machines.tractor = { pos: new THREE.Vector3(20, 0, 2), yaw: 0, speed: 0, tank: 0, trailer: 0, mode: 'idle',
        cutter: 0, header: 0, tankCap: 0, trailerCap: 0, speedMul: 1 };
    }
    // c46: the same pass a purchased machine goes through, so DBG.spawnTractor() and
    // State.buy('tractor') can never disagree about the width, the tank or the speed
    State.applyMachineGives(S.machines.tractor, 'tractor');
    emit('item:bought', { id: 'tractor', price: 0, machine: 'tractor' });
    return !!S.machines.tractor;
  },
  spawnCombine() {
    S.owns.combine = true;
    if (!S.machines.combine) {
      S.machines.combine = { pos: new THREE.Vector3(24, 0, 2), yaw: 0, speed: 0, tank: 0, trailer: 0, mode: 'idle',
        cutter: 0, header: 0, tankCap: 0, trailerCap: 0, speedMul: 1 };
    }
    State.applyMachineGives(S.machines.combine, 'combine');
    emit('item:bought', { id: 'combine', price: 0, machine: 'combine' });
    return !!S.machines.combine;
  },
  /**
   * **`DBG.enterMachine(kind)` / `DBG.exitMachine()` - the enter hook round 16 owed (DESIGN 35.3 #1).**
   *
   *   DBG.enterMachine('tractor')   // { ok, kind, in:'tractor', pos:[x,z], yaw }
   *   DBG.exitMachine()             // { ok, in:null, pos:[x,z] }
   *
   * Wright could not prove the night cab windscreen in round 16 because headless would not enter
   * the tractor: the E edge never landed inside the reach radius in three attempts. This places the
   * player at the machine's enter point and toggles through `Farmer.enterVehicle`, the same door
   * the E pill uses, so probes and the orchestrator can drive without finding a pill. `kind` is
   * 'tractor' or 'combine'; anything else falls back to the tractor.
   */
  enterMachine(kind) {
    try {
      const F = Farmer;
      if (!F || typeof F.enterVehicle !== 'function') return { ok: false, why: 'farmer not booted' };
      const k = kind === 'combine' ? 'combine' : 'tractor';
      const m = S.machines && S.machines[k];
      if (!m) return { ok: false, why: 'no ' + k + ' in S.machines' };
      const ok = F.enterVehicle(k);
      return {
        ok: !!ok, kind: k, in: S.player.inVehicle,
        pos: m.pos ? [+m.pos.x.toFixed(2), +m.pos.z.toFixed(2)] : null,
        yaw: m.yaw != null ? +m.yaw.toFixed(3) : null,
      };
    } catch (e) { fail('DBG.enterMachine', e); return null; }
  },
  exitMachine() {
    try {
      const F = Farmer;
      if (!F || typeof F.exitVehicle !== 'function') return { ok: false, why: 'farmer not booted' };
      const ok = F.exitVehicle();
      const m = S.machines && S.machines.tractor;
      return { ok: !!ok, in: S.player.inVehicle, pos: m && m.pos ? [+m.pos.x.toFixed(2), +m.pos.z.toFixed(2)] : null };
    } catch (e) { fail('DBG.exitMachine', e); return null; }
  },
  fly(on) { S.photo = !!on; return S.photo; },
  /**
   * **`DBG.scroll()` - do the overlays scroll (round 17, row O1).** The owner's second complaint was
   * "the store is not scrollable". This reads the live scroll surfaces of whichever screen is open:
   *
   *   DBG.scroll()   // { screen:'shop', bodies:[{ sel, scrollHeight, clientHeight, scrollTop, max, bar }] }
   *
   * `max` is how far the body CAN move and `bar` is the styled scrollbar's width in px, so one call
   * says both "the content moves" and "you can see that it does". Paired with the wheel route check
   * `Input.wheelRoute(el)` -> 'scroll' | 'block' | 'none' (src/input.js).
   */
  scroll() {
    try {
      const H = Hud;
      if (H && typeof H.scrollInfo === 'function') return H.scrollInfo();
      return { live: false, why: 'hud has no scrollInfo()' };
    } catch (e) { fail('DBG.scroll', e); return null; }
  },
  sleep() { return State.sleep(); },
  toTitle() { State.toTitle(); return { started: S.started, paused: S.paused, saved: State.hasSave() }; },
  // newGame() already emits game:start; this is just a convenience for the tests
  start(test) { return State.newGame(!!test) !== null; },
};

window.DBG = DBG;

// ------------------------------------------------------------------ the fast path for hud
//
// hud resolves the other modules through `window.AMBERWICK` first (see src/hud/deps.js), then
// `window.DBG`, then a caught dynamic import, then a stub. With this object there is no 404 in
// the console and no chance of one missing module taking the whole UI down. The module slots
// are getters, so they stay live for the whole session (the round 1 Object.assign bug).
window.AMBERWICK = {
  S,
  // round 4 (c48): the title postcard's numbers, live - `horizonFrac` is where the sky starts
  titleView,
  bus: Bus,
  data: DataNS,
  state: State,
  State,
  input: Input,
  audio: Audio,
  get world() { return World; },
  get crops() { return Crops; },
  get farmer() { return Farmer; },
  get life() { return Life; },
  get hud() { return Hud; },
  get scene() { return scene; },
  get camera() { return camera; },
  get renderer() { return renderer; },
  DBG,
};

// ------------------------------------------------------------------ start

const testStart = /#all\b/.test(location.hash);

InputNS.init(canvas);

await boot();

// Who starts the game? `game:start` is emitted by state.js the moment a game actually
// begins (newGame / load), which is what hud waits for to leave its loading screen.
//  * `#all` -> straight into a fully unlocked farm, no title (that is what the tests want)
//  * hud up -> hud owns the title screen; its buttons call State.newGame() / State.load()
//  * no hud -> nobody else can start it, so core does, or the clock would never run
if (testStart) {
  State.newGame(true);
} else if (!Hud) {
  State.newGame(false);
}

// ROUND 8: the boot used to tell World and Crops about the tier and nobody else. `propagateQuality`
// walks all four (and is also what `quality:set` and `DBG.quality()` now go through).
propagateQuality(S.quality);

// the composer for the default quality (high). It builds itself in the background; until it
// is ready the game renders straight to the screen, so nothing depends on it being there.
applyPost(S.quality);

requestAnimationFrame(frame);
