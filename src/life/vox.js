// ---------------------------------------------------------------------------
// vox.js - shared voxel + instancing helpers for the life module (owner: life).
//
// Every animal is a handful of coloured cubes.  A Vox accumulates cubes into
// ONE BufferGeometry with baked per-cube vertex colours (sRGB -> linear, so it
// matches THREE.Color with ColorManagement on), and a Rig turns a list of those
// geometries into one InstancedMesh per body part per species.  Ten hens cost
// 2 draw calls, five cows 3, the dog 4.  Matrices are written from preallocated
// scratch objects: nothing here allocates once the scene is built.
// ---------------------------------------------------------------------------
import * as THREE from 'three';

const EMPTY = {};

// ---------- deterministic random (the same farm every load) ----------
let _seed = 20260809;
export function rnd() { _seed = (_seed * 1664525 + 1013904223) >>> 0; return _seed / 4294967296; }
export function rr(a, b) { return a + (b - a) * rnd(); }
export function ri(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
export function pick(list) { return list[(rnd() * list.length) | 0]; }
export function sgn() { return rnd() < 0.5 ? -1 : 1; }
export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
export function lerp(a, b, t) { return a + (b - a) * t; }

/** shortest-arc turn, no allocation */
export function turnTo(cur, want, rate, dt) {
  let d = want - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const m = rate * dt;
  if (d > m) d = m; else if (d < -m) d = -m;
  return cur + d;
}
/** the yaw that makes a model built facing -Z look along (dx, dz) */
export function yawFor(dx, dz) { return Math.atan2(-dx, -dz); }

// ---------- colour ----------
const s2l = v => (v < 0.04045 ? v * 0.0773993808 : Math.pow(v * 0.9478672986 + 0.0521327014, 2.4));
/** hex -> [r,g,b] in the linear working space, with a little per-cube jitter */
export function shade(hex, jitter, mul) {
  const j = jitter === undefined ? 0.07 : jitter;
  const k = (mul === undefined ? 1 : mul) * (1 + (rnd() * 2 - 1) * j);
  return [s2l((((hex >> 16) & 255) / 255) * k), s2l((((hex >> 8) & 255) / 255) * k), s2l(((hex & 255) / 255) * k)];
}
export const PAL = {
  white: 0xf0e8d6, cream: 0xe4d6b6, black: 0x2e2c2a, grey: 0x6a6560,
  brown: 0x8a5a3a, darkbrown: 0x5e3f2c, tan: 0xc89a6a, pink: 0xe0a0a0,
  red: 0xc8452f, yellow: 0xeec23c, gold: 0xe8c15a, straw: 0xd8b56a,
  firefly: 0xffe89a, glow: 0xfff3cf,
};

// ---------------------------------------------------------------------------
// round 6 - the surface value kit (DESIGN 24.2).  Two helpers, and every
// animal in src/life is built out of them, so the two rules the orchestrator
// set ("four to six tones, never one" and "nothing darker than #2a2a2a") are
// enforced by the code instead of by a grep nobody runs.
// ---------------------------------------------------------------------------
/** DESIGN 24.2 #5: the window a coat colour may live in, #2c2a28 .. #f4ecd8 */
const TONE_LO = 44, TONE_HI = 244;
/**
 * A tone step of a hex: `tone(0xf0e6d2, 0.78)` is the same colour 22 % darker.
 * The result is CLAMPED into the DESIGN window, so a five-step ladder built
 * with this can never produce a black or a blown white, and the round-6 sweep
 * (DESIGN 24.4 row 9) passes by construction.
 */
export function tone(hex, k) {
  let r = (((hex >> 16) & 255) * k) | 0;
  let g = (((hex >> 8) & 255) * k) | 0;
  let b = ((hex & 255) * k) | 0;
  if (r < TONE_LO) r = TONE_LO; else if (r > TONE_HI) r = TONE_HI;
  if (g < TONE_LO) g = TONE_LO; else if (g > TONE_HI) g = TONE_HI;
  if (b < TONE_LO) b = TONE_LO; else if (b > TONE_HI) b = TONE_HI;
  return (r << 16) | (g << 8) | b;
}

/**
 * The darkest tone any life material may use.  Round 5 lifted the three land
 * flagged; round 6 (DESIGN 24.4 row 9) puts the floor at #2a2a2a everywhere,
 * and this is where it comes from.
 */
export const INK = 0x2e2c2a;

// ---------- the light fall-off across the herd (DESIGN 24.2 #3) ----------
/** the sun direction, refreshed by index.js from World.sunDirection (land, round 5) */
const _sun = { x: 0.45, y: 0.19, z: -0.87 };
export function setSunDir(x, y, z) {
  if (typeof x === 'number' && isFinite(x) && (x || y || z)) { _sun.x = x; _sun.y = y; _sun.z = z; }
}
const _bias = { r: 1, g: 1, b: 1 };
/**
 * An animal facing the sun gets a little warmer and brighter; one facing away
 * gets a little cooler and darker.  It is a per-instance colour multiplier, so
 * it gives the herd a light fall-off for one setColorAt and never for a light -
 * and it is albedo-side, which is what the brief asked for when it said to fix
 * the dark coats without asking land for more light.  `dx, dz` = where the
 * animal is looking.
 */
export function sunBias(dx, dz) {
  const s = dx * _sun.x + dz * _sun.z;
  const k = 1 + s * 0.045;
  _bias.r = (s > 0 ? 1.045 : 0.978) * k;
  _bias.g = (s > 0 ? 1.010 : 0.992) * k;
  _bias.b = (s > 0 ? 0.945 : 1.040) * k;
  return _bias;
}

// ---------- cube accumulator ----------
// face table: outward normal + 4 corners in CCW order seen from outside
const FACES = [
  { n: [0, 0, 1], v: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
  { n: [0, 0, -1], v: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
  { n: [1, 0, 0], v: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
  { n: [-1, 0, 0], v: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
  { n: [0, 1, 0], v: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
  { n: [0, -1, 0], v: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
];
const TRI = [0, 1, 2, 0, 2, 3];

export class Vox {
  constructor() { this.p = []; this.n = []; this.c = []; }
  get empty() { return this.p.length === 0; }
  /** one cube: centre (x,y,z), size (w,h,d), colour hex, opt rx/ry/rz/jitter/mul */
  cube(x, y, z, w, h, d, hex, opt) {
    const o = opt || EMPTY;
    const col = shade(hex, o.jitter, o.mul);
    const rx = o.rx || 0, ry = o.ry || 0, rz = o.rz || 0;
    let cx = 1, sx = 0, cy = 1, sy = 0, cz = 1, sz = 0;
    if (rx) { cx = Math.cos(rx); sx = Math.sin(rx); }
    if (ry) { cy = Math.cos(ry); sy = Math.sin(ry); }
    if (rz) { cz = Math.cos(rz); sz = Math.sin(rz); }
    const p = this.p, n = this.n, c = this.c;
    for (let f = 0; f < 6; f++) {
      const F = FACES[f];
      let nx = F.n[0], ny = F.n[1], nz = F.n[2], t;
      t = ny * cx - nz * sx; nz = ny * sx + nz * cx; ny = t;          // Rx
      t = nx * cy + nz * sy; nz = -nx * sy + nz * cy; nx = t;         // Ry
      t = nx * cz - ny * sz; ny = nx * sz + ny * cz; nx = t;          // Rz
      for (let k = 0; k < 6; k++) {
        const v = F.v[TRI[k]];
        let px = v[0] * w, py = v[1] * h, pz = v[2] * d;
        t = py * cx - pz * sx; pz = py * sx + pz * cx; py = t;        // Rx
        t = px * cy + pz * sy; pz = -px * sy + pz * cy; px = t;       // Ry
        t = px * cz - py * sz; py = px * sz + py * cz; px = t;        // Rz
        p.push(px + x, py + y, pz + z);
        n.push(nx, ny, nz);
        c.push(col[0], col[1], col[2]);
      }
    }
    return this;
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** sugar: build one geometry from a callback that fills a Vox */
export function buildVox(fn) { const v = new Vox(); fn(v); return v.geometry(); }

// ---------- rig: one InstancedMesh per body part ----------
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);

export class Rig {
  constructor(scene, defs, count, opts) {
    const o = opts || EMPTY;
    this.count = count; this.meshes = []; this.defs = defs;
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      const mat = new THREE.MeshLambertMaterial({
        vertexColors: true, flatShading: true,
        transparent: d.opacity !== undefined,
        opacity: d.opacity === undefined ? 1 : d.opacity,
        side: d.side || THREE.FrontSide,
      });
      const im = new THREE.InstancedMesh(d.geo, mat, count);
      im.castShadow = o.shadow !== false && d.shadow !== false;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.name = 'life-' + (d.name || ('part' + i));
      scene.add(im);
      this.meshes.push(im);
    }
    this._b = new THREE.Matrix4(); this._l = new THREE.Matrix4(); this._t = new THREE.Matrix4();
    this._j = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(0, 0, 0, 'YXZ');
    this._v = new THREE.Vector3(); this._s = new THREE.Vector3(); this._c = new THREE.Color();
    for (let i = 0; i < count; i++) this.hide(i);
    this.dirty = true;
  }
  /** start an instance: composes the animal transform into rig._b and returns it */
  body(x, y, z, yaw, s) {
    this._v.set(x, y, z); this._e.set(0, yaw, 0); this._q.setFromEuler(this._e);
    const k = s === undefined ? 1 : s;
    this._s.set(k, k, k);
    this._b.compose(this._v, this._q, this._s);
    return this._b;
  }
  /** like body() but with a full euler (naps, rolls, dives): R = Ry * Rx * Rz */
  bodyE(x, y, z, rx, ry, rz, s) {
    this._v.set(x, y, z); this._e.set(rx, ry, rz, 'YXZ'); this._q.setFromEuler(this._e);
    const k = s === undefined ? 1 : s;
    this._s.set(k, k, k);
    this._b.compose(this._v, this._q, this._s);
    return this._b;
  }
  /** like body() with a different scale per axis (squash and stretch) */
  bodyS(x, y, z, yaw, sx, sy, sz) {
    this._v.set(x, y, z); this._e.set(0, yaw, 0); this._q.setFromEuler(this._e);
    this._s.set(sx, sy, sz);
    this._b.compose(this._v, this._q, this._s);
    return this._b;
  }
  /** a joint matrix: parent * translate * rotate (one level of nesting) */
  joint(m, px, py, pz, rx, ry, rz) {
    this._v.set(px, py, pz); this._e.set(rx, ry, rz); this._q.setFromEuler(this._e);
    this._s.set(1, 1, 1);
    this._l.compose(this._v, this._q, this._s);
    this._j.multiplyMatrices(m, this._l);
    return this._j;
  }
  /** write part k of instance i: m * translate * rotate * scale */
  part(k, i, m, px, py, pz, rx, ry, rz, sx, sy, sz) {
    this._v.set(px, py, pz); this._e.set(rx, ry, rz); this._q.setFromEuler(this._e);
    this._s.set(sx, sy, sz);
    this._l.compose(this._v, this._q, this._s);
    this._t.multiplyMatrices(m, this._l);
    this.meshes[k].setMatrixAt(i, this._t);
    this.dirty = true;
  }
  hide(i) { for (let k = 0; k < this.meshes.length; k++) this.meshes[k].setMatrixAt(i, _zero); this.dirty = true; }
  /**
   * Per-instance colour.  Meshes whose def says `noTint: true` (a red comb, a
   * yellow bill, a dark mane) are skipped, so a coat tint can never turn them
   * into mud - round 5, P0-1.
   */
  tint(i, r, g, b) {
    this._c.setRGB(r, g, b);
    for (let k = 0; k < this.meshes.length; k++) {
      if (this.defs[k].noTint) continue;
      const im = this.meshes[k];
      im.setColorAt(i, this._c);
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
  /**
   * tint() plus the round-6 sun bias: `yaw` is the animal's facing, and the
   * sun side of the herd comes out warmer and the far side cooler and darker
   * (DESIGN 24.2 #3).  Same cost as tint(), one call.
   */
  tintS(i, yaw, r, g, b) {
    const s = sunBias(-Math.sin(yaw), -Math.cos(yaw));
    this._c.setRGB(r * s.r, g * s.g, b * s.b);
    for (let k = 0; k < this.meshes.length; k++) {
      if (this.defs[k].noTint) continue;
      const im = this.meshes[k];
      im.setColorAt(i, this._c);
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
  flush() {
    if (!this.dirty) return;
    for (let k = 0; k < this.meshes.length; k++) this.meshes[k].instanceMatrix.needsUpdate = true;
    this.dirty = false;
  }
  setVisible(v) { for (let k = 0; k < this.meshes.length; k++) this.meshes[k].visible = v; }
}

// ---------- one shared contact-shadow pool for every animal ----------
/**
 * A soft radial disc, so a contact decal is an ellipse of shadow and not a
 * square tile (round 5, P0-2: "everything sits in the ground with a dark
 * contact line").  The alpha ramp reaches the edge of the 1x1 plane, so the
 * visible radius is half the scale the caller passes.
 */
let _discTex = null;
export function discTexture() {
  if (_discTex) return _discTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.95)');
  grd.addColorStop(0.45, 'rgba(0,0,0,0.72)');
  grd.addColorStop(0.75, 'rgba(0,0,0,0.30)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _discTex = new THREE.CanvasTexture(c);
  return _discTex;
}
/**
 * Round 6 (DESIGN 24.2 #4, "a contact line").  The round-5 decal was a dark
 * disc alpha-blended at 0.34 and it was INVISIBLE: measured on the yard at
 * golden hour the ground is already lum 65 and blending 34 % of a lum-44 colour
 * onto it moves it by seven units, which no eye finds (shots/farm-050647-*).
 *
 * This one is a MULTIPLY mask instead: an opaque texture whose RGB runs from
 * 0x74 (0.45) at the centre to white at the rim, drawn with MultiplyBlending.
 * The ground under an animal is multiplied by up to 0.45 - lum 65 to 29 - so the
 * contact reads on dirt, on grass and on straw alike, and it is a shadow and not
 * an albedo, so it does not break the "#2a2a2a or nothing darker" rule.
 */
/**
 * ROUND 8 (b131, DESIGN 26.8) - **the soft water ring.**
 *
 * The old fishing ripple was a `RingGeometry(0.74, 1, 24)` scaled up to 3.8 m
 * with a hard annulus and additive white at 0.85 opacity: a painted white
 * spiral lying on land's water (shots/farm-062521-58660-01.png), which is
 * exactly what land measured and asked me to kill in API.md round 7.
 *
 * This is a 128x128 canvas instead: a radial ramp that is zero at the centre,
 * peaks at 62 percent of the radius and falls to zero at the rim, with a little
 * per-angle noise so the annulus is never a perfect circle. Drawn additively at
 * low alpha it reads as a ring of light ON the water and not as a decal ON the
 * photograph. The rim is soft on both sides, so there is no straight edge.
 */
let _ringTex = null;
export function ringTexture() {
  if (_ringTex) return _ringTex;
  const N = 128;
  const c = document.createElement('canvas');
  c.width = N; c.height = N;
  const g = c.getContext('2d');
  const img = g.createImageData(N, N);
  const d = img.data;
  /**
   * The wobble is a sum of three SINES of the angle, not 64 random bins.
   * Round 8 first attempt used 64 independent random radii and the ring came
   * out as a dandelion - 64 radial spokes, because neighbouring bins jumped by
   * up to 28 percent and the eye reads that as lines radiating from the centre.
   * Three low harmonics (1, 2 and 3 cycles per turn, a few percent each) make a
   * genuinely wonky circle with no straight edge and no spokes.
   */
  const H = [0.040, 0.026, 0.016];
  const P = [0.7, 2.1, 4.3];
  /** smoothstep, used for both shoulders of the bell below */
  const sm = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1;
      const r = Math.sqrt(dx * dx + dy * dy);
      const a = Math.atan2(dy, dx);
      let w = 1;
      for (let k = 0; k < 3; k++) w += H[k] * Math.sin(a * (k + 1) + P[k] * 6.0);
      const rr = r / w;
      /**
       * ROUND 13 (F15): a SOFT BELL, not a narrow annulus.  Round 8's ramp ran
       * 0.42 -> 0.66 -> 0.94, a band half a metre wide on the water with a
       * fairly hard peak, and additive white over land's dark blue rendered as
       * a drawn white circle (the orchestrator's `farm-120459-36155-01.png`).
       * Now the ring is the product of two wide smoothsteps - rising from 0.16
       * to the peak at 0.62 and falling to nothing at 1.0 - so there is no
       * edge on either side of the band and the brightest pixel is a broad
       * glow of light on the water rather than an outline.
       */
      const v = sm((rr - 0.16) / 0.46) * (1 - sm((rr - 0.62) / 0.38));
      const i4 = (y * N + x) * 4;
      d[i4] = 255; d[i4 + 1] = 255; d[i4 + 2] = 255;
      d[i4 + 3] = (v * 255) | 0;
    }
  }
  g.putImageData(img, 0, 0);
  _ringTex = new THREE.CanvasTexture(c);
  _ringTex.colorSpace = THREE.SRGBColorSpace;
  return _ringTex;
}

let _contactTex = null;
export function contactTexture() {
  if (_contactTex) return _contactTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0.00, '#4e4a46');
  grd.addColorStop(0.38, '#6a655e');
  grd.addColorStop(0.68, '#b0aaa0');
  grd.addColorStop(1.00, '#ffffff');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _contactTex = new THREE.CanvasTexture(c);
  return _contactTex;
}
export class Contacts {
  constructor(scene, cap) {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({
      color: 0xffffff, map: contactTexture(), transparent: true,
      // three.js r187: MultiplyBlending WITHOUT premultipliedAlpha is an error()
      // every frame - it wants blendFuncSeparate(DST_COLOR, ONE_MINUS_SRC_ALPHA)
      blending: THREE.MultiplyBlending, premultipliedAlpha: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(g, m, cap);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.renderOrder = 2;
    this.mesh.name = 'life-contacts';
    scene.add(this.mesh);
    this.cap = cap; this.n = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3(); this._s = new THREE.Vector3(); this._e = new THREE.Euler();
    for (let i = 0; i < cap; i++) this.mesh.setMatrixAt(i, _zero);
    this.dirty = true;
  }
  slot() { return this.n < this.cap ? this.n++ : -1; }
  set(i, x, y, z, sx, sz, yaw) {
    if (i < 0) return;
    this._v.set(x, y, z); this._e.set(0, yaw || 0, 0); this._q.setFromEuler(this._e);
    this._s.set(sx, 1, sz);
    this._m.compose(this._v, this._q, this._s);
    this.mesh.setMatrixAt(i, this._m);
    this.dirty = true;
  }
  hide(i) { if (i >= 0) { this.mesh.setMatrixAt(i, _zero); this.dirty = true; } }
  reset() { this.n = 0; }
  flush() { if (this.dirty) { this.mesh.instanceMatrix.needsUpdate = true; this.dirty = false; } }
}

// ---------- additive point pools: fireflies, pollen motes, egg twinkle ----------
let _glowTex = null;
let _sparkTex = null;
/**
 * Two point sprites.  `glow()` is the soft round halo (an egg twinkle, a lamp);
 * `spark()` is a tight bright disc with a soft rim.  The spark exists because a
 * 0.045 m point drawn with the round halo is one sub-pixel speck - DESIGN 21.1
 * asks the fireflies to be 0.045 additive warm points, and with the halo they
 * were simply not there.  With the spark the visible dot IS about 0.045 m.
 */
export function glowTexture(spark) {
  if (spark) {
    if (_sparkTex) return _sparkTex;
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.55, 'rgba(255,255,255,0.92)');
    grd.addColorStop(0.78, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    _sparkTex = new THREE.CanvasTexture(c);
    _sparkTex.colorSpace = THREE.SRGBColorSpace;
    return _sparkTex;
  }
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.5)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}

export class PointPool {
  constructor(scene, cap, size, color, opts) {
    const o = opts || EMPTY;
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    for (let i = 0; i < cap; i++) this.pos[i * 3 + 1] = -9999;
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.colAttr = new THREE.BufferAttribute(this.col, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('color', this.colAttr);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const m = new THREE.PointsMaterial({
      size: size, map: glowTexture(!!o.spark), vertexColors: true, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false,
      sizeAttenuation: o.attenuate !== false,
      opacity: o.opacity === undefined ? 1 : o.opacity,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.name = 'life-points-' + cap;
    scene.add(this.points);
    this.geo = g; this.mat = m; this.dirty = true;
    /**
     * ROUND 8 BUG FIX (b131).  This used to be
     *   this.r = (color >> 16 & 255) / 255; ...
     * i.e. the SRGB 0..1 channel written straight into a LINEAR vertex-colour
     * attribute.  The renderer converts linear -> sRGB on output, so a firefly
     * asked for as #ffd98a came out as rgb(255,239,195) - a pale cream, and with
     * the bloom on top, a WHITE DOT.  That is the whole of "the fireflies are
     * white dots that read as snow" (DESIGN 26.8).  Now the hex goes through
     * s2l() exactly like every cube colour in this file, so #ffd98a renders as
     * #ffd98a.  Every pool in life (motes, fireflies, egg twinkle, crow chaff)
     * gets the intended colour back.
     */
    const c0 = shade(color, 0, 1);
    this.r = c0[0]; this.g = c0[1]; this.b = c0[2];
  }
  set(i, x, y, z, k) {
    const a = i * 3;
    this.pos[a] = x; this.pos[a + 1] = y; this.pos[a + 2] = z;
    const f = k === undefined ? 1 : k;
    this.col[a] = this.r * f; this.col[a + 1] = this.g * f; this.col[a + 2] = this.b * f;
    this.dirty = true;
  }
  rgb(i, x, y, z, r, g, b) {
    const a = i * 3;
    this.pos[a] = x; this.pos[a + 1] = y; this.pos[a + 2] = z;
    this.col[a] = r; this.col[a + 1] = g; this.col[a + 2] = b;
    this.dirty = true;
  }
  hide(i) { const a = i * 3; this.col[a] = 0; this.col[a + 1] = 0; this.col[a + 2] = 0; this.dirty = true; }
  hideAll() { for (let i = 0; i < this.col.length; i++) this.col[i] = 0; this.dirty = true; }
  flush() {
    if (!this.dirty) return;
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.dirty = false;
  }
}

// ---------- flat instanced quads: ripples, straw nests, honey jars ----------
export class QuadPool {
  constructor(scene, cap, geo, mat, renderOrder) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.renderOrder = renderOrder === undefined ? 2 : renderOrder;
    this.mesh.castShadow = false; this.mesh.receiveShadow = false;
    scene.add(this.mesh);
    this.cap = cap;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3(); this._s = new THREE.Vector3(); this._e = new THREE.Euler();
    this._c = new THREE.Color();
    for (let i = 0; i < cap; i++) this.mesh.setMatrixAt(i, _zero);
    this.dirty = true;
  }
  set(i, x, y, z, sx, sz, yaw, tilt) {
    this._v.set(x, y, z); this._e.set(tilt || 0, yaw || 0, 0); this._q.setFromEuler(this._e);
    this._s.set(sx, 1, sz);
    this._m.compose(this._v, this._q, this._s);
    this.mesh.setMatrixAt(i, this._m);
    this.dirty = true;
  }
  tint(i, r, g, b) {
    this._c.setRGB(r, g, b);
    this.mesh.setColorAt(i, this._c);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  hide(i) { this.mesh.setMatrixAt(i, _zero); this.dirty = true; }
  flush() { if (this.dirty) { this.mesh.instanceMatrix.needsUpdate = true; this.dirty = false; } }
}
