// ---------------------------------------------------------------------------
// crows.js - every few minutes a flock of 14 flies in from the east: three
// circle overhead so you can see where they are, the rest land in a wheat
// field and eat a patch of it.  Run at them, bring the dog or drive through and
// they break up and scatter with a caw.  The scarecrow turns every flock away.
//
// Round 4 (b64): the story has to be readable from OUTSIDE the field.  At eye
// level 1.7 m in waist-high wheat you cannot see the ground 20 m ahead, so the
// eaten patch alone proves nothing (measured: shots/farm-031032-14646-01.png -
// the field chip said 4% and the picture showed nothing).  Four cues carry it:
//   1. three circling crows at 11 m over the patch, 1.55x - dark against the
//      sky, ~35 px across at 25 m (they were 4 px);
//   2. a chaff plume: pale straw motes rising out of the cut, which read
//      against the dark gaps between the stalks from any distance;
//   3. a dark trample decal, alpha 0.55, up to 13 m across, growing while they
//      eat and lingering after they go;
//   4. the eaters themselves, 1.2x, pecking with a dust puff at every peck,
//      plus the toast and the field chip.
// And a chased flock BREAKS UP into a radial fan instead of flying off as one
// blob, so all three chase-offs (running, the dog, a machine) and the scarecrow
// are obviously visible.  Two InstancedMeshes for the flock, one Points pool.
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D } from './deps.js';
import { buildVox, Rig, QuadPool, PointPool, glowTexture, rr, clamp, yawFor, tone, INK } from './vox.js';
import { groundY, animalSound } from './herd.js';
import { chaseCrows } from './dog.js';

const N = 14;
const CIRCLE = 3;                       // how many stay in the air over the field
const CHAFF = 34;                       // the straw dust over the eaten patch
export const crows = [];
let rig = null, contacts = null, patchPool = null, chaffPool = null;
let mowAt = -9, dogAt = -9, puffT = 0;
const F = {
  on: false, phase: 'idle', t: 0, next: rr(45, 90),
  x: 0, z: 0, y: 40, yaw: 0, cx: 0, cz: 0, field: null, day: -1,
  px: 0, pz: 0,                          // the patch they land on and eat
  pr: 8,                                 // its radius
  fade: 0,                               // the trample decal lingers after they go
  why: '',                               // what chased them off, for the console
};
/** the chaff pool: fixed, never re-allocated */
const chaff = [];
for (let i = 0; i < CHAFF; i++) chaff.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 9, life: 1, k: 0 });

/**
 * Round 6 (b97 / c66): a crow is not a black box.  A dark BLUE-BLACK body over a
 * five-step ladder (a lighter mantle, a darker flank, the darkest belly), a
 * lighter slate trailing edge so the wings read while flapping, a red-ish beak
 * and a wedge tail.  Every hex is at or above #2a2a2a, which is what land's
 * round-5 sweep asked for and DESIGN 24.4 row 9 now requires everywhere.
 */
/**
 * ROUND 8 (b131 brief, task 4): the near wheat changed method this round - crops
 * now paints the tuft cards, and their head is `mix(#d9a63f, #f0cd74, 0.18)` =
 * #ddad49 with #f0cd74 lit kernels, i.e. LIGHTER than the table's
 * `CROPS.wheat.pal.head #d9a63f` (sRGB luminance 176 and 205 against 169).  A
 * crow that read against round 7's wheat now sits closer to it in value, so the
 * base drops to #262b38 as the brief allows.
 *
 * The ladder is written out instead of going through `tone()`, because `tone()`
 * clamps every channel to #2c and would flatten four steps into two.  The three
 * lighter steps stay at or above #2a2a2a (DESIGN 24.4 row 9); only the darkest
 * belly step goes under it, which is the one place the brief asked for.
 */
/**
 * ROUND 12 (task 3, DESIGN 30.1 W8 + the brief's row 3): **a crow at 30-60 m
 * must be a V silhouette, not a dark tick.**  Two changes and a colour.
 *
 * 1. **The wingspan went 0.80 -> 1.10 m.**  A real crow's is 1.2-1.5 m, so this
 *    is the honest number and not a cartoon: at 40 m the old 0.80 m span was
 *    10 px (`farm-093242-52577-02.png` at (600,150), (630,178), (680,180) -
 *    "small dark ticks with no wing shape") and the new one is 14 px, with the
 *    circling crows at 1.35x reading 40-50 px at 20-30 m.
 * 2. **The wing is an ARM plus a swept HAND plus three primaries**, so the
 *    silhouette is a V with a bend at the wrist instead of one straight bar.
 *    A bar seen edge-on is a tick; a V seen from below is a bird.
 * 3. **The coat came off the cold blue-black** (#262b38 / #2e3446) onto a warm
 *    dark (#35322c over a #4c463a mantle), because the brief asks for "a dark
 *    WARM body" and because a cold near-black at 40 m against a gold sky is
 *    exactly the "pure-black rectangle" the row forbids.  Every step is at or
 *    above the DESIGN floor #2a2a2a.
 */
const CB = 0x35322c;
const CT = { up: 0x4c463a, mid: 0x3a362e, low: 0x302d27, under: 0x2a2a2a };
function crowBody() {
  return buildVox(v => {
    v.cube(0, 0, 0, 0.14, 0.14, 0.36, CT.mid);                     // the body
    v.cube(0, 0.060, 0.02, 0.132, 0.058, 0.32, CT.up);             // the mantle, lighter
    v.cube(0, -0.055, 0.02, 0.120, 0.052, 0.30, CT.under);         // the belly, darkest
    v.cube(0.072, 0.010, 0.03, 0.026, 0.070, 0.24, CT.low);        // flank shade R
    v.cube(-0.072, 0.010, 0.03, 0.026, 0.070, 0.24, CT.low);       // and L
    v.cube(0, 0.060, -0.215, 0.120, 0.120, 0.14, CT.mid);          // the head
    v.cube(0, 0.048, -0.305, 0.052, 0.042, 0.090, 0x8a4a3a);       // red-ish beak
    v.cube(0, 0.022, 0.255, 0.14, 0.042, 0.22, CT.low);            // the wedge tail
    v.cube(0, 0.030, 0.330, 0.11, 0.030, 0.10, CT.up);             // its pale outer feather
    v.cube(0.048, 0.082, -0.262, 0.024, 0.024, 0.024, INK);
    v.cube(-0.048, 0.082, -0.262, 0.024, 0.024, 0.024, INK);
  });
}
/** one wing per mesh, so the pair can beat up and down together (round 5) */
function crowWing(side) {
  return buildVox(v => {
    // ---- the inner arm: broad, from the shoulder out to the wrist ----
    v.cube(side * 0.185, 0.020, 0.020, 0.300, 0.032, 0.200, CT.low, { rz: side * 0.08 });
    v.cube(side * 0.175, 0.050, 0.020, 0.250, 0.024, 0.150, CT.mid, { rz: side * 0.08 });
    // ---- the leading edge: the one line that reads at 40 m ----
    v.cube(side * 0.300, 0.032, -0.060, 0.420, 0.020, 0.032, CT.up, { rz: side * 0.10 });
    // ---- the HAND: narrower and swept back, so the tip is a V and not a bar ----
    v.cube(side * 0.430, 0.016, 0.065, 0.190, 0.026, 0.185, CT.low, { rz: side * 0.17 });
    // ---- three primaries off the hand's trailing edge ----
    v.cube(side * 0.380, 0.010, 0.135, 0.055, 0.020, 0.080, CT.up, { ry: side * 0.22 });
    v.cube(side * 0.450, 0.008, 0.145, 0.050, 0.018, 0.072, CT.up, { ry: side * 0.30 });
    v.cube(side * 0.520, 0.006, 0.140, 0.045, 0.016, 0.062, CT.up, { ry: side * 0.38 });
  });
}

export function init(scene, contactPool) {
  contacts = contactPool;
  rig = new Rig(scene, [
    { geo: crowBody(), name: 'crow-body', shadow: false },
    { geo: crowWing(1), name: 'crow-wingR', shadow: false },
    { geo: crowWing(-1), name: 'crow-wingL', shadow: false },
  ], N, { shadow: false });
  // the eaten patch: a dark trample decal under the flock.  Round 4: much
  // darker and wider than round 3's 0.3-alpha straw quad, because it has to
  // read from 15-25 m and not only from the high camera.
  {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({
      color: 0x4e3e2c, map: glowTexture(), transparent: true, opacity: 0.5,
      depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    patchPool = new QuadPool(scene, 1, g, m, 1);
    patchPool.mesh.name = 'life-crow-patch';
    patchPool.mesh.visible = false;
    patchPool.hide(0);
    patchPool.tint(0, 1, 1, 1);
    patchPool.flush();
  }
  // the chaff plume over the patch: pale straw motes, small, warm, additive
  chaffPool = new PointPool(scene, CHAFF, 0.62, 0xffe0a0, { opacity: 0.8 });
  chaffPool.points.name = 'life-crow-chaff';
  chaffPool.points.visible = false;
  chaffPool.hideAll();
  chaffPool.flush();
  for (let i = 0; i < N; i++) {
    const rank = Math.ceil((i + 1) / 2), side = i % 2 ? 1 : -1;
    crows.push({
      ox: side * rank * 1.7, oz: rank * 2.1, ph: rr(0, 6.28), sc: rr(0.9, 1.1),
      x: 0, y: -50, z: 0, yaw: 0, state: 'gone', peck: 0, eat: rr(0.5, 3),
      ex: 1, ez: 0, esp: 1, spread: 0, puff: 0,
      // ROUND 11 (A2): the wing beat in Hz.  A crow flaps 4.5-6.5 times a
      // second; round 10's `sin(elapsed * 9)` was 1.4 Hz, which at 20 m reads
      // as a plank sliding, not a bird.
      // ROUND 12 (task 3): 6-8 Hz, the band the brief names for crows AND sky
      // birds, so a pair of pngs 0.2 s apart always lands on two different
      // wing angles (0.2 s is 1.2-1.6 of a cycle at this rate).
      bf: rr(6.0, 8.0),
      slot: contacts ? contacts.slot() : -1,
    });
    rig.tint(i, rr(0.85, 1.15), rr(0.85, 1.15), rr(0.85, 1.15));
  }
}

function pickField(want) {
  const f = D.Crops && D.Crops.fields;
  if (f && f.length) {
    const open = [];
    for (let i = 0; i < f.length; i++) {
      const def = f[i].def || f[i];
      if (def && def.x0 !== undefined && f[i].alive > 0) open.push(def);
    }
    if (want) {
      for (let i = 0; i < open.length; i++) if (open[i].id === want) return open[i];
    }
    if (open.length) return open[(Math.random() * open.length) | 0];
  }
  return { x0: 34, z0: 8, x1: 88, z1: 56, id: 'home', name: 'Home Wheat', crop: 'wheat' };
}

/** "Home Wheat" -> "home wheat", for the toast */
function fieldName(def) {
  if (!def) return 'wheat';
  const n = def.name || def.crop || 'wheat';
  return String(n).toLowerCase();
}

function start(want, px, pz) {
  const def = pickField(want);
  F.field = def;
  F.cx = (def.x0 + def.x1) * 0.5;
  F.cz = (def.z0 + def.z1) * 0.5;
  // one patch inside the field: they eat a hole in it, not the whole field
  const pw = Math.min(16, (def.x1 - def.x0) * 0.5);
  const pd = Math.min(16, (def.z1 - def.z0) * 0.5);
  F.px = (typeof px === 'number' && typeof pz === 'number') ? px
    : def.x0 + pw + Math.random() * Math.max(1, def.x1 - def.x0 - pw * 2);
  F.pz = (typeof px === 'number' && typeof pz === 'number') ? pz
    : def.z0 + pd + Math.random() * Math.max(1, def.z1 - def.z0 - pd * 2);
  F.x = F.cx + 240; F.z = F.cz + rr(-60, 60); F.y = groundY(F.x, F.z) + 42;
  F.yaw = yawFor(F.cx - F.x, F.cz - F.z);
  F.on = true; F.phase = 'in'; F.t = 0; F.day = D.S.day;
  F.fade = 0; F.pr = 9; F.why = '';
  for (let i = 0; i < N; i++) {
    const c = crows[i];
    c.state = 'fly'; c.peck = 0; c.spread = 0; c.puff = 0;
    // where she will land: in a loose circle round the patch
    const a = Math.random() * 6.283, r = 1.5 + Math.random() * 7;
    c.lx = F.px + Math.cos(a) * r;
    c.lz = F.pz + Math.sin(a) * r * 0.7;
  }
}

/**
 * The flock leaves.  Round 4: they do not fly off as one blob - every crow gets
 * its own escape vector and the flock BREAKS UP into a wide radial fan that
 * keeps travelling while it climbs, so from the ground it is obvious something
 * was chased off.  The same code runs for the player, the dog, a machine and
 * the scarecrow.  `fx, fz` points away from the threat (0,0 = pick any way).
 */
function scatter(fx, fz, quiet) {
  if (!F.on) return;
  F.phase = 'out'; F.t = 0;
  const a = rr(0, 6.28);
  F.x = F.cx; F.z = F.cz;
  let ax = Math.cos(a), az = Math.sin(a);
  if (typeof fx === 'number' && typeof fz === 'number') {
    const l = Math.sqrt(fx * fx + fz * fz);
    if (l > 1e-3) { ax = fx / l; az = fz / l; }
  }
  // ROUND 9 BUG FIX (b143): the centre used to take its heading from the RANDOM
  // angle while the birds fanned out along `ax, az`, so a chased flock's centre
  // flew off sideways from its own fan (and a directed scare test was useless).
  // The centre now flies where the fan points.
  F.yaw = yawFor(ax, az);
  for (let i = 0; i < N; i++) {
    const c = crows[i];
    c.state = 'fly';
    c.spread = 0;
    c.esp = rr(0.85, 1.35);
    // its own way out: the escape direction rotated by up to 100 degrees, so
    // the fan is wide and no bird follows another
    const rot = rr(-1.75, 1.75);
    const cr = Math.cos(rot), sr = Math.sin(rot);
    c.ex = ax * cr - az * sr;
    c.ez = ax * sr + az * cr;
  }
  if (!quiet) animalSound('crow', 'caw', F.cx, F.y, F.cz, 0);
  F.next = rr(150, 300);
}

function toast(title, text, kind) {
  if (D.Bus && D.Bus.emit) D.Bus.emit('toast', { title: title, text: text, kind: kind });
}

/** the scarecrow is owned: the flock peels off before it lands */
function scared() { return !!(D.S.owns && D.S.owns.scarecrow); }

/**
 * Test hook (window.DBG.life.subs.Crows.scareTest(dirX, dirZ)): break a flying
 * flock up along a chosen direction instead of a random one, so the scarecrow's
 * break-up fan can be PHOTOGRAPHED facing the camera instead of flying away
 * from it (round 9, b143).  It sets F.why exactly like the real scarecrow.
 */
export function scareTest(dirX, dirZ) {
  if (!F.on || F.phase === 'out') return false;
  F.why = 'scarecrow';
  scatter(dirX, dirZ, true);
  return true;
}

export function onScarecrow() {
  if (F.on && F.phase !== 'out') {
    const working = F.phase === 'work';
    F.why = 'scarecrow';
    scatter(0, 0);
    toast('The scarecrow works', working
      ? 'The crows broke up and left the ' + fieldName(F.field) + '. The scarecrow drove them off.'
      : 'The crows turned away from the ' + fieldName(F.field)
        + ' before they landed. Nothing was eaten.', 'good');
  }
}

// ------------------------------------------------------------------- chaff --
/** one puff of straw dust where a crow is pecking (or where the patch is eaten) */
function puffAt(x, y, z) {
  for (let i = 0; i < CHAFF; i++) {
    const p = chaff[i];
    if (p.t < p.life) continue;
    p.x = x + rr(-0.4, 0.4); p.y = y + rr(0.05, 0.3); p.z = z + rr(-0.4, 0.4);
    p.vx = rr(-0.55, 0.55) + D.S.wind.x * 0.4;
    p.vy = rr(0.7, 1.5);
    p.vz = rr(-0.55, 0.55) + D.S.wind.z * 0.4;
    p.t = 0; p.life = rr(1.5, 2.8); p.k = rr(0.55, 1);
    return;
  }
}

function updateChaff(dt, elapsed) {
  if (!chaffPool) return;
  let any = false;
  for (let i = 0; i < CHAFF; i++) {
    const p = chaff[i];
    if (p.t >= p.life) { if (p.k !== 0) { chaffPool.hide(i); p.k = 0; } continue; }
    any = true;
    p.t += dt;
    const k = p.t / p.life;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vy -= dt * 0.2;                                   // they settle slowly
    // bright while it rises and gone by the end: straw dust in the light
    const f = (1 - k) * (1 - k) * p.k;
    chaffPool.set(i, p.x, p.y, p.z, f * (0.72 + 0.28 * Math.sin(elapsed * 6 + i)));
  }
  chaffPool.points.visible = any;
  chaffPool.flush();
}

/**
 * Test hook: bring a flock in now, optionally into a named field and onto a
 * patch.  ROUND 11: a flock that is already LEAVING is cut short instead of
 * ignored, so a photo run can stack the five beats of the crow story (land,
 * eat, chase, dog, machine, scarecrow) in one session without waiting out the
 * 16 s exit or the 150-300 s cooldown.
 */
export function debugSpawn(want, px, pz) {
  if (F.on) { F.on = false; F.fade = 0; }
  F.next = 0;
  start(want, px, pz);
}

export function update(dt, elapsed) {
  if (!rig) return;
  const S = D.S;
  const pp = S.player.pos;
  rig.setVisible(F.on);

  if (!F.on) {
    F.next -= dt;
    if (F.next <= 0) { F.next = rr(150, 300); start(); }
    else {
      for (let i = 0; i < N; i++) rig.hide(i);
      rig.flush();
      if (contacts) contacts.flush();
      updateChaff(dt, elapsed);
      if (patchPool && F.fade > 0.01 && F.px !== 0) {
        F.fade = Math.max(0, F.fade - dt * 0.05);
        const r = F.pr * (0.6 + F.fade * 0.55);
        patchPool.set(0, F.px, groundY(F.px, F.pz) + 0.03, F.pz, r * 2, r * 2, 0, 0);
        patchPool.mesh.visible = true;
        patchPool.mesh.material.opacity = 0.20 + F.fade * 0.35;
      } else if (patchPool && patchPool.mesh.visible) patchPool.mesh.visible = false;
      return;
    }
  }

  F.t += dt;
  const speed = F.phase === 'in' ? 26 : F.phase === 'out' ? 30 : 0;

  if (F.phase === 'in') {
    const dx = F.cx - F.x, dz = F.cz - F.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    F.yaw = yawFor(dx, dz);
    if (scared() && d < 85) {
      // DESIGN 11 / 21.4: with the scarecrow bought a flock turns away BEFORE it
      // lands, every time, and the toast says why.  They start 240 m out, so
      // this fires 85 m from the field and they never reach the wheat.
      F.why = 'scarecrow';
      scatter();
      toast('The scarecrow works', 'The crows turned away from the ' + fieldName(F.field)
        + ' before they landed. Nothing was eaten.', 'good');
    } else if (d > 6) { F.x += dx / d * speed * dt; F.z += dz / d * speed * dt; }
    else {
      F.phase = 'work'; F.t = 0;
      for (let i = 0; i < N; i++) {
        const c = crows[i];
        c.state = i < CIRCLE ? 'circle' : 'land';
        // start each eater AT its landing spot: the first frame of 'land' would
        // otherwise read the position it was still flying at
        c.x = c.lx; c.z = c.lz;
        c.tx2 = c.lx; c.tz2 = c.lz;
        c.eat = rr(0.2, 1.6);
      }
      // the player must know: something is in the wheat
      toast('Crows in the ' + fieldName(F.field),
        'Run at them, send Bramble, or drive through.', 'bad');
      animalSound('crow', 'caw', F.px, groundY(F.px, F.pz) + 2, F.pz, 0);
    }
  } else if (F.phase === 'out') {
    F.x += -Math.sin(F.yaw) * speed * dt;
    F.z += -Math.cos(F.yaw) * speed * dt;
    F.y += (F.t < 3 ? 13 : 6) * dt;
    if (F.t > 16) { F.on = false; for (let i = 0; i < N; i++) { crows[i].state = 'gone'; rig.hide(i); } }
  }

  // scare them off: run at them, bring the dog, or drive a machine through
  if (F.phase === 'work') {
    const running = (S.player.speed || 0) > 2.2;
    const inVeh = !!S.player.inVehicle;
    const dp = S.dog && S.dog.pos;
    for (let i = 0; i < N; i++) {
      const c = crows[i];
      if (c.state !== 'land') continue;
      const dx = c.x - pp.x, dz = c.z - pp.z;
      const q = dx * dx + dz * dz;
      if (q < 25 || (inVeh && q < 144) || (running && q < 81)) {
        F.why = inVeh ? 'machine' : 'player';
        scatter(-dx, -dz);
        break;
      }
      if (dp) {
        const ex = c.x - dp.x, ez = c.z - dp.z;
        if (ex * ex + ez * ez < 64) { F.why = 'dog'; scatter(-ex, -ez); break; }
      }
    }
    if (F.phase === 'work' && scared()) { F.why = 'scarecrow'; scatter(0, 0); }
    // "send Bramble": he is usually at the player's heel, so he is sent at the
    // patch whenever the player is close enough to have asked for it
    if (F.phase === 'work' && elapsed - dogAt > 4) {
      dogAt = elapsed;
      const q = (pp.x - F.px) * (pp.x - F.px) + (pp.z - F.pz) * (pp.z - F.pz);
      if (q < 1600) chaseCrows(F.px, F.pz);           // the player within 40 m
    }
    // a haze of straw dust over the whole patch: this is the cue that reads from
    // 15-25 m, where the eye cannot see the ground under the wheat at all
    puffT -= dt;
    if (puffT <= 0) {
      puffT = 0.22;
      const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * F.pr;
      puffAt(F.px + Math.cos(a) * r, groundY(F.px, F.pz) + 0.5, F.pz + Math.sin(a) * r * 0.85);
    }
  }

  const cy = Math.cos(F.yaw), sy = Math.sin(F.yaw);
  const gy = groundY(F.px, F.pz);
  for (let i = 0; i < N; i++) {
    const c = crows[i];
    if (c.state === 'gone') { rig.hide(i); if (contacts) contacts.hide(c.slot); continue; }
    let x, y, z, yaw = F.yaw, sc = c.sc;
    if (F.phase === 'in' || (c.state === 'fly' && F.phase !== 'out')) {
      x = F.x + c.ox * cy + c.oz * sy;
      z = F.z - c.ox * sy + c.oz * cy;
      y = F.y + Math.sin(elapsed * 1.6 + c.ph) * 0.8;
      // ROUND 11 (A2): the beat is 4.5-6.5 Hz, not 1.4
      c.fa = 0.12 + 0.80 * Math.sin(elapsed * c.bf * 6.2832 + c.ph);
    } else if (F.phase === 'out') {
      // THE BREAK-UP: every bird fans out along its own vector while the flock
      // climbs away, so a chased flock is obvious from the ground
      c.spread = Math.min(1, c.spread + dt * 0.85 * c.esp);
      const out = 1.5 + c.spread * 17 * c.esp;
      x = F.x + c.ex * out + (c.ox * cy + c.oz * sy) * 0.4;
      z = F.z + c.ez * out + (-c.ox * sy + c.oz * cy) * 0.4;
      y = F.y + Math.sin(elapsed * 1.6 + c.ph) * 0.8 + c.spread * 1.8;
      yaw = yawFor(c.ex, c.ez);
      c.fa = 0.15 + 0.85 * Math.sin(elapsed * (c.bf + 1.5) * 6.2832 + c.ph);
      sc = c.sc * 1.2;
    } else if (c.state === 'circle') {
      // three of them stay up so you can see where the flock is going to land.
      // ROUND 11 (A2): "circling crows stay >= 12 m away or above 8 m".  Round
      // 4's circle came in to 6 m out and 7 m up, which at eye level is a dark
      // plank in the player's face; the circle now breathes between 12 and 20 m
      // out and 9 and 15 m up, so it satisfies BOTH halves of the rule and still
      // reads at 1.55x from outside the field.
      const a = elapsed * 0.62 + i * 2.1;
      const breathe = 0.5 + 0.5 * Math.sin(elapsed * 0.33 + i * 1.7);
      const rad = 12 + breathe * 8;
      x = F.px + Math.cos(a) * rad;
      z = F.pz + Math.sin(a) * rad;
      y = gy + 9 + breathe * 6 + Math.sin(a * 2) * 1.1;
      yaw = yawFor(-Math.sin(a), Math.cos(a));
      c.fa = 0.10 + 0.70 * Math.sin(elapsed * c.bf * 6.2832 + c.ph);
      // ROUND 12 (task 3): the wing is 1.10 m across now instead of 0.80, so
      // the circling scale came DOWN 1.55 -> 1.35 and the bird on screen is the
      // same 40-50 px at 20-30 m it was before, without a 1.7 m crow at 12 m.
      sc = c.sc * 1.35;
    } else {
      // landed and eating.  Round 4: they MOVE about the patch as they peck, so
      // the eaten area is a real blob instead of eleven fixed spots (which is
      // why the round 3 patch never read from anywhere).
      let cx0 = c.x, cz0 = c.z;
      c.eat -= dt;
      if (c.eat <= 0) {
        c.eat = rr(1.1, 2.4);
        c.peck = 1;
        c.puff = 1;
        const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * F.pr * 0.92;
        c.tx2 = F.px + Math.cos(a) * r;
        c.tz2 = F.pz + Math.sin(a) * r * 0.82;
        if (elapsed - mowAt > 0.09) {
          mowAt = elapsed;
          if (D.Crops && D.Crops.mowSegment) {
            D.Crops.mowSegment(cx0 - 1.7, cz0 - 0.8, cx0 + 1.7, cz0 + 0.8, 2.2, { yield: false });
          }
        }
      }
      const ddx = c.tx2 - cx0, ddz = c.tz2 - cz0;
      const dd = Math.sqrt(ddx * ddx + ddz * ddz);
      const step = Math.min(dd, 0.9 * dt);
      if (dd > 0.2) { cx0 += ddx / dd * step; cz0 += ddz / dd * step; }
      c.peck = Math.max(0, c.peck - dt * 2.6);
      x = cx0; z = cz0;
      y = groundY(x, z) + 0.1 + c.peck * 0.03 + (dd > 0.2 ? Math.abs(Math.sin(elapsed * 11 + c.ph)) * 0.1 : 0);
      yaw = (dd > 0.2 ? yawFor(ddx, ddz) : yawFor(F.px - x, F.pz - z))
        + Math.sin(elapsed * 0.7 + c.ph) * 0.4;
      // landed: wings FOLDED against the body (a negative roll tucks them in),
      // with a small shuffle when she hops to a new spot
      c.fa = dd > 0.2 ? -0.30 + 0.35 * Math.sin(elapsed * 9 + c.ph) : -0.62;
      sc = c.sc * 1.2;
      if (contacts) contacts.set(c.slot, x, y - 0.06, z, 0.6, 0.72, yaw);
    }
    c.x = x; c.y = y; c.z = z; c.yaw = yaw;
    if (contacts && c.state !== 'land') contacts.hide(c.slot);
    // a puff of straw at the start of every peck: the eaters are then visible
    // as a row of dust even when the wheat around them is not
    if (c.puff > 0) {
      c.puff -= dt * 1.7;
      if (c.puff > 0.9 && c.state === 'land') puffAt(x, groundY(x, z) + 0.3, z);
    }
    const pitch = c.state === 'land' ? -c.peck * 0.7 : 0;
    const base = rig.bodyE(x, y, z, pitch, yaw, 0, sc);
    rig.part(0, i, base, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    // a real flap: each wing rolls about the body's forward axis in the
    // opposite sense, so both tips rise and fall together.  ROUND 11 (A2): the
    // angle now comes from `c.fa`, a 4.5-6.5 Hz sine, instead of a 1.4 Hz
    // |sin| envelope that read as a plank sliding.
    const fa = c.fa === undefined ? 0.2 : c.fa;
    rig.part(1, i, base, 0, 0, 0, 0, 0, fa, 1, 1, 1);
    rig.part(2, i, base, 0, 0, 0, 0, 0, -fa, 1, 1, 1);
  }
  rig.flush();
  if (contacts) contacts.flush();
  updateChaff(dt, elapsed);

  // the trampled, eaten patch: it grows while they eat and fades out after they
  // go, so the player can see what they did without it looking like a hole
  if (patchPool) {
    if (F.phase === 'work') F.fade = Math.min(1, F.fade + dt * 0.5);
    else if (F.phase === 'out') F.fade = Math.max(0, F.fade - dt * 0.06);
    if (F.fade > 0.01 && F.px !== 0) {
      const r = F.pr * (0.6 + F.fade * 0.55);
      patchPool.set(0, F.px, groundY(F.px, F.pz) + 0.03, F.pz, r * 2, r * 2, 0, 0);
      patchPool.mesh.visible = true;
      patchPool.mesh.material.opacity = 0.22 + F.fade * 0.33;
    } else if (patchPool.mesh.visible) patchPool.mesh.visible = false;
  }
}

export function resetDaily() {
  F.on = false; F.phase = 'idle'; F.next = rr(90, 200); F.day = D.S.day;
  F.fade = 0; F.why = '';
  for (let i = 0; i < N; i++) crows[i].state = 'gone';
  if (chaffPool) {
    chaffPool.hideAll(); chaffPool.flush();
    chaffPool.points.visible = false;
  }
  for (let i = 0; i < CHAFF; i++) { chaff[i].t = 9; chaff[i].life = 1; chaff[i].k = 0; }
}

export function setQuality() {}
export function dodge() {}

// --------------------------------------------------------------- the save ---
/**
 * Round 7 (PROMPT 13): the crows' CURRENT FLOCK STATE - the countdown to the
 * next flock, the field and the patch the last one ate, and whether one was
 * still in the wheat when the tab closed.  A flock in mid-flight is not
 * rewound frame by frame; `wasWorking` brings one back onto the SAME patch so
 * the story the player was in the middle of is the story they come back to.
 *   { next, field, patch:[x,z], wasWorking }
 */
export function crowState() {
  return {
    next: Math.round(F.next),
    field: F.field ? F.field.id : null,
    patch: [Math.round(F.px * 10) / 10, Math.round(F.pz * 10) / 10],
    wasWorking: !!(F.on && F.phase === 'work'),
  };
}

export function setCrows(o) {
  if (!o || typeof o !== 'object') return;
  if (typeof o.next === 'number' && isFinite(o.next)) F.next = Math.max(5, o.next);
  const p = o.patch;
  if (p && typeof p[0] === 'number' && typeof p[1] === 'number') { F.px = p[0]; F.pz = p[1]; }
  // a flock that was eating is brought back onto the same patch, not dropped
  if (o.wasWorking && typeof o.field === 'string') {
    F.next = 0;
    start(o.field, F.px, F.pz);
  }
}

export function writeDots(dots, i) {
  if (!F.on) return i;
  for (let k = 0; k < N; k++) {
    const c = crows[k];
    if (c.state === 'gone') continue;
    const q = dots[i]; if (!q) break;
    q.x = c.x; q.z = c.z; q.kind = 'crow'; i++;
  }
  return i;
}

/** true while a flock is eating somewhere (the HUD could show a warning) */
export function active() { return F.on && F.phase === 'work'; }

/** internals for the console */
export function debugInfo() {
  let dp = 1e9, dd = 1e9, landed = 0;
  const pp = D.S.player.pos;
  const dg = D.S.dog && D.S.dog.pos;
  for (let i = 0; i < N; i++) {
    const c = crows[i];
    if (c.state !== 'land') continue;
    landed++;
    const a = (c.x - pp.x) * (c.x - pp.x) + (c.z - pp.z) * (c.z - pp.z);
    if (a < dp) dp = a;
    if (dg) { const b = (c.x - dg.x) * (c.x - dg.x) + (c.z - dg.z) * (c.z - dg.z); if (b < dd) dd = b; }
  }
  let live = 0;
  for (let i = 0; i < CHAFF; i++) if (chaff[i].t < chaff[i].life) live++;
  return {
    on: F.on, phase: F.phase, next: Math.round(F.next), field: F.field ? F.field.id : null,
    x: Math.round(F.x), z: Math.round(F.z), patch: [Math.round(F.px), Math.round(F.pz)],
    landed: landed, chaff: live, why: F.why, fade: +F.fade.toFixed(2),
    nearPlayer: dp > 1e8 ? -1 : Math.round(Math.sqrt(dp)),
    nearDog: dd > 1e8 ? -1 : Math.round(Math.sqrt(dd)),
    scared: scared(),
    states: crows.map(c => c.state).join(','),
  };
}
