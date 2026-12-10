// vox.js - owner: land
// Chunky voxel building blocks. Everything static is accumulated as little transformed boxes with
// a per-cube colour jitter and merged into ONE mesh, so the whole farm costs a handful of draw
// calls. Materials are shared across files.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* deterministic little RNG so the farm looks the same every load */
let seed = 20261209;
export function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
export function rrange(a, b) { return a + (b - a) * rnd(); }
export function setSeed(s) { seed = s >>> 0; }

/* ------------------------------------------------------------ materials */
export const MAT = {
  // every static prop, tree, fence and building: one draw call each mesh
  solid: new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  // window panes: dark by day, warm at night (emissive is driven by light.js/index.js)
  glass: new THREE.MeshLambertMaterial({
    color: new THREE.Color('#33465c'), emissive: new THREE.Color('#000000'), flatShading: true,
  }),
  // lit lamp heads and lanterns
  lamp: new THREE.MeshLambertMaterial({
    color: new THREE.Color('#d8cfae'), emissive: new THREE.Color('#000000'), flatShading: true,
  }),
  water: null, // filled in by water.js
};

const _c = new THREE.Color();

/* ---------------------------------------------------------------- Vox */
export class Vox {
  constructor() { this.parts = []; }

  _add(g, hex, jitter) {
    const geo = g.index ? g.toNonIndexed() : g;
    if (geo !== g) g.dispose();
    _c.set(hex);
    if (jitter) _c.multiplyScalar(1 + (rnd() - 0.5) * jitter);
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.parts.push(geo);
    return this;
  }

  /** axis-aligned box. x,z = centre, y = the base it sits on, w/d = footprint, h = height. */
  box(x, y, z, w, h, d, hex, ry = 0, jitter = 0.10) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (ry) g.rotateY(ry);
    g.translate(x, y + h / 2, z);
    return this._add(g, hex, jitter);
  }

  /** box with a full rotation (rx, ry, rz) about its own centre at (x,y,z). */
  boxR(x, y, z, w, h, d, hex, rx = 0, ry = 0, rz = 0, jitter = 0.10) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    return this._add(g, hex, jitter);
  }

  /** cylinder, y = base. */
  cyl(x, y, z, rt, rb, h, seg, hex, jitter = 0.10) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg);
    g.translate(x, y + h / 2, z);
    return this._add(g, hex, jitter);
  }

  /** cylinder lying on its side (axis along X or Z). */
  cylX(x, y, z, r, len, seg, hex, jitter = 0.10) {
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.rotateZ(Math.PI / 2);
    g.translate(x, y, z);
    return this._add(g, hex, jitter);
  }

  cylZ(x, y, z, r, len, seg, hex, jitter = 0.10) {
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.rotateX(Math.PI / 2);
    g.translate(x, y, z);
    return this._add(g, hex, jitter);
  }

  /** chunky low-poly ball (tree crowns, bales, bushes). */
  ball(x, y, z, r, hex, detail = 0, jitter = 0.12) {
    const g = new THREE.IcosahedronGeometry(r, detail);
    g.translate(x, y, z);
    return this._add(g, hex, jitter);
  }

  /** a flat quad lying on the ground (contact shadows, puddles, spilled grain). */
  pad(x, y, z, w, d, hex, ry = 0) {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    return this._add(g, hex, 0);
  }

  get count() { return this.parts.length; }

  /** merge everything into one mesh. */
  build(name, mat = MAT.solid, cast = true, receive = true) {
    const geo = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    ensureColor(geo);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = cast;
    m.receiveShadow = receive;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    return m;
  }
}

/**
 * A vertexColors material rendering a geometry with NO color attribute comes out pure black in
 * WebGL (the missing attribute reads as 0,0,0). Round 3 saw big black boxes in third person; this
 * guard makes every merged geometry carry a colour, so a missing one can never show as black.
 */
export function ensureColor(geo) {
  if (geo.getAttribute('color')) return geo;
  const n = geo.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  a.fill(1);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

/** Merge several Vox objects (or meshes) into one. */
export function mergeMeshes(list, name, mat = MAT.solid) {
  const geos = [];
  for (const m of list) {
    if (!m) continue;
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrix);
    ensureColor(g);
    geos.push(g.index ? g.toNonIndexed() : g);
  }
  const geo = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  ensureColor(geo);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* -------------------------------------------------- soft contact shadows */
let _shadowTex = null;
function softShadowTexture() {
  if (_shadowTex) return _shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grd.addColorStop(0, 'rgba(24,18,10,0.60)');
  grd.addColorStop(0.55, 'rgba(24,18,10,0.34)');
  grd.addColorStop(1, 'rgba(24,18,10,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  _shadowTex = new THREE.CanvasTexture(c);
  _shadowTex.colorSpace = THREE.SRGBColorSpace;
  return _shadowTex;
}

MAT.contact = new THREE.MeshBasicMaterial({
  map: softShadowTexture(), transparent: true, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
});

/** Collects soft dark quads under everything that stands on the ground. */
export class Pads {
  constructor() { this.parts = []; }
  add(x, z, w, d, y = 0.035) {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    g.translate(x, y, z);
    this.parts.push(g);
    return this;
  }
  build(name = 'contact') {
    if (!this.parts.length) return null;
    const geo = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, MAT.contact);
    m.name = name;
    /* ROUND 5 (c40). This was renderOrder 1, the SAME order as the yard's base dirt decal, and the
       yard detail layer is order 2 - so every contact shadow under a building inside the yard was
       drawn FIRST and then painted over by the dirt. That is why the orchestrator could not see a
       contact shadow under the barn, the shed, the stall or the trailer in round 4. Order 4 puts
       them above every ground decal (yard 1-2, lanes 2, field soil 3) and above the water (3). */
    m.renderOrder = 4;
    m.receiveShadow = false;
    m.castShadow = false;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    return m;
  }
}

/* ------------------------------------------------------- light haloes
   Round 2: a lamp or a window that is only an emissive box disappears at 40 m at night. These are
   additive camera-facing quads parked on top of every light source, so the yard lamp, the barn
   lantern and the farmhouse windows read as a warm glow from across the valley. One shared
   material, so the whole set fades in and out with a single opacity write. */
let _glowTex = null;
function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0.00, 'rgba(255,236,190,1)');
  grd.addColorStop(0.18, 'rgba(255,214,140,0.62)');
  grd.addColorStop(0.45, 'rgba(255,180,96,0.20)');
  grd.addColorStop(1.00, 'rgba(255,160,70,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}

/** list = [{ x, y, z, s }] in world space. Returns { group, mat }. */
export function makeGlows(list, maxPx) {
  const mat = new THREE.SpriteMaterial({
    map: glowTexture(), color: 0xffffff, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  const group = new THREE.Group();
  group.name = 'glows';
  /* ROUND 10 (g8, DESIGN 28.1 #5): "at night the yard lamp is a 200 px bokeh disc". The halo IS
     mine, not core's bloom: the yard lamp's glow sprite is `s: 6.5` WORLD metres, and a sprite's
     pixel size is 1/d, so at 20 m it covers 6.5 / (2*20*tan(35deg)) * 720 = 167 px and at 12 m it
     covers 280 px. shots/farm-075056-49187-02.png is that disc. `capPx` (default 60) clamps every
     halo to that many pixels by shrinking its world scale with distance - a halo is a glow, not an
     object, so it may be small; a 280 px additive disc may not. Called from worldcore every frame
     with the live camera; the scale write is one number per sprite and allocates nothing. */
  const capPx = maxPx == null ? 60 : maxPx;
  const sprites = [];
  for (const l of list) {
    const s = new THREE.Sprite(mat);
    s.position.set(l.x, l.y, l.z);
    s.scale.setScalar(l.s || 3);
    s.renderOrder = 6;
    s.userData.base = l.s || 3;
    group.add(s);
    sprites.push(s);
  }
  const _v = new THREE.Vector3();
  return {
    group, mat, sprites,
    /** shrink any halo that would cover more than `capPx` pixels of the frame */
    cap(camera, fovDeg, viewH) {
      const k = 2 * Math.tan((fovDeg || 70) * Math.PI / 360) / (viewH || 720);
      for (let i = 0; i < sprites.length; i++) {
        const s = sprites[i];
        const base = s.userData.base;
        const d = _v.copy(s.position).sub(camera.position).length();
        const cap = capPx * k * d;
        const want = cap < base ? cap : base;
        if (Math.abs(s.scale.x - want) > 0.01) s.scale.setScalar(want);
      }
    },
  };
}

/* --------------------------------------------------------- canvas bits */
/** A canvas texture with text, for signs, the chalkboard and the doghouse plate. */
export function textTexture(lines, opts = {}) {
  const w = opts.w || 256, h = opts.h || 128;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = opts.bg || '#6a4a2c';
  g.fillRect(0, 0, w, h);
  if (opts.frame) {
    g.strokeStyle = opts.frame; g.lineWidth = 8;
    g.strokeRect(6, 6, w - 12, h - 12);
  }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const n = lines.length;
  for (let i = 0; i < n; i++) {
    const L = lines[i];
    g.fillStyle = L.color || opts.fg || '#f2e7cf';
    g.font = (L.font || (i === 0 ? 'bold 30px' : 'bold 24px')) + ' Noto Serif KR, Georgia, serif';
    g.fillText(L.text, w / 2, h * ((i + 0.6) / (n + 0.2)));
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}