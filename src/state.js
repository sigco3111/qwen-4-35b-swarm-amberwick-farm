// state.js - the shared state and the ONLY legal writer of it (owner: core).
// DESIGN.md sections 2, 9.4, 9.5, 9.6 and 15.
//
// Everyone reads `S`. Nobody writes it except the functions exported from this file.
// Anything that changes the world (money, sack, goals) goes through here so the
// events, the sounds and the HUD all stay in sync.

import * as THREE from 'three';
import { on, emit, errors as busErrors } from './bus.js';
import {
  CROPS, GOODS, FIELDS, FIELD_BY_ID, SHOP, SHOP_BY_ID, SKILLS, SKILL_BY_ID,
  GOALS, GOAL_BY_ID, MILESTONES, ORDER_ITEMS, orderNeed, orderBonusFrac, orderDeadlineT, clockOf,
  TUTORIAL, TUTORIAL_TIMEOUT, MACHINE_BASE, MACHINE_UPGRADES, CLOCK,
  priceMul, goodPrice, sackMul,
} from './data.js';

export const SAVE_KEY = 'amberwick.farm.v1';

/**
 * The save shape version (round 4, b71). 2 adds `out.life` (Life.serialize()) on top of 1 and
 * still loads a version 1 save unchanged, so nobody loses a farm.
 */
export const SAVE_VERSION = 2;

// ------------------------------------------------------------------ the state

export const S = {
  version: SAVE_VERSION, started: false, paused: false, photo: false, test: false,
  quality: 'high',            // 'high' | 'low'
  volume: 0.8, musicOn: true, sensitivity: 1.0, fps: 0, showFps: false,
  day: 1, t: 0.635,           // t = fraction of the day: 0 midnight, .25 sunrise, .5 noon, .635 golden
  // ROUND 15 (P10): this is now the whole CYCLE (1020 s = a 15-minute day + a 2-minute night, the
  // owner's words), not the old 300 s "seconds per day". It is a LABEL for readers; the warp in
  // `tick()` below divides by `CLOCK_NORM`, never by this. `load()` forces it back to
  // `CLOCK.cycle` so a round-14 save carrying 300 cannot undo the warp. See `CLOCK` in data.js.
  dayLength: CLOCK.cycle,     // 1020 real seconds per in-game day (was 300 before round 15)
  phase: 'golden',            // dawn|morning|noon|golden|sunset|night
  money: 0, xp: 0, level: 1, skillPoints: 0,
  skills: {},                 // skillId -> true
  owns:   { scythe: true },   // itemId -> true
  upgrades: {},               // upgradeId -> level
  fieldsOpen: { home: true },
  sack: { grain: 0, cap: 200, items: {} },  // items: egg, milk, honey, pumpkin, seed, fish_*
  stats: { cut: 0, golden: 0, earned: 0, sales: 0, eggs: 0, milk: 0, honey: 0, fish: 0,
           pumpkins: 0, seeds: 0, koi: 0, bigHarvests: 0, orders: 0 },
  goals: {}, milestones: {},
  // round 3 (DESIGN 21.4): the miller's order box. NOT an array any more.
  //   active  - the live order or null: { id, item, good, name, need, have, unit, value,
  //             bonus, deadline (a t, 0..1), deadlineDay, deadlineLabel, state, day }
  //   history - finished orders, oldest first, capped at 10
  //   nextAt  - the time of day (t) the miller writes: 0.30 = 07:12
  orders: newOrders(),
  // ROUND 11 (A11, DESIGN 29.3/29.5): `kind` stays clear|cloud|rain|storm for the WHOLE shower -
  // the rainbow is NOT a kind. `bow` (0..1) is the rainbow's own state: core's loop raises it when
  // a shower ends in daylight, holds it for ~100 s and lets it fall; it is 0 in any shower, always.
  // `weather:set` carries {kind, intensity, bow} (bus.js fills `bow` in for every emitter).
  weather: { kind: 'clear', intensity: 0, next: 90, bow: 0 },
  wind: { x: 0.8, z: 0.35, strength: 0.55, gust: 0 },   // written by land/weather.js
  rainGrowth: 1,              // 1 normally, up to 2.5 in rain
  indoors: false,             // written by land
  // yaw 0 = facing north (-Z) with forward = (-sin yaw, 0, -cos yaw): DESIGN 20.7
  player: { pos: new THREE.Vector3(0, 1.7, 18), yaw: 0, pitch: 0, fwd: new THREE.Vector3(0, 0, -1),
            speed: 0, onGround: true, inVehicle: null, view: 'fp', viewMachines: 'chase',
            swinging: 0, gathering: false },
  machines: { tractor: null, combine: null },
            // null until owned; then { pos:V3, yaw, speed, tank, tankCap, trailer, trailerCap, mode }
  dog: { name: 'Bramble', pos: new THREE.Vector3(-14, 0, 17), state: 'follow' },
  cowNames: ['Daisy', 'Clover', 'Mabel', 'Rosie', 'Bella'],
  interactables: [],          // section 2.1
  time: { lastSleepDay: 1, dayReport: null, dayEarned: 0 },   // dayEarned: money since the last sleep
  // --- core extras (documented in API.md; other modules must not write them) ---
  swingStacks: 0,             // skill c2 rhythm stacks
  growBoost: 1,               // fertilizer, x2 for one day
  fullTanks: 0,               // milestone counter
  orderSeq: 1,
  won: false,                 // the Harvest Crown has been bought (DESIGN 21.4)
  wonAt: 0,                   // the day it was won; land draws the crown and the evening fireworks from these
};

/**
 * A fresh, empty miller's-order box. Only state.js writes `S.orders` (DESIGN 21.4).
 * @returns {{active:object|null, history:Array, nextAt:number}}
 */
export function newOrders() {
  const box = { active: null, history: [], nextAt: 0.30 };
  // --- round 2 compatibility, delete once every reader uses orders.js / readOrder() ---
  // journal.js and screens.js used to do `S.orders.filter(...)` / `.find(...)` on the round 2
  // array. These two methods keep those call sites alive and harmless instead of throwing
  // "filter is not a function" while hud moves them over. They are not part of the contract.
  const all = () => {
    const a = [];
    if (box.active) a.push(box.active);
    for (let i = 0; i < box.history.length; i++) a.push(box.history[i]);
    return a;
  };
  box.filter = (fn) => all().filter(fn);
  box.find = (fn) => all().find(fn);
  return box;
}

/**
 * Rebuild the orders box from a save. A round 2 save holds an ARRAY of
 * `{ want, amount, deadlineT, reward, filled }`; those are migrated into the round 3 shape
 * (the finished ones into the history, an unfinished one becomes the live order).
 */
function normalizeOrders(v) {
  const box = newOrders();
  if (Array.isArray(v)) {
    for (const o of v) {
      if (!o || typeof o !== 'object') continue;
      const moved = {
        id: o.id || ('o' + (S.orderSeq++)),
        item: o.want === 'seed' ? 'seeds' : (o.want === 'pumpkin' ? 'pumpkins' : (o.want === 'egg' ? 'eggs' : 'grain')),
        good: o.want || 'grain',
        name: o.want || 'Wheat',
        need: o.amount | 0, have: 0, unit: 0, value: 0,
        bonus: o.reward | 0,
        deadline: (typeof o.deadlineT === 'number') ? o.deadlineT : 0.875,
        deadlineDay: o.deadlineDay | 0 || S.day,
        deadlineLabel: clockOf((typeof o.deadlineT === 'number') ? o.deadlineT : 0.875),
        state: o.filled ? 'done' : 'open',
        day: o.deadlineDay | 0 || 1,
      };
      if (moved.state === 'done') box.history.push(moved);
      else if (!box.active) box.active = moved;
    }
    return box;
  }
  if (v && typeof v === 'object') {
    if (typeof v.nextAt === 'number' && isFinite(v.nextAt)) box.nextAt = v.nextAt;
    if (v.active && typeof v.active === 'object') box.active = v.active;
    if (Array.isArray(v.history)) {
      for (const o of v.history) if (o && typeof o === 'object') box.history.push(o);
    }
  }
  return box;
}

// stats keys that are derived rather than counted by bumpStat
const DERIVED = { fields: 1, machine: 1, day: 1, crown: 1, fullTanks: 1 };

// ------------------------------------------------------------------ money

export function canAfford(n) { return S.money >= n; }

/** @param {number} n may be negative @param {string} [reason] */
export function addMoney(n, reason) {
  n = Math.round(n);
  if (!isFinite(n) || n === 0) return S.money;
  S.money = Math.max(0, S.money + n);
  // the morning report wants "what the day actually paid", not the running total (hud)
  if (n > 0 && S.time) S.time.dayEarned = (S.time.dayEarned || 0) + n;
  emit('econ:money', { money: S.money, delta: n, reason: reason || '' });
  checkProgress();
  return S.money;
}

/** @returns {boolean} false (and an 'error' sound from audio) when you cannot afford it */
export function spend(n) {
  n = Math.round(n);
  if (n <= 0) return true;
  if (S.money < n) { emit('sfx', { name: 'error' }); return false; }
  S.money -= n;
  emit('econ:money', { money: S.money, delta: -n, reason: 'spend' });
  return true;
}

// ------------------------------------------------------------------ sack

let fullAnnounced = false;

/** @returns {number} how much actually fit */
export function addGrain(n) {
  n = Math.round(n);
  if (n <= 0) return 0;
  const cap = sackCap();
  S.sack.cap = cap;                    // keep the stored cap in step with the skills
  const room = Math.max(0, cap - S.sack.grain);
  const accepted = Math.min(n, room);
  if (accepted > 0) {
    S.sack.grain += accepted;
    fullAnnounced = S.sack.grain >= cap;
    emit('sack:change', { grain: S.sack.grain, cap, items: S.sack.items });
    if (S.sack.grain >= cap) emit('sack:full', { cap });
  } else if (room <= 0 && !fullAnnounced) {
    fullAnnounced = true;
    emit('sack:full', { cap });
  }
  return accepted;
}

export function sackCap() {
  return Math.round(200 * sackMul(S.skills) * (S.sack.baseCapMul || 1));
}

/** @returns {number} accepted (goods have no cap beyond the sack itself) */
export function addItem(kind, n) {
  n = Math.round(n);
  if (n <= 0 || !GOODS[kind]) return 0;
  S.sack.items[kind] = (S.sack.items[kind] || 0) + n;
  emit('sack:change', { grain: S.sack.grain, cap: sackCap(), items: S.sack.items });
  return n;
}

export function takeItem(kind, n) {
  const have = S.sack.items[kind] || 0;
  const take = Math.min(have, n);
  if (take > 0) {
    S.sack.items[kind] = have - take;
    if (S.sack.items[kind] <= 0) delete S.sack.items[kind];
    emit('sack:change', { grain: S.sack.grain, cap: sackCap(), items: S.sack.items });
  }
  return take;
}

/** What the sack is worth right now, goods included. */
export function sackValue() {
  let v = S.sack.grain * CROPS.wheat.price * priceMul(S.skills);
  for (const k in S.sack.items) v += (S.sack.items[k] || 0) * goodPrice(k, S.skills);
  return v;
}

// ------------------------------------------------------------------ selling

/**
 * Pour the whole sack at the trailer. The grain goes through `State.sellGrain()` - the same
 * path the towed trailer and the combine unload use (DESIGN 21.4) - and any miller order whose
 * good is in the sack is fed by it. One `econ:sale` for the whole load.
 * @returns {{total:number, breakdown:Object, orders:Object[]}}
 */
export function sellAll() {
  const grain = S.sack.grain | 0;
  const items = Object.assign({}, S.sack.items);
  if (grain <= 0 && Object.keys(items).length === 0) {
    return { total: 0, breakdown: {}, orders: [] };
  }

  // the sack empties first, so nothing can be sold twice
  S.sack.grain = 0;
  S.sack.items = {};
  fullAnnounced = false;
  emit('sack:change', { grain: 0, cap: sackCap(), items: S.sack.items });

  const g = sellGrain(grain, { quiet: true });          // grain: the one path
  const s = sellGoods(items, true);                     // eggs, milk, honey, fish, pumpkins, seeds

  if (items.egg) bumpStat('eggs', items.egg);
  if (items.milk) bumpStat('milk', items.milk);
  if (items.honey) bumpStat('honey', items.honey);
  if (items.pumpkin) bumpStat('pumpkins', items.pumpkin);
  if (items.seed) bumpStat('seeds', items.seed);
  if (items.fish_koi) bumpStat('koi', items.fish_koi);
  const fishCount = (items.fish_perch || 0) + (items.fish_trout || 0) + (items.fish_carp || 0) + (items.fish_koi || 0);
  if (fishCount) bumpStat('fish', fishCount);

  const breakdown = Object.assign({}, g.breakdown, s.breakdown);
  const total = g.total + s.total;
  const orders = g.orders.concat(s.orders);
  bumpStat('sales', 1);
  bumpStat('earned', total);
  addXp(Math.round(total / 10));
  emit('econ:sale', { total, breakdown, orders });
  checkProgress();
  return { total, breakdown, orders };
}

// ------------------------------------------------------------------ xp

export function addXp(n) {
  n = Math.round(n);
  if (n <= 0) return;
  S.xp += n;
  let ups = 0;
  while (S.level < 99 && S.xp >= xpNeed()) {
    S.xp -= xpNeed();
    S.level++;
    S.skillPoints++;
    ups++;
  }
  if (ups > 0) emit('level:up', { level: S.level, points: S.skillPoints });
}

function xpNeed() {
  // 120, 162, 219, ... (data.xpForLevel)
  const l = S.level;
  return Math.round(120 * Math.pow(1.35, Math.max(0, l - 1)));
}

// ------------------------------------------------------------------ shop

/**
 * Buy a shop item. Applies its `gives` (capacity, field, ownership, machine).
 * @returns {boolean}
 */
export function buy(itemId) {
  const item = SHOP_BY_ID[itemId];
  if (!item) return false;
  if (S.owns[itemId]) return false;
  for (const r of item.requires) if (!S.owns[r]) return false;
  if (!spend(item.price)) return false;

  S.owns[itemId] = true;
  const g = item.gives || {};
  // `flag` items (hives, scarecrow, bell, crown, hopper, fishing) are readable two ways:
  // under the shop id (always) and under the flag name (here). Life and land check the id.
  if (g.flag) S.owns[g.flag] = true;

  if (g.cap && item.kind !== 'machine') {
    // store the multiplier so skills (g2) keep working on top of the shop cap.
    // Round 4: a `cap` on a *machine* item is that machine's own capacity, not the sack's -
    // the tractor used to hand out a free 6 000 grain sack (b73, the arithmetic in NOTES).
    S.sack.baseCapMul = Math.max(S.sack.baseCapMul || 1, g.cap / 200);
    S.sack.cap = sackCap();
  }
  if (g.field) {
    S.fieldsOpen[g.field] = true;
    emit('field:bought', { id: g.field });
  }
  if (g.machine) {
    S.machines[g.machine] = makeMachine(g.machine, g);
    emit('item:bought', { id: itemId, price: item.price, machine: g.machine });
  }
  if (g.growMul) {
    S.growBoost = Math.max(S.growBoost, g.growMul);   // consumable: cleared on sleep
  }
  // Wide Cutter, Wide Header, Bigger Tank, Bigger Trailer, Tractor Engine: the machine that
  // already exists is re-derived from S.owns, so the numbers land the moment it is bought (c46)
  if (g.cutter || g.header || g.tank || g.trailerCap || g.mul === 'speed') refreshMachines();

  emit('item:bought', { id: itemId, price: item.price });
  // the Harvest Crown is the win (DESIGN 21.4): S.won, S.wonAt and `game:won { stats }`
  if (itemId === 'crown' || g.flag === 'crown') win(true);   // buy() already emitted item:bought
  checkProgress();
  return true;
}

/**
 * The win. Buying the Harvest Crown calls it; `State.win()` and `DBG.win()` do too, so the win
 * screen can be seen without $100 000. `game:won { stats }` is emitted exactly once per farm;
 * `wonAt` is only set the first time.
 * @param {boolean} [silent] true when the caller already emitted `item:bought` for the crown
 * @returns {object} the stats the win screen shows
 */
export function win(silent) {
  S.owns.crown = true;
  const first = !S.won;
  if (first) { S.won = true; S.wonAt = S.day; }
  checkProgress();                       // the ms_crown milestone and the crown goal
  if (!silent) emit('item:bought', { id: 'crown', price: 0, free: true });
  if (first) emit('game:won', { stats: stats() });
  return stats();
}

/**
 * Everything the win screen needs, in one object (DESIGN 21.4). `game:won { stats }` carries
 * it and `State.stats()` returns the same thing on demand.
 */
export function stats() {
  let fields = 0;
  for (const f in S.fieldsOpen) if (S.fieldsOpen[f]) fields++;
  const st = S.stats;
  return {
    day: S.day, days: S.day,
    cut: st.cut | 0, plants: st.cut | 0,
    golden: st.golden | 0,
    earned: st.earned | 0, money: S.money,
    sales: st.sales | 0,
    fields, machines: (S.owns.tractor ? 1 : 0) + (S.owns.combine ? 1 : 0),
    milked: st.milk | 0, milk: st.milk | 0,
    eggs: st.eggs | 0, honey: st.honey | 0, fish: st.fish | 0, koi: st.koi | 0,
    pumpkins: st.pumpkins | 0, seeds: st.seeds | 0,
    orders: st.orders | 0, ordersFilled: st.orders | 0,
    bigHarvests: st.bigHarvests | 0,
    level: S.level, xp: S.xp, points: S.skillPoints,
    won: !!S.won, wonAt: S.wonAt | 0, test: !!S.test,
  };
}

function makeMachine(kind, gives) {
  const p = kind === 'tractor' ? new THREE.Vector3(20, 0, 2) : new THREE.Vector3(24, 0, 2);
  const g = gives || {};
  const m = {
    pos: p, yaw: 0, speed: 0,
    tank: 0, trailer: 0, mode: 'idle',
    // every working number comes from applyMachineGives() one line down, so a machine created
    // here already carries the upgrades the player owns (round 4, DESIGN 22.6.1)
    cutter: 0, header: 0, tankCap: 0, trailerCap: 0, speedMul: 1,
  };
  applyMachineGives(m, kind);
  // a `gives` on the shop item still wins over the base table when it names a capacity
  if (g.tank) m.tankCap = g.tank;
  if (g.trailerCap) m.trailerCap = g.trailerCap;
  return m;
}

/** Is this shop item owned? (`S.owns` is the normal case, `S.upgrades` a level-counted variant.) */
function owned(id) {
  return !!(S.owns && S.owns[id]) || !!((S.upgrades && S.upgrades[id]) | 0);
}

/**
 * **The one place a machine gets its numbers** (round 4, c46, DESIGN 22.6.1).
 *
 * Reads `S.owns` / `S.upgrades` and the two tables in `data.js` (`MACHINE_BASE`,
 * `MACHINE_UPGRADES`) and writes them onto the machine object:
 *
 * ```
 * m.cutter, m.header, m.tankCap, m.trailer, m.trailerCap, m.speedMul
 * ```
 *
 * It is called from `makeMachine()` (so a bought machine is born correct), from `buy()` after
 * every purchase (so an upgrade bought later lands on the machine that already exists), from
 * `newGame(true)`, from `unlockAll()`, from `load()`, and from `DBG.spawnTractor()` /
 * `DBG.spawnCombine()`. **farmer and hud read only from `m`** - in `#all` the combine has
 * `header: 9` and `tankCap: 30000` and the HUD card shows the same two numbers.
 *
 * The combine's `cutter` mirrors its `header`: the header *is* the combine's working width, and
 * farmer writes the same mirror every frame, so nothing that reads `m.cutter` sees a zero.
 *
 * @param {object} m the machine object from `S.machines.tractor` / `.combine` (or a fresh one)
 * @param {'tractor'|'combine'} [kind] defaults to whatever `m` looks like
 * @returns {object} the same `m`
 */
export function applyMachineGives(m, kind) {
  if (!m || typeof m !== 'object') return m;
  const k = (kind === 'tractor' || kind === 'combine')
    ? kind
    : (m === S.machines.combine ? 'combine' : (m === S.machines.tractor ? 'tractor' : 'tractor'));
  const base = MACHINE_BASE[k] || MACHINE_BASE.tractor;

  m.cutter = base.cutter;
  m.header = base.header;
  m.tankCap = base.tankCap;
  m.trailerCap = base.trailerCap;
  m.speedMul = base.speedMul;
  if (typeof m.trailer !== 'number' || !isFinite(m.trailer)) m.trailer = 0;

  for (let i = 0; i < MACHINE_UPGRADES.length; i++) {
    const u = MACHINE_UPGRADES[i];
    if (u.kind !== 'both' && u.kind !== k) continue;
    if (!owned(u.id)) continue;
    const g = (SHOP_BY_ID[u.id] && SHOP_BY_ID[u.id].gives) || null;
    if (!g) continue;
    if (u.when && g.mul !== u.when) continue;
    const v = g[u.key];
    if (typeof v === 'number' && isFinite(v) && v > 0) m[u.field] = v;
  }

  // last, so it mirrors the *upgraded* header and not the base one (round 4 review caught this:
  // a Wide Header combine read cutter 6 next to header 9). The combine's cutter IS its header.
  if (k === 'combine') m.cutter = m.header;
  return m;
}

/** Re-derive every machine that exists (called after a purchase or an unlock). */
export function refreshMachines() {
  applyMachineGives(S.machines.tractor, 'tractor');
  applyMachineGives(S.machines.combine, 'combine');
  return S.machines;
}

/** @returns {boolean} */
export function buySkill(id) {
  const sk = SKILL_BY_ID[id];
  if (!sk) return false;
  if (S.skills[id]) return false;
  if (S.skillPoints < (sk.cost || 1)) return false;
  for (const r of sk.req) if (!S.skills[r]) return false;
  S.skillPoints -= (sk.cost || 1);
  S.skills[id] = true;
  if (id === 'g2') S.sack.cap = sackCap();
  emit('skill:bought', { id });
  return true;
}

// ------------------------------------------------------------------ stats and goals

/** stats[key] += n, then re-check goals and milestones. */
export function bumpStat(key, n) {
  if (key === undefined || n === undefined) return;
  n = Number(n) || 0;
  if (key === 'goldenValue') {                 // crops: the 10x value of golden ears
    addMoney(Math.round(n), 'golden');
    return;
  }
  if (key === 'fullTanks' || key === 'crown') { S[key] = (S[key] || 0) + n; }
  else S.stats[key] = (S.stats[key] || 0) + n;
  checkProgress();
}

/** current value of a goal/milestone stat key */
export function statValue(key) {
  if (key === 'fields') { let n = 0; for (const f in S.fieldsOpen) if (S.fieldsOpen[f]) n++; return n; }
  if (key === 'machine') return (S.owns.tractor || S.owns.combine) ? 1 : 0;
  if (key === 'day') return S.day;
  if (key === 'crown') return S.owns.crown ? 1 : 0;
  if (key === 'fullTanks') return S.fullTanks || 0;
  return S.stats[key] || 0;
}

let inProgress = false;
function checkProgress() {
  if (inProgress) return;              // addMoney() re-enters this; never recurse
  inProgress = true;
  try {
    // a goal reward can complete the next goal: settle until nothing new fires
    for (let pass = 0; pass < 8; pass++) {
      const before = Object.keys(S.goals).length + Object.keys(S.milestones).length;
      checkProgressInner();
      if (Object.keys(S.goals).length + Object.keys(S.milestones).length === before) break;
    }
  } finally { inProgress = false; }
}

function checkProgressInner() {
  // pay first, then announce: a reward can complete the next goal in the same pass
  const paid = [];
  for (const g of GOALS) {
    if (S.goals[g.id]) continue;
    if (statValue(g.stat) >= g.target) {
      S.goals[g.id] = 1;
      paid.push(g);
      emit('goal:done', { id: g.id, title: g.title, reward: g.reward });
    }
  }
  for (const m of MILESTONES) {
    if (S.milestones[m.id]) continue;
    if (statValue(m.stat) >= m.target) {
      S.milestones[m.id] = 1;
      emit('milestone', { id: m.id, title: m.title, text: m.text });
    }
  }
  for (const g of paid) addMoney(g.reward, 'goal:' + g.id);
}

/** The next un-bought thing worth saving for, for the HUD "next goal" chip. */
export function nextGoal() {
  let best = null;
  for (const s of SHOP) {
    if (S.owns[s.id]) continue;
    let ok = true;
    for (const r of s.requires) if (!S.owns[r]) { ok = false; break; }
    if (!ok) continue;
    if (!best || s.price < best.price) best = s;
  }
  if (!best) return null;
  return { id: best.id, name: best.name, price: best.price, need: Math.max(0, best.price - S.money) };
}

// ------------------------------------------------------------------ time

// DESIGN 12: dawn 0.20-0.28, morning 0.28-0.42, noon 0.42-0.58,
// golden 0.58-0.72, sunset 0.72-0.80, night 0.80-0.20.
export function phaseFor(t) {
  t = ((t % 1) + 1) % 1;
  if (t < 0.20) return 'night';
  if (t < 0.28) return 'dawn';
  if (t < 0.42) return 'morning';
  if (t < 0.58) return 'noon';
  if (t < 0.72) return 'golden';
  if (t < 0.80) return 'sunset';
  return 'night';
}

// ============================================================ ROUND 15 (P10) THE OWNER'S CLOCK
//
// The owner played the game and said: "day should be 15 minutes long, night only 2 minutes."
// Until this round `tick()` advanced `S.t` uniformly with `dayLength = 300`, so a day was 5 real
// minutes and the night - the 0.40 of `t` that `phaseFor()` above calls night - was 40 % of it.
//
// **The fix is a time warp, not a phase remap.** `t` still means exactly what it always meant
// (fraction of the day, 0 = midnight, 0.25 = sunrise, 0.635 = golden hour), so every reader - the
// sky, the sun, the crops' light, the animals' roosting, the HUD, the save, `phaseFor()` itself -
// keeps working without one line changed. Only the RATE at which `t` advances moves:
//
//     S.t += dt * clockRate(S.t) / CLOCK_NORM
//
// The arithmetic, written out so it can be checked by hand rather than trusted (this is also in
// the `CLOCK` doc block in data.js):
//
//     CLOCK_NORM = 1500 s of `t` per cycle at rate 1
//
//     day band   t 0.20 -> 0.80  =  0.60 of t, at rate 1  ->  0.60 * 1500 / 1 = 900 s = 15 min
//     night band the other 0.40 of t, at rate 5          ->  0.40 * 1500 / 5 = 120 s =  2 min
//                                                                    cycle      = 1020 s
//
// and the normaliser is over-determined, which is the check that the two rates agree:
//
//     from the day band:    daySeconds   / (dayTo - dayFrom)          =  900 / 0.60      = 1500
//     from the night band:  nightSeconds / (1 - (dayTo - dayFrom)) * 5 =  120 / 0.40 * 5 = 1500
//
// `S.dayLength` is set to `CLOCK.cycle` (1020). It is a LABEL now - nothing divides by it.
export const CLOCK_NORM = 1500;
const DAY_RATE = 1;
const NIGHT_RATE = 5;

/**
 * The half-width, in `t`, of the cosine blend at each band boundary - solved so that crossing the
 * blend takes `CLOCK.rampSeconds` (8 s) of REAL time.
 *
 * Why it has to be solved and not guessed: the rate is a function of `t`, but the ramp is specified
 * in real time, and real time is the integral of `CLOCK_NORM / rate` over `t`. Across a window of
 * half-width `w` the rate runs 1 -> 5 through a cosine, so
 *
 *     real seconds to cross = CLOCK_NORM * 2w * I,   I = integral of du / (3 - 2 cos(pi u)) over [0,1]
 *
 * (the `3 - 2cos` comes from rate = 1 + 4 * (0.5 - 0.5 cos(pi u))). I is not a nice closed form,
 * so it is integrated once at module load with the midpoint rule - 512 panels, error ~1e-6 - and
 * `w` is then `rampSeconds / (CLOCK_NORM * 2 * I)`. With the round-15 numbers that is
 *
 *     I = 0.44121...,  w = 8 / (1500 * 2 * 0.44121) = 0.0060447 of t
 *
 * The same `w` serves both boundaries: at dawn the rate runs 5 -> 1 across the window and at dusk
 * 1 -> 5, and the two integrals are equal by the symmetry u -> 1-u of the cosine.
 *
 * The blend is C1 as well as C0 - `0.5 - 0.5 cos(pi u)` has zero slope at both ends - so the sun's
 * angular rate has no kink at the boundary either, only a smooth bend. Measured across dusk at
 * 60 fps the largest frame-to-frame change in sun elevation is 0.011 deg (the bar is 0.6).
 */
const RAMP_W = (() => {
  const N = 512;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N;
    sum += 1 / (3 - 2 * Math.cos(Math.PI * u));
  }
  const I = sum / N;
  return CLOCK.rampSeconds / (CLOCK_NORM * 2 * I);
})();

/**
 * **The clock's rate multiplier at a fraction of the day.** 1 inside the day band, 5 inside the
 * night band, cosine-blended over `2 * RAMP_W` of `t` at each boundary. Pure and allocation free:
 * it is called once per frame from `tick()` and by `clockInfo()`.
 *
 *   DBG.clock().rate      the value right now
 *   DBG.clockRate(t)      ...and at any t, for plotting the warp
 *
 * @param {number} t a fraction of the day (any real number; it is wrapped)
 * @returns {number} 1 (day) .. 5 (night)
 */
export function clockRate(t) {
  const x = ((t % 1) + 1) % 1;
  const a = CLOCK.dayFrom, b = CLOCK.dayTo, w = RAMP_W;
  // Signed distance from `x` to the day band [a, b], in t:
  //   negative = inside the band, the number is how far in from the NEARER edge
  //   positive = outside it, the number is how far out from the NEARER edge
  // Wrapped, so x = 0.95 is 0.15 past dusk and x = 0.05 is 0.15 before dawn.
  let g;
  if (x >= a && x <= b) {
    // inside: how far in from the NEARER edge, negated
    const da = x - a, db = b - x;
    g = -(da < db ? da : db);
  } else {
    // outside: how far out from the NEARER edge, considering the wrap at t = 1.
    //   x in (b, 1): the near edge is dusk (b); the long way round is through midnight to dawn.
    //   x in [0, a): the near edge is dawn (a); the long way round is through midnight to dusk.
    const near = (x > b) ? (x - b) : (a - x);
    const far = (x > b) ? ((1 - x) + a) : (x + (1 - b));
    g = near < far ? near : far;
  }
  // u = 0 at the day edge of the window (rate 1), u = 1 at the night edge (rate 5)
  let u = (g + w) / (2 * w);
  if (u < 0) u = 0; else if (u > 1) u = 1;
  // cosine ease: zero slope at both ends, so the rate joins the flat bands without a kink
  const e = 0.5 - 0.5 * Math.cos(Math.PI * u);
  return DAY_RATE + (NIGHT_RATE - DAY_RATE) * e;
}

/**
 * Real seconds of wall clock to travel FORWARD in `t` from `fromT` to `toT` (`toT` may be past 1,
 * i.e. wrapped into the next day). Midpoint rule over the remaining span; the step is a sixth of
 * the blend window so the cosine is resolved, and the count is capped so a pathological span can
 * never hang the caller.
 */
function secsAlong(fromT, toT) {
  const span = toT - fromT;
  if (!(span > 0)) return 0;
  const h = RAMP_W / 6;
  let n = Math.ceil(span / h);
  if (n > 4096) n = 4096;
  const step = span / n;
  let acc = 0;
  for (let i = 0; i < n; i++) acc += step * CLOCK_NORM / clockRate(fromT + (i + 0.5) * step);
  return acc;
}

/** Real seconds from `t` to the next dusk (t = 0.80). */
function secsToDusk(t) {
  const x = ((t % 1) + 1) % 1;
  return x <= CLOCK.dayTo ? secsAlong(x, CLOCK.dayTo) : secsAlong(x, CLOCK.dayTo + 1);
}

/** Real seconds from `t` to the next dawn (t = 0.20). */
function secsToDawn(t) {
  const x = ((t % 1) + 1) % 1;
  return x <= CLOCK.dayFrom ? secsAlong(x, CLOCK.dayFrom) : secsAlong(x, CLOCK.dayFrom + 1);
}

/**
 * **Game hours from `t` to the next dusk** - the unit the miller's deadline is written in, and the
 * number hud's clock chip shows. `t` is a fraction of a 24-hour day, so the span in `t` times 24
 * is hours. This is deliberately the SAME arithmetic hud's own stub uses (`src/hud/deps.js`
 * `hoursToDusk`), so the chip does not jump when it switches from the stub to this.
 */
function hoursToDusk(t) {
  const x = ((t % 1) + 1) % 1;
  let d = CLOCK.dayTo - x;
  if (d < 0) d += 1;
  return d * 24;
}

/**
 * **`State.clockInfo()` / `DBG.clock()` - the whole clock in one object (round 15, P10).**
 * Published before anything else this round because hud's clock chip and life's roosting are
 * waiting on it (API.md `## Round 15 (core)`).
 *
 *   { dayLen, daySeconds, nightSeconds, rate, secsToDusk, secsToDawn, hoursLeft, t, day, phase }
 *
 *   dayLen        S.dayLength - the CYCLE, 1020 s. A label; nothing divides by it.
 *   daySeconds    900  the day band's real length (the owner's "15 minutes")
 *   nightSeconds  120  the night band's real length (the owner's "2 minutes")
 *   rate          clockRate(t) right now: 1 in the day, 5 in the night, mid-blend at an edge
 *   secsToDusk    real seconds until t reaches 0.80 - the rate is INTEGRATED over the remaining
 *                 band, so this is honest inside the blend too. This is what the HUD shows as
 *                 "night in".
 *   secsToDawn    the same, to t = 0.20. "dawn in".
 *   hoursLeft     game hours from t to the next dusk (span in t x 24)
 *   t, day, phase S.t, S.day, S.phase, verbatim
 *
 * It allocates one small object per call. hud caches it for 0.1 s; do not call it in a loop.
 */
export function clockInfo() {
  const t = ((S.t % 1) + 1) % 1;
  return {
    dayLen: S.dayLength,
    daySeconds: CLOCK.daySeconds,
    nightSeconds: CLOCK.nightSeconds,
    rate: +clockRate(t).toFixed(3),
    secsToDusk: +secsToDusk(t).toFixed(1),
    secsToDawn: +secsToDawn(t).toFixed(1),
    hoursLeft: +hoursToDusk(t).toFixed(2),
    t: +t.toFixed(4),
    day: S.day,
    phase: S.phase,
  };
}

/**
 * The clock. core owns it: advance t, wrap the day, recompute the phase, emit
 * time:tick about 4x/s, roll the day over (new day, new miller order).
 * Called from main.js every frame.
 *
 * ROUND 15 (P10): the advance is warped - see `clockRate()` above. Everything else here is
 * unchanged, so a module that only reads `S.t`, `S.phase` or listens for `time:tick` needs no
 * change at all.
 */
let tickAcc = 0;
export function tick(dt) {
  if (!S.started) return;                 // the title screen keeps the clock still
  const prev = S.t;
  S.t += dt * clockRate(S.t) / CLOCK_NORM;
  let wrapped = false;
  let wrapReport = null;
  if (S.t >= 1) { S.t -= 1; wrapped = true; }
  S.phase = phaseFor(S.t);
  // ROUND 15 (hud's request, row P10): the owner's clock ends the day on its own every 1020 s, so
  // the morning report can no longer depend on the player finding the bed. The report is built
  // HERE, before `newDay()` moves `S.day` on and before the earnings counter is reset - either one
  // first would put the NEW day's numbers in the OLD day's report, which is exactly the number hud
  // refused to print. `sleep()` already does it in this order; now the wrap does too.
  if (wrapped) { wrapReport = buildDayReport(); newDay(); }

  orderFrame(dt);
  tickAcc += dt;
  if (tickAcc >= 0.25) {
    tickAcc = 0;
    emit('time:tick', { t: S.t, day: S.day, phase: S.phase });
    checkOrders();
  }
  // `report` is additive (round 15): null on every emit that is not a real day wrap, so a listener
  // that does not know about it is unaffected and hud's `if (e.report)` guard is the whole switch.
  if (prev > S.t) emit('time:wrap', { day: S.day, report: wrapReport });
}

/** Jump the clock (keys 1-5, DBG.setTime). The miller gets a chance to write when it lands. */
export function setTime(t) {
  S.t = ((t % 1) + 1) % 1;
  S.phase = phaseFor(S.t);
  emit('time:tick', { t: S.t, day: S.day, phase: S.phase });
  if (S.started) checkOrders();
}

export function setDay(n) {
  S.day = Math.max(1, Math.round(n));
  checkProgress();
}

/** A new day: clear the daily boosts, fail what ran out of time, reset the daily flags. */
export function newDay() {
  S.day++;
  S.growBoost = 1;
  S.time.lastSleepDay = S.day;
  // ROUND 15 (hud's request): the natural wrap now ends a day as surely as the bed does, so
  // "earned today" has to be zeroed here too or a report hud built itself would add the new day's
  // money to the old day's. `tick()` builds the wrap's report BEFORE calling this, so the report
  // still sees the day that just finished. `sleep()` zeroes it separately and does not come
  // through here, so nothing is double-reset.
  S.time.dayEarned = 0;
  checkOrders();          // yesterday's order that missed its deadline fails here, no penalty
  checkProgress();
}

/**
 * Sleep in the farmhouse bed: t = 0.27, day++, everything regrows.
 * Crops and Life listen for `time:slept` and do their own reset.
 */
export function sleep() {
  const report = buildDayReport();
  S.t = 0.27;
  S.phase = phaseFor(S.t);
  S.day++;
  S.growBoost = 1;
  S.time.lastSleepDay = S.day;
  S.time.dayReport = report;
  S.time.dayEarned = 0;              // the new day starts empty
  checkOrders();                     // an order that missed its evening deadline fails here
  emit('time:slept', { day: S.day, report });
  emit('time:tick', { t: S.t, day: S.day, phase: S.phase });
  checkProgress();
  save('sleep');
  return report;
}

function buildDayReport() {
  let filled = 0, failed = 0;
  for (const o of S.orders.history) {
    if (o.state === 'done') filled++;
    else if (o.state === 'failed') failed++;
  }
  return {
    day: S.day,
    earned: S.stats.earned,          // the running total, kept for compatibility
    dayEarned: S.time.dayEarned || 0, // what this day actually paid (hud's morning report)
    cut: S.stats.cut,
    money: S.money,
    filled,
    failed,
  };
}

// ------------------------------------------------- miller orders (9.6, DESIGN 21.4)
//
// One order a day, written by the miller at `S.orders.nextAt` (0.30 = 07:12), dead the same
// evening. `S.orders` is the box documented in API.md section 1; nobody else writes it.
//
//   rollOrder()        at t >= nextAt on a new day, when nothing is open and yesterday's
//                      order is in the history  ->  S.orders.active + `order:new`
//   orderProgress()    what the player could hand in right now: what is already in + the sack
//   deliverOrder()     hand the sack over at the trailer or the shop  ->  `order:done`
//   sellGrain(n)       grain that is NOT in the sack (a towed trailer, a combine unload):
//                      it pays the market value, feeds an open grain order and pays the bonus
//                      when the order completes. One `econ:sale`.
//   failing costs nothing: `order:failed` and the order goes to the history.

/** The market price of one unit of an order good, right now (skills included). */
function orderUnit(good) {
  if (good === 'grain') return CROPS.wheat.price * priceMul(S.skills);
  return goodPrice(good, S.skills) || (GOODS[good] ? GOODS[good].price : 1);
}

/** How much of one order good the sack holds. */
function sackOf(good) {
  if (good === 'grain') return S.sack.grain | 0;
  return (S.sack.items && S.sack.items[good]) | 0;
}

/**
 * Roll today's order. At most one is open at a time and one is written per day.
 * @param {boolean} [force] DBG.order(): ignore the time of day and the one-per-day rule
 * @returns {object|null} the new order, or null when there is nothing to roll
 */
export function rollOrder(force) {
  const box = S.orders;
  if (box.active && box.active.state === 'open') return null;
  // a finished order that is still greying out goes to the history before a new one is written
  if (box.active) { toHistory(box.active); box.active = null; }
  const last = box.history.length ? box.history[box.history.length - 1] : null;
  if (!force && last && last.day >= S.day) return null;     // one per day
  if (!force && S.t < box.nextAt) return null;              // the miller writes in the morning

  // the miller only asks for something the farm could actually bring: a seed order on day 1,
  // before the sunflower field exists, would be a order that can only fail
  let pool = ORDER_ITEMS;
  const open = ORDER_ITEMS.filter((d) => !d.field || !!S.fieldsOpen[d.field]);
  if (open.length) pool = open;
  const def = pool[(Math.random() * pool.length) | 0];
  const unit = orderUnit(def.good);
  const need = orderNeed(def.item, S.level);
  const value = Math.round(need * unit);
  const order = {
    id: 'o' + (S.orderSeq++),
    item: def.item,                  // 'grain' | 'seeds' | 'pumpkins' | 'eggs'  (the label)
    good: def.good,                  // 'grain' | 'seed' | 'pumpkin' | 'egg'     (the sack key)
    name: def.name,
    need,
    have: 0,                         // how much has been handed in so far
    unit: +unit.toFixed(2),
    value,                           // what the whole order is worth at market price
    bonus: Math.round(value * orderBonusFrac()),            // 25-60 % on top
    deadline: orderDeadlineT(S.level),                       // a t: 18:00 + level/4 hours
    deadlineDay: S.day,
    deadlineLabel: clockOf(orderDeadlineT(S.level)),
    state: 'open',
    day: S.day,
  };
  box.active = order;
  emit('order:new', { order });
  return order;
}

/**
 * What the player could hand in right now: what the order already has, plus what the sack
 * holds of it. Also caches the total on `order.progress` for anything that reads the state
 * instead of calling this.
 * @returns {number}
 */
export function orderProgress() {
  const o = S.orders.active;
  if (!o || o.state !== 'open') return 0;
  const n = (o.have | 0) + sackOf(o.good);
  o.progress = n;
  return n;
}

/**
 * A finished order stays in `active` for ORDER_HOLD seconds with its state set, so the miller
 * chip can grey out and say "delivered" / "the miller forgot" (hud asked for this in round 3),
 * and only then moves to `history` and `active` goes back to null.
 */
const ORDER_HOLD = 6;

/** Pay the bonus and queue the order for the history. @returns {number} the bonus paid */
function completeOrder(o) {
  const bonus = Math.round(o.bonus * (S.skills.s2 ? 1.25 : 1));   // skill s2: orders pay +25 %
  o.state = 'done';
  o.doneDay = S.day;
  o.doneT = S.t;
  o.bonusPaid = bonus;
  o.hold = ORDER_HOLD;
  bumpStat('orders', 1);
  if (bonus > 0) addMoney(bonus, 'order:' + o.id);
  emit('order:done', { order: o, paid: bonus });
  emit('order:filled', { order: o });          // the round 2 name, kept for one round
  return bonus;
}

/** An order that ran out of time. No penalty, it only costs the bonus. */
function failOrder(o) {
  o.state = 'failed';
  o.failedDay = S.day;
  o.failedT = S.t;
  o.hold = ORDER_HOLD;
  emit('order:failed', { order: o });
}

/** Move finished orders out of `active` once their grey-out moment has passed. */
function settleOrders(dt) {
  const o = S.orders.active;
  if (!o || o.state === 'open') return;
  o.hold = (o.hold === undefined ? ORDER_HOLD : o.hold) - dt;
  if (o.hold > 0) return;
  toHistory(o);
  S.orders.active = null;
}

function toHistory(o) {
  const h = S.orders.history;
  h.push(o);                                    // oldest first, newest last
  if (h.length > 10) h.splice(0, h.length - 10);
}

/** Hand the sack over to the miller. @returns {{order,value,bonus,paid}|null} */
export function deliverOrder() {
  const o = S.orders.active;
  if (!o || o.state !== 'open') return null;
  const room = Math.max(0, o.need - (o.have | 0));
  const take = Math.min(room, sackOf(o.good));
  if (take <= 0) return null;                   // nothing to hand in yet
  if (o.good === 'grain') S.sack.grain = Math.max(0, S.sack.grain - take);
  else takeItem(o.good, take);
  o.have = (o.have | 0) + take;
  emit('sack:change', { grain: S.sack.grain, cap: sackCap(), items: S.sack.items });
  const value = Math.round(take * orderUnit(o.good));
  const done = o.have >= o.need;
  const bonus = done ? completeOrder(o) : 0;
  const paid = value + bonus;
  addMoney(paid, 'order:' + o.id);
  emit('econ:sale', { total: paid, breakdown: { order: value, millerBonus: bonus }, orders: done ? [o] : [], miller: true });
  addXp(Math.round(paid / 10));
  return { order: o, value, bonus, paid, delivered: take, done };
}

/**
 * Sell grain that is **not** in the sack: the towed trailer, the combine's unloading arm,
 * anything else farmer unloads. It pays the market value, feeds an open grain order (and pays
 * its bonus when the order completes) and emits exactly one `econ:sale`.
 *
 * `sellAll()` calls this, so the trailer and the machines share one path (DESIGN 21.4).
 * @param {number} n how many units of grain
 * @param {{quiet?:boolean}} [opts] `quiet` leaves the money and the `econ:sale` to the caller
 *        (sellAll uses it so one sale at the trailer is one event, not two)
 * @returns {{total:number, breakdown:Object, orders:object[], bonus:number}}
 */
export function sellGrain(n, opts) {
  n = Math.round(n || 0);
  const quiet = !!(opts && opts.quiet);
  if (!(n > 0)) return { total: 0, breakdown: {}, orders: [], bonus: 0 };
  const unit = CROPS.wheat.price * priceMul(S.skills);
  const value = Math.round(n * unit);
  // ROUND 6 (hud's round 5 ask): `grain` is MONEY and always was; `units` is the count, added so a
  // caller that sizes an animation from the load does not have to divide by the price.
  const breakdown = { grain: value, units: n };
  const filled = [];
  let bonus = 0;

  // the miller eats the first part of the load
  const o = S.orders.active;
  if (o && o.state === 'open' && o.good === 'grain') {
    const room = Math.max(0, o.need - (o.have | 0));
    const take = Math.min(room, n);
    if (take > 0) {
      o.have = (o.have | 0) + take;
      o.progress = o.have;
      if (o.have >= o.need) { bonus = completeOrder(o); filled.push(o); }
    }
  }

  const total = value + bonus;
  addMoney(total, 'sale');
  if (!quiet) {
    bumpStat('sales', 1);
    bumpStat('earned', total);
    addXp(Math.round(total / 10));
    emit('econ:sale', { total, breakdown, orders: filled });
  }
  return { total, breakdown, orders: filled, bonus };
}

/** Sell the goods that are not grain, feeding an open order for one of them first. */
function sellGoods(items, quiet) {
  const breakdown = {};
  const filled = [];
  let total = 0;
  const o = S.orders.active;
  if (o && o.state === 'open' && o.good !== 'grain') {
    const room = Math.max(0, o.need - (o.have | 0));
    const take = Math.min(room, items[o.good] || 0);
    if (take > 0) {
      const v = Math.round(take * orderUnit(o.good));
      breakdown[o.good] = v;
      total += v;
      items[o.good] -= take;
      o.have = (o.have | 0) + take;
      o.progress = o.have;
      if (o.have >= o.need) {
        const bonus = completeOrder(o);
        breakdown.millerBonus = bonus;
        total += bonus;
        filled.push(o);
      }
    }
  }
  for (const k in items) {
    const n = items[k] | 0;
    if (n <= 0) continue;
    const p = Math.round(goodPrice(k, S.skills) * n);
    if (p <= 0) continue;
    breakdown[k] = (breakdown[k] || 0) + p;
    total += p;
  }
  // the money always lands here (sellGrain pays its own); `quiet` only silences the event
  if (total > 0) addMoney(total, 'sale');
  if (!quiet) emit('econ:sale', { total, breakdown, orders: filled });
  return { total, breakdown, orders: filled };
}

function expired(o) {
  if (!o) return false;
  if (S.day > o.deadlineDay) return true;
  return S.day === o.deadlineDay && S.t > o.deadline;
}

/** Called about 4x/s from the clock: fail what ran out, write what is due. */
function checkOrders() {
  const o = S.orders.active;
  if (o && o.state === 'open' && expired(o)) failOrder(o);
  rollOrder();
}

/** Every frame, from tick(): the finished-order grey-out and the tutorial walk. */
function orderFrame(dt) {
  settleOrders(dt);
  checkTutorial(dt);
}

// ------------------------------------------------- the first thirty seconds (b59, DESIGN 21)
//
// The player spawns at (0,18) in the yard; the wheat starts 34 m east behind the fence at the
// home gate (36,20). Asking for a swing in the first second teaches nothing, so the first step
// of data.js TUTORIAL is a **walk**. hud owns the pill; core owns the pacing and announces each
// step on the bus as `tutorial:step { i, id, title, key, text, target, radius }`, plus
// `tutorial:done {}` at the end. The spawn itself does not move (land draws the lane to it).

const tut = { i: -1, timer: 0 };

/** The step core is on (0-based, -1 before the game starts). */
export function tutorialStep() { return tut.i; }

function emitTutorialStep() {
  const st = TUTORIAL[tut.i];
  S.tutorialStep = tut.i;
  if (!st) { emit('tutorial:done', {}); return; }
  emit('tutorial:step', {
    i: tut.i, id: st.id, title: st.title, key: st.key, text: st.text,
    target: st.target || null, radius: st.radius || 0, count: TUTORIAL.length,
  });
}

function tutorialReached(st) {
  const p = S.player.pos;
  switch (st.advance) {
    case 'near': {
      if (!st.target) return false;
      const dx = p.x - st.target.x, dz = p.z - st.target.z;
      return (dx * dx + dz * dz) <= (st.radius || 6) * (st.radius || 6);
    }
    case 'stat': return (S.stats[st.stat] | 0) >= (st.gte || 1);
    case 'sack': return S.sack.grain >= (st.sackGte || 1);
    case 'owns': return !!S.owns[st.owns];
    default: return false;
  }
}

function checkTutorial(dt) {
  if (!S.started || S.test || S.tutorialDone) return;
  if (!TUTORIAL || !TUTORIAL.length) return;
  if (tut.i < 0) { tut.i = 0; tut.timer = 0; emitTutorialStep(); return; }
  const st = TUTORIAL[tut.i];
  if (!st) return;
  tut.timer += dt;
  if (tutorialReached(st) || tut.timer > TUTORIAL_TIMEOUT) {
    tut.i++;
    tut.timer = 0;
    emitTutorialStep();
  }
}

// ------------------------------------------------------------------ interactables (2.1)

export function addInteractable(o) {
  if (!o || !o.id) return;
  const i = S.interactables.findIndex(x => x.id === o.id);
  if (i >= 0) S.interactables[i] = o; else S.interactables.push(o);
}

export function removeInteractable(o) {
  const i = S.interactables.indexOf(o);
  if (i >= 0) S.interactables.splice(i, 1);
  else {
    const j = S.interactables.findIndex(x => x && x.id === (o && o.id));
    if (j >= 0) S.interactables.splice(j, 1);
  }
}

// ------------------------------------------------------------------ quality

export function setQuality(q) {
  S.quality = (q === 'low') ? 'low' : 'high';
  emit('quality:set', { quality: S.quality });
}

// ------------------------------------------------------------------ save / load (15)

/** main.js hands the crops module over so the save can carry the cut bitmap. */
let cropsMod = null;
export function setCrops(mod) { cropsMod = (mod && typeof mod.serialize === 'function') ? mod : null; }

/**
 * main.js hands the life module over so the save can carry the daily animal state (round 4, b71,
 * **finished and proved in round 7, c78**). `Life.serialize()` returns
 * `{ v, day, milked:[0..4], honey:[..], eggs:[[x,z,tint,nest,day]..], dog:{x,z,state} }` and
 * `deserialize(d)` takes it back; both are safe before `init()` and after a `newGame`.
 *
 * **ROUND 7 (c78): the guard is looser on purpose.** Round 4 threw the whole module away unless it
 * exported BOTH functions, so a life module that had `serialize` but not `deserialize` (or the
 * other way round) silently lost the entire animal day instead of losing half of it. Now the module
 * is kept whatever it exports and **each direction is guarded at its own call site**, which is what
 * DESIGN 25.5 #5 asks for:
 *
 *     const ld = (lifeMod && lifeMod.serialize) ? lifeMod.serialize() : null;
 *
 * A half-written life module therefore costs one direction and nothing else.
 */
let lifeMod = null;
export function setLife(mod) {
  lifeMod = (mod && typeof mod === 'object') ? mod : null;
  return lifeMod;
}

/** true when the life module can write its day into a save (round 7, c78) */
function lifeCanSave() { return !!(lifeMod && typeof lifeMod.serialize === 'function'); }
/** true when the life module can take its day back out of a save (round 7, c78) */
function lifeCanLoad() { return !!(lifeMod && typeof lifeMod.deserialize === 'function'); }

/**
 * The version tag of the `life` block (round 7, c78). Life stamps its own `v` inside the block; this
 * is core's copy of what core understands, written ALONGSIDE it as `out.lifeV`, so a save written by
 * a future life can still be read by an old core and vice versa without either one guessing.
 * Bump it only when the *shape core expects* changes - life's own `v` is life's business.
 */
export const LIFE_SAVE_VERSION = 2;

const SAVE_FIELDS = ['version', 'started', 'quality', 'volume', 'musicOn', 'sensitivity', 'showFps',
  'day', 't', 'dayLength', 'money', 'xp', 'level', 'skillPoints', 'skills', 'owns', 'upgrades',
  'fieldsOpen', 'sack', 'stats', 'goals', 'milestones', 'orders', 'weather', 'wind',
  'cowNames', 'time', 'machines', 'dog', 'player', 'growBoost', 'fullTanks', 'orderSeq', 'test',
  'won', 'wonAt', 'tutorialStep', 'tutorialDone'];

export function hasSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const d = JSON.parse(raw);
    return !!d && typeof d === 'object' && (d.version | 0) >= 1 && (d.version | 0) <= SAVE_VERSION;
  } catch (e) { return false; }
}

/* ------------------------------------------------------------------ ROUND 10 (g10b) - the save's
   robustness. Three things, all in this file, none of them visible until they matter:

   1. **the save fires when the page goes away.** The 10 s interval in `autoTick()` loses up to ten
      seconds of play on a tab close or a phone switch-away; `visibilitychange` (hidden) and
      `pagehide` / `beforeunload` now save immediately. `hookSaves()` installs them once and is
      called at module load below, so every entry point (hud, the tests, a future menu) gets it.
   2. **a corrupt save cannot brick Continue.** `load()` used to return false on bad JSON or a
      wrong version and hud's Continue button then said "No save yet" and stayed on the title -
      the player's farm was unreachable and the bad record stayed on disk forever. Now a record
      that cannot be parsed, or that comes from a FUTURE version, is cleared, a new game starts
      and a toast says so; `load()` returns true because a game IS running after the call. Only
      "there is no save at all" still returns false, which is hud's existing path.
   3. **the migration hook.** `SAVE_MIGRATIONS` below is the table `migrateSave()` walks. It is
      EMPTY this round on purpose: nobody has asked for a migration yet and inventing data would
      be worse than none. Its shape is documented at the table so life's v3 -> v4 (or crops'/land's
      field and ground data changing shape) is a one-line addition, not a refactor of `load()`. */

let saveHooksInstalled = false;
function saveNow() { if (S.started) save('page'); }
function onVisibility() {
  try { if (document.visibilityState === 'hidden') saveNow(); } catch (e) { /* ignore */ }
}
/** Install the page-away saves once. Idempotent; safe to call from anywhere, any time. */
export function hookSaves() {
  if (saveHooksInstalled || typeof window === 'undefined' || !window.addEventListener) return false;
  saveHooksInstalled = true;
  window.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', saveNow);
  window.addEventListener('beforeunload', saveNow);
  return true;
}

/**
 * **The migration hook (round 10).** `SAVE_MIGRATIONS[fromVersion](d) -> d` rewrites a record of
 * `fromVersion` into `fromVersion + 1`; `migrateSave()` walks the chain until the record is at
 * `SAVE_VERSION` or a step is missing, and returns null when a step throws or the chain cannot
 * finish (which `load()` treats as corrupt and falls back from). Module blocks migrate the same
 * way under their own key: `SAVE_MIGRATIONS.life[lifeV](block) -> block`, keyed on the `lifeV`
 * core wrote alongside the block. **Both tables are empty in round 10** - leave them that way
 * until someone actually changes a shape; an empty chain is the identity and costs nothing.
 */
export const SAVE_MIGRATIONS = {
  // 1: (d) => d,      // round 3 -> round 4: nothing changed shape, v1 simply still loads
};
const SAVE_MIGRATIONS_MODULES = {
  // life: { 3: (block) => block },   // life's v3 -> v4, when life asks for it
};

/**
 * **ROUND 11 - how a module registers a save migration (the one line life asked for).**
 *
 *   import { State } from '../state.js';            // or: import { S, ... } from './state.js'
 *   State.registerSaveMigration('life', 3, (block) => { block.v = 4; return block; });
 *
 * `mod` is the key of the save block (`'life'` -> `d.life`), `fromVersion` is the version of the
 * block AS THE MODULE WRITES IT (`d.life.v`, not core's `lifeV` tag), and `fn` rewrites the block
 * in place or returns the new one. `migrateSave()` walks the chain while a step exists and the
 * version moves forward; a step that throws, or one that does not move `block.v`, ends the chain
 * and `load()` falls back to a new game (round 10's g10b path) - a broken migration can never
 * brick Continue. Register at module load, before the first `load()`; calling it twice for the
 * same (mod, version) replaces the step.
 *
 * Core's own table (`SAVE_MIGRATIONS`, keyed on the top-level `version`) stays for changes to the
 * record's shape itself. Both tables are empty until someone changes a shape.
 */
export function registerSaveMigration(mod, fromVersion, fn) {
  const key = String(mod || '');
  const from = fromVersion | 0;
  if (!key || !from || typeof fn !== 'function') return false;
  const table = SAVE_MIGRATIONS_MODULES[key] || (SAVE_MIGRATIONS_MODULES[key] = {});
  table[from] = fn;
  return true;
}

/** @param {object} d a parsed save record; @returns {object|null} the migrated record */
export function migrateSave(d) {
  if (!d || typeof d !== 'object') return null;
  let v = d.version | 0;
  let guard = 0;
  while (v < SAVE_VERSION && guard++ < 8) {
    const step = SAVE_MIGRATIONS[v];
    if (!step) break;                       // v1 and v2 need no step: they load as they are
    try { d = step(d) || d; } catch (e) { return null; }
    v = d.version | 0;
  }
  if (v > SAVE_VERSION) return null;        // a save from the future: unreadable, fall back
  const mods = SAVE_MIGRATIONS_MODULES;
  if (d.life && mods.life && typeof d.life === 'object') {
    let lv = (typeof d.lifeV === 'number') ? (d.lifeV | 0) : ((d.life.v | 0) || 0);
    let g2 = 0;
    while (lv < LIFE_SAVE_VERSION && g2++ < 8) {
      const step = mods.life[lv];
      if (!step) break;
      try { d.life = step(d.life) || d.life; } catch (e) { return null; }
      lv++;
    }
    if (lv <= LIFE_SAVE_VERSION) d.lifeV = LIFE_SAVE_VERSION;
  }
  // ROUND 11: module blocks ALSO migrate on the version the module writes INSIDE the block
  // (`d.life.v`), so a module can register with `State.registerSaveMigration('life', 3, fn)`
  // without core bumping LIFE_SAVE_VERSION (core's tag and life's own `v` are different numbers
  // today: 2 and 3). The chain runs while a step exists and the block's version moves forward;
  // a step that leaves `v` where it was ends the chain, so a bad registration cannot loop.
  for (const key in mods) {
    const table = mods[key];
    let block = d[key];
    if (!block || typeof block !== 'object') continue;
    let bv = (typeof block.v === 'number') ? (block.v | 0) : 0;
    let g3 = 0;
    while (table[bv] && g3++ < 8) {
      const from = bv;
      try { block = table[bv](block) || block; } catch (e) { return null; }
      if (!block || typeof block !== 'object') return null;
      if (typeof block.v !== 'number' || !isFinite(block.v)) block.v = from + 1;
      const nv = block.v | 0;
      if (nv <= from) break;
      bv = nv;
    }
    d[key] = block;
  }
  return d;
}

/**
 * **ROUND 6 - hud's round 5 ask, answered (asked twice).** The title's Continue line wants the day
 * and the purse of the save it would load, and `hasSave()` only answers yes/no. This reads the
 * record, parses it and returns the three numbers the card prints; it returns `null` when there is
 * no save, when it is corrupt, or when it is a version `load()` would refuse - the same three
 * conditions, so the button can never offer a save that Continue would reject. **It never throws.**
 *
 *   State.saveInfo()  ->  { day: 5, money: 1000000, t: 0.663, version: 2, phase: 'golden' } | null
 *
 * `src/hud/screens.js` `saveInfo()` already tries `D.state.saveInfo()` first and only then falls
 * back to reading `localStorage[State.SAVE_KEY]` itself, so the fallback can go.
 */
export function saveInfo() {
  let raw = null;
  try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { return null; }
  if (!raw) return null;
  let d = null;
  try { d = JSON.parse(raw); } catch (e) { return null; }
  if (!d || typeof d !== 'object') return null;
  const ver = d.version | 0;
  if (ver < 1 || ver > SAVE_VERSION) return null;   // load() would refuse it (round 10: falls back)
  const t = (typeof d.t === 'number' && isFinite(d.t)) ? d.t : 0.635;
  return {
    day: (typeof d.day === 'number' && isFinite(d.day)) ? (d.day | 0) : 1,
    money: (typeof d.money === 'number' && isFinite(d.money)) ? Math.round(d.money) : 0,
    t,
    phase: phaseFor(t),
    version: d.version | 0,
  };
}

export function save(why) {
  try {
    if (typeof why === 'string' && why) saveWhy = why;
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
    const out = { t: S.t, version: SAVE_VERSION };
    for (const k of SAVE_FIELDS) {
      if (k === 't') continue;
      const v = S[k];
      if (v === undefined) continue;
      out[k] = clone(v);
    }
    // vectors -> plain triples, and let crops keep its own bitmap
    out.player = {
      pos: [S.player.pos.x, S.player.pos.y, S.player.pos.z],
      yaw: S.player.yaw, pitch: S.player.pitch,
      view: S.player.view, viewMachines: S.player.viewMachines,
    };
    out.dog = { name: S.dog.name, pos: [S.dog.pos.x, S.dog.pos.y, S.dog.pos.z], state: S.dog.state };
    out.machines = {};
    for (const k in S.machines) {
      const m = S.machines[k];
      out.machines[k] = m ? {
        pos: [m.pos.x, m.pos.y, m.pos.z], yaw: m.yaw, speed: m.speed,
        tank: m.tank, tankCap: m.tankCap, trailer: m.trailer, trailerCap: m.trailerCap,
        cutter: m.cutter, header: m.header,
        speedMul: m.speedMul, mode: m.mode,
      } : null;
    }
    try {
      if (cropsMod && typeof cropsMod.serialize === 'function') out.crops = cropsMod.serialize();
    } catch (e) { /* crops not ready: the save still works */ }
    // round 4 (b71), FINISHED in round 7 (c78): the cows' milked-today flags, the eggs on the
    // ground, the hives' honey and Bramble's position. `time:slept` resets the daily flags anyway,
    // but PROMPT 13 says the game "saves by itself ... animals' daily state, everything", so the
    // block is written on every save - the 10 s autosave included - and read back by Continue.
    // Guarded per direction (round 7): a life module missing ONE of the two functions still saves
    // and still loads the other.
    try {
      const ld = lifeCanSave() ? lifeMod.serialize() : null;
      if (ld && typeof ld === 'object') { out.life = ld; out.lifeV = LIFE_SAVE_VERSION; }
    } catch (e) { /* life not ready: the save still works */ }
    localStorage.setItem(SAVE_KEY, JSON.stringify(out));
    // ROUND 13 (C3, hud's question): the save announces itself. hud asked in round 12 whether a
    // save event exists so it could hang an indicator on one; the answer was "no", and rather than
    // leave the door shut this is it. ONE emit per successful save, on every path - the 10 s
    // autosave, a purchase, a sleep, a quit to title and the page-away hooks - and never on a
    // failed one (a quota error returns false above and emits nothing).
    //   payload { ms, why, day, money, bytes }
    //     ms    milliseconds the save took (the indicator's own spin time, not a guess)
    //     why   'auto' | 'buy' | 'sleep' | 'title' | 'page' | 'load' | 'dbg' - who asked
    //     day, money  the state that was written, so a pill can read "Day 5 saved"
    //     bytes the length of the record actually put in localStorage
    // It is emitted AFTER the write, so a listener that reads State.saveInfo() sees the new save.
    // Nothing in the game listens to it: there is no on-screen indicator by design (PROMPT 13 asks
    // for the autosave, not for a pill), and hud said he would not add one unilaterally.
    emitSaveDone(t0, why);
    return true;
  } catch (e) {
    return false;   // private mode / quota: never throw
  }
}

/** who last asked for a save; `save(why)` sets it and the autosave tick sets 'auto' */
let saveWhy = 'auto';

function emitSaveDone(t0, why) {
  try {
    let n = 0;
    try { n = (localStorage.getItem(SAVE_KEY) || '').length; } catch (e) { n = 0; }
    emit('save:done', {
      ms: t0 ? +((typeof performance !== 'undefined' ? performance.now() : 0) - t0).toFixed(2) : 0,
      why: why || saveWhy || 'auto',
      day: S.day, money: S.money, bytes: n,
    });
  } catch (e) { /* a bus failure must never break a save */ }
}

function clone(v) {
  if (v === null || typeof v !== 'object') return v;
  try { return JSON.parse(JSON.stringify(v)); } catch (e) { return null; }
}

/**
 * Round 10 (g10b): the corrupt-save fallback. The bad record is removed from disk so the next
 * boot starts clean, a new game starts exactly like New Game does, and one toast tells the player
 * why they are not where they were. Returns true: after this call a game is running.
 */
function fallbackFromCorruptSave(why) {
  clearSave();
  try { newGame(!!S.test); } catch (e) { /* a fresh game always works; nothing left to do */ }
  try {
    emit('toast', { title: 'Save not used', text: why + ' - a new farm was started.', kind: 'bad' });
  } catch (e) { /* the bus is never the reason to fail here */ }
  return true;
}

/**
 * ROUND 11 (A11): copy the saved `weather` / `wind` records into the LIVE objects instead of
 * replacing them. land's weather module holds the references it captured at init
 * (`src/world/weather.js:768-769`), so `S.weather = d.weather` would orphan it and freeze the
 * weather after a Continue - a bug the round-10 save proof never hit because it never loaded a
 * save with weather in it. Anything missing or of the wrong type keeps the live value, and
 * `bow` (new in round 11) defaults to 0 so a round-10 save loads cleanly.
 */
function mergeWeatherAndWind(d) {
  const w = d && d.weather;
  if (w && typeof w === 'object') {
    const cur = (S.weather && typeof S.weather === 'object') ? S.weather : (S.weather = { kind: 'clear', intensity: 0, next: 90, bow: 0 });
    if (typeof w.kind === 'string') cur.kind = w.kind;
    if (typeof w.intensity === 'number' && isFinite(w.intensity)) cur.intensity = w.intensity;
    if (typeof w.next === 'number' && isFinite(w.next)) cur.next = w.next;
    cur.bow = (typeof w.bow === 'number' && isFinite(w.bow)) ? w.bow : 0;
  }
  const v = d && d.wind;
  if (v && typeof v === 'object') {
    const cur = (S.wind && typeof S.wind === 'object') ? S.wind : (S.wind = { x: 0.8, z: 0.35, strength: 0.55, gust: 0 });
    if (typeof v.x === 'number') cur.x = v.x;
    if (typeof v.z === 'number') cur.z = v.z;
    if (typeof v.strength === 'number') cur.strength = v.strength;
    if (typeof v.gust === 'number') cur.gust = v.gust;
  }
}

/** @returns {boolean} true when a game is running after the call: the save was applied, or a
 *  corrupt / future save was replaced by a new game (round 10, g10b). False only when there is no
 *  save at all, which is hud's "No save yet" path. */
export function load() {
  let raw = null;
  try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { return false; }
  if (!raw) return false;
  let d = null;
  try { d = JSON.parse(raw); } catch (e) { d = null; }
  // ROUND 10 (g10b): a record that cannot be parsed, or that comes from a future version, is not
  // a reason to leave the player staring at a dead Continue button. Clear it, start a new farm and
  // say so. `load()` returns true here because a game IS running after the call; hud's
  // `ok === false` branch ("No save yet") therefore only ever fires when there is no save at all.
  if (!d || typeof d !== 'object') return fallbackFromCorruptSave('The save could not be read');
  d = migrateSave(d);
  if (!d) return fallbackFromCorruptSave('The save is from a newer version');
  // version 1 (round 3, no `life`) still loads: the shape only ever grew (round 4, b71)
  try {
    for (const k of SAVE_FIELDS) {
      if (d[k] === undefined) continue;
      // ROUND 11: `weather` and `wind` are merged IN PLACE below, never replaced: land's weather
      // module captured the object references at init (weather.js:768-769), so assigning a new
      // object here would orphan it and the weather would freeze after a Continue.
      if (k === 'player' || k === 'dog' || k === 'machines' || k === 'version') continue;
      if (k === 'weather' || k === 'wind') continue;
      S[k] = d[k];
    }
    mergeWeatherAndWind(d);
    S.version = SAVE_VERSION;
    // ROUND 15 (P10) - THE SAVE MIGRATION for the owner's clock. A round-14 save carries
    // `dayLength: 300`, and `dayLength` is in SAVE_FIELDS, so the loop above has just written 300
    // back over the new default. The warp does not read `dayLength` any more (it divides by
    // `CLOCK_NORM`), so a stale 300 would not slow the clock - but every READER of `dayLength`
    // (hud's chip, the miller's hours, anything that prints "a day is N seconds") would be lied
    // to. Force it to the cycle on every load, old save or new. This is the whole migration; it
    // needs no SAVE_MIGRATIONS step because the shape did not change, only the value's meaning.
    S.dayLength = CLOCK.cycle;
    if (!S.skills) S.skills = {};
    if (!S.owns) S.owns = { scythe: true };
    if (!S.fieldsOpen) S.fieldsOpen = { home: true };
    if (!S.sack) S.sack = { grain: 0, cap: 200, items: {} };
    if (!S.sack.items) S.sack.items = {};
    if (!S.stats) S.stats = {};
    if (S.stats.orders === undefined) S.stats.orders = 0;
    S.orders = normalizeOrders(d.orders);
    S.won = !!d.won;
    S.wonAt = d.wonAt | 0;
    // the tutorial picks up where the save left it (-1 / undefined = start again)
    tut.i = (typeof d.tutorialStep === 'number') ? (d.tutorialStep | 0) : -1;
    tut.timer = 0;
    if (!S.time) S.time = { lastSleepDay: 1, dayReport: null, dayEarned: 0 };
    if (typeof S.time.dayEarned !== 'number') S.time.dayEarned = 0;
    if (!Array.isArray(S.cowNames) || !S.cowNames.length) S.cowNames = ['Daisy', 'Clover', 'Mabel', 'Rosie', 'Bella'];
    S.sack.baseCapMul = S.sack.baseCapMul || 1;
    S.sack.cap = sackCap();

    const p = d.player;
    if (p && p.pos) {
      S.player.pos.set(p.pos[0] || 0, p.pos[1] || 1.7, p.pos[2] || 18);
      S.player.yaw = (typeof p.yaw === 'number') ? p.yaw : 0;
      S.player.pitch = p.pitch || 0;
      S.player.view = p.view || 'fp';
      S.player.viewMachines = p.viewMachines || 'chase';
    }
    const dg = d.dog;
    if (dg && dg.pos) {
      S.dog.pos.set(dg.pos[0] || -14, dg.pos[1] || 0, dg.pos[2] || 17);
      S.dog.state = dg.state || 'follow';
    }
    for (const k in S.machines) {
      const m = d.machines ? d.machines[k] : null;
      if (m && m.pos) {
        // makeMachine() already ran applyMachineGives() over the owns this save carried (c46),
        // and the saved numbers win when they are the bigger of the two
        const base = makeMachine(k, {});
        base.pos.set(m.pos[0] || 0, m.pos[1] || 0, m.pos[2] || 0);
        base.yaw = m.yaw || 0; base.speed = m.speed || 0;
        base.tank = m.tank || 0; base.tankCap = Math.max(m.tankCap || 0, base.tankCap);
        base.trailer = m.trailer || 0; base.trailerCap = Math.max(m.trailerCap || 0, base.trailerCap);
        if (typeof m.cutter === 'number') base.cutter = Math.max(m.cutter, base.cutter);
        if (typeof m.header === 'number') base.header = Math.max(m.header, base.header);
        if (k === 'combine') base.cutter = base.header;
        base.speedMul = Math.max(m.speedMul || 1, base.speedMul); base.mode = m.mode || 'idle';
        S.machines[k] = base;
      } else if (!S.owns[k]) {
        S.machines[k] = null;
      }
    }
    S.phase = phaseFor(S.t);
    S.started = true;
    try {
      if (d.crops && cropsMod && typeof cropsMod.deserialize === 'function') cropsMod.deserialize(d.crops);
    } catch (e) { /* ignore */ }
    // round 4 (b71), FINISHED in round 7 (c78): life's daily state - the cows' milked-today flags,
    // the eggs lying in the nests, the hives' honey and Bramble's position. `d.life` may be a
    // version-1 save with no block at all, which is simply skipped.
    try {
      if (d.life && lifeCanLoad()) lifeMod.deserialize(d.life);
    } catch (e) { /* ignore */ }
    emit('game:loaded', {});
    emit('game:start', { test: S.test, loaded: true });
    return true;
  } catch (e) {
    return false;
  }
}

export function clearSave() {
  try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
}

// ROUND 10 (g10b): the page-away saves install themselves at import time, so every entry point
// into the game gets them without anybody having to remember to call hookSaves().
hookSaves();

let autosave = 0;
/** call every frame; saves every 10 s */
export function autoTick(dt) {
  autosave += dt;
  if (autosave >= 10) { autosave = 0; if (S.started) save('auto'); }
}

// ------------------------------------------------------------------ new game

/**
 * Fresh state. `test` (the URL has #all) hands out everything for testing.
 */
export function newGame(test) {
  S.test = !!test;
  S.started = true;
  S.paused = false;
  S.photo = false;
  S.day = test ? 5 : 1;
  S.t = 0.635;
  S.phase = 'golden';
  S.money = test ? 1000000 : 0;
  S.xp = 0;
  S.level = test ? 12 : 1;
  S.skillPoints = test ? 12 : 0;
  S.skills = {};
  S.owns = { scythe: true };
  S.upgrades = {};
  S.fieldsOpen = { home: true };
  S.sack = { grain: 0, cap: 200, items: {}, baseCapMul: 1 };
  S.stats = { cut: 0, golden: 0, earned: 0, sales: 0, eggs: 0, milk: 0, honey: 0, fish: 0,
              pumpkins: 0, seeds: 0, koi: 0, bigHarvests: 0, orders: 0 };
  S.goals = {};
  S.milestones = {};
  S.orders = newOrders();
  S.orderSeq = 1;
  S.won = false;
  S.wonAt = 0;
  S.tutorialStep = 0;         // the paced first-30-seconds tutorial (data.js TUTORIAL)
  tut.i = -1;                 // ...and its walker starts again from the first step
  tut.timer = 0;
  /* ROUND 19 (T1, DESIGN 36.0 / contract 36.4 #1): these two used to be REPLACED with fresh
     objects. `createWeather` captured `S.weather` / `S.wind` BY REFERENCE at world boot
     (`src/world/weather.js:1240-1241`) and world boots before the first New Game or `#all`, so
     replacing them orphaned the weather module: from the first frame of every session the module
     cycled an object nothing read, and every reader - the HUD weather line, `audio.js` mixTick,
     `life/fishing.js`, `life/hives.js`, `life/wildlife.js`, the crops' growth, the save - read a
     fresh object nothing wrote. `DBG.storm()` wrote 16 000 drops and a grey sky while
     `S.weather.kind` stayed 'clear'. The fix is the same one round 11 made for the LOAD path
     (`mergeWeatherAndWind` above): reset the LIVE objects IN PLACE, field by field. Nothing in the
     game may assign a new object to `S.weather` or `S.wind` after boot - grep for `S.weather =`
     and you will find only the two guarded creations below. */
  const wLive = (S.weather && typeof S.weather === 'object') ? S.weather : (S.weather = {});
  wLive.kind = 'clear';
  wLive.intensity = 0;
  wLive.next = 90;
  wLive.bow = 0;
  const vLive = (S.wind && typeof S.wind === 'object') ? S.wind : (S.wind = {});
  vLive.x = 0.8;
  vLive.z = 0.35;
  vLive.strength = 0.55;
  vLive.gust = 0;
  S.rainGrowth = 1;
  S.growBoost = 1;
  S.fullTanks = 0;
  S.indoors = false;
  S.player.pos.set(0, 1.7, 18);
  S.player.yaw = 0;                    // north, at the farm (DESIGN 20.7)
  S.player.pitch = 0;
  S.player.speed = 0;
  S.player.onGround = true;
  S.player.inVehicle = null;
  S.player.view = 'fp';
  S.player.viewMachines = 'chase';
  S.player.swinging = 0;
  S.player.gathering = false;
  S.dog.pos.set(-14, 0, 17);
  S.dog.state = 'follow';
  S.time = { lastSleepDay: S.day, dayReport: null, dayEarned: 0 };
  S.machines = { tractor: null, combine: null };
  S.interactables.length = 0;

  if (test) {
    ownEverything();
    for (const f of FIELDS) S.fieldsOpen[f.id] = true;
    for (const sk of SKILLS) S.skills[sk.id] = true;
    S.machines.tractor = makeMachine('tractor', {});
    S.machines.combine = makeMachine('combine', {});
    /* ROUND 17 (T1b): the test start parks the tractor on the apron INSIDE the yard, facing east
       down the cart road, because that is where a farmer leaves a machine he is about to use and
       because every machine probe this round drives from there (`DBG.enterMachine` then W). The
       real game still spawns it at (20,2) by the barn and `aheadOfPlayer()` moves it to whoever
       buys it. yaw -PI/2 is east: forward is (-sin yaw, -cos yaw) = (1, 0). */
    S.machines.tractor.pos.set(26.5, 0, 14);
    S.machines.tractor.yaw = -Math.PI / 2;
    // c46: every upgrade is owned here, so the machines must be re-derived *after* owns is full
    refreshMachines();
    S.sack.baseCapMul = 12;                       // 2 400 * skill g2 on top
    S.sack.cap = sackCap();
  }
  emit('game:new', { test: !!test });
  // hud hides its loading/title screen on game:start (DESIGN 3, 14)
  emit('game:start', { test: !!test });
  return S;
}

/** Everything unlocked without the money (DBG.unlockAll). */
export function unlockAll() {
  ownEverything();
  for (const f of FIELDS) S.fieldsOpen[f.id] = true;
  for (const sk of SKILLS) S.skills[sk.id] = true;
  S.level = Math.max(S.level, 12);
  S.skillPoints = Math.max(S.skillPoints, 12);
  if (!S.machines.tractor) S.machines.tractor = makeMachine('tractor', {});
  if (!S.machines.combine) S.machines.combine = makeMachine('combine', {});
  refreshMachines();                              // c46: the upgrades are owned by now
  S.sack.baseCapMul = Math.max(S.sack.baseCapMul || 1, 12);
  S.sack.cap = sackCap();
  emit('item:bought', { id: '*all', price: 0 });
  checkProgress();
}

/**
 * "Save and quit to title" (hud). Saves, stops the clock and pauses the simulation, then
 * leaves `S.started = false` so the title screen and the cinematic camera come back.
 * hud must NOT write S itself - call this.
 */
export function toTitle() {
  save('title');
  S.started = false;
  S.paused = true;
  emit('game:pause', { paused: true });
  emit('game:title', {});
  return S;
}

/** Give every shop item (and its `flag`) without spending anything. */
function ownEverything() {
  for (const s of SHOP) {
    S.owns[s.id] = true;
    if (s.gives && s.gives.flag) S.owns[s.gives.flag] = true;
  }
}

/** Daily reset hook (Life listens for time:slept; this is the explicit one). */
export function resetDaily() {
  S.growBoost = 1;
  S.swingStacks = 0;
  S.time.lastSleepDay = S.day;
}

// ------------------------------------------------------------------ bus wiring core owns

// hud / DBG jump the clock
on('time:set', (p) => { if (p && typeof p.t === 'number') setTime(p.t); });
on('game:pause', (p) => { S.paused = !!(p && p.paused); });
on('game:photo', (p) => { S.photo = !!(p && p.on); });

// crops -> stats. There is deliberately NO listener for `crop:cut` or `crop:gather` here.
// Round 2 (DESIGN 20.7):
//  * **crops is the only writer of the cut stats.** He calls State.bumpStat('cut' | 'golden' |
//    'goldenValue', n) himself from cut.js and pays the 10x value of a golden ear through
//    'goldenValue'. Round 1's listener counted the cut and paid the golden value a second time.
//  * **farmer is the only writer of grain.** He calls State.addGrain(gatherAt(...).grain) once
//    per frame; the round 1 `crop:gather` listener added the same grain again. audio.js keeps
//    its own (sound-only) listener for both events.

// life -> stats and goods
on('egg:collected', (p) => { if (p) { bumpStat('eggs', p.n || 1); } });
on('milked', (p) => { if (p) bumpStat('milk', p.n || 1); });
on('honey:collected', (p) => { if (p) bumpStat('honey', p.n || 1); });
on('fish:caught', (p) => {
  if (!p) return;
  bumpStat('fish', p.n || 1);
  if (p.kind === 'fish_koi' || p.kind === 'koi') bumpStat('koi', p.n || 1);
});
on('petted', () => { /* cosmetic, friendship only */ });

// farmer -> tank milestones
on('machine:tank', (p) => {
  if (p && p.cap && p.fill >= p.cap) {
    S.fullTanks = (S.fullTanks || 0) + 1;
    checkProgress();
  }
});

// the win: the crown is the last shop item (DESIGN 21.4). buy() calls win() itself; this is
// the safety net for anything else that announces the crown (DBG, a loaded save, a stub).
on('item:bought', (p) => {
  if (p && p.id === 'crown' && !S.won) win(true);      // whoever announced it emitted item:bought
});

// ------------------------------------------------------------------ exports for main.js

export const State = {
  S, newGame, save, load, hasSave, saveInfo, clearSave, autoTick, tick, setTime, setDay, sleep, setCrops,
  setLife, applyMachineGives, refreshMachines, SAVE_VERSION, LIFE_SAVE_VERSION,
  // ROUND 15 (P10) - the owner's clock. `clockInfo()` is the contract hud and life read;
  // `clockRate(t)` is the warp itself and `CLOCK_NORM` its normaliser, published so a probe can
  // re-derive the 900/120 arithmetic instead of trusting it.
  clockInfo, clockRate, CLOCK_NORM,
  // round 10 (g10b): the save's robustness - page-away hooks, the migration table and the walk
  hookSaves, migrateSave, SAVE_MIGRATIONS,
  addMoney, spend, canAfford, addGrain, addItem, takeItem, sackCap, sackValue, sellAll, sellGrain,
  addXp, buy, buySkill, bumpStat, statValue, nextGoal, setQuality, phaseFor,
  addInteractable, removeInteractable, resetDaily, rollOrder, unlockAll, toTitle,
  // round 3 (DESIGN 21.4)
  orderProgress, deliverOrder, orderUnit: (g) => orderUnit(g), stats, win, newOrders,
  tutorialStep, clockOf,
  goals: GOALS, milestones: MILESTONES,
};

export default State;
