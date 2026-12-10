// sky.js - owner: land
// ROUND 2 REWRITE (DESIGN 20.3). The sky is a GRADIENT ALL THE WAY ROUND: a zenith colour and a
// horizon colour per phase of the day, interpolated by S.t, so there is no pop at a phase edge and
// no bright region only near the sun. On top of that gradient sit three separate terms:
//   * a warm haze band 8 degrees above the horizon, present at EVERY azimuth (round 1 put the whole
//     glow on the sun side, which is what read as a dark wedge opposite it),
//   * the sun: a 12 degree core plus a 45 degree halo,
//   * the stars and the moon, which fade in ONLY once the sun is below the horizon.
// sky.update() also hands worldcore the horizon colour, which light.js turns into the fog colour so
// the far hills melt into exactly the colour of the sky behind them.
import * as THREE from 'three';
import { sunDirection, sunElevation, daylight, nightness } from './suntime.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ------------------------------------------------------------ sky palette
   ROUND 4 (c37, DESIGN 22.2). The table is keyed by SUN ELEVATION, not by t, so dawn and dusk are
   the same sky and there is no seam anywhere. Three stops per row instead of two:

     elev   zenith        mid (the warm band)   horizon      sunI  umid  haze

   WHY THREE STOPS. Round 3 mixed a warm horizon straight into a cool zenith, and at mid elevations
   that mix lands almost exactly on neutral grey - I measured rgb(184,180,181), sat 0.022, at
   t=0.635. The `mid` stop is the warm colour the gradient passes THROUGH, so the sky goes
   horizon-gold -> mid-gold -> zenith-blue and never crosses grey. `umid` is where the mid stop sits
   (sin of its elevation): a big umid pushes the warm band high up the dome, which is what makes a
   golden hour read gold all the way round instead of only near the sun.

   THE LEVELS ARE PRE-COMPENSATED. Every hex here is the LINEAR value the dome must emit, chosen
   against a measured transfer function of core's pipeline (RenderPass -> bloom -> grade -> ACES ->
   sRGB), which I probed live with DBG.sample:

       linear 0.15 -> display 120    0.30 -> 170    0.50 -> 201    0.80 -> 221

   So a display luminance of 120-170 needs a LINEAR luminance of only 0.20-0.30. Round 3 fed the
   dome near-white linear values (0.9) and got a flat cream void. The golden-hour horizon below is
   linear (0.375, 0.264, 0.149) = #a58c6c, which measures display rgb(190,162,105). */
/* Each row is FOUR linear [r,g,b] triples anchored at fixed elevations - 0, 30, 62 and 90 degrees -
   plus the sun intensity and the horizon haze. The comment on each triple is the DISPLAY rgb it is
   meant to produce through core's pipeline, measured with DBG.sample against a transfer function I
   probed live (linear 0.15 -> display 120, 0.30 -> 170, 0.50 -> 201, 0.80 -> 221).

   WHY FOUR STOPS AND NOT TWO. Round 3 mixed a warm horizon straight into a cool zenith, and at
   mid elevations that mix lands almost exactly on neutral: I measured rgb(184,180,181), sat 0.022,
   warm +2.4 at t=0.635 - a flat cream void across 45% of the frame. Two warm-ish stops and two
   cool-ish stops mean the gradient crosses neutral in a NARROW band high up (around 50 degrees)
   instead of across the whole visible sky, and the `high` stop is already leaning cool so the
   crossing is a soft haze rather than a grey wall. */
/* ROUND 5 (DESIGN 23.3). The anchors moved from 0/30/55/90 degrees to **0/15/32/90**, and that one
   change is the whole fix. Round 4 put its warm `low` stop at 30 degrees, so at 25 degrees of
   elevation the dome was still 94% `low` = [0.355, 0.250, 0.140], b-r = -0.215 against the horizon's
   -0.315: the entire 0-35 degree band the player ever sees was one cream value, and the blue only
   arrived above 45 where nobody looks. With the stops at 15 and 32 the gradient crosses into blue
   INSIDE the visible band: at 19.5 degrees (the bottom of the measured box) b-r is about -0.08 and
   at 27 degrees (the top of it) about +0.18, a swing of 0.26 linear - far more than the 30 display
   units DESIGN 23.2 row 2 asks for - while the horizon itself keeps its warm gold and the fog, which
   is exactly the sky's horizon colour, is untouched.

     elev   horizon (0deg)      low (15deg)       high (32deg)      zenith (90deg)     sunI  haze  */
/* ================================================================= ROUND 6 (c62, DESIGN 24.3)
   SKY_TABLE, implemented exactly. Seven elevation anchors per phase instead of four stops, and the
   golden ramp is peach -> apricot -> dusty rose -> violet -> blue. Round 5 had FOUR stops at
   0/15/32/90 whose 15 degree stop was the LITERAL neutral [0.330, 0.300, 0.300]; that is why
   DBG.sample(500,60,300,120) - the 19 to 30 degree band, most of the sky the player ever sees -
   measured rgb(160,151,164), sat 0.078. Peach into grey. The table below never passes through
   grey: rose at 20 degrees, violet at 32, blue at 45.

   THE LEVELS ARE STILL PRE-COMPENSATED, but now exactly instead of by eye. Every hex in the table
   is a DISPLAY sRGB value; `domeFor()` runs it backwards through core's whole transfer function -
   grade saturation aside, bloom aside - sRGB decode, ACES output matrix, RRTAndODTFit, ACES input
   matrix, exposure / 0.6 - and returns the LINEAR value the dome has to emit to land on that hex.
   Verified against the pair round 5 measured by hand (linear 0.15 -> display 120): the solver gives
   0.1481, which is the same number. So the table can be read straight off DESIGN 24.3. */
/* ROUND 7 (DESIGN 25.5 #3): the table is READ FROM data.js when core's has landed, and the seven
   anchors are taken in elevation order off each phase's OWN keys, because round 7 moved the golden
   anchors down (10 -> 8, 20 -> 18, 32 -> 30) and left the other three phases where they were. The
   literals below are byte-identical to DESIGN 25.5 #3, so the dome looks the same whichever way the
   two files land. `domeFor()` is unchanged and still returns the display hex back exactly. */
import * as DATA from '../data.js';
/* ROUND 8 (c81, DESIGN 26.2). The table is core's and it now carries its OWN elevation grid per
   phase: `SKY_TABLE.golden` moves to [0, 6, 12, 20, 32, 60, 90] with a THIN rose band at 20 and
   blue from 32 up. Round 7 read the seven VALUES in key order and evaluated them on a fixed ladder,
   so when core moved the golden grid the dome would have drawn the new hexes at the OLD degrees.
   The ladder is therefore read per phase too, off `elevationsOf()` when core has it (it does) or
   off the table's own keys, and every phase is resampled ONTO the golden ladder at boot: the dome
   evaluates one 7-anchor ramp, and `samplePhase()` below is the reference interpolation that puts
   noon / night / storm on it. Same contract as before - seven anchors, seven linear triples. */
const PHASES = ['golden', 'noon', 'night', 'storm'];
const TABLE = {};
const ELEV = {};
for (const p of PHASES) {
  const t = DATA.SKY_TABLE && DATA.SKY_TABLE[p];
  TABLE[p] = t || null;
  let e = null;
  if (t) {
    e = (DATA.elevationsOf ? DATA.elevationsOf(p) : null) || Object.keys(t).map(Number).sort((a, b) => a - b);
    e = e.filter((k) => isFinite(k) && t[k]);
  }
  ELEV[p] = e && e.length >= 2 ? e : null;
}
/** the ladder the dome evaluates: the golden phase's own grid, DESIGN 26.2's round-8 list as the
 *  fallback. Seven values, ascending. */
export const SKY_ELEV = ELEV.golden || [0, 6, 12, 20, 32, 60, 90];

/** one phase's table interpolated at `deg` of elevation, as a display hex. A local copy of core's
 *  reference `skyHex()` so the dome never depends on a probe helper being present. */
const _hx = {};
function hexAt(phase, deg) {
  const t = TABLE[phase];
  if (!t) return '#000000';
  const e = ELEV[phase];
  let i = 0;
  while (i < e.length - 2 && deg > e[i + 1]) i++;
  const a = e[i], b = e[i + 1];
  const k = Math.max(0, Math.min(1, (deg - a) / (b - a)));
  const ca = parseInt(t[a].slice(1), 16), cb = parseInt(t[b].slice(1), 16);
  const r = Math.round(((ca >> 16) & 255) + (((cb >> 16) & 255) - ((ca >> 16) & 255)) * k);
  const g = Math.round(((ca >> 8) & 255) + (((cb >> 8) & 255) - ((ca >> 8) & 255)) * k);
  const bl = Math.round((ca & 255) + ((cb & 255) - (ca & 255)) * k);
  const key = phase + '|' + deg;
  let h = _hx[key];
  if (!h) h = _hx[key] = '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
  return h;
}
const SKY_TABLE = {};
for (const p of PHASES) SKY_TABLE[p] = SKY_ELEV.map((e) => hexAt(p, e));

/* ---- the ACES inverse. three's ACESFilmicToneMapping, run backwards. */
const EXPO = 1.10;                                  // core's golden-hour exposure
const s2lin = (u) => (u <= 0.04045 ? u / 12.92 : Math.pow((u + 0.055) / 1.055, 2.4));
const MIN_ACES = [[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]];
const MOUT_ACES = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];

function inv3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C || 1;
  const r = (v) => v / det;
  return [
    [r(A), r(c * h - b * i), r(b * f - c * e)],
    [r(B), r(a * i - c * g), r(c * d - a * f)],
    [r(C), r(b * g - a * h), r(a * e - b * d)],
  ];
}
const MIN_INV = inv3(MIN_ACES), MOUT_INV = inv3(MOUT_ACES);
function mul(m, v) {
  return [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
}
/** invert RRTAndODTFit: f(v) = (v^2 + a v + b) / (c v^2 + d v + e) = f  ->  v */
function fitInv(f) {
  const A = f * 0.983729 - 1, B = f * 0.4329510 - 0.0245786, C = f * 0.238081 + 0.000090537;
  const disc = B * B - 4 * A * C;
  if (disc <= 0) return f * 1.4;
  const s = Math.sqrt(disc);
  return Math.max((-B + s) / (2 * A), (-B - s) / (2 * A), 0);
}
/** a DISPLAY sRGB hex -> the LINEAR triple the dome must emit through core's pipeline */
const _col = new THREE.Color();
function domeFor(hex) {
  _col.set(hex);                                     // sRGB -> linear working space
  const y = mul(MOUT_INV, [_col.r, _col.g, _col.b]);
  const x = [fitInv(y[0]), fitInv(y[1]), fitInv(y[2])];
  const z = mul(MIN_INV, x);
  const k = 0.6 / EXPO;
  return [Math.max(0, z[0] * k), Math.max(0, z[1] * k), Math.max(0, z[2] * k)];
}
/** the four phases, seven anchors each, already in dome-linear space */
const RAMP = {};
for (const k in SKY_TABLE) RAMP[k] = SKY_TABLE[k].map(domeFor);

const _c = new THREE.Color();
const PAL = {
  zenith: new THREE.Color(), low: new THREE.Color(), high: new THREE.Color(),
  horizon: new THREE.Color(), sunI: 1, haze: 0.2,
};
/** the live ramp: 7 x 3 linear values, reused every frame, never reallocated */
const RAMP_OUT = new Float32Array(21);

/**
 * Fill `RAMP_OUT` (21 floats) with the seven anchors for the current sun elevation and weather.
 * golden -> noon is keyed on elevation (nothing at 18 degrees, everything by 50), golden -> night
 * on how far below the horizon the sun is, and the storm column wins over all of it as `rain`
 * rises. Interpolating in LINEAR space keeps the crossings clean.
 */
function sampleSky(elev, rain, cloud) {
  const noonMix = clamp((elev - 18) / 32, 0, 1);
  const nightMix = clamp((-elev - 0.5) / 8.5, 0, 1);
  const stormMix = clamp(rain * 1.2, 0, 1);
  const cloudMix = clamp(cloud * 0.5, 0, 1);
  for (let i = 0; i < 7; i++) {
    let r, g, b;
    // golden -> noon -> night, then greyed by cloud and storm
    const G = RAMP.golden[i], N = RAMP.noon[i], K = RAMP.night[i];
    r = G[0] + (N[0] - G[0]) * noonMix; g = G[1] + (N[1] - G[1]) * noonMix; b = G[2] + (N[2] - G[2]) * noonMix;
    r += (K[0] - r) * nightMix; g += (K[1] - g) * nightMix; b += (K[2] - b) * nightMix;
    if (stormMix > 0.001) {
      const S = RAMP.storm[i];
      r += (S[0] - r) * stormMix; g += (S[1] - g) * stormMix; b += (S[2] - b) * stormMix;
    }
    if (cloudMix > 0.001) {
      // overcast pulls the whole ramp towards the storm column, most at the horizon
      const k = cloudMix * (1 - i / 12);
      const S = RAMP.storm[i];
      r += (S[0] - r) * k; g += (S[1] - g) * k; b += (S[2] - b) * k;
    }
    RAMP_OUT[i * 3] = r; RAMP_OUT[i * 3 + 1] = g; RAMP_OUT[i * 3 + 2] = b;
  }
  // the sun disc and the horizon haze, both keyed on the sun's own elevation
  PAL.sunI = clamp((elev + 2) / 10, 0, 1) * (1 - stormMix * 0.92) * (1 - cloudMix * 0.55);
  PAL.haze = 0.20 * (1 - stormMix * 0.7) * (1 - cloudMix * 0.5);
  PAL.horizon.setRGB(RAMP_OUT[0], RAMP_OUT[1], RAMP_OUT[2]);
  PAL.low.setRGB(RAMP_OUT[6], RAMP_OUT[7], RAMP_OUT[8]);
  PAL.high.setRGB(RAMP_OUT[12], RAMP_OUT[13], RAMP_OUT[14]);
  PAL.zenith.setRGB(RAMP_OUT[18], RAMP_OUT[19], RAMP_OUT[20]);
  return PAL;
}

/* ------------------------------------------------------------- the dome */
const DOME_VS = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const DOME_FS = `
uniform vec3 uRamp[7];
uniform float uE[7];
uniform vec3 uSunCol, uGlowCol, uHaloCol, uSunDir;
uniform float uSunI, uHaze, uNight;
uniform float uFlash;   // ROUND 16 (T4): the lightning's white lift on the dome
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float up = clamp(d.y, -1.0, 1.0);

  /* ---- 1. THE SKY_TABLE RAMP. ROUND 8 (c81, DESIGN 26.2): seven anchors on the GOLDEN phase's own
     elevation grid, passed in as uE so the dome follows core's table instead of a ladder baked into
     the shader. Round 7 hard-coded 0/8/18/30/45/65/90 and drew a saturated rose at 18 and a violet at
     30, which is why every frame was candy pink: a sunset has a THIN rose band between 14 and 24
     degrees and blue above 32. The loop below is the whole ramp; uE[0] is always 0.
     (NOTE: no backticks anywhere inside this template literal - they close the string.) */
  float deg = degrees( asin( up ) );
  vec3 col = uRamp[0];
  if ( deg > 0.0 ) {
    for ( int i = 0; i < 6; i++ ) {
      if ( deg < uE[ i + 1 ] ) {
        col = mix( uRamp[ i ], uRamp[ i + 1 ], ( deg - uE[ i ] ) / max( 0.001, uE[ i + 1 ] - uE[ i ] ) );
        break;
      }
      col = uRamp[ i + 1 ];
    }
  }

  // ---- 2. a little extra lift right at the horizon line, in the horizon's OWN colour, so the haze
  //      band is gold at golden hour and blue-grey at noon and never white (c37).
  col += uRamp[0] * uHaze * exp(-max(up, 0.0) * 16.0) * 0.55;

  /* ---- 3. the sun, ROUND 8 (DESIGN 26.2): three terms with their own hexes and their own radii.
     Disc #ffe3b0 about a degree across, inner glow #ffcf8e falling to zero at 6 degrees, outer halo
     #f7c98f at 25 percent strength over 14 degrees. AMBER, never white: the round-7 blowout was a
     white disc with a 30-degree white halo, and a halo measured in ANGULAR RADIUS cannot run away -
     14 degrees of radius is 28 of diameter against a 102 degree horizontal field, 27 percent, under
     the 30 percent the brief allows. The pow() glow of round 7 is gone; an angular falloff is what
     keeps the edge of the glow where the brief puts it. */
  float ang = degrees( acos( clamp( dot( d, uSunDir ), -1.0, 1.0 ) ) );
  float inner = pow( clamp( 1.0 - ang / 6.0, 0.0, 1.0 ), 1.6 );
  float halo = 0.25 * pow( clamp( 1.0 - ang / 14.0, 0.0, 1.0 ), 2.0 );
  col += uGlowCol * inner * 0.85 * uSunI;
  col += uHaloCol * halo * uSunI;
  float disc = 1.0 - smoothstep( 0.40, 0.62, ang );
  col = mix( col, uSunCol * 1.05, disc * clamp( uSunI * 1.6, 0.0, 1.0 ) );

  // ---- 4. a faint cool lightening around the moon at night
  float mn = max(dot(d, -uSunDir), 0.0);
  col += vec3(0.20, 0.26, 0.40) * pow(mn, 30.0) * uNight * 0.40;

  // ---- melt the very bottom into the horizon colour so ground and sky never show a seam
  col = mix(col, uRamp[0] * 0.96, smoothstep(0.015, -0.12, up));

  // ---- ROUND 16 (T4): the lightning lifts the WHOLE sky, not just the horizon band
  col = mix( col, vec3( 0.90, 0.94, 1.0 ), uFlash * 0.70 );

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/* --------------------------------------------------------------- stars */
const STAR_VS = `
attribute float aSize;
attribute float aPhase;
uniform float uTime, uOpacity, uPR;
varying float vA;
varying float vWarm;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = 0.62 + 0.38 * sin(uTime * 2.1 + aPhase * 6.2831);
  vA = uOpacity * tw;
  vWarm = aPhase;
  gl_PointSize = aSize * uPR * (0.75 + 0.45 * tw);
}`;

const STAR_FS = `
varying float vA;
varying float vWarm;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d = dot(p, p);
  float a = smoothstep(0.25, 0.02, d) * vA;
  if (a < 0.01) discard;
  vec3 col = mix(vec3(0.78, 0.85, 1.0), vec3(1.0, 0.92, 0.78), fract(vWarm * 7.0));
  gl_FragColor = vec4(col, a);
}`;

function makeStars(count) {
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  let seed = 99173;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < count; i++) {
    let x, y, z, l;
    do { x = rnd() * 2 - 1; y = rnd() * 1.05 - 0.05; z = rnd() * 2 - 1; l = Math.hypot(x, y, z); }
    while (l < 0.2 || l > 1.0);
    const R = 2600;
    pos[i * 3] = (x / l) * R; pos[i * 3 + 1] = (y / l) * R; pos[i * 3 + 2] = (z / l) * R;
    const big = rnd();
    size[i] = big > 0.965 ? 3.2 + rnd() * 1.6 : 1.0 + rnd() * 1.3;
    phase[i] = rnd();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2700);
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uPR: { value: 1 } },
    vertexShader: STAR_VS, fragmentShader: STAR_FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  p.renderOrder = -900;
  p.name = 'stars';
  return { points: p, mat: m };
}

/* ---------------------------------------------------------------- moon */
function moonTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  const grd = g.createRadialGradient(64, 64, 8, 64, 64, 62);
  grd.addColorStop(0, 'rgba(255,252,238,1)');
  grd.addColorStop(0.42, 'rgba(240,240,225,0.95)');
  grd.addColorStop(0.5, 'rgba(200,208,225,0.30)');
  grd.addColorStop(1, 'rgba(160,180,220,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  g.globalAlpha = 0.16; g.fillStyle = '#8a90a8';
  const cr = [[52, 48, 11], [74, 66, 8], [58, 78, 6], [80, 44, 5]];
  for (const q of cr) { g.beginPath(); g.arc(q[0], q[1], q[2], 0, 6.3); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ------------------------------------------------------------- factory */
export function createSky() {
  const group = new THREE.Group();
  group.name = 'sky';

  const domeMat = new THREE.ShaderMaterial({
    uniforms: {
      /* seven anchors on the golden grid (SKY_ELEV), filled every frame by sampleSky */
      uRamp: { value: [
        new THREE.Color(0.55, 0.42, 0.30), new THREE.Color(0.45, 0.35, 0.28),
        new THREE.Color(0.35, 0.28, 0.30), new THREE.Color(0.22, 0.20, 0.35),
        new THREE.Color(0.12, 0.20, 0.42), new THREE.Color(0.06, 0.14, 0.40),
        new THREE.Color(0.03, 0.09, 0.34),
      ] },
      /* the same seven elevations as numbers, so the shader's ramp follows core's table (round 8) */
      uE: { value: SKY_ELEV.slice(0, 7) },
      /* DESIGN 26.2: disc #ffe3b0, inner glow #ffcf8e over 6 degrees, outer halo #f7c98f at 25
         percent over 14. Amber, never white. */
      uSunCol: { value: new THREE.Color('#ffe3b0') },
      uGlowCol: { value: new THREE.Color('#ffcf8e') },
      uHaloCol: { value: new THREE.Color('#f7c98f') },
      uSunDir: { value: new THREE.Vector3(0, 0.2, 1) },
      uSunI: { value: 1 }, uHaze: { value: 0.16 }, uNight: { value: 0 },
      /* ROUND 16 (T4): the lightning's white lift on the whole dome, 0..1, written from
         weather's flash every frame. */
      uFlash: { value: 0 },
    },
    vertexShader: DOME_VS, fragmentShader: DOME_FS,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 40, 24), domeMat);
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  dome.name = 'skyDome';
  group.add(dome);

  const stars = makeStars(1500);
  group.add(stars.points);

  const moonMat = new THREE.MeshBasicMaterial({
    map: moonTexture(), transparent: true, depthWrite: false, fog: false,
    blending: THREE.AdditiveBlending,
  });
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), moonMat);
  moon.scale.setScalar(430);
  moon.frustumCulled = false;
  moon.renderOrder = -950;
  moon.name = 'moon';
  group.add(moon);

  const R = 3000;
  const sunDir = { x: 0, y: 1, z: 0 };
  // reused every frame: update() must not allocate
  const info = {
    sunDir, day: 1, night: 0, elev: 0, sunI: 1, haze: 0.2,
    horizon: new THREE.Color(), low: new THREE.Color(),
    high: new THREE.Color(), zenith: new THREE.Color(),
    /* ROUND 8 (DESIGN 26.2): the horizon haze / fog colour is the 0-degree anchor LIFTED 4 percent
       in display value, so the far hills melt into the same gold the horizon is but a shade brighter
       - a fog exactly equal to the horizon reads as a seam against the sky above it. 4 percent in
       display value is 1.04^2.4 = 1.10 in the linear space this object lives in. light.js reads
       `hazeCol`, never `horizon`, for the fog. */
    hazeCol: new THREE.Color(),
  };

  const api = {
    group, dome, stars, moon,
    /**
     * Follow the camera, scale to the far plane, refresh the palette.
     * env = { rain: 0..1, cloud: 0..1 }, both optional; both desaturate the whole sky.
     */
    update(dt, elapsed, camera, t, env) {
      group.position.copy(camera.position);
      const far = (camera && camera.far) || 3000;
      const fit = Math.min(1, (far * 0.86) / R);
      if (Math.abs(group.scale.x - fit) > 0.0005) group.scale.setScalar(fit);

      sunDirection(t, sunDir);
      const elev = sunElevation(t);
      const rain = env && env.rain ? env.rain : 0;
      const cloud = env && env.cloud ? env.cloud : 0;
      const pal = sampleSky(elev, rain, cloud);
      const u = domeMat.uniforms;
      const sunI = pal.sunI, haze = pal.haze;

      // ---- push the 21-float ramp into the seven uniform colours. Reused, never reallocated.
      const arr = u.uRamp.value;
      for (let i = 0; i < 7; i++) {
        arr[i].setRGB(RAMP_OUT[i * 3], RAMP_OUT[i * 3 + 1], RAMP_OUT[i * 3 + 2]);
      }
      /* ---- AND into the four named colours that the rest of the world reads. ROUND 6 BUG, found
         by measurement: rewriting this block dropped the `info.horizon.copy(pal.horizon)` lines, so
         `info.horizon` stayed at its constructor value - WHITE - and `light.js` turned the whole
         scene fog to #ffffff. That is the pale grey band across the horizon in every shot after the
         sky rewrite, and it was also washing the pond's reflection. Never delete these four. */
      info.horizon.setRGB(RAMP_OUT[0], RAMP_OUT[1], RAMP_OUT[2]);
      info.hazeCol.setRGB(RAMP_OUT[0] * 1.10, RAMP_OUT[1] * 1.10, RAMP_OUT[2] * 1.10);
      info.low.setRGB(RAMP_OUT[6], RAMP_OUT[7], RAMP_OUT[8]);
      info.high.setRGB(RAMP_OUT[12], RAMP_OUT[13], RAMP_OUT[14]);
      info.zenith.setRGB(RAMP_OUT[18], RAMP_OUT[19], RAMP_OUT[20]);
      u.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z);
      u.uSunI.value = sunI;
      u.uHaze.value = haze;
      const night = nightness(t);
      u.uNight.value = night;
      /* ROUND 16 (T4): weather's lightning flash lifts the whole dome for its 0.25 s */
      u.uFlash.value = env && env.flash ? Math.min(1, env.flash) : 0;
      info.elev = elev;
      info.sunI = sunI;
      info.haze = haze;

      // ---- stars and the moon: ONLY once the sun is below the horizon, and never through rain
      const starA = clamp((-elev - 0.5) / 8, 0, 1)
        * (1 - clamp(rain * 2.2, 0, 1)) * (1 - cloud * 0.8);
      stars.mat.uniforms.uTime.value = elapsed;
      stars.mat.uniforms.uOpacity.value = starA * starA;
      stars.mat.uniforms.uPR.value = Math.min(window.devicePixelRatio || 1, 2);
      const showStars = starA > 0.01 && api.starsOn !== false;
      stars.points.visible = showStars;
      if (showStars) stars.points.rotation.y = elapsed * 0.0035;

      const moonA = clamp((-elev + 3) / 12, 0, 1) * (1 - rain * 0.9) * (1 - cloud * 0.7);
      const mv = moon.position;
      mv.set(-sunDir.x, -sunDir.y + 0.18, -sunDir.z).normalize().multiplyScalar(2400);
      moon.lookAt(0, 0, 0);
      moonMat.opacity = moonA;
      moon.visible = moonA > 0.01;

      info.day = daylight(t);
      info.night = night;
      return info;
    },
    setQuality(q) {
      api.starsOn = q !== 'low';
      if (q === 'low') stars.points.visible = false;
    },
  };
  return api;
}
