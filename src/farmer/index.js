/* =====================================================================
   games/farm/src/farmer/index.js     owner: farmer

   The player. Boots the controls, the scythe, the avatar, the cameras,
   gathering and the E router, and runs them once per frame in this order:

     controls -> tools (swing + cut) -> gather -> avatar -> cameras -> interact

   core renders with Farmer.camera and calls Farmer.update(dt, elapsed).
   While the title screen is up (Hud.screen === 'title') core drives its
   own cinematic camera, so this module keeps its hands off: no camera
   writes, no viewmodel, no avatar, no input.

   Everything it calls in another module is guarded in env.js, and the
   whole file allocates nothing per frame.
===================================================================== */
import {
  Deps, loadDeps, refresh, BASE, groundAt, hudScreen, on, emit, fishingActive,
  readClickEdges, takeLeftEdge, clearClickEdges,
} from './env.js';
import * as Ctl from './controls.js';
import * as Tls from './tools.js';
import * as Avt from './avatar.js';
import * as Cam from './cameras.js';
import * as Gth from './gather.js';
import * as Itc from './interact.js';
import * as Trc from './tractor.js';
import * as Cmb from './combine.js';

export let camera = null;
export let view = 'fp';

/* one shared context object, mutated every frame - never reallocated */
const ctx = {
  bobY: 0, roll: 0, speed: 0, gathering: false,
  elapsed: 0, lookDX: 0, lookDY: 0, dt: 0, scene: null,
  /* ROUND 11 (A10 / task 3): the live camera, so the machines' dust and
     chaff can dissolve instead of standing between the chase camera and
     the machine it is following (shots/farm-090026-15390-01.png was a wall
     of 1.2 m dust slabs across the whole frame). Mutated, never replaced. */
  cam: null,
};

/* ROUND 8 (DESIGN 26.7): where a NEW game starts. 3 m south-west of state's
   (0,18) so no trailer wall is in the player's face, and yawed -1.44 rad so
   the view runs down lane A at the home gate (34,14) - measured with
   World.collide: a straight 12 s walk from here at 4.2 m/s reaches x = 47,
   inside the home field, where the first swing cuts its 40 plants. */
const SPAWN = { x: -2.6, z: 19.4, yaw: -1.44 };

let wasLive = false;
let holdT = 0;          /* how long the left button has been held (c45) */
let prevV = false;
let sceneRef = null;

/* ROUND 15 (task 5): `Farmer.only` is DELETED. core shipped the real
   `DBG.only(pattern, on)` in round 14 (main.js: it walks the whole scene
   graph in a pass after every module update and before the render, so
   nothing can undo it inside the frame it is measured in), which covers the
   whole scene and not just the meshes my module happens to reach. Two
   instruments for one job is one too many; the report and the probes use
   core's from now on. */
let domRef = null;
let machineObj = null;
let combineObj = null;

/* core does Object.assign(Farmer, m.Farmer), so every function core calls
   has to be a property of this object as well as a named export. */
export const Farmer = {
  camera: null,
  view: 'fp',
  ready: false,
  scene: null,
  modules: {
    controls: Ctl, tools: Tls, avatar: Avt, cameras: Cam, gather: Gth, interact: Itc,
    /* the two machines, so DBG (and the orchestrator's probes) can place
       and read them without a special hook */
    tractor: Trc, combine: Cmb,
  },
  init: init,
  update: update,
  setQuality: setQuality,
  enterVehicle: enterVehicle,
  exitVehicle: exitVehicle,
  teleport: teleport,
  cycleView: cycleView,
  rodTip: rodTip,
};

/* ---------------------------------------------------------------------
   ROUND 10 (b141): life's round-9 request, answered - `rodTip(out)`, the
   world point the fishing line starts from (their `src/life/fishing.js`
   builds a 10-point catenary from it to the bobber and calls
   `D.Farmer.rodTip(out)` if it exists).

   The farmer owns no rod model - life draws the line and the bobber - so the
   honest answer is where a rod held in his RIGHT HAND would point from: the
   hand's rest position (0.80 m above his feet, 0.365 m to his right, see
   avatar.js) pushed out along the view.

   It differs from life's stub in three ways and all three are filed in
   API.md so they can swap the numbers in if they prefer:
     - 0.72 m below the eye, not 0.62 - the hand hangs at the hip;
     - 0.50 m forward and 0.34 m right, not 0.42 / 0.30;
     - the YAW-ONLY forward. `S.player.fwd` carries the pitch (controls.js
       writes cos(pitch) into it), so life's stub drags the rod's tip down
       with the crosshair - look at the water and the line's anchor dives
       into the pond. A held rod does not do that.
   Everything else about the call is unchanged: it writes into `out` and
   returns it, and it never throws.
--------------------------------------------------------------------- */
const _tipOut = { x: 0, y: 0, z: 0 };
export function rodTip(out) {
  const o = out || _tipOut;
  const S = Deps.S;
  const P = S && S.player;
  if (!P || !P.pos) { o.x = 0; o.y = 0; o.z = 0; return o; }
  const yaw = P.yaw || 0;
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  /* forward = (-sin yaw, 0, -cos yaw); right = (cos yaw, 0, -sin yaw) */
  o.x = P.pos.x - sy * 0.50 + cy * 0.34;
  o.z = P.pos.z - cy * 0.50 - sy * 0.34;
  o.y = P.pos.y - 0.72;
  return o;
}

/* V, exported so hud or DBG can drive it too */
export function cycleView() {
  const v = Cam.Cameras.cycle();
  view = v;
  Farmer.view = v;
  return v;
}

/* ---------------------------------------------------------------------
   init
--------------------------------------------------------------------- */
export function init(initScene, initCamera, dom) {
  sceneRef = initScene || null;
  domRef = dom || null;
  camera = initCamera || null;
  Farmer.camera = camera;
  Farmer.scene = sceneRef;
  ctx.scene = sceneRef;

  loadDeps(domRef);
  refresh();

  const S = Deps.S;
  const P = S.player;

  /* the viewmodel and the sleep fade hang off the camera, so the camera
     has to be in the scene graph for them to be rendered at all */
  if (camera && sceneRef && camera.parent !== sceneRef) sceneRef.add(camera);
  if (camera) {
    camera.rotation.order = 'YXZ';
    camera.near = 0.1;
  }

  /* stand on the ground where the state says we are */
  if (P && P.pos) {
    P.pos.y = groundAt(P.pos.x, P.pos.z) + BASE.eye;
    if (typeof P.yaw !== 'number') P.yaw = 0;
    if (typeof P.pitch !== 'number') P.pitch = 0;
  }

  Tls.Tools.build(camera);
  /* round 6 (b95): the camera goes to the avatar too, so the first person
     lantern prop can hang off it */
  Avt.Avatar.build(sceneRef, camera);
  Itc.Interact.init(sceneRef, camera, domRef);

  /* the tractor: built as soon as the state says we own one, and never
     rebuilt - update() only moves and rotates what build() made */
  const viewHook = { view: (name) => Cam.Cameras.setView(name) };
  Trc.Tractor.init(sceneRef, viewHook);
  if (S.machines && S.machines.tractor) Trc.Tractor.build(sceneRef);
  machineObj = {
    id: 'machine:tractor',
    kind: 'machine',
    pos: Trc.Tractor.enterPos,          /* a live vector the tractor moves */
    /* 4.2 m of machine plus a step (round 4, b68: the pill had to reach 8 m) */
    radius: 6.5,
    key: 'E',
    label: () => (Deps.S.player.inVehicle === 'tractor' ? 'Leave the tractor' : 'Climb into the tractor'),
    price: () => 0,
    enabled: () => !Deps.S.photo && !!(Deps.S.machines && Deps.S.machines.tractor),
    action: () => { Trc.Tractor.toggle(); },
  };
  Itc.Interact.registerMachine(machineObj);

  /* the combine (DESIGN 21.3): the same wiring, plus its own unload. With
     a full tank parked by the trailer or the barn the pill becomes
     "Unload the combine" and E swings the arm out instead of opening the
     door, so the milestone never costs the player their seat by accident. */
  Cmb.Combine.init(sceneRef, viewHook);
  if (S.machines && S.machines.combine) Cmb.Combine.build(sceneRef);
  combineObj = {
    id: 'machine:combine',
    kind: 'machine',
    pos: Cmb.Combine.enterPos,
    /* the machine is 7.2 m long, so "next to it" is 8.5 m from its centre
       (round 4, b68: hud could not reach a pill at 8 m) */
    radius: 8.5,
    key: 'E',
    label: () => {
      if (Cmb.Combine.canUnload()) return 'Unload the combine';
      return Deps.S.player.inVehicle === 'combine' ? 'Leave the combine' : 'Climb into the combine';
    },
    price: () => 0,
    enabled: () => !Deps.S.photo && !!(Deps.S.machines && Deps.S.machines.combine),
    /* a loaded combine beats the "climb out" pill, exactly like the towed
       tractor trailer does at the farm trailer */
    prio: () => (Cmb.Combine.canUnload() ? 2 : 0),
    action: () => {
      if (Cmb.Combine.canUnload()) { Cmb.Combine.unloadNearby(); return; }
      Cmb.Combine.toggle();
    },
  };
  Itc.Interact.registerMachine(combineObj);
  Itc.Interact.setUnload([
    { run: () => { Trc.Tractor.unloadNearby(); }, ready: () => Trc.Tractor.canUnload(), label: 'Unload the tractor' },
    { run: () => { Cmb.Combine.unloadNearby(); }, ready: () => Cmb.Combine.canUnload(), label: 'Unload the combine' },
  ]);
  Cam.Cameras.seats = { tractor: Trc.Tractor.camSeat, combine: Cmb.Combine.camSeat };
  Cam.Cameras.seat = Trc.Tractor.camSeat;      /* one source of truth */
  Cam.Cameras.bindWheel(typeof window !== 'undefined' ? window : null);
  if (typeof P.chaseDist === 'number') Cam.Cameras.chaseDist = P.chaseDist;

  Cam.Cameras.setView((P && P.view) || 'fp');
  view = Cam.Cameras.view;
  Farmer.view = view;

  /* the camera starts on the player so the first frame is never wrong */
  if (camera && P) {
    camera.position.set(P.pos.x, P.pos.y, P.pos.z);
    camera.rotation.set(P.pitch, P.yaw, 0, 'YXZ');
  }

  on('game:photo', (p) => { Cam.Cameras.setPhoto(!!(p && p.on)); });
  on('game:start', () => { wasLive = false; holdT = 0; prevV = false; });
  /* ROUND 10 (b141, row G12): `DBG.spawnTractor()` / `DBG.spawnCombine()` put
     the machine on core's hard-coded default (20, 2) / (24, 2) - the machine
     store by the barn - and emit `item:bought` with price 0 and a `machine`
     key, which no real purchase does (state.js passes the shop's price). That
     event is the only signal that a machine just appeared for a test, so it
     is where the machine is parked in front of the player instead: 4 m for
     the tractor, 7 m for the 7.2 m combine, facing the way he faces. A real
     buy, a save and a machine the player drove are never moved. */
  on('item:bought', (p) => {
    if (!p || !(p.price >= 0) || p.price > 0) return;
    if (p.id === 'tractor' && p.machine === 'tractor') Trc.Tractor.aheadOfPlayer();
    else if (p.id === 'combine' && p.machine === 'combine') Cmb.Combine.aheadOfPlayer();
  });
  /* a fresh farm has no machine: drop the model and the sit pose */
  on('game:new', () => {
    Trc.Tractor.built = Trc.Tractor.built;         /* the model is reusable */
    Avt.Avatar.setRide(null);
    Cam.Cameras.setView(Deps.S.player.view || 'fp');
    /* ROUND 8 (DESIGN 26.7): the spawn FACES THE FARM. state.js puts the
       player at (0,18) yaw 0 - due north, into the gap between the farmhouse
       and the barn - while the first thing the game teaches is the walk east
       along lane A to the home gate. yaw 0.35 rad in this codebase's
       convention (forward = (-sin yaw, -cos yaw)) points north-north-WEST,
       into the farmhouse, so the yaw that faces the gate (34,14) and leaves
       the trailer and the barn in the right half of the frame is -1.44 rad.
       The point also moves 3 m south-west, out of the trailer's shadow. */
    const P2 = Deps.S.player;
    P2.pos.x = SPAWN.x;
    P2.pos.z = SPAWN.z;
    P2.pos.y = groundAt(SPAWN.x, SPAWN.z) + BASE.eye;
    P2.yaw = SPAWN.yaw;
    P2.pitch = 0;
    Cam.Cameras.reset();
    if (camera) {
      camera.position.set(P2.pos.x, P2.pos.y, P2.pos.z);
      camera.rotation.set(0, P2.yaw, 0, 'YXZ');
    }
  });

  Farmer.ready = true;
  return Farmer;
}

/* ---------------------------------------------------------------------
   one frame
--------------------------------------------------------------------- */
export function update(dt, elapsed) {
  if (!Farmer.ready) return;
  refresh();

  const S = Deps.S;
  const P = S.player;
  const I = Deps.Input;
  if (!P) return;

  /* c45 (DESIGN 22.6 item 2): take the click edges HERE, at the very top of
     the frame. controls.js calls Input.consumeMouse() a few lines down and
     that clears the very flags the fallback latch reads, so a click sampled
     later in the frame is a click that never happened. */
  readClickEdges(I);

  const title = hudScreen() === 'title';
  ctx.elapsed = elapsed || 0;
  ctx.dt = dt;
  ctx.cam = camera;

  /* ---- the title screen belongs to core's cinematic camera ----------
     While the title (or the loading screen) is up we do not touch the
     player, the scythe or the avatar. If hud has told us it is the title
     we keep our hands completely off the camera; if core cannot see that
     yet (its copy of Hud.screen is a snapshot taken before hud booted -
     see the request in API.md) we fly the same slow orbit ourselves so
     the backdrop is still a postcard, and stop the instant S.started
     flips. */
  if (title || !S.started) {
    Tls.Tools.setMode(false);
    Avt.Avatar.setVisible(false);
    /* round 6 (b95): update() does not run on the title screen, so whatever
       the lantern last set would stay on screen over the postcard */
    Avt.Avatar.setIdle(true);
    if (camera && !title) Cam.Cameras.idleOrbit(camera, dt);
    Itc.Interact.update(dt, camera);
    wasLive = false;
    holdT = 0;
    clearClickEdges();
    Farmer.view = view = Cam.Cameras.view;
    return;
  }

  const live = !S.paused;
  if (live && !wasLive) Cam.Cameras.beginBlend(0.8);
  wasLive = live;
  Avt.Avatar.setIdle(false);

  const onFoot = !P.inVehicle;
  /* ROUND 4: this used to test `P.view === 'fp'`, but P.view is the *saved
     slot*, not what is on screen - `DBG.view('third')` writes a name that is
     not in the list, the camera stays in first person and the avatar is
     drawn with the eye inside his head: life saw "two huge black boxes"
     over the lower half of the frame. Test the resolved view instead. */
  const curView = Cam.Cameras.currentView();
  const fpView = onFoot && curView === 'fp' && !S.photo;
  Tls.Tools.setMode(fpView && live);
  /* photo mode flies the camera from the player's eye, which would put it
     inside the farmer's head: hide him too */
  Avt.Avatar.setVisible(live && !fpView && !S.photo);

  /* ---- input edges (c45: the latch starts the swing, the level holds it) */
  const left = !!(I && I.mouse && I.mouse.left);
  const vDown = !!(I && I.isDown && I.isDown('KeyV'));

  if (live) {
    /* no swinging from the driver's seat, no swinging while a fishing line
       is in the water (that same left click casts, DESIGN 21.4) and no
       swinging while a hud screen owns the mouse. The edge is always taken
       off the latch, even when nothing may use it, so a click made in a
       shop cannot fire a swing on the frame the shop closes. */
    const lEdge = takeLeftEdge();
    const swing = onFoot && !fishingActive() && hudScreen() == null;
    if (swing && lEdge) {
      holdT = 0;
      Tls.Tools.start();
    } else if (swing && left) {
      /* the level is kept for holds: after a short beat the scythe keeps
         mowing while the button is down, which is what a hold used to do
         by accident of frame timing */
      holdT += dt;
      if (holdT > 0.24 && Tls.Tools.phase < 0) Tls.Tools.start();
    } else {
      holdT = 0;
    }
    if (vDown && !prevV) {
      Cam.Cameras.cycle();
      view = Cam.Cameras.view;
      Farmer.view = view;
    }
  } else {
    holdT = 0;
    clearClickEdges();
  }
  prevV = vDown;

  /* ---- walk ---------------------------------------------------------- */
  let scale = 1;
  if (!live || Itc.Interact.busy) scale = 0;
  else if (P.gathering) scale = 0.55;
  if (onFoot && scale > 0) Ctl.Controls.update(dt, scale);
  else if (onFoot) { P.speed = 0; }

  ctx.bobY = onFoot ? Ctl.Controls.bobY : 0;
  ctx.roll = onFoot ? Ctl.Controls.roll : 0;
  ctx.gathering = !!P.gathering;

  /* ---- the machines -------------------------------------------------- */
  Trc.Tractor.update(dt, ctx);
  Cmb.Combine.update(dt, ctx);
  /* the farmer sits in whichever cab he is in */
  const ride = P.inVehicle === 'combine' ? Cmb.Combine.ride
    : (P.inVehicle === 'tractor' ? Trc.Tractor.ride : null);
  Avt.Avatar.setRide(ride);
  const driven = P.inVehicle === 'combine' ? Cmb.Combine
    : (P.inVehicle === 'tractor' ? Trc.Tractor : null);
  ctx.speed = P.speed;
  ctx.lookDX = onFoot || !driven ? (Ctl.Controls.lookDX || 0) : (driven.mdx || 0);
  ctx.lookDY = onFoot || !driven ? (Ctl.Controls.lookDY || 0) : (driven.mdy || 0);

  /* ---- the scythe, the swing and the cut ---------------------------- */
  Tls.Tools.update(dt, ctx);

  /* ---- gathering ---------------------------------------------------- */
  Gth.Gather.update(dt);
  ctx.gathering = !!P.gathering;

  /* ---- the farmer you can see --------------------------------------- */
  Avt.Avatar.update(dt, ctx);

  /* ---- the camera --------------------------------------------------- */
  if (camera) Cam.Cameras.apply(camera, dt, ctx);
  view = Cam.Cameras.view;
  Farmer.view = view;

  /* keep the projection matrices fresh so the prompt pill projects right */
  if (camera) {
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  }

  /* ---- interactions, the pill and E --------------------------------- */
  Itc.Interact.update(dt, camera);

  /* ---- let core's input clear its per frame edges -------------------- */
  if (I && typeof I.frameEnd === 'function') I.frameEnd();
}

/* ---------------------------------------------------------------------
   machines (the tractor fills this in)
--------------------------------------------------------------------- */
export function enterVehicle(kind) {
  const S = Deps.S;
  if (!kind || S.player.inVehicle) return false;
  if (kind === 'tractor') return Trc.Tractor.enter();
  if (kind === 'combine') return Cmb.Combine.enter();
  S.player.inVehicle = kind;
  Cam.Cameras.setView(S.player.viewMachines);
  emit('machine:enter', { kind });
  return true;
}

export function exitVehicle() {
  const S = Deps.S;
  const kind = S.player.inVehicle;
  if (!kind) return false;
  if (kind === 'tractor') return Trc.Tractor.exit();
  if (kind === 'combine') return Cmb.Combine.exit();
  S.player.inVehicle = null;
  Cam.Cameras.setView(S.player.view);
  emit('machine:exit', { kind });
  return true;
}

export function setQuality(q) {
  Avt.Avatar.setQuality(q);
  Trc.Tractor.setQuality(q);
  Cmb.Combine.setQuality(q);
}

/* DESIGN 20.7: state.js now spawns the player facing north (yaw 0), so the
   round 1 faceTheFarm() workaround is gone. */

/* core's DBG.tp uses this. A machine only ever follows the farmer who is
   sitting in it - a teleport on foot leaves every machine where it was
   parked (DESIGN 21.5). */
export function teleport(x, z, yaw) {
  const P = Deps.S.player;
  if (P.inVehicle === 'tractor') {
    const m = Deps.S.machines && Deps.S.machines.tractor;
    if (m && m.pos) {
      const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
      Trc.Tractor.place(x + fx * 4.5, z + fz * 4.5, P.yaw);
    }
  } else if (P.inVehicle === 'combine') {
    Cmb.Combine.place(x, z, P.yaw);
  }
  Ctl.Controls.teleport(x, z, yaw);
  Cam.Cameras.reset();
  if (camera) {
    camera.position.set(P.pos.x, P.pos.y, P.pos.z);
    camera.rotation.set(P.pitch, P.yaw, 0, 'YXZ');
  }
}
