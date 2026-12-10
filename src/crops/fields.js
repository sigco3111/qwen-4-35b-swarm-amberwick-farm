// fields.js - owner: crops
// Planting, the spatial hash, the field records, regrowth and the save format.
//
// Layout: `clumps` positions per field in rows - 0.55 m between plants along a row, 0.75 m between
// rows, jittered +/-0.21 m - each one sitting on World.groundAt(x, z). Rows run along X except for
// lavender and sunflower (rowAxis 'z'), so the field reads as rows with darker gaps between them.
//
// ROUND 4 (DESIGN 22.5, c42): right after planting the clumps are COUNTING SORTED into chunk
// order - the LOD.chunk grid of shader.js - so a chunk is one CONTIGUOUS SLICE of every typed
// array. That is what lets chunks.js hand the GPU subarray views instead of copies, and what
// makes a cut one `addUpdateRange` per chunk instead of a scatter. Nothing outside this file
// notices: the arrays keep their meaning, only the order of the indices changed.
//
// Spatial hash: one CSR grid per field, 4 m cells (DESIGN.md 8.3). Built once at plant time,
// queried without allocating (results land in a per field scratch buffer).

import { dep } from './deps.js';
import { LOD } from './shader.js';
import { buildField, disposeField as disposeChunks } from './chunks.js';
import * as FLOOR from './floor.js';

const CELL = 4;
const QB = 4096;                 // per field query scratch
// Round 2 (DESIGN 20.1): the cow pasture moved to x -36..0, z 62..96, clear of every field, so
// the old `EXCLUDE` entry for `home` is gone - the Home Wheat field is one solid rectangle again.
const ROW_STEP = 0.55;           // between plants along a row
const COL_STEP = 0.75;           // between rows
// Round 3: the jitter went 0.12 -> 0.21 m. At 0.12 the rows kept a visible lattice from 60 m up
// (DESIGN 21.2 asks for "a solid gold mass, no row grid"); 0.21 breaks the lattice while keeping
// the rows legible as rows from the ground, which is what the prompt wants.
const JITTER = 0.21;

// Round 3 (DESIGN 21.5, life asked in round 2): the beehive stand moved to (92,-6), so crops keeps
// x 88..96, z -12..0 clear of SUNFLOWERS. The Sunflower Rise field starts at x = 96 so nothing is
// excluded today, but the guard is here so a field rectangle move can never put a 2.1 m sunflower
// on top of the hives.
const KEEP_CLEAR = [
  { crop: 'sunflower', x0: 88, x1: 96, z0: -12, z1: 0 },
];
// ROUND 6 (b93) - the field edge. `EDGE_FADE` is the band over which the clumps thin out (it matches
// floor.js's alpha fade exactly, so the crop and the sheet end together); `VOL_BAND` is how far
// outside the fence the volunteer plants reach. Both are inside the 3 m pad of the spatial hash, so
// nothing outside this file has to change.
const EDGE_FADE = 3.0;
const VOL_BAND = 2.4;
/**
 * Volunteer plants: a scatter in a band OUTSIDE the field rectangle, biased towards the fence.
 * Returns a flat [x,z, x,z, ...] list. Deterministic from `rnd`, so a re-plant is identical.
 */
function volunteers(x0, x1, z0, z1, rnd) {
  const w = x1 - x0, d = z1 - z0;
  const per = 2 * (w + d);
  // about one volunteer per 1.6 m of fence, capped so a huge field cannot eat the pool
  const n = Math.min(700, Math.round(per / 1.6));
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const s = rnd() * per;
    // squared offset: dense at the fence, thinning out to VOL_BAND
    const off = 0.15 + rnd() * rnd() * VOL_BAND;
    let x, z;
    if (s < w) { x = x0 + s; z = z0 - off; }
    else if (s < w + d) { x = x1 + off; z = z0 + (s - w); }
    else if (s < 2 * w + d) { x = x0 + (s - w - d); z = z1 + off; }
    else { x = x0 - off; z = z0 + (s - 2 * w - d); }
    out[i * 2] = x; out[i * 2 + 1] = z;
  }
  return out;
}
function keptOut(def, x, z) {
  for (let i = 0; i < KEEP_CLEAR.length; i++) {
    const k = KEEP_CLEAR[i];
    if (k.crop && def.crop && k.crop !== def.crop) continue;
    if (x >= k.x0 && x <= k.x1 && z >= k.z0 && z <= k.z1) return true;
  }
  return false;
}

export const fields = [];        // the public array hud/minimap read
let sceneRef = null;
let pendingSave = null;
let lodDist = 70;

// ------------------------------------------------------------------ small helpers
function strHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function goldenRate() {
  const sk = dep.S.skills;
  return (sk && sk.x4) ? (1 / 220) : (1 / 400);
}

/** Mark a whole attribute dirty (clears any partial ranges first). */
export function markAll(attr) {
  if (attr.clearUpdateRanges) attr.clearUpdateRanges();
  attr.needsUpdate = true;
}
/** Mark [start, start+count) elements of a 1 component attribute dirty. */
export function markRange(attr, start, count) {
  if (count <= 0) return;
  if (attr.addUpdateRange) { attr.addUpdateRange(start, count); attr.needsUpdate = true; }
  else markAll(attr);
}

/**
 * Mark clump indices [lo, hi] (inclusive) of one per-instance attribute dirty, in the far mesh
 * and in every chunk that covers the range. This is the only way crops tells the GPU about a cut,
 * a regrow step or a golden refresh, so it has to know about the chunk partition.
 */
export function markAttr(f, name, lo, hi) {
  if (!f || lo > hi) return;
  if (f.farAttrs && f.farAttrs[name]) markRange(f.farAttrs[name], lo, hi - lo + 1);
  const ch = f.chunks, cs = f.chunkStart;
  if (!ch || !cs) return;
  for (let c = 0; c < f.nChunks; c++) {
    const a = cs[c], b = cs[c + 1];
    if (b <= lo) continue;
    if (a > hi) break;
    const k = ch[c];
    if (!k) continue;
    const at = k.attrs[name];
    if (at) markRange(at, Math.max(lo, a) - a, Math.min(hi, b - 1) - Math.max(lo, a) + 1);
  }
}

/** Mark every clump of one attribute dirty (a save, a sleep, a new game - never per frame). */
export function markAllAttr(f, name) {
  if (!f) return;
  if (f.farAttrs && f.farAttrs[name]) markAll(f.farAttrs[name]);
  const ch = f.chunks;
  if (!ch) return;
  for (let c = 0; c < f.nChunks; c++) {
    const k = ch[c];
    if (k && k.attrs[name]) markAll(k.attrs[name]);
  }
}

// ------------------------------------------------------------------ planting
function layout(def, n, out) {
  const w = def.x1 - def.x0, d = def.z1 - def.z0;
  const alongZ = def.rowAxis === 'z';
  const alongLen = alongZ ? d : w;
  const acrossLen = alongZ ? w : d;
  const perRow = Math.max(1, Math.round(alongLen / ROW_STEP));
  const nRows = Math.max(1, Math.ceil(n / perRow));
  const stepA = alongLen / perRow;
  const stepC = acrossLen / nRows;
  const rnd = mulberry(strHash(def.id) ^ 0x9e37);
  let k = 0;
  for (let r = 0; r < nRows && k < n; r++) {
    for (let c = 0; c < perRow && k < n; c++, k++) {
      const a = (c + 0.5) * stepA + (rnd() - 0.5) * 2 * JITTER;
      const cc = (r + 0.5) * stepC + (rnd() - 0.5) * 2 * JITTER;
      if (alongZ) out[k * 3] = def.x0 + cc, out[k * 3 + 2] = def.z0 + a;
      else out[k * 3] = def.x0 + a, out[k * 3 + 2] = def.z0 + cc;
    }
  }
  // anything left over (rounding) goes in a last row
  while (k < n) { out[k * 3] = def.x0 + w * 0.5; out[k * 3 + 2] = def.z0 + d * 0.5; k++; }
}

/**
 * COUNTING SORT the clumps into chunk order (DESIGN 22.5 c42). Returns { order, start, nChunks }:
 * `order[j]` is the destination slot of source clump j, `start[c]` the first slot of chunk c.
 * The grid is the global one the shader measures on - floor(x / LOD.chunk) - so a chunk's centre
 * computed here and computed in the vertex shader are the same point.
 */
function partition(x, n) {
  const cs = LOD.chunk;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x0 = x[i * 3], z0 = x[i * 3 + 2];
    if (x0 < minX) minX = x0;
    if (x0 > maxX) maxX = x0;
    if (z0 < minZ) minZ = z0;
    if (z0 > maxZ) maxZ = z0;
  }
  if (!isFinite(minX)) { minX = 0; maxX = 0; minZ = 0; maxZ = 0; }
  const cx0 = Math.floor(minX / cs), cz0 = Math.floor(minZ / cs);
  const nx = Math.max(1, Math.floor(maxX / cs) - cx0 + 1);
  const nz = Math.max(1, Math.floor(maxZ / cs) - cz0 + 1);
  const ncell = nx * nz;
  const cid = new Int32Array(n);
  const cnt = new Int32Array(ncell + 1);
  for (let i = 0; i < n; i++) {
    let ax = Math.floor(x[i * 3] / cs) - cx0; if (ax < 0) ax = 0; else if (ax >= nx) ax = nx - 1;
    let az = Math.floor(x[i * 3 + 2] / cs) - cz0; if (az < 0) az = 0; else if (az >= nz) az = nz - 1;
    const c = az * nx + ax;
    cid[i] = c; cnt[c + 1]++;
  }
  for (let c = 1; c <= ncell; c++) cnt[c] += cnt[c - 1];
  const order = new Int32Array(n);
  const cur = new Int32Array(ncell);
  for (let c = 0; c < ncell; c++) cur[c] = cnt[c];
  for (let i = 0; i < n; i++) order[cur[cid[i]]++] = i;
  return { order, start: cnt, nChunks: ncell };
}

function plantField(def) {
  if (!def || !def.id) return null;
  let f = null;
  for (let i = 0; i < fields.length; i++) if (fields[i].id === def.id) { f = fields[i]; break; }
  if (f && f.planted) return f;

  const n = Math.max(1, def.clumps | 0 || 1000);
  const crop = def.crop || 'wheat';
  const cdef = dep.CROPS[crop] || dep.CROPS.wheat;
  if (!f) {
    f = {
      id: def.id, def, crop, name: def.name || cdef.name,
      x0: Math.min(def.x0, def.x1), x1: Math.max(def.x0, def.x1),
      z0: Math.min(def.z0, def.z1), z1: Math.max(def.z0, def.z1),
      total: n, alive: 0, cutCount: 0,
      prog: 1, gTimer: 0, lastQ: -1, active: 0,
      planted: false, chunks: null, chunkStart: null, nChunks: 0,
      farMesh: null, farGeo: null, farAttrs: null, farTris: 2, attr: null,
      qbuf: new Int32Array(QB), qn: 0, hash: null,
      delay: Math.max(20, (cdef.regrow || 210) * 0.35),
      regrowSec: Math.max(20, cdef.regrow || 210),
      carpetKey: null,
    };
    fields.push(f);
  }
  f.def = def; f.crop = crop;
  f.x0 = Math.min(def.x0, def.x1); f.x1 = Math.max(def.x0, def.x1);
  f.z0 = Math.min(def.z0, def.z1); f.z1 = Math.max(def.z0, def.z1);
  f.total = n; f.alive = n; f.cutCount = 0; f.prog = 1; f.gTimer = 0; f.lastQ = -1; f.active = 0;

  const rnd = mulberry(strHash(def.id) ^ 0x51ed);
  const tmp = new Float32Array(n * 3);
  layout(def, n, tmp);
  const rate = goldenRate();
  const rx0 = f.x0, rx1 = f.x1, rz0 = f.z0, rz1 = f.z1;
  // pass 1: compact the survivors (row order) - the hive stand at (92,-6) stays clear
  const kp = new Float32Array(n * 3);
  let kept = 0;
  for (let i = 0; i < n; i++) {
    const x = tmp[i * 3], z = tmp[i * 3 + 2];
    if (keptOut(def, x, z)) continue;
    // ROUND 6 (b93) - THE EDGE IS A DRIFT, NOT A LINE. A clump inside EDGE_FADE metres of the fence
    // survives with a probability that falls from 1.0 at the inside of the band to 0.50 at the
    // fence, so the last 3 m of every field thins out instead of ending on a straight edge. It is
    // deterministic (the field's own seed) so a save round-trips and a re-plant is identical.
    const edge = Math.min(x - rx0, rx1 - x, z - rz0, rz1 - z);
    if (edge < EDGE_FADE) {
      const t = edge <= 0 ? 0 : edge / EDGE_FADE;
      if (rnd() > 0.50 + 0.50 * t * t) continue;
    }
    kp[kept * 3] = x; kp[kept * 3 + 2] = z;
    kept++;
  }
  // ROUND 6 (b93) - VOLUNTEER plants in a 2.4 m band OUTSIDE the fence: last year's seed and the
  // tractor's spill. They join the same typed arrays as everything else, so they are drawn, cut,
  // mown, saved and counted exactly like the planted rows, and the floor sheet's 3.0 m alpha fade
  // runs through them instead of stopping at a rectangle.
  const vol = volunteers(rx0, rx1, rz0, rz1, rnd);
  const nv = vol.length / 2;
  const all = new Float32Array((kept + nv) * 3);
  for (let i = 0; i < kept; i++) { all[i * 3] = kp[i * 3]; all[i * 3 + 2] = kp[i * 3 + 2]; }
  for (let i = 0; i < nv; i++) {
    all[(kept + i) * 3] = vol[i * 2]; all[(kept + i) * 3 + 2] = vol[i * 2 + 1];
  }
  // pass 2: the chunk partition, then fill the final arrays in CHUNK order
  const part = partition(all, kept + nv);
  f.nChunks = part.nChunks;
  f.chunkStart = part.start;
  const N = kept + nv;
  const px = new Float32Array(N * 3);
  const pr = new Float32Array(N), ps = new Float32Array(N);
  const pp = new Float32Array(N), pt = new Float32Array(N);
  const pv = new Float32Array(N), pg = new Uint8Array(N);
  const pc = new Float32Array(N), pw = new Float32Array(N);
  const pgold = new Float32Array(N), pal = new Uint8Array(N);
  const pcut = new Float32Array(N), preg = new Float32Array(N);
  // ROUND 8 (c82) - THE PARTITION WAS COMPUTED AND NEVER APPLIED. `partition` counting-sorts the
  // clumps into CELL order and hands back `order`, where `order[p]` is the SOURCE (row order) index
  // of the clump that belongs at output slot p. The loop below read `all[j]` and wrote to slot
  // `order[j]` - the INVERSE permutation - so every chunk ended up holding a scrambled slice of the
  // row-ordered field instead of one 14 m cell. Measured on Home Wheat: chunk 9 spanned x 41.5 to
  // 82.9 and z 23.7 to 38.4, four cells wide, while its bounding sphere claimed cell (3,1).
  // Consequences that were live in the game: the near/mid/far bands were assigned by a chunk centre
  // that had nothing to do with the clumps inside it, so the frustum could not cull a band and the
  // far billboards dropped clumps at random. It also made any per-chunk distance test meaningless -
  // which is what the round-8 near-tuft LOD needs. Fixed by scattering with `order` the way it is
  // meant to be used: read the source at `order[j]`, write slot `j`.
  for (let j = 0; j < kept + nv; j++) {
    const d = part.order[j];
    const x = all[d * 3], z = all[d * 3 + 2];
    const y = dep.groundAt(x, z) || 0;
    px[j * 3] = x; px[j * 3 + 1] = y; px[j * 3 + 2] = z;
    pr[j] = rnd() * Math.PI * 2;
    // ROUND 6 (b93): a volunteer outside the fence is a scrawny plant, not a row crop - 0.62-0.86
    // of the planted scale, so the drift reads as straggle and not as a second field.
    ps[j] = d < kept ? 0.85 + rnd() * 0.30 : 0.62 + rnd() * 0.24;
    pp[j] = rnd() * Math.PI * 2;
    pt[j] = rnd() * 2 - 1;
    // >= 1 on purpose: a ripe field must be fully ripe; the variation only shows while regrowing
    pv[j] = 1.0 + rnd() * 0.16;
    pg[j] = (rnd() * 256) | 0;
    pw[j] = Math.min(1, f.prog * pv[j]);
    pgold[j] = (pg[j] / 255) < rate ? 1 : 0;
    pal[j] = 1;
    pcut[j] = -1; preg[j] = -1;
  }
  f.total = N;
  f.alive = N;
  f.planted_n = kept;          // the rows only; the rest are the volunteers outside the fence
  f.pos = px; f.rot = pr; f.scl = ps; f.phase = pp; f.tint = pt;
  f.gvar = pv; f.groll = pg; f.cut = pc; f.growth = pw;
  f.golden = pgold; f.aliveArr = pal; f.cutT = pcut; f.regrowT = preg;

  buildHash(f);
  if (sceneRef) {
    buildField(sceneRef, f, crop, cdef);
    // DESIGN 22.5 c41b: the dark mulch under the crop is built with the crop, so a field is
    // never planted without its floor and a floor is never left behind by a field that closed
    FLOOR.build(sceneRef, f);
  }
  f.planted = true;

  // a save that arrived before this field existed
  if (pendingSave && pendingSave.fields && pendingSave.fields[def.id]) applySave(f, pendingSave.fields[def.id]);
  return f;
}

function buildHash(f) {
  const pad = 3;
  const cx0 = Math.floor((f.x0 - pad) / CELL), cz0 = Math.floor((f.z0 - pad) / CELL);
  const nx = Math.floor((f.x1 + pad) / CELL) - cx0 + 1;
  const nz = Math.floor((f.z1 + pad) / CELL) - cz0 + 1;
  const ncell = nx * nz;
  const start = new Int32Array(ncell + 1);
  const cellOf = (i) => {
    const cx = Math.floor(f.pos[i * 3] / CELL) - cx0;
    const cz = Math.floor(f.pos[i * 3 + 2] / CELL) - cz0;
    if (cx < 0 || cz < 0 || cx >= nx || cz >= nz) return -1;
    return cz * nx + cx;
  };
  f.cellOf = cellOf; f.hcx0 = cx0; f.hcz0 = cz0; f.hnx = nx; f.hnz = nz;
  for (let i = 0; i < f.total; i++) { const c = cellOf(i); if (c >= 0) start[c + 1]++; }
  for (let c = 1; c <= ncell; c++) start[c] += start[c - 1];
  const items = new Int32Array(f.total);
  const cur = new Int32Array(ncell);
  for (let c = 0; c < ncell; c++) cur[c] = start[c];      // each cell writes into its own slice
  for (let i = 0; i < f.total; i++) { const c = cellOf(i); if (c >= 0) items[cur[c]++] = i; }
  f.hash = { start, items };
}

// ------------------------------------------------------------------ queries
/** Fill f.qbuf with the clump indices whose cell overlaps the box. Returns f.qn. Allocates nothing. */
export function queryBox(f, x0, z0, x1, z1) {
  const h = f.hash;
  let c0x = Math.floor(x0 / CELL) - f.hcx0, c1x = Math.floor(x1 / CELL) - f.hcx0;
  let c0z = Math.floor(z0 / CELL) - f.hcz0, c1z = Math.floor(z1 / CELL) - f.hcz0;
  if (c1x < 0 || c1z < 0 || c0x >= f.hnx || c0z >= f.hnz) { f.qn = 0; return 0; }
  if (c0x < 0) c0x = 0; if (c0z < 0) c0z = 0;
  if (c1x > f.hnx - 1) c1x = f.hnx - 1; if (c1z > f.hnz - 1) c1z = f.hnz - 1;
  const buf = f.qbuf, items = h.items, start = h.start;
  const max = buf.length;
  let n = 0;
  for (let cz = c0z; cz <= c1z; cz++) {
    const row = cz * f.hnx;
    for (let cx = c0x; cx <= c1x; cx++) {
      const c = row + cx;
      const e = start[c + 1];
      for (let k = start[c]; k < e; k++) { if (n >= max) { f.qn = n; return n; } buf[n++] = items[k]; }
    }
  }
  f.qn = n;
  return n;
}

export function fieldAt(x, z) {
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f.planted) continue;
    if (x >= f.x0 && x <= f.x1 && z >= f.z0 && z <= f.z1) return f;
  }
  return null;
}

export function byId(id) {
  for (let i = 0; i < fields.length; i++) if (fields[i].id === id) return fields[i];
  return null;
}

export function fieldPct(id) {
  const f = byId(id);
  if (!f || !f.total) return 0;
  return 1 - f.alive / f.total;
}

// ------------------------------------------------------------------ save
function rle(arr) {
  const out = [arr[0] | 0];
  let run = 1;
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] === arr[i - 1]) run++;
    else { out.push(run); run = 1; }
  }
  out.push(run);
  return out;
}

function applySave(f, s) {
  if (!s || !f.planted) return;
  if (typeof s.g === 'number' && isFinite(s.g)) f.prog = Math.max(0, Math.min(1, s.g));
  const r = s.cut;
  if (Array.isArray(r) && r.length) {
    let v = r[0] | 0, i = 0, alive = 0;
    for (let k = 1; k < r.length; k++) {
      const len = Math.max(0, r[k] | 0);
      for (let j = 0; j < len && i < f.total; j++, i++) {
        f.cut[i] = v; f.aliveArr[i] = v ? 0 : 1;
        f.regrowT[i] = -1; f.cutT[i] = -1;
        if (!v) alive++;
      }
      v = 1 - v;
    }
    while (i < f.total) { f.cut[i] = 0; f.aliveArr[i] = 1; alive++; i++; }
    f.alive = alive;
    f.cutCount = f.total - alive;
    f.active = f.cutCount;
    for (let j = 0; j < f.total; j++) f.growth[j] = Math.min(1, f.prog * f.gvar[j]);
    markAllAttr(f, 'aCut');
    markAllAttr(f, 'aGrowth');
  }
}

export function serialize() {
  const out = { v: 1, fields: {} };
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f.planted) continue;
    out.fields[f.id] = { g: Math.round(f.prog * 1000) / 1000, cut: rle(f.cut) };
  }
  return out;
}

export function deserialize(data) {
  pendingSave = data && data.fields ? data : null;
  if (!pendingSave) return;
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.planted && pendingSave.fields[f.id]) applySave(f, pendingSave.fields[f.id]);
  }
}

// ------------------------------------------------------------------ regrowth
export function regrowAll() {
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f.planted) continue;
    f.prog = 0.15;
    f.active = 0;
    for (let j = 0; j < f.total; j++) {
      f.cut[j] = 0; f.aliveArr[j] = 1; f.cutT[j] = -1; f.regrowT[j] = -1;
      f.growth[j] = 0.15 * f.gvar[j];
    }
    f.alive = f.total; f.cutCount = 0;
    markAllAttr(f, 'aCut'); markAllAttr(f, 'aGrowth'); markAllAttr(f, 'aGolden');
    dep.emit('crop:regrow', { id: f.id });
    dep.emit('field:pct', { id: f.id, pct: 0 });
  }
}

/** Refresh the golden attribute after a skill change (x4 Golden Touch). */
export function refreshGolden() {
  const rate = goldenRate();
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f.planted) continue;
    for (let j = 0; j < f.total; j++) f.golden[j] = (f.groll[j] / 255) < rate ? 1 : 0;
    markAllAttr(f, 'aGolden');
  }
}

/** Coarse regrowth step - called at most twice a second, never per frame. */
export function updateRegrow(dt, elapsed) {
  const S = dep.S;
  const rain = S.rainGrowth > 0 ? S.rainGrowth : 1;
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f.planted) continue;
    f.regrowSec = Math.max(20, (f.def && f.def.regrow) || (dep.CROPS[f.crop] && dep.CROPS[f.crop].regrow) || 210);
    f.delay = f.regrowSec * 0.35 / rain;
    f.prog = Math.min(1, f.prog + (dt / f.regrowSec) * rain);
    f.gTimer += dt;
    if (f.gTimer < 0.5) continue;
    f.gTimer = 0;

    let changed = false;
    let active = 0;
    let uncut = 0;
    const q64 = (v) => Math.round(v * 64) / 64;
    for (let j = 0; j < f.total; j++) {
      if (f.cut[j] > 0.5) {
        active++;
        if (elapsed - f.cutT[j] >= f.delay) {
          f.cut[j] = 0; f.aliveArr[j] = 1; f.cutT[j] = -1;
          f.regrowT[j] = elapsed; f.growth[j] = 0.15;
          f.alive++; f.cutCount--;
          uncut++;
          changed = true;
        }
        continue;
      }
      const rt = f.regrowT[j];
      if (rt >= 0) {
        active++;
        const g = Math.min(1, 0.15 + 0.85 * ((elapsed - rt) / f.regrowSec) * rain);
        if (Math.abs(g - f.growth[j]) > 0.012) { f.growth[j] = g; changed = true; }
        if (g >= 1) f.regrowT[j] = -1;
      } else {
        const g = q64(Math.min(1, f.prog * f.gvar[j]));
        if (g !== f.growth[j]) { f.growth[j] = g; changed = true; }
      }
    }
    f.active = active;
    if (changed) {
      if (uncut > 12) markAllAttr(f, 'aCut');
      markAllAttr(f, 'aGrowth');
    }
  }
}

// ------------------------------------------------------------------ life cycle
export function init(scene) {
  sceneRef = scene;
  plantOpen();
}

/**
 * Plant every field the player has open. Called from init() and from `game:new` /
 * `game:loaded` / `field:bought` - `plantField` returns early once a field is planted, so it is
 * safe (and cheap) to call as often as the bus likes.
 */
export function plantOpen() {
  const open = dep.S.fieldsOpen || {};
  let n = 0;
  for (let i = 0; i < dep.FIELDS.length; i++) {
    const def = dep.FIELDS[i];
    if (!def || !def.id) continue;
    if (!open[def.id]) continue;
    if (plantField(def)) n++;
  }
  return n;
}

/**
 * A fresh game: every field that is already planted goes back to whole and ripe. Without this a
 * second `newGame()` in the same session would inherit the previous farm's cut bitmap.
 */
export function resetAll() {
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (!f.planted) continue;
    f.prog = 1; f.gTimer = 0; f.lastQ = -1; f.active = 0; f.cutCount = 0; f.alive = f.total;
    for (let j = 0; j < f.total; j++) {
      f.cut[j] = 0; f.aliveArr[j] = 1; f.cutT[j] = -1; f.regrowT[j] = -1;
      f.growth[j] = Math.min(1, f.gvar[j]);
      f.golden[j] = (f.groll[j] / 255) < goldenRate() ? 1 : 0;
    }
    markAllAttr(f, 'aCut'); markAllAttr(f, 'aGrowth'); markAllAttr(f, 'aGolden');
  }
}

export function plant(id) {
  for (let i = 0; i < dep.FIELDS.length; i++) {
    if (dep.FIELDS[i].id === id) {
      const f = plantField(dep.FIELDS[i]);
      if (f) { dep.emit('field:pct', { id: f.id, pct: 0 }); return f; }
    }
  }
  return null;
}

export function setQuality(q) {
  lodDist = q === 'low' ? 44 : 68;
}

export function disposeField(f) {
  if (!f || !sceneRef) return;
  disposeChunks(sceneRef, f);
  FLOOR.dispose(sceneRef, f);
  f.planted = false;
}

export function lodDistance() { return lodDist; }