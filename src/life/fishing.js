// ---------------------------------------------------------------------------
// fishing.js - the rod mini-game (shop, $1 200).  E at the end of the jetty,
// click to cast, wait for the bobber to go under, click fast to hook, then stop
// the sliding marker inside the green zone three times.  Perch $30, trout $60,
// carp $90 and the rare golden koi $400.
//
// The HUD draws the bar from `state` below - it is a stable object, mutated in
// place, never replaced (DESIGN 19).
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D, regInteractable } from './deps.js';
import { buildVox, Rig, ringTexture, rr, clamp } from './vox.js';
import { P } from './places.js';
import { groundY } from './herd.js';
import { splash as waterRipple } from './wildlife.js';

/** the ripple's two numbers, kept in step with wildlife.js (b131) */
const RING_LIFE = 1.2;
const RING_SIZE = 1.2;

export const state = {
  active: false, phase: 'idle', marker: 0.5, zone: 0.3, zoneC: 0.5,
  message: '', fish: '', price: 0, needs: 0, got: 0, t: 0, dir: 1, speed: 0.6,
};

/**
 * The four fish.  `zone` is the FULL width of the green band (0..1 of the bar)
 * and `speed` how fast the marker crosses it per second, so the window a player
 * has to click inside is `zone / speed` seconds:
 *   perch 0.30 / 0.55 = 545 ms, trout 250 ms, carp 140 ms,
 *   koi   0.065 / 1.40 = 46 ms  - tiny zone, fast marker, and worth $400.
 * Round 4 note: the koi was 0.055 / 1.55 = 36 ms, and each good stop multiplies
 * the speed again, so the third stop was a 23 ms window - three in a row was
 * luck, not skill.  46 ms is still nine times harder than the perch and the
 * three-stop ramp is now x1.18 instead of x1.25.
 */
const FISH = [
  { id: 'perch', name: 'Perch', zone: 0.30, speed: 0.55, w: 50 },
  { id: 'trout', name: 'Trout', zone: 0.20, speed: 0.80, w: 28 },
  { id: 'carp', name: 'Carp', zone: 0.14, speed: 1.00, w: 18 },
  { id: 'koi', name: 'Golden Koi', zone: 0.065, speed: 1.40, w: 4 },
];
/** a test hook: the next catch is this fish (window.DBG.life.subs.Fishing.forceFish('koi')) */
let forced = null;

let bobber = null, act = null, hooked = null;
/**
 * ROUND 9 (b141): the LINE.  Round 8 had a bobber on the water and nothing
 * attached to it, so the mini-game read as a red dot appearing out of nowhere.
 * Now a 10-point catenary runs from the rod tip to the bobber, rebuilt in place
 * every frame (one pre-allocated Float32Array, no per-frame allocation), and it
 * is only drawn while a line is actually out.
 *
 * The rod tip is farmer's: he owns the viewmodel and the avatar's hands.  Until
 * he exports one (`API.md`, request below) life estimates it from the player:
 * hip height, half a stride in front, a hand's width to the right - which is
 * where a held rod points from both the first-person and the third-person view.
 */
const LINE_PTS = 10;
const linePos = new Float32Array(LINE_PTS * 3);
let lineMesh = null;
const rodTip = { x: 0, y: 0, z: 0 };
function estimateRodTip(out) {
  const p = D.S.player.pos;
  const f = D.S.player.fwd;
  const fx = f ? f.x : 0, fz = f ? f.z : -1;
  const fl = Math.sqrt(fx * fx + fz * fz) || 1;
  const ux = fx / fl, uz = fz / fl;
  const rx = -uz, rz = ux;
  out.x = p.x + ux * 0.42 + rx * 0.30;
  out.z = p.z + uz * 0.42 + rz * 0.30;
  out.y = p.y - 0.62;
  return out;
}
/** farmer may answer with a real tip; until then the estimate stands */
function farmerRodTip(out) {
  const F = D.Farmer;
  if (F && typeof F.rodTip === 'function') { try { return F.rodTip(out); } catch (e) { /* stub below */ } }
  return estimateRodTip(out);
}
/** round 7 (PROMPT 13): how many fish are in the sack TODAY. `S.stats.fish` is
 *  the lifetime count and core owns it; this is the daily one the save carries. */
let caughtToday = 0;
let ring = null, ringT = 0;
const spot = new THREE.Vector3(P.jetty.x, 0, P.jetty.z);
let biteIn = 0, resultT = 0;
let castDX = 0, castDZ = 1;

function bobberGeo() {
  return buildVox(v => {
    v.cube(0, 0.05, 0, 0.09, 0.09, 0.09, 0xc8452f);
    v.cube(0, 0.11, 0, 0.07, 0.05, 0.07, 0xf2ecda);
    v.cube(0, 0.16, 0, 0.015, 0.09, 0.015, 0x2e2c2a);
  });
}

function pickFish() {
  if (forced) {
    for (let i = 0; i < FISH.length; i++) if (FISH[i].id === forced) return FISH[i];
  }
  let total = 0;
  for (let i = 0; i < FISH.length; i++) total += FISH[i].w;
  let r = Math.random() * total;
  for (let i = 0; i < FISH.length; i++) { r -= FISH[i].w; if (r <= 0) return FISH[i]; }
  return FISH[0];
}

/** test hooks (window.DBG.life.subs.Fishing.*) */
export function forceFish(id) { forced = id || null; }
/** test hook: the bite comes at once instead of in 1.4-4.5 s (call it in 'wait') */
export function biteNow() { biteIn = 0.05; }

function begin() {
  if (state.active) return false;
  if (!(D.S.owns && D.S.owns.rod)) return false;
  pickWaterDir();
  state.active = true;
  state.phase = 'cast';
  state.message = 'Click to cast';
  state.fish = ''; state.price = 0; state.got = 0; state.needs = 3;
  state.t = 0;
  resultT = 0;
  return true;
}

function fail(msg) {
  state.phase = 'result';
  state.message = msg;
  state.t = 0;
  resultT = 2.2;
  state.active = true;
}

function caught(f) {
  state.phase = 'result';
  caughtToday++;
  state.message = f.name + '!  $' + price(f.id);
  // hud asked (API.md, Round 3) for the DISPLAY NAME here: the reel phase writes
  // f.name and the result used to write f.id, so the bar showed "koi" for a
  // moment.  The shape is unchanged - `fish` is still a string, `price` a number.
  state.fish = f.name;
  state.t = 0;
  resultT = 2.6;
  if (D.State.addItem) D.State.addItem('fish_' + f.id, 1);
  if (D.State.bumpStat) {
    D.State.bumpStat('fish', 1);
    if (f.id === 'koi') D.State.bumpStat('koi', 1);
  }
  if (D.Audio && D.Audio.play) { D.Audio.play('splash', { gain: 0.5 }); D.Audio.play('coin'); }
  if (D.Bus && D.Bus.emit) D.Bus.emit('fish:caught', { name: f.name, kind: f.id, price: price(f.id), x: spot.x, z: spot.z });
}

function price(id) {
  const g = D.Data && D.Data.GOODS && D.Data.GOODS['fish_' + id];
  return g ? g.price : 30;
}

/** one click or space - farmer may also call this directly while fishing */
export function click() {
  if (!state.active) return;
  if (state.phase === 'cast') {
    state.phase = 'wait';
    state.message = 'Wait for it...';
    const rain = D.S.weather.kind === 'rain' || D.S.weather.kind === 'storm';
    biteIn = rr(1.4, 4.5) * (rain ? 0.6 : 1);
    state.t = 0;
    if (D.Audio && D.Audio.play) D.Audio.play('splash', { gain: 0.3 });
    // the bobber lands: one soft ring where it hit (b131)
    waterRipple(spot.x + castDX * 4.2, spot.z + castDZ * 4.2, 0.7);
  } else if (state.phase === 'wait') {
    fail('Too early!');
  } else if (state.phase === 'bite') {
    const f = pickFish();
    hooked = f;
    state.phase = 'reel';
    state.fish = f.name;
    state.price = price(f.id);
    state.zone = f.zone;
    state.speed = f.speed;
    state.dir = 1;
    state.marker = 0.5;
    state.zoneC = rr(0.28, 0.72);
    state.got = 0;
    state.needs = 3;
    state.message = 'Stop it in the green!  0/3';
    if (D.Audio && D.Audio.play) D.Audio.play('reel', { gain: 0.4 });
  } else if (state.phase === 'reel') {
    const inZone = Math.abs(state.marker - state.zoneC) <= state.zone * 0.5;
    if (inZone) {
      state.got++;
      if (state.got >= state.needs) caught(hooked);
      else {
        state.zoneC = rr(0.25, 0.75);
        state.speed *= 1.18;
        state.message = 'Nice!  ' + state.got + '/' + state.needs;
        if (D.Audio && D.Audio.play) D.Audio.play('coin', { gain: 0.4 });
      }
    } else fail('It got away!');
  }
}

export function init(scene, contacts) {
  bobber = new Rig(scene, [{ geo: bobberGeo(), name: 'bobber', shadow: false }], 1, { shadow: false });
  bobber.hide(0);
  // a soft ring of light around the bobber while the line is in the water: at 8 m
  // a 0.2 m bobber is eight pixels, and the ring is what makes the player find
  // it (round 4, brief b66: "the bobber waits").
  //
  // ROUND 8 (b131): this was a HARD RingGeometry(0.62, 1, 20) at 0.5 opacity -
  // the second half of the "painted white spiral" on the pond.  It now carries
  // the same soft ringTexture() as the fish ripples in wildlife.js, at 0.18
  // alpha and 0.6 m across, so there is exactly one ring language on the water
  // and neither of them has a straight edge anywhere.
  {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({
      color: 0xcfe6f2, map: ringTexture(), transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, opacity: 0.18,
    });
    ring = new THREE.Mesh(g, m);
    ring.name = 'life-bobber-ring';
    ring.renderOrder = 7;
    ring.visible = false;
    scene.add(ring);
  }
  // ROUND 9 (b141): the line, one THREE.Line over a pre-allocated buffer
  {
    const g = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(linePos, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', attr);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const m = new THREE.LineBasicMaterial({ color: 0xdfe8e6, transparent: true, opacity: 0.62 });
    lineMesh = new THREE.Line(g, m);
    lineMesh.name = 'life-fishing-line';
    lineMesh.frustumCulled = false;
    lineMesh.visible = false;
    scene.add(lineMesh);
  }
  act = regInteractable({
    id: 'fish:jetty',
    pos: spot,
    /* DESIGN 21.4: the rod must win the E router whenever the player is within
       5 m of World.fishPoint and owns the rod.  farmer's router scores
       `distance - prio * 3`, so a prio of 6 puts this at -6 .. -1 wherever the
       player stands in the 5 m, which beats a machine pill (prio 0 or 1) at any
       distance inside the same circle. */
    radius: 5,
    key: 'E',
    label: () => 'Fish',
    price: () => 0,
    enabled: () => !!(D.S.owns && D.S.owns.rod) && !state.active,
    prio: () => {
      const p = D.S.player.pos;
      const dx = p.x - spot.x, dz = p.z - spot.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      return d < 5 ? 6 - d * 0.6 : 0;
    },
    action: begin,
    kind: 'fish',
  });
}

export function onRod() { /* the interactable is always registered; enabled() checks owns.rod */ }

export function start() { return begin(); }

/* ---------------------------------------------------------------------------
   The E fallback is GONE (round 6).

   farmer answered the round-3 request: his router now skips the facing test for
   any interactable with `prio > 3` (`src/farmer/interact.js`: `if (d > 0.001 &&
   pr <= 3 && o.kind !== 'machine')`), and the jetty claims prio up to 6, so
   standing on the jetty and looking along it works through the router like
   everything else.  Life no longer reaches into another module's rule.
--------------------------------------------------------------------------- */

let lastLeft = false;
let wantClick = false;

/**
 * farmer runs before life in the frame and calls Input.consumeMouse(), which
 * clears leftEdge; a quick click can also go down and up between two frames so
 * Input.mouse.left is missed too.  The mini-game therefore watches the button
 * itself - one passive listener, and it only does anything while a line is in
 * the water.  (farmer may also route clicks to Life.click(); both work.)
 */
function onMouseDown(e) {
  if (e.button === 0 && state.active) wantClick = true;
}
if (typeof window !== 'undefined') window.addEventListener('mousedown', onMouseDown, { passive: true });

export function update(dt, elapsed) {
  if (!bobber) return;
  // Keep the spot on the jetty end, wherever land put it.  World.fishPoint is
  // { pos: Vector3 } today and { x, y, z } would be just as good, so both are
  // read; the deck height is used when it is above the water, otherwise the
  // ground under the point.  (life does not move the spot: it follows land.)
  const fp = D.World.fishPoint;
  const src = (fp && fp.pos) ? fp.pos : fp;
  if (src && typeof src.x === 'number' && typeof src.z === 'number') {
    const y = typeof src.y === 'number' && src.y > 0 ? src.y : groundY(src.x, src.z);
    if (Math.abs(spot.x - src.x) > 1e-4 || Math.abs(spot.z - src.z) > 1e-4) {
      spot.set(src.x, y, src.z);
      // the cast direction depends on where the water is: only re-pick it when
      // the spot actually moved (land rebuilding the jetty mid-session)
      pickWaterDir();
    } else if (Math.abs(spot.y - y) > 1e-3) spot.y = y;
  }

  // farmer runs before life and consumeMouse() clears leftEdge, so watch the
  // held button and make the edge myself (Input.mouse.left is never cleared early)
  const I = D.Input;
  if (state.active) {
    if (wantClick) { wantClick = false; click(); }
    if (I) {
      const m = I.mouse;
      const left = !!(m && m.left);
      if (left && !lastLeft) click();
      lastLeft = left;
      if (I.pressed && I.pressed('Space')) click();
    }
  } else {
    lastLeft = false; wantClick = false;
  }

  if (!state.active) {
    bobber.setVisible(false); bobber.hide(0); bobber.flush();
    if (ring) ring.visible = false;
    if (lineMesh) lineMesh.visible = false;
    return;
  }
  bobber.setVisible(true);

  state.t += dt;
  if (state.phase === 'wait') {
    if (state.t >= biteIn) {
      state.phase = 'bite';
      state.t = 0;
      state.message = 'NOW!';
      if (D.Audio && D.Audio.play) D.Audio.play('splash', { gain: 0.6 });
      // ROUND 8 (b131): the ripple is spawned WHERE THE FISH TAKES THE LINE -
      // at the bobber, on the water, as one soft 0.6 m ring.  Nothing is drawn
      // on land's pond by hand any more.
      waterRipple(spot.x + castDX * 4.2, spot.z + castDZ * 4.2, 0.85);
    }
  } else if (state.phase === 'bite') {
    if (state.t > 0.95) fail('It got away!');
  } else if (state.phase === 'reel') {
    state.marker += state.dir * state.speed * dt;
    if (state.marker > 1) { state.marker = 1; state.dir = -1; }
    else if (state.marker < 0) { state.marker = 0; state.dir = 1; }
  } else if (state.phase === 'result') {
    if (state.t > resultT) { state.active = false; state.phase = 'idle'; state.message = ''; }
  }

  // the bobber: out on the water past the end of the jetty, dipping on a bite
  // ROUND 9 (b141): the bobber's origin is its BASE, so resting it at wy + 0.03
  // floated the whole float 3 cm above land's new surface.  It now rests at
  // wy - 0.02: the red body straddles the waterline, the white top and the
  // antenna stand above it, and a bite pulls it under.  Not on a depth band,
  // not under the surface - ON it, which is what `World.waterY` means.
  const wy = (D.World.waterY !== undefined ? D.World.waterY : P.pond.y);
  const dip = state.phase === 'bite' ? -0.10 + Math.sin(elapsed * 30) * 0.035
    : state.phase === 'wait' ? Math.sin(elapsed * 2.2) * 0.03
      : -0.02 + Math.sin(elapsed * 6) * 0.05;
  const dist = state.phase === 'cast' ? 0.6 : 4.2;
  const bx = spot.x + castDX * dist, bz = spot.z + castDZ * dist;
  const by = state.phase === 'cast' ? spot.y + 0.9 - state.t * 2.2 : wy - 0.02 + dip;
  const b = bobber.body(bx, by, bz, elapsed * 0.4, 2.4);
  bobber.part(0, 0, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  bobber.flush();
  // ROUND 9 (b141): the line from the rod tip to the bobber, one pre-allocated
  // buffer rewritten in place: a straight run with a shallow catenary sag, so
  // it reads as line under tension and not as a wire.
  if (lineMesh) {
    farmerRodTip(rodTip);
    const tx = rodTip.x, ty = rodTip.y + 0.10, tz = rodTip.z;
    const ex = bx, ey = by + 0.20, ez = bz;
    const dd = Math.sqrt((ex - tx) * (ex - tx) + (ez - tz) * (ez - tz));
    const sag = 0.10 + dd * 0.045;
    for (let i = 0; i < LINE_PTS; i++) {
      const t = i / (LINE_PTS - 1);
      const s = 4 * t * (1 - t);
      linePos[i * 3] = tx + (ex - tx) * t;
      linePos[i * 3 + 1] = ty + (ey - ty) * t - sag * s;
      linePos[i * 3 + 2] = tz + (ez - tz) * t;
    }
    lineMesh.geometry.attributes.position.needsUpdate = true;
    lineMesh.visible = true;
  }
  // the foam ring: one slow expanding circle, twice as fast on a bite.
  // ROUND 8: 0.6 m across at the end of a 1.2 s life, alpha never over 0.18 -
  // the same soft ring as the fish ripples, so the bobber reads as a place on
  // the water and not as a decal stuck to it.
  if (ring) {
    const inWater = state.phase === 'wait' || state.phase === 'bite';
    ring.visible = inWater;
    if (inWater) {
      ringT += dt * (state.phase === 'bite' ? 2.4 : 1) / RING_LIFE;
      if (ringT > 1) ringT = 0;
      const k = ringT;
      const g2 = 1 - (1 - k) * (1 - k);
      const s = RING_SIZE * (0.35 + g2 * 0.65);
      ring.position.set(bx, wy + 0.015, bz);
      ring.scale.set(s, 1, s);
      ring.material.opacity = 0.18 * (1 - k) * (1 - k);
    }
  }
}

/**
 * Which way is the water?  The bobber must be (a) over deep water, never on the
 * planks or the bank, and (b) IN FRONT of the player who is standing on the
 * jetty.  Round 4 bug: the old scan took the first direction that tied on
 * depth, and every direction within 9 m of the pond centre is equally deep, so
 * it cast due east - 50 degrees off the player's view, off screen (proved:
 * `debugInfo().bobberDist` 3.12 m but the bobber was outside the frustum).
 * Now the score is depth plus how much the direction agrees with "away from
 * the player" (or, when he is standing on the spot, away from the farm).
 */
function pickWaterDir() {
  const pp = D.S.player.pos;
  let ax = spot.x - pp.x, az = spot.z - pp.z;
  const al = Math.sqrt(ax * ax + az * az);
  if (al < 0.6) { ax = spot.x; az = spot.z; }           // away from the farm
  const fl = Math.sqrt(ax * ax + az * az) || 1;
  ax /= fl; az /= fl;
  let best = -1e9, bx = ax, bz = az;
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2;
    const dx = Math.cos(a), dz = Math.sin(a);
    const g = groundY(spot.x + dx * 5, spot.z + dz * 5);
    const score = -g * 3 + (dx * ax + dz * az) * 6;
    if (score > best) { best = score; bx = dx; bz = dz; }
  }
  castDX = bx; castDZ = bz;
}

/** internals for the console (window.DBG.life.subs.Fishing.debugInfo()) */
export function debugInfo() {
  const m = new THREE.Matrix4();
  let bx = 0, by = 0, bz = 0;
  if (bobber) { bobber.meshes[0].getMatrixAt(0, m); const p = new THREE.Vector3().setFromMatrixPosition(m); bx = p.x; by = p.y; bz = p.z; }
  const pp = D.S.player.pos;
  return {
    phase: state.phase, active: state.active, msg: state.message,
    marker: +state.marker.toFixed(3), zone: state.zone, zoneC: +state.zoneC.toFixed(3),
    got: state.got, needs: state.needs, fish: state.fish, price: state.price,
    spot: [Math.round(spot.x), +spot.y.toFixed(2), Math.round(spot.z)],
    bobber: bobber && bobber.meshes[0].visible ? [Math.round(bx * 10) / 10, Math.round(by * 100) / 100, Math.round(bz * 10) / 10] : 'hidden',
    bobberDist: +Math.sqrt((bx - pp.x) * (bx - pp.x) + (bz - pp.z) * (bz - pp.z)).toFixed(2),
    waterY: D.World.waterY,
  };
}

export function resetDaily() {
  state.active = false; state.phase = 'idle'; state.message = '';
  caughtToday = 0;
}
export function setQuality() {}
export function dodge() {}
export function writeDots(dots, i) { return i; }

// --------------------------------------------------------------- the save ---
/** round 7 (PROMPT 13): the fish caught today, and the rod (core owns `owns.rod`) */
export function fishState() {
  return { today: caughtToday | 0, rod: !!(D.S.owns && D.S.owns.rod) };
}
export function setFish(o) {
  if (!o || typeof o !== 'object') return;
  if (typeof o.today === 'number') caughtToday = Math.max(0, o.today | 0);
}
