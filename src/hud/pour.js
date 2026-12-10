// ---------------------------------------------------------------------------
// THE SALE POUR (round 5, brief P0-1 / backlog b74).
//
// PROMPT 2.3: "Walk to the farm trailer by the barn and press E: the sack pours a
// golden stream into the trailer, the grain piles up, and money counts up."
//
// farmer owns the 3D pour (interact.js grainPour) and land owns the trailer mesh
// and its pile; neither is mine to edit, and from the player's eye the 6 cm cubes
// and the heap inside the bed simply do not read. So hud draws the moment as its
// OWN overlay on a full-screen 2D canvas over the world:
//
//   * a golden stream - a tapered ribbon plus 40 pooled quads on a ballistic arc
//     from the sack (a point in front of and below the eye) to the trailer bed,
//     warm gold, with a little spread and a dark rim so it reads on the dirt AND
//     on the red barn;
//   * the pile in the trailer - 26 pooled quads heaped above the bed, growing with
//     the amount sold and resetting on the next sale;
//   * everything is projected with the live camera (deps.camera()), so the stream
//     follows the head, shortens with distance and stops when the trailer is
//     behind the player.
//
// No three.js import: the projection is done with camera.matrixWorldInverse and
// camera.projectionMatrix by hand. No per-frame allocation: every quad is pooled.
// Owner: hud.
// ---------------------------------------------------------------------------

import { D, camera } from './deps.js';
import { clamp } from './dom.js';
import { POINTS } from './layout.js';

const CAP = 40;          // pooled stream quads ("a few dozen")
const PILE = 26;         // pooled pile quads
const SPREAD = 0.34;     // metres of lateral spread at the end of the arc
const TAU = 6.283185307;

// warm gold, and the dark rim that keeps it off the dirt and off the barn
const GOLD = '#ffd75e';
const GOLD_HI = '#fff0c0';
const GOLD_LO = '#d99a24';
const RIM = 'rgba(26,17,6,0.42)';

const P = { x: 0, y: 0, z: 0 };      // scratch: a projected point

/** project a world point into CSS pixels. false when it is behind the camera. */
function project(cam, x, y, z, W, H){
  const e = cam.matrixWorldInverse.elements;
  const vx = e[0] * x + e[4] * y + e[8] * z + e[12];
  const vy = e[1] * x + e[5] * y + e[9] * z + e[13];
  const vz = e[2] * x + e[6] * y + e[10] * z + e[14];
  const vw = e[3] * x + e[7] * y + e[11] * z + e[15];
  const p = cam.projectionMatrix.elements;
  const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12] * vw;
  const cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13] * vw;
  const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15] * vw;
  if (!(cw > 1e-4)) return false;
  P.x = (cx / cw * 0.5 + 0.5) * W;
  P.y = (0.5 - cy / cw * 0.5) * H;
  P.z = cw;
  return true;
}

// a deterministic pseudo-random, so the heap never shimmers between frames
function rnd(i){ const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

export function createPour(layer){
  const cv = document.createElement('canvas');
  cv.className = 'pourfx';
  layer.appendChild(cv);
  const g = cv.getContext('2d');

  let W = 1280, H = 720, dpr = 1;
  let dirty = false;
  function resize(){
    W = Math.max(1, window.innerWidth | 0);
    H = Math.max(1, window.innerHeight | 0);
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    dirty = true;
  }
  resize();
  window.addEventListener('resize', resize);

  // ---- the pool. Every field is written once at sale() time; update only moves it.
  const q = new Array(CAP);
  for (let i = 0; i < CAP; i++){
    q[i] = { on: false, t0: 0, flight: 0.5, sp: 0, sz: 1, rot: 0, spin: 0, tint: 0 };
  }

  // ---- the state
  let running = false;      // is a pour in flight
  let t = 0;                // seconds since the pour started
  let dur = 1.0;            // how long the pour runs (0.8 - 1.4 s)
  let emitAcc = 0;
  let pile = 0;             // 0..1, the heap in the trailer
  let pileTo = 0;
  let grain = 0;            // units in this sale
  let sx = 0, sy = 0, sz = 0;    // the sack, in world metres
  let tx = 0, ty = 0, tz = 0;    // the trailer bed, in world metres

  /** where the sack is: a little in front of and below the eye, to the right */
  function sackPoint(){
    const s = D.S;
    const p = s && s.player && s.player.pos;
    if (!p) return false;
    const yaw = s.player.yaw || 0;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    sx = p.x + fx * 1.15 + rx * 0.34;
    sz = p.z + fz * 1.15 + rz * 0.34;
    sy = (p.y || 1.7) - 0.34;
    return true;
  }

  /** where the trailer bed is: land's sell point, or the layout copy */
  function trailerPoint(){
    const sp = D.world && D.world.sellPoint && D.world.sellPoint.pos;
    if (sp && sp.x != null){ tx = sp.x; ty = (sp.y || 0) + 1.15; tz = sp.z; return true; }
    tx = POINTS.sell.x; ty = 1.15; tz = POINTS.sell.z;
    return true;
  }

  /**
   * Start a pour. `amount` is the grain sold (units). The heap resets here -
   * "resets on the next sale" (brief P0-1).
   */
  function sale(amount){
    grain = Math.max(0, amount | 0);
    dur = clamp(0.8 + grain / 2600, 0.8, 1.4);
    pile = 0;
    pileTo = clamp(grain / 1500, 0.14, 1);
    t = 0; emitAcc = 0;
    for (let i = 0; i < CAP; i++) q[i].on = false;
    if (!sackPoint() || !trailerPoint()){ running = false; dirty = true; return; }
    running = true; dirty = true;
    // Row 10: the canvas is only in the layer tree while a pour is in flight
    cv.style.display = '';
  }

  /** one frame of the pour. dt is seconds. */
  function update(dt){
    const cam = camera();
    if (!running){
      if (dirty){
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, cv.width, cv.height);
        dirty = false;
      }
      return;
    }
    if (!cam || !cam.isCamera){ running = false; dirty = true; return; }

    t += dt;
    if (t > dur + 0.8){ running = false; dirty = true; return; }

    // the heap grows while the grain lands
    pile += (pileTo - pile) * clamp(dt * 2.6, 0, 1);

    // ---- project the two ends every frame: the head moves
    if (!project(cam, sx, sy, sz, W, H)){ dirty = true; return; }
    const ax = P.x, ay = P.y;
    if (!project(cam, tx, ty, tz, W, H)){ dirty = true; return; }
    const bx = P.x, by = P.y;
    // pixels per metre AT THE BED, straight from the perspective: a vertical fov of
    // `cam.fov` over H pixels means one metre at view distance z covers
    // (H/2) / (z * tan(fov/2)) pixels. Measuring it from two projected points instead
    // gave a ppm two or three times the truth and the whole pour came out the size of
    // a barn door (round 5, first attempt).
    const fovTan = Math.tan((cam.fov || 70) * 0.5 * Math.PI / 180) || 0.7;
    const ppm = clamp((H * 0.5) / (Math.max(0.4, P.z) * fovTan), 8, 220);

    // ---- emit the pooled quads along the arc
    emitAcc += dt;
    const step = 0.019;
    while (emitAcc > step){
      emitAcc -= step;
      if (t > dur) break;
      for (let i = 0; i < CAP; i++){
        if (q[i].on) continue;
        const o = q[i];
        o.on = true; o.t0 = t; o.flight = 0.40 + rnd(i * 3 + 1) * 0.22;
        o.sp = (rnd(i * 5 + 2) - 0.5) * 2;
        o.sz = 0.55 + rnd(i * 7 + 3) * 0.85;
        o.rot = rnd(i * 11 + 4) * TAU; o.spin = (rnd(i * 13 + 5) - 0.5) * 9;
        o.tint = rnd(i * 17 + 6);
        break;
      }
    }

    // ---- draw
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    const fade = t < dur ? 1 : clamp(1 - (t - dur) / 0.75, 0, 1);
    // the control point of the arc: above the midpoint, so the grain lobes over
    const mx = (ax + bx) * 0.5, my = Math.min(ay, by) - ppm * 1.15;

    // ---- the ribbon: a tapered band from the sack to the bed
    if (t < dur + 0.12){
      const w0 = ppm * 0.17, w1 = ppm * 0.05;
      g.beginPath();
      const N = 14;
      for (let i = 0; i <= N; i++){
        const k = i / N;
        const x = (1 - k) * (1 - k) * ax + 2 * (1 - k) * k * mx + k * k * bx;
        const y = (1 - k) * (1 - k) * ay + 2 * (1 - k) * k * my + k * k * by;
        const w = (w0 + (w1 - w0) * k) * fade;
        if (i === 0) g.moveTo(x - w, y); else g.lineTo(x - w, y);
      }
      for (let i = N; i >= 0; i--){
        const k = i / N;
        const x = (1 - k) * (1 - k) * ax + 2 * (1 - k) * k * mx + k * k * bx;
        const y = (1 - k) * (1 - k) * ay + 2 * (1 - k) * k * my + k * k * by;
        const w = (w0 + (w1 - w0) * k) * fade;
        g.lineTo(x + w, y);
      }
      g.closePath();
      const grad = g.createLinearGradient(ax, ay, bx, by);
      grad.addColorStop(0, GOLD_HI); grad.addColorStop(0.45, GOLD); grad.addColorStop(1, GOLD_LO);
      g.globalAlpha = 0.92 * fade;
      g.fillStyle = grad; g.fill();
      g.globalAlpha = 0.55 * fade;
      g.strokeStyle = RIM; g.lineWidth = 1.4; g.stroke();
      g.globalAlpha = 1;
    }

    // ---- the pooled quads: the spread, the tumble and the sparkle
    const dx = bx - ax, dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    for (let i = 0; i < CAP; i++){
      const o = q[i];
      if (!o.on) continue;
      const k = (t - o.t0) / o.flight;
      if (k >= 1){ o.on = false; continue; }
      const kk = clamp(k, 0, 1);
      const px = (1 - kk) * (1 - kk) * ax + 2 * (1 - kk) * kk * mx + kk * kk * bx;
      const py = (1 - kk) * (1 - kk) * ay + 2 * (1 - kk) * kk * my + kk * kk * by;
      const off = o.sp * SPREAD * ppm * 0.5 * kk;
      const x = px + nx * off, y = py + ny * off;
      const r = ppm * 0.038 * o.sz * (1.05 - kk * 0.35) * fade;
      if (r < 0.6) continue;
      g.save();
      g.translate(x, y);
      g.rotate(o.rot + o.spin * (t - o.t0));
      // a dark rim first, so the gold reads on the dirt AND on the red barn
      g.globalAlpha = 0.5 * fade;
      g.fillStyle = RIM;
      g.beginPath(); g.ellipse(0, 0, r * 1.5, r * 1.05, 0, 0, TAU); g.fill();
      g.globalAlpha = fade;
      g.fillStyle = o.tint > 0.72 ? GOLD_HI : (o.tint > 0.3 ? GOLD : GOLD_LO);
      g.beginPath(); g.ellipse(0, 0, r, r * 0.72, 0, 0, TAU); g.fill();
      g.restore();
    }
    g.globalAlpha = 1;

    // ---- the heap in the trailer: pooled quads above the bed, growing with the sale
    if (pile > 0.004){
      const hw = ppm * (0.55 + pile * 0.95);        // half width of the heap
      const hh = ppm * (0.09 + pile * 0.55);        // its height
      g.save();
      // a soft contact shadow so the heap sits IN the bed
      g.globalAlpha = 0.34 * Math.min(1, pile * 3);
      g.fillStyle = 'rgba(24,15,4,0.9)';
      g.beginPath(); g.ellipse(bx, by + hh * 0.18, hw * 1.06, hh * 0.30, 0, 0, TAU); g.fill();
      for (let i = 0; i < PILE; i++){
        const u = rnd(i * 3 + 11), v = rnd(i * 5 + 12);
        // a dome: wide at the bottom, narrow at the top
        const ox = (u - 0.5) * 2 * hw * (1 - v * 0.55);
        const oy = -v * hh;
        const r = ppm * (0.10 + 0.09 * rnd(i * 7 + 13)) * (0.55 + pile * 0.7);
        g.globalAlpha = clamp(0.62 + pile * 0.38, 0, 1);
        // mostly mid gold, a few deep ones for grain and a couple of highlights -
        // an all-highlight heap read as a white blob over the brown bed
        g.fillStyle = i % 7 === 0 ? GOLD_HI : (i % 3 === 0 ? GOLD_LO : GOLD);
        g.beginPath(); g.ellipse(bx + ox, by + oy, r, r * 0.78, u * 3, 0, TAU); g.fill();
      }
      g.globalAlpha = 1;
      g.restore();
    }
  }

  return { el: cv, sale, update, get grain(){ return grain; }, get active(){ return running; } };
}
