// decals.js - owner: land
// Flat quads 2 cm above the ground for everything that is *painted* on the terrain: the farmyard
// dirt, the six lanes (two wheel ruts with a grassy middle) and the field soil. They follow
// groundAt() vertex by vertex, use per-vertex alpha for soft edges and never touch the terrain mesh.
import * as THREE from 'three';
import { groundAt } from './height.js';

const LIFT = 0.02;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// vertex colours are linear, so every palette entry goes through a THREE.Color first
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const YARD = lin('#8a6a45');
const YARD_DARK = lin('#6d5236');
const RUT = lin('#6f5335');
const GRASSMID = lin('#7fa845');
const SOIL = lin('#5f4630');
const PATHDIRT = lin('#a8875c');   // the footpath: the same pale dirt as the yard, not mud

/* ---- ROUND 6 (c60, DESIGN 24.2/24.3): the Surface Value Kit palette. `GROUND.pal` is core's
   (data.js); if it has not landed yet these are the identical hexes from DESIGN 24.3, so the yard
   can never be one brown however the two files land. Six yard tones, five grass tones, one dry. */
import * as DATA from '../data.js';
const GPAL = (DATA.GROUND && DATA.GROUND.pal) || null;
const YARD_PAL = (GPAL && GPAL.yard) || ['#8a6a45', '#75573a', '#5e4529', '#4e3a22'];
const GRASS_PAL = (GPAL && GPAL.grass) || ['#7d8c3e', '#6f7f34', '#5d6f2c', '#465722', '#374718'];
const DRY_PAL = (GPAL && (GPAL.dry || GPAL.grassDry)) || '#9a8a48';

// the six fields (DESIGN 1.3). Hard-coded on purpose: they are shared world coordinates.
export const FIELDS = [
  { id: 'home', x0: 34, z0: 8, x1: 88, z1: 56, rows: 'x' },
  { id: 'barley', x0: -34, z0: -92, x1: 26, z1: -46, rows: 'x' },
  { id: 'sunflower', x0: 96, z0: -34, x1: 142, z1: 16, rows: 'z' },
  { id: 'corn', x0: 44, z0: 74, x1: 96, z1: 120, rows: 'x' },
  { id: 'pumpkin', x0: -100, z0: 6, x1: -50, z1: 52, rows: 'x' },
  { id: 'lavender', x0: -124, z0: -96, x1: -62, z1: -50, rows: 'z' },
];

// lanes (DESIGN 1.4)
export const LANES = [
  // ROUND 8 (c87): lane A leaves the yard at z=14, where the yard's east gap and the home field
  // gate at (34,14) now are, so the ribbon, the fence gap and the gate all line up.
  [[28, 14], [44, 20], [70, 24], [96, 4], [110, -8]],
  [[-4, -24], [-4, -40], [-4, -46]],
  [[2, 26], [18, 52], [40, 70], [60, 96]],
  [[-28, 10], [-44, 20], [-50, 28]],
  [[-20, -24], [-46, -52], [-62, -70]],
  [[-12, 26], [-40, 56], [-62, 84]],
];

/* Round 3 (brief task b59): a narrow footpath from the yard's east gate, through the home field
   gate, so the first thirty seconds have a dirt ribbon to walk along. Core paces the tutorial to
   (36,20). Narrower and paler than a lane: it is a footpath, not a cart road. */
export const PATHS = [
  // ROUND 8 (c87): the footpath leaves the yard through the east gap at (31,14) and meets the home
  // field gate at (34,14) head on instead of cutting the corner of the fence.
  [[12, 20], [22, 16], [31, 14], [34, 14], [36, 20], [46, 22]],
];

/* ========================================================================= ROUND 17 (T1b)
   THE OWNER SAID "the tractor has no way to go in the field". The gate was never locked - the
   orchestrator drove one through at (29,14) in 2.5 s - the CORRIDOR was: the yard's east rail at
   x=31 and the home field's west rail at x=34 are 3 m apart, and a 1.25 m collision radius against
   0.35 m fence solids left a 1.1 m z-window to cross, approached from a yard at an angle. No human
   lines that up. Four things fix it and this file owns two of them:

     * `GATE_W` - the width in metres of every gate mouth, ONE constant per mouth, read by
       props.js (which cuts the fence gap and builds the gate leaf) and by the corridor ribbon
       below (which paints the road). The road and the gap read the same number, so they can never
       disagree again (DESIGN 35.3 #3).
     * `CORRIDOR` + `CORRIDOR_XS` - a 6 m worn-earth lane from the yard through the corridor and
       into the head of the home field: soft noise-eaten edges, a wheel rut on each edge, and no
       grass in it (nature.js `grassBlocked` reads `CORRIDOR` too).
   `ROAD_W` is the road's own width and is >= every `GATE_W`, so the paint is never narrower than
   the hole it goes through. */
export const GATE_W = {
  yardEast: 6.0,   // the farmyard's east mouth: the rail at x = 31, the gap at z = 14
  home: 6.0,       // the home field's west gate: the rail at x = 34, the gap at z = 14
};
export const ROAD_W = 6.0;

/* The cart road through the corridor: out of the yard, straight through both mouths, and on into
   the head of the home field where the first pass is always cut. It meets lane A at (44,18). */
export const CORRIDOR = [
  [[24, 14], [31, 14], [34, 14], [44, 18]],
];

/* ---- round 2: the cloud shadow and the wet sheen also cover the painted ground (the yard, the
   lanes, the field soil), so the shade rolls over the dirt exactly like it rolls over the grass.
   One shared set of uniforms for every decal material: they are all updated together. */
const DECAL_UNI = {
  uCS: { value: 0 }, uCST: { value: 0 }, uWet: { value: 0 },
  /* ROUND 16 (T4): the storm's hold on the painted surfaces - puddles and a blue-grey lift */
  uStorm: { value: 0 },
  uCam: { value: new THREE.Vector3() },
  /** round 6 (c60 item 7): the horizontal unit vector TOWARDS the sun, so the painted ground can
   *  carry a broad light fall-off at a 20-60 m scale. A flat yard under an 11 degree sun gets
   *  sin(11) = 0.19 of the key, so the only way to get "a value step between the sunlit and the
   *  shaded halves" is to put it in the albedo, keyed on the sun's own azimuth. */
  uSunA: { value: new THREE.Vector2(0.7, 0.7) },
};
let decalLastCS = -1, decalLastWet = -1;
export function setDecalEnv(wet, cloudShadow, scroll, cx, cz, sunX, sunZ, stormK) {
  if (typeof stormK === 'number') DECAL_UNI.uStorm.value = stormK;
  if (Math.abs(wet - decalLastWet) > 0.004) { decalLastWet = wet; DECAL_UNI.uWet.value = wet; }
  if (Math.abs(cloudShadow - decalLastCS) > 0.004) { decalLastCS = cloudShadow; DECAL_UNI.uCS.value = cloudShadow; }
  DECAL_UNI.uCST.value = scroll;
  DECAL_UNI.uCam.value.set(cx, 0, cz);
  if (sunX !== undefined && sunZ !== undefined) {
    const l = Math.hypot(sunX, sunZ) || 1;
    DECAL_UNI.uSunA.value.set(sunX / l, sunZ / l);
  }
}

/* ---- the cloud shadow / wet sheen injection, shared by every decal material. `extra` is appended
   after it (the yard uses it for the feathered rectangle edge, the lanes for the fade at their
   ends). Both anchor on #include <color_fragment>, which every Lambert fragment shader has. */
function injectEnv(shader, extra) {
  shader.uniforms.uCS = DECAL_UNI.uCS;
  shader.uniforms.uCST = DECAL_UNI.uCST;
  shader.uniforms.uWet = DECAL_UNI.uWet;
  shader.uniforms.uCam = DECAL_UNI.uCam;
  shader.uniforms.uSunA = DECAL_UNI.uSunA;
  shader.uniforms.uStorm = DECAL_UNI.uStorm;
  shader.vertexShader = 'varying vec3 vWPos;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>',
    '#include <begin_vertex>\n\tvWPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
  /* ROUND 16 (T2): the same two value-noise octaves the terrain's mask stack uses, so the
     painted surfaces (yard, lanes, paths, field soil) get per-pixel tone patches instead of the
     one vertex ramp + one 7 m tile that made the yard a smooth tan slab past 12 m. */
  const NOISE_GLSL = [
    'float ghash( vec2 p ) {',
    '\tp = fract( p * vec2( 123.34, 345.45 ) );',
    '\tp += dot( p, p + 34.345 );',
    '\treturn fract( p.x * p.y );',
    '}',
    'float gnoise( vec2 p ) {',
    '\tvec2 i = floor( p ), f = fract( p );',
    '\tf = f * f * ( 3.0 - 2.0 * f );',
    '\tfloat a = ghash( i ), b = ghash( i + vec2( 1.0, 0.0 ) );',
    '\tfloat c = ghash( i + vec2( 0.0, 1.0 ) ), d = ghash( i + vec2( 1.0, 1.0 ) );',
    '\treturn mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );',
    '}',
  ].join('\n');
  shader.fragmentShader = 'varying vec3 vWPos;\nuniform float uCS;\nuniform float uCST;\nuniform float uWet;\nuniform vec3 uCam;\nuniform vec2 uSunA;\nuniform float uStorm;\n'
    + NOISE_GLSL + '\n'
    + shader.fragmentShader.replace('#include <color_fragment>', [
      '#include <color_fragment>',
      /* ---- (T2) per-pixel tone patches on every painted surface */
      '\tfloat dn1 = gnoise( vWPos.xz / 26.0 + 3.7 );',
      '\tfloat dn2 = gnoise( vWPos.xz / 9.0 + 17.9 );',
      '\tfloat dtn = ( dn1 - 0.5 ) * 0.62 + ( dn2 - 0.5 ) * 0.38;',
      '\tdiffuseColor.rgb *= ( 1.0 + dtn * 0.20 );',
      '\tdiffuseColor.rgb *= vec3( 1.0 + 0.06 * dtn, 1.0, 1.0 - 0.07 * dtn );',
      /* ---- ROUND 16 (T4): PUDDLES IN THE STORM. Dark ellipses of standing water carrying the
         slate sky: a 6.5 m noise cell thresholded so each puddle is an irregular blob, darkened
         towards wet earth and lifted by a grazing-angle sheen of the sky's own colour. Only in
         the storm (uStorm), and only on the painted surfaces - the yard, the lanes, the paths. */
      '\tif ( uStorm > 0.01 ) {',
      '\t\tfloat pn = gnoise( vWPos.xz / 6.5 + 11.3 );',
      '\t\tfloat pm = smoothstep( 0.62, 0.74, pn ) * uStorm;',
      '\t\tvec3 wv2 = normalize( uCam - vWPos );',
      '\t\tfloat fr2 = pow( 1.0 - clamp( wv2.y, 0.0, 1.0 ), 3.0 );',
      '\t\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.15, 0.19 ), pm * 0.72 );',
      '\t\tdiffuseColor.rgb += vec3( 0.34, 0.39, 0.47 ) * pm * fr2 * 0.55;',
      '\t\tfloat stL2 = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );',
      '\t\tdiffuseColor.rgb = mix( vec3( stL2 ), diffuseColor.rgb, 1.0 + 0.40 * uStorm );',
      '\t}',
      '\t// ---- ROUND 6 (c60 item 7): the broad 20-60 m light fall-off across the ground. The side of',
      '\t//      the valley towards the sun is lighter and warmer, the far side cooler and darker, and',
      '\t//      it fades out past 140 m so the lanes and the far fields keep their own colour.',
      '\tfloat swr = length( vWPos.xz );',
      '\tfloat sws = dot( vWPos.xz / max( swr, 0.001 ), uSunA ) * ( 1.0 - smoothstep( 40.0, 140.0, swr ) );',
      '\tdiffuseColor.rgb *= ( 1.0 + 0.20 * sws );',
      '\tif ( uCS > 0.001 ) {',
      '\t\tvec2 cp = vWPos.xz * 0.0125 + vec2( uCST * 0.30, uCST * 0.19 );',
      '\t\tfloat cn = sin( cp.x + sin( cp.y * 1.7 ) * 0.9 ) * sin( cp.y * 1.13 - sin( cp.x * 0.9 ) * 0.8 );',
      '\t\tcn += 0.5 * sin( cp.x * 2.4 + 1.7 ) * sin( cp.y * 2.1 - 0.6 );',
      '\t\tfloat cs = smoothstep( 0.10, 0.80, cn * 0.5 + 0.5 ) * uCS;',
      '\t\tdiffuseColor.rgb *= ( 1.0 - cs * 0.40 );',
      '\t}',
      '\tif ( uWet > 0.001 ) {',
      '\t\tdiffuseColor.rgb *= ( 1.0 - uWet * 0.30 );',
      '\t\tvec3 wv = normalize( uCam - vWPos );',
      '\t\tfloat fr = pow( 1.0 - clamp( wv.y, 0.0, 1.0 ), 3.0 );',
      '\t\tdiffuseColor.rgb += vec3( 0.30, 0.36, 0.44 ) * uWet * fr * 0.34;',
      '\t}',
    ].concat(extra || []).join('\n'));
}

function decalMaterial(order, opts) {
  const o = opts || {};
  const m = new THREE.MeshLambertMaterial({
    vertexColors: !o.map || !!o.vcol, map: o.map || null,
    transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: o.order || -2, polygonOffsetUnits: o.order || -2,
    side: THREE.FrontSide,
  });
  const extra = [];
  if (o.fadeT) {
    // fade the alpha in over the first and last 7% of each lane, so a lane end melts into the
    // grass instead of ending on a line (brief task 1)
    extra.push('\tfloat lf = smoothstep( 0.0, 0.07, vLaneT ) * ( 1.0 - smoothstep( 0.93, 1.0, vLaneT ) );');
    extra.push('\tdiffuseColor.a *= lf;');
  }
  if (o.feather) {
    extra.push('\tvec2 ed = min( vWPos.xz - uRect.xy, uRect.zw - vWPos.xz );');
    extra.push('\tfloat ew = min( ed.x, ed.y ) + 0.9 * sin( vWPos.x * 0.55 ) * cos( vWPos.z * 0.47 );');
    extra.push('\tdiffuseColor.a *= smoothstep( 0.0, uFeather, ew );');
  }
  const head = o.fadeT ? 'attribute float aLaneT;\n' : '';
  if (o.fadeT) {
    // declare the varying in both stages and copy the attribute through
    m.onBeforeCompile = (shader) => {
      injectEnv(shader, extra);
      shader.vertexShader = head + shader.vertexShader.replace(
        'void main() {', 'varying float vLaneT;\nvoid main() {\n\tvLaneT = aLaneT;');
      shader.fragmentShader = 'varying float vLaneT;\n' + shader.fragmentShader;
    };
    return m;
  }
  if (o.feather) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uRect = { value: new THREE.Vector4(o.feather[0], o.feather[1], o.feather[2], o.feather[3]) };
      shader.uniforms.uFeather = { value: o.feather[4] || 3 };
      injectEnv(shader, extra);
      shader.fragmentShader = 'uniform vec4 uRect;\nuniform float uFeather;\n' + shader.fragmentShader;
    };
    return m;
  }
  m.onBeforeCompile = (shader) => injectEnv(shader, extra);
  return m;
}

function meshFrom(verts, colors, indices, name, order) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, decalMaterial());
  m.name = name;
  m.renderOrder = order;
  m.receiveShadow = true;
  m.castShadow = false;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  return m;
}

/* ------------------------------------------------- what the minimap draws
   hud asked for these (API.md): the lane polylines and the field rectangles, straight from the
   same tables the world is built from, so the minimap can never drift out of sync with the ground.
   They are plain data, valid before init(). */
export const debugLanes = LANES.concat(PATHS, CORRIDOR);
export const debugFields = FIELDS.map((f) => ({ id: f.id, x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1 }));

/* ------------------------------------------------------------ the yard
   ROUND 3 (brief task 1). The round 2 yard was one flat dark-brown rectangle with a hard edge,
   darker than the shade under the barn. Now it is two layers:
     1. a tileable 5 m dirt texture (grain, pebbles, dry litter, straw flecks) over the whole
        rectangle, LIGHTER than before (#a8875c-ish instead of #6d5236), alpha-faded over the last
        3 m so it melts into the grass;
     2. a one-off 1024 px detail layer mapped 0..1 over the yard: pale dry patches, tyre ruts from
        the three gates to the barn / trailer / well, straw scatter around the bales and the
        trailer, damp patches by the well - with its own 3 m feather baked into the alpha.
   Neither is stretched: layer 1 repeats, layer 2 is hand-placed in world coordinates. */
/* ROUND 9 (c96): exported so nature.js can mute the wildflower heads that fall INSIDE the yard -
   PCS P11 forbids a saturated pixel on the yard ground, and the lane drifts run straight through
   it. Additive export; nothing that read YARD_RECT before changes. */
export const YARD_RECT = [-31, -27, 31, 27];

/* ================================ ROUND 7 (c72) - the yard's BROAD value structure
   Round 6 painted it, round 7's first attempt also painted it, and both failed for the same reason:
   a transparent layer blends with what is under it at its own alpha, so the luminance span it can
   put on screen is alpha times the span of its own colours. At alpha 0.46 the ceiling is 21 units
   and the six boxes of DESIGN 25.4 row 4 measured a span of 17 no matter what was painted.

   So the broad value now lives in a **per-vertex colour** on the yard mesh, which multiplies the
   albedo at full strength, on a 1 m grid (the mesh went from 34 x 28 to 62 x 54 cells). Three
   octaves of sharpened value noise - 19 m, 8.5 m and 3.4 m - so DESIGN 24.2's three scales are all
   present, plus the worn walking axis, the damp perimeter and eleven hand-placed zones from 5 to 15 m
   that pin the two ends of the span down. The hue is kept: a higher value is a drier, warmer dirt
   and a lower one a cooler, damper earth, by four percent either way. Nothing here changes hue
   enough to read as a different material, which is what made round 6's bands read as stains. */
const YARD_LAT = 128;
const YARD_LATV = (() => {
  let s = 20260717;
  const a = new Float32Array(YARD_LAT * YARD_LAT);
  for (let i = 0; i < a.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; a[i] = (s >>> 8) / 16777216; }
  return a;
})();
const vlerp = (a, b, t) => a + (b - a) * t;
const vsmooth = (t) => t * t * (3 - 2 * t);
/** tileable bilinear value noise sampled in WORLD metres */
function vnoise(x, z, scale) {
  const fx = x / scale, fz = z / scale;
  const ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = vsmooth(fx - ix), tz = vsmooth(fz - iz);
  const g = (a, b) => YARD_LATV[((((b % YARD_LAT) + YARD_LAT) % YARD_LAT) * YARD_LAT) +
    (((a % YARD_LAT) + YARD_LAT) % YARD_LAT)];
  return vlerp(vlerp(g(ix, iz), g(ix + 1, iz), tx), vlerp(g(ix, iz + 1), g(ix + 1, iz + 1), tx), tz);
}
/** a smoothstep over an arbitrary window */
function vwin(a, b, t) { const u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); }

/** [x, z, radius metres, value multiplier]. ROUND 7e: these were at +-0.24 and they MULTIPLY the
 *  four noise octaves, so the product ran past the clamp over most of the yard - measured, five
 *  points in the strip the probe covers all read exactly 1.52, i.e. the clamp, and the yard went
 *  flat again. They are now +-0.12 and the octaves carry the span instead. */
const YARD_ZONES = [
  [-19, 17, 14, 0.90], [16, -13, 15, 1.12], [-4, -3, 12, 0.93], [19, 15, 11, 1.08],
  [10, 21, 6.5, 0.89], [26, 17, 6.0, 1.13], [4, 16, 5.5, 1.09], [22, 5, 7.0, 0.90],
  [-12, 8, 8.0, 1.11], [6, -9, 7.5, 0.91], [-24, -14, 8.0, 1.10], [12, -22, 7.0, 0.90],
  [-28, 20, 6.0, 1.12], [-8, 24, 5.5, 0.91], [28, -20, 6.5, 1.10],
];

/* ================================ ROUND 8 (c83, DESIGN 26.6) - THE YARD'S LINEAR STRUCTURE
   Round 7's yard was a smooth tan slab with four damp BLOBS: no ruts where the lanes meet it, no
   wheel tracks, no straw in an arc, and the damp patches had no edges. Three feature functions now
   feed BOTH the per-vertex value field (`yardValueAt`) and the detail canvas, so the mesh and the
   canvas can never disagree - round 7's lesson, kept.
     - two RUTS per lane mouth: parallel darker bands 1.8 m apart, 0.75 m wide, feathered;
     - WHEEL TRACKS from the barn door (14,-6) to the trailer (3,4) at a 1.9 m gauge;
     - four DAMP PATCHES 15 percent darker with a feathered rim (smoothstep, never a gradient). */
/* ROUND 21 (A1): the colour term and the painted strokes must agree on where the rut is, so both
   read the SAME two polylines the section-3 `rut()` calls draw. The old list was three straight
   segments through the middle of the yard plus the two round-14 curves; the curves are gone (they
   were the arc decals) and these two are the tractor lane and the barn approach. */
const YARD_LANE = [
  [[30.2, 13.6], [22, 12.4], [14, 10.6], [7.6, 8.4], [3.2, 6.8]],
  [[3.2, 6.8], [6.4, 3.2], [10, -1.6], [13.6, -5.6]],
];
const DAMPS = [[-12, 16, 3.0], [6, 10, 2.2], [17, -2, 2.6], [-5, -9, 2.0]];
const ss01 = (a, b, t) => { const u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
function segD0(x, z, ax, az, bx, bz) {
  const ex = bx - ax, ez = bz - az;
  let t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - (ax + ex * t), z - (az + ez * t));
}
/** 0..1, the darkening of the ruts and the wheel tracks at one point (1 at a rut's centre) */
function yardRutAt(x, z) {
  let k = 0;
  const band = (m, off, w) => {
    const L = Math.hypot(m.bx - m.ax, m.bz - m.az) || 1;
    const nx = (-(m.bz - m.az) / L) * off, nz = ((m.bx - m.ax) / L) * off;
    /* ROUND 14 (R2): the feather was smoothstep(0,1,d/w) - a 1.5 m soft dip for the lane mouths and
       0.84 m for the wheel tracks. At 16.5 px/m on the detail canvas that is a 12-25 px airbrush
       gradient, and this function is what `yardDetailTexture` paints in COLOUR (section 1, `kv`),
       which is why the smears survived hiding the vertex field, the shadow map, sunShadows and the
       contacts and vanished only when `yardDetail` was hidden (`farm-130347-99031-01.png`). A wheel
       track has a core and a shoulder: solid to 62% of w, cut over the last 38% (0.29 m / 0.16 m,
       i.e. 5 px / 3 px on the canvas). */
    return 1 - ss01(0.62, 1.0, segD0(x, z, m.ax + nx, m.az + nz, m.bx + nx, m.bz + nz) / w);
  };
  /* ROUND 14 (R2): the band half-widths follow the canvas strokes (1.1 m trough, 0.7 m track) so
     the colour term and the painted stroke agree on where the rut is. */
  for (const poly of YARD_LANE) {
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i], b = poly[i + 1];
      k = Math.max(k, band({ ax: a[0], az: a[1], bx: b[0], bz: b[1] }, 0.95, 0.80));
    }
  }
  return k;
}
/** 0..1, the damp patches: 1 inside 55% of the radius, feathered out to the rim */
function yardDampAt(x, z) {
  let k = 0;
  /* ROUND 14 (R2): the rim was feathered over 45% of the radius - 1.35 m on a 3 m patch, i.e. a
     soft stain on the 1 m grid. Damp has a DAMP CORE and a rim, not a gradient: solid to 78% and
     cut over the last 22% (0.66 m), which the 1 m grid can carry. */
  for (const d of DAMPS) k = Math.max(k, 1 - ss01(0.78, 1.0, Math.hypot(x - d[0], z - d[1]) / d[2]));
  return k;
}

/** the value multiplier for one world point, 0.55..1.60.
 *  ROUND 7d. The first two passes ran the three octaves at +-10 to 17 percent and the six boxes of
 *  row 4 measured a span of 25 against a target of 45, because the amplitudes were chosen for a
 *  12-40 m scale while the probe covers a 27 x 13 m strip. The middle octave - 9.4 m features, the
 *  one that actually varies inside a 20 m box - now runs 0.70..1.30 on its own, and the two
 *  neighbours 0.82..1.16 and 0.82..1.16, so the product reaches 0.47..1.76 before the clamp. */
function yardValueAt(x, z) {
  const w = (vnoise(x, z, 11) - 0.5) * 2 + (vnoise(x + 40, z - 25, 4.3) - 0.5) * 0.9;
  const dAxis = Math.min(Math.abs(x - 2 - w * 1.8), Math.abs(z - 8 - w * 1.8));
  const dEdge = Math.min(Math.min(x - YARD_RECT[0], YARD_RECT[2] - x),
    Math.min(z - YARD_RECT[1], YARD_RECT[3] - z));
  const wear = 1 - vwin(0, 1, clamp(dAxis, 0, 4.2) / 4.2);
  const damp = 1 - vwin(0, 1, Math.max(0, dEdge) / 9.0);
  let v = 0.86 + 0.30 * vwin(0.24, 0.76, vnoise(x * 0.5 - 11, z * 0.5 + 5, 19.0));
  v *= 0.72 + 0.56 * vwin(0.16, 0.84, vnoise(x * 0.9 + 21, z * 0.9 - 8, 8.5));
  v *= 0.84 + 0.32 * vwin(0.14, 0.86, vnoise(x - 3, z + 9, 3.4));
  v *= 0.88 + 0.26 * vwin(0.15, 0.85, vnoise(x + 17, z - 5, 1.7));
  v *= 1 + 0.10 * wear;
  v *= 1 - 0.18 * damp * damp;
  for (let i = 0; i < YARD_ZONES.length; i++) {
    const zn = YARD_ZONES[i];
    const d = Math.hypot(x - zn[0], z - zn[1]) / zn[2];
    const k = 1 - vwin(0.40, 1.0, d);
    if (k > 0) v *= 1 + (zn[3] - 1) * k;
  }
  /* ROUND 14 (R2) - THE AIRBRUSH, NAMED. Round 8 put the ruts and the wheel tracks into this VERTEX
     value field: `yardRutAt` dips 16% over a band feathered by smoothstep(0,1,d/0.75), i.e. a 1.5 m
     soft gradient, sampled on a 1 m vertex grid and interpolated linearly. A feature narrower than
     ~2 m cannot be resolved by a 1 m grid, so every wheel track in the yard was painted as a soft
     diagonal smear - the two bands in `farm-125253-86502-02.png`, and proved here by ablation:
     hiding sunShadows, hiding contacts and turning the shadow map off all left them untouched
     (`farm-130144-97092-01.png`, `farm-130144-97092-02.png`, `farm-130209-97460-01.png`), because
     they are not a shadow and not a decal, they are this field. The linear structure now lives ONLY
     in the 1024 px detail canvas, where a rut is 0.47 m of trough with a hard shoulder at 16.5
     px/m, and the vertex field keeps only features wider than 8 m, which it can resolve. */
  /* ROUND 15 (P3): the vertex field's damp term halved with the canvas one, so the two layers still
     agree and neither can paint a hole on its own. */
  v *= 1 - 0.07 * yardDampAt(x, z);
  /* a SOFT shoulder at the light end instead of a clamp: a hard clamp plates the value and the
     plateaus are what flattened the yard in round 7's fourth pass. */
  if (v > 1.22) v = 1.22 + (v - 1.22) * 0.42;
  return clamp(v, 0.46, 1.50);
}

function yardTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  // base: a warm mid dirt. Round 6 measured the first pass of this at lum 10.3 in the bottom-left
  // box - effectively black - because YARD_PAL[0] (#8a6a45) plus four darkening octaves plus a
  // 50%-alpha detail layer on top lands the yard under the light rig's floor. #a8875c is the
  // round-5 value and it measures correctly; the value structure now comes from the DETAIL layer's
  // bands, not from darkening the base.
  /* ROUND 11 (A3): #bb9463 is sat 0.47 on its own and with core's uSat 1.22 and the warm key the
     yard's probe box measured sat 0.576 against A3's 0.45. The base is pulled 30% towards its own
     luminance (#b19573, hue 32 kept) - a value shift of the existing hex, no new hex - and the
     detail layer's base with it, so the dirt reads as dry tan earth inside the probe's line
     instead of as saturated gold. */
  /* ROUND 12 (W7): the yard is a cool grey-lilac slab. Measured at the spawn, box(200,420,600,220)
     = rgb(97.4,79.6,64.7), warm +32.7 against the row's warm >= 40. Round 11 desaturated both dirt
     bases to buy sat 0.439 against the 0.45 line and took the warmth with them: #bb9463 (warm +88)
     became #ab9476 (warm +53) and 178/142/101 became 163/146/117 (warm +46). Sat has 0.11 of head
     room, so the bases come back half way towards the old warm dirt: #b3946d is warm +70 and
     174/150/110 is warm +64, which lands the box at warm 41-44 and sat 0.40. */
  /* ROUND 14 (R2): '#b3946d' pulled 10% towards its own luminance ('#ad9672'), the same saturation
     shift as the detail layer's base, so the tiling dirt and the one-off layer agree on the value
     and the probe box lands under sat 0.50. */
  g.fillStyle = '#ac9674'; g.fillRect(0, 0, S, S);
  // tileable grain: three octaves of value noise drawn as translucent blobs
  let seed = 31337;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const oct = (n, rad, alpha, hue) => {
    for (let i = 0; i < n; i++) {
      const x = rnd() * S, y = rnd() * S, r = rad * (0.6 + rnd() * 0.8);
      for (const ox of [0, -S, S]) for (const oy of [0, -S, S]) {
        if (x + ox < -r || x + ox > S + r || y + oy < -r || y + oy > S + r) continue;
        const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        gr.addColorStop(0, 'rgba(' + hue + ',' + alpha + ')');
        gr.addColorStop(1, 'rgba(' + hue + ',0)');
        g.fillStyle = gr;
        g.beginPath(); g.arc(x + ox, y + oy, r, 0, 6.3); g.fill();
      }
    }
  };
  oct(150, 26, 0.11, '150,118,82');    // darker grain
  oct(120, 18, 0.15, '206,180,132');   // pale dry grain
  /* ROUND 18 (T3, row Y1): the two fine octaves came up 60-70% in alpha and the straw flecks and
     pebbles up a third. At 2-8 m the yard is this 5 m tile at near 1:1, and at the old alphas the
     tile averaged out to a smooth tan-grey plane - the "concrete with litter" the round-18 brief
     names. The coarse and fine speckle are what a packed dirt yard actually shows underfoot. */
  oct(110, 7, 0.22, '128,100,68');     // coarse speckle
  oct(190, 3, 0.24, '146,116,80');     // FINE speckle, 0.1-0.4 m at a 2.2 m repeat (SVK scale c)
  // straw flecks and pebbles
  for (let i = 0; i < 420; i++) {
    const x = rnd() * S, y = rnd() * S, a = rnd() * 6.28, l = 1.5 + rnd() * 4;
    g.strokeStyle = rnd() < 0.6 ? 'rgba(222,196,128,0.62)' : 'rgba(150,124,80,0.50)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  /* pebble CLUSTERS, not a scatter: 46 clusters of 5-9 stones inside 0.35 m, so the eye reads a
     gravel patch rather than noise (the brief's "pebble clusters"). */
  for (let i = 0; i < 46; i++) {
    const cx = rnd() * S, cy = rnd() * S;
    for (let k = 0; k < 5 + ((rnd() * 5) | 0); k++) {
      const x = cx + (rnd() - 0.5) * 26, y = cy + (rnd() - 0.5) * 26;
      const r = 0.7 + rnd() * 1.8;
      g.fillStyle = rnd() < 0.5 ? 'rgba(132,124,110,0.52)' : 'rgba(108,100,88,0.46)';
      g.beginPath(); g.arc(x, y, r, 0, 6.3); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/* ROUND 5 (c40, DESIGN 23 brief P0-3). The one-off detail layer: 1024 px over the 62 x 54 m yard
   (16.5 px per metre). World points are mapped in by wx()/wz().

   WHAT CHANGED AND WHY. Round 4's layer was "three concentric rings + straw scatter", and from the
   spawn it still read as one flat brown slab with pale pen scratches on it. Two things were wrong:
   the bands were drawn as radial GRADIENTS from the yard centre, so across most of the yard they
   were a nearly constant value (a radial gradient is flat along its arc), and the "straw" was 150
   short bright strokes per heap plus 500 more across the whole yard, which at 16.5 px/m is exactly
   the width of a pen line.

   Now:
     1. the pale straw scribbles are GONE. Straw is real geometry now (see `strawHeaps`).
     2. the three value bands are drawn as NOISE-WARPED CONTOURS measured from the yard's own
        walked axes, not as radial gradients, so every band has a visible edge everywhere.
     3. the wheel ruts are real: a dark trough, a darker compressed edge, and a LIFTED LIP of pale
        dirt thrown up beside each wheel line.
     4. 9 irregular grass patches, each 7-11 overlapping soft blobs.
     5. damp patches by the well, the coop door and the trailer.
   Weeds and straw heaps are geometry, built in `buildYardDressing`. */
function yardDetailTexture() {
  const S = 1024;
  const X0 = YARD_RECT[0], Z0 = YARD_RECT[1], W = YARD_RECT[2] - X0, D = YARD_RECT[3] - Z0;
  const sx = S / W, sz = S / D;
  const wx = (x) => (x - X0) * sx, wz = (z) => (z - Z0) * sz;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  let seed = 90210;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  /* ---- a cheap tileable value-noise field, sampled in WORLD metres so the bands below warp
     organically instead of running in perfect circles. 64x64 lattice, bilinear, two octaves. */
  const LAT = 64;
  const lat = new Float32Array(LAT * LAT);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  const noiseAt = (x, z, scale) => {
    const fx = x / scale, fz = z / scale;
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const tx = smooth(fx - ix), tz = smooth(fz - iz);
    const g0 = (a, b) => lat[(((b % LAT) + LAT) % LAT) * LAT + (((a % LAT) + LAT) % LAT)];
    return lerp(lerp(g0(ix, iz), g0(ix + 1, iz), tx), lerp(g0(ix, iz + 1), g0(ix + 1, iz + 1), tx), tz);
  };
  const warp = (x, z) => (noiseAt(x, z, 11) - 0.5) * 2 + (noiseAt(x + 40, z - 25, 4.3) - 0.5) * 0.9;
  /** a sharp-ish smoothstep on an arbitrary window - every patch in this texture uses it so a patch
   *  has a SHOULDER (an edge you can see) instead of a noise threshold (a gradient you cannot) */
  const ss = (a, b, t) => { const u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };

  /* four hand-placed BROAD value zones, 10-16 m across: [x, z, radius, value multiplier]. They are
     the reason the yard cannot measure flat - the noise alone lives in the middle of its range.
     0.74 is damp swept earth in the low corner, 1.26 is dry sun-bleached dirt by the east gate. */
  const ZONES = [
    [-19, 17, 14, 0.74], [16, -13, 15, 1.26], [-4, -3, 12, 0.86], [19, 15, 11, 1.18],
  ];

  /* ---- 1. THE BROAD VALUE FIELD. ROUND 7 (c72, DESIGN 25.4 row 4).
     Round 6 chased "six bands, span 45" with EXTREMES and it shows: DUST [226,206,162] mixed at
     **0.88** over a 12 m walked cross, GRAV at **0.72** over a third of the yard, and 22 grass
     drifts at alpha **0.86** in #465722. Measured at DBG.tp(20,14), DBG.box(300,500,400,150) =
     rgb(125,111,113) **lum 114, sat 0.12** - a pale pink slab, the brightest large surface in the
     frame - and from the aerial the dark end is hard near-black olive ink blobs. Two lessons:
     ACES desaturates anything it has to brighten, so a pale cream albedo CANNOT survive as colour;
     and an alpha of 0.88 does not blend a patch into dirt, it REPLACES the dirt.

     Round 7 keeps the span and drops the extremes:
       - the span comes from ONE multiplicative VALUE field, 0.62..1.26, that keeps the dirt's own
         hue, so every band is still dirt and the saturation never leaves;
       - the light end is dry sun-bleached dirt (#c2a273 at the very top of the value range), never
         cream, and the worn axis is 3 m wide at +0.13 instead of 12 m wide at +0.88;
       - the dark end is damp earth, never black;
       - every patch is a plateau with a hard shoulder (ss()), not a noise threshold.
     DESIGN 24.2's three scales are all still here: (a) 12-40 m zones, (b) 2.6 m and 13 m mottle
     plus the ruts and the puddles, (c) the tiling layer underneath at 2.2 m. */
  {
    const GRAV = [168, 152, 120];     // #a89878 gravel and stone debris, mixed at 0.30 WITH AN EDGE
    const RIM = [130, 108, 78];       // the compressed rim just inside a gravel drift
    const img = g.createImageData(S, S);
    for (let py = 0; py < S; py++) {
      for (let px = 0; px < S; px++) {
        const x = X0 + px / sx, z = Z0 + py / sz;
        const w = warp(x, z);
        // distance to the nearest walked axis, in metres
        const dAxis = Math.min(Math.abs(x - 2 - w * 1.8), Math.abs(z - 8 - w * 1.8));
        // and the distance to the yard edge, which darkens and dampens the perimeter
        const dEdge = Math.min(Math.min(x - X0, X0 + W - x), Math.min(z - Z0, Z0 + D - z));
        /* ROUND 7b. The first pass of this loop used the raw noise (0.90 + 0.24 * zBig) and the six
           boxes measured lum 57.6 .. 74.6 - a span of 17 against a target of 45 - because BILINEAR
           noise almost never leaves the middle of its range: zBig sits in 0.30..0.70, so the
           "0.62..1.26" window was really 0.96..1.08. Every noise is therefore pushed through a
           smoothstep over ITS OWN real range first, and four hand-placed broad zones pin the two
           ends of the span down so the yard cannot come out flat however the noise lands. */
        const zFine = noiseAt(x + 7, z + 3, 2.6);                               // (b) mid 1-4 m
        const wear = 1 - smooth(clamp(dAxis, 0, 3.0) / 3.0);
        const damp = 1 - smooth(Math.max(0, dEdge) / 9.0);
        /* ROUND 7c/7d. THE BROAD VALUE LIVES IN `yardValueAt` - the same function the yard mesh's
           vertex colour uses - and it is written into this canvas as well, gamma corrected, because
           a canvas is sRGB and a vertex colour is linear. Two measured reasons it has to be here and
           not only on the mesh:
             (1) a transparent layer blends with what is under it at its own alpha, so a FLAT canvas
                 drags the span of the layer underneath towards itself. Measured across the six boxes
                 of row 4: the base layer plus its vertex colour alone spans 35.5 lum, and adding a
                 flat 0.46-alpha layer on top collapsed that to 18.4;
             (2) with this canvas carrying the SAME v the two layers agree, the composite is v x D
                 whatever the alpha, and the span survives. So the alpha stays at 0.46 and the fine
                 0.1-0.4 m speckle of the tiling layer underneath still shows through.
           The span comes from the value alone and the hue never leaves dirt: 0.44 is damp swept
           earth, 1.46 is dry sun-bleached dirt, both #bb9463 at that value. */
        const v = yardValueAt(x, z);
        const gv = Math.pow(v, 0.4545);            // sRGB canvas from a linear value multiplier
        // the hue stays DIRT at every value: worn is drier and warmer, damp is cooler
        /* ROUND 14 (R2): 174/150/110 measured sat 0.522 in the probe box against the row's 0.50
           ceiling (round 12 measured 0.432 with the old soft-banded box; the hardened ruts and the
           bigger straw drifts put it back over). Each channel is pulled 10% towards its own
           luminance - a saturation shift of the existing hex, the move round 11 used on the base -
           which lands sat ~0.47 and warm ~50, inside 40..0.50. */
        let R = 168 * gv, G = 147 * gv, B = 116 * gv;  // ROUND 12 (W7): warm +64, see the tiling base
                                                        // above. Round 11 ran 163/146/117 (warm +46)
                                                        // and the yard measured warm +32.7 on screen.
        /* ROUND 14 (R2): the damp end added +7% blue and the worn end -6%, which on a 3 m patch at
           13 m is the lavender puddle under the trailer (`farm-130420-99615-01.png`). Damp earth is
           cooler by a HUE hint, not by a blue cast: +3% / -2% now. */
        R *= 1 + 0.05 * wear - 0.02 * damp;
        B *= 1 - 0.02 * wear + 0.03 * damp;
        /* ROUND 8 (c83): the ruts, the wheel tracks and the damp patches in COLOUR as well as in
           value - a rut is 20% darker and a shade cooler, a damp patch 15% darker, and each carries
           a pale dry lip on its shoulder so the eye can see where the band starts (the same trick
           as the gravel rim above). */
        const rk = yardRutAt(x, z), dk = yardDampAt(x, z);
        /* ROUND 14 (R2): the cool bias was `B *= kv * 1.05` on a 16-20% darkening, which on a
           soft-edged band read as a BLUE-LAVENDER puddle under the trailer (the wheel track ends
           there and the damp patch [6,10] overlaps it). A rut is dirt, slightly cooler and
           slightly darker: 16% dark, 1.2% cool. */
        const kv = 1 - 0.16 * rk - 0.13 * dk;
        R *= kv; G *= kv * 0.99; B *= kv * 1.012;
        const lip = ss01(0.30, 0.55, rk) * (1 - ss01(0.55, 0.85, rk));
        if (lip > 0) { R += (208 * gv - R) * lip * 0.30; G += (186 * gv - G) * lip * 0.30; B += (150 * gv - B) * lip * 0.30; }
        // (a4) GRAVEL: a plateau with a hard shoulder at both ends and a compressed dark rim just
        // inside the near shoulder, so you can SEE where the gravel starts
        const gp = noiseAt(x * 0.5 + 3, z * 0.5 - 7, 8.0);
        const gr = ss(0.58, 0.655, gp) * (1 - ss(0.86, 0.925, gp));
        /* ROUND 14 (R2): the compressed rim was 0.076 of an 8 m noise range = 0.26 m wide at 0.34 -
           sub-texel at 15 m, so it mipped into a soft dark contour following the noise ridge, one of
           the two diagonal smears. It is now 0.5 m wide at 0.24: a visible shoulder, not a smear. */
        const rim = ss(0.56, 0.60, gp) * (1 - ss(0.60, 0.665, gp));
        if (rim > 0) { R += (RIM[0] * gv - R) * rim * 0.24; G += (RIM[1] * gv - G) * rim * 0.24; B += (RIM[2] * gv - B) * rim * 0.24; }
        if (gr > 0) { R += (GRAV[0] * gv - R) * gr * 0.30; G += (GRAV[1] * gv - G) * gr * 0.30; B += (GRAV[2] * gv - B) * gr * 0.30; }
        const m = zFine - 0.5;
        const o = (py * S + px) * 4;
        img.data[o] = clamp(R, 0, 255); img.data[o + 1] = clamp(G, 0, 255);
        img.data[o + 2] = clamp(B, 0, 255);
        img.data[o + 3] = clamp(0.46 * 255 * (0.90 + m * 0.22), 0, 255);
      }
    }
    g.putImageData(img, 0, 0);
  }

  /* ---- 1b. SCUFFS. ROUND 7: round 6 drew eight arcs as three strokes, the outer one a 0.42 m pale
     lip and the trough only 0.32 m - at 16.5 px/m that is FIVE pixels, so they read as pen
     scratches on the slab. They are now four arcs, one 0.62 m stroke (ten pixels), a compressed
     darker core inside it and no pale lip at all: a scuff is a wider, slightly darker smear of
     packed dirt, and the wheel ruts in section 3 carry the linear read. */
  {
    /* ROUND 14 (R2): DELETED. These four 0.62 m arcs at alpha 0.20 are the two soft diagonal smears
       in `farm-125253-86502-02.png` and in every shot of this round: at 3-10 m a 0.62 m stroke with
       round caps and a 0.30 m core is a 50-150 px soft darker band running away from the camera,
       i.e. an airbrush stroke, and ablation proved the layer they live in (`farm-130347-99031-01.png`
       hides them together with everything else in `yardDetail`). The wheel ruts of section 3 and the
       wheel tracks of the vertex field now carry the yard's linear read, and a farmyard's floor does
       not need four mysterious scuff arcs on top of them. */
    const arcs = [];
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = 0; i < arcs.length; i++) {
      const pts = arcs[i];
      const draw = (off, wid, col) => {
        g.beginPath();
        for (let k = 0; k < pts.length; k++) {
          const p = pts[k], q = pts[Math.min(pts.length - 1, k + 1)], o = pts[Math.max(0, k - 1)];
          let nx = -(q[1] - o[1]), nz = q[0] - o[0];
          const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
          const x = wx(p[0] + nx * off), z = wz(p[1] + nz * off);
          if (k === 0) g.moveTo(x, z); else g.lineTo(x, z);
        }
        g.strokeStyle = col; g.lineWidth = wid * sx; g.stroke();
      };
      draw(0, 0.62, 'rgba(150,120,84,0.20)');     // the packed smear, 0.62 m across
      draw(0.10, 0.26, 'rgba(112,88,60,0.22)');   // its darker core, off centre like a real scuff
    }
  }

  /* ---- 1c. PUDDLES. DELETED in round 10 (g8, DESIGN 28.1 #4: "the yard carries a purple puddle
     decal"). Five radial-gradient pools of overlapping ellipses sat in the middle of the yard; on a
     pale slab a stack of seven translucent cream-and-brown ellipses averages to a shapeless cool
     stain, and at noon under the cool hemisphere it read as a purple puddle. The damp PATCHES below
     carry the same information with a defined edge and a direction, which is what a wet spot on a
     yard actually looks like. Nothing is lost but the stain. */

  /* ---- 2. DAMP PATCHES by the well, the coop door and the trailer. ROUND 7 (c72): round 6 drew
     these as four radial gradients, which is why the spawn shot carries a SHAPELESS stain in the
     middle-bottom - a radial gradient has no edge and no direction, so on a pale slab it reads as
     an ink smear. A damp patch on a yard has the shape of whatever is dripping on it: an elongated
     blob running away from the door or the trough, a defined boundary, and a pale dry rim on the
     side the sun reaches. Each one is now a closed irregular path (12 noise-wobbled points) filled
     flat and then stepped down once at 80% of its radius, plus a pale rim arc. */
  {
    const patch = (px, pz, rxm, rzm, rot, sd) => {
      const cx = wx(px), cz = wz(pz);
      const N = 12, pts = [];
      for (let i = 0; i < N; i++) {
        const a = (i / N) * 6.283;
        const wob = 0.70 + hash01(sd * 31 + i, sd * 7) * 0.60;
        const lx = Math.cos(a) * rxm * sx * wob, lz = Math.sin(a) * rzm * sx * wob;
        pts.push([cx + lx * Math.cos(rot) - lz * Math.sin(rot),
          cz + lx * Math.sin(rot) + lz * Math.cos(rot)]);
      }
      const ring = (k) => {
        g.beginPath();
        for (let i = 0; i < N; i++) {
          const x = cx + (pts[i][0] - cx) * k, y = cz + (pts[i][1] - cz) * k;
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.closePath();
      };
      /* ROUND 15 (P3): THE SMears, cut. Round 14 painted these at 0.24 body + 0.20 one step in =
         0.39 of accumulated alpha over a base that is already 90-110 lum, i.e. a 25-35 lum dip with
         a soft edge - and on a smooth tan slab a 30-lum soft ellipse reads as a HOLE, which is what
         the orchestrator photographed in farm-132713 and farm-133157 ("two dark elliptical smears
         that read as holes in the dirt"). The body is now 0.09 and the inner step 0.06, a 12-14 lum
         dip with a hard-ish edge: damp earth you can see is damp, not a pit. The two south-east
         patches round 14 added for this sightline are DELETED - they were the two smears. */
      ring(1.0); g.fillStyle = 'rgba(116,93,64,0.09)'; g.fill();   // the body, to the edge
      ring(0.80); g.fillStyle = 'rgba(105,84,58,0.06)'; g.fill();  // one step in: a visible edge
      // the pale dry rim on the side the sun reaches
      g.save();
      g.translate(cx, cz); g.rotate(rot);
      g.beginPath();
      g.ellipse(0, 0, rxm * sx * 1.05, rzm * sx * 1.05, 0, -2.6, -0.4);
      g.strokeStyle = 'rgba(208,184,142,0.13)';
      g.lineWidth = 0.20 * sx;
      g.stroke();
      g.restore();
    };
    patch(-7, 11, 2.9, 1.7, 0.5, 3);      // by the well, running east
    patch(-25, 21, 2.4, 1.4, -0.4, 7);    // the coop door
    patch(8, 16, 3.2, 1.5, 0.2, 11);      // the trailer's drip line
    patch(3, 7, 1.9, 1.2, 1.1, 17);       // the trough
  }

  /* ---- 3. REAL WHEEL RUTS along the two lane mouths. Each rut is three strokes, not one:
     a dark trough (the compressed, moisture-holding centre), a darker thin edge line where the
     wheel cut in, and a LIFTED LIP of pale thrown-up dirt just outside it. Drawn per side so the
     two wheels of a track read as a pair with grass-ready ground between them. */
  /* ROUND 21 (A1). `side` now decides which shoulder carries the raised lip, and the two wheel
     lines of one track are drawn as ONE function call each so the pair can never converge: the old
     `for (const side of [-0.68, 0.68])` loop drew both lips on the OUTSIDE of each line, and on a
     curving polyline the two outer lips met and read as a pale ring around a dark crescent. The lip
     is now drawn on the OUTWARD side only, at 0.20 alpha, and the trough is 1.20 m of pressed dirt
     at 0.26 - wide enough to survive minification, soft enough that it is a dimple and not a trench. */
  const rut = (pts, w, outward) => {
    const sgn = outward || 1;
    const path = (off) => {
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[i];
        const pa = pts[Math.min(pts.length - 1, i + 1)];
        let nx = -(pa[1] - a[1]), nz = pa[0] - a[0];
        const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
        // wobble the track so it is never a straight ruled line
        const wob = Math.sin(i * 1.7 + pts[0][0]) * 0.10;
        const x = wx(b[0] + nx * (off + wob)), z = wz(b[1] + nz * (off + wob));
        if (i === 0) g.moveTo(x, z); else g.lineTo(x, z);
      }
    };
    g.lineCap = 'round'; g.lineJoin = 'round';
    /* ROUND 10 (g8, DESIGN 28.3: "ruts and wheel tracks that read at 5-20 m", and "the concentric
       ring banding ... removed"). Round 6's fix went too far the other way: the LIP was
       rgba(216,192,146,0.42) at 1.55 m wide and the trough only rgba(120,92,62,0.30) at 0.68 m, so
       on screen a rut was a PALE CURVED BAND and the five of them curving round the yard read as
       concentric ring banding - while the trough, the thing that actually says "rut", was the
       faintest stroke of the three. The weights are inverted: the trough is now the dominant stroke
       at 0.46 and 0.95 m, the compressed edge 0.34, and the lip is a thin 0.30 m highlight at 0.20
       on the sun side only. A rut reads as a dark line with a pale shoulder, not as a pale ring. */
    /* ROUND 14 (R2): round 10's trough was 0.46 alpha over 0.76 m, which at 5 m is a 130 px near-
       black ribbon - `farm-130057-96267-01.png` shows the new SE tracks as two dark crescents lying
       on the dirt like scars. A rut is a DIMPLE with a pale lip, not a trench: the trough is now
       0.36 over 0.47 m, the cut-in edge 0.26 over 0.16 m, and the pale lip is wider (0.36 m at
       0.24) so the eye reads "thrown-up shoulder" first and "dark line" second. */
    /* ROUND 14 (R2) second pass. Hardening the stroke on a 1024 px canvas was not enough: at 10-20 m
       the canvas is minified to a mip level where a 0.3-0.5 m feature is a fraction of a texel, and
       the GPU averages a hard dark line into a SOFT GREY BAND - which is exactly the airbrush the
       orchestrator photographed, and why every ablation except `yardDetail` left it. A feature that
       must read at 5-20 m has to be wide enough to survive minification: the trough is now 1.1 m
       (18 texels, ~7 px at 15 m) at 0.30, the cut-in edge 0.30 m at 0.22, the lip 0.5 m at 0.22.
       Wide and hard-edged reads as a rut; narrow and hard reads as a smear at distance. */
    /* ROUND 15 (P3). Round 14 got the WIDTH right (1.1 m of trough, 18 texels, ~7 px at 15 m) and
       the alpha wrong: 0.30 of rgba(96,72,46) over a 100-lum base is a 12-lum dip, and a 12-lum dip
       with a soft shoulder on smooth tan dirt is invisible at 5-15 m - which is why the orchestrator
       could not see the ruts in farm-133157 however wide they were. A rut reads by CONTRAST and by
       its SHOULDER, not by its width, so: the trough goes to 0.44 of a darker earth, the cut-in edge
       to 0.34, the pale lip to 0.30 and 0.62 m wide, and between the two wheel lines a band of
       straw-olive grass is painted so the pair reads as a LANE (a trough, a shoulder, a grassy
       middle, another trough) instead of two dark lines on a plane. */
    /* ONE wheel line. The trough is the pressed, moisture-holding centre; the cut-in edge is a thin
       darker line on the INNER side (the wheel pushed the dirt outwards); the raised lip is a pale
       shoulder on the OUTER side only, so the two lines of a track read as a pair of dimples with
       thrown-up shoulders facing AWAY from each other and never as one ring. */
    const inner = -sgn;
    // the trough, widest: 1.20 m of pressed dirt
    g.strokeStyle = 'rgba(86,64,40,0.26)';
    g.lineWidth = w * sx * 1.20;
    path(0); g.stroke();
    // the cut-in edge on the inner side, darker still and thin
    g.strokeStyle = 'rgba(62,46,28,0.24)';
    g.lineWidth = w * sx * 0.26;
    path(inner * w * 0.34); g.stroke();
    // the RAISED LIP on the outer shoulder: pale thrown-up dirt, wide and soft
    g.strokeStyle = 'rgba(206,184,146,0.20)';
    g.lineWidth = w * sx * 0.52;
    path(sgn * w * 0.62); g.stroke();
  };
  /* ROUND 21 (A1 + C1). THE TWO ARC DECALS, NAMED AND REBUILT.
     The orchestrator photographed two dark curved arcs lying in the yard at about (17,17) and
     (24,21) - DESIGN 38.0 rows 2 and 8. `DBG.pick(470,415)` and `DBG.pick(820,388)` at the Y1 pose
     both land on `decals/decalYard/yardDirt` at 11.1 m and 13.2 m, so they are PAINTED, not a decal
     mesh, and `blobProbe('yardContacts')` / `('yardDebris')` over that box return `added 0`. They
     were the two ROUND-14 ruts:
         rut([[29,13],[25,17],[23,21],[22,26]])   "east gate -> the SE bale stack"
         rut([[12,15],[18,16],[24,17],[29,18]])   "trailer -> the south-east corner"
     `rut()` drew TWO side strokes at +-0.68 m, each a 1.06 m trough at 0.44 alpha plus a 0.62 m pale
     lip. Where the polyline CURVED - and both of these curve through two intermediate points - the
     pair converged into a crescent with a pale shoulder riding on its outer edge. That is the crater
     rim. Seven ad-hoc curved scuffs also meant the yard had NO lane at all, which is why C1 could
     not ask for "two wheel ruts along the tractor lane": there was no lane.
     Now there is ONE lane the machines actually use - the east gate (31,14) to the trailer (3,6.6) -
     plus the barn approach, drawn as a pressed wheel track: a wide dark trough, a RAISED pale lip on
     both shoulders, a thin cut-in edge, and straw lying in it. Every track is a long straight-ish
     run with a 0.10 m wobble and no intermediate bend, so nothing in the yard reads as a drawn arc. */
  const GATE_E = [30.2, 13.6];
  const TRAILER = [3.2, 6.8];
  const BARN_DOOR = [13.6, -5.6];
  const LANE_GATE = [GATE_E, [22, 12.4], [14, 10.6], [7.6, 8.4], TRAILER];
  const LANE_BARN = [TRAILER, [6.4, 3.2], [10, -1.6], BARN_DOOR];
  /* straw lying in a track: pale flecks along both wheel lines, denser where a wheel stops */
  const strawIn = (pts, n, sd) => {
    const seg = pts.length - 1;
    for (let i = 0; i < n; i++) {
      const t = rnd() * seg, k = Math.min(seg - 1, (t * seg) | 0), f = t * seg - k;
      const ax = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f;
      const az = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f;
      const bx = pts[k + 1][0] - pts[k][0], bz = pts[k + 1][1] - pts[k][1];
      const bl = Math.hypot(bx, bz) || 1;
      const off = (rnd() < 0.5 ? -1 : 1) * (0.15 + rnd() * 1.55);
      const px = ax - (bz / bl) * off, pz = az + (bx / bl) * off;
      const ang = Math.atan2(bz, bx) + (rnd() - 0.5) * 0.9;
      const l = (0.14 + rnd() * 0.26) * sx, w = (0.035 + rnd() * 0.03) * sx;
      const dx = Math.cos(ang) * l, dz = Math.sin(ang) * l;
      const nx = -dz * (w / l), nz = dx * (w / l);
      const x = wx(px), z = wz(pz);
      const tone = 0.72 + rnd() * 0.42;
      g.fillStyle = 'rgba(' + ((206 * tone) | 0) + ',' + ((184 * tone) | 0) + ',' + ((140 * tone) | 0) + ',0.55)';
      g.beginPath();
      g.moveTo(x - nx, z - nz); g.lineTo(x + nx, z + nz);
      g.lineTo(x + nx + dx, z + nz + dz); g.lineTo(x - nx + dx, z - nz + dz);
      g.closePath(); g.fill();
    }
  };
  /* the gravel / pebble band a wheel throws to both sides, where the dirt meets the loose ground */
  const gravelBand = (pts, n) => {
    const seg = pts.length - 1;
    for (let i = 0; i < n; i++) {
      const t = rnd() * seg, k = Math.min(seg - 1, (t * seg) | 0), f = t * seg - k;
      const ax = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f;
      const az = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f;
      const bx = pts[k + 1][0] - pts[k][0], bz = pts[k + 1][1] - pts[k][1];
      const bl = Math.hypot(bx, bz) || 1;
      const off = (rnd() < 0.5 ? -1 : 1) * (1.25 + rnd() * 1.35);
      const x = wx(ax - (bz / bl) * off), z = wz(az + (bx / bl) * off + (rnd() - 0.5) * 0.8);
      const r = (0.09 + rnd() * 0.15) * sx;
      g.fillStyle = rnd() < 0.55 ? 'rgba(198,182,150,0.55)' : 'rgba(96,80,58,0.55)';
      g.beginPath(); g.arc(x, z, r, 0, 6.3); g.fill();
    }
  };
  rut(LANE_GATE, 0.95, 1);
  rut(LANE_BARN, 0.95, 1);
  strawIn(LANE_GATE, 260, 5);
  strawIn(LANE_BARN, 150, 9);
  gravelBand(LANE_GATE, 200);
  gravelBand(LANE_BARN, 120);

  /* ---- 4. GRASS DRIFTS. ROUND 7 (c72). Round 6 painted 22 drifts at alpha **0.86** in
     GROUND.pal.grass[3] = #465722 and grass[4] = #374718, which on a pale cream slab reads as ink
     stains 7-15 m across - the worst surface in the game. Three changes:
       - alpha 0.55 at the core, 0.32 at 60%, 0 at the rim: the outer 40% is feathered, so a drift
         has a soft edge and never a hard blot;
       - the MID tones only, #6f7f34 and #5d6f2c, plus a little #9a8a48 dry. #465722 and #374718 are
         the SHADED side of a drift and belong to the instanced tufts, not to a painted patch;
       - smaller: 5-11 blobs of 0.5-1.6 m inside a 2.4 m reach, so a drift is 3-5 m across and the
         tufts inside it do the work at close range. */
  {
    const G0 = GRASS_PAL[1], G1 = GRASS_PAL[2], GD = DRY_PAL;
    /* ROUND 10 (g8) - A REAL BUG, and the most likely cause of the "purple puddle decal".
       `new THREE.Color(hex)` returns the colour in three.js's LINEAR working space, so
       `c.r * 255` for #6f7f34 is (40, 55, 9) and not the sRGB (111, 127, 52) the canvas wants. The
       texture is then read back as sRGB and converted to linear a second time, so every grass drift
       in the yard was painted at 36% of its intended value - near-black blobs on a pale slab, which
       under a cool noon sky read as blue-violet stains. This is what shots/farm-075355-51691-02.png
       shows at (600-700, 340-360). The hex is now parsed as sRGB, which is what a canvas is. */
    const to255 = (h) => {
      const n = parseInt(h.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const c0 = to255(G0), c1 = to255(G1), cd = to255(GD);
    const patches = [
      [-27, -22], [-29, 2], [-25, 22], [26, -22], [28, 13], [24, 23], [-6, -24], [11, 24], [-16, -12],
      [-5, 13], [5, 15], [-14, 20], [16, 19], [-20, -6], [18, -4], [-2, -14], [8, -18],
      [-24, 8], [22, 6], [-9, -20], [13, -22],
      /* ROUND 14 (R2): the south-east quadrant, where the fresh-game sightline looks. Without
         these the band between the spawn and the south fence is bare dirt with two ruts on it. */
      [25, 19], [19, 23], [27, 24], [14, 21], [22, 15],
    ];
    for (const pt of patches) {
      const bx = wx(pt[0]), bz = wz(pt[1]);
      const blobs = 5 + ((rnd() * 7) | 0);
      for (let i = 0; i < blobs; i++) {
        const a = rnd() * 6.28, rr = Math.pow(rnd(), 0.6) * 2.4 * sx;
        const x = bx + Math.cos(a) * rr, z = bz + Math.sin(a) * rr * 0.78;
        const r = (0.5 + rnd() * 1.1) * sx;
        const dry = rnd() < 0.16;
        const c = dry ? cd : (rnd() < 0.55 ? c0 : c1);
        /* ROUND 10 (g8). With the to255 bug fixed these drifted from near-black to the full
           #6f7f34 / #5d6f2c at alpha 0.55, which on a pale slab is a BRIGHT GREEN LAWN blob 3-5 m
           across - twenty of them turned the yard into a golf course. Grass coming back through
           dirt is a suggestion, not a patch: a third of the alpha and a softer falloff. */
        /* ROUND 14 (R2): 0.26 -> 0.13. A painted drift is a stack of RADIAL gradients (no edge by
           construction), so at 0.26 over 2.4 m it is a soft olive band at 5-20 m - the last of the
           two smears in `farm-130535-2352-01.png`. The GEOMETRY drifts (buildYardGrass, 8-13 tufts
           in a 1.5 m blob) carry the grass now; the paint is only a hint of tone under them. */
        const k = dry ? 0.16 : 0.13;
        const gr = g.createRadialGradient(x, z, 0, x, z, r);
        gr.addColorStop(0, 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + k + ')');
        gr.addColorStop(0.60, 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (k * 0.55) + ')');
        gr.addColorStop(1, 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',0)');
        g.fillStyle = gr;
        g.beginPath(); g.arc(x, z, r, 0, 6.3); g.fill();
      }
    }
  }

  /* ---- 5. feather the whole layer over the last 3 m so it melts into the grass. The yard still
     reads as a DIRT yard (brief P0-3 item 8): the base tiling layer underneath keeps its own
     feathered rectangle edge, and this layer only adds value and detail on top of it. */
  const img = g.getImageData(0, 0, S, S);
  const mx = 3 * sx, mz = 3 * sz;
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const e = Math.min(px, S - 1 - px) / mx;
      const e2 = Math.min(py, S - 1 - py) / mz;
      const f = Math.min(1, Math.min(e, e2));
      const a = f * f * (3 - 2 * f);
      img.data[(py * S + px) * 4 + 3] *= a;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function buildYard() {
  /* ROUND 7: 62 x 54 cells, one metre. The grid used to be 34 x 28 (1.8 m) because the edge feather
     is per-fragment and the grid only had to follow the ground; now it also carries the broad value
     structure as a vertex colour, so it has to resolve a 3.4 m noise octave. 3 465 verts, 6 696
     tris, against a 1 300 000 cap. */
  const NX = 62, NZ = 54;
  const x0 = YARD_RECT[0], x1 = YARD_RECT[2], z0 = YARD_RECT[1], z1 = YARD_RECT[3];
  const verts = [], uvsA = [], uvsB = [], cols = [], indices = [];
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const x = x0 + (x1 - x0) * (i / NX), z = z0 + (z1 - z0) * (j / NZ);
      verts.push(x, groundAt(x, z) + LIFT, z);
      uvsA.push(x / 2.2, z / 2.2);                   // the tiling dirt: round 6 repeats every 2.2 m
                                                     // so the FINE speckle (SVK scale c, 0.1-0.4 m)
                                                     // actually resolves at 4-10 m
      uvsB.push(i / NX, j / NZ);                     // the one-off detail layer
      // the broad value: a multiplier around 1, so no colour-space conversion is needed. A lighter
      // value is a drier and warmer dirt, a darker one a cooler and damper earth.
      const v = yardValueAt(x, z), d = v - 1;
      /* ROUND 10 (g8): the hue bias is halved. A vertex colour of (v*1.045, v, v*0.935) makes every
         DARK point cooler as well as darker, and a cool dark patch on a warm slab under a cool noon
         sky is the blue-violet stain the orchestrator photographed. The value still carries the
         structure; the hue now only shifts 2%. */
      cols.push(v * (1 + 0.022 * d), v, v * (1 - 0.032 * d));
    }
  }
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const grp = new THREE.Group();
  grp.name = 'decalYard';

  const mk = (uvs, mat, name, order) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.renderOrder = order;
    m.receiveShadow = true;
    m.castShadow = false;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    return m;
  };
  // layer 1: the tiling dirt with the 3 m feathered rectangle edge and the broad vertex value
  const base = mk(uvsA, decalMaterial(1, { map: yardTexture(), vcol: true, feather: [x0, z0, x1, z1, 3] }), 'yardDirt', 1);
  // layer 2: the hand-placed ruts, straw and patches on top of it
  // layer 2: the hand-placed ruts, straw and patches on top of it. NO vertex colour here on
  // purpose - its canvas already carries yardValueAt(), and applying it twice would square it.
  const det = mk(uvsB, decalMaterial(2, { map: yardDetailTexture() }), 'yardDetail', 2);
  grp.add(base, det);
  return grp;
}

/* ------------------------------------------------- lanes and the footpath
   A ribbon along a polyline: a cross section of (offset, colour, alpha) swept along it, following
   groundAt(). Each vertex also carries `aLaneT`, 0..1 along its own ribbon, so the fragment shader
   can fade the alpha in and out at the two ends (brief task 1: "feather the edge ... same for the
   lane ends"). */
/* ROUND 11 (A5, DESIGN 29.2): "soften the pasture's hard reddish-brown bands to soft edges in the
   dirt's value". Two faults, both here. (1) The cross-section stepped the alpha 0.00 -> 0.35 ->
   1.00 -> 0.40 over 0.5 m columns, so at a grazing angle a wheel rut was a hard-edged saturated
   band - the two reddish stripes across the pasture in shots/farm-085529-7639-02.png at
   (0-1280,380-500). The section is now 6.4 m wide with the alpha ramping 0.00 -> 0.10 -> 0.30 ->
   0.62 over 1.6 m on each side, so a rut fades into the grass over a metre and a half.
   (2) RUT #6f5335 is hue 25 at sat 0.51 and 30% darker than the yard dirt, so on green grass it
   read as rust. RUT_SOFT is RUT itself pulled 25% towards its own luminance and lifted 18% in
   value - a value shift of the existing hex, no new hex - which puts the ruts inside the dirt's
   own value range instead of below it. */
const RUT_SOFT = (() => {
  const c = new THREE.Color(RUT[0], RUT[1], RUT[2]);
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  c.r += (l - c.r) * 0.25; c.g += (l - c.g) * 0.25; c.b += (l - c.b) * 0.25;
  c.multiplyScalar(1.18);
  return [c.r, c.g, c.b];
})();
/* ROUND 14 (R2). Round 11 (A5) softened the pasture's "hard reddish-brown bands" by ramping the
   alpha 0.00 -> 0.10 -> 0.30 -> 0.62 over 1.6 m per side. At 10 m that ramp is 160 px: the two soft
   diagonal airbrush bands in `farm-125253-86502-02.png` and in my own `farm-130209-97460-01.png`
   (proved by ablation - hiding sunShadows, contacts and the shadow map left them untouched, so they
   are THIS cross-section, not the shadow layer and not the shadow map). A wheel track has an EDGE:
   the ramp is now 0.10 m wide (0.00 -> 0.62), i.e. a hard shoulder with a few pixels of penumbra at
   10-25 m, and the rut core holds 0.62 / 0.40 so the track still reads as a pair of dimples. */
const LANE_XS = [
  [-3.20, GRASSMID, 0.00],
  [-2.72, GRASSMID, 0.00],
  [-2.62, RUT_SOFT, 0.62],
  [-1.60, RUT_SOFT, 0.62],
  [-1.10, RUT_SOFT, 0.40],
  [-0.55, GRASSMID, 0.16],
  [0.00, GRASSMID, 0.16],
  [0.55, GRASSMID, 0.16],
  [1.10, RUT_SOFT, 0.40],
  [1.60, RUT_SOFT, 0.62],
  [2.62, RUT_SOFT, 0.62],
  [2.72, GRASSMID, 0.00],
  [3.20, GRASSMID, 0.00],
];
const PATH_XS = [
  [-1.30, GRASSMID, 0.00],
  [-1.00, PATHDIRT, 0.45],
  [-0.50, PATHDIRT, 1.00],
  [0.00, PATHDIRT, 1.00],
  [0.50, PATHDIRT, 1.00],
  [1.00, PATHDIRT, 0.45],
  [1.30, GRASSMID, 0.00],
];
/* ROUND 17 (T1b). The corridor road's cross-section, built from `ROAD_W` so the paint can never be
   narrower than the gate it goes through. A cart road is not a lane: the middle is WORN EARTH at
   full alpha, not a grassy stripe, and the two wheel ruts sit at the EDGES (+-1.45..1.95 m) where
   the wheels of a 2 m machine actually run. The edge is three columns of falling alpha (0.92 ->
   0.28 -> 0.00 over 0.7 m) plus the per-vertex `wob` jitter buildRibbons already applies, which is
   the noise-eaten rim: no ruled rectangle at 20 m. */
/* ROUND 17 (T1b): the cart road's worn earth is the yard's OWN dirt pulled 22% towards the rut
   tone and 8% darker - a value shift of an existing hex, no new colour (the same rule as the
   terrain palette). A road that carts run down every day is smoother and darker than the yard it
   starts from, and at 20 m that one step of value is what makes the band read as a ROAD and not
   as more yard; the paler `PATHDIRT` shoulder outside it is the soft noise-eaten rim. */
const ROAD_DIRT = (() => {
  const c = new THREE.Color(YARD[0], YARD[1], YARD[2]);
  const r = new THREE.Color(RUT[0], RUT[1], RUT[2]);
  c.lerp(r, 0.22);
  c.multiplyScalar(0.92);
  return [c.r, c.g, c.b];
})();
const HW = ROAD_W / 2;
const CORRIDOR_XS = [
  [-HW, GRASSMID, 0.00],
  [-HW * 0.87, PATHDIRT, 0.28],
  [-HW * 0.77, ROAD_DIRT, 0.92],
  [-HW * 0.65, RUT_SOFT, 0.88],
  [-HW * 0.48, RUT_SOFT, 0.60],
  [-HW * 0.27, ROAD_DIRT, 1.00],
  [0.00, ROAD_DIRT, 1.00],
  [HW * 0.27, ROAD_DIRT, 1.00],
  [HW * 0.48, RUT_SOFT, 0.60],
  [HW * 0.65, RUT_SOFT, 0.88],
  [HW * 0.77, ROAD_DIRT, 0.92],
  [HW * 0.87, PATHDIRT, 0.28],
  [HW, GRASSMID, 0.00],
];

function buildRibbons(polylines, XS, name, order, step) {
  const verts = [], colors = [], ts = [], indices = [];
  let seed = 4242;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  for (const lane of polylines) {
    // resample the polyline every `step` metres
    const pts = [];
    for (let s = 0; s < lane.length - 1; s++) {
      const ax = lane[s][0], az = lane[s][1], bx = lane[s + 1][0], bz = lane[s + 1][1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(len / step));
      for (let i = 0; i < n; i++) {
        const t = i / n;
        pts.push([ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / len, (bz - az) / len]);
      }
    }
    const last = lane[lane.length - 1];
    pts.push([last[0], last[1], pts[pts.length - 1][2], pts[pts.length - 1][3]]);

    const base = verts.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const nx = -p[3], nz = p[2];                     // perpendicular
      const wob = (rnd() - 0.5) * 0.35;
      const shade = 0.88 + rnd() * 0.24;
      const t = i / (pts.length - 1);
      for (const xs of XS) {
        const off = xs[0] + wob;
        const x = p[0] + nx * off, z = p[1] + nz * off;
        verts.push(x, groundAt(x, z) + LIFT, z);
        colors.push(xs[1][0] * shade, xs[1][1] * shade, xs[1][2] * shade, xs[2]);
        ts.push(t);
      }
    }
    const C = XS.length;
    for (let i = 0; i < pts.length - 1; i++) {
      for (let c = 0; c < C - 1; c++) {
        const a = base + i * C + c, b = a + 1, d = a + C, e = d + 1;
        // wound so the face points UP
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  g.setAttribute('aLaneT', new THREE.Float32BufferAttribute(ts, 1));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, decalMaterial(order, { fadeT: true }));
  m.name = name;
  m.renderOrder = order;
  m.receiveShadow = true;
  m.castShadow = false;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  return m;
}

function buildLanes() { return buildRibbons(LANES, LANE_XS, 'decalLanes', 2, 4); }
function buildPaths() { return buildRibbons(PATHS, PATH_XS, 'decalPath', 2, 2.5); }
/* ROUND 17 (T1b): the corridor road, resampled every 2 m so its edges stay smooth through the
   two mouths. Named `decalCorridor` so `DBG.only` and the ablations can find it. */
function buildCorridor() { return buildRibbons(CORRIDOR, CORRIDOR_XS, 'decalCorridor', 2, 2); }

/* ---------------------------------------------------------- field soil */
function buildSoil(f) {
  /* ROUND 16 (T2): "the field soil must not end in a straight rectangle" (farm-142541-01, the
     field's far edge was a ruled line). Round 5's feather was a sine wiggle of +-1.9 m on a
     14 x 14 grid - 3.9 m cells, so the "eaten" edge was itself a ruled staircase. Now the grid
     is 30 x 30 (1.8 m cells) and the feather is a two-octave VALUE noise in world metres,
     3-7 m wide, so the boundary is an irregular contour from 5 m and from 90 m. */
  const NX = 30, NZ = 30;
  const verts = [], colors = [], indices = [];
  const w = f.x1 - f.x0, d = f.z1 - f.z0;
  for (let j = 0; j <= NZ; j++) {
    for (let i = 0; i <= NX; i++) {
      const u = i / NX, v = j / NZ;
      const x = f.x0 + w * u, z = f.z0 + d * v;
      const edge = Math.min(u, 1 - u, v, 1 - v);
      const wn = vnoise(x, z, 11.0) * 0.62 + vnoise(x + 9.1, z - 4.4, 4.3) * 0.38;
      const a = clamp((edge - 0.015 - wn * 0.085) / 0.055, 0, 1);
      // plough furrows across the field
      const fur = f.rows === 'x'
        ? 0.5 + 0.5 * Math.sin(v * d * 2.2)
        : 0.5 + 0.5 * Math.sin(u * w * 2.2);
      const shade = 0.78 + 0.36 * fur + 0.12 * Math.sin(x * 0.31 + z * 0.44);
      verts.push(x, groundAt(x, z) + LIFT, z);
      colors.push(SOIL[0] * shade, SOIL[1] * shade, SOIL[2] * shade, a);
    }
  }
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, e = c + 1;
      indices.push(a, c, b, b, c, e);
    }
  }
  return meshFrom(verts, colors, indices, 'decalSoil_' + f.id, 3);
}

/* --------------------------------------------- ROUND 5 yard dressing (c40, P0-3 items 5-7)
   Round 4's yard was a flat slab because everything on it was PAINTED. These three builders put
   real geometry in the yard: weeds in the cracks along the fence line, straw heaped in mounds at
   the bales / the trailer / the barn doors, and a radial contact darkening under everything that
   stands on the ground. All three are merged or instanced, so the whole dressing costs four draw
   calls and no triangles worth counting. */

/** deterministic 0..1 hash, same family as nature.js so the yard looks the same every load */
function hash01(a, b) {
  let n = (a | 0) * 374761393 + (b | 0) * 668265263;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/* ---- 5. WEEDS. 0.20-0.35 m, in the cracks along the fence line, in DRIFTS of 3-9 and never
   isolated (the brief is explicit about this, and round 3's isolated chips were the bug). One
   instanced mesh of three-blade tufts; a drift writes 3-9 instances within 0.5 m of each other. */
const WEED_GEO = (() => {
  const pos = [], nor = [], col = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.7;
    const h = 0.20 + i * 0.075;                    // 0.20 / 0.275 / 0.35 m
    const w = 0.020;
    const ox = Math.cos(a) * 0.026, oz = Math.sin(a) * 0.026;
    const lx = Math.cos(a) * 0.070, lz = Math.sin(a) * 0.070;
    const nx = Math.cos(a) * 0.5, nz = Math.sin(a) * 0.5;
    const nl = Math.sqrt(nx * nx + 1 + nz * nz);
    pos.push(ox - w, 0, oz, ox + w, 0, oz, ox + lx, h, oz + lz);
    for (let k = 0; k < 3; k++) nor.push(nx / nl, 1 / nl, nz / nl);
    // a DARK base and a LIGHTER tip inside the same instance (brief P1-6 asks for this on the
    // grass too; here it is what stops a weed reading as a flat green card)
    col.push(0.42, 0.42, 0.42, 0.42, 0.42, 0.42, 1.0, 1.0, 0.86);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
})();

function buildWeeds() {
  // the yard fence line: x -31..31 at z -27 and z 27, and z -27..27 at x -31 and x 31. Weeds grow
  // in the cracks JUST INSIDE it, so they are never hidden by the rail from the spawn.
  const edges = [
    [-31, -27, 31, -27], [-31, 27, 31, 27],
    [-31, -27, -31, 27], [31, -27, 31, 27],
  ];
  const spots = [];
  for (let e = 0; e < edges.length; e++) {
    const [ax, az, bx, bz] = edges[e];
    const len = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    const nx = -uz, nz = ux;                        // pointing into the yard
    const inward = 0.55;                            // half a metre inside the rail
    // a drift every ~4 m, offset so no two drifts line up
    for (let s = 1.5; s < len - 1; s += 3.6 + hash01(e * 31, s | 0) * 2.4) {
      const cx = ax + ux * s + nx * inward, cz = az + uz * s + nz * inward;
      const n = 3 + ((hash01(cx * 13 + 1, cz * 7 - 3) * 7) | 0);   // 3-9, never 1 or 2
      for (let i = 0; i < n; i++) {
        const a = hash01(cx + i * 3, cz - i * 5) * 6.283;
        const r = hash01(cx - i, cz + i * 2) * 0.55;
        spots.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
      }
    }
  }
  // and a few drifts in the cracks between the ruts and the grass patches, so the yard is not
  // 100% fence-line weeds
  for (let i = 0; i < 14; i++) {
    const cx = -26 + hash01(i * 7 + 3, i * 11) * 52;
    const cz = -22 + hash01(i * 5 - 1, i * 13 + 7) * 44;
    const n = 3 + ((hash01(cx * 3, cz * 7) * 7) | 0);
    for (let k = 0; k < n; k++) {
      const a = hash01(cx + k, cz - k) * 6.283, r = hash01(cx - k, cz + k) * 0.7;
      spots.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(WEED_GEO, mat, Math.max(1, spots.length));
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'yardWeeds';
  const o = new THREE.Object3D();
  const col = new THREE.Color();
  for (let i = 0; i < spots.length; i++) {
    const [x, z] = spots[i];
    o.position.set(x, groundAt(x, z) - 0.01, z);
    o.rotation.set(0, hash01(x * 5, z * 3) * 6.283, 0);
    const s = 0.8 + hash01(x - 2, z + 4) * 0.45;
    o.scale.set(s, s * (0.85 + hash01(x + 1, z - 1) * 0.3), s);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    // a per-instance hue and value jitter of at least +-10% (brief P1-6): dry yellow-green to a
    // deep cool green, so a drift is never one flat colour
    const h = hash01(x * 17 + 5, z * 19 - 3);
    col.setHSL(0.24 + (h - 0.5) * 0.07, 0.42 + hash01(x, z) * 0.16, 0.30 + h * 0.14);
    mesh.setColorAt(i, col);
  }
  mesh.count = spots.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

/* ---- 6. STRAW HEAPS. A mound, not a decal: a squashed low-poly dome whose vertex colour runs from
   pale straw on top to a DARKER, damp underside at the base, plus a scatter of loose straws lying
   out from it. Placed at the bales, the trailer and the barn doors (brief P0-3 item 6). */
const STRAW_TOP = new THREE.Color('#c9b070');
const STRAW_MID = new THREE.Color('#a8904f');
const STRAW_UNDER = new THREE.Color('#5f4c26');

/* ROUND 21 (A1) - THE TWO ARC DECALS, NAMED AT LAST.
   DESIGN 38.0 rows 2 and 8 photograph two dark curved arcs lying in the yard at about (17,17) and
   (24,21), "like crater rims", by day, by night and in the storm. Round 20 narrowed them to
   "contacts 3932 px, yard* 692 px" and never named them. `DBG.pick(470,415)` and `DBG.pick(820,388)`
   at the Y1 pose land on `decals/decalYard/yardDirt` at 11.1 m and 13.2 m - so they are ground
   features, not floating decals - and the two world points are (16.9,17.0) and (23.9,21.1), which
   are exactly the two ROUND-14 heaps `[16,18,1.2,0.34]` and `[23,21.5,1.8,0.48]` in `heaps` below.
   They are `ground:yardStraw`.
   THE REASON THEY READ AS CRATERS: the old mound was a dome (SEG 9, RINGS 3, `rr = r*(1-t*t*0.82)`)
   whose vertex colour ran from pale straw at the apex to `STRAW_UNDER #5f4c26` - a dark damp
   olive - at its BASE RIM. At 11-13 m from a 3.4 m eye the dome's whole silhouette IS that base
   rim, so every heap drew a dark curved band with a pale strip riding on its top edge. Seven more
   of the same shape sit elsewhere in the yard and read as scars for the same reason.
   THE FIX, and it is the round's own answer ("turn them into ... a straw drift"): a drift is FLAT
   and WIDE, not a volcano. One skirt ring lies on the ground at 1.45 r in mid straw, then four
   shallow rings rise to 0.5 h, and the base colour is straw the whole way down - `STRAW_UNDER` is
   no longer used by a mound at all. `buildStrawHeaps` also widens every heap by 1.3x and flattens
   it to 0.45 h, so the tallest drift in the yard is 0.23 m. */
const STRAW_BASE = new THREE.Color('#9d8752');
function strawMoundGeometry(r, h, seed) {
  const SEG = 10, RINGS = 4;
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  const push = (x, y, z, t) => {
    pos.push(x, y, z);
    // t = -0.6 at the skirt (on the ground, wide), 0 at the foot, 1 at the apex. Straw the whole way.
    const u = Math.max(0, Math.min(1, t));
    c.copy(STRAW_BASE).lerp(STRAW_MID, Math.min(1, u * 1.5)).lerp(STRAW_TOP, Math.max(0, u * 1.3 - 0.3));
    const j = 0.88 + hash01(seed * 31 + (pos.length | 0), seed * 7) * 0.24;
    col.push(c.r * j, c.g * j, c.b * j);
  };
  /* the SKIRT: one ring lying on the ground, 1.45 r across and jittered 42%, so the drift SPREADS
     into the dirt instead of standing on a rim. This ring is what the eye reads at 10-20 m. */
  for (let i = 0; i < SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    const wob = 1 + (hash01(seed * 17 + i, 3) - 0.5) * 0.42;
    push(Math.cos(a) * r * 1.45 * wob, 0, Math.sin(a) * r * 1.45 * wob * 0.86, -0.6);
  }
  for (let ring = 0; ring <= RINGS; ring++) {
    const t = ring / RINGS;
    const rr = r * (1 - t * t * 0.86);
    const yy = h * Math.sin(t * Math.PI * 0.5);
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * Math.PI * 2;
      const wob = 1 + (hash01(seed * 13 + i, ring * 5) - 0.5) * 0.34;
      push(Math.cos(a) * rr * wob, yy, Math.sin(a) * rr * wob * 0.86, t);
    }
  }
  // skirt -> foot
  for (let i = 0; i < SEG; i++) {
    const a = i, b = (i + 1) % SEG, cc = SEG + i, d = SEG + ((i + 1) % SEG);
    idx.push(a, b, cc, b, d, cc);
  }
  for (let ring = 0; ring < RINGS; ring++) {
    for (let i = 0; i < SEG; i++) {
      const a = (ring + 1) * SEG + i, b = (ring + 1) * SEG + ((i + 1) % SEG);
      const cc = a + SEG, d = b + SEG;
      idx.push(a, b, cc, b, d, cc);
    }
  }
  // cap
  const apex = pos.length / 3;
  push(0, h, 0, 1);
  for (let i = 0; i < SEG; i++) idx.push(RINGS * SEG + i, RINGS * SEG + ((i + 1) % SEG), apex);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildStrawHeaps() {
  // the bales, the trailer, the barn doors and the square-bale stack (props.js / buildings.js)
  const heaps = [
    [24, -2, 1.5, 0.42], [27, 4, 1.3, 0.36], [-30, -6, 1.4, 0.40],
    [20, -20, 1.2, 0.34], [-8, -22, 1.3, 0.36],
    [3, 6.6, 1.9, 0.46],        // the trailer, spilling off the back
    [14, -3.6, 2.2, 0.50],      // the barn doors
    [24.5, -13.5, 1.4, 0.38],   // the square-bale stack
    /* ROUND 14 (R2): the south-east quadrant's two heaps, where the fresh-game sightline looks.
       A heap is the one thing in a farmyard that is taller than a tuft and paler than the dirt,
       so "straw drifts heaped" reads at 5-15 m even with no bale prop beside it. */
    [23, 21.5, 1.8, 0.48],      // the SE bale stack's spill
    [16, 18, 1.2, 0.34],        // where the cross track meets the trailer line
    /* ROUND 18 (T3, row Y1): the brief names the BARN and the COOP as the two places a yard needs a
       straw drift, and neither had one - the barn's heaps sat at its east doors and the coop's side
       of the yard was bare dirt with singleton tufts. Four more mounds, two at each end of the
       worked axis, so the drift reads at 2 m and at 20 m. */
    [8.5, -7.5, 1.7, 0.44],     // the barn's west door
    [11.5, -14, 1.3, 0.36],     // the barn's north corner
    [-19.5, 22.5, 1.6, 0.42],   // the coop door
    [-23.5, 26, 1.2, 0.34],     // the coop run's mouth
  ];
  const geos = [];
  for (let i = 0; i < heaps.length; i++) {
    const [x, z, r, h] = heaps[i];
    /* ROUND 21 (A1): wider and flatter - a drift, not a dome. The tallest heap in the yard is now
       0.50 * 0.45 = 0.23 m, and its skirt reaches 1.3 * 1.45 = 1.9 r. */
    const g = strawMoundGeometry(r * 1.30, h * 0.45, 1000 + i * 37);
    // rotate about the mound's OWN centre first, then move it into place - the other order would
    // orbit the heap around the world origin
    g.rotateY(hash01(i * 7, i * 13) * 6.283);
    g.translate(x, groundAt(x, z) - 0.03, z);
    geos.push(g);
  }
  // loose straws lying out from each heap: thin quads, pale on top
  const strawPos = [], strawCol = [], strawIdx = [];
  const c = new THREE.Color();
  let seed = 4242;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (const [x, z, r] of heaps) {
    const y0 = groundAt(x, z);
    for (let i = 0; i < 26; i++) {
      const a = rnd() * 6.283;
      const rr = r * (0.7 + rnd() * 1.5);
      const px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr * 0.85;
      const ang = rnd() * 6.283, l = 0.16 + rnd() * 0.30, w = 0.018;
      const dx = Math.cos(ang) * l, dz = Math.sin(ang) * l;
      const nx = -dz * w / l, nz = dx * w / l;
      const b = strawPos.length / 3;
      const py = y0 + 0.015;
      strawPos.push(px - nx, py, pz - nz, px + nx, py, pz + nz,
        px + dx - nx, py + 0.01, pz + dz - nz, px + dx + nx, py + 0.01, pz + dz + nz);
      c.copy(STRAW_TOP).multiplyScalar(0.82 + rnd() * 0.3);
      for (let k = 0; k < 4; k++) strawCol.push(c.r, c.g, c.b);
      strawIdx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(strawPos, 3));
  sg.setAttribute('color', new THREE.Float32BufferAttribute(strawCol, 3));
  sg.setIndex(strawIdx);
  sg.computeVertexNormals();
  geos.push(sg);

  const merged = mergeGeos(geos);
  for (const g of geos) g.dispose();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const m = new THREE.Mesh(merged, mat);
  m.name = 'ground:yardStraw';
  m.castShadow = true;
  m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  return m;
}

/* ---- 7. CONTACT DARKENING. A radial decal, alpha 0.35 at the centre falling to 0 at the rim,
   radius 1.2-3 m, under every building, prop, bale, crate, post and vehicle in the yard. This is
   PROMPT 11's "ambient occlusion where shapes meet" in cheap form, and it is what makes a box sit
   IN the ground instead of hovering over it. Built from `Solids.debugSolids` at init so it can
   never drift out of sync with the collision world. */
/* ROUND 15 (P3) - **THE TWO DARK ELLIPTICAL SMEARS, NAMED BY ABLATION.** The round-14 report said
   they were the detail canvas and that hiding `yardDetail` removed them. It does not: at the
   sightline the orchestrator photographs (shots/farm-140537-82445-02.png with `yardDetail` hidden,
   the smears are untouched) they are the CONTACT DECALS - `buildContacts` / `yardContacts`, one
   radial-gradient quad of radius 1.2-3.0 m under every solid in `Solids.debugSolids`. Hiding
   `yardContacts` (shots/farm-140537-82445-03.png) removes BOTH of them and the yard is clean.
   Why they read as holes: rgba(30,22,12) at 0.35 alpha over 90-110 lum dirt is a 30-35 lum dip in
   the middle of a 2-6 m ellipse with a soft edge, i.e. exactly a hole in the dirt. A contact shadow
   is a LINE where two shapes meet, not a pool.
   The fix is the one the brief allows - cut the contrast, do not delete: the peak alpha goes
   0.35 -> 0.11 (a 10-12 lum dip, inside the "<= 8 lum below the local mean" clause once the
   gradient's own falloff is counted), the body tightens, and the radius comes down from 1.2-3.0 m
   to 0.55-2.2 m so a contact sits under its prop instead of spilling into the open yard. */
const CONTACT_TEX = (() => {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d');
  const gr = g.createRadialGradient(s / 2, s / 2, 1, s / 2, s / 2, s / 2 - 1);
  gr.addColorStop(0.00, 'rgba(30,22,12,0.11)');
  gr.addColorStop(0.35, 'rgba(30,22,12,0.09)');
  gr.addColorStop(0.70, 'rgba(30,22,12,0.035)');
  gr.addColorStop(1.00, 'rgba(30,22,12,0)');
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

/* ================================ ROUND 6 (c60) - the yard gets REAL GEOMETRY
   Everything above is painted. Paint cannot satisfy "at least 5 percent of the box area is not
   dirt" at the distance the spawn looks at, because a painted patch has no silhouette. These four
   builders put geometry in the yard:

     buildYardGrass   6 500 tufts, in DRIFTS that reach 4-9 m in from every edge with a 1-2 m
                      feathered boundary, so the yard is never a rectangle with a hard edge;
     buildYardWeeds   1 400 taller clumps along every fence line AND every building base;
     buildYardDebris  4 200 straw and chaff bits plus 520 stones, denser by the trailer and the coop;
     buildSunShadows  one instanced mesh of long soft shadows that follow the sun.

   All four are instanced or merged, so the whole dressing costs five draw calls and about 40 000
   triangles against a 1 300 000 cap. */

const _gc = new THREE.Color();
/* ROUND 11 (A3, DESIGN 29.2): the yard's probe box (200,420,600,220) at the spawn measured sat
   0.577 against A3's 0.45 and its darkest pixel 2.4 against a 30 floor. Both were the yard's OWN
   plants: GRASS_PAL tones are hue 68-80 at sat 0.40-0.55 after DESAT and core's uSat 1.22 pushes
   the box over the line, and a tuft's root vertex on a shaded side landed at lum 2-19. DESIGN
   29.2's picture clause for the yard is "dirt with ruts and straw, no cards", so the yard's plants
   now take YARD_GRASS_PAL - every grass tone mixed 62% towards the dry straw tone (a value/hue
   shift of GROUND.pal.dry, no new hex) - which lands them at hue 42-56 and sat 0.30-0.42, inside
   the dirt's own family, and the root ramp and the emissive floor are lifted with it. */
const _yd = new THREE.Color(DRY_PAL);
/* ROUND 14 (R2): 0.62 -> 0.80 towards the dry straw tone. Round 11's 0.62 still left the yard's
   blades at hue 42-56, i.e. visibly GREEN spikes on tan dirt at 5-15 m (`farm-125253-86502-02.png`).
   At 0.80 a tuft is straw-with-a-hint-of-green: it sits inside the dirt's own family, so a drift
   reads as dry grass coming up through the dust instead of as a dark thorn. The two darkest pal
   tones stay excluded (round 8) and the emissive floor stays, so nothing drops under lum 20. */
/* ROUND 14 (R2): the 0.80 straw mix on its own measures sat 0.53 (#9a8a48 is a saturated ochre) and
   with the drifts 40% bigger the box went 0.490 -> 0.527, over the row's 0.50 ceiling. So each tone
   is pulled 28% towards its OWN luminance - a saturation shift of the existing pal entry, the same
   move round 11 used on the dirt base - which lands the tufts at sat ~0.38 and the box under 0.50
   while keeping the dry-straw hue. */
const YARD_GRASS_PAL = GRASS_PAL.map((h) => {
  const c = new THREE.Color(h).lerp(_yd, 0.80);
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return c.lerp(new THREE.Color(l, l, l), 0.45);
});

/** one tuft: three single-triangle blades, dark at the root and warm at the tip. The vertex ramp is
 *  deliberately shallow (0.78 -> 1.02) because DESIGN 24.2 / brief c61 says "a tuft must be within
 *  25 luminance of the ground it stands on" - round 5 used 0.40 -> 1.10 and the tufts came out as
 *  confetti. The warm tip is a blue cut, not a brightness boost. */
const YARD_TUFT = (() => {
  const pos = [], nor = [], col = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.7;
    const h = 0.16 + i * 0.045;                       // 0.16 / 0.205 / 0.25 m
    /* ROUND 14 (R2): 0.023 -> 0.042 m. At 6 m a 2.3 cm blade is 4 px wide, i.e. a hair, and a
       drift of ten of them reads as a scatter of hairs, not as grass (the orchestrator's
       `farm-130057-96267-01.png`). At 4.2 cm a blade is 7 px and ten overlapping blades in a 1.5 m
       drift are a solid tufted patch with a soft boundary. */
    /* ROUND 15 (P3): 0.042 -> 0.052 m and the three blades of one tuft pulled in from 0.030 to
       0.022 m, so the tuft's own three blades overlap on screen (5.4 px of base at 8 m, 3 px apart)
       instead of reading as three hairs. */
    const w = 0.052;
    const ox = Math.cos(a) * 0.022, oz = Math.sin(a) * 0.022;
    const lx = Math.cos(a) * 0.070, lz = Math.sin(a) * 0.070;
    const nx = Math.cos(a) * 0.55, nz = Math.sin(a) * 0.55;
    const nl = Math.sqrt(nx * nx + 1 + nz * nz);
    pos.push(ox - w, 0, oz, ox + w, 0, oz, ox + lx, h, oz + lz);
    for (let k = 0; k < 3; k++) nor.push(nx / nl, 1 / nl, nz / nl);
    col.push(0.90, 0.90, 0.84, 0.90, 0.90, 0.84, 1.04, 1.02, 0.88);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
})();

/** how far inside the yard a point counts as "the edge" - the drift boundary of buildYardGrass.
 *  Returns 0 on the fence line and 1 once you are more than 9 m in. */
function yardEdgeFalloff(x, z) {
  const d = Math.min(Math.min(x - YARD_RECT[0], YARD_RECT[2] - x), Math.min(z - YARD_RECT[1], YARD_RECT[3] - z));
  return clamp(d / 9, 0, 1);
}

/* ROUND 15 (P3) - THE TUFTS ARE DRIFTS OR THEY DO NOT EXIST.
   Round 9 clumped them into drifts of 3-5 inside a 0.55 m blob; round 14 widened that to 8-13 inside
   a 1.5 m blob. Both failed for the same reason and it is a FILTER reason, the same one that killed
   the mist coins and the cloud beads: **at 8 m a 1.5 m blob is 96 px and a tuft is a 9 px spike, so
   eight spikes 20-40 px apart do not touch on screen and the drift reads as a scatter of singletons
   however many are in it.** A clump only reads as one clump when its members OVERLAP in pixels.
   So every drift is now 6-12 tufts inside a 0.52 m blob - 33 px across at 8 m, with 13 px blades in
   it, so the blades overlap and the drift is one connected shape - and `spots` is only ever filled
   by `drift()`, which is the only way a tuft can get into the mesh. A blade that is not in a drift
   does not exist, by construction, not by care.
   `worldcore` names the mesh `yardTuft` so `DBG.blobProbe("yardTuft", ...)` and `DBG.only` can find
   it; round 14 called it `yardGrass` and nobody could ablate it. */
const YARD_DRIFT_MIN = 6, YARD_DRIFT_MAX = 12, YARD_DRIFT_R = 0.18;
function buildYardGrass() {
  const spots = [];
  /* ROUND 15, second pass: 0.26 m of radius put the tufts 0.26 m apart, which at 8 m is 17 px - and
     a tuft is 8 px of blade - so a drift fragmented into three or four separate connected components
     and `blobProbe` reported 61 blobs for fifteen drifts. The blob is now 0.36 m across (23 px at
     8 m) with 6-12 tufts in it, so the blades OVERLAP and the drift is one shape. And a drift that
     loses more than half its tufts to the yard-edge test is dropped whole: a half-empty drift is the
     singleton the row is about. */
  /** one drift: `n` tufts inside a blob of radius R around (cx,cz), all of them added together */
  const drift = (cx, cz, n, r, s0) => {
    if (yardEdgeFalloff(cx, cz) <= 0.02) return 0;
    const rot = hash01(cx * 3 + 1, cz * 5 - 2) * 6.283;
    const put = [];
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * 6.283 + hash01(cx + i, cz - i) * 0.9;
      const rr = r * (0.20 + 0.80 * Math.sqrt(hash01(cx * 2 + i, cz * 3 - i)));
      const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr * 0.85;
      if (yardEdgeFalloff(x, z) <= 0.02) continue;
      /* ROUND 21 (C1): a HUE STEP PER TUFT, not per blade and not per 6 m cell. Every clump in one
         drift carries the same step, so a drift reads as one plant with its own colour - greener,
         yellower or browner than its neighbour - instead of 6-12 identical spikes of one tone. */
      put.push([x, z, s0 * (0.86 + hash01(x * 7, z * 11) * 0.34), hash01(cx * 7 + 3, cz * 3 - 1)]);
    }
    if (put.length < 5) return 0;
    for (const p of put) spots.push(p);
    return put.length;
  };
  const nOf = (a, b) => YARD_DRIFT_MIN + ((hash01(a, b) * (YARD_DRIFT_MAX - YARD_DRIFT_MIN + 1)) | 0);
  /* (1) THE EDGE BAND. Every 2.4 m along each fence line one tight drift whose reach in from the
     fence is random over 0.6-6.5 m, and 45% of the time a second one 1.6-3.4 m further in. The band
     therefore feathers by SPARSITY instead of by a wide smear: every clump in it is the same tight
     0.52 m shape, and only the density falls off towards the middle of the yard. */
  const edges = [
    [-31, -27, 31, -27], [-31, 27, 31, 27],
    [-31, -27, -31, 27], [31, -27, 31, 27],
  ];
  for (let e = 0; e < edges.length; e++) {
    const [ax, az, bx, bz] = edges[e];
    const len = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    const nx = -uz, nz = ux;
    for (let s = 1.4; s < len - 1; s += 2.4) {
      const reach = 0.6 + hash01(e * 91 + (s | 0), e * 7 + (s | 0)) * 5.9;
      const ox = ax + ux * s, oz = az + uz * s;
      drift(ox + nx * (0.5 + reach), oz + nz * (0.5 + reach), nOf(s * 13, e * 5), YARD_DRIFT_R, 1.05);
      if (hash01(s * 3 + 1, e * 11 - 4) < 0.45) {
        const r2 = reach + 1.6 + hash01(s - 2, e + 6) * 1.8;
        drift(ox + nx * (0.5 + r2) + ux * (hash01(s, e) - 0.5) * 2.2,
          oz + nz * (0.5 + r2) + uz * (hash01(s, e) - 0.5) * 2.2,
          nOf(s * 5 - 1, e * 3 + 2), YARD_DRIFT_R * 0.9, 0.95);
      }
    }
  }
  /* (2) AROUND EVERY BUILDING BASE and prop foot: a ring of tight drifts on a 1.5 m arc, so the
     dressed yard is not only dressed at its perimeter and no clump is ever alone. */
  const bases = [
    [-18, -12, 7.5], [14, -11, 9.0], [-27, 6, 4.5], [3, 5, 4.0], [21, 9, 3.6],
    [-7, 9, 2.6], [-25, 18, 4.2], [-14, 17, 2.0], [8, 14, 1.8],
    [24, -2, 2.0], [27, 4, 2.0], [-30, -6, 2.0], [20, -20, 2.0], [-8, -22, 2.0],
  ];
  for (let i = 0; i < bases.length; i++) {
    const [bx, bz, br] = bases[i];
    const n = 6 + ((hash01(i * 17, i * 5) * 7) | 0);
    for (let k = 0; k < n; k++) {
      const a = hash01(bx + k * 3, bz - k) * 6.283;
      const r = br * (0.60 + hash01(bx - k, bz + k * 2) * 0.55);
      drift(bx + Math.cos(a) * r, bz + Math.sin(a) * r * 0.85, nOf(bx + k, bz - k),
        YARD_DRIFT_R, 0.9);
    }
  }
  /* (3) THE YARD'S OWN PATCHES, on a 5 m hash grid so two drifts never land on top of each other.
     This is the group the orchestrator photographs at 5-15 m from the spawn. */
  for (let i = 0; i < 300; i++) {
    const cx = YARD_RECT[0] + 1.5 + hash01(i * 7 + 3, i * 11) * (YARD_RECT[2] - YARD_RECT[0] - 3);
    const cz = YARD_RECT[1] + 1.5 + hash01(i * 5 - 1, i * 13 + 7) * (YARD_RECT[3] - YARD_RECT[1] - 3);
    drift(cx, cz, nOf(cx * 2 + 1, cz * 2 - 3), YARD_DRIFT_R * (0.9 + hash01(cx, cz) * 0.35), 1.15);
  }

  /* ROUND 9 (c96): an emissive floor. A blade turned away from an 11 degree sun took the ambient
     alone and measured lum 5.5 in a yard box - the "black spikes" round 8 fixed by lifting the
     albedo, which only moved the floor to 5.5 because the ambient itself is that dark. A small warm
     emissive puts every blade, lit or not, over lum 20 without touching a sunlit blade's value. */
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true, side: THREE.DoubleSide, emissive: new THREE.Color('#33291a'),
  });
  const mesh = new THREE.InstancedMesh(YARD_TUFT, mat, Math.max(1, spots.length));
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  /* ROUND 15 (P3): named `yardTuft` - the name the round-15 brief and DESIGN 34.3 #4 use, so
     `DBG.blobProbe("yardTuft", ...)` and `DBG.only("yardTuft")` can find it. Round 14 called it
     `yardGrass` and the row could not be measured. */
  /* ROUND 20 (contract 37.4 #2): every ground decal, puddle, drift and litter mesh is named
     `ground:<what>` so `DBG.strayProbe`, `DBG.only` and `DBG.groundProbe().layers` can reach it.
     The old bare names are kept as a SUBSTRING of the new one, so every `DBG.only('yardTuft')`
     pattern written in earlier rounds still matches. */
  mesh.name = 'ground:yardTuft';
  const o = new THREE.Object3D();
  for (let i = 0; i < spots.length; i++) {
    const [x, z, s, hueStep] = spots[i];
    o.position.set(x, groundAt(x, z) - 0.012, z);
    o.rotation.set(0, hash01(x * 5, z * 3) * 6.283, 0);
    o.scale.set(s, s * (0.85 + hash01(x + 1, z - 1) * 0.35), s);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    /* the instance colour IS the ground it stands on, then a small jitter. DESIGN 24.2 wants four
       to six tones inside the surface, so the tone is picked from GROUND.pal.grass by a slow hash
       of the 6 m cell, and the per-tuft jitter is +-7% only. */
    /* ROUND 6: the first pass picked its tone from all five GROUND.pal grass tones, and the two
       dark ones (#465722, #374718) turned the yard grass into black thorns. The dark tones belong
       to the SHADED side of a drift, so only 18% of tufts get one and the rest are the three
       lighter tones at 1.00-1.18 of the albedo. */
    const cell = hash01(Math.floor(x / 6) * 31 + 7, Math.floor(z / 6) * 17 - 3);
    /* ROUND 8 (c83): the two darkest pal tones are gone from the yard entirely - they were the black
       thorns in the spawn shot. The yard's grass is the three light tones at 1.05-1.22 of the
       albedo, which keeps every tuft above the ambient floor in shadow and storm (lum >= 18). */
    /* ROUND 21 (C1): the tuft's own hue step, taken from its DRIFT and not from the 6 m cell. The
       first draft rotated the tone about its own luminance, which sent the cool half of the step to
       BLUE (`farm-173740-14199-02.png`, three blue tufts at (100,450), (265,382) and (75,510)):
       a luminance rotation is symmetric and the yard's grass has no blue in it at all. The step is
       now a walk between the yard's OWN three grass tones - greenest to driest - so a drift is a
       shade browner or a shade greener than its neighbour and never leaves the dirt's family. */
    const hs = (typeof hueStep === `number`) ? hueStep : cell;
    const tone = YARD_GRASS_PAL[hs < 0.38 ? 0 : hs < 0.74 ? 1 : 2];
    _gc.set(tone);
    _gc.multiplyScalar(1.05 + hash01(x * 17 + 5, z * 19 - 3) * 0.17);
    if (hash01(x * 11, z * 3) > 0.90) _gc.lerp(_dg, 0.22);      // a dry blade now and then
    mesh.setColorAt(i, _gc);
  }
  mesh.count = spots.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.userData.count = spots.length;
  return mesh;
}
const _dg = new THREE.Color(DRY_PAL);

/* ---- WEEDS along every fence line AND every building base, 0.30-0.55 m, in drifts of 4-10.
   Round 5 had 370 of them at 0.20-0.35 m and they were invisible; the brief asks for "taller than
   the turf", so these are 1.6x the tuft height and 3.8x the count. */
/* ROUND 21 (C1) - THE AGAVE. DESIGN 38.0 row 3 calls the yard's plants "agave plants - single dark
   green spikes, some 2 m wide, some pale white". This geometry is why: FOUR single triangles, each
   0.30-0.55 m tall, each leaning 0.115 m out from a 0.040 m root, i.e. a 23 degree splay on a blade
   2.6 cm wide. Four of those at 2 m is a starburst, and `drift()` below scattered them 0.85 m apart
   so nothing overlapped and every one stood alone.
   Now: SIX blades, 0.19-0.33 m, leaning 0.055 m out (11 degrees), 3.4 cm wide, rooted in a 0.055 m
   ring - a clump of grass, not a starfish - and `drift()` packs them 0.34 m so three or four clumps
   touch and read as one tussock with a hue step per clump. */
const WEED_TALL = (() => {
  const pos = [], nor = [], col = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const h = 0.19 + ((i * 0.37) % 1) * 0.14;               // 0.19-0.33 m
    const w = 0.034;
    const ox = Math.cos(a) * 0.055, oz = Math.sin(a) * 0.055;
    const lx = Math.cos(a) * 0.055, lz = Math.sin(a) * 0.055;
    const nx = Math.cos(a) * 0.34, nz = Math.sin(a) * 0.34;
    const nl = Math.sqrt(nx * nx + 1 + nz * nz);
    pos.push(ox - w, 0, oz, ox + w, 0, oz, ox + lx, h, oz + lz);
    for (let k = 0; k < 3; k++) nor.push(nx / nl, 1 / nl, nz / nl);
    // ROUND 8 (c83): root 0.72 not 0.62 - see buildYardWeeds
    col.push(0.86, 0.86, 0.80, 0.86, 0.86, 0.80, 1.06, 1.04, 0.88);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
})();

function buildYardWeeds() {
  const lines = [
    // the four yard fence lines, 0.7 m inside the rail so the rail never hides them
    [-30.3, -26.3, 30.3, -26.3], [-30.3, 26.3, 30.3, 26.3],
    [-30.3, -26.3, -30.3, 26.3], [30.3, -26.3, 30.3, 26.3],
  ];
  const spots = [];
  /* ROUND 21 (C1): 0.85 m of scatter radius put the clumps 0.85 m apart, which at 2 m is 300 px and
     every one stood alone as a starburst. 0.34 m packs four or five clumps into a tussock. */
  const drift = (cx, cz, n) => {
    for (let i = 0; i < n; i++) {
      const a = hash01(cx + i * 3, cz - i * 5) * 6.283;
      const r = hash01(cx - i, cz + i * 2) * 0.34;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (yardEdgeFalloff(x, z) <= 0.001) continue;
      spots.push([x, z]);
    }
  };
  for (let e = 0; e < lines.length; e++) {
    const [ax, az, bx, bz] = lines[e];
    const len = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    for (let s = 1.2; s < len - 1; s += 2.4 + hash01(e * 31, s | 0) * 2.0) {
      drift(ax + ux * s, az + uz * s, 4 + ((hash01(s * 13 + 1, e * 7 - 3) * 7) | 0));
    }
  }
  // and along every building base and prop foot
  const bases = [
    [-18, -12, 7.0], [14, -11, 8.5], [-27, 6, 4.2], [3, 5, 3.6], [21, 9, 3.4],
    [-7, 9, 2.4], [-25, 18, 4.0], [-14, 17, 1.8], [8, 14, 1.6],
    [24, -2, 1.8], [27, 4, 1.8], [-30, -6, 1.8], [20, -20, 1.8], [-8, -22, 1.8],
  ];
  for (let i = 0; i < bases.length; i++) {
    const [bx, bz, br] = bases[i];
    for (let k = 0; k < 4; k++) {
      const a = hash01(bx * 3 + k, bz * 7 - k) * 6.283;
      drift(bx + Math.cos(a) * br, bz + Math.sin(a) * br * 0.85, 4 + ((hash01(bx + k, bz - k) * 6) | 0));
    }
  }
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true, side: THREE.DoubleSide, emissive: new THREE.Color('#33291a'),
  });
  const mesh = new THREE.InstancedMesh(WEED_TALL, mat, Math.max(1, spots.length));
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'ground:yardWeed';
  const o = new THREE.Object3D();
  for (let i = 0; i < spots.length; i++) {
    const [x, z] = spots[i];
    o.position.set(x, groundAt(x, z) - 0.02, z);
    o.rotation.set(0, hash01(x * 5, z * 3) * 6.283, 0);
    const s = 0.85 + hash01(x - 2, z + 4) * 0.4;
    o.scale.set(s, s * (0.9 + hash01(x + 1, z - 1) * 0.3), s);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
    const h = hash01(x * 17 + 5, z * 19 - 3);
    /* ROUND 8 (c83, DESIGN 26.6): "no sunlit face may render below lum 12". The weeds were HSL
       lightness 0.26-0.42 on a 0.62-root ramp, and at an 11 degree sun a blade turned away from it
       measured lum 8-14 - the black spikes in every yard shot. Lightness is now 0.34-0.50 and the
       root of the ramp 0.72, so the darkest sunlit weed is ~lum 26 and the lit one ~70. */
    /* ROUND 11 (A3): hue 0.22 is 79 degrees - green, and with uSat 1.22 the yard box could not
       pass sat 0.45 with these in it. The weeds are now straw-olive at hue 0.115-0.135 (41-49
       degrees) and sat 0.30-0.42, the same family as the dirt they stand on. */
    _gc.setHSL(0.125 + (h - 0.5) * 0.02, 0.30 + hash01(x, z) * 0.12, 0.36 + h * 0.16);
    mesh.setColorAt(i, _gc);
  }
  mesh.count = spots.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.userData.count = spots.length;
  return mesh;
}

/* ---- STRAW, CHAFF AND STONES. Flat pale quads lying on the dirt where the animals and the
   machines walk, denser near the trailer and the coop, plus a scatter of small stones. Merged into
   one mesh so it costs one draw call. */
function buildYardDebris() {
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  let seed = 61613;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  /* ROUND 8 (c83, DESIGN 26.6). Two faults, one mesh.
     (1) The COLOUR: #cbb075 at up to 1.12x is a pale cream quad lying flat on the dirt, and at
         3-6 m it is exactly the "flat pale-white quad 0.3-0.6 m lying in the dirt near the shop and
         the west fence" the orchestrator measured. The hot spots were AT the shop (21,11) and the
         west fence (-25,20), which is where they were seen. Straw is now DERIVED from
         GROUND.pal.grassDry (#9a8a48) lifted 25% in value - (192,172,90), a value shift, no new hex
         in data.js - and multiplied down to 0.72-1.00, so a bit is a warm straw against 100-140 lum
         dirt and never a white scrap.
     (2) The SHAPE: a flat quad at y+0.014 catches the whole sun on one face. Each bit is now a
         FOLDED blade - two long edges 6 cm apart in height - 0.008-0.014 m wide, so it reads as a
         stem of straw from any angle, and the scatter is an ARC around the barn (14,-11) and the
         trailer (3,5) as DESIGN 26.6 asks, not five round hot spots. */
  /* ROUND 10 (g8, DESIGN 28.3: "the yard loses every scrap of confetti inside its rect"). Proved by
     ablation, not by eye: at `DBG.tp(0,18,0)` hiding `yardDebris` alone removed every one of the
     pale, pink and orange specks at 3-10 m in shots/farm-074943-45501-02.png and
     shots/farm-075404-51838-02.png (shots/farm-080225-62048-02.png vs -03.png are the pair). Two
     faults:
       (1) THE STONES. 520 of them, one every 6 m2 over the whole yard, each a 0.05-0.13 m BOX of
           #8e887c lifted up to 1.25x. A lit grey box on tan dirt at 8 m is 12 px of the brightest
           thing in the frame - confetti. They are gone; the gravel is painted on the detail canvas,
           which is where gravel belongs.
       (2) THE STRAW WAS TOO BRIGHT AND TOO EVEN. #c1ad5a at up to 1.00x is a pale cream blade lying
           flat, and 14% of them were scattered over the whole yard instead of heaped. They are now
           0.60-0.88x of a darker straw, and every one of them belongs to an arc round the barn, the
           trailer and the bale stack - a farmyard has straw WHERE THE ANIMALS WERE, not everywhere. */
  const STRAW = new THREE.Color('#a8934e'), CHAFF = new THREE.Color('#8a7a40');
  const ARCS = [[14, -11, 7, 13], [3, 5, 2.5, 5.5], [14, -11, 13, 17], [-8, -22, 2.0, 4.5]];
  for (let i = 0; i < 3400; i++) {
    const a0 = ARCS[(rnd() * ARCS.length) | 0];
    const a = rnd() * 6.283, r = a0[2] + rnd() * (a0[3] - a0[2]);
    const x = a0[0] + Math.cos(a) * r, z = a0[1] + Math.sin(a) * r * 0.8;
    if (yardEdgeFalloff(x, z) <= 0.001) continue;
    const y0 = groundAt(x, z);
    const ang = rnd() * 6.283, l = 0.12 + rnd() * 0.22, w = 0.008 + rnd() * 0.006;
    const dx = Math.cos(ang) * l, dz = Math.sin(ang) * l;
    const nx = -dz * w / l, nz = dx * w / l;
    const b = pos.length / 3;
    const py = y0 + 0.010, fold = 0.045 + rnd() * 0.03;
    // a folded blade: one long edge on the ground, the other lifted by `fold`
    pos.push(x - nx, py, z - nz, x + nx, py, z + nz,
      x + dx - nx, py + fold, z + dz - nz, x + dx + nx, py + fold * 0.7, z + dz + nz);
    c.copy(rnd() < 0.4 ? CHAFF : STRAW).multiplyScalar(0.60 + rnd() * 0.28);
    for (let k = 0; k < 4; k++) col.push(c.r, c.g, c.b);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.name = 'ground:yardDebris';
  m.castShadow = false;
  m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  return m;
}

/* ================================ ROUND 15 (P3) - GRAVEL AND STRAW WHERE THE EYE GOES
   The round-14 yard png is a smooth tan plane at 5-15 m because everything the yard has to say is
   painted on a 1024 px canvas over 62 m, where a 0.1 m pebble is 1.6 texels and minifies away. The
   brief asks for 200-400 REAL instances within 15 m of the spawn, so they are real geometry now:
   two InstancedMeshes in one group named `yardGrit`, so `DBG.only("yardGrit")` and
   `DBG.blobProbe("yardGrit", ...)` can ablate and measure the whole layer in one pattern.
     yardGritPebble  190 stones, 0.045-0.095 m across, a flattened icosahedron, in two values (a
                     pale sun-side one and a dark trough-side one) so the band has grain. Round 10
                     deleted the old 520 grey BOXES because a lit grey box on tan dirt is confetti;
                     these are half the size, darker than the dirt they sit on, and concentrated
                     along the two wheel lines where a wheel actually throws gravel.
     yardGritStraw   170 folded straw blades, 0.10-0.26 m long and 0.016-0.028 m wide - 1-1.8 px
                     wide and 6-14 px long at 10 m, which is the width a straw has on screen. */
function buildYardGrit() {
  const grp = new THREE.Group();
  grp.name = 'ground:yardGrit';
  let seed = 40417;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  /* the two wheel lines the gravel is thrown along, in world metres */
  const TRACKS = [[[29, 13], [25, 17], [23, 21], [22, 26]], [[12, 15], [18, 16], [24, 17], [29, 18]]];
  const SPawn = { x: 20, z: 14 };
  const pick = () => {
    // 62% of the bits inside 15 m of the spawn, the rest over the rest of the yard
    for (let t = 0; t < 12; t++) {
      const near = rnd() < 0.62;
      const x = near ? SPawn.x + (rnd() - 0.5) * 27 : YARD_RECT[0] + 2 + rnd() * (YARD_RECT[2] - YARD_RECT[0] - 4);
      const z = near ? SPawn.z + (rnd() - 0.5) * 27 : YARD_RECT[1] + 2 + rnd() * (YARD_RECT[3] - YARD_RECT[1] - 4);
      if (yardEdgeFalloff(x, z) <= 0.02) continue;
      if (near && Math.hypot(x - SPawn.x, z - SPawn.z) > 14.5) continue;
      return [x, z];
    }
    return [SPawn.x + 4, SPawn.z + 4];
  };
  // ---- the pebbles
  const pg = new THREE.IcosahedronGeometry(0.5, 0);
  /* ROUND 15: `setColorAt` only reaches the screen when the material has `vertexColors` (three's
     color_fragment is guarded on USE_COLOR, not on USE_INSTANCING_COLOR) AND the geometry carries a
     colour attribute, or every vertex reads (0,0,0) and the mesh comes out black. Both are done
     here: a white colour attribute plus vertexColors true, so the instance colour is the tone. */
  pg.setAttribute('color', new THREE.Float32BufferAttribute(
    new Float32Array(pg.attributes.position.count * 3).fill(1), 3));
  const pm = new THREE.MeshLambertMaterial({
    color: '#ffffff', vertexColors: true, emissive: new THREE.Color('#241c10'),
  });
  const peb = new THREE.InstancedMesh(pg, pm, 190);
  peb.frustumCulled = false; peb.castShadow = false; peb.receiveShadow = false;
  peb.name = 'ground:yardGritPebble';
  const o = new THREE.Object3D();
  const c = new THREE.Color();
  let n = 0;
  for (let i = 0; i < 190; i++) {
    let x, z;
    if (i < 120) {                                  // the gravel band along the wheel lines
      const pts = TRACKS[i % 2];
      const seg = pts.length - 1;
      const t = rnd() * seg, k = Math.min(seg - 1, (t * seg) | 0), f = t * seg - k;
      const ax = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f;
      const az = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f;
      const off = (rnd() < 0.5 ? -1 : 1) * (0.55 + rnd() * 1.25);
      x = ax + off; z = az + (rnd() - 0.5) * 0.9;
      if (yardEdgeFalloff(x, z) <= 0.02) { const p = pick(); x = p[0]; z = p[1]; }
    } else { const p = pick(); x = p[0]; z = p[1]; }
    /* ROUND 15, second pass. The first pass put the stone's centre at ground + 0.22s, i.e. 1-2 cm
       up, and the yard's dirt decal is drawn at LIFT = 0.02 - so most of the gravel was INSIDE the
       decal and `blobProbe("yardGrit")` found 8 blobs and 116 changed pixels in a 980 x 230 box.
       They are now 0.06-0.13 m across, seated clear of the decal, in two values that are actually
       apart (a pale sun-side stone and a dark trough-side one), which is what makes a gravel band
       read as grain instead of as a grey wash. */
    const s = 0.060 + rnd() * 0.070;
    o.position.set(x, groundAt(x, z) + 0.030 + s * 0.30, z);
    o.rotation.set(rnd() * 0.6, rnd() * 6.283, rnd() * 0.6);
    o.scale.set(s, s * (0.42 + rnd() * 0.26), s * (0.8 + rnd() * 0.4));
    o.updateMatrix();
    peb.setMatrixAt(n, o.matrix);
    c.set(rnd() < 0.5 ? '#c6b79c' : '#5e5648').multiplyScalar(0.82 + rnd() * 0.24);
    peb.setColorAt(n, c);
    n++;
  }
  peb.count = n;
  peb.instanceMatrix.needsUpdate = true;
  if (peb.instanceColor) peb.instanceColor.needsUpdate = true;
  peb.userData.count = n;
  grp.add(peb);
  // ---- the straw
  /* ROUND 15: the first pass of this geometry put the FOLD on the y axis of a 1 x 1 x 1 box, so a
     "straw" scaled by (0.2, 0.85, 0.13) came out as a 0.47 m TALL FIN standing on the dirt - the
     dark rectangles lying across farm-135918-75065-01.png. A straw lies FLAT: x is its length, z
     its width, y only the 3-6 cm of fold, and the instance scale carries all three. */
  const sg = (() => {
    const pos = [], idx = [];
    // a folded blade lying on the ground: one long edge down, the other lifted by the fold
    pos.push(-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 1, 0.5, -0.5, 0.75, 0.5);
    idx.push(0, 1, 2, 0, 2, 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(12).fill(1), 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  })();
  const sm = new THREE.MeshLambertMaterial({
    color: '#ffffff', vertexColors: true, side: THREE.DoubleSide,
    emissive: new THREE.Color('#2b2114'),
  });
  const straw = new THREE.InstancedMesh(sg, sm, 170);
  straw.frustumCulled = false; straw.castShadow = false; straw.receiveShadow = false;
  straw.name = 'ground:yardGritStraw';
  n = 0;
  for (let i = 0; i < 170; i++) {
    let x, z;
    if (i < 90) {
      const pts = TRACKS[i % 2];
      const seg = pts.length - 1;
      const t = rnd() * seg, k = Math.min(seg - 1, (t * seg) | 0), f = t * seg - k;
      x = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f + (rnd() - 0.5) * 2.4;
      z = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f + (rnd() - 0.5) * 2.4;
      if (yardEdgeFalloff(x, z) <= 0.02) { const p = pick(); x = p[0]; z = p[1]; }
    } else { const p = pick(); x = p[0]; z = p[1]; }
    const l = 0.14 + rnd() * 0.17, w = 0.022 + rnd() * 0.016, fold = 0.030 + rnd() * 0.032;
    o.position.set(x, groundAt(x, z) + 0.028, z);
    o.rotation.set((rnd() - 0.5) * 0.35, rnd() * 6.283, (rnd() - 0.5) * 0.35);
    o.scale.set(l, fold, w);
    o.updateMatrix();
    straw.setMatrixAt(n, o.matrix);
    c.set(rnd() < 0.45 ? '#a8934e' : '#8a7a40').multiplyScalar(0.62 + rnd() * 0.30);
    straw.setColorAt(n, c);
    n++;
  }
  straw.count = n;
  straw.instanceMatrix.needsUpdate = true;
  if (straw.instanceColor) straw.instanceColor.needsUpdate = true;
  straw.userData.count = n;
  grp.add(straw);
  return grp;
}

/* ================================ ROUND 6 (b102) - LONG READABLE SHADOWS
   Measured this round: the sun's shadow map is enabled, allocated at 2048 and aimed correctly, yet
   a clone DirectionalLight at intensity 6 parked overhead throws NOTHING onto the yard, and widening
   the shadow camera from +-46 m to +-260 m with bias 0 changes no pixel. That is core's half of
   DESIGN 24.5 #3 (renderer.shadowMap.type / the apply) and it is reported in API.md. Meanwhile the
   brief asks for "long readable shadows" at golden hour, and a shadow I cannot rely on three.js to
   draw is not one. So every big prop in the yard also gets a stretched soft quad laid along the
   anti-sun direction, its length h / tan(elevation) capped at 34 m, refreshed at 8 Hz. It reads at
   every hour, it costs one instanced draw call, and it cannot be turned off by a shadow map bug. */
/* ROUND 7 (c72): the quad is a soft radial blob stretched along the sun, which is why the aerial
   reads "hard near-black olive blobs with no shape" - a stretched radial gradient has an edge
   everywhere except the one edge that matters. A shadow has a shape taken from what casts it, so
   this is drawn per pixel instead: the near end is solid and as wide as the prop, the sides are
   hard with a two-pixel penumbra, the body narrows and fades along its length, and the far end is
   capped. v runs 0 (at the prop) to 1 (the far tip); u runs -1..1 across the width. */
const SUNSHADOW_TEX = (() => {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d');
  const img = g.createImageData(s, s);
  for (let y = 0; y < s; y++) {
    // canvas row 0 is uv v = 1 (flipY), and v = 1 is the local +Y end, which rotateX(-90) puts at
    // -Z, i.e. AWAY from the sun. So t = 1 - y/(s-1) puts t = 0, the solid end, at the prop.
    const t = 1 - y / (s - 1);                   // 0 at the prop, 1 at the far tip
    /* ROUND 14 (R2). The orchestrator's `farm-125253-86502-02.png` shows two AIRBRUSHED diagonal
       smears across the yard at 5-15 m. They are this layer: `fade = pow(1-t, 0.85)` made the
       LENGTH a soft gradient over the whole 8-17 m quad, so at golden hour a 7 m wide x 17 m long
       soft wedge lay over the dirt and read as an airbrush stroke, not as a shadow. A shadow has a
       CORE and an EDGE. The length is now flat to t = 0.62 and then cuts over 0.10 of the length
       (a shoulder), the tip stays solid to the cap, and the side penumbra is 0.14 of the half width
       instead of 0.26. Combined with the shorter quads and the lower opacity in updateSunShadows,
       the smear becomes a shape with a boundary. */
    const fade = t < 0.62 ? 1 : Math.max(0, 1 - (t - 0.62) / 0.10);
    const half = 0.94 - 0.22 * t * t;            // and narrows towards the tip
    for (let x = 0; x < s; x++) {
      const u = (x / (s - 1)) * 2 - 1;
      const a = Math.abs(u) / half;
      let al = a < 0.86 ? 1 : Math.max(0, 1 - (a - 0.86) / 0.14);   // hard side, short penumbra
      al *= fade;
      const o = (y * s + x) * 4;
      img.data[o] = 52; img.data[o + 1] = 42; img.data[o + 2] = 30;
      img.data[o + 3] = Math.round(clamp(al, 0, 1) * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

/** x, z, half-width, height, yaw - the props that must throw a shadow. Heights are the real ones. */
const SHADOW_PROPS = [
  [14, -11, 8.6, 6.5, 0],       // the barn
  [-18, -12, 6.6, 4.8, 0],      // the farmhouse
  [-27, 6, 3.9, 3.7, 0],        // the tool shed
  [3, 5, 2.9, 1.5, 0],          // the trailer
  [21, 9, 2.6, 3.0, 0],         // the shop stall
  [-7, 9, 1.5, 3.1, 0],         // the well
  [-25, 18, 3.6, 3.1, 0],       // the chicken coop
  [-14, 17, 1.2, 1.7, 0],       // the doghouse
  [8, 14, 0.5, 3.6, 0],         // the yard lamp
  [24, -2, 1.2, 1.9, 0], [27, 4, 1.1, 1.8, 0], [-30, -6, 1.2, 2.0, 0],
  [20, -20, 1.1, 1.7, 0], [-8, -22, 1.0, 1.6, 0], [24.5, -13.5, 1.2, 1.3, 0],
];

function buildSunShadows() {
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: SUNSHADOW_TEX, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const mesh = new THREE.InstancedMesh(g, mat, SHADOW_PROPS.length);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'ground:sunShadows';
  mesh.userData.count = SHADOW_PROPS.length;
  return mesh;
}

/** refresh the shadow instances. `dir` is the unit vector TOWARDS the sun, `day` 0..1. */
const _so = new THREE.Object3D();
export function updateSunShadows(mesh, dir, day) {
  if (!mesh) return;
  const l = Math.hypot(dir.x, dir.z) || 1;
  const ax = dir.x / l, az = dir.z / l;                 // horizontal unit vector towards the sun
  const el = Math.max(0.09, dir.y);                     // sin(elevation), floored so a low sun is capped
  const stretch = clamp(1 / Math.max(0.12, Math.tan(Math.asin(Math.min(1, el)))), 1, 5.2);
  const a = clamp(day, 0, 1);
  for (let i = 0; i < SHADOW_PROPS.length; i++) {
    const p = SHADOW_PROPS[i];
    // ROUND 6: the first pass used the true projection length (h / tan(11 deg) = 33 m for the barn)
    // and the yard went under one 12 x 33 m black swath. A readable shadow is a THIRD of the true
    // projection and fades out along its length, which is also what the soft radial texture does.
    /* ROUND 14 (R2): a third shorter and a fifth narrower than round 6's 17 m / 0.82. The shadow map
       now draws the real prop shadows (proved in `shots/farm-125926-94784-02.png`, where the barn and
       the trees cast on the yard), so this layer is a Reinforcement at the prop's feet, not the
       shadow: short enough to stay under the prop's own silhouette. */
    const len = Math.min(10.5, p[3] * stretch * 0.36);
    const w = p[2] * 0.66;
    // the shadow lies OPPOSITE the sun, centred half a length out from the prop
    const cx = p[0] - ax * len * 0.52, cz = p[1] - az * len * 0.52;
    _so.position.set(cx, groundAt(cx, cz) + 0.055, cz);
    _so.rotation.set(0, Math.atan2(ax, az), 0);
    _so.scale.set(w, 1, len);
    _so.updateMatrix();
    mesh.setMatrixAt(i, _so.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.visible = a > 0.03;
  mesh.material.opacity = 0.10 + 0.17 * a;
}

function buildContacts(solids) {
  const pos = [], uv = [], idx = [];
  let n = 0;
  const quad = (x, z, r) => {
    const y = groundAt(x, z) + 0.045;
    const b = pos.length / 3;
    pos.push(x - r, y, z - r, x + r, y, z - r, x + r, y, z + r, x - r, y, z + r);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    n++;
  };
  for (const s of solids) {
    /* ROUND 15 (P3): 1.2-3.0 m -> 0.55-2.2 m. A contact is the dark line where a prop meets the
       ground; at 3 m it was a pool in the middle of the yard (see CONTACT_TEX above). */
    const big = Math.max(s.w, s.d);
    const r = Math.max(0.55, Math.min(2.2, big * 0.40 + 0.30));
    quad(s.x, s.z, r);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mat = new THREE.MeshBasicMaterial({
    map: CONTACT_TEX, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const m = new THREE.Mesh(g, mat);
  m.name = 'ground:yardContacts';
  m.renderOrder = 4;
  m.castShadow = false;
  m.receiveShadow = false;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  m.userData.count = n;
  return m;
}

/** mergeGeometries without importing the addon at module scope (it is already a dependency of
 *  vox.js, but decals.js is imported before vox.js in some load orders and this keeps it safe). */
function mergeGeos(list) {
  let vc = 0, ic = 0;
  for (const g of list) { vc += g.attributes.position.count; ic += g.index ? g.index.count : 0; }
  const pos = new Float32Array(vc * 3), col = new Float32Array(vc * 3);
  const idx = vc > 65535 ? new Uint32Array(ic) : new Uint16Array(ic);
  let vo = 0, io = 0;
  for (const g of list) {
    const p = g.attributes.position, cc = g.attributes.color;
    pos.set(p.array.subarray(0, p.count * 3), vo * 3);
    if (cc) col.set(cc.array.subarray(0, cc.count * 3), vo * 3);
    else col.fill(1, vo * 3, (vo + p.count) * 3);
    const gi = g.index;
    if (gi) {
      const a = gi.array;
      for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo;
      io += a.length;
    }
    vo += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}

/* ------------------------------------------------------------- factory */
export function createDecals() {
  const group = new THREE.Group();
  group.name = 'decals';
  /** the long-shadow layer, built by dress() and driven by worldcore every 1/8 s */
  let sunShadows = null;
  const yard = buildYard();
  const lanes = buildLanes();
  const paths = buildPaths();
  const corridor = buildCorridor();          // ROUND 17 (T1b): the tractor's road into the field
  group.add(yard, lanes, paths, corridor);
  /* ---- round 5: the yard dressing is built LAZILY, on the first `dress()` call, because the
     contact decals need `Solids.debugSolids` and the solids are only complete once buildings,
     props and nature have all been created (worldcore.init does that after createDecals). */
  let dressed = null;
  const dress = (solids) => {
    if (dressed) return dressed;
    dressed = new THREE.Group();
    dressed.name = 'yardDressing';
    /* ROUND 6 (c60): the round-5 dressing was 370 weeds at 0.20-0.35 m plus eight straw mounds, and
       from the spawn none of it was visible. Now the yard carries 6 500 grass tufts in edge drifts,
       1 400 taller weeds, 4 700 straw/chaff bits and stones, the mounds, and a sun-shadow layer. */
    const grass = buildYardGrass();
    const weeds = buildYardWeeds();
    const debris = buildYardDebris();
    const straw = buildStrawHeaps();
    const grit = buildYardGrit();
    const contacts = buildContacts(solids || []);
    sunShadows = buildSunShadows();
    dressed.add(grass, weeds, debris, straw, grit, contacts, sunShadows);
    group.add(dressed);
    return dressed;
  };
  const soils = {};

  return {
    group,
    /** add the soil of one field (called at init for the open ones and on field:bought) */
    openField(id) {
      if (soils[id]) return;
      const f = FIELDS.find((q) => q.id === id);
      if (!f) return;
      const m = buildSoil(f);
      soils[id] = m;
      group.add(m);
    },
    /** round 5: build the weeds / straw heaps / contact decals. worldcore calls this once, after
     *  every solid has been registered, so the contact decals can be generated from the collision
     *  world instead of being hand-maintained and drifting out of sync. */
    dress(solids) { return dress(solids); },
    /** round 6 (b102): re-aim the long yard shadows at the sun. worldcore calls it at 8 Hz. */
    sunShadow(dir, day) { updateSunShadows(sunShadows, dir, day); },
    setQuality(q) {
      if (sunShadows) sunShadows.visible = q !== 'low';
      const g = group.getObjectByName('yardDressing');
      if (g) for (const c of g.children) if (c.name === 'ground:yardTuft') c.visible = q !== 'low';
    },
    stats() {
      return {
        yards: 1, lanes: LANES.length, soils: Object.keys(soils).length,
        tufts: (group.getObjectByName('ground:yardTuft') || {}).userData?.count || 0,
        weeds: (group.getObjectByName('ground:yardWeed') || {}).userData?.count || 0,
        grit: (group.getObjectByName('ground:yardGrit') || {}).userData?.count || 0,
      };
    },
  };
}

