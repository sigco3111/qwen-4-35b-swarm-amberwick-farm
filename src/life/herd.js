// ---------------------------------------------------------------------------
// herd.js - the bits every animal system shares: ground height, solids,
// wandering, turning, and the animal-sound helper.
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D } from './deps.js';
import { pushOutOfSolids, P } from './places.js';
import { rr, yawFor } from './vox.js';

/** ground height under a point (World.groundAt is pure and always there) */
export function groundY(x, z) { return D.World.groundAt(x, z); }

/**
 * keep an animal out of the buildings and on the map.  a = {x, y, z}.
 * land's collide is the authority; pushOutOfSolids is the fallback for the
 * 13 building footprints in places.js so nothing ever stands in a wall.
 */
export function resolveSolid(a, rad, skip) {
  D.World.collide(a, rad);
  pushOutOfSolids(a, rad, skip);
  const r2 = a.x * a.x + a.z * a.z;
  if (r2 > P.valleyR * P.valleyR) {
    const s = P.valleyR / Math.sqrt(r2);
    a.x *= s; a.z *= s;
  }
}

/** choose a new wander target inside a rect, at least minD away */
export function pickTarget(a, rect, minD) {
  for (let i = 0; i < 6; i++) {
    const x = rect.x0 + Math.random() * (rect.x1 - rect.x0);
    const z = rect.z0 + Math.random() * (rect.z1 - rect.z0);
    const dx = x - a.x, dz = z - a.z;
    if (dx * dx + dz * dz > minD * minD) { a.tx = x; a.tz = z; return; }
  }
  a.tx = rect.x0 + Math.random() * (rect.x1 - rect.x0);
  a.tz = rect.z0 + Math.random() * (rect.z1 - rect.z0);
}

/** step toward a.tx/a.tz; returns 1 when the target is reached */
export function moveToward(a, dt, speed) {
  const dx = a.tx - a.x, dz = a.tz - a.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 0.12) return 1;
  const step = Math.min(d, speed * dt);
  a.x += dx / d * step;
  a.z += dz / d * step;
  a.moving = 1;
  return d - step < 0.12 ? 1 : 0;
}

/** turn the yaw toward the direction of travel */
export function faceTravel(a, dt, rate) {
  const dx = a.tx - a.x, dz = a.tz - a.z;
  if (dx * dx + dz * dz < 1e-6) return;
  const want = yawFor(dx, dz);
  let d = want - a.yaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const m = rate * dt;
  a.yaw += d > m ? m : d < -m ? -m : d;
}

/** yaw toward a point */
export function yawToPoint(a, x, z) { return yawFor(x - a.x, z - a.z); }

// ---------- sound ----------
const _snd = { kind: '', pos: new THREE.Vector3() };
let _lastSound = 0;

/**
 * one animal noise.  Reuses the payload object (emitted events are rare and
 * listeners must not keep it) and never plays two of the same kind closer than
 * `gap` seconds, so ten hens do not turn the yard into a noise wall.
 */
export function animalSound(kind, name, x, y, z, gap) {
  const now = performance.now() * 0.001;
  if (gap && now - _lastSound < gap) return false;
  _lastSound = now;
  _snd.kind = kind;
  _snd.pos.set(x, y, z);
  if (D.Audio && D.Audio.play) D.Audio.play(name, { pos: _snd.pos });
  if (D.Bus && D.Bus.emit) D.Bus.emit('animal:sound', _snd);
  return true;
}

/** a soft random timer for "every so often" events */
export function every(a, key, min, max) {
  if (a[key] <= 0) { a[key] = rr(min, max); return true; }
  return false;
}
