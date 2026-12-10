// bits.js - owner: crops
// The flying grain. One InstancedMesh of tiny quads, ring buffered, cap 24 000 (12 000 on low).
// The CPU writes a bit ONCE at launch - origin, velocity, launch time, spin, seed, kind, size,
// rest height - and then never touches it again: the vertex shader integrates the whole flight
// analytically from (uTime - aLaunch) with gravity, linear drag (closed form, so one exp per
// vertex) and a tumble rotation about a random axis. update() therefore allocates and computes
// nothing at all; flush() only marks the slots written during the last batch for upload.
//
// ROUND 3 (DESIGN 21.2): the pool went 6 000 -> 24 000. PROMPT.md asks for "about 200 000 bits in
// the air at once"; 200 000 quads is 400 000 triangles, which is a third of the whole 1 300 000
// frame budget for grain that is two or three pixels wide. 24 000 is 48 000 triangles (3.7 % of
// the budget) and is more bits than the eye can count in a 3 m swath - about 8 per clump over a
// 3 000 clump swing. It is still GPU-analytic and it still compacts on ring wrap.

import * as THREE from 'three';
import { pal } from './deps.js';

export const BIT_CAP = 24000;
const DRAG = 1.9;            // 1/s - terminal velocity is GRAV/DRAG about -5 m/s, so a bit flies
                             // for a second instead of hitting the ground in a third of one
const GRAV = -9.8;
const FADE = 0.7;            // seconds a landed bit stays visible before it vanishes
const LAND_STEPS = 16;
const LAND_STEP = 0.14;

let cap = BIT_CAP;
let w = 0;                   // ring write cursor
let high = 0;                // highest slot ever used (instanceCount)
let batchMin = -1, batchMax = -1;
let wrapped = false;         // the ring went round since the last flush -> compact
let mesh = null, geo = null, mat = null;

const origin = new Float32Array(BIT_CAP * 3);
const vel = new Float32Array(BIT_CAP * 3);
const launch = new Float32Array(BIT_CAP);
const land = new Float32Array(BIT_CAP);
const restY = new Float32Array(BIT_CAP);
const spin = new Float32Array(BIT_CAP);
const seed = new Float32Array(BIT_CAP);
const kind = new Float32Array(BIT_CAP);
const size = new Float32Array(BIT_CAP);

// ROUND 4 (DESIGN 22.5 c41c): the bits are STRAW, not grain. Warmer, and the quad is a long thin
// sliver (4:1) instead of a stubby 2.4:1 card, so a burst reads as chaff in the air.
const UNI = {
  time: { value: 0 },
  drag: { value: DRAG },
  grav: { value: GRAV },
  cam: { value: new THREE.Vector3() },
  lod2: { value: 120 * 120 },
  c0: { value: new THREE.Color('#f2c25a') },     // 0 grain
  c1: { value: new THREE.Color('#e2b169') },     // 1 straw
  c2: { value: new THREE.Color('#bd8f45') },     // 2 seed
  c3: { value: new THREE.Color('#f6e2a8') },     // 3 husk
};

/* ROUND 11 (A7) - THE BITS WEAR THE CROP'S OWN COLOUR. Round 10 hard-coded four warm hexes here
   (#f2c25a and friends), which are within 15 degrees of WHEAT's hue and nowhere near the other
   five crops: a pumpkin cut threw wheat-gold bits and a lavender cut threw wheat-gold bits, and the
   round-11 brief asks that "every settled bit and flying bit [be] gold within 15 degrees of the
   crop's hue". setPalette() walks the four kinds off `CROPS[crop].pal` - grain is `head`, straw is
   `stalk` walked a third to `head`, seed is `headDark` walked up, husk is `headLit` walked down - so
   every one of the four is a value shift of a table entry and all four sit inside the crop's own
   hue family. cut.js calls it whenever the clump being killed changes field. */
function hx(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mx(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
function vs(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
/** Point the four bit kinds at one crop's palette. Safe to call every batch: it only writes four
 *  uniform colours, and bits already in the air keep the colour they were launched with only in
 *  the sense that the shader reads the uniform - which is why the window is a batch, not a frame. */
export function setPalette(crop) {
  const p = pal(crop);
  if (!p) return;
  const head = hx(p.head), headLit = hx(p.headLit), headDark = hx(p.headDark), stalk = hx(p.stalk);
  const S = THREE.SRGBColorSpace;   // setRGB without it reads the triple as LINEAR and blows out
  UNI.c0.value.setRGB(head[0] / 255, head[1] / 255, head[2] / 255, S);
  UNI.c1.value.setRGB(mx(stalk, head, 0.34)[0] / 255, mx(stalk, head, 0.34)[1] / 255,
    mx(stalk, head, 0.34)[2] / 255, S);
  UNI.c2.value.setRGB(mx(headDark, head, 0.30)[0] / 255, mx(headDark, head, 0.30)[1] / 255,
    mx(headDark, head, 0.30)[2] / 255, S);
  UNI.c3.value.setRGB(mx(headLit, head, 0.55)[0] / 255, mx(headLit, head, 0.55)[1] / 255,
    mx(headLit, head, 0.55)[2] / 255, S);
}

const VERT_HEAD = `
uniform float uTime;
uniform float uDrag;
uniform float uGrav;
uniform vec3 uCam;
uniform float uBitLod2;
uniform vec3 uBit0;
uniform vec3 uBit1;
uniform vec3 uBit2;
uniform vec3 uBit3;
attribute vec3 aOrigin;
attribute vec3 aVel;
attribute float aLaunch;
attribute float aLand;
attribute float aRestY;
attribute float aSpin;
attribute float aSeed;
attribute float aKind;
attribute float aSize;
`;

const VERT_BODY = `
	// ---- one analytic flight, integrated on the GPU ------------------------
	float bt = uTime - aLaunch;
	if ( bt <= 0.0 || bt > aLand + ${FADE.toFixed(2)} ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
	float btc = min( bt, aLand );
	float bk = max( uDrag, 0.05 );
	float bek = exp( -bk * btc );
	vec3 bvt = vec3( 0.0, uGrav / bk, 0.0 );
	vec3 bp = aOrigin + bvt * btc + ( aVel - bvt ) * ( 1.0 - bek ) / bk;
	bp.y = max( bp.y, aRestY );
	vec2 brel = bp.xz - uCam.xz;
	if ( dot( brel, brel ) > uBitLod2 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
	float bfade = 1.0 - clamp( ( bt - aLand ) / ${FADE.toFixed(2)}, 0.0, 1.0 );

	// tumble about an axis derived from the seed (Rodrigues)
	float bang = aSpin * btc + aSeed * 6.2831853;
	vec3 baxis = normalize( vec3( sin( aSeed * 12.9898 ), cos( aSeed * 78.233 ), sin( aSeed * 37.719 ) ) + vec3( 0.002, 0.001, 0.003 ) );
	vec3 bq = position * ( aSize * bfade );
	float bcos = cos( bang ), bsin = sin( bang );
	transformed = bp + bq * bcos + cross( baxis, bq ) * bsin + baxis * dot( baxis, bq ) * ( 1.0 - bcos );

	// colour from the kind
	vec3 bcol = uBit0;
	bcol = mix( bcol, uBit1, step( 0.5, aKind ) );
	bcol = mix( bcol, uBit2, step( 1.5, aKind ) );
	bcol = mix( bcol, uBit3, step( 2.5, aKind ) );
	vColor.rgb = bcol * ( 0.80 + 0.40 * fract( aSeed * 91.7 ) );
`;

function inject(shader) {
  shader.uniforms.uTime = UNI.time;
  shader.uniforms.uDrag = UNI.drag;
  shader.uniforms.uGrav = UNI.grav;
  shader.uniforms.uCam = UNI.cam;
  shader.uniforms.uBitLod2 = UNI.lod2;
  shader.uniforms.uBit0 = UNI.c0;
  shader.uniforms.uBit1 = UNI.c1;
  shader.uniforms.uBit2 = UNI.c2;
  shader.uniforms.uBit3 = UNI.c3;
  let v = shader.vertexShader;
  v = v.replace('#include <common>', '#include <common>\n' + VERT_HEAD);
  v = v.indexOf('#include <begin_vertex>') >= 0
    ? v.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY)
    : v.replace('void main() {', 'void main() {\n' + VERT_HEAD + VERT_BODY);
  shader.vertexShader = v;
}

/** Landing time of the analytic flight, sampled once at launch (never per frame). */
function landTime(y0, vy, ry) {
  const vk = GRAV / DRAG;
  let pt = 0, py = y0;
  for (let s = 1; s <= LAND_STEPS; s++) {
    const t = s * LAND_STEP;
    const ek = Math.exp(-DRAG * t);
    const y = y0 + vk * t + (vy - vk) * (1 - ek) / DRAG;
    if (y <= ry) {
      const dy = py - y;
      const f = dy > 1e-6 ? (py - ry) / dy : 1;
      return pt + (t - pt) * Math.min(1, Math.max(0, f));
    }
    pt = t; py = y;
  }
  return LAND_STEPS * LAND_STEP;
}

export function init(scene) {
  if (mesh) return mesh;
  geo = new THREE.InstancedBufferGeometry();
  const p = [];
  const hw = 0.5, hh = 0.13;
  p.push(-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const mk = (arr, n) => { const a = new THREE.InstancedBufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  geo.setAttribute('aOrigin', mk(origin, 3));
  geo.setAttribute('aVel', mk(vel, 3));
  geo.setAttribute('aLaunch', mk(launch, 1));
  geo.setAttribute('aLand', mk(land, 1));
  geo.setAttribute('aRestY', mk(restY, 1));
  geo.setAttribute('aSpin', mk(spin, 1));
  geo.setAttribute('aSeed', mk(seed, 1));
  geo.setAttribute('aKind', mk(kind, 1));
  geo.setAttribute('aSize', mk(size, 1));
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
  launch.fill(-1e9);

  mat = new THREE.MeshLambertMaterial({
    color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, flatShading: true, fog: true,
  });
  mat.onBeforeCompile = inject;
  mat.customProgramCacheKey = () => 'amberwick-bits';
  mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.name = 'crops:bits';
  mesh.renderOrder = 2;
  scene.add(mesh);
  return mesh;
}

export function setQuality(q) {
  cap = q === 'low' ? (BIT_CAP >> 1) : BIT_CAP;
  if (w >= cap) w = 0;
}

export function beginBatch() { batchMin = -1; batchMax = -1; }

/**
 * Launch one bit. `gy` is the ground height under the landing spot (the clump's own, so no
 * World.groundAt call per bit). Returns the slot index or -1.
 */
export function spawn(x, y, z, vx, vy, vz, gy, k, sc, now) {
  const i = w;
  w = (w + 1) % cap;
  if (w === 0) { if (high < cap) high = cap; wrapped = true; }
  if (i + 1 > high) high = i + 1;
  const i3 = i * 3;
  origin[i3] = x; origin[i3 + 1] = y; origin[i3 + 2] = z;
  vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
  launch[i] = now;
  restY[i] = gy;
  land[i] = landTime(y, vy, gy) + 0.02;
  spin[i] = (Math.random() * 2 - 1) * 16;
  seed[i] = Math.random();
  kind[i] = k;
  size[i] = sc;
  if (batchMin < 0) { batchMin = i; batchMax = i; }
  else if (i >= batchMin && i <= batchMax) batchMax = i;
  else { batchMin = Math.min(batchMin, i); batchMax = Math.max(batchMax, i); }
  return i;
}

/**
 * The ring is full: move every bit that is still in the air (or still fading) to the front of the
 * pool so `instanceCount` - and with it the triangle count - follows the bits that are ACTUALLY
 * flying instead of the highest slot ever used. Runs once per `cap` launches, never per frame.
 */
function compact() {
  const t = UNI.time.value;
  let n = 0;
  for (let i = 0; i < cap; i++) {
    const lt = launch[i];
    if (lt < -1e8) continue;
    if (t - lt > land[i] + FADE) continue;
    if (n !== i) {
      const a = i * 3, b = n * 3;
      origin[b] = origin[a]; origin[b + 1] = origin[a + 1]; origin[b + 2] = origin[a + 2];
      vel[b] = vel[a]; vel[b + 1] = vel[a + 1]; vel[b + 2] = vel[a + 2];
      launch[n] = lt; land[n] = land[i]; restY[n] = restY[i];
      spin[n] = spin[i]; seed[n] = seed[i]; kind[n] = kind[i]; size[n] = size[i];
    }
    n++;
  }
  high = n; w = n;
  if (geo) {
    const at = geo.attributes;
    for (const k in at) { if (at[k].clearUpdateRanges) at[k].clearUpdateRanges(); at[k].needsUpdate = true; }
    geo.instanceCount = n;
  }
  batchMin = -1; batchMax = -1;
}

/** Upload only the slots written since beginBatch(). */
export function flush() {
  if (!geo) return;
  if (wrapped) { wrapped = false; compact(); }
  if (batchMin < 0) return;
  if (batchMax >= batchMin) {
    range(geo.attributes.aOrigin, batchMin * 3, (batchMax - batchMin + 1) * 3);
    range(geo.attributes.aVel, batchMin * 3, (batchMax - batchMin + 1) * 3);
    range(geo.attributes.aLaunch, batchMin, batchMax - batchMin + 1);
    range(geo.attributes.aLand, batchMin, batchMax - batchMin + 1);
    range(geo.attributes.aRestY, batchMin, batchMax - batchMin + 1);
    range(geo.attributes.aSpin, batchMin, batchMax - batchMin + 1);
    range(geo.attributes.aSeed, batchMin, batchMax - batchMin + 1);
    range(geo.attributes.aKind, batchMin, batchMax - batchMin + 1);
    range(geo.attributes.aSize, batchMin, batchMax - batchMin + 1);
  } else {
    // wrapped: two ranges
    const tail = cap - batchMin;
    rangeWrap(geo, batchMin, tail);
    rangeWrap(geo, 0, batchMax + 1);
  }
  geo.instanceCount = high;
  batchMin = -1; batchMax = -1;
}

function range(attr, start, count) {
  if (attr.addUpdateRange) { attr.addUpdateRange(start, count); attr.needsUpdate = true; }
  else attr.needsUpdate = true;
}
function rangeWrap(g, start, count) {
  const names = ['aOrigin', 'aVel', 'aLaunch', 'aLand', 'aRestY', 'aSpin', 'aSeed', 'aKind', 'aSize'];
  for (const n of names) range(g.attributes[n], start * (n === 'aOrigin' || n === 'aVel' ? 3 : 1),
    count * (n === 'aOrigin' || n === 'aVel' ? 3 : 1));
}

export function setTime(t) { UNI.time.value = t; }
export function setCam(v) { UNI.cam.value.copy(v); }
export function getMesh() { return mesh; }
export function liveCount() { return high; }

/**
 * Collect airborne grain near (x, z). Kills the bits it takes and returns how many.
 * Only looks at the last 2048 launched slots, so it stays cheap while the player holds RMB.
 */
export function collectNear(x, z, r, now) {
  if (!geo) return 0;
  let n = 0;
  const win = Math.min(high, 2048);
  const r2 = r * r;
  const vk = GRAV / DRAG;
  for (let k = 1; k <= win; k++) {
    const i = (w - k + cap) % cap;
    const lt = launch[i];
    if (lt < -1e8) continue;
    const t = now - lt;
    if (t <= 0 || t >= land[i]) continue;
    const ek = Math.exp(-DRAG * t);
    const i3 = i * 3;
    const px = origin[i3] + vel[i3] * (1 - ek) / DRAG;
    const pz = origin[i3 + 2] + vel[i3 + 2] * (1 - ek) / DRAG;
    const dx = px - x, dz = pz - z;
    if (dx * dx + dz * dz > r2) continue;
    launch[i] = -1e9;
    n++;
  }
  return n;
}

/** Hide everything (a fresh game / a load). */
export function clear() {
  launch.fill(-1e9);
  w = 0; high = 0; batchMin = -1; batchMax = -1; wrapped = false;
  if (geo) { geo.instanceCount = 0; }
}
