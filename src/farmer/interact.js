/* =====================================================================
   games/farm/src/farmer/interact.js     owner: farmer

   The E router. Every frame it finds the nearest enabled interactable
   in S.interactables that is roughly in front of the player, projects it
   to screen space and asks hud for the pill; on E it calls action().

   It also registers the three things the core loop needs and that belong
   to the player: the farm trailer (sell), the bed (sleep) and the shop
   stall, plus a golden pour of grain from the sack into the trailer and
   the fade for sleeping.

   Everything is guarded: a missing Hud or World point simply does nothing.
===================================================================== */
import * as THREE from 'three';
import {
  Deps, pointOf, pointInto, setTrailerFill, play, emit, on, openScreen, toast,
  setPrompt, clearPrompt, hudScreen, harvestAllRipe, ringBellWorld, pickAt, fieldAt,
  groundAt,
} from './env.js';

export const Interact = {
  target: null,
  busy: false,        /* true while the sleep fade owns the screen */
  trailerFill: 0,
};

/* tractor.js and combine.js install this: when a machine is parked at the
   farm trailer, E empties it instead of (and before) selling the sack.
   An array of { run(), ready(), label } - ready() decides the pill. */
let unloadApi = null;
export function setUnload(api) {
  unloadApi = !api ? null : (Array.isArray(api) ? api.slice() : [api]);
}
/* ROUND 16 (T1.2): the sell pill never cleared. With an empty sack there is nothing to
   sell, yet the router re-sent "[E] Sell grain $0" for as long as the player stood at the
   trailer (hud's round-15 report: still on screen 7 s after a sale). The pill is now gated
   on the sack actually holding something, or a loaded machine parked here to unload, and
   `econ:sale` holds the pill off for a second so the one that was on screen when E was
   pressed cannot survive the sale. */
let sellPillHold = 0;
function sellable() {
  const S = Deps.S;
  if (!S || !S.sack) return false;
  if ((S.sack.grain | 0) > 0) return true;
  const it = S.sack.items;
  if (it) { for (const k in it) { if (it[k] > 0) return true; } }
  return false;
}
on('econ:sale', () => { sellPillHold = 1.2; });

/* the first unloader that is ready, or null */
function unloadReady() {
  if (!unloadApi) return null;
  for (let i = 0; i < unloadApi.length; i++) {
    const a = unloadApi[i];
    if (a && a.ready && a.ready()) return a;
  }
  return null;
}

/* the prompt object is reused - hud may keep the reference */
const prompt = {
  key: 'E',
  label: '',
  price: 0,
  screenPos: { x: 0, y: 0 },
  behind: false,
  dist: 0,
  id: '',
  _lx: -9999,
  _ly: -9999,
};
let lastLabel = '';

/* distance to the nearest point of an interactable: to its footprint when
   it has half extents (the farm trailer is 5 x 2.6 m), else to its centre */
function reachDist(o, dx, dz) {
  if (o.hx && o.hz) {
    const ex = Math.abs(dx) - o.hx;
    const ez = Math.abs(dz) - o.hz;
    if (ex <= 0 && ez <= 0) return 0;
    const ox = ex > 0 ? ex : 0;
    const oz = ez > 0 ? ez : 0;
    return Math.sqrt(ox * ox + oz * oz);
  }
  return Math.sqrt(dx * dx + dz * dz);
}

const _v = new THREE.Vector3();
const _to = new THREE.Vector3();
let viewW = 1280;
let viewH = 720;
let eLatch = false;
let lastId = '';
let hadTarget = false;
let wired = false;
let checkT = 0;

/* ---------------------------------------------------------------------
   the golden pour (a tiny pooled particle system, no allocation)
--------------------------------------------------------------------- */
const POUR_CAP = 200;
const pourPos = new Float32Array(POUR_CAP * 3);
const pourVel = new Float32Array(POUR_CAP * 3);
const pourLife = new Float32Array(POUR_CAP);
/* ROUND 8 (b129, third filing from hud): the pour bits were 6 cm flat
   #ffd75e squares - at 0.5 m from the eye a square that size covers a corner
   of the frame and reads as paper, not grain. They are now 5-6 mm kernels:
   a 6 x 5 x 11 mm box with a LIT top face (#ffe9a8), a mid side (#e8b84a)
   and a SHADED bottom (#a8762a) baked into vertex colours, tumbling on three
   axes so every bit shows its highlight and its shadow as it flies. */
const pourRot = new Float32Array(POUR_CAP * 3);
const pourSpin = new Float32Array(POUR_CAP * 3);
let pourMesh = null;
let pourCursor = 0;
let pourT = 0;
let pourAge = 99;
let pourTarget = 0;      /* where the trailer fill is heading */
let pourSpawn = 0;
const _dummy = new THREE.Object3D();
const _from = new THREE.Vector3();

/* a wheat kernel: 6 x 5 x 11 mm, three value faces, vertex coloured */
function kernelGeometry() {
  const g = new THREE.BoxGeometry(0.006, 0.005, 0.011);
  const n = g.attributes.position.count;              /* 24: 4 per face */
  const col = new Float32Array(n * 3);
  const c = new THREE.Color();
  /* BoxGeometry face order: +x, -x, +y, -y, +z, -z */
  const faceHex = [0xe8b84a, 0xd9a83c, 0xffe9a8, 0xa8762a, 0xf2ca62, 0xc08d2e];
  for (let f = 0; f < 6; f++) {
    c.setHex(faceHex[f]);
    for (let v = 0; v < 4; v++) {
      const i = (f * 4 + v) * 3;
      col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function buildPour(scene) {
  const g = kernelGeometry();
  const m = new THREE.MeshBasicMaterial({ vertexColors: true });
  pourMesh = new THREE.InstancedMesh(g, m, POUR_CAP);
  pourMesh.name = 'grainPour';
  pourMesh.frustumCulled = false;
  pourMesh.castShadow = false;
  pourMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pourMesh.visible = false;
  _dummy.scale.setScalar(0);
  _dummy.updateMatrix();
  for (let i = 0; i < POUR_CAP; i++) pourMesh.setMatrixAt(i, _dummy.matrix);
  if (scene) scene.add(pourMesh);
}

function spawnBit(tx, ty, tz, t) {
  let i = -1;
  for (let k = 0; k < POUR_CAP; k++) {
    const j = (pourCursor + k) % POUR_CAP;
    if (pourLife[j] <= 0) { i = j; break; }
  }
  if (i < 0) return;
  pourCursor = (i + 1) % POUR_CAP;
  const P = Deps.S.player;
  /* ROUND 8 (hud's ask, third time): launch from 0.9 m IN FRONT of the eye,
     not from the eye itself - a bit at the lens is a square the size of a
     door. The stream still starts at the sack because the sack is at the hip
     and 0.9 m ahead is where the arm is extended. */
  const sy = Math.sin(P.yaw);
  const cy = Math.cos(P.yaw);
  _from.set(P.pos.x - sy * 0.9 + (Math.random() - 0.5) * 0.24,
    P.pos.y - 0.55 + Math.random() * 0.2,
    P.pos.z - cy * 0.9 + (Math.random() - 0.5) * 0.24);
  pourPos[i * 3] = _from.x;
  pourPos[i * 3 + 1] = _from.y;
  pourPos[i * 3 + 2] = _from.z;
  /* the tumble: a random start and a random spin on each axis */
  for (let a = 0; a < 3; a++) {
    pourRot[i * 3 + a] = Math.random() * 6.28;
    pourSpin[i * 3 + a] = (Math.random() - 0.5) * 22;
  }
  /* a ballistic arc that arrives at the trailer in t seconds */
  pourVel[i * 3] = (tx - _from.x) / t;
  pourVel[i * 3 + 1] = (ty - _from.y) / t + 0.5 * 9.8 * t;
  pourVel[i * 3 + 2] = (tz - _from.z) / t;
  pourLife[i] = t + 0.12;
}

let pourLive = 0;

function updatePour(dt) {
  if (!pourMesh) return;
  /* nothing flying and nothing pouring: do not touch the buffer at all */
  if (pourT <= 0 && pourLive === 0) {
    if (pourMesh.visible) pourMesh.visible = false;
    return;
  }
  let live = 0;
  for (let i = 0; i < POUR_CAP; i++) {
    if (pourLife[i] <= 0) continue;
    pourLife[i] -= dt;
    const b = i * 3;
    pourVel[b + 1] -= 9.8 * dt;
    pourPos[b] += pourVel[b] * dt;
    pourPos[b + 1] += pourVel[b + 1] * dt;
    pourPos[b + 2] += pourVel[b + 2] * dt;
    if (pourLife[i] <= 0 || pourPos[b + 1] < -0.4) {
      pourLife[i] = 0;
      _dummy.scale.setScalar(0);
    } else {
      live++;
      _dummy.position.set(pourPos[b], pourPos[b + 1], pourPos[b + 2]);
      _dummy.scale.setScalar(1);
      /* the tumble: advance the three axes and write them to the instance */
      pourRot[b] += pourSpin[b] * dt;
      pourRot[b + 1] += pourSpin[b + 1] * dt;
      pourRot[b + 2] += pourSpin[b + 2] * dt;
      _dummy.rotation.set(pourRot[b], pourRot[b + 1], pourRot[b + 2]);
    }
    _dummy.updateMatrix();
    pourMesh.setMatrixAt(i, _dummy.matrix);
  }
  pourLive = live;
  pourMesh.instanceMatrix.needsUpdate = true;
  pourMesh.visible = live > 0;
}

function startPour(grain) {
  if (pourAge < 0.3) return;         /* the action and econ:sale both ask */
  pourAge = 0;
  pourT = 1.5;
  pourSpawn = 0;
  const g = grain > 0 ? grain : 120;
  pourTarget = Math.min(1, Interact.trailerFill + g / 2400);
  play('pour');
}

/* ---------------------------------------------------------------------
   the sleep fade
--------------------------------------------------------------------- */
let fadeMesh = null;
let fadeMat = null;
let fadeA = 0;
let fadeState = 0;       /* 0 none, 1 out, 2 in */

function buildFade(camera) {
  /* round 5 (c55): the sleep fade used to be pure #000000. It is a screen
     effect, but the sweep asks for nothing unlit and black anywhere, so it
     fades to a very dark cool room tone instead - the same read, and no
     material in any of my files is under #1a1a1a any more. */
  fadeMat = new THREE.MeshBasicMaterial({
    color: 0x2a3038, transparent: true, opacity: 0, depthTest: false, depthWrite: false,
  });
  fadeMesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), fadeMat);
  fadeMesh.position.set(0, 0, -0.3);
  fadeMesh.renderOrder = 9999;
  fadeMesh.frustumCulled = false;
  fadeMesh.visible = false;
  if (camera) camera.add(fadeMesh);
}

function doSleep() {
  const S = Deps.S;
  const St = Deps.State;
  /* core owns the clock and builds the morning report; only fall back to
     doing it ourselves if state.js is not there */
  if (St && typeof St.sleep === 'function') { St.sleep(); return; }
  S.t = 0.27;
  S.day = (S.day || 1) + 1;
  emit('time:slept', { day: S.day, report: null });
}

/* ---------------------------------------------------------------------
   the things the player registers
--------------------------------------------------------------------- */
const mine = [];

function add(o) {
  mine.push(o);
  const St = Deps.State;
  if (St && typeof St.addInteractable === 'function') St.addInteractable(o);
  return o;
}

let pourHint = 0;

function sellAction() {
  const S = Deps.S;
  const before = S.money;
  /* a loaded machine first: it is the same pile of grain at the same
     place, and its own sale has already streamed a pour */
  const ua = unloadReady();
  if (ua && ua.run) { try { ua.run(); } catch (e) { /* ignore */ } }
  const grain = S.sack.grain | 0;
  const items = S.sack.items;
  let any = grain > 0;
  if (items) { for (const k in items) { if (items[k] > 0) any = true; } }
  if (!any) {
    /* if the machine has just been paid for, the pour is the whole story */
    if (S.money === before) {
      toast('Nothing to sell', 'Cut the wheat and gather it into your sack', 'info');
      play('error');
    }
    return;
  }
  pourHint = grain;
  const St = Deps.State;
  if (St && typeof St.sellAll === 'function') St.sellAll();
  pourHint = 0;
  startPour(grain);
}

function sleepAction() {
  if (fadeState !== 0 || Interact.busy) return;
  fadeState = 1;
  fadeMesh.visible = true;
  Interact.busy = true;
}

function shopAction() {
  openScreen('shop');
}

let sellObj = null;
let bedObj = null;
let shopObj = null;
let bellObj = null;
let pumpkinObj = null;
let domEl = null;

/* ---------------------------------------------------------------------
   ROUND 8 (b130, DESIGN 26.8): the pumpkin PICK pill is farmer's. crops owns
   `pickAt(point, radius)`; the router owns the pill. The pumpkin field is a
   50 x 46 m patch, so a single interactable at its centre could never raise:
   the pill's point is moved to 2.2 m in front of the player every frame while
   he stands in the patch, so "E Pick pumpkins" appears at the vines he is
   looking at and E picks what is inside 2.6 m of him.
--------------------------------------------------------------------- */
const pumpVec = new THREE.Vector3(-75, 0, 29);

function pumpkinReady() {
  const S = Deps.S;
  if (S.photo) return false;
  const f = fieldAt(S.player.pos.x, S.player.pos.z);
  return !!(f && f.crop === 'pumpkin' && f.planted && f.alive > 0);
}

function pickAction() {
  const S = Deps.S;
  const r = pickAt(S.player.pos, 2.6);
  if (!r || !(r.pumpkin > 0)) {
    play('error');
    toast('Nothing to pick', 'The pumpkins here are not ripe yet', 'info');
    return;
  }
  const St = Deps.State;
  if (St && typeof St.addItem === 'function') St.addItem('pumpkin', r.pumpkin);
  play('crunch', { pitch: 1.15, gain: 0.7 });
  toast('Pumpkins', r.pumpkin + ' into the sack', 'good');
}

/* ---------------------------------------------------------------------
   the Big Harvest bell (PROMPT 5.5, DESIGN 21.4). Land owns the bronze
   model on the north-west ridge and publishes World.bellPoint; farmer owns
   ringing it: a deep chime, the swing (World.ringBell, requested in
   API.md), then Crops.harvestAllRipe() throws the golden carpet and the
   bigHarvests stat bumps for the goal and the milestone.
--------------------------------------------------------------------- */
const bellVec = new THREE.Vector3(-96, 0, -120);
let bellCool = 0;

function ringBell() {
  if (bellCool > 0 || Interact.busy) return;
  const n = harvestAllRipe();
  if (!(n > 0)) {
    play('error');
    toast('Nothing ripe yet', 'The bell only cuts fields that are ready', 'info');
    return;
  }
  bellCool = 25;
  play('chime', { gain: 1 });
  ringBellWorld();
  /* crops bumps stats.bigHarvests itself inside harvestAllRipe() (cut.js),
     so farmer must NOT bump it again - that counted the ring twice */
  emit('bell:ring', { n: n });
  toast('The Big Harvest', n.toLocaleString() + ' plants fall at once', 'good');
}

/* land publishes the points of interest; re-bind them if they arrive late */
function rebind() {
  const sp = pointOf('sellPoint');
  const bp = pointOf('sleepPoint');
  const hp = pointOf('shopPoint');
  if (sellObj && sp.pos !== sellObj.pos) {
    sellObj.pos = sp.pos;
    sellObj.radius = Math.max(sp.radius || 4, 6);
  }
  if (bedObj && bp.pos !== bedObj.pos) { bedObj.pos = bp.pos; bedObj.radius = bp.radius || 2.8; }
  if (shopObj && hp.pos !== shopObj.pos) { shopObj.pos = hp.pos; shopObj.radius = hp.radius || 3.5; }
  /* World.bellPoint is a plain { x, y, z }, not a { pos }, so it is read
     into a vector of my own and the interactable keeps that reference */
  if (bellObj) pointInto('bellPoint', bellVec);
}

export function register() {
  const sp = pointOf('sellPoint');
  const bp = pointOf('sleepPoint');
  const hp = pointOf('shopPoint');

  sellObj = add({
    id: 'trailer:sell',
    kind: 'sell',
    pos: sp.pos,
    /* the farm trailer is 5 x 2.6 m, so reach is measured to its nearest
       edge, not to its centre (round 2 brief: a pill 5 m from the end of
       the trailer used to be impossible) */
    radius: Math.max(sp.radius || 4, 6),
    hx: 2.5, hz: 1.3,
    key: 'E',
    label: () => {
      const ua = unloadReady();
      return ua ? (ua.label || 'Unload the trailer') : 'Sell grain';
    },
    price: () => 0,
    /* a loaded machine parked here beats the "climb out" pill */
    prio: () => (unloadReady() ? 1 : 0),
    enabled: () => !Deps.S.photo && sellPillHold <= 0 && (sellable() || !!unloadReady()),
    action: sellAction,
  });

  bedObj = add({
    id: 'bed:sleep',
    kind: 'sleep',
    pos: bp.pos,
    radius: bp.radius || 2.8,
    key: 'E',
    label: () => 'Sleep until morning',
    price: () => 0,
    enabled: () => !Deps.S.photo,
    action: sleepAction,
  });

  shopObj = add({
    id: 'shop:stall',
    kind: 'shop',
    pos: hp.pos,
    radius: hp.radius || 3.5,
    key: 'E',
    label: () => 'Open the shop',
    price: () => 0,
    enabled: () => !Deps.S.photo,
    action: shopAction,
  });

  /* ROUND 8 (b130): the pumpkin pick. crops owns pickAt(); this is the pill.
     It is enabled only while the player stands in a planted pumpkin field
     (pumpkinReady) and its point is dragged to 2.2 m in front of him in
     update(), so the pill sits on the vines he is looking at. */
  pumpkinObj = add({
    id: 'garden:pumpkin',
    kind: 'pick',
    pos: pumpVec,
    radius: 3.4,
    key: 'E',
    label: () => 'Pick pumpkins',
    price: () => 0,
    prio: () => 1,
    enabled: pumpkinReady,
    action: pickAction,
  });

  pointInto('bellPoint', bellVec);
  bellObj = add({
    id: 'bell:ring',
    kind: 'bell',
    pos: bellVec,
    radius: 5.5,
    key: 'E',
    label: () => 'Ring the Big Harvest bell',
    price: () => 0,
    /* the finale is a shop item; before that the bell is just scenery */
    enabled: () => !Deps.S.photo && !!(Deps.S.owns && Deps.S.owns.bell),
    action: ringBell,
  });
}

/* a machine registers itself through here (tractor.js) */
export function registerMachine(o) { return add(o); }
export function unregisterMachine(o) {
  const i = mine.indexOf(o);
  if (i >= 0) mine.splice(i, 1);
  const St = Deps.State;
  if (St && typeof St.removeInteractable === 'function') St.removeInteractable(o);
}

/* ---------------------------------------------------------------------
   wiring
--------------------------------------------------------------------- */
function wire() {
  if (wired) return;
  wired = true;
  on('econ:sale', (p) => {
    const g = pourHint || (p && p.breakdown && p.breakdown.grain) || 0;
    startPour(g || 120);
  });
  on('game:pause', () => { clearPrompt(); hadTarget = false; lastId = ''; });
}

function onResize() {
  const el = domEl || (typeof document !== 'undefined'
    ? (document.getElementById('app') || document.body) : null);
  const w = (typeof window !== 'undefined') ? window.innerWidth : 1280;
  const h = (typeof window !== 'undefined') ? window.innerHeight : 720;
  viewW = (el && el.clientWidth) || w || 1280;
  viewH = (el && el.clientHeight) || h || 720;
}

export function init(scene, camera, dom) {
  wire();
  domEl = dom || null;
  buildPour(scene);
  buildFade(camera);
  onResize();
  if (typeof window !== 'undefined') window.addEventListener('resize', onResize);
  register();
}

/* ---------------------------------------------------------------------
   one frame: find the target, draw the pill, run E
--------------------------------------------------------------------- */
export function update(dt, camera) {
  const S = Deps.S;
  const P = S.player;
  const I = Deps.Input;

  if (bellCool > 0) bellCool -= dt;

  /* ROUND 8 (b130): the pumpkin pill's point rides 2.2 m in front of the
     player while he stands in the patch, so the pill lands on the vines and
     the facing test (which a static point at the field centre would fail)
     never drops it. */
  if (pumpkinObj && pumpkinObj.enabled && pumpkinObj.enabled()) {
    const sy2 = Math.sin(P.yaw);
    const cy2 = Math.cos(P.yaw);
    pumpVec.set(P.pos.x - sy2 * 2.2, groundAt(P.pos.x - sy2 * 2.2, P.pos.z - cy2 * 2.2),
      P.pos.z - cy2 * 2.2);
  }

  /* the fade owns the screen while sleeping */
  if (fadeState === 1) {
    fadeA += dt / 0.55;
    if (fadeA >= 1) { fadeA = 1; doSleep(); fadeState = 2; }
  } else if (fadeState === 2) {
    fadeA -= dt / 0.8;
    if (fadeA <= 0) { fadeA = 0; fadeState = 0; fadeMesh.visible = false; Interact.busy = false; }
  }
  if (fadeMat) fadeMat.opacity = fadeA;
  if (fadeMesh) fadeMesh.visible = fadeA > 0.001;

  /* the trailer pile */
  if (sellPillHold > 0) sellPillHold -= dt;   // ROUND 16 (T1.2)
  pourAge += dt;
  if (pourT > 0) {
    pourT -= dt;
    pourSpawn += dt;
    const sp = pointOf('sellPoint');
    while (pourSpawn > 0.012) {
      pourSpawn -= 0.012;
      spawnBit(sp.pos.x + (Math.random() - 0.5) * 1.6, 1.1 + Math.random() * 0.5,
        sp.pos.z + (Math.random() - 0.5) * 1.0, 0.5 + Math.random() * 0.2);
    }
    Interact.trailerFill += (pourTarget - Interact.trailerFill) * (1 - Math.exp(-dt * 3));
    setTrailerFill(Interact.trailerFill);
    if (pourT <= 0) setTrailerFill(Interact.trailerFill);
  }
  updatePour(dt);

  /* keep our own interactables registered even after a state reset */
  checkT -= dt;
  if (checkT <= 0) {
    checkT = 1;
    rebind();
    const list = S.interactables;
    if (list && list.length !== undefined) {
      for (let i = 0; i < mine.length; i++) {
        if (list.indexOf(mine[i]) < 0) {
          const St = Deps.State;
          if (St && typeof St.addInteractable === 'function') St.addInteractable(mine[i]);
        }
      }
    }
  }

  const screen = hudScreen();
  const blocked = !S.started || S.photo || fadeState !== 0 || (screen !== null && screen !== undefined);
  const list = S.interactables;

  /* ---- find the nearest usable thing in front of us ----------------- */
  let best = null;
  let bestD = 1e9;
  if (!blocked && list && list.length) {
    const sy = Math.sin(P.yaw);
    const cy = Math.cos(P.yaw);
    const inV = !!P.inVehicle;
    /* in a machine the sell point is still reachable when a loaded
       machine is parked at it, so E unloads instead of climbing out */
    const sellOk = inV && !!unloadReady();
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o || !o.pos) continue;
      if (inV && o.kind !== 'machine' && !(o.kind === 'sell' && sellOk)) continue;
      if (o.enabled && !o.enabled()) continue;
      const dx = o.pos.x - P.pos.x;
      const dz = o.pos.z - P.pos.z;
      /* a long thin thing (the farm trailer) is reached by its nearest
         edge, a round one by its centre */
      const d = reachDist(o, dx, dz);
      const r = o.radius || 3;
      if (d > r) continue;
      /* A priority wins over anything closer: the loaded tractor trailer at
         the farm trailer, and (life's round 3 prio of up to 6) the fishing
         jetty. LIFE'S ASK, answered: an interactable that has claimed the
         spot with prio > 3 is reachable **without being looked at** -
         standing on the jetty and looking along it is exactly the case the
         facing test used to drop, and E went to the tractor instead
         (DESIGN 21.4, c26). At prio 3 or less you still have to face it. */
      const pr = typeof o.prio === 'function' ? (o.prio() || 0) : (o.prio || 0);
      /* A machine is 4-7 m of solid metal. Within its reach the facing test
         only ever produces "why is there no pill" reports (hud, round 4: a
         probe that teleported without a yaw saw nothing at 4 m), so machines
         are exempt at any priority - life's jetty stays exempt above prio 3
         and everything else still has to be looked at. */
      /* ROUND 6 (life's ask, answered): the facing test is skipped for a
         machine at any priority AND for anything life flags as `fish` -
         standing on the jetty end and looking along it is the case that
         used to drop the pill. Everything else at prio 3 or less still has
         to be looked at. */
      if (d > 0.001 && pr <= 3 && o.kind !== 'machine' && o.kind !== 'fish') {
        const flat = Math.sqrt(dx * dx + dz * dz);
        const dot = flat > 0.001 ? ((dx / flat) * -sy + (dz / flat) * -cy) : 1;
        if (dot < 0.2 && flat > 1.2) continue;
      }
      const score = d - pr * 3;
      if (score < bestD) { bestD = score; best = o; }
    }
  }
  Interact.target = best;

  /* ---- the pill ------------------------------------------------------ */
  if (best) {
    _v.set(best.pos.x, best.pos.y + 1.25, best.pos.z);
    _v.project(camera);
    prompt.behind = _v.z > 1;
    prompt.screenPos.x = (_v.x * 0.5 + 0.5) * viewW;
    prompt.screenPos.y = (-_v.y * 0.5 + 0.5) * viewH;
    prompt.key = best.key || 'E';
    prompt.label = typeof best.label === 'function' ? best.label() : (best.label || '');
    prompt.price = typeof best.price === 'function' ? best.price() : (best.price || 0);
    prompt.dist = bestD;
    prompt.id = best.id || '';
    /* hud asked for this every frame while something is in range: it keeps
       a small stack of pills and only expires the ones the sender has
       stopped sending, so a quiet frame must not freeze a stale pill */
    setPrompt(prompt);
    const changed = !hadTarget || best.id !== lastId || prompt.label !== lastLabel;
    if (changed) {
      lastLabel = prompt.label;
      emit('prompt:show', prompt);
    }
    lastId = best.id || '';
    hadTarget = true;
  } else if (hadTarget) {
    hadTarget = false;
    lastId = '';
    lastLabel = '';
    clearPrompt();
    emit('prompt:hide', { id: '' });
  }

  /* ---- E ------------------------------------------------------------- */
  if (I && typeof I.isDown === 'function') {
    const down = !!I.isDown('KeyE');
    const edge = typeof I.pressed === 'function' ? !!I.pressed('KeyE') : false;
    /* ROUND 13: a snapshot of the whole E decision, because three rounds of
       agents have proved machine entry from a headless run and this round
       the key stopped landing. One object, rewritten per frame, read by
       nobody but a probe: { edge, down, latch, blocked, fade, screen, id }. */
    Interact.dbg = {
      edge: edge, down: down, latch: eLatch, blocked: blocked,
      fade: fadeState, screen: screen, id: best ? (best.id || '') : '',
      /* how many frames this session ever saw the edge, and how many times
         the action actually fired - the two numbers that say whether a headless
         KeyE press arrives at all */
      edges: (Interact.dbg ? Interact.dbg.edges : 0) + (edge ? 1 : 0),
      fires: (Interact.dbg ? Interact.dbg.fires : 0),
    };
    if (edge && !eLatch && best && !blocked) Interact.dbg.fires++;
    if (edge && !eLatch && best && !blocked) {
      eLatch = true;
      if (typeof best.action === 'function') {
        try { best.action(); } catch (e) { console.warn('farmer: interactable threw', e); }
      }
    }
    if (!down) eLatch = false;
  }
}

export function setViewport(w, h) {
  if (w > 0) viewW = w;
  if (h > 0) viewH = h;
}

/* the state object carries the module's API too */
Interact.update = update;
Interact.init = init;
Interact.register = register;
Interact.registerMachine = registerMachine;
Interact.unregisterMachine = unregisterMachine;
Interact.setUnload = setUnload;
Interact.setViewport = setViewport;
