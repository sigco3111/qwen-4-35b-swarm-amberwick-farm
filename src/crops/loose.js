// loose.js - owner: crops
// Three pooled systems, all of them InstancedBufferGeometry + Mesh (never InstancedMesh, so the
// per-instance attributes stay ours and near/far can share buffers):
//   piles  - grain that has settled on the ground where a bit landed (cap 8 000, merged into
//            nearby piles so a cut swath leaves a readable scatter instead of thousands of slots)
//   fly    - the grain that gatherAt() has just taken: it arcs into the farmer over 0.25 s. The
//            whole arc is integrated on the GPU from (uTime - aT0), so update() does nothing.
//   carpet - a soft golden decal under heavily cut areas, one per 8 m cell, so a cut field reads
//            as harvested even before the loose grain is gathered.
// Nothing here allocates per frame.

import * as THREE from 'three';
import { dep, pal } from './deps.js';

// Round 3 (DESIGN 21.2 / 21.4): the pools grew because the Big Harvest bell now cuts every ripe
// clump of every open field at once (28 400 with `#all`) instead of a 9 000 clump budget.
// Round 3: 4 000 was NOT enough. The Big Harvest bell queues one pile per clump for 28 400 clumps;
// with a 1.0 m merge radius a whole-valley cut needs ~5 000 slots, so the ring wrapped and the last
// field's piles overwrote the first field's - `gatherAt` then found nothing where the player stood.
// 6 000 covers it with margin (6 000 x 4 tris = 24 000 triangles).
// ROUND 7 (row 10): 6000 -> 2400. A pile is 24 triangles, so 6000 piles are 144 000 triangles and
// immediately after a big swing in Home Wheat the frame measured 1 342 850 of the 1 300 000 cap.
// A fully cut home field merges into ~2 600 piles at the 1.0 m merge radius, so 2400 still covers a
// whole field with the oldest scatter recycled - the mown strip keeps its grain, the budget holds.
const PCAP = 2400;                // settled piles (they merge within MERGE, so this is a lot)
const FCAP = 256;
const CCAP = 512;                 // soil decals, one per 8 m cell
const CELL = 3;
const MERGE = 1.0;
const FLY_DUR = 0.25;

// state
const ST_FREE = 0, ST_PILE = 1, ST_FLY = 2;

let scene = null;
// piles
let pMesh = null, pGeo = null;
const px = new Float32Array(PCAP), py = new Float32Array(PCAP), pz = new Float32Array(PCAP);
const psz = new Float32Array(PCAP), pgrain = new Float32Array(PCAP);
const pgold = new Float32Array(PCAP), pkind = new Float32Array(PCAP), pst = new Uint8Array(PCAP);
let pw = 0, phigh = 0, pMin = -1, pMax = -1;
const grid = new Map();
// fly
let fMesh = null, fGeo = null;
const fStart = new Float32Array(FCAP * 3), fEnd = new Float32Array(FCAP * 3);
const fT0 = new Float32Array(FCAP), fDur = new Float32Array(FCAP), fSize = new Float32Array(FCAP);
const fGold = new Float32Array(FCAP), fKind = new Float32Array(FCAP);
let fw = 0, fhigh = 0, fMin = -1, fMax = -1;
// carpet
let cMesh = null, cGeo = null;
const cOff = new Float32Array(CCAP * 3), cScale = new Float32Array(CCAP), cAlpha = new Float32Array(CCAP);
const cells = new Map();
let cw = 0, chigh = 0, cMin = -1, cMax = -1;

let lastGather = -9;

const UNI = {
  time: { value: 0 },
  pile: { value: [new THREE.Color('#e8c15a'), new THREE.Color('#c9a45c'), new THREE.Color('#efe3c4'), new THREE.Color('#ffd75e')] },
};

/* ROUND 11 (A7) - the settled grain and the gather flight wear the crop's own colour, walked off
   `CROPS[crop].pal` exactly as bits.js does (see the comment there): four value shifts of table
   entries, all inside the crop's hue family, so a settled pile can never be the teal or green
   speck the round-10 cut floor carried. cut.js calls this when the clump changes field. */
function _hx(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function _mx(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
export function setPalette(crop) {
  const p = pal(crop);
  if (!p) return;
  const head = _hx(p.head), headLit = _hx(p.headLit), headDark = _hx(p.headDark), stalk = _hx(p.stalk);
  const S = THREE.SRGBColorSpace;
  const set = (c, i) => UNI.pile.value[i].setRGB(c[0] / 255, c[1] / 255, c[2] / 255, S);
  set(head, 0);
  set(_mx(stalk, head, 0.34), 1);
  set(_mx(headLit, head, 0.62), 2);
  set(_mx(head, headLit, 0.30), 3);
  /* ROUND 11 (A7/G2): the soil decal under a cut cell was #5f4a22 - near-black earth - which is
     right from the air and wrong at eye level: row G2 wants the mown floor at lum 70-120 hue 38-52
     and a black decal under every cut cell pulled the near floor box down to its darkest pixels.
     The decal is now the crop's straw walked to 75 % chroma and 82 % value: still clearly darker
     than the standing crop from 60 m (the swath stays legible) but a warm straw at eye level. */
  if (cMesh) {
    /* ROUND 17 (T3, row C1): the swath floor must be WARM STRAW for the rest of the day, not the
       grey-brown slab of round 16. Two moves: the walk goes halfway to headLit (the lit rung of the
       crop's own palette) instead of two thirds of the way from stalk to head, and the render factor
       goes 0.24 -> 0.34. Round 11's 0.42 was a pale tan slab because the decal is unlit; 0.34 of a
       WALKER is still clearly under the standing crop from the air (the swath stays legible) while
       at eye level it is straw, and the softTexture() mask under it keeps the edge soft. */
    const c = _mx(_mx(stalk, head, 0.45), headLit, 0.55);
    const l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const d = [l + (c[0] - l) * 0.82, l + (c[1] - l) * 0.82, l + (c[2] - l) * 0.82];
    /* ROUND 18 (T3, row C1): WARM STRAW, NOT GREY-TAN. Round 17 ran 0.46 of an 82%-chroma walk,
       which measured lum 81 hue 34 sat 0.43 on the swept floor - a grey-brown slab, and the same
       luminance as the unlit stubble above it, so neither read. The walk now keeps 92% of the
       crop's own chroma (a straw hex, not a mud hex) and the render factor goes to 0.62: the mown
       floor lands near lum 118 hue 40, clearly warm, still under the standing crop from the air
       (the swath stays legible) and clearly above the old slab at eye level. The soft noise edge is
       softTexture()'s own radial mask, unchanged. */
    const e = [l + (c[0] - l) * 0.92, l + (c[1] - l) * 0.92, l + (c[2] - l) * 0.92];
    cMesh.material.color.setRGB(e[0] / 255 * 0.74, e[1] / 255 * 0.74, e[2] / 255 * 0.74,
      THREE.SRGBColorSpace);
  }
}

// ------------------------------------------------------------------ shaders
const PILE_V = `
uniform float uTime;
uniform vec3 uP0;
uniform vec3 uP1;
uniform vec3 uP2;
uniform vec3 uP3;
attribute vec3 aOffset;
attribute float aRot;
attribute float aSize;
attribute float aGold;
attribute float aKind;
`;

const PILE_B = `
	float prc = cos( aRot ), prs = sin( aRot );
	vec3 plp = vec3( position.x * aSize, position.y * aSize, position.z * aSize );
	transformed = vec3( plp.x * prc - plp.z * prs, plp.y, plp.x * prs + plp.z * prc ) + aOffset;
	vec3 pcl = uP0;
	pcl = mix( pcl, uP1, step( 0.5, aKind ) );
	pcl = mix( pcl, uP2, step( 1.5, aKind ) );
	pcl = mix( pcl, uP3, aGold );
	pcl *= 1.0 + aGold * 0.45 * ( 0.5 + 0.5 * sin( uTime * 3.4 + aOffset.x * 2.1 + aOffset.z * 1.7 ) );
	vColor.rgb = pcl * ( 0.62 + 0.55 * vColor.rgb );
`;

const FLY_V = `
uniform float uTime;
uniform vec3 uP0;
uniform vec3 uP1;
uniform vec3 uP2;
uniform vec3 uP3;
attribute vec3 aStart;
attribute vec3 aEnd;
attribute float aT0;
attribute float aDur;
attribute float aSize;
attribute float aGold;
attribute float aKind;
`;

// replaces <project_vertex>: a screen facing billboard on an arc into the farmer
const FLY_B = `
	float ft = ( uTime - aT0 ) / max( aDur, 0.001 );
	if ( ft <= 0.0 || ft >= 1.0 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
	vec3 fp = mix( aStart, aEnd, ft );
	fp.y += sin( ft * 3.14159265 ) * ( 0.28 + length( aEnd - aStart ) * 0.09 );
	vec4 mvPosition = modelViewMatrix * vec4( fp, 1.0 );
	mvPosition.xy += position.xy * ( aSize * ( 1.0 - 0.45 * ft ) );
	gl_Position = projectionMatrix * mvPosition;
	vec3 fcl = uP0;
	fcl = mix( fcl, uP1, step( 0.5, aKind ) );
	fcl = mix( fcl, uP2, step( 1.5, aKind ) );
	fcl = mix( fcl, uP3, aGold );
	vColor.rgb = fcl * 1.35;
`;

const CARPET_V = `
attribute vec3 aOffset;
attribute float aScale;
attribute float aAlpha;
varying float vA;
`;
const CARPET_B = `
	transformed = aOffset + vec3( position.x * aScale, 0.0, position.z * aScale );
	vA = aAlpha;
`;
const CARPET_F_HEAD = 'varying float vA;\n';
const CARPET_F = 'diffuseColor.a *= vA;\n';

function injectPile(shader) {
  shader.uniforms.uTime = UNI.time;
  const c = UNI.pile.value;
  shader.uniforms.uP0 = { value: c[0] };
  shader.uniforms.uP1 = { value: c[1] };
  shader.uniforms.uP2 = { value: c[2] };
  shader.uniforms.uP3 = { value: c[3] };
  let v = shader.vertexShader;
  v = v.replace('#include <common>', '#include <common>\n' + PILE_V);
  v = v.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + PILE_B);
  shader.vertexShader = v;
}
function injectFly(shader) {
  shader.uniforms.uTime = UNI.time;
  const c = UNI.pile.value;
  shader.uniforms.uP0 = { value: c[0] };
  shader.uniforms.uP1 = { value: c[1] };
  shader.uniforms.uP2 = { value: c[2] };
  shader.uniforms.uP3 = { value: c[3] };
  let v = shader.vertexShader;
  v = v.replace('#include <common>', '#include <common>\n' + FLY_V);
  v = v.replace('#include <project_vertex>', FLY_B);
  shader.vertexShader = v;
}
function injectCarpet(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + CARPET_V)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + CARPET_B);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + CARPET_F_HEAD)
    .replace('#include <color_fragment>', '#include <color_fragment>\n' + CARPET_F);
}

// ------------------------------------------------------------------ buffers
function mkAttr(arr, n) { const a = new THREE.InstancedBufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); return a; }
function range(attr, start, count) {
  if (count <= 0) return;
  if (attr.addUpdateRange) { attr.addUpdateRange(start, count); attr.needsUpdate = true; }
  else { if (attr.clearUpdateRanges) attr.clearUpdateRanges(); attr.needsUpdate = true; }
}
function quadXZ() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}
/**
 * ROUND 6 (b92) - a settled pile is a MOUND OF KERNELS, not a tuft of straws and not a plank.
 *
 * Round 5's pile was five flat straws radiating from a point: from 3 m it read as "pale stubble
 * over soil", which is better than nothing but the loose grain did not read as GRAIN. This is a
 * low dome of individual kernel quads - one at the crown, four on the shoulder, six on the skirt -
 * and every kernel is a tiny wedge that is WARM ON TOP and DARK UNDERNEATH, so the mound has a
 * lit crest and a shadowed belly instead of one flat value. The kernels are 0.030-0.052 m long and
 * 0.016-0.026 m wide, which is the size the brief asks the settled grain to read at.
 *
 * `aSize` scales the whole mound to metres and it grows with the grain a pile holds
 * (`0.16 + 0.055*sqrt(grain)` in addPile), so a patch that has been cut often is a bigger, denser
 * mound - that is the "denser where more has been cut" half of the brief, and it is already wired.
 * The windrow half is `aRot`: kill() now passes the direction of the swing and the mound is laid
 * along it instead of at a random angle, so a mown swath leaves kernels lying in lines.
 *
 * 9 kernels x 2 tris = 18 triangles a pile (was 10).
 */
function quadCross() {
  const g = new THREE.BufferGeometry();
  // warm top / dark underside, both above the #2a2a2a floor of DESIGN 24.2 rule 5 (c66)
  const TOP = new THREE.Color('#e8b455'), MID = new THREE.Color('#c08f38');
  const UNDER = new THREE.Color('#6b4f22'), DEEP = new THREE.Color('#4a3618');
  const pos = [], col = [];
  const push = (x, y, z, c) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); };
  // (radius, azimuth, kernel length, kernel width, crown height, top colour, under colour)
  // six kernels: one at the crown, two on the shoulder, three on the skirt. 6 x 4 tris = 24 a pile.
  const K = [
    [0.000, 0.00, 0.052, 0.026, 0.085, TOP, UNDER],
    [0.160, 0.55, 0.048, 0.024, 0.060, TOP, MID],
    [0.160, 3.70, 0.046, 0.023, 0.055, MID, UNDER],
    [0.340, 1.30, 0.042, 0.020, 0.028, MID, UNDER],
    [0.340, 3.40, 0.040, 0.019, 0.024, MID, DEEP],
    [0.340, 5.50, 0.044, 0.021, 0.030, TOP, UNDER],
  ];
  for (let k = 0; k < K.length; k++) {
    const r = K[k][0], a = K[k][1], L = K[k][2], W = K[k][3], Y = K[k][4];
    const cT = K[k][5], cU = K[k][6];
    const ca = Math.cos(a), sa = Math.sin(a);
    const px = -sa, pz = ca;                       // across the kernel
    // the kernel lies along the radius, tipped up towards the crown: a wedge, not a card
    // ELONGATED along local +x (1.32) and squeezed across it (0.76): the mound is an oval, so the
    // per-instance `aRot` - which kill() now sets from the direction of the swing - lays the whole
    // pile along the swath. That is the windrow line the brief asks for.
    const EX = 1.32, EZ = 0.76;
    const x0 = ca * (r - L * 0.5) * EX, z0 = sa * (r - L * 0.5) * EZ;
    const x1 = ca * (r + L * 0.5) * EX, z1 = sa * (r + L * 0.5) * EZ;
    const y0 = Y * 0.30, y1 = Y;
    const hw0 = W * 0.5, hw1 = W * 0.34;
    const D = 0.014;                               // the mound's thickness
    // top face: warm. underside: dark, a hair below, so the mound has a belly in shadow.
    push(x0 - px * hw0, y0, z0 - pz * hw0, cT);
    push(x0 + px * hw0, y0, z0 + pz * hw0, cT);
    push(x1 + px * hw1, y1, z1 + pz * hw1, cT);
    push(x1 - px * hw1, y1, z1 - pz * hw1, cT);
    push(x0 - px * hw0, y0 - D, z0 - pz * hw0, cU);
    push(x0 + px * hw0, y0 - D, z0 + pz * hw0, cU);
    push(x1 + px * hw1, y1 - D, z1 + pz * hw1, cU);
    push(x1 - px * hw1, y1 - D, z1 - pz * hw1, cU);
  }
  const idx = [];
  for (let k = 0; k < K.length; k++) {
    const b = k * 8;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);          // top
    idx.push(b + 4, b + 6, b + 5, b + 4, b + 7, b + 6);  // underside
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function softTexture() {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const x = cv.getContext('2d');
  const g = x.createRadialGradient(32, 32, 1, 32, 32, 31);
  g.addColorStop(0.00, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,246,214,0.72)');
  g.addColorStop(1.00, 'rgba(255,238,190,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ grid
function gkey(cx, cz) { return ((cx + 512) << 10) | (cz + 512); }
function gAdd(x, z, i) {
  const k = gkey(Math.floor(x / CELL), Math.floor(z / CELL));
  let a = grid.get(k);
  if (!a) { a = []; grid.set(k, a); }
  a.push(i);
}
function gDel(x, z, i) {
  const k = gkey(Math.floor(x / CELL), Math.floor(z / CELL));
  const a = grid.get(k);
  if (!a) return;
  const j = a.indexOf(i);
  if (j >= 0) a.splice(j, 1);
  if (a.length === 0) grid.delete(k);
}

// ------------------------------------------------------------------ init
export function init(sc) {
  scene = sc;
  // piles
  pGeo = new THREE.InstancedBufferGeometry();
  const pg = quadCross();
  pGeo.setIndex(pg.index);
  pGeo.setAttribute('position', pg.attributes.position);
  pGeo.setAttribute('normal', pg.attributes.normal);
  pGeo.setAttribute('color', pg.attributes.color);
  pGeo.setAttribute('aOffset', mkAttr(new Float32Array(PCAP * 3), 3));
  pGeo.setAttribute('aRot', mkAttr(new Float32Array(PCAP), 1));
  pGeo.setAttribute('aSize', mkAttr(psz, 1));
  pGeo.setAttribute('aGold', mkAttr(pgold, 1));
  pGeo.setAttribute('aKind', mkAttr(pkind, 1));
  pGeo.instanceCount = 0;
  pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
  const pMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, flatShading: true, fog: true });
  pMat.onBeforeCompile = injectPile;
  pMat.customProgramCacheKey = () => 'amberwick-piles';
  pMesh = new THREE.Mesh(pGeo, pMat);
  pMesh.frustumCulled = false; pMesh.castShadow = false; pMesh.receiveShadow = false;
  pMesh.matrixAutoUpdate = false; pMesh.updateMatrix(); pMesh.name = 'crops:piles';
  scene.add(pMesh);

  // flying grain
  fGeo = new THREE.InstancedBufferGeometry();
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  fg.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
  fg.setIndex([0, 1, 2, 0, 2, 3]);
  fGeo.setIndex(fg.index);
  fGeo.setAttribute('position', fg.attributes.position);
  fGeo.setAttribute('color', fg.attributes.color);
  fGeo.setAttribute('aStart', mkAttr(fStart, 3));
  fGeo.setAttribute('aEnd', mkAttr(fEnd, 3));
  fGeo.setAttribute('aT0', mkAttr(fT0, 1));
  fGeo.setAttribute('aDur', mkAttr(fDur, 1));
  fGeo.setAttribute('aSize', mkAttr(fSize, 1));
  fGeo.setAttribute('aGold', mkAttr(fGold, 1));
  fGeo.setAttribute('aKind', mkAttr(fKind, 1));
  fGeo.instanceCount = 0;
  fGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
  fT0.fill(-1e9);
  const fMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, fog: true });
  fMat.onBeforeCompile = injectFly;
  fMat.customProgramCacheKey = () => 'amberwick-fly';
  fMesh = new THREE.Mesh(fGeo, fMat);
  fMesh.frustumCulled = false; fMesh.castShadow = false; fMesh.receiveShadow = false;
  fMesh.matrixAutoUpdate = false; fMesh.updateMatrix(); fMesh.name = 'crops:fly';
  fMesh.renderOrder = 3;
  scene.add(fMesh);

  // carpet
  cGeo = new THREE.InstancedBufferGeometry();
  const cg = quadXZ();
  cGeo.setIndex(cg.index);
  cGeo.setAttribute('position', cg.attributes.position);
  cGeo.setAttribute('normal', cg.attributes.normal);
  cGeo.setAttribute('aOffset', mkAttr(cOff, 3));
  cGeo.setAttribute('aScale', mkAttr(cScale, 1));
  cGeo.setAttribute('aAlpha', mkAttr(cAlpha, 1));
  cGeo.instanceCount = 0;
  cGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
  // ROUND 3 (DESIGN 21.2, farmer asked twice): the decal under a cut cell is SOIL-TONED and dark,
  // not golden. From the high camera a golden decal on golden wheat is invisible; a dark earth
  // band is what makes a mown swath legible from the air. The bell's "golden carpet" is the
  // airborne bits and the settled golden piles, which are still gold.
  const cMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#5f4a22'), map: softTexture(), transparent: true, depthWrite: false,
    fog: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  cMat.onBeforeCompile = injectCarpet;
  cMat.customProgramCacheKey = () => 'amberwick-carpet';
  cMesh = new THREE.Mesh(cGeo, cMat);
  cMesh.frustumCulled = false; cMesh.castShadow = false; cMesh.receiveShadow = false;
  cMesh.matrixAutoUpdate = false; cMesh.updateMatrix(); cMesh.name = 'crops:carpet';
  cMesh.renderOrder = 1;
  scene.add(cMesh);
  // ROUND 16 (T3): the straw floor - stubble, settled grain and the mulch band at the wall
  if ((typeof location !== 'undefined' && location.hash.indexOf('noscatter') < 0)) buildScatter();
  return { piles: pMesh, fly: fMesh, carpet: cMesh, stubble: scMesh, grain: gcMesh, mulch: mcMesh };
}

// ------------------------------------------------------------------ piles
const pRot = new Float32Array(PCAP);
let pWrap = false;

function markP(i) {
  if (pMin < 0) { pMin = i; pMax = i; }
  else { if (i < pMin) pMin = i; if (i > pMax) pMax = i; }
}

export function flushPiles() {
  if (!pGeo || pMin < 0) return;
  const a = pGeo.attributes;
  const n = pMax - pMin + 1;
  if (pWrap) {
    for (const k in a) { a[k].clearUpdateRanges && a[k].clearUpdateRanges(); a[k].needsUpdate = true; }
  } else {
    range(a.aOffset, pMin * 3, n * 3);
    range(a.aRot, pMin, n);
    range(a.aSize, pMin, n);
    range(a.aGold, pMin, n);
    range(a.aKind, pMin, n);
  }
  pGeo.instanceCount = phigh;
  pMin = -1; pMax = -1; pWrap = false;
}

/**
 * Add grain that has settled at (x, z). Nearby piles merge, so a cut swath leaves a readable
 * scatter and the 8 000 slot pool lasts a long time. `grain` is what gatherAt() will hand back.
 */
export function addPile(x, z, grain, gold, kind, dx, dz) {
  if (!pGeo) return -1;
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (let oz = -1; oz <= 1; oz++) {
    for (let ox = -1; ox <= 1; ox++) {
      const arr = grid.get(gkey(cx + ox, cz + oz));
      if (!arr) continue;
      for (let n = 0; n < arr.length; n++) {
        const i = arr[n];
        if (pst[i] !== ST_PILE) continue;
        const dx = px[i] - x, dz = pz[i] - z;
        if (dx * dx + dz * dz < MERGE * MERGE) {
          pgrain[i] += grain;
          if (gold) pgold[i] = 1;
          psz[i] = Math.min(0.52, 0.16 + 0.055 * Math.sqrt(pgrain[i]));
          markP(i);
          return i;
        }
      }
    }
  }
  const i = pw;
  pw = (pw + 1) % PCAP;
  if (pw === 0) pWrap = true;
  if (i + 1 > phigh) phigh = i + 1;
  // The ring wrapped onto a slot that still holds a pile: drop its STALE grid entry first, or the
  // old cell keeps pointing at an index that now belongs to somewhere else and gatherAt() picks up
  // grain that is not there (and misses the grain that is).
  if (pst[i] === ST_PILE) gDel(px[i], pz[i], i);
  /* ROUND 18 (T3, row C1): the pile sits ON the field's soil sheet, not under it. `floor.js` lifts
     that sheet LIFT = 0.16 m above `World.groundAt` (round 10, to clear the terrain mesh's bulge),
     so anything placed at ground level + 0.012 was drawn BEHIND an opaque-ish sheet: the windrow
     mounds, the stubble, the settled grain and the mulch band were all under the floor for two
     rounds. STRAW_LIFT is the one number that puts the whole straw stack on top of it. */
  px[i] = x; py[i] = dep.groundAt(x, z) + STRAW_LIFT; pz[i] = z;
  // ROUND 4: the tuft is 0.16-0.52 m across however much grain it holds - a pile of one clump is
  // still a readable handful of straw, and a merged pile of forty is a wider scatter, not a board
  psz[i] = 0.16 + 0.055 * Math.sqrt(grain);
  pgrain[i] = grain; pgold[i] = gold ? 1 : 0; pkind[i] = kind; pst[i] = ST_PILE;
  // ROUND 6 (b92): a pile dropped by a known swing is laid ALONG the swing (the windrow); one with
  // no direction keeps a random angle. +-0.35 rad of jitter so a swath is not a ruled line.
  pRot[i] = (dx || dz)
    ? Math.atan2(dz, dx) + (Math.random() - 0.5) * 0.70
    : Math.random() * 6.2831853;
  pGeo.attributes.aOffset.setXYZ(i, px[i], py[i], pz[i]);
  pGeo.attributes.aRot.setX(i, pRot[i]);
  gAdd(x, z, i);
  markP(i);
  return i;
}

// ------------------------------------------------------------------ flying grain
function startFly(i, tx, ty, tz, now) {
  const j = fw;
  fw = (fw + 1) % FCAP;
  if (j + 1 > fhigh) fhigh = j + 1;
  const j3 = j * 3;
  fStart[j3] = px[i]; fStart[j3 + 1] = py[i] + 0.02; fStart[j3 + 2] = pz[i];
  fEnd[j3] = tx; fEnd[j3 + 1] = ty; fEnd[j3 + 2] = tz;
  fT0[j] = now;
  fDur[j] = FLY_DUR + Math.random() * 0.08;
  fSize[j] = Math.max(0.06, Math.min(0.30, psz[i] * 0.7));
  fGold[j] = pgold[i];
  fKind[j] = pkind[i];
}

function flushFly() {
  if (!fGeo || fMin < 0) return;
  const a = fGeo.attributes;
  for (const k in a) { a[k].clearUpdateRanges && a[k].clearUpdateRanges(); a[k].needsUpdate = true; }
  fGeo.instanceCount = fhigh;
  fMin = -1; fMax = -1;
}

const OUT = { grain: 0, bits: 0, gold: 0, n: 0 };

/**
 * Pull loose grain near `point` (and near the farmer's feet) into the sack.
 * Returns a REUSED object { grain, bits, gold, n } - read it, do not keep it.
 * `grain` is the total number of grain units to add to the sack (airborne bits included);
 * `bits` is how many of them were still in the air.
 */
export function gatherAt(point, radius, dt, now) {
  OUT.grain = 0; OUT.bits = 0; OUT.gold = 0; OUT.n = 0;
  if (!pGeo || !point) return OUT;
  const S = dep.S;
  const sk = S.skills || {};
  let r = (radius || 3.2) * (sk.g1 ? 1.25 : 1);
  if (sk.x3) r = 12; else if (sk.g3) r = 8;
  const t = now === undefined ? UNI.time.value : now;
  const ppx = S.player && S.player.pos ? S.player.pos.x : 0;
  const ppz = S.player && S.player.pos ? S.player.pos.z : 0;
  const pr2 = 2.8 * 2.8;
  const r2 = r * r;
  const maxN = Math.max(2, Math.min(30, Math.round((dt || 0.016) * 160)));
  const pty = (S.player && S.player.pos ? S.player.pos.y : 1.7) - 0.75;

  let n = 0;
  const x0 = Math.min(point.x, ppx) - r, x1 = Math.max(point.x, ppx) + r;
  const z0 = Math.min(point.z, ppz) - r, z1 = Math.max(point.z, ppz) + r;
  const c0x = Math.floor(x0 / CELL), c1x = Math.floor(x1 / CELL);
  const c0z = Math.floor(z0 / CELL), c1z = Math.floor(z1 / CELL);
  for (let cz = c0z; cz <= c1z && n < maxN; cz++) {
    for (let cx = c0x; cx <= c1x && n < maxN; cx++) {
      const arr = grid.get(gkey(cx, cz));
      if (!arr) continue;
      for (let m = 0; m < arr.length && n < maxN; m++) {
        const i = arr[m];
        if (pst[i] !== ST_PILE) continue;
        const dx = px[i] - point.x, dz = pz[i] - point.z;
        const d2 = dx * dx + dz * dz;
        const ex = px[i] - ppx, ez = pz[i] - ppz;
        if (d2 > r2 && (ex * ex + ez * ez) > pr2) continue;
        pst[i] = ST_FLY;
        gDel(px[i], pz[i], i);
        startFly(i, ppx + (Math.random() - 0.5) * 0.4, pty, ppz + (Math.random() - 0.5) * 0.4, t);
        fMin = 0; fMax = FCAP - 1;
        OUT.grain += pgrain[i];
        if (pgold[i]) OUT.gold += pgrain[i];
        OUT.n++;
        n++;
      }
    }
  }
  flushFly();
  // `crop:gather` is the AUDIO rattle only, throttled: DESIGN 20.7 says grain enters the sack
  // exactly once, through farmer's `State.addGrain(gatherAt(...).grain)`. state.js must not add
  // grain from this event (see the [farmer -> crops] request in API.md).
  if (OUT.n > 0 && t - lastGather > 0.14) { dep.emit('crop:gather', { n: OUT.grain }); lastGather = t; }
  return OUT;
}

// ------------------------------------------------------------------ carpet
const cCount = new Float32Array(CCAP);
const cInList = new Uint8Array(CCAP);
const cDirty = new Int32Array(CCAP);
let cDirtyN = 0;

function markC(i) {
  if (cMin < 0) { cMin = i; cMax = i; }
  else { if (i < cMin) cMin = i; if (i > cMax) cMax = i; }
}

export function flushCarpet() {
  if (!cGeo || cMin < 0) return;
  const a = cGeo.attributes;
  const n = cMax - cMin + 1;
  range(a.aOffset, cMin * 3, n * 3);
  range(a.aScale, cMin, n);
  range(a.aAlpha, cMin, n);
  cGeo.instanceCount = chigh;
  cMin = -1; cMax = -1;
}

// The decal cell is 4 m, not 8: a 3 m tractor swath has to read as a STRIP from the high camera,
// and an 8 m cell smears it into a blob. 1024 cells x 16 m2 covers all six fields (15 196 m2).
const DCELL = 4;
/** One soil decal per 4 m cell that has been cut; the more cut, the bigger and stronger. */
export function carpetAt(x, z, amount) {
  if (!cGeo) return;
  const cx = Math.floor(x / DCELL), cz = Math.floor(z / DCELL);
  const k = ((cx + 512) << 10) | (cz + 512);
  let i = cells.get(k);
  if (i === undefined) {
    i = cw;
    cw = (cw + 1) % CCAP;
    if (i + 1 > chigh) chigh = i + 1;
    cCount[i] = 0; cInList[i] = 0;
    const y = dep.groundAt(x, z) + STRAW_LIFT + 0.02;
    cOff[i * 3] = x; cOff[i * 3 + 1] = y; cOff[i * 3 + 2] = z;
    cScale[i] = 2; cAlpha[i] = 0;
    cells.set(k, i);
  }
  cCount[i] += amount;
  if (!cInList[i]) { cInList[i] = 1; if (cDirtyN < CCAP) cDirty[cDirtyN++] = i; }
}

function updateCarpet() {
  for (let k = 0; k < cDirtyN; k++) {
    const i = cDirty[k];
    cInList[i] = 0;
    const c = cCount[i];
    // one 4 m cell holds about 45 clumps at the field density, so c/45 is "how cut is this cell"
    const s = DCELL * Math.min(1.06, 0.66 + c / 38);
    // ROUND 4: the decal is the mown strip, not the harvest. It stays dark enough to read from
    // the air but it no longer swallows the golden stubble and straw the bell leaves behind.
    /* ROUND 17 (T3, row C1): 0.52 was not enough - at 6 m the grey-brown FIELD SOIL under it showed
       through and the swath read as a grey slab no matter how warm the decal's own colour was. 0.68
       puts the straw on top of the soil; the softTexture() mask still feathers the edge, and the
       litter atlas plus the stubble and grain layers sit above it, so a fully cut field is a
       straw-strewed field and not a pale slab. */
    const al = Math.min(0.92, 0.58 + c / 44);
    if (Math.abs(cScale[i] - s) > 0.04 || Math.abs(cAlpha[i] - al) > 0.006) {
      cScale[i] = s; cAlpha[i] = al;
      markC(i);
    }
  }
  cDirtyN = 0;
  flushCarpet();
}

// ------------------------------------------------------------------ settle queue
// Grain that is still in the air. A cut clump queues one pile to appear when its bits land, so
// the scatter shows up under the flying grain instead of instantly. Typed arrays, no allocation.
const QCAP = 32000;
const qx = new Float32Array(QCAP), qz = new Float32Array(QCAP), qg = new Float32Array(QCAP);
const qgold = new Uint8Array(QCAP), qkind = new Uint8Array(QCAP), qt = new Float32Array(QCAP);
// ROUND 6 (b92): the direction of the swing that dropped this clump, so the settled mound can be
// laid ALONG the swath instead of at a random angle - the windrow line.
const qdx = new Float32Array(QCAP), qdz = new Float32Array(QCAP);
let qh = 0, qtail = 0, qcount = 0;

export function queuePile(x, z, grain, gold, kind, at, dx, dz) {
  if (qcount >= QCAP) return;
  const i = qtail;
  qtail = (qtail + 1) % QCAP;
  qcount++;
  qx[i] = x; qz[i] = z; qg[i] = grain; qgold[i] = gold ? 1 : 0; qkind[i] = kind; qt[i] = at;
  qdx[i] = dx || 0; qdz[i] = dz || 0;
}

export function processQueue(now) {
  let n = 0;
  // A budget per frame: the Big Harvest bell queues up to 28 400 piles at once and draining them
  // all in one frame would blow the 16 ms. They settle over the next half second instead.
  const MAX_PER_FRAME = 2600;
  while (qcount > 0 && qt[qh] <= now && n < MAX_PER_FRAME) {
    addPile(qx[qh], qz[qh], qg[qh], qgold[qh], qkind[qh], qdx[qh], qdz[qh]);
    qh = (qh + 1) % QCAP;
    qcount--;
    n++;
  }
  return n;
}

// ------------------------------------------------------------------ life cycle
export function setTime(t) { UNI.time.value = t; }

/** Called once per frame from index.js: settle the grain that has landed, refresh the carpet. */
export function update(now) {
  UNI.time.value = now;
  if (qcount > 0) processQueue(now);
  if (cDirtyN > 0) updateCarpet();
  if (pMin >= 0) flushPiles();
}

export function clearAll() {
  pst.fill(ST_FREE); pgrain.fill(0); pgold.fill(0); pkind.fill(0); psz.fill(0);
  pw = 0; phigh = 0; pMin = -1; pMax = -1; pWrap = false;
  grid.clear();
  fT0.fill(-1e9); fw = 0; fhigh = 0; fMin = -1; fMax = -1;
  cells.clear(); cw = 0; chigh = 0; cMin = -1; cMax = -1;
  cAlpha.fill(0); cScale.fill(0); cCount.fill(0); cInList.fill(0); cDirtyN = 0;
  qh = 0; qtail = 0; qcount = 0;
  if (pGeo) pGeo.instanceCount = 0;
  if (fGeo) fGeo.instanceCount = 0;
  if (cGeo) { cGeo.instanceCount = 0; cGeo.attributes.aAlpha.needsUpdate = true; }
  /* ROUND 16 (T3): a new day wipes the straw floor with everything else - the settled grain and
     the stubble do NOT fade on their own, they are cleared here and by gatherAt(). */
  scW = 0; scHigh = 0; scMin = -1; scMax = -1; scWrap = false;
  gcW = 0; gcHigh = 0; gcMin = -1; gcMax = -1; gcWrap = false;
  mcW = 0; mcHigh = 0; mcMin = -1; mcMax = -1; mcWrap = false;
  if (scGeo) scGeo.instanceCount = 0;
  if (gcGeo) gcGeo.instanceCount = 0;
  if (mcGeo) mcGeo.instanceCount = 0;
}

export function setQuality(q) {
  if (cMesh) cMesh.visible = q !== 'low';
}

export function counts() {
  return {
    piles: phigh, fly: fhigh, carpet: chigh, queued: qcount,
    // ROUND 16 (T3): the straw floor's three layers, so a swath can be counted from the console
    stubble: scHigh, grain: gcHigh, mulch: mcHigh,
    // ROUND 16 debug: the write cursors, so a layer that silently stops can be told from one
    // that was never written
    cursors: [scW, gcW, mcW], scGeo: !!scGeo, gcGeo: !!gcGeo, mcGeo: !!mcGeo,
  };
}

/* =====================================================================
   ROUND 16 (T3) - THE CUT FLOOR READS AS STRAW, NOT AS A GREY SLAB.

   Before this round the swept area was the mulch sheet plus its litter atlas: one smooth
   grey-brown plane with faint scribbles, because the litter is painted over the WHOLE field and
   fades out past 34 m, and the settled piles merge into a handful of 0.5 m mounds. Three new
   instanced layers, one draw call each, all of them placed per cut clump by `settleScatter()`
   from cut.js's `kill()`:

     stubble  4 pale-gold quads 2.5-4.5 cm tall on the planting rows of every cut clump, so the
              floor keeps the row structure of the crop that stood there;
     grain    14 warm specks (#d8b46a family) within 0.55 m of the clump - ~34 per square metre -
              with a sun sparkle in the vertex shader and a small wind offset at spawn;
     mulch    one dark 0.42 m quad at the clump, which is the row INSIDE the swath and therefore
              exactly where the standing crop wall meets the floor: the wall gets a base.

   They SETTLE AND STAY: nothing in this section fades with time. A slot is only released by
   gatherAt() taking the grain away, by the ring wrapping onto itself (the oldest straw first),
   or by clearAll() on a new day / a new game. `settledIn(x, z, r)` is `DBG.grainProbe`'s door.
===================================================================== */
const SCAP = 6000, GCAP = 12000, MCAP = 6000;
/* ROUND 18 (T3, row C1) - **THE THIRD LAYER OF THE BUG, AND THE ONE THAT MATTERS MOST.**
   `floor.js` gives every field a soil sheet lifted `LIFT = 0.16` m above `World.groundAt`, and that
   sheet is 90% opaque. Every straw layer in this file was placed at ground level + 0.012-0.05, i.e.
   UNDER the sheet, so from outside a field edge the whole straw stack was invisible and what little
   showed was the sheet's own tint through it. `STRAW_LIFT` puts the stubble, the grain, the mulch
   band, the carpet and the windrow piles on TOP of the sheet - 0.17 m for anything that lies flat
   and 0.17 for the blade bases, so a 12-18 cm blade stands 0.17-0.35 m above the terrain and reads
   against the soil instead of inside it. */
const STRAW_LIFT = 0.17;
/* The three layers are instanced the way the piles are: one InstancedBufferGeometry per layer,
   four instance attributes (offset / size / rot / tone), one Mesh each. NOT InstancedMesh -
   round 16's first pass used InstancedMesh + setColorAt and the renderer threw inside
   `render` on the first frame a swath existed; the piles' pattern is the proven one here. */
const scOff = new Float32Array(SCAP * 3), scSiz = new Float32Array(SCAP), scRot = new Float32Array(SCAP), scTon = new Float32Array(SCAP);
const gcOff = new Float32Array(GCAP * 3), gcSiz = new Float32Array(GCAP), gcRot = new Float32Array(GCAP), gcTon = new Float32Array(GCAP);
const mcOff = new Float32Array(MCAP * 3), mcSiz = new Float32Array(MCAP), mcRot = new Float32Array(MCAP), mcTon = new Float32Array(MCAP);
let scW = 0, scHigh = 0, scMin = -1, scMax = -1, scWrap = false;
let gcW = 0, gcHigh = 0, gcMin = -1, gcMax = -1, gcWrap = false;
let mcW = 0, mcHigh = 0, mcMin = -1, mcMax = -1, mcWrap = false;
let scGeo = null, gcGeo = null, mcGeo = null;
let scMesh = null, gcMesh = null, mcMesh = null;
/* ROUND 17 (T3, row C1): the straw ladder moved into the #d9c08a family the brief names. Round 16's
   #d8c07a / #c9ad62 were close, but at 6 m a 3 cm blade is one pixel and what the eye actually sees
   is the MEAN of the ladder against the standing gold - so the whole ladder went up ~6% in value
   and 4% towards cream, which is what makes a swath read as PALE STRAW against gold rather than as
   a grey-brown slab. Every rung is still a value shift of the same straw hex family. */
/* ROUND 19 (T4, row C1) - AND NOW IT COMES BACK DOWN. Round 17 walked the ladder up 6% and 4%
   towards cream "so a swath reads as PALE STRAW", round 18 kept it, and at 1.5 m the result is the
   orchestrator's "pale white sticks ... matches on concrete": a 0.86-value albedo under a golden sun
   PLUS `uEmis` 0.13 of emissive lands over 1.0 and the tone mapper clips it to white, so the straw
   loses its hue and reads as paper. The row asks for hue 30-55 and "never white", so the ladder is
   back to a real cut-stalk straw - value 0.56-0.72, hue 38-42 on every rung - and the stubble's
   emissive drops from 0.13 to 0.045, which is enough to keep the shaded side off black and not
   enough to blow the lit side out. */
const SC_TONES = ['#a68c58', '#9a8149', '#b39a63', '#8d7440'];
/* the settled grain: bigger and warmer than round 16, and the cream rung (index 2) is the sun
   sparkle the brief asks for - one speck in seven lands on it, and a gold swath pushes more up.
   ROUND 18 (T3, row C1): the ladder came DOWN 6% in value. Once the straw was finally drawn on top
   of the soil sheet (STRAW_LIFT) the old rungs read as bright paper confetti on the floor; a cut
   field should be straw ON soil, not soil under confetti. */
const GC_TONES = ['#c9a86a', '#b8944e', '#e0bf78', '#ab8340'];
/* ROUND 18 (T3, row C1): the mulch band was four near-black hexes at 0.40-0.50 m, which - once it
   was lifted onto the sheet - read as a field of black holes and pulled the floor box to lum 65
   with lumMinPx 19.6. It is a SHADOW LINE at the foot of the standing wall now: 0.20-0.26 m and a
   warm mid-brown, still darker than the soil but never a hole. */
const MC_TONES = ['#7d6742', '#715c3a', '#8a7248', '#7a6540'];

function markS(which, i) {
  if (which === 0) { if (scMin < 0) { scMin = i; scMax = i; } else { if (i < scMin) scMin = i; if (i > scMax) scMax = i; } }
  else if (which === 1) { if (gcMin < 0) { gcMin = i; gcMax = i; } else { if (i < gcMin) gcMin = i; if (i > gcMax) gcMax = i; } }
  else { if (mcMin < 0) { mcMin = i; mcMax = i; } else { if (i < mcMin) mcMin = i; if (i > mcMax) mcMax = i; } }
}

/** a flat quad in XZ, 1 m across, for the specks and the mulch */
function flatQuad() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
  /* ROUND 18: every scatter geometry now carries `aRoot`, so the shared vertex shader never has to
     branch on it. A flat speck is all "root" (1.0), which leaves its tone untouched. */
  g.setAttribute('aRoot', new THREE.Float32BufferAttribute([1, 1, 1, 1], 1));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}
/** a vertical quad 1 wide x 1 tall, base at y 0, for the stubble */
function upQuad() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}
/* ROUND 18 (T3, row C1) - THE BLADE, NOT THE TILE. Round 17's stubble quad was 1 m wide and 1 m
   tall in local space, so `aSize` scaled BOTH: a "12 cm blade" was a 12 cm SQUARE lying in a row.
   At 1.6 m that is a smudge on a smooth floor, which is exactly what the round-18 aerial showed -
   the 426 blades inside 4 m of (50,20) contributed nothing to the picture. The quad is now 0.24 m
   wide by 1.0 m tall, so aSize owns the HEIGHT alone and the width follows at 24% of it: a 12-18 cm
   blade is 3-4 cm wide, and six of them every 0.22 m along the row read as a ROW of thin bright
   lines instead of a row of squares.
   The second attribute is `aRoot`, 1 at the base and 0 at the tip, which the fragment shader turns
   into the darker root the brief asks for. */
/* ROUND 19 (T4, row C1) - THE STALK LEANS. Round 18's blade was a perfectly VERTICAL
   quad, and eight of them every 0.17 m with a full turn of yaw between them is exactly
   what the orchestrator photographed at 1.5 m: "a grid of pale white sticks on grey-brown
   soil - matches on concrete" (farm-161450-30525-01). A cut wheat stalk does not stand
   up; it falls over where it was cut, and a field of them is a scatter of leaning
   straws with their pale cut faces towards the sun.
   So the quad's top is pushed 0.46 of its height along +Z: a 25 degree lean baked into
   the GEOMETRY, which costs nothing per frame and, because `aRot` still turns the whole
   blade about Y, every instance leans a different way. The base stays at y 0 and the
   footprint stays 0.34 wide, so `aSize` still owns the height alone. */
const BLADE_LEAN = 0.46;
function bladeQuad() {
  const g = new THREE.BufferGeometry();
  const lz = BLADE_LEAN;
  g.setAttribute('position', new THREE.Float32BufferAttribute(
    [-0.17, 0, 0, 0.17, 0, 0, 0.17, 1, lz, -0.17, 1, lz], 3));
  g.setAttribute('aRoot', new THREE.Float32BufferAttribute([1, 1, 0, 0], 1));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}

/* ---- the scatter shaders. Same shape as the piles: the instance attributes do the placing in
   the vertex shader, the tone is a four-step ladder picked by `aTone`, and the grain specks get
   one extra varying - a sun sparkle from the half-vector between the up normal and the sun. */
const SC_V_HEAD = `
	attribute vec3 aOffset;
	attribute float aSize;
	attribute float aRot;
	attribute float aTone;
	attribute float aRoot;
	uniform vec3 uS0;
	uniform vec3 uS1;
	uniform vec3 uS2;
	uniform vec3 uS3;
	varying vec3 vTone;
	varying float vRoot;
	varying float vPh;
`;
/* ROUND 18 (T3, row C1). Two changes in the body:
     - `vRoot` carries the blade's own base-to-tip coordinate into the fragment shader, where it
       darkens the root by 45% (the brief: "pale straw with a darker root");
     - `vPh` is a per-instance phase off the instance's own offset, which is what the grain's sun
       sparkle twinkles on. AOffset is the only per-instance coordinate the scatter layers have, and
       it is unique per speck, so two specks never twinkle together. */
const SC_B = `
	float cScA = cos( aRot ), cScB = sin( aRot );
	vec3 cScL = position * aSize;
	vec3 cScR = vec3( cScL.x * cScA - cScL.z * cScB, cScL.y, cScL.x * cScB + cScL.z * cScA );
	transformed = aOffset + cScR;
	vTone = aTone < 0.25 ? uS0 : ( aTone < 0.5 ? uS1 : ( aTone < 0.75 ? uS2 : uS3 ) );
	vRoot = aRoot;
	vPh = aOffset.x * 3.17 + aOffset.z * 2.41;
`;
/* ROUND 16 NOTE - THE SPARKLE. The first pass put a half-vector sun glint in the grain
   material's vertex shader (uSunView + cameraPosition). It made `WebGLUniforms.upload` throw
   `reading 'needsUpdate'` on every frame from boot (bisected with the #nograin URL gate: the
   grain layer alone caused it, the other two are clean). The glint is therefore NOT in this
   round: the sun sparkle on the settled grain is carried by the tone ladder instead - one
   speck in seven is drawn in the cream rung, which is what a sunlit kernel looks like - and a
   real half-vector glint is filed for a later round with a working uniform path. */

function scatterMat(tones, spark, offset) {
  const m = new THREE.MeshLambertMaterial({
    color: 0xffffff, side: THREE.DoubleSide, fog: true,
    polygonOffset: !!offset, polygonOffsetFactor: offset || 0, polygonOffsetUnits: offset || 0,
  });
  m.onBeforeCompile = (shader) => {
    for (let i = 0; i < 4; i++) shader.uniforms['uS' + i] = { value: new THREE.Color(tones[i]) };
    shader.uniforms.uTime = UNI.time;
    /* ROUND 19 (T4, row C1): 0.13 of emissive on the stubble pushed a 0.86-value albedo past the
       tone mapper's white point under a golden sun, which is why the cut floor read as "pale white
       sticks". 0.045 keeps the shaded side readable and leaves the lit side its own hue. */
    shader.uniforms.uEmis = { value: spark ? 0.05 : 0.045 };
    shader.uniforms.uSpark = { value: spark ? 1 : 0 };
    let v = shader.vertexShader;
    v = v.replace('#include <common>', '#include <common>\n' + SC_V_HEAD);
    v = v.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + SC_B);
    shader.vertexShader = v;
    /* ROUND 18 (T3, row C1) THE FIX THAT MAKES THE FLOOR READ. The stubble is a Lambert material, so
       at an 11 degree sun a blade turned away from it gets ambient only - and the mown decal under
       it is an UNLIT basic material at 0.46 of a straw walk. The two landed on the SAME luminance
       (measured: floor 81, blade ~80), which is why 426 blades inside 4 m contributed nothing to
       the picture. Two moves:
         1. `totalEmissiveRadiance += vTone * uEmis` - 0.26 on the stubble, 0.10 on the grain. An
            emissive term is not light, so it does not care which way the sun is: the straw keeps
            its value at every hour and every weather, and the floor under it stays where it is.
         2. the root ramp and the sparkle, both off varyings the vertex shader already has. */
    shader.fragmentShader = 'varying vec3 vTone;\nvarying float vRoot;\nvarying float vPh;\n'
      + 'uniform float uEmis;\nuniform float uSpark;\nuniform float uTime;\n'
      + shader.fragmentShader.replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n'
        + '\tdiffuseColor.rgb *= vTone * mix( 0.55, 1.0, vRoot );\n'
        + '\tfloat spk = uSpark * ( 0.5 + 0.5 * sin( uTime * 5.5 + vPh * 9.0 ) );\n'
        + '\tdiffuseColor.rgb *= 1.0 + 0.55 * spk * spk;\n'
        + '\ttotalEmissiveRadiance += vTone * uEmis;');
  };
  m.customProgramCacheKey = () => 'amberwick-scatter-' + (offset ? 'o' : 'd') + (spark ? 's' : 'p');
  return m;
}

function scatterGeo(quad, n, arrs) {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(quad.index);
  g.setAttribute('position', quad.attributes.position);
  g.setAttribute('normal', quad.attributes.normal);
  /* ROUND 18: the blade quad carries its own base-to-tip coordinate; the flat quads do not, and the
     shader's `#ifdef HAS_ROOT` keeps them at vRoot 1.0 so their tone is untouched. */
  if (quad.attributes.aRoot) g.setAttribute('aRoot', quad.attributes.aRoot);
  /* ROUND 18 (T3, row C1) - **THE SECOND HALF OF THE BUG.** `scatterGeo` used to allocate its OWN
     zero arrays for aOffset/aSize/aRot/aTone while `settleScatterBody` wrote the straw into the
     module-level `scOff`/`scSiz`/... arrays. Nothing ever copied one to the other, so the GPU held
     6000 instances at the origin at size zero and `DBG.grainProbe` - which reads the CPU arrays -
     counted 2291 specks that were never drawn. That is the whole of "the cut floor is a smooth slab
     with faint squiggles" in rounds 16 and 17: the squiggles were the floor sheet's own litter, and
     the straw was in memory only. The geometry now BINDS the module arrays, so a write to `scOff`
     is a write to the buffer the shader reads. */
  g.setAttribute('aOffset', mkAttr(arrs.off, 3));
  g.setAttribute('aSize', mkAttr(arrs.siz, 1));
  g.setAttribute('aRot', mkAttr(arrs.rot, 1));
  g.setAttribute('aTone', mkAttr(arrs.ton, 1));
  g.instanceCount = 0;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
  return g;
}

function buildScatter() {
  /* ROUND 16 debugging gate: `#nograin`, `#nostubble`, `#nomulch` in the URL skip one layer, so a
     shader fault can be bisected from the console without a rebuild. */
  const H = (typeof location !== 'undefined' && location.hash) ? location.hash : '';
  if (H.indexOf('nostubble') < 0) {
    scGeo = scatterGeo(bladeQuad(), SCAP, { off: scOff, siz: scSiz, rot: scRot, ton: scTon });
    scMesh = new THREE.Mesh(scGeo, scatterMat(SC_TONES, false, 0));
  }
  if (H.indexOf('nograin') < 0) {
    gcGeo = scatterGeo(flatQuad(), GCAP, { off: gcOff, siz: gcSiz, rot: gcRot, ton: gcTon });
    gcMesh = new THREE.Mesh(gcGeo, scatterMat(GC_TONES, true, 0));
  }
  if (H.indexOf('nomulch') < 0) {
    mcGeo = scatterGeo(flatQuad(), MCAP, { off: mcOff, siz: mcSiz, rot: mcRot, ton: mcTon });
    mcMesh = new THREE.Mesh(mcGeo, scatterMat(MC_TONES, false, -3));
  }
  if (scMesh) scMesh.name = 'crops:stubble';
  if (gcMesh) gcMesh.name = 'crops:grain';
  if (mcMesh) mcMesh.name = 'crops:mulch';
  const all = [[scMesh, 2], [gcMesh, 2], [mcMesh, 1]].filter((p) => !!p[0]);
  for (const [m, ro] of all) {
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = ro;
    m.updateMatrix();
    scene.add(m);
  }
  return { sc: scMesh, gc: gcMesh, mc: mcMesh };
}

/* ROUND 18 (T3, row C1) - **THE BUG BEHIND EVERY "the cut floor is a slab" REPORT SINCE ROUND 16.**
   `flushLayer` was declared `(geo, hi, lo, h)` and called `(geo, scMin, scMax, scHigh)`, so inside
   the function `hi` held the LOW index and `lo` the HIGH one, and `n = hi - lo + 1` came out
   NEGATIVE. `range()` returns early on `count <= 0`, so **not one of the four scatter attributes was
   ever uploaded to the GPU** - while `geo.instanceCount` was set, so the draw happened with a buffer
   of zeros: every blade, speck and mulch quad at the origin at size zero, i.e. nothing. The counts
   in `DBG.grainProbe` were always right (they read the CPU arrays), which is exactly how the row
   passed on numbers and failed on the picture for two rounds.
   The signature is now `(geo, lo, hi, count)` and the call matches it; a wrapped ring uploads the
   whole buffer the way `flushPiles` does. */
function flushLayer(geo, lo, hi, count, wrapped) {
  if (!geo || lo < 0) return;
  const n = hi - lo + 1;
  if (wrapped) {
    for (const k in geo.attributes) {
      const a = geo.attributes[k];
      if (a.clearUpdateRanges) a.clearUpdateRanges();
      a.needsUpdate = true;
    }
  } else {
    range(geo.attributes.aOffset, lo * 3, n * 3);
    range(geo.attributes.aSize, lo, n);
    range(geo.attributes.aRot, lo, n);
    range(geo.attributes.aTone, lo, n);
  }
  geo.instanceCount = count;
}

function flushScatter() {
  flushLayer(scGeo, scMin, scMax, scHigh, scWrap);
  flushLayer(gcGeo, gcMin, gcMax, gcHigh, gcWrap);
  flushLayer(mcGeo, mcMin, mcMax, mcHigh, mcWrap);
  scMin = -1; scMax = -1; gcMin = -1; gcMax = -1; mcMin = -1; mcMax = -1;
  scWrap = gcWrap = mcWrap = false;
}

/**
 * Drop the straw floor of one cut clump at (x, z). `rowAxis` 0 = rows along x, 1 = rows along z;
 * `gold` tints the specks towards the golden-ear cream. Called from cut.js `kill()` for every
 * clump that falls, scythe, tractor, combine and bell alike.
 */
export function settleScatter(x, z, rowAxis, gold, windX, windZ) {
  if (!scGeo) return;
  try {
  settleScatterBody(x, z, rowAxis, gold, windX, windZ);
  } catch (e) {
    if (!settleScatter.warned) { settleScatter.warned = true; console.error('settleScatter threw: ' + (e && e.message)); }
  }
}
function settleScatterBody(x, z, rowAxis, gold, windX, windZ) {
  const along = rowAxis === 1;
  const wy = dep.groundAt(x, z);
  /* ROUND 17 (T3, row C1): SIX blades 8-14 cm along the planting axis, not four at 2.5-4.5 cm.
     At 6 m a 3 cm blade is one pixel - the layers counted 224/64/16 in round 16 and none of them
     was visible from the distance the player sees a cut from. The size is now the size a cut wheat
     stem actually is (the header leaves 8-14 cm), and six of them every 0.22 m along the row make
     consecutive clumps' stubble touch, so the floor keeps a ROW structure instead of dots. The
     across-row jitter is halved to 0.05 m so each row stays a line, and the two innermost blades
     sit at the clump's own centre - the foot of the standing wall, where the cut line is - which
     is what makes the swath denser at the wall than in its middle. */
  for (let k = 0; k < 8; k++) {
    const i = scW; scW = (scW + 1) % SCAP;
    if (scW === 0) scWrap = true;             // the ring wrapped: every slot is dirty
    if (i + 1 > scHigh) scHigh = i + 1;
    const inner = k === 3 || k === 4;
    /* ROUND 18 (T3, row C1): EIGHT blades at 0.17 m along the row instead of six at 0.22, so the
       blades of two neighbouring clumps overlap and the row is a continuous line of straw rather
       than a dotted one. The yaw jitter went from +-0.175 rad to a full turn: a blade whose quad
       faces the camera is a 4 px line, one turned 90 degrees is a 4 px line the other way, and at
       1.6 m the eye needs both or the row reads as nothing. */
    const t = (k - 3.5) * 0.17 + (Math.random() - 0.5) * 0.06;
    const jx = (Math.random() - 0.5) * (inner ? 0.06 : 0.11);
    const jz = (Math.random() - 0.5) * (inner ? 0.06 : 0.11);
    const o = i * 3;
    scOff[o] = x + (along ? jx : t);
    scOff[o + 1] = wy + STRAW_LIFT;
    scOff[o + 2] = z + (along ? t : jz);
    /* ROUND 19 (T4, row C1): 9-14 cm, the row's band (round 18 ran 12-18, which at 1.5 m is a
       hand-high fence of matches), and the two END blades of the row are pushed onto the ladder's
       lightest rung and made 20% taller - those are the pale CUT FACES and the few heads lying
       along the row, which is the third feature the row asks a viewer to name. */
    const end = (k === 0 || k === 7);
    scSiz[i] = (0.09 + Math.random() * 0.05) * (end ? 1.20 : 1);
    scRot[i] = (along ? 0 : Math.PI / 2) + (Math.random() - 0.5) * 1.5708;
    scTon[i] = end ? (0.52 + Math.random() * 0.20) : Math.random();
    markS(0, i);
  }
  // ---- grain: fourteen warm specks in half a metre, drifted a little by the wind. The wind is
  // read off core's state (dep.S.wind); loose.js has no UNI of its own, and reading one threw
  // `reading 'value'` on every clump until this line was found (round 16, three probes deep).
  const w = (dep.S && dep.S.wind) || null;
  const wx = (windX !== undefined ? windX : (w ? w.x : 0.8)) * 0.035;
  const wz = (windZ !== undefined ? windZ : (w ? w.z : 0.35)) * 0.035;
  for (let k = 0; k < 9; k++) {
    const i = gcW; gcW = (gcW + 1) % GCAP;
    if (gcW === 0) gcWrap = true;
    if (i + 1 > gcHigh) gcHigh = i + 1;
    const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * 0.55;
    const o = i * 3;
    gcOff[o] = x + Math.cos(a) * r + wx;
    gcOff[o + 1] = wy + STRAW_LIFT + 0.006;
    gcOff[o + 2] = z + Math.sin(a) * r + wz;
    gcSiz[i] = 0.045 + Math.random() * 0.025;         // ROUND 18 (T3): 4.5-7 cm kernels
    gcRot[i] = Math.random() * 6.283;
    /* one speck in seven lands on the cream rung of the ladder - the sunlit kernel. The gold
       ears push more of them up the ladder, which is how a golden swath reads warmer. */
    gcTon[i] = (Math.random() < 0.12) ? (0.75 + Math.random() * 0.25) : Math.random() * (gold ? 0.6 : 0.85);
    markS(1, i);
  }
  // ---- mulch: the dark band at the foot of the standing wall
  {
    const i = mcW; mcW = (mcW + 1) % MCAP;
    if (mcW === 0) mcWrap = true;
    if (i + 1 > mcHigh) mcHigh = i + 1;
    const o = i * 3;
    mcOff[o] = x;
    mcOff[o + 1] = wy + STRAW_LIFT + 0.012;
    mcOff[o + 2] = z;
    mcSiz[i] = 0.16 + Math.random() * 0.06;
    mcRot[i] = Math.random() * 6.283;
    mcTon[i] = Math.random();
    markS(2, i);
  }
  /* write them now: the cut lands, the straw is on the floor on the same frame. ROUND 18: the wrap
     flags are NOT cleared here any more - `flushScatter` passes them to `flushLayer` (which uploads
     the whole buffer when the ring has wrapped) and clears them itself. */
  if (scWrap) { scMin = 0; scMax = scHigh - 1; }
  if (gcWrap) { gcMin = 0; gcMax = gcHigh - 1; }
  if (mcWrap) { mcMin = 0; mcMax = mcHigh - 1; }
  flushScatter();
}

/** `DBG.grainProbe(x, z, r)`: how much settled straw is inside r metres of (x,z). */
export function settledIn(x, z, r) {
  const r2 = r * r;
  let specks = 0, stubble = 0, mulch = 0;
  for (let i = 0; i < gcHigh; i++) {
    const o = i * 3;
    const dx = gcOff[o] - x, dz = gcOff[o + 2] - z;
    if (dx * dx + dz * dz < r2) specks++;
  }
  for (let i = 0; i < scHigh; i++) {
    const o = i * 3;
    const dx = scOff[o] - x, dz = scOff[o + 2] - z;
    if (dx * dx + dz * dz < r2) stubble++;
  }
  for (let i = 0; i < mcHigh; i++) {
    const o = i * 3;
    const dx = mcOff[o] - x, dz = mcOff[o + 2] - z;
    if (dx * dx + dz * dz < r2) mulch++;
  }
  return { live: true, specks, stubble, mulch, r, cap: { sc: SCAP, gc: GCAP, mc: MCAP } };
}
