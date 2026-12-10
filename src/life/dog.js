// ---------------------------------------------------------------------------
// dog.js - BRAMBLE.  Trots 2.5 m behind you, sits when you stop, naps when you
// stand still, bolts at the chickens now and then, waits at the farmhouse door
// when you go inside, sleeps by his doghouse at night, runs beside the tractor
// and rolls over when you pet him.  Five InstancedMeshes, one dog.
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D, regInteractable } from './deps.js';
import { buildVox, Rig, rr, clamp, yawFor, tone, INK } from './vox.js';
import { P, isNight } from './places.js';
import { groundY, resolveSolid, animalSound } from './herd.js';
import { chickens, scare as scareChickens } from './chickens.js';

const d = {
  x: P.doghouse.x + 1.2, z: P.doghouse.z + 1.4, y: 0, yaw: Math.PI,
  ph: 0, state: 'follow', stillT: 0, chaseT: 0, chaseTimer: rr(20, 45),
  petT: 0, petCool: 0, sitAmt: 0, curlAmt: 0, moveAmt: 0, attention: 0,
  tx: 0, tz: 0, side: 0, seed: rr(0, 10), boltT: 0, barkT: 0, tint: 0,
  photoState: null, photoHold: false,
  vpos: new THREE.Vector3(), slot: -1, name: 'Bramble',
  /** round 7: the day he was last petted, so the save can carry "petted today" */
  petDay: -1, pets: 0,
  /** round 8: the second bark of a pet, and the wiggle phase */
  bark2: 0, wig: 0,
  /** round 8: seconds of "no mercy teleport" left, so a restored position is seen */
  restT: 6,
  /** round 9: one-shot gate for the "waits at the door" placement */
  waited: false,
  /** round 13 (V1): photo probe - force the follow state toward a fixed point */
  force: 0, fx: 0, fz: 0,
};
export const bramble = d;

let rig = null, contacts = null;

/**
 * Round 6 (b97): round 5 gave Bramble a collar and a cream patch, but he was
 * still "a brown box" because the chest was 0.32 wide AND 0.32 tall - a dog's
 * ribcage is NARROW side to side and DEEP top to bottom - and the muzzle was
 * one cube.  Now:
 *   - a chest 0.26 wide and 0.36 deep, a tapering barrel and a dark saddle
 *     with a cream rump patch under it;
 *   - a MUZZLE THAT TAPERS: three slabs 0.17 -> 0.13 -> 0.095 to the nose;
 *   - big floppy ears that hang past the jaw;
 *   - legs with a knee, a thinner pastern and a cream PAW;
 *   - a five-step tone ladder (light back, mid flank, dark belly, darkest
 *     underline) so he is not one brown mass from any side.
 */
/**
 * ROUND 11 (task 3) - the coat came UP a step and the ladder opened out.
 * `farm-085529-7639-02.png` at (0-110, 510-620) is "a brown plank" because the
 * whole dog sat between 0.60 and 0.95 of a mid tan under a golden-hour sun with
 * ACES over the top: four tones that rendered as one.  The base is lighter and
 * the ladder 1.00 / 0.88 / 0.76 / 0.66, so at 2 m the lit back, the flank, the
 * belly and the underline are four readable steps and the cream bib and paws
 * break the mass.  The HEAD and the EARS are also 10-15 % bigger, because at 2 m
 * the head is what says "dog".
 */
/**
 * ROUND 13 (F14): the ladder opened again.  1.00 / 0.88 / 0.76 / 0.66 is a 34 %
 * spread on a mid tan and under the golden grade + ACES the four steps land in
 * two; the brief asks for a readable value ladder at 4 m.  Now 1.00 / 0.82 /
 * 0.64 / 0.50 (a 50 % spread) with the saddle and ears a clear step darker
 * again, so at 4 m he shows lit back / mid flank / dark saddle / cream bib and
 * socks - five marks, not one brown mass.
 */
const BASE = 0xb07c4a;                    // the tan coat
const T_UP = tone(BASE, 1.00), T_MID = tone(BASE, 0.82), T_LOW = tone(BASE, 0.64), T_UNDER = tone(BASE, 0.50);
const SADDLE = 0x7d5730, EAR = 0x6b4c32, CREAM = 0xefe4cc, SOCK = 0xe4d8bc;

function bodyGeo() {
  return buildVox(v => {
    // ---- the ribcage: narrow side to side, DEEP top to bottom ----
    v.cube(0, 0.36, -0.24, 0.26, 0.36, 0.34, T_UP);                 // chest, deep
    v.cube(0, 0.34, 0.04, 0.28, 0.32, 0.34, T_UP);                  // girth
    v.cube(0, 0.38, 0.30, 0.24, 0.30, 0.26, T_MID);                 // rump, narrower
    v.cube(0, 0.52, 0.04, 0.24, 0.09, 0.50, SADDLE);                // the saddle, dark
    v.cube(0.132, 0.42, 0.06, 0.030, 0.18, 0.36, SADDLE);           // saddle down the flank R
    v.cube(-0.132, 0.42, 0.06, 0.030, 0.18, 0.36, SADDLE);          // and L
    v.cube(0, 0.22, 0.02, 0.24, 0.10, 0.50, T_LOW);                 // belly
    v.cube(0, 0.175, 0.04, 0.19, 0.06, 0.40, T_UNDER);              // underline, darkest
    v.cube(0, 0.30, -0.42, 0.20, 0.26, 0.13, CREAM);                // cream chest / bib
    v.cube(0, 0.42, 0.44, 0.20, 0.18, 0.13, CREAM);                 // cream rump patch
    v.cube(0, 0.48, -0.30, 0.22, 0.22, 0.20, T_MID);                // neck root
    v.cube(0, 0.34, -0.34, 0.16, 0.16, 0.14, SOCK);                 // the cream throat
  });
}

function headGeo() {
  return buildVox(v => {
    v.cube(0, 0.09, -0.04, 0.22, 0.26, 0.22, T_MID, { rx: 0.16 });  // the neck, tapered
    v.cube(0, 0.25, -0.10, 0.27, 0.24, 0.26, T_UP);                 // skull, bigger
    v.cube(0, 0.31, -0.21, 0.20, 0.11, 0.15, CREAM);                // cream brow / blaze
    // ---- the muzzle TAPERS: 0.19 -> 0.145 -> 0.10 ----
    v.cube(0, 0.21, -0.26, 0.19, 0.16, 0.15, T_UP);
    v.cube(0, 0.195, -0.36, 0.145, 0.13, 0.13, SOCK);
    v.cube(0, 0.185, -0.44, 0.10, 0.10, 0.095, SOCK);
    v.cube(0, 0.205, -0.50, 0.08, 0.07, 0.06, INK);                 // the nose
    v.cube(0, 0.13, -0.39, 0.11, 0.05, 0.15, T_UNDER);              // the jaw, dark
    // ---- the collar: the one thing that says "farm dog" from any angle ----
    v.cube(0, 0.115, -0.045, 0.26, 0.062, 0.25, 0xc8452f);
    v.cube(0, 0.055, -0.115, 0.05, 0.05, 0.022, 0xe8b83a);          // brass tag
    // ---- big floppy ears that hang past the jaw ----
    v.cube(0.150, 0.175, -0.02, 0.06, 0.30, 0.16, EAR, { rz: 0.16 });
    v.cube(-0.150, 0.175, -0.02, 0.06, 0.30, 0.16, EAR, { rz: -0.16 });
    v.cube(0.160, 0.055, -0.02, 0.055, 0.11, 0.13, tone(0x5a4230, 0.9));
    v.cube(-0.160, 0.055, -0.02, 0.055, 0.11, 0.13, tone(0x5a4230, 0.9));
    v.cube(0.080, 0.275, -0.21, 0.05, 0.05, 0.034, INK);            // eye R
    v.cube(-0.080, 0.275, -0.21, 0.05, 0.05, 0.034, INK);           // eye L
  });
}

/**
 * One leg, hanging from its own shoulder or hip: upper, KNEE, a thinner
 * pastern and a cream PAW with toes.  The x offset is baked in and z is zero,
 * so the joint translation places it and an X rotation swings it about its own
 * hip and nothing else.
 */
function legGeo(side, front) {
  const x = side * (front ? 0.098 : 0.104);
  return buildVox(v => {
    v.cube(x, -0.10, 0, 0.115, 0.22, 0.135, T_MID);                 // upper
    v.cube(x, -0.215, -0.005, 0.125, 0.085, 0.145, T_LOW);          // the knee / elbow
    v.cube(x, -0.28, 0.005, 0.088, 0.13, 0.10, SOCK);               // pastern, cream sock
    v.cube(x, -0.355, -0.03, 0.125, 0.075, 0.175, CREAM);           // the paw
    v.cube(x, -0.355, -0.105, 0.105, 0.06, 0.05, SOCK);             // toes
  });
}

function tailGeo() {
  return buildVox(v => {
    v.cube(0, 0.05, 0.11, 0.09, 0.10, 0.24, T_MID, { rx: -0.55 });
    v.cube(0, 0.16, 0.21, 0.08, 0.09, 0.13, T_UP, { rx: -0.75 });
    v.cube(0, 0.245, 0.245, 0.07, 0.09, 0.09, CREAM, { rx: -0.95 });// the cream tip
  });
}

/**
 * ROUND 8 (b123, DESIGN 26.8): "the pet reaction (a wiggle and a bark)".
 *
 * Round 7's reaction was a barrel roll - `pitch = roll * 1.9`, i.e. the whole
 * dog tipping onto his back over 1.9 s.  At 2-3 m that reads as a dog falling
 * over, and the brief asked for a WIGGLE.  Now:
 *
 *   - `d.petT` runs 1.6 s and drives `d.wig`, a damped side-to-side oscillation
 *     (six half-cycles, amplitude decaying with the remaining time) applied to
 *     the body roll, the head yaw and the tail;
 *   - a small hop at the start of it, so the wiggle has weight;
 *   - one bark on the frame he is petted, and a second 0.45 s later.
 *
 * The roll-over is gone; `d.rollT` stays in the state object (0) so a round-7
 * save still loads.
 */
function pet() {
  if (d.petT > 0 || d.petCool > 0) return;
  d.petT = 1.6;
  d.petCool = 2.5;
  d.attention = 1;
  // round 7 (PROMPT 13): "has he been petted today" is part of the daily state
  d.petDay = D.S.day;
  d.pets++;
  if (D.Audio && D.Audio.play) D.Audio.play('bark');
  d.bark2 = 0.45;
  if (D.Bus && D.Bus.emit) D.Bus.emit('petted', { name: d.name, x: d.x, z: d.z, day: d.petDay });
}

export function init(scene, contactPool) {
  contacts = contactPool;
  // round 6: four legs, four meshes (+2 draw calls for one dog).  A trot is a
  // DIAGONAL gait - front-left with back-right - and one mesh with both legs
  // baked in can only swing them together, which is what made him look like a
  // toy on a stick.
  rig = new Rig(scene, [
    { geo: bodyGeo(), name: 'dog-body' },
    { geo: headGeo(), name: 'dog-head' },
    { geo: legGeo(1, true), name: 'dog-legFL' },
    { geo: legGeo(-1, true), name: 'dog-legFR' },
    { geo: legGeo(1, false), name: 'dog-legBL' },
    { geo: legGeo(-1, false), name: 'dog-legBR' },
    { geo: tailGeo(), name: 'dog-tail' },
  ], 1);
  d.slot = contacts ? contacts.slot() : -1;
  d.y = groundY(d.x, d.z);
  d.vpos.set(d.x, d.y, d.z);
  regInteractable({
    id: 'dog:pet',
    pos: d.vpos,
    radius: 2.6,
    key: 'E',
    label: () => 'Pet ' + d.name,
    enabled: () => d.petT <= 0 && d.petCool <= 0,
    action: pet,
    kind: 'animal',
  });
}

export function update(dt, elapsed) {
  if (!rig) return;
  const S = D.S;
  if (S.dog && S.dog.name) d.name = S.dog.name;
  const p = S.player.pos;
  const px = p.x, pz = p.z;
  let fx = S.player.fwd ? S.player.fwd.x : 0;
  let fz = S.player.fwd ? S.player.fwd.z : -1;
  const fl = Math.sqrt(fx * fx + fz * fz) || 1;
  fx /= fl; fz /= fl;
  const rx = -fz, rz = fx;                       // right-hand side of the player
  const spd = S.player.speed || 0;
  const still = spd < 0.3;
  d.stillT = still ? d.stillT + dt : 0;
  const indoor = D.World.isIndoor(p);
  const night = isNight(S.t);
  const veh = S.player.inVehicle;
  d.petT = Math.max(0, d.petT - dt);
  d.petCool = Math.max(0, d.petCool - dt);
  d.barkT = Math.max(0, d.barkT - dt);
  // round 8: the second bark of a pet, and the wiggle it drives
  if (d.bark2 > 0) {
    d.bark2 -= dt;
    if (d.bark2 <= 0) { d.bark2 = 0; if (D.Audio && D.Audio.play) D.Audio.play('bark', { gain: 0.7 }); }
  }
  // a damped side-to-side wiggle: six half-cycles over the 1.6 s, amplitude
  // falling with the time left, so he settles rather than snapping to a stop
  d.wig = d.petT > 0
    ? Math.sin((1 - d.petT / 1.6) * Math.PI * 6) * (d.petT / 1.6)
    : 0;

  // ---- which state are we in ----
  let state = 'follow';
  // ROUND 13 (V1) photo probe: `runTo(x, z)` forces the follow state toward a
  // fixed point so Bramble can be photographed trotting past a parked camera
  // while the player stands still.  Test hook; nothing in the game sets it.
  /* ROUND 14 (L1) photo probe: `d.photoState` pins the state (sit / nap / follow)
     and `d.photoHold` freezes his feet, so a pose can be photographed from the
     side at 3 m without the player having to stand still for two seconds first. */
  if (d.photoState) state = d.photoState;
  else if (d.force > 0) state = 'follow';
  else if (d.petT > 0) state = 'pet';
  /* ROUND 15 (P10): `indoor` moved ABOVE `night`. On the owner's 2-minute night
     the old order meant that walking into the farmhouse after dark put Bramble
     straight to sleep by his doghouse 30 m away, and PROMPT 7 asks for BOTH:
     "waits at the door when you go inside" and "sleeps by his doghouse at
     night". Indoors wins - he waits at the door - and the doghouse is his bed
     whenever you are outside after dark. */
  else if (indoor) state = 'wait';
  else if (night) state = 'sleep';
  else if (veh) state = 'vehicle';
  else if (d.chaseT > 0) state = 'chase';
  // ROUND 9 (b142, PROMPT 7): "sits when you stop" - round 8 waited 4 s, which
  // at a standstill reads as "he is ignoring me".  1.8 s is the beat a player
  // expects, and the nap moves from 20 s to 12 s so "stand still long enough"
  // is reachable inside one photo run.
  else if (d.stillT > 12) state = 'nap';
  else if (d.stillT > 1.8) state = 'sit';
  d.state = state;
  if (S.dog) S.dog.state = state;

  /**
   * ROUND 9 (b142): "waits at the door when you go inside".  He follows you in
   * with you, and then resolveSolid is real and he cannot walk out through your
   * wall - three rounds of this ended as a dog jittering against the inside of
   * the farmhouse.  So once per visit, the moment the state flips to 'wait', he
   * is placed on the door SIDE of the wall (the one cheat that makes the brief
   * true), and from then on he walks to the door like any other animal.
   */
  if (state === 'wait') {
    if (!d.waited) {
      d.waited = true;
      if (D.World.isIndoor(d)) {
        d.x = P.farmDoor.x + 0.6; d.z = P.farmDoor.z + 1.6;
        d.y = groundY(d.x, d.z);
        d.vpos.set(d.x, d.y + 0.35, d.z);
      }
    }
  } else d.waited = false;

  // ---- chase the hens now and then ----
  d.chaseTimer -= dt;
  if (d.chaseT > 0) {
    d.chaseT -= dt;
    if (d.chaseT <= 0) d.chaseTimer = rr(28, 70);
  } else if (d.chaseTimer <= 0 && !night && !indoor && !veh && !still) {
    let best = -1, bd = 1e9;
    for (let i = 0; i < chickens.length; i++) {
      const c = chickens[i];
      const dx = c.x - px, dz = c.z - pz;
      const q = dx * dx + dz * dz;
      if (q < 900 && q < bd) { bd = q; best = i; }
    }
    if (best >= 0) {
      d.chaseT = rr(3.5, 6);
      d.chaseX = chickens[best].x; d.chaseZ = chickens[best].z;
      d.barkT = 0.5;
      if (D.Audio && D.Audio.play) D.Audio.play('bark', { gain: 0.5 });
    } else d.chaseTimer = 12;
  }

  // ---- where does he want to be ----
  let tx = px, tz = pz, stop = 0.5, want = 0;
  if (state === 'follow') {
    if (d.force > 0) { tx = d.fx; tz = d.fz; stop = 0.8; want = 2.6; }
    else {
      d.side += (Math.sin(elapsed * 0.21 + d.seed) * 1.5 - d.side) * dt * 0.5;
      tx = px - fx * 2.5 + rx * d.side;
      tz = pz - fz * 2.5 + rz * d.side;
      stop = 1.1;
      want = clamp(spd * 1.2, 0, 3.4);
    }
  } else if (state === 'sit' || state === 'pet') {
    tx = px - fx * 1.7 + rx * 0.5;
    tz = pz - fz * 1.7 + rz * 0.5;
    stop = 0.9;
  } else if (state === 'nap') {
    tx = px - fx * 1.5 + rx * 0.9;
    tz = pz - fz * 1.5 + rz * 0.9;
    stop = 0.8;
  } else if (state === 'wait') {
    tx = P.farmDoor.x + 0.6; tz = P.farmDoor.z + 0.8; stop = 0.5;
  } else if (state === 'vehicle') {
    tx = px + rx * 3.0; tz = pz + rz * 3.0; stop = 0.8;
    want = clamp(spd * 1.25, 0, 6);
  } else if (state === 'chase') {
    tx = d.chaseX; tz = d.chaseZ; stop = 1.2; want = 4.2;
  } else if (state === 'sleep') {
    tx = P.doghouse.x + 0.9; tz = P.doghouse.z + 1.1; stop = 0.35;
  }
  d.tx = tx; d.tz = tz;

  // ---- posture blends ----
  const sitWant = (state === 'sit' || state === 'wait' || state === 'pet') ? 1 : 0;
  const curlWant = (state === 'nap' || state === 'sleep') ? 1 : 0;
  d.sitAmt += (sitWant - d.sitAmt) * Math.min(1, dt * 5);
  d.curlAmt += (curlWant - d.curlAmt) * Math.min(1, dt * 3);
  d.attention += (((state === 'sit' || state === 'pet' || state === 'nap') ? 1 : 0.35) - d.attention) * Math.min(1, dt * 2);

  // ---- move ----
  const dx = tx - d.x, dz = tz - d.z;
  const dist = Math.sqrt(dx * dx + dz * dz);
  let speed = 0;
  if (dist > stop) {
    if (state === 'follow') speed = Math.max(want, dist > 6 ? 2.2 : 0, dist > 12 ? 4.4 : 0);
    else if (state === 'vehicle') speed = Math.max(want, dist > 6 ? 3.5 : 0);
    else if (state === 'chase') speed = 4.4;
    else if (state === 'sleep' || state === 'wait') speed = dist > 1.2 ? 3.0 : 0;
    else speed = dist > 2.5 ? 3.2 : 0;
  }
  /* ROUND 14: the photo freeze has to come AFTER the state machine, not before it -
     the chain above ASSIGNS speed, so a freeze set before it was overwritten and
     the staged dog ran back to the player mid-photo (shots/farm-130834-*.png). */
  if (d.photoHold) speed = 0;
  // mercy: if he is left far behind, appear at your heel (he is usually off
  // screen).  NOT while he is chasing something - that is him doing his job, and
  // teleporting him back every frame is what kept him stuck at the player's heel
  // instead of running at the crows (round 3).
  //
  // ROUND 8: gated on a rest timer (core's suggestion, API.md).  After a save is
  // read or the game starts, Bramble is placed where he was saved - which can be
  // 40 m away - and the old code teleported him to your heel on the FIRST frame,
  // so the player never saw the position the save carried.  Now he gets 6 s of
  // "no mercy": he runs to you at his normal speed and you watch him come.
  d.restT = Math.max(0, d.restT - dt);
  if (dist > 14 && state !== 'sleep' && state !== 'chase' && d.restT <= 0) {
    d.x = px - fx * 3 + rx * 0.6; d.z = pz - fz * 3 + rz * 0.6;
    d.side = 0;
  }
  if (speed > 0 && dist > 1e-4) {
    const step = Math.min(dist, speed * dt);
    d.x += dx / dist * step;
    d.z += dz / dist * step;
    d.moveAmt = Math.min(1, d.moveAmt + dt * 6);
  } else d.moveAmt = Math.max(0, d.moveAmt - dt * 6);

  resolveSolid(d, 0.3);
  d.y = groundY(d.x, d.z);

  // turning: face where he is going, or you when he is settled
  let wantYaw = d.yaw;
  if (d.moveAmt > 0.15 && dist > 0.2) wantYaw = yawFor(dx, dz);
  else if (d.sitAmt > 0.4 || d.curlAmt > 0.4) wantYaw = yawFor(px - d.x, pz - d.z);
  d.yaw = yawStep(d.yaw, wantYaw, (d.moveAmt > 0.15 ? 9 : 3.2) * dt);

  // chasing hens: scatter them when he arrives
  if (state === 'chase' && dist < 2.2) {
    scareChickens(d.x, d.z, 5);
    d.chaseT = Math.min(d.chaseT, 0.4);
  }

  // ---- draw ----
  // Round 6 (b97): the dog TROTS WITH A WAG.  The gait is diagonal - front-left
  // with back-right - the body bobs and rolls with it, and the tail swings with
  // the speed he is going rather than only when he is happy.
  const ph = d.ph += dt * (2.2 + d.moveAmt * 14);
  const hop = d.moveAmt * Math.abs(Math.sin(ph)) * 0.055;
  const breathe = Math.sin(elapsed * 1.6 + d.seed) * 0.012 * d.curlAmt;
  /**
   * ROUND 8 (b123): the pet is a WIGGLE, not a roll-over.  `wig` is a damped
   * side-to-side oscillation (see pet()): it rolls the body, yaws the head and
   * swings the tail, and a small hop at the start gives it weight.  Round 7's
   * `roll * 1.9` of body pitch tipped the whole dog onto his back over 1.9 s,
   * which at 2-3 m reads as a dog falling over.
   */
  const roll = d.wig;
  const wigHop = d.petT > 0 ? Math.max(0, Math.sin((1 - d.petT / 1.6) * Math.PI)) * 0.05 : 0;
  // A proper sit (DESIGN 11): the hindquarters drop to the ground, the spine
  // pitches up about 45 degrees, the front legs stay vertical and the back
  // legs fold forward under the belly.  sitAmt is the 0..1 blend.
  const sit = d.sitAmt;
  // Round 6: the pitch is about the body ORIGIN, which is at the FEET, so a sit
  // has to lift the body and slide it back or the hindquarters go through the
  // ground and the dog reads as a ramp.  The numbers are tuned against the round
  // 6 body (which is deeper than round 5's): 0.42 rad of pitch puts the rear
  // hoof at y 0.00 and the front paw at y 0.05 with a 0.04 lift and a 0.22 slide
  // (shots/farm-051736-90353-05 was the 0.62 / 0.26 version - a wooden ramp).
  /* ROUND 14 (L1): THE SIT, rebuilt from the joint maths instead of tuned by eye.
     Round 6-13's sit pitched the body 0.34 rad about the body ORIGIN (the feet) and
     folded the hind legs by 1.62 rad. Two consequences, both visible in every
     round-13/14 sit png (farm-124059-71882-01): the chest never came up (19 deg
     of pitch on a 0.5 m body is nothing) and the hind paws, folded 1.62 rad,
     ended up 0.24 m IN THE AIR behind him - so the whole animal read as a dog
     bowing or diving, head down, rear up.
     Now, with the pitch at 0.62 rad (35 deg) measured through the same matrices:
       - the rear of the barrel lands at y 0.07 (on the ground) and 0.42 m astern;
       - the front leg joint lands at y 0.415 and, counter-rotated by -0.62, hangs
         straight down with its paw at y 0.02 - front legs straight, chest up;
       - the hind leg folds 0.55 rad (not 1.62), which puts its paw on the ground
         0.30 m forward of the hock - the Z-fold of a real sit;
       - the tail, on a body already pitched 0.62, takes -0.62 of its own so it
         lies along the ground behind him instead of flagging.
     The slide astern grows to 0.26 and the lift drops to 0.02 so the hindquarters
     actually touch down. */
  const y = d.y + hop + wigHop + sit * 0.02 - d.curlAmt * 0.16 + breathe;
  const pitch = sit * 0.62;
  const bodyRoll = Math.sin(ph) * 0.05 * d.moveAmt * (1 - sit);
  // the wiggle: a roll about the spine and a yaw of the whole dog, both damped
  const b = rig.bodyE(d.x + Math.sin(d.yaw) * sit * 0.26, y, d.z + Math.cos(d.yaw) * sit * 0.26,
    pitch, d.yaw + roll * 0.16, d.curlAmt * 0.22 + roll * 0.22 + bodyRoll, 1);
  rig.part(0, 0, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);

  // head: up and round when he is watching you, down when curled.  When he
  // sits the neck lifts so he looks you in the eye instead of at your boots.
  let lw = yawFor(px - d.x, pz - d.z) - d.yaw;
  while (lw > Math.PI) lw -= Math.PI * 2;
  while (lw < -Math.PI) lw += Math.PI * 2;
  const lookYaw = clamp(lw, -1.1, 1.1);
  const hrx = -0.06 - d.curlAmt * 0.42 + sit * 0.34 + (d.petT > 0 ? 0.3 : 0) + Math.sin(ph * 0.5) * 0.06 * d.moveAmt;
  // round 8: the head shakes with the body when he is petted
  const hj = rig.joint(b, 0, 0.50 - sit * 0.02, -0.32, hrx,
    lookYaw * d.attention * (1 - d.curlAmt) + roll * 0.55, roll * 0.35);
  rig.part(1, 0, hj, 0, 0, 0, 0, 0, 0, 1, 1, 1);

  // legs: the diagonal pairs, the fronts counter-rotating the pitch so they
  // stand straight down when he sits, the backs folding under him
  const sw = Math.sin(ph) * 0.58 * d.moveAmt * (1 - sit);
  const sw2 = -sw;
  const hy = 0.36;
  const jFL = rig.joint(b, 0, hy - sit * 0.05, -0.22 - sit * 0.06, -pitch + sw, 0, roll * 0.25);
  rig.part(2, 0, jFL, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  const jFR = rig.joint(b, 0, hy - sit * 0.05, -0.22 - sit * 0.06, -pitch + sw2, 0, roll * 0.25);
  rig.part(3, 0, jFR, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  const jBL = rig.joint(b, 0, hy - sit * 0.03, 0.28 - sit * 0.10, sw + sit * 0.55 + d.curlAmt * 1.4, 0, roll * 0.25);
  rig.part(4, 0, jBL, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  const jBR = rig.joint(b, 0, hy - sit * 0.03, 0.28 - sit * 0.10, sw2 + sit * 0.55 + d.curlAmt * 1.4, 0, roll * 0.25);
  rig.part(5, 0, jBR, 0, 0, 0, 0, 0, 0, 1, 1, 1);

  // tail: wags faster when he is happy; on the ground beside him when he sits;
  // ROUND 9 (b142): STONE STILL when he is curled up napping or sleeping -
  // "lay down, tail still" is half of what makes a nap read as a nap
  const happy = (d.petT > 0 ? 1 : 0) + sit * 0.6 + d.attention * 0.3 + (d.curlAmt > 0.5 ? -0.6 : 0);
  const wagSp = 5 + Math.max(0, happy) * 11 + d.moveAmt * 5 - d.curlAmt * 4.2;
  const wagAm = (0.20 + Math.max(0, happy) * 0.45 + d.moveAmt * 0.14) * (1 - d.curlAmt * 0.88);
  const tj = rig.joint(b, 0, 0.46 - sit * 0.10, 0.44,
    -0.1 - sit * 0.62 + Math.sin(elapsed * 2) * 0.06 - d.moveAmt * 0.25,
    Math.sin(elapsed * wagSp + d.seed) * wagAm, 0);
  rig.part(6, 0, tj, 0, 0, 0, 0, 0, 0, 1, 1, 1);

  // DESIGN 24.2 #3
  if (d.tint > elapsed) { rig.tintS(0, d.yaw, 1, 1, 1); d.tint = elapsed + 0.25; }

  d.vpos.set(d.x, d.y + 0.35, d.z);
  if (S.dog && S.dog.pos) S.dog.pos.set(d.x, d.y, d.z);
  if (contacts) contacts.set(d.slot, d.x, d.y + 0.035, d.z, 0.62 - sit * 0.1, 0.8 - sit * 0.22, d.yaw);

  rig.flush();
  if (contacts) contacts.flush();
}

function yawStep(cur, want, amount) {
  let dd = want - cur;
  while (dd > Math.PI) dd -= Math.PI * 2;
  while (dd < -Math.PI) dd += Math.PI * 2;
  if (dd > amount) dd = amount; else if (dd < -amount) dd = -amount;
  return cur + dd;
}

export function resetDaily() {
  d.petCool = 0; d.chaseT = 0; d.chaseTimer = rr(20, 45);
}

// --------------------------------------------------------------- the save ---
/**
 * Round 7 (PROMPT 13): Bramble's position, his state and whether he has been
 * petted today.  `state` is derived from the world every frame, so it is saved
 * for the report and for a HUD that reads it before the first frame - the
 * position and the petting day are the two things that would otherwise be lost.
 *   { x, z, state, petDay, pets }
 */
export function dogState() {
  return {
    x: Math.round(d.x * 100) / 100, z: Math.round(d.z * 100) / 100,
    state: d.state, petDay: d.petDay | 0, pets: d.pets | 0,
  };
}

export function setDog(o) {
  if (!o || typeof o !== 'object') return;
  if (typeof o.x === 'number' && typeof o.z === 'number') {
    d.x = o.x; d.z = o.z;
    d.y = groundY(d.x, d.z);
    d.vpos.set(d.x, d.y + 0.35, d.z);
    if (D.S.dog && D.S.dog.pos) D.S.dog.pos.set(d.x, d.y, d.z);
  }
  if (typeof o.petDay === 'number') d.petDay = o.petDay | 0;
  if (typeof o.pets === 'number') d.pets = o.pets | 0;
  // round 8: he was just placed somewhere by a save - let the player SEE it
  d.restT = 6;
}

/**
 * Test hook (window.DBG.life.dogs.petNow()): pet him without walking up and
 * pressing E, so the wiggle can be photographed on demand.
 */
export function petNow() { pet(); return d.petT; }

/** internals for the console (window.DBG.life.dogs.debug()) */
export function debug() {
  return {
    x: +d.x.toFixed(2), z: +d.z.toFixed(2), y: +d.y.toFixed(2), tx: +d.tx.toFixed(2), tz: +d.tz.toFixed(2),
    state: d.state, move: +d.moveAmt.toFixed(2), sit: +d.sitAmt.toFixed(2), curl: +d.curlAmt.toFixed(2),
    still: +d.stillT.toFixed(1), vis: rig ? rig.meshes[0].visible : null,
    wig: +d.wig.toFixed(2), pet: +d.petT.toFixed(2), rest: +d.restT.toFixed(1),
  };
}
d.debug = debug;
d.petNow = petNow;

export function setQuality() {}

export function writeDots(dots, i) {
  const q = dots[i++];
  q.x = d.x; q.z = d.z; q.kind = 'dog';
  return i;
}

/**
 * A machine is coming: Bramble is always near the player, so he is the one
 * animal that could be run over.  Step him clear of the radius.
 */
export function dodge(x, z, r) {
  const dx = d.x - x, dz = d.z - z;
  const d2 = dx * dx + dz * dz;
  if (d2 > r * r) return;
  const dd = Math.sqrt(d2);
  if (dd < 1e-3) { d.x = x + r; return; }
  d.x = x + dx / dd * (r + 0.4);
  d.z = z + dz / dd * (r + 0.4);
  d.chaseT = 0;
  if (d.barkT <= 0) { d.barkT = 0.6; if (D.Audio && D.Audio.play) D.Audio.play('bark', { gain: 0.4 }); }
}

export function bark() {
  if (d.barkT > 0) return;
  d.barkT = 0.6;
  if (D.Audio && D.Audio.play) D.Audio.play('bark');
}

/**
 * crows.js calls this when a flock lands: Bramble is sent at the patch (DESIGN
 * 11, "bring the dog").  He sprints there at the chase speed and barks on the
 * way, so the player who is standing near the wheat sees him go and the flock
 * scatter when he arrives.  Returns false when he is asleep, indoors, in a
 * vehicle or too far away to be worth it.
 */
export function chaseCrows(x, z) {
  if (!rig) return false;
  if (d.state === 'sleep' || d.state === 'wait' || d.state === 'vehicle') return false;
  const dx = x - d.x, dz = z - d.z;
  if (dx * dx + dz * dz > 2500) return false;         // 50 m: no cross-valley sprints
  d.chaseX = x + rr(-1.5, 1.5); d.chaseZ = z + rr(-1.5, 1.5);
  d.chaseT = Math.max(d.chaseT, 7);
  bark();
  return true;
}

/**
 * ROUND 13 (V1) photo probe: `runTo(x, z)` sends Bramble trotting to a fixed
 * point (the follow gait, the diagonal trot and the tail wag all come from the
 * real state machine); `runTo(null)` releases him.  Test hook.
 */
export function runTo(x, z) {
  if (x === null || x === undefined) { d.force = 0; return 0; }
  d.force = 1; d.fx = x; d.fz = z;
  return d.state;
}

/* ------------------------------------------------------------------ probes */
/**
 * ROUND 14 (L1) photo probes.  `dogHold(state)` pins the state and freezes his
 * feet; `dogPhotoCam(dist, [x, z])` moves him to (x, z) if given and parks the
 * free camera on the SUN side at `dist` metres, level with his chest, looking at
 * his flank - the side elevation the sit / trot rows are judged from.  Both are
 * test hooks; nothing in the game calls them.
 */
export function dogHold(state) {
  d.photoState = state || null;
  d.photoHold = !!state;
  /* the mercy teleport (round 3) yanks him back to the player's heel whenever he
     is more than 14 m away, which made every staged photo empty; restT blocks it
     for a minute, which is all one photo run needs. */
  if (state) { d.chaseT = 0; d.force = 0; d.petT = 0; d.restT = 60; }
  return d.photoState;
}
export function dogPhotoCam(dist, tx, tz, tyaw) {
  const g = (typeof window !== 'undefined') ? window.DBG : null;
  if (!g || typeof g.cam !== 'function') return null;
  if (typeof tx === 'number' && typeof tz === 'number') {
    d.x = tx; d.z = tz; d.y = groundY(tx, tz);
    d.tx = tx; d.tz = tz;
    if (typeof tyaw === 'number') d.yaw = tyaw;
  }
  d.photoHold = true;
  let sx = 0.45, sz = -0.87;
  const W = D.World;
  if (W && typeof W.sunDirection === 'function') {
    const o = { x: sx, z: sz };
    try { W.sunDirection(D.S.t, o); if (isFinite(o.x) && isFinite(o.z)) { sx = o.x; sz = o.z; } } catch (e) { /* keep the guess */ }
  }
  const rx = Math.cos(d.yaw), rz = -Math.sin(d.yaw);
  const s = (rx * sx + rz * sz) >= 0 ? 1 : -1;
  const cx = d.x + rx * s * dist, cz = d.z + rz * s * dist;
  const cy = (d.y || 0) + 0.62;
  const dx = d.x - cx, dz = d.z - cz;
  const hd = Math.sqrt(dx * dx + dz * dz) || 1;
  g.cam(cx, cy, cz, Math.atan2(-dx, -dz), Math.atan2((d.y || 0) + 0.40 - cy, hd));
  return { x: +d.x.toFixed(2), z: +d.z.toFixed(2), state: d.state, sit: +d.sitAmt.toFixed(2) };
}
d.dogHold = dogHold;
d.dogPhotoCam = dogPhotoCam;
