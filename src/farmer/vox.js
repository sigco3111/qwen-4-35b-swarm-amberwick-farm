/* =====================================================================
   games/farm/src/farmer/vox.js     owner: farmer

   Chunky voxel building blocks, shared by tools.js (the scythe) and
   avatar.js (the farmer). Every part is a box with a baked vertex colour
   and a little per-cube jitter, and a whole limb or prop is merged into
   one mesh so a character costs a handful of draw calls instead of thirty.

   Build time only - nothing in here runs per frame.
===================================================================== */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const COL = {
  wood: 0x7a5a3a,
  woodDark: 0x54402a,
  straw: 0xe0c060,
  strawDark: 0xb99a44,
  band: 0x8a6a45,
  steel: 0xc8ccd2,
  edge: 0x59606b,
  shirt: 0xb8453a,
  overall: 0x3f5a8a,
  skin: 0xe8b48a,
  boot: 0x4a3626,
  hair: 0x6a4a2a,
  eye: 0x3a2c20,
  sack: 0xc8a86a,
  lantern: 0xffcf8a,
  gold: 0xffd75e,
};

const _c = new THREE.Color();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3(0, 0, 1);
const _q1 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();

/* vertex colours are linear-space; setHex converts from sRGB for us */
export function paint(g, hex, seed) {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  _c.setHex(hex);
  const j = 1 + ((((seed || 1) * 37) % 11) - 5) * 0.016;
  const r = _c.r * j;
  const gg = _c.g * j;
  const b = _c.b * j;
  for (let i = 0; i < n; i++) { arr[i * 3] = r; arr[i * 3 + 1] = gg; arr[i * 3 + 2] = b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/* a box added to a part list: size, position, euler, colour */
export function box(list, w, h, d, x, y, z, rx, ry, rz, hex, seed) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rz) g.rotateZ(rz);
  if (ry) g.rotateY(ry);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  paint(g, hex, seed);
  list.push(g);
  return g;
}

/* ROUND 10 (b141): a turned solid - a cylinder, a cone or a frustum along
   +Y, painted and pushed onto a part list. The farmer's straw hat needs
   round solids: a brim that curves down at its edge and a crown that is
   domed cannot be built out of axis-aligned boxes without reading as two
   plates (DESIGN 28.1 #6). Build time only, like everything else here. */
export function cyl(list, rTop, rBot, h, x, y, z, seg, hex, seed) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg || 12, 1, false);
  g.translate(x, y, z);
  paint(g, hex, seed);
  list.push(g);
  return g;
}

/* a chunky limb (or any strut) from a to b */
export function limb(list, ax, ay, az, bx, by, bz, w, hex, seed, w2) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.01;
  const g = new THREE.BoxGeometry(w2 || w, w, len);
  _v1.set(dx / len, dy / len, dz / len);
  _q1.setFromUnitVectors(_v2, _v1);
  _m1.makeRotationFromQuaternion(_q1);
  _m1.setPosition((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  g.applyMatrix4(_m1);
  paint(g, hex, seed);
  list.push(g);
  return g;
}

export function lambert(vertexColors) {
  return new THREE.MeshLambertMaterial({ vertexColors: !!vertexColors, flatShading: true });
}

/* ---------------------------------------------------------------------
   Baked shading for the first person viewmodel (round 4, c44).

   A viewmodel hangs off the camera, so the lights of the world reach it
   too - and the night lantern at the farmer's belt is 0.9 m from it, which
   blew the scythe out to a glowing orange ribbon at t = 0.92 (c36 / c44).
   Lights cannot be masked per object in three.js, so the viewmodel is drawn
   with an UNLIT material and its shading is baked into the vertex colours
   here: one directional term per face plus an ambient floor. Zero lights
   touch it, zero emissive, and `material.color` is then a single dial I
   turn with the time of day.
--------------------------------------------------------------------- */
const _sd = new THREE.Vector3();

/** Multiply a painted geometry's vertex colours by a baked face light. */
export function shade(g, lx, ly, lz, amb) {
  const nrm = g.attributes.normal;
  const col = g.attributes.color;
  if (!nrm || !col) return g;
  _sd.set(lx, ly, lz);
  if (_sd.lengthSq() > 0) _sd.normalize();
  const a = amb === undefined ? 0.42 : amb;
  const arr = col.array;
  for (let i = 0; i < nrm.count; i++) {
    const d = nrm.getX(i) * _sd.x + nrm.getY(i) * _sd.y + nrm.getZ(i) * _sd.z;
    const k = a + (1 - a) * (d > 0 ? d : 0);
    arr[i * 3] *= k;
    arr[i * 3 + 1] *= k;
    arr[i * 3 + 2] *= k;
  }
  col.needsUpdate = true;
  return g;
}

/** Shade every geometry of a part list before it is merged. */
export function shadeList(list, lx, ly, lz, amb) {
  for (let i = 0; i < list.length; i++) shade(list[i], lx, ly, lz, amb);
  return list;
}

/** The viewmodel material: unlit, vertex coloured, never emissive. */
export function basicVC() {
  return new THREE.MeshBasicMaterial({ vertexColors: true });
}

/* ---------------------------------------------------------------------
   ROUND 7 (c77, DESIGN 25.3 #5). A warm rim from BELOW.

   The viewmodel is unlit, so the only honest light on it at night is the
   lantern at the farmer's belt - which hangs BELOW and behind it. Baking a
   downward warm term into the vertex colours puts a warm edge on every
   underside (the snath's belly, the cuffs, the blade's spine, the knuckles'
   lower faces) at every hour; by day it reads as bounce off warm ground, and
   at night - where tools.viewTint() drops material.color to a dim amber -
   that edge is the whole read, and it is the reason the tool stops looking
   like a noon-lit silver chip pasted over a black field.
--------------------------------------------------------------------- */
export function underRim(g, hex, amount) {
  const nrm = g.attributes.normal;
  const col = g.attributes.color;
  if (!nrm || !col) return g;
  _c.setHex(hex);
  const arr = col.array;
  for (let i = 0; i < nrm.count; i++) {
    const d = -nrm.getY(i);                 /* 1 on a down-facing face */
    if (d <= 0) continue;
    const k = amount * d * d;
    arr[i * 3] += _c.r * k;
    arr[i * 3 + 1] += _c.g * k;
    arr[i * 3 + 2] += _c.b * k;
  }
  col.needsUpdate = true;
  return g;
}

/** underRim over a whole part list. */
export function underRimList(list, hex, amount) {
  for (let i = 0; i < list.length; i++) underRim(list[i], hex, amount);
  return list;
}

/* ---------------------------------------------------------------------
   ROUND 13 (F11). A point light baked into the vertex colours.

   underRim() adds a warm term to every down-facing face at a constant
   strength, which reads as "orange paint" rather than as a lamp: a real
   lantern at the farmer's belt is a POINT, so its light falls off with
   distance and only the faces near it get it. This adds colour *
   strength * (1 - d/range)^2 for each vertex, d measured from the lamp
   position in the SAME space as the geometry (model metres for the
   scythe). Baked at build time, so it costs nothing per frame, and it is
   the spatial half of the night read: tools.js then turns the whole
   viewmodel down to a dim amber with material.color, and what survives
   brightest is exactly the part of the tool the lantern can reach.
--------------------------------------------------------------------- */
export function lanternTerm(g, lx, ly, lz, hex, strength, range) {
  const nrm = g.attributes.normal;
  const col = g.attributes.color;
  if (!col) return g;
  _c.setHex(hex);
  const pos = g.attributes.position;
  const arr = col.array;
  const r2 = range * range;
  for (let i = 0; i < pos.count; i++) {
    const dx = pos.getX(i) - lx;
    const dy = pos.getY(i) - ly;
    const dz = pos.getZ(i) - lz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r2) continue;
    const f = 1 - Math.sqrt(d2) / range;
    /* a face only catches the lamp on the side it points: one Lambert
       term against the lamp direction keeps the falloff physical */
    let k = strength * f * f;
    if (nrm) {
      const d = nrm.getX(i) * (-dx) + nrm.getY(i) * (-dy) + nrm.getZ(i) * (-dz);
      const l = Math.sqrt(d2) || 1;
      k *= d > 0 ? (0.35 + 0.65 * (d / l)) : 0.18;
    }
    arr[i * 3] += _c.r * k;
    arr[i * 3 + 1] += _c.g * k;
    arr[i * 3 + 2] += _c.b * k;
  }
  col.needsUpdate = true;
  return g;
}

/** lanternTerm over a whole part list. */
export function lanternList(list, lx, ly, lz, hex, strength, range) {
  for (let i = 0; i < list.length; i++) lanternTerm(list[i], lx, ly, lz, hex, strength, range);
  return list;
}

/* ---------------------------------------------------------------------
   A soft radial glow, drawn in code (no images, PROMPT 14). Used as the
   lantern halo on the farmer's belt so the lamp reads as a light source
   from every camera angle, not just the side it faces.
--------------------------------------------------------------------- */
let _glowTex = null;
export function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0.00, 'rgba(255,220,160,0.90)');
  grd.addColorStop(0.30, 'rgba(255,176,94,0.42)');
  grd.addColorStop(0.65, 'rgba(255,150,70,0.12)');
  grd.addColorStop(1.00, 'rgba(255,140,60,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  if ('colorSpace' in _glowTex) _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}

/* ---------------------------------------------------------------------
   The lantern's ground pool (round 6, b95). A radial warm gradient with a
   DEFINED edge: bright at the centre, a slow fall through the middle third
   and then a quick step to nothing in the last 18 % of the radius. A point
   light alone cannot do that - three.js distance attenuation is a smooth
   1/d^decay with a soft window, so a 9 m lamp paints a formless wash (that
   was the round 5 complaint). Laid flat on the ground under the farmer and
   additively blended, it is the ellipse with the visible rim; the point
   light still does the three-dimensional lift on him and on anything he
   stands next to. Only ever drawn at night (the opacity is the night
   amount), so it cannot tint a golden-hour frame.
--------------------------------------------------------------------- */
let _poolTex = null;
export function poolTexture() {
  if (_poolTex) return _poolTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  /* ROUND 6, second pass (b95). The first pass was a hot orange DISC: the
     peak alpha was 0.60 on a near-black ground, so the tone mapper clipped
     the middle of the pool flat and the grade's saturation turned it into
     an orange sticker (measured lum 120 inside, and a hard rim). Now the
     centre is a warm WHITE at a third of the alpha - so the pool peaks
     around lum 60 and keeps a gradient - and the quad runs out to 6 m with
     a faint skirt past the visible 8.6 m rim, which is what lifts the
     ground JUST outside the pool out of the 1-9 range without washing the
     whole bottom half of the frame again. */
  /* Third pass. Measured against the frame: the first two passes put the
     ground at 2.5 m inside the pool at lum 120-143, because additive light
     on land's near-black night ground (lum 2-9 outside the pool) clips
     straight through the tone mapper. The alphas below are the ones that
     put 2.5 m at ~65, the 4.3 m rim at ~35 and the 5-6.5 m ring at ~15-25,
     with a step down to nothing at 7.5 m. The quad is 15 m across; the
     VISIBLE warm ellipse is the inner 8.7 m of it. */
  /* ROUND 7 (c77, DESIGN 25.4 row 9). Fourth pass, and the quad is now
     20 m across so the profile below is readable in METRES: stop i sits at
     i/10 of the radius = i metres. Round 6's profile had its knee at 3.9 m
     and then fell off a cliff, which is why the orchestrator's two 5 m
     probes (one each side of the farmer, at radii 4.1 m and 4.7 m) read 37
     and 15.6 - not an asymmetric light, a profile with a cliff in it. Row 9
     asks for a SMOOTH fall: over 55 at 2 m, 22-32 at 5 m, under 12 at 9 m.
     These stops are the ones that land 2 m at ~62, 4 m at ~33, 5 m at ~27,
     7 m at ~15 and 9 m at ~8, with no step anywhere. The colour walks from
     a warm white at the core to a deep amber at the rim so the pool has a
     hue as well as a value ramp. */
  /* ROUND 19 (G4). Round 7's ladder walked the hue from a warm WHITE at the core to a deep AMBER at
     the rim - rgba(204,136,78) is 62% saturated - and additive light on land's near-black night
     ground pushes that rim past the tone mapper's knee, so the pool read as "a flat saturated ORANGE
     slab" (farm-161833-33514-02). Row G4 asks for warm but LESS saturated than the day yard, which
     is a tan around 30%. Every stop outside the core has lost ~40% of its saturation and kept its
     hue: the pool is still a warm lamplight, it is no longer an orange sticker, and the alphas -
     the part that actually sets the luminance profile - are untouched, so the measured 2 m / 5 m /
     9 m values round 7 tuned still hold. */
  grd.addColorStop(0.00, 'rgba(255,246,226,0.072)');
  grd.addColorStop(0.10, 'rgba(255,243,220,0.070)');   /* 1 m */
  grd.addColorStop(0.20, 'rgba(253,236,210,0.060)');   /* 2 m  -> over 55 */
  grd.addColorStop(0.30, 'rgba(250,230,200,0.037)');   /* 3 m */
  grd.addColorStop(0.40, 'rgba(246,222,190,0.029)');   /* 4 m */
  grd.addColorStop(0.50, 'rgba(240,210,176,0.028)');   /* 5 m  -> 22-32 */
  grd.addColorStop(0.60, 'rgba(234,200,166,0.023)');   /* 6 m */
  grd.addColorStop(0.70, 'rgba(228,192,158,0.015)');   /* 7 m  -> ~15 */
  grd.addColorStop(0.80, 'rgba(222,184,150,0.010)');   /* 8 m */
  grd.addColorStop(0.90, 'rgba(218,178,144,0.004)');   /* 9 m  -> under 12 */
  grd.addColorStop(1.00, 'rgba(214,172,138,0)');       /* 10 m */
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  _poolTex = new THREE.CanvasTexture(c);
  if ('colorSpace' in _poolTex) _poolTex.colorSpace = THREE.SRGBColorSpace;
  return _poolTex;
}

/* merge a list of painted geometries into one mesh */
export function assemble(list, mat, shadow) {
  let g = null;
  try { g = mergeGeometries(list, false); } catch (e) { g = null; }
  if (g) {
    for (let i = 0; i < list.length; i++) list[i].dispose();
    const m = new THREE.Mesh(g, mat);
    m.castShadow = shadow !== false;
    m.receiveShadow = false;
    return m;
  }
  const grp = new THREE.Group();
  for (let i = 0; i < list.length; i++) {
    const m = new THREE.Mesh(list[i], mat);
    m.castShadow = shadow !== false;
    grp.add(m);
  }
  return grp;
}

/* one box, one mesh - for the few parts that must move on their own */
export function single(w, h, d, x, y, z, hex, seed, mat) {
  const list = [];
  box(list, w, h, d, 0, 0, 0, 0, 0, 0, hex, seed);
  const m = assemble(list, mat || lambert(true), false);
  m.position.set(x, y, z);
  return m;
}

export function disposeMesh(m) {
  if (m.geometry) m.geometry.dispose();
}
