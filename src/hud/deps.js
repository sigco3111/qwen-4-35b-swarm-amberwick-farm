// Resolving the rest of the game without ever throwing.
//
// Six agents write six modules; a missing file must not blank the HUD. So hud never
// imports another module statically. It looks for them in this order:
//   1. window.AMBERWICK          (a facade core may expose - requested in API.md)
//   2. window.DBG                (core's debug hooks expose the module facades)
//   3. a dynamic import() of ../state.js, ../bus.js, ... which is caught if missing
//   4. a harmless local stub     (below)
// Everything else in hud reads through D.* and guards with ?..

import { FIELDS } from './layout.js';

const noop = () => {};

function stubBus(){
  const map = new Map();
  return {
    stub: true,
    on(name, fn){
      if (!map.has(name)) map.set(name, []);
      map.get(name).push(fn);
      return () => { const a = map.get(name); if (a){ const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } };
    },
    once(name, fn){ const off = this.on(name, p => { off(); fn(p); }); return off; },
    emit(name, payload){
      const a = map.get(name);
      if (a) for (const fn of a.slice()) { try { fn(payload); } catch (e){ console.warn('hud bus', e); } }
    },
    /**
     * ROUND 5 FIX. `Hud.init()` builds the HUD synchronously and `loadDeps()` is async, so
     * every listener a hud module registers during build() lands on THIS stub and never
     * hears the real bus (that is why hud.js's econ:money / crop:cut / econ:sale listeners
     * were dead). Once the real bus is found, loadDeps() calls this and every early
     * listener is replayed onto it.
     */
    replay(target){
      if (!target || typeof target.on !== 'function') return 0;
      let n = 0;
      for (const [name, fns] of map){
        for (const fn of fns){ try { target.on(name, fn); n++; } catch (e){ /* ignore */ } }
      }
      map.clear();
      return n;
    },
  };
}

// DESIGN.md section 2, the shape only (hud reads it, core writes it)
function stubS(){
  return {
    version: 1, started: false, paused: false, photo: false, test: false,
    quality: 'high', volume: 0.8, musicOn: true, sensitivity: 1.0, fps: 0, showFps: false,
    day: 1, t: 0.635, dayLength: 300, phase: 'golden',
    money: 0, xp: 0, level: 1, skillPoints: 0,
    skills: {}, owns: { scythe: true }, upgrades: {}, fieldsOpen: { home: true },
    sack: { grain: 0, cap: 200, items: {} },
    stats: { cut:0, golden:0, earned:0, sales:0, eggs:0, milk:0, honey:0, fish:0, pumpkins:0, seeds:0, koi:0, bigHarvests:0 },
    goals: {}, milestones: {}, orders: [],
    weather: { kind: 'clear', intensity: 0, next: 90 },
    wind: { x: 0.8, z: 0.35, strength: 0.55, gust: 0 },
    rainGrowth: 1, indoors: false,
    player: { pos: { x: 0, y: 1.7, z: 18 }, yaw: Math.PI, pitch: 0, fwd: { x: 0, y: 0, z: -1 },
              speed: 0, onGround: true, inVehicle: null, view: 'fp', viewMachines: 'chase',
              swinging: 0, gathering: false },
    machines: { tractor: null, combine: null },
    dog: { name: 'Bramble', pos: { x: -14, y: 0, z: 17 }, state: 'follow' },
    cowNames: ['Daisy','Clover','Mabel','Rosie','Bella'],
    interactables: [],
    time: { lastSleepDay: 1, dayReport: null },
  };
}

// Fallback tables so the shop / skills / journal still have something to show.
// If core's data.js loads, its numbers win.
function stubData(){
  const shop = [
    ['sack2','Bigger Sack',180,'600 in the sack','tools','sack2'],
    ['cart','Farm Cart',750,'2 400 in the cart','tools','cart'],
    ['field:barley','North Barley',1200,'Paler grain to the north','fields','field'],
    ['rod','Fishing Rod',1200,'Fish from the jetty','extras','rod'],
    ['tractor','Tractor',2800,'Drive it, mow a 3 m strip','machines','tractor'],
    ['widecutter','Wide Cutter',1800,'A 5 m cutting strip','machines','header'],
    ['field:sunflower','Sunflower Rise',2600,'Seeds sell for more','fields','field'],
    ['hives','Beehives',3000,'Three hives, honey by the jar','extras','hives'],
    ['scarecrow','Scarecrow',4000,'Crows stay away all day','extras','scarecrow'],
    ['field:corn','Stream Corn',5000,'Tall corn by the stream','fields','field'],
    ['fertilizer','Fertilizer',500,'Twice the growth for one day','extras','fert'],
    ['bigtrailer','Bigger Trailer',1500,'Tractor trailer holds 12 000','machines','trailer'],
    ['engine','Tractor Engine',2200,'Forty percent faster','machines','engine'],
    ['field:pumpkin','Stone Pumpkins',7000,'Pumpkins between the walls','fields','field'],
    ['combine','Combine Harvester',12000,'Cuts and collects in one pass','machines','combine'],
    ['field:lavender','Ridge Lavender',12000,'The dearest grain, on the ridge','fields','field'],
    ['header2','Wide Header',5000,'Combine header 6 m to 9 m','machines','header'],
    ['tank2','Bigger Tank',6000,'Combine tank 30 000','machines','tank'],
    ['goldenscythe','Golden Scythe',15000,'1.6x arc, 1.3x speed, gold trail','tools','goldenscythe'],
    ['bell','The Big Harvest Bell',25000,'Every ripe field at once','machines','bell'],
    ['crown','Harvest Crown',100000,'The village trophy','extras','crown'],
    ['blade1','Longer Blade',320,'Scythe reach 2.3 m to 3.0 m','tools','blade'],
    ['swing1','Oiled Hinges',520,'Swing 0.42 s to 0.32 s','tools','scythe'],
    ['arc1','Wide Arc',900,'Sweep 0.9 to 1.25 rad','tools','blade'],
  ].map(([id, name, price, desc, group, icon]) => ({ id, name, price, desc, group, icon, kind: id.startsWith('field:') ? 'field' : 'item' }));

  const skills = [
    ['g1','Gathering','Light Fingers','+25% gather radius',null],
    ['g2','Gathering','Deep Pockets','+50% sack capacity','g1'],
    ['g3','Gathering','Magnetic Grain','Grain flies to you from 8 m','g2'],
    ['c1','Cutting','Sharp Edge','+20% cut radius',null],
    ['c2','Cutting','Rhythm','Each swing 8% faster, to 5','c1'],
    ['c3','Cutting','Wide Sweep','+40% arc angle','c2'],
    ['s1','Selling','Good Relations','+10% on every price',null],
    ['s2','Selling',"Miller's Friend",'Orders pay +25%','s1'],
    ['s3','Selling','Market Stall','+20% on animal goods','s2'],
    ['x1','Combo','Swift Harvest','Every swing also gathers a quarter','c1+g1'],
    ['x2','Combo','Momentum','The longer you cut the faster you get','c2+s1'],
    ['x3','Combo','Long Reach','Gather 12 m, cut radius +25%','g3+c3'],
    ['x4','Combo','Golden Touch','Golden ears at 1 in 220','s3+c1'],
  ].map(([id, branch, name, desc, req]) => ({ id, branch, name, desc, requires: req, combo: branch === 'Combo' }));

  const goals = [
    ['cut100','Cut 100 plants',100,50],['cut1000','Cut 1 000 plants',1000,200],
    ['cut10000','Cut 10 000 plants',10000,1500],['firstsale','Make your first sale',1,25],
    ['sell5000','Earn $5 000',5000,400],['sell50000','Earn $50 000',50000,4000],
    ['eggs12','Sell 12 eggs',12,150],['milk5','Milk a cow 5 times',5,300],
    ['koi','Catch a golden koi',1,500],['golden25','Find 25 golden ears',25,800],
    ['fields3','Own 3 fields',3,600],['machine','Buy any machine',1,500],
    ['day8','Reach day 8',8,350],['bigharvest','Ring the Big Harvest bell',1,5000],
  ].map(([id, title, target, reward]) => ({ id, title, target, reward }));

  const milestones = [
    ['firstsale','First sale','The trailer takes its first grain.'],
    ['money1000','First $1 000','A good week on the farm.'],
    ['field','First field bought','More land, more wheat.'],
    ['machine','First machine','The tractor rolls out.'],
    ['tank','First full tank','The combine is brimming.'],
    ['golden10','10 golden ears','Someone is lucky today.'],
    ['golden100','100 golden ears','The valley is shining.'],
    ['allfields','All six fields','Every field is yours.'],
    ['bigharvest','The Big Harvest','One ring, every field.'],
    ['crown','The Harvest Crown','The village has a champion.'],
    ['day7','Day 7','A week of golden hour.'],
    ['day30','Day 30','A month on the farm.'],
  ].map(([id, title, text]) => ({ id, title, text }));

  return {
    stub: true,
    CROPS: {
      wheat:{ name:'Wheat', price:1.50, colour:'#e8c15a' }, barley:{ name:'Barley', price:1.10, colour:'#e6d79a' },
      sunflower:{ name:'Sunflower', price:2.50, colour:'#f2c022' }, corn:{ name:'Corn', price:1.60, colour:'#d8c85a' },
      pumpkin:{ name:'Pumpkin', price:9.00, colour:'#e07a1e' }, lavender:{ name:'Lavender', price:3.20, colour:'#9a6fc8' },
    },
    GOODS: { egg:{price:25}, milk:{price:90}, honey:{price:120}, pumpkin:{price:9}, seed:{price:6},
             fish_perch:{price:30}, fish_trout:{price:60}, fish_carp:{price:90}, fish_koi:{price:400} },
    FIELDS, SHOP: shop, SKILLS: skills, GOALS: goals, MILESTONES: milestones,
  };
}

export const D = {
  ready: false,
  S: stubS(),
  bus: stubBus(),
  data: stubData(),
  state: null, world: null, crops: null, life: null, farmer: null, input: null, audio: null,
  camera: null,
  usingStubState: true,
};

D.on = (n, f) => D.bus.on(n, f);
D.emit = (n, p) => { try { D.bus.emit(n, p); } catch (e){ console.warn('hud emit', e); } };

/**
 * The live camera, or null (round 5, brief P0-1). The sale pour has to project the
 * trailer into screen space, and `window.AMBERWICK.camera` is a getter that stays live
 * (API.md 4.1), so this is read every frame rather than cached once.
 */
export function camera(){
  const A = (typeof window !== 'undefined') && window.AMBERWICK;
  const c = (A && A.camera) || (window.DBG && window.DBG.camera) || D.camera;
  return (c && c.isCamera) ? c : null;
}

/* ------------------------------------------------- the viewmodel's pixel box (R11d)
   farmer publishes `DBG.toolProbe()` (round 13 C1, pass-through to `Tools.probe()`):
   the tight screen box of everything the camera is drawing of the scythe, in 1280x720
   CSS px, or null while the tool is hidden (title, third person, a machine cab). The
   prompt stack must never land on it, so it reads it here - cached for 0.1 s because
   the box moves slowly and a traverse per frame is not worth it. */
let tbCache = null, tbAt = -9;
export function toolBox(){
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  if (now - tbAt < 0.1) return tbCache;
  tbAt = now;
  let px = null;
  try {
    const p = (typeof window !== 'undefined' && window.DBG && window.DBG.toolProbe)
      ? window.DBG.toolProbe() : null;
    if (p && p.px && isFinite(p.px.x0)) px = p.px;
  } catch (e){ px = null; }
  tbCache = px;
  return px;
}

/** The live renderer, or null. The photo-mode grade strip reads its exposure from here. */
export function renderer(){
  const A = (typeof window !== 'undefined') && window.AMBERWICK;
  const r = (A && A.renderer) || (window.DBG && window.DBG.renderer) || null;
  return (r && typeof r.toneMappingExposure === 'number') ? r : null;
}

/* ---------------------------------------------------- the crop colour table (b110)
   DESIGN 24.3 / 24.5 #2: core publishes `CROPS[id].pal` in data.js and **nobody picks a
   crop colour anywhere else**. hud reads it here - one reader for the minimap, the field
   chip and the shop thumbnails - and until the table lands it synthesises the same seven
   keys from `color` / `dark`, so the map, the fields and the HUD can never disagree. */

function hex2rgb(h){
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ''));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgb2hex(r, g, b){
  const c = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}
/** t = 0 keeps a, t = 1 gives b */
function hexMix(a, b, t){
  const pa = hex2rgb(a) || [200, 180, 120], pb = hex2rgb(b) || [120, 110, 80];
  return rgb2hex(pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t);
}

const PAL_KEYS = ['head', 'headLit', 'headDark', 'stalk', 'stalkBase', 'leaf', 'soil'];
const palCache = new Map();

/**
 * `CROPS[id].pal` when core has it, otherwise the same seven keys derived from the crop's
 * `color` / `dark`. Cached by id: the table never changes mid-session and the minimap
 * calls this every frame.
 */
export function cropPal(id){
  const key = String(id || '');
  const hit = palCache.get(key);
  if (hit) return hit;
  const def = (D.data && D.data.CROPS && D.data.CROPS[key]) || null;
  let pal = null;
  if (def && def.pal && typeof def.pal === 'object'){
    pal = {};
    for (const k of PAL_KEYS) pal[k] = def.pal[k] || null;
  }
  if (!pal){
    const head = (def && (def.color || def.colour)) || '#d9a63f';
    const dark = (def && def.dark) || hexMix(head, '#2a1c08', 0.55);
    pal = {
      head:      head,
      headLit:   hexMix(head, '#fff4d8', 0.42),
      headDark:  hexMix(head, dark, 0.62),
      stalk:     hexMix(head, dark, 0.34),
      stalkBase: hexMix(dark, '#241a08', 0.45),
      leaf:      hexMix(dark, '#7d8c3e', 0.42),
      soil:      '#4a3620',
    };
  }
  // fill any hole a partial table left, and reject anything that is not a 6-digit hex,
  // so a caller can never hand canvas an "rgb(NaN,NaN,NaN)"
  for (const k of PAL_KEYS){
    if (!hex2rgb(pal[k])) pal[k] = pal.head;
  }
  if (!hex2rgb(pal.head)) pal.head = '#d9a63f';
  for (const k of PAL_KEYS) if (!hex2rgb(pal[k])) pal[k] = pal.head;
  pal._fromTable = !!(def && def.pal);
  palCache.set(key, pal);
  return pal;
}

/** true once core's table is live - hud reports it in NOTES so the switch is provable. */
export function cropPalFromTable(){
  for (const k in ((D.data && D.data.CROPS) || {})) if (cropPal(k)._fromTable) return true;
  return false;
}

const SETTINGS_KEY = 'amberwick.hud.settings';

function tryImport(path){
  return import(/* @vite-ignore */ path).then(m => m).catch(() => null);
}

function pickFacade(ns){
  if (!ns) return null;
  if (typeof ns === 'function') return null;
  if (typeof ns.init === 'function') return ns;
  for (const k of Object.keys(ns)){
    const v = ns[k];
    if (v && typeof v === 'object' && typeof v.init === 'function') return v;
  }
  if (ns.default) return pickFacade(ns.default);
  return null;
}

function pickBus(ns){
  if (!ns) return null;
  if (typeof ns.on === 'function' && typeof ns.emit === 'function') return ns;
  if (ns.default && typeof ns.default.on === 'function' && typeof ns.default.emit === 'function') return ns.default;
  for (const k of Object.keys(ns)){
    const v = ns[k];
    if (v && typeof v === 'object' && typeof v.on === 'function' && typeof v.emit === 'function') return v;
  }
  return null;
}

function pickState(ns){
  if (!ns) return null;
  const cands = [ns, ns.default, ns.State, ns.state].filter(Boolean);
  for (const c of cands){
    if (c && c.S && typeof c.addMoney === 'function') return c;
  }
  return null;
}

export async function loadDeps(){
  const G = window.AMBERWICK || {};
  const DBG = window.DBG || {};

  // bus first: everything else is wired through it
  let bus = pickBus(G.bus) || pickBus(DBG.bus);
  if (!bus) bus = pickBus(await tryImport('../bus.js'));
  if (bus){
    // round 5: anything a hud module subscribed to before this point was subscribed to
    // the stub - hand those listeners to the real bus now (see stubBus.replay).
    // NOTE: never write a property onto `bus` - it is an ES module namespace and is
    // sealed, so the assignment throws and takes the whole of loadDeps() with it.
    const early = (D.bus && D.bus.replay) ? D.bus.replay(bus) : 0;
    D.bus = bus; D.on = (n, f) => bus.on(n, f); D.emit = (n, p) => { try { bus.emit(n, p); } catch (e){} };
    D.replayed = early;
  }

  // shared state
  let st = pickState(G.state) || pickState(DBG.state);
  if (!st) st = pickState(await tryImport('../state.js'));
  if (st){ D.state = st; D.S = st.S; D.usingStubState = false; }

  // data tables
  let dataNs = G.data || DBG.data;
  if (!dataNs) dataNs = await tryImport('../data.js');
  if (dataNs && (dataNs.SHOP || dataNs.SKILLS || dataNs.GOALS || (dataNs.default && dataNs.default.SHOP))){
    D.data = dataNs.default && dataNs.default.SHOP ? dataNs.default : dataNs;
  }
  if (!D.data.FIELDS) D.data.FIELDS = FIELDS;
  // the real table may carry `pal` where the stub did not: drop the derived cache
  palCache.clear();

  // the other modules (the minimap and the machine bar read them)
  D.world  = pickFacade(G.world) || pickFacade(DBG.world) || pickFacade(await tryImport('../world/index.js'));
  D.crops  = pickFacade(G.crops) || pickFacade(DBG.crops) || pickFacade(await tryImport('../crops/index.js'));
  D.life   = pickFacade(G.life) || pickFacade(DBG.life) || pickFacade(await tryImport('../life/index.js'));
  D.farmer = pickFacade(G.farmer) || pickFacade(DBG.farmer) || pickFacade(await tryImport('../farmer/index.js'));
  D.input  = G.input || DBG.input || pickFacade(await tryImport('../input.js'));
  D.audio  = G.audio || DBG.audio || pickFacade(await tryImport('../audio.js'));

  if (!D.S) D.S = stubS();
  D.ready = true;
  return D;
}

/* ------------------------------------------------------------ the clock (round 15, P10)
   The owner's clock: a 15-minute day and a 2-minute night (PROMPT.md, after round 14).
   Core publishes it - `State.clockInfo()` and `DBG.clock()` both return
   { dayLen, daySeconds, nightSeconds, rate, secsToDusk, secsToDawn, hoursLeft, t, day,
   phase } (DESIGN 34.3). hud READS it and never re-derives a second from `S.dayLength`:
   `dayLength` becomes the whole 1020 s cycle and the rate warps 1x -> 5x across the two
   boundaries, so arithmetic on it lies about how long is left.

   Until core's function answers, the chip would have nothing honest to say. The fallback
   below therefore does NOT assume a pace - it MEASURES the one the running game actually
   has, by watching how far `S.t` travels per real second, and divides the distance to the
   next boundary by it. That is true under today's uniform 300 s clock AND under the warped
   900/120 clock, and it never reads `dayLength`. It is marked `stub: true` so a probe can
   tell the two apart, and the moment `State.clockInfo()` answers its numbers win and this
   never runs again. Requested in API.md ## Requests. */
const CLOCK_DAY_TO = 0.80;        // DESIGN 34.3 #1: dusk
const CLOCK_DAY_FROM = 0.20;      // ...and dawn

/* the pace estimator: t-units per real second, low-passed over ~0.4 s of samples.
   Two guards, both learned the hard way:
     * a backwards step (a load, a rewind) is not a pace;
     * a JUMP is not a pace either. `DBG.setTime(0.92)` moves t by 0.285 in one frame, which
       read as a rate would say the clock runs 2.9 day-fractions a second and the countdown
       collapses to nothing. The real warp is a cosine ramp over 8 s, so between two samples
       0.1 s apart the rate cannot change by more than about half - anything past 3x is a
       teleport and is thrown away without poisoning the estimate. */
let paceT = null, paceAt = 0, pace = 0, stillAt = 0;
function measurePace(t, now){
  if (paceT === null){ paceT = t; paceAt = now; stillAt = now; return null; }
  const dt = now - paceAt;
  // too soon to tell, or the frame loop stalled (a hidden tab) and the gap means nothing
  if (dt < 0.04 || dt > 1.5){ paceT = t; paceAt = now; return pace > 1e-9 ? pace : null; }
  let d = t - paceT;
  if (d < 0){ paceT = t; paceAt = now; return pace > 1e-9 ? pace : null; }   // backwards
  if (d === 0){
    // the clock is RUNNING but has not moved: it is broken or frozen, and a stale pace is a
    // lie, so forget the estimate and let the chip say nothing until it moves again
    if (now - stillAt > 1.2){ pace = 0; stillAt = now; }
    return pace > 1e-9 ? pace : null;
  }
  stillAt = now;
  if (d > 0.5) d -= 1;                       // the day wrapped under us
  const inst = d / dt;
  if (pace > 0 && (inst > pace * 3 || inst < pace / 3)){
    // a jump: keep the sample time, drop the reading
    paceT = t; paceAt = now;
    return pace > 1e-9 ? pace : null;
  }
  pace = pace > 0 ? pace + (inst - pace) * 0.22 : inst;
  paceT = t; paceAt = now;
  return pace > 1e-9 ? pace : null;
}

let ciCache = null, ciAt = -1;
/**
 * The live clock. Cached for 0.1 s: the chip paints at 4 Hz and nothing else needs it.
 * `src` says which door answered - 'state' (State.clockInfo), 'dbg' (DBG.clock) or 'stub'
 * (the measured pace above) - and `stub` is true only for the third.
 */
export function clockInfo(){
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  if (ciCache && now - ciAt < 0.1) return ciCache;
  ciAt = now;
  let c = null, src = 'stub';
  try {
    if (typeof D.state?.clockInfo === 'function'){ c = D.state.clockInfo(); src = 'state'; }
  } catch (e){ c = null; }
  if (!c){
    try {
      const f = (typeof window !== 'undefined' && window.DBG && window.DBG.clock);
      if (typeof f === 'function'){ c = f(); src = 'dbg'; }
    } catch (e){ c = null; }
  }
  if (c && typeof c === 'object'){
    ciCache = {
      dayLen: num(c.dayLen, c.dayLength),
      daySeconds: num(c.daySeconds),
      nightSeconds: num(c.nightSeconds),
      rate: num(c.rate, 1),
      secsToDusk: num(c.secsToDusk),
      secsToDawn: num(c.secsToDawn),
      hoursLeft: num(c.hoursLeft),
      t: num(c.t, D.S.t), day: num(c.day, D.S.day),
      phase: typeof c.phase === 'string' ? c.phase : (D.S.phase || ''),
      stub: false, src,
    };
    return ciCache;
  }
  // ---- the stub: the measured pace, not an assumed one
  const t = num(D.S.t, 0);
  const ph = D.S.phase || '';
  const live = !!(D.S.started && !D.S.paused);
  // the title screen and a pause freeze the clock: drop the samples so the first frame back
  // does not read a whole minute of stillness as a pace of zero
  if (!live){ paceT = null; pace = 0; }
  const p = live ? measurePace(t, now) : null;
  const x = ((t % 1) + 1) % 1;
  /* The measured pace is the pace of the band we are IN, so a countdown may only be divided by
     it while the whole remaining path stays inside that band. Walking out of the band would use
     the wrong rate: at t 0.92 a day-rate pace turns "dawn in 1:24" into "5:22", which is exactly
     the kind of number this stub must never print. From inside the day band the path to DUSK is
     inside the band and the path to DAWN is not; from inside the night it is the other way round.
     The chip happens to ask for exactly the safe one in both cases - "night in" by day, "dawn in"
     at night - so the guard costs the chip nothing. */
  const inDay = x >= CLOCK_DAY_FROM && x < CLOCK_DAY_TO;
  const toDusk = x < CLOCK_DAY_TO ? (CLOCK_DAY_TO - x) : (1 - x + CLOCK_DAY_TO);
  const toDawn = x < CLOCK_DAY_FROM ? (CLOCK_DAY_FROM - x) : (1 - x + CLOCK_DAY_FROM);
  ciCache = {
    dayLen: p ? 1 / p : null, daySeconds: null, nightSeconds: null,
    rate: inDay ? 1 : 5,
    secsToDusk: (p && inDay) ? toDusk / p : null,
    secsToDawn: (p && !inDay) ? toDawn / p : null,
    hoursLeft: hoursToDusk(x),
    t, day: num(D.S.day, 1), phase: ph,
    stub: true, src: 'stub',
  };
  return ciCache;
}
function num(v, d){ return (typeof v === 'number' && isFinite(v)) ? v : (typeof d === 'number' ? d : null); }
/** Game hours from `t` to the next dusk (0.80), the unit the miller's deadline is written in. */
function hoursToDusk(t){
  const x = ((t % 1) + 1) % 1;
  let d = CLOCK_DAY_TO - x;
  if (d < 0) d += 1;
  return d * 24;
}

/* --------------------------------------------------------- settings I/O */
export function saveSettings(){
  const S = D.S;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      volume: S.volume, musicOn: S.musicOn, sensitivity: S.sensitivity,
      quality: S.quality, showFps: S.showFps,
    }));
  } catch (e){ /* private mode: fine */ }
  D.state?.save?.();
}

export function loadSettings(){
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch (e){ saved = null; }
  if (!saved) return;
  const S = D.S;
  if (typeof saved.volume === 'number') S.volume = saved.volume;
  if (typeof saved.musicOn === 'boolean') S.musicOn = saved.musicOn;
  if (typeof saved.sensitivity === 'number') S.sensitivity = saved.sensitivity;
  if (saved.quality === 'high' || saved.quality === 'low') S.quality = saved.quality;
  if (typeof saved.showFps === 'boolean') S.showFps = saved.showFps;
}
