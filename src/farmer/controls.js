/* =====================================================================
   games/farm/src/farmer/controls.js     owner: farmer

   Walking. Mouse look (locked or not), WASD relative to the camera yaw,
   Shift run, Space jump with gravity, World.groundAt for the floor and
   World.collide for buildings and trees, walk bob with roll and a
   footstep on every step. Writes S.player every frame - that is the
   contract with crops (bending), land (shadow camera), life (the dog)
   and hud (the minimap arrow).

   Nothing here allocates.
===================================================================== */
import { Deps, BASE, groundAt, collide, play } from './env.js';

const PITCH_MAX = 1.4835;          /* 85 degrees */
const TAU = Math.PI * 2;

/* transient, never in S */
let velX = 0;
let velZ = 0;
let velY = 0;
let bobPhase = 0;
let stepAcc = 0;
let jumpLatch = false;

export const Controls = {
  bobY: 0,          /* added to the camera height */
  roll: 0,          /* radians, added to the camera roll */
  speed: 0,
  airborne: 0,      /* seconds since the last landing, for the avatar */
  lookDX: 0,        /* this frame's mouse delta, for the scythe sway */
  lookDY: 0,
};

/* horizontal forward and right, written into the two vectors handed in */
export function basisXZ(yaw, outFwd, outRight) {
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  outFwd.x = -sy; outFwd.z = -cy;
  outRight.x = cy; outRight.z = -sy;
}

export function teleport(x, z, yaw) {
  const P = Deps.S.player;
  P.pos.x = x;
  P.pos.z = z;
  P.pos.y = groundAt(x, z) + BASE.eye;
  if (typeof yaw === 'number') P.yaw = yaw;
  P.pitch = 0;
  velX = 0; velZ = 0; velY = 0;
  bobPhase = 0; stepAcc = 0;
  P.onGround = true;
  Controls.bobY = 0;
  Controls.roll = 0;
  Controls.speed = 0;
}

/* ---------------------------------------------------------------------
   one frame of walking
   `scale` slows the player down (gathering, photo mode, indoors)
--------------------------------------------------------------------- */
export function update(dt, scale) {
  const S = Deps.S;
  const P = S.player;
  const I = Deps.Input;
  if (!P || !I) return;

  /* ---- mouse look -------------------------------------------------- */
  const m = I.consumeMouse ? I.consumeMouse() : null;
  Controls.lookDX = m ? (m.dx || 0) : 0;
  Controls.lookDY = m ? (m.dy || 0) : 0;
  if (m) {
    const sens = (S.sensitivity || 1) * 0.0022;
    P.yaw -= m.dx * sens;
    P.pitch -= m.dy * sens;
    if (P.pitch > PITCH_MAX) P.pitch = PITCH_MAX;
    else if (P.pitch < -PITCH_MAX) P.pitch = -PITCH_MAX;
    if (P.yaw > Math.PI) P.yaw -= TAU;
    else if (P.yaw < -Math.PI) P.yaw += TAU;
  }

  /* ---- forward / right --------------------------------------------- */
  const yaw = P.yaw;
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  let fx = 0;
  let fz = 0;
  if (I.isDown('KeyW') || I.isDown('ArrowUp')) { fx -= sy; fz -= cy; }
  if (I.isDown('KeyS') || I.isDown('ArrowDown')) { fx += sy; fz += cy; }
  if (I.isDown('KeyD') || I.isDown('ArrowRight')) { fx += cy; fz -= sy; }
  if (I.isDown('KeyA') || I.isDown('ArrowLeft')) { fx -= cy; fz += sy; }

  const len = Math.sqrt(fx * fx + fz * fz);
  const moving = len > 0.0001;
  if (moving) { fx /= len; fz /= len; }

  const run = I.isDown('ShiftLeft') || I.isDown('ShiftRight');
  let target = run ? BASE.run : BASE.walk;
  if (scale < 1) target *= scale;

  /* ---- horizontal velocity, snappy but not instant ------------------ */
  const tx = moving ? fx * target : 0;
  const tz = moving ? fz * target : 0;
  const k = 1 - Math.exp(-dt * (P.onGround ? 19 : 5));
  velX += (tx - velX) * k;
  velZ += (tz - velZ) * k;
  if (!moving && P.onGround) {
    const f = 1 - Math.exp(-dt * 26);
    velX -= velX * f;
    velZ -= velZ * f;
    if (velX * velX + velZ * velZ < 0.0004) { velX = 0; velZ = 0; }
  }

  /* ---- jump --------------------------------------------------------- */
  const wantJump = !!I.isDown('Space');
  if (wantJump && !jumpLatch && P.onGround) {
    velY = BASE.jump;
    P.onGround = false;
    jumpLatch = true;
  }
  if (!wantJump) jumpLatch = false;

  /* ---- move, then the floor ---------------------------------------- */
  P.pos.x += velX * dt;
  P.pos.z += velZ * dt;
  collide(P.pos, BASE.radius);

  /* the valley has an edge: soft push back inside instead of a wall */
  const r2 = P.pos.x * P.pos.x + P.pos.z * P.pos.z;
  if (r2 > 860 * 860) {
    const r = Math.sqrt(r2);
    P.pos.x *= 860 / r;
    P.pos.z *= 860 / r;
  }

  const eyeY = groundAt(P.pos.x, P.pos.z) + BASE.eye;
  velY -= BASE.gravity * dt;
  P.pos.y += velY * dt;
  if (P.pos.y <= eyeY) {
    if (!P.onGround) Controls.airborne = 0.001;
    P.pos.y = eyeY;
    velY = 0;
    P.onGround = true;
  } else {
    P.onGround = false;
    if (P.pos.y > eyeY + 0.02) Controls.airborne += dt;
  }
  if (P.onGround) Controls.airborne = 0;

  /* ---- speed, forward vector --------------------------------------- */
  const speed = Math.sqrt(velX * velX + velZ * velZ);
  Controls.speed = speed;
  P.speed = speed;

  const cp = Math.cos(P.pitch);
  const sp = Math.sin(P.pitch);
  P.fwd.x = -sy * cp;
  P.fwd.y = sp;
  P.fwd.z = -cy * cp;

  /* ---- walk bob, roll and footsteps -------------------------------- */
  const amt = speed / BASE.walk;
  if (P.onGround && amt > 0.12) {
    const hz = BASE.bobHz * (amt > 1.9 ? 1.9 : amt);
    bobPhase += dt * hz * TAU;
    if (bobPhase > TAU) bobPhase -= TAU;
    const amp = BASE.bobAmp * (amt > 1.7 ? 1.7 : amt);
    Controls.bobY = Math.sin(bobPhase) * amp;
    Controls.roll = Math.cos(bobPhase) * 0.011 * (amt > 1.7 ? 1.7 : amt);
    stepAcc += dt * hz * 2;
    if (stepAcc >= 1) {
      stepAcc -= 1;
      play('footstep');
    }
  } else {
    /* settle back to a calm idle breath */
    const f = 1 - Math.exp(-dt * 7);
    bobPhase += dt * 1.1;
    if (bobPhase > TAU) bobPhase -= TAU;
    Controls.bobY += (Math.sin(bobPhase) * 0.006 - Controls.bobY) * f;
    Controls.roll += (0 - Controls.roll) * f;
    stepAcc = 0;
  }
}

/* the state object carries the module's API too */
Controls.update = update;
Controls.teleport = teleport;
Controls.basisXZ = basisXZ;
