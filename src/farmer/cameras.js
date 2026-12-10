/* =====================================================================
   games/farm/src/farmer/cameras.js     owner: farmer

   Five views, V cycles and the choice is remembered in S.player.view
   (on foot: fp, tp) and S.player.viewMachines (in a machine: chase,
   cab, high).

   fp  - eye 1.7 m, the walk bob, the 3 degree swing dip, the scythe
   tp  - 4.2 m behind and 2.2 m up, lerped, springs in when a building
         or a tree would be in the way (World.debugSolids)
   chase / cab / high - the machine views, driven off S.player.pos and
         S.player.yaw, which the machine keeps in sync while you drive

   Photo mode (S.photo) takes the camera off the player and lets it fly
   slowly with the keys, with the tool and the avatar hidden.
===================================================================== */
import * as THREE from 'three';
import { Deps, BASE, groundAt, debugSolids } from './env.js';
import { Tools } from './tools.js';
import { aimPoint } from './avatar.js';

/* Five views (DESIGN 10.1 and 20.6). V walks this list in order, whether
   you are on foot or in a machine: on foot the three machine names fall
   back to a follow / close / high shot of the farmer, in a machine they
   are the real machine cameras. The choice is remembered in
   S.player.view and S.player.viewMachines, and the chase distance in
   S.player.chaseDist, so it survives a reload. */
const FOOT = ['fp', 'tp'];
const MACHINE = ['chase', 'cab', 'high'];
const ALL = ['fp', 'tp', 'chase', 'cab', 'high'];

export const Cameras = {
  view: 'fp',
  written: 'fp',     /* the name V (or a save) last put in the state */
  fov: 70,
  /* where the cab camera looks from, machine space (x right, y up, z back).
     index.js replaces this with the tractor's own camSeat at init, and
     fills `seats` with one per machine so the cab view follows whoever is
     driving (the combine's cab is 1 m higher and 0.8 m further forward). */
  seat: { x: -0.34, y: 1.92, z: 0.74 },
  seats: null,
  chaseDist: 8,
  chaseUp: 4.2,
  photo: false,
  /* ROUND 15 (P11): the third-person distance is a dial, because the row
     asks for the framing to hold "at 3 m and 6 m" and a probe cannot move a
     constant. Nothing in the game writes it; the wheel writes chaseDist. */
  tpDist: 4.0,
};

/* the combine is twice the tractor's length, so its chase camera sits
   further back and a little higher (DESIGN 21.3) */
/* ROUND 9 (b139/b140): the tractor tows a 3.4 m trailer, and a chase camera
   8 m behind the machine's centre stood INSIDE the trailer's shadow - the
   frame was the back of the trailer and nothing of the wheels, the dust or
   the cut strip (shots/farm-073946-36330-01.png). Two metres further back
   and 1.8 m higher puts the camera over the trailer's load, looking down at
   the rear wheels and the trail they kick up. */
const CHASE = {
  tractor: { back: 2.0, up: 1.8, high: 0 },
  combine: { back: 4.2, up: 1.3, high: 5 },
};
function chasePad(kind) { return CHASE[kind] || CHASE.tractor; }

/* the cab seat for the machine the player is in */
function seatOf(kind) {
  const s = Cameras.seats;
  return (s && s[kind]) || Cameras.seat;
}

/* the machine the player is in, or the player himself */
const _m = { x: 0, y: 0, yaw: 0, speed: 0 };
function machineXZ(P) {
  const S = Deps.S;
  const m = (S.machines && P.inVehicle) ? S.machines[P.inVehicle] : null;
  if (m && m.pos && typeof m.pos.x === 'number') {
    _m.x = m.pos.x; _m.y = m.pos.y || 0; _m.z = m.pos.z;
    _m.yaw = m.yaw || 0; _m.speed = m.speed || 0;
    return true;
  }
  _m.x = P.pos.x; _m.y = P.pos.y - BASE.eye; _m.z = P.pos.z;
  _m.yaw = P.yaw; _m.speed = P.speed || 0;
  return false;
}

/* the free look of the cab camera, eased back to centre */
let freeYaw = 0;
let freePitch = 0;

const _want = new THREE.Vector3();
const _look = new THREE.Vector3();
const _head = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _quat = new THREE.Quaternion();
let havePos = false;
let blendT = 0;
let orbitA = 0.85;

/* after the title backdrop, glide into the player's own camera */
export function beginBlend(t) { blendT = t || 0; }

const FLAT = { grass: 1, lane: 1, decal: 1, field: 1, water: 1, ground: 1, soil: 1, shadow: 1 };

/* the solid at (x, z), or null. ROUND 6 (b107): this used to be a boolean
   `blocked()` and the camera could still end up INSIDE a post or a wall
   corner, because slideCam's last resort was to PULL IN along the blocked
   line - to 0.22 of the way in the worst case, which is 0.9 m from the
   farmer's head, i.e. inside the thing. Returning the solid lets the
   caller step the camera back OUT of it instead. */
function blockAt(x, z) {
  const s = debugSolids();
  const n = s.length;
  if (!n || n > 900) return null;
  for (let i = 0; i < n; i++) {
    const o = s[i];
    if (!o || FLAT[o.kind]) continue;
    let hw = (o.w || 2) * 0.5 + 0.4;
    let hd = (o.d || 2) * 0.5 + 0.4;
    /* ROUND 11 (task 3): `debugSolids` carries a tree's TRUNK (1.5 m), but a
       camera that clears the trunk still ends up inside the CANOPY - the png
       at shots/farm-090808-23506-03.png was foliage at 2 m with the farmer
       behind it. The camera avoids the leaf mass, so for trees the footprint
       is the crown's.
       ROUND 19 (M3): 2.6 was measured against round 17's three-lobe crown. Round
       18's oak is five chunks - the main one r 2.30 plus lobes out to 1.45 + 1.62
       - so the leaf mass reaches 3.07 m from the trunk before any instance scale,
       and a 2.6 m footprint let the lens sit INSIDE the leaves (the round-19 chase
       png). 3.4 m covers the crown at scale 1.0 and most of the scaled ones. */
    if (o.kind === 'tree') { hw = 3.4; hd = 3.4; }
    if (x > o.x - hw && x < o.x + hw && z > o.z - hd && z < o.z + hd) return o;
  }
  return null;
}
function blocked(x, z) { return blockAt(x, z) !== null; }

/* Step the camera out of whatever it is standing in, and up out of what it
   cannot step out of. Four iterations is plenty: the solids are 0.15 m
   posts and 5 x 5 m buildings, and one step per iteration clears both. */
function pushOutCam(p) {
  for (let iter = 0; iter < 4; iter++) {
    const o = blockAt(p.x, p.z);
    if (!o) return;
    const dx = p.x - o.x;
    const dz = p.z - o.z;
    const l = Math.sqrt(dx * dx + dz * dz);
    const hw = (o.w || 2) * 0.5 + 0.55;
    const hd = (o.d || 2) * 0.5 + 0.55;
    if (l < 0.001) { p.x += hw; continue; }
    /* out along the axis it is deepest in, so a long fence run does not
       teleport the camera across the farm */
    if (Math.abs(dx) / hw > Math.abs(dz) / hd) p.x = o.x + (dx >= 0 ? hw : -hw);
    else p.z = o.z + (dz >= 0 ? hd : -hd);
  }
}

/* ---------------------------------------------------------------------
   The camera must never end up inside a poplar or a barn wall (round 4,
   b70). Round 3 only PULLED the camera in along the line to the subject,
   which reads as the shot snapping closer instead of the camera going
   round the tree. Now: sample the segment head -> want; when it is
   blocked, swing the same distance 25, 50 and 75 degrees to each side
   (and a little higher) and take the first clear one - the camera slides
   round the obstacle. Only when nothing is clear does it pull in.
   `keepY` is for the high view, which is above everything: it may swing
   but it may never drop into the trees.
--------------------------------------------------------------------- */
/* ROUND 6 (b107): 16 samples instead of 8. A 0.15 m fence post is 0.95 m
   wide once the margin is added, but an 8-point sample over a 4 m segment
   steps 0.5 m and can straddle it; 16 cannot. */
function clearSeg(ax, ay, az, bx, by, bz) {
  /* ROUND 19 (M3). This sampled f = 1/17 .. 16/17 and NEVER the endpoint, so a
     slide candidate whose own landing point was inside a crown counted as CLEAR -
     which is exactly how the round-19 chase pngs ended up with a canopy across the
     left half of the frame and the tractor behind it (farm-163707-46858-02): the
     swing found a "clear" 6.4 m detour around a fence and landed the lens in the
     leaves. The endpoint is sampled now, and the tree footprint below is the
     crown's, so a candidate is only accepted when the whole ray AND the camera's
     own spot are out of the leaf mass. */
  for (let i = 1; i <= 17; i++) {
    const f = i / 17;
    if (blocked(ax + (bx - ax) * f, az + (bz - az) * f)) return false;
  }
  return true;
}

const _sl = new THREE.Vector3();
/* ROUND 11 (task 3): a debug dial so the slide can be PROVED and not just
   claimed - `Cameras.noSlide = true` pins the camera on the straight line to
   the subject, which is what round 3 did and what put the lens inside poplars.
   Nothing in the game sets it; a probe sets it, takes the "before" png, clears
   it and takes the "after" one. */
function slideCam(hx, hy, hz, wx, wy, wz, keepY) {
  _sl.set(wx, wy, wz);
  if (Cameras.noSlide) return _sl;
  if (clearSeg(hx, hy, hz, wx, wy, wz)) return _sl;
  const dx = wx - hx;
  const dz = wz - hz;
  /* ROUND 11 (task 3): four swings out to 126 degrees, not three out to 75.
     A 5 m crown with the subject 4 m beyond it cannot be cleared by a 45
     degree sidestep - the measured frame (farm-090904-24562-02.png) had the
     camera 3.4 m off the trunk with the whole canopy in the left half of the
     frame. At 63 and 95 degrees the camera is BESIDE the tree and the subject
     is clear of the leaf mass; the 30 degree step stays as the cheap first
     try so a fence post still costs the smallest detour. */
  for (let k = 1; k <= 4; k++) {
    const a = k * 0.55;
    for (let s = -1; s <= 1; s += 2) {
      const c = Math.cos(a * s);
      const sn = Math.sin(a * s);
      const nx = hx + dx * c - dz * sn;
      const nz = hz + dx * sn + dz * c;
      /* ROUND 6 (b107): each swing candidate is also tried HIGHER. A tree
         trunk or a lamp post is 1.2 to 6 m tall; going over it is always
         safe for a camera that is already at 2.9 m and never clips. */
      for (let lift = 0; lift <= 2; lift++) {
        const ny = (keepY ? wy : wy + k * 0.6) + lift * 1.0;
        if (clearSeg(hx, hy, hz, nx, ny, nz)) { _sl.set(nx, ny, nz); return _sl; }
      }
    }
  }
  /* ROUND 6 (b107): nothing swings clear. The old code PULLED IN along the
     blocked line, down to 0.22 of the way - inside the obstacle. Now it
     lifts straight up first (the farmer is 1.8 m tall, the camera is above
     him) and only pulls in, and only to 0.55, when even that is blocked. */
  for (let lift = 1; lift <= 4; lift++) {
    const ny = Math.max(wy, hy + 0.6) + lift * 1.1;
    if (clearSeg(hx, hy, hz, wx, ny, wz)) { _sl.set(wx, ny, wz); return _sl; }
  }
  let best = 0.55;
  for (let i = 1; i <= 9; i++) {
    const f = i * 0.111;
    if (blocked(hx + dx * f, hz + dz * f)) { best = Math.max(0.55, (i - 1) * 0.111); break; }
  }
  _sl.set(hx + dx * best, hy + (wy - hy) * best, hz + dz * best);
  pushOutCam(_sl);
  return _sl;
}

function setFov(camera, target) {
  const f = Math.max(45, Math.min(85, target));
  if (Math.abs(camera.fov - f) > 0.05) {
    camera.fov = f;
    camera.updateProjectionMatrix();
    Cameras.fov = f;
  }
}

/* ---------------------------------------------------------------------
   first person
--------------------------------------------------------------------- */
function firstPerson(camera, dt, ctx) {
  const P = Deps.S.player;
  _want.set(P.pos.x, P.pos.y + ctx.bobY, P.pos.z);
  _euler.set(P.pitch + Tools.dipPitch, P.yaw + Tools.sweepYaw,
    ctx.roll + Tools.dipRoll, 'YXZ');
  _quat.setFromEuler(_euler);
  if (blendT > 0) {
    blendT -= dt;
    const k = 1 - Math.exp(-dt * 7);
    camera.position.lerp(_want, k);
    camera.quaternion.slerp(_quat, k);
  } else {
    camera.position.copy(_want);
    camera.quaternion.copy(_quat);
  }
  const s = P.speed;
  setFov(camera, 70 + (s > BASE.walk ? Math.min(7, (s - BASE.walk) * 1.5) : 0));
  havePos = false;
}

/* ---------------------------------------------------------------------
   the title backdrop. core flies this shot while Hud.screen === 'title',
   but core copies Hud's exports before hud boots, so its copy of
   Hud.screen never says 'title' (request filed in API.md). Until the game
   has actually started we fly the same postcard orbit ourselves and stop
   the moment S.started flips.
--------------------------------------------------------------------- */
export function idleOrbit(camera, dt) {
  orbitA += dt * 0.02;
  const r = 95;
  camera.position.set(Math.cos(orbitA) * r, 30, Math.sin(orbitA) * r);
  camera.lookAt(0, 6, 0);
  if (camera.fov !== 70) { camera.fov = 70; camera.updateProjectionMatrix(); }
  havePos = false;
}

/* ---------------------------------------------------------------------
   third person. `p` lets the three machine names reuse it on foot with
   their own distance, height and field of view.

   ROUND 5 (b82): an over-the-shoulder shot. The camera sits 0.55 m to his
   RIGHT and 0.35 m HIGHER than the old dead-centre rig, pulled back to
   4.0 m, and it aims at a point ahead of and to the right of him - so the
   farmer stands in the LOWER LEFT third of the frame and what he is
   looking at is not behind his own head. The solid avoidance (slideCam)
   still runs from his chest, so the camera still slides round trees.
--------------------------------------------------------------------- */
/* ROUND 6 (b107): round 5 asked for 0.55 m right / 0.35 m higher / 4.0 m
   back and the orchestrator measured him DEAD CENTRE anyway. The offset was
   applied but the LOOK POINT was not far enough right: the camera aims at a
   point 0.95 m to his right while sitting 0.55 m to his right, so the two
   nearly cancel and he lands within a few percent of the middle. The offsets
   below are tuned against a measured frame: he sits at about 33 % x and
   68 % y, the lower-left third. */
/* ROUND 15 (P11, task 2). Round 6 tuned the look point BY EYE and the eye was
   wrong: the camera sat 1.05 m to his right and aimed 1.90 m to his right, so
   he landed at 22 % of the frame width - the orchestrator's png had him half
   out of the left edge. Tuning a look point cannot survive a change of
   distance, of fov, of slideCam detour or of follow lag, because every one of
   those moves the camera without moving the look point. So the aim is no
   longer tuned: it is SOLVED. solveAim() returns the exact forward that puts
   a chosen world point at a chosen fraction of the frame, and thirdPerson
   aims with it. The offsets below now only choose the ANGLE of the shot
   (over the right shoulder, a little high); the framing is the numbers. */
const TP = {
  dist: 4.0, up: 2.60, fov: 66,
  off: 0.85,      /* shoulder offset to his right: the angle of the shot */
  upAdd: 0.35,    /* and this much higher */
  /* the row: his centre at 38-45 % of the frame width, 45-60 % of the height */
  fx: 0.415, fy: 0.525,
  /* the point on him that is framed: mid chest, 1.05 m above his feet */
  cy: 1.05,
};

/* the exact perspective solve. A point v (camera -> subject) lands at NDC
   (nx, ny) when v is a positive multiple of  f + right*nx*tanX + up*ny*tanY.
   So f must be parallel to v - k*(right*nx*tanX + up*ny*tanY) with k = v.f.
   Three fixed-point iterations from the current orientation converge to
   machine precision for any offset this small; it allocates nothing. */
const _sv = new THREE.Vector3();
const _sr = new THREE.Vector3();
const _su = new THREE.Vector3();
function solveAim(camera, px, py, pz, fx, fy) {
  _fwd0.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const tanY = Math.tan((camera.fov * Math.PI / 180) * 0.5);
  const tanX = tanY * (camera.aspect || 16 / 9);
  const nx = fx * 2 - 1;
  const ny = 1 - fy * 2;
  for (let it = 0; it < 3; it++) {
    camera.updateMatrixWorld();
    _sv.set(px - camera.position.x, py - camera.position.y, pz - camera.position.z);
    const len = _sv.length() || 1;
    _sv.multiplyScalar(1 / len);
    _sr.set(1, 0, 0).applyQuaternion(camera.quaternion);
    _su.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const k = _sv.x * _fwd0.x + _sv.y * _fwd0.y + _sv.z * _fwd0.z;
    /* f = v_hat - k*(right*nx*tanX + up*ny*tanY) */
    let dx = _sv.x - k * (_sr.x * nx * tanX + _su.x * ny * tanY);
    let dy = _sv.y - k * (_sr.y * nx * tanX + _su.y * ny * tanY);
    let dz = _sv.z - k * (_sr.z * nx * tanX + _su.z * ny * tanY);
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;
    _look.set(camera.position.x + dx, camera.position.y + dy, camera.position.z + dz);
    camera.lookAt(_look);
    _fwd0.set(0, 0, -1).applyQuaternion(camera.quaternion);
  }
}
const _fwd0 = new THREE.Vector3(0, 0, -1);

function thirdPerson(camera, dt, ctx, p) {
  const P = Deps.S.player;
  const sy = Math.sin(P.yaw);
  const cy = Math.cos(P.yaw);
  const feetY = P.pos.y - BASE.eye;
  const dist = p ? p.dist : (Cameras.tpDist || TP.dist);
  const up = p ? p.up : TP.up;
  /* right = (cos yaw, 0, -sin yaw) for forward = (-sin yaw, 0, -cos yaw) */
  const rx = cy;
  const rz = -sy;
  const off = p ? 0 : TP.off;
  const offU = p ? 0 : TP.upAdd;

  _head.set(P.pos.x, feetY + 1.5, P.pos.z);
  /* the initial guess still aims ahead of him, so the solved correction is
     small and the first frame of a blend is not a snap */
  _look.set(P.pos.x - sy * 2.0, feetY + TP.cy + 0.4, P.pos.z - cy * 2.0);
  _want.set(P.pos.x + sy * dist + rx * off, feetY + up + offU,
    P.pos.z + cy * dist + rz * off);

  /* slide round whatever is between the camera and the farmer (b70), then
     make sure it is not standing inside one (b107) */
  _want.copy(slideCam(_head.x, _head.y, _head.z, _want.x, _want.y, _want.z, false));
  pushOutCam(_want);

  const gy = groundAt(_want.x, _want.z) + 0.55;
  if (_want.y < gy) _want.y = gy;

  if (!havePos) { _pos.copy(_want); havePos = true; }
  /* ROUND 15: the follow lag was 1-exp(-dt*11), which trails a walking
     farmer by half a metre and drags the shot off its framing while he
     moves. 14 is tight enough to hold the solve, and a gap over 2.5 m (a
     teleport, a machine exit) snaps instead of gliding. */
  const gap = Math.abs(_want.x - _pos.x) + Math.abs(_want.y - _pos.y) + Math.abs(_want.z - _pos.z);
  if (gap > 2.5) _pos.copy(_want);
  const k = 1 - Math.exp(-dt * 14);
  _pos.x += (_want.x - _pos.x) * k;
  _pos.y += (_want.y - _pos.y) * k;
  _pos.z += (_want.z - _pos.z) * k;

  camera.position.copy(_pos);
  camera.lookAt(_look);
  setFov(camera, p ? p.fov : TP.fov);
  /* the framing: his chest at the row's fraction of the frame, whatever the
     distance, the fov, the detour or the lag did to the camera. The chest
     FOLLOWS THE POSE (avatar.aimPoint), so a bend or a twist still lands him
     in the band instead of throwing the aim off. */
  const fx = p && p.fx ? p.fx : TP.fx;
  const fy = p && p.fy ? p.fy : TP.fy;
  aimPoint(_aimPt);
  solveAim(camera, _aimPt.x, _aimPt.y, _aimPt.z, fx, fy);
}
const _aimPt = new THREE.Vector3();

/* ---------------------------------------------------------------------
   machine views - chase, cab, high
--------------------------------------------------------------------- */
function machine(camera, dt, kind) {
  const P = Deps.S.player;
  machineXZ(P);
  const sy = Math.sin(_m.yaw);
  const cy = Math.cos(_m.yaw);
  const feetY = _m.y;
  const speed = _m.speed;
  const pad = chasePad(P.inVehicle);
  const seat = seatOf(P.inVehicle);

  if (kind === 'cab') {
    /* from the driver's seat, out through the see-through windows */
    const sx = seat.x;
    const sz = seat.z;
    const px = _m.x + sx * cy + sz * sy;
    const pz = _m.z - sx * sy + sz * cy;
    const shake = Math.sin(performance.now() * 0.021) * 0.006 * Math.min(1, speed / 5);
    const eyeY = feetY + seat.y + shake;
    camera.position.set(px, eyeY, pz);
    const yaw = _m.yaw + freeYaw;
    const ys = Math.sin(yaw), yc = Math.cos(yaw);
    /* round 4 (b70): the look point was 1.6 m below the eye at 12 m, which
       put the machine's own reel and header across the bottom quarter of
       the frame. 1.15 m keeps the header as a low band and the strip ahead
       in the middle of the view. */
    _look.set(px - ys * 12, eyeY - 1.15 - freePitch * 10 + shake, pz - yc * 12);
    camera.lookAt(_look);
    setFov(camera, 62 + Math.min(8, speed * 0.7));
    havePos = false;
    return;
  }

  if (kind === 'high') {
    /* the postcard: high and behind, over the machine and its strip. It is
       above every solid, so it may swing round an obstacle but never drop
       (b70) */
    const back = 17 + pad.high;
    _want.set(_m.x + sy * back, feetY + 22 + pad.up, _m.z + cy * back);
    _look.set(_m.x - sy * 5, feetY + 0.8, _m.z - cy * 5);
    _want.copy(slideCam(_m.x, feetY + 2.0, _m.z, _want.x, _want.y, _want.z, true));
    pushOutCam(_want);
    if (!havePos) { _pos.copy(_want); havePos = true; }
    _pos.lerp(_want, 1 - Math.exp(-dt * 4));
    camera.position.copy(_pos);
    camera.lookAt(_look);
    setFov(camera, 52);
    return;
  }

  /* chase: 7-9 m back (12 for the combine), smoothed, and it slides
     around anything solid (b70) */
  const dist = Cameras.chaseDist + pad.back + Math.min(3.0, speed * 0.26);
  _head.set(_m.x, feetY + 2.0 + pad.up * 0.5, _m.z);
  _want.set(_m.x + sy * dist, feetY + Cameras.chaseUp + pad.up, _m.z + cy * dist);
  _want.copy(slideCam(_head.x, _head.y, _head.z, _want.x, _want.y, _want.z, false));
  pushOutCam(_want);
  const gy = groundAt(_want.x, _want.z) + 1.2;
  if (_want.y < gy) _want.y = gy;
  if (!havePos) { _pos.copy(_want); havePos = true; }
  const k = 1 - Math.exp(-dt * 6.5);
  _pos.x += (_want.x - _pos.x) * k;
  _pos.y += (_want.y - _pos.y) * k;
  _pos.z += (_want.z - _pos.z) * k;
  _look.set(_m.x - sy * 3.5, feetY + 1.7, _m.z - cy * 3.5);
  camera.position.copy(_pos);
  camera.lookAt(_look);
  setFov(camera, 62 + Math.min(8, speed * 0.8));
}

/* ---------------------------------------------------------------------
   photo mode - the camera flies slowly, the tool stays hidden
--------------------------------------------------------------------- */
function photoFly(camera, dt) {
  const P = Deps.S.player;
  const I = Deps.Input;
  if (!havePos) { _pos.copy(camera.position); havePos = true; }
  const sy = Math.sin(P.yaw);
  const cy = Math.cos(P.yaw);
  let mx = 0;
  let mz = 0;
  let my = 0;
  if (I) {
    if (I.isDown('KeyW') || I.isDown('ArrowUp')) { mx -= sy; mz -= cy; }
    if (I.isDown('KeyS') || I.isDown('ArrowDown')) { mx += sy; mz += cy; }
    if (I.isDown('KeyD') || I.isDown('ArrowRight')) { mx += cy; mz -= sy; }
    if (I.isDown('KeyA') || I.isDown('ArrowLeft')) { mx -= cy; mz += sy; }
    if (I.isDown('Space')) my += 1;
    if (I.isDown('ShiftLeft') || I.isDown('KeyC')) my -= 1;
  }
  const len = Math.sqrt(mx * mx + mz * mz);
  const sp = 3.2;
  if (len > 0.001) {
    _pos.x += (mx / len) * sp * dt;
    _pos.z += (mz / len) * sp * dt;
  }
  _pos.y += my * sp * 0.7 * dt;
  const gy = groundAt(_pos.x, _pos.z) + 0.5;
  if (_pos.y < gy) _pos.y = gy;
  if (_pos.y > 120) _pos.y = 120;
  camera.position.copy(_pos);
  camera.rotation.set(P.pitch, P.yaw, 0, 'YXZ');
  setFov(camera, 62);
}

export function setPhoto(on) {
  Cameras.photo = !!on;
  havePos = false;
}

/* after a teleport: snap instead of gliding across the valley */
export function reset() {
  havePos = false;
}

/* ---------------------------------------------------------------------
   V walks all five views in order and remembers the choice.

   S.player.view (fp, tp) and S.player.viewMachines (chase, cab, high) are
   the two slots the save carries; S.player.viewLast is where V actually
   is in the list of five, so pressing V on foot walks fp -> tp -> chase
   -> cab -> high even though the last three are machine names. On foot a
   machine name uses the follow / close / high shot of the farmer.

   ROUND 4 FIX: currentView() used to re-apply the foot slot whenever it
   differed from `Cameras.written`, and since V never writes the foot slot
   when it picks a machine name, every frame snapped the view straight back
   to fp/tp - V walked fp -> tp and then stuck there (proved: five KeyV
   presses read fp, tp, tp, tp, tp, tp). The slots are now compared
   against what *this module* last wrote (wroteFoot / wroteMach), so a
   write from outside - DBG.view(), a save - is still picked up, and V's
   own machine-name choices survive.
--------------------------------------------------------------------- */
let wroteFoot = 'fp';
let wroteMach = 'chase';

export function currentView() {
  const P = Deps.S.player;
  if (P.inVehicle) {
    if (P.viewMachines !== wroteMach) {
      wroteMach = P.viewMachines;
      if (MACHINE.indexOf(P.viewMachines) >= 0) P.viewLast = P.viewMachines;
    }
    return MACHINE.indexOf(P.viewMachines) >= 0 ? P.viewMachines : 'chase';
  }
  let want = P.view;
  if (want === 'third' || want === 'follow' || want === 'close') want = 'tp';
  else if (want === 'first' || want === 'eye') want = 'fp';
  if (want !== P.view) applyName(want);
  if (P.view !== wroteFoot) {
    wroteFoot = P.view;
    if (FOOT.indexOf(P.view) >= 0) P.viewLast = P.view;
  }
  if (ALL.indexOf(P.viewLast) >= 0) return P.viewLast;
  return FOOT.indexOf(P.view) >= 0 ? P.view : 'fp';
}

export function cycle() {
  const P = Deps.S.player;
  currentView();
  let i = ALL.indexOf(P.viewLast);
  if (i < 0) i = ALL.indexOf(currentView());
  if (i < 0) i = 0;
  const next = ALL[(i + 1) % ALL.length];
  applyName(next);
  havePos = false;
  return next;
}

export function applyName(name) {
  const P = Deps.S.player;
  /* aliases, so a probe that asks for a view by another name still gets one
     (round 4: `DBG.view('third')` used to leave the eye inside the farmer's
     head with the avatar drawn - life's "two huge black boxes") */
  if (name === 'third' || name === 'follow' || name === 'close') name = 'tp';
  if (name === 'first' || name === 'eye') name = 'fp';
  if (ALL.indexOf(name) < 0) return Cameras.view;
  if (FOOT.indexOf(name) >= 0) { P.view = name; wroteFoot = name; }
  else { P.viewMachines = name; wroteMach = name; }
  P.viewLast = name;
  Cameras.view = name;
  Cameras.written = name;
  return name;
}

export function setView(name) { return applyName(name); }

/* the mouse wheel sets the chase distance and it is remembered */
let wheelBound = false;
export function bindWheel(win) {
  const w = win || (typeof window !== 'undefined' ? window : null);
  if (!w || wheelBound) return;
  wheelBound = true;
  w.addEventListener('wheel', (e) => {
    const d = ((e && e.deltaY) || 0) > 0 ? 0.9 : -0.9;
    Cameras.chaseDist = Math.max(6, Math.min(14, Cameras.chaseDist + d));
    const P = Deps.S.player;
    P.chaseDist = Cameras.chaseDist;
  }, { passive: true });
}

/* ---------------------------------------------------------------------
   one frame
--------------------------------------------------------------------- */
/* on foot, the three machine names fall back to a follow, a close and a
   high shot, so all five views exist before you own a machine */
const FOOT_CHASE = { dist: 8.0, up: 4.4, fov: 64, look: 1.20 };
const FOOT_CAB = { dist: 2.6, up: 2.3, fov: 58, look: 1.30 };
const FOOT_HIGH = { dist: 15.0, up: 13.0, fov: 50, look: 0.6 };

export function apply(camera, dt, ctx) {
  if (camera.rotation.order !== 'YXZ') camera.rotation.order = 'YXZ';
  const P = Deps.S.player;
  const inV = !!P.inVehicle;
  const view = currentView();
  Cameras.view = view;
  if (Deps.S.photo) {
    if (!Cameras.photo) setPhoto(true);
    photoFly(camera, dt);
    return;
  }
  if (Cameras.photo) setPhoto(false);

  /* the cab free look: the mouse while you drive, easing back to centre */
  const kx = ctx && ctx.lookDX ? ctx.lookDX : 0;
  const ky = ctx && ctx.lookDY ? ctx.lookDY : 0;
  if (inV && view === 'cab') {
    const s = (Deps.S.sensitivity || 1) * 0.0022;
    freeYaw = Math.max(-1.3, Math.min(1.3, freeYaw - kx * s));
    freePitch = Math.max(-0.5, Math.min(0.5, freePitch - ky * s));
    if (!kx && !ky) {
      freeYaw *= Math.exp(-dt * 1.6);
      freePitch *= Math.exp(-dt * 1.6);
    }
  } else if (freeYaw !== 0 || freePitch !== 0) {
    freeYaw = 0; freePitch = 0;
  }

  if (inV) machine(camera, dt, view === 'tp' || view === 'fp' ? 'chase' : view);
  else if (view === 'tp') thirdPerson(camera, dt, ctx, null);
  else if (view === 'chase') thirdPerson(camera, dt, ctx, FOOT_CHASE);
  else if (view === 'cab') thirdPerson(camera, dt, ctx, FOOT_CAB);
  else if (view === 'high') thirdPerson(camera, dt, ctx, FOOT_HIGH);
  else firstPerson(camera, dt, ctx);
}

/* the state object carries the module's API too */
Cameras.apply = apply;
Cameras.cycle = cycle;
Cameras.setView = setView;
Cameras.setViewName = applyName;
Cameras.currentView = currentView;
Cameras.bindWheel = bindWheel;
Cameras.reset = reset;
Cameras.setPhoto = setPhoto;
Cameras.idleOrbit = idleOrbit;
Cameras.beginBlend = beginBlend;
