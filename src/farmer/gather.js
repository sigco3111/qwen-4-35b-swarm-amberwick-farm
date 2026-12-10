/* =====================================================================
   games/farm/src/farmer/gather.js     owner: farmer

   Hold the right button and the loose grain near where you aim streams
   into the sack: Crops.gatherAt(aimPoint, reach, dt) every frame, the
   result into State.addGrain(), a rising rattle while it works, the
   farmer bent down in third person, and a hint when the sack is full.

   The aim point is where the camera looks: a march down the view ray
   onto the ground, or three metres ahead when the ray hits nothing.
===================================================================== */
import * as THREE from 'three';
import {
  Deps, Hud, gatherAt, play, reach, groundAt, on, emit, toast, hudScreen,
  takeRightEdge,
} from './env.js';

export const Gather = {
  active: false,
  full: false,
  amount: 0,       /* grain picked up in the last second, for the sound rate */
  soundT: 0,
  hintT: 0,
  /* DEBUG (PROMPT 14): shot.mjs runs its actions in order, so a screenshot
     always lands after the right button is up and the gather bend cannot be
     photographed with an rhold. `force` holds the bend (and the sack feed)
     without a button; nothing in the game ever sets it. */
  force: false,
};

const _aim = new THREE.Vector3();
let wired = false;
let recent = 0;
/* c45: a right click can be shorter than a frame, so the edge starts a
   short burst even when the level is already back up by the time this
   runs. The level itself is still what a hold reads. */
let rGrace = 0;

function hint() {
  if (typeof Hud.toast === 'function') toast('Sack full', 'Sell your grain at the farm trailer', 'warn');
  else emit('toast', { title: 'Sack full', text: 'Sell your grain at the farm trailer', kind: 'warn' });
}

function wire() {
  if (wired) return;
  wired = true;
  on('sack:full', () => {
    Gather.full = true;
    Gather.hintT = 5;
    hint();
  });
  on('econ:sale', () => { Gather.full = false; });
  on('game:start', () => { Gather.full = false; Gather.hintT = 0; });
}

/* where the crosshair is pointing, on the ground */
function aimPoint(P) {
  const f = P.fwd;
  let px = P.pos.x;
  let py = P.pos.y;
  let pz = P.pos.z;
  const step = 0.6;
  for (let i = 0; i < 13; i++) {
    px += f.x * step;
    py += f.y * step;
    pz += f.z * step;
    const gy = groundAt(px, pz);
    if (py <= gy + 0.02) {
      _aim.set(px, gy + 0.06, pz);
      return _aim;
    }
  }
  _aim.set(P.pos.x + f.x * 3, P.pos.y + f.y * 3 - 0.6, P.pos.z + f.z * 3);
  return _aim;
}

export function update(dt) {
  wire();
  const S = Deps.S;
  const P = S.player;
  const I = Deps.Input;
  /* the edge is only honoured while the game is actually being played:
     never from a driver's seat, never with a screen open */
  const playing = S.started && !S.photo && !P.inVehicle && hudScreen() == null;
  if (takeRightEdge() && playing) rGrace = 0.16;
  else if (rGrace > 0) rGrace -= dt;
  const held = !!(I && I.mouse && I.mouse.right) || rGrace > 0 || Gather.force;
  const full = S.sack.grain >= S.sack.cap;
  Gather.full = full;
  P.gathering = false;
  Gather.active = false;
  if (Gather.hintT > 0) Gather.hintT -= dt;

  if (!held || full || P.inVehicle || S.photo || !S.started) return;

  /* he is bent over the grain while the button is held, even on an empty
     patch of ground - that is the pose the player asked for */
  P.gathering = true;
  Gather.active = true;

  const p = aimPoint(P);
  const r = gatherAt(p, reach(), dt);
  let n = 0;
  if (r && r.grain > 0) {
    n = r.grain;
    Deps.State.addGrain(n);
  }
  recent += n;
  Gather.amount = recent;
  recent *= Math.max(0, 1 - dt * 2);

  if (n > 0) {
    /* a rising rattle: the more grain coming in, the tighter the loop */
    Gather.soundT -= dt;
    if (Gather.soundT <= 0) {
      Gather.soundT = n > 12 ? 0.22 : (n > 4 ? 0.3 : 0.42);
      play('gather');
    }
  }
}

/* the state object carries the module's API too */
Gather.update = update;
