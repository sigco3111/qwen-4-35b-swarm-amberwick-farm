// ---------------------------------------------------------------------------
// places.js - the numbers from DESIGN.md sections 1.2 / 1.3 / 1.5 in one place,
// plus the little geometry helpers every animal system needs.
// Owner: life.  Nobody else imports this.
// ---------------------------------------------------------------------------

export const P = {
  yard: { x0: -30, z0: -26, x1: 30, z1: 26 },
  chickenYard: { x0: -30, z0: 8, x1: 10, z1: 26 },
  coop: { x: -25, z: 18, w: 6, d: 5 },
  coopHome: { x: -25, z: 21.4 },          // the run just outside the coop door
  doghouse: { x: -14, z: 17 },
  farmhouse: { x: -18, z: -12 },
  farmDoor: { x: -18, z: -6.4 },           // the door faces south (+z)
  barn: { x: 14, z: -11 },
  barnRoof: { x: 14, y: 6.1, z: -11 },     // where the cat sleeps (tuned against land's barn)
  shop: { x: 21, z: 9 },
  /**
   * Round 7 (b123): the cat's spot.  `World.catSpot` puts it on the BARN RIDGE
   * at (14, 6.45, -14) and every close-up I have taken in three rounds ends up
   * inside the roof (rounds 4, 5 and 6 all say so).  PROMPT 7 asks for "a cat
   * asleep somewhere" the player will actually FIND, so life now uses the shop
   * stall's sunlit awning instead: land builds it at `props.js` line 214,
   * `boxR(21 - 1.93 + i*0.55, y0 + 2.72, 8.8, ..., rx -0.22)`, i.e. a 3.4 m
   * striped canopy over the counter at y about 2.72 and z 7.1 to 10.5.  The cat
   * lies on the middle of it at (21.6, 2.80, 8.5) facing south, where the yard,
   * the trailer and the lane all look straight at him.
   */
  shopAwning: { x: 21.6, y: 2.80, z: 8.5 },
  trailer: { x: 3, z: 5 },
  well: { x: -7, z: 9 },
  /** DESIGN 20.1: the pasture moved out of the Home Wheat field to the
   *  south-west, on the way to the pond.  x -36..0, z 62..96 (36 x 34 m). */
  pasture: { x0: -36, z0: 62, x1: 0, z1: 96 },
  pastureGate: { x: -18, z: 62 },              // the gate, facing north
  trough: { x: -30, z: 78 },                   // water trough
  shadeOak: { x: -8, z: 90 },                  // the shade tree
  pond: { x: -70, z: 120, r: 26, y: -0.3 },   // fallback water level until land exports World.waterY
  jetty: { x: -72, z: 112 },
  paddock: { x0: -56, z0: -60, x1: -32, z1: -44, cx: -44, cz: -52 },
  /** round 5: was x -58..-42, z 42..68, which put seven sheep standing in
   *  land's Stone Pumpkins field (x -100..-50, z 6..52).  Moved east of it and
   *  north of the pasture fence. */
  sheepSlope: { x0: -48, z0: 40, x1: -34, z1: 60 },
  /**
   * The hive stand.  DESIGN says (100,-6) but that is INSIDE the Sunflower
   * Rise field (x 96..142, z -34..16) where the sunflowers are 3 m tall, so
   * the hives were invisible and unreachable.  They stand 4 m off the west
   * edge instead - still "by the sunflowers", still on the way to nowhere in
   * particular.  One line to move back if crops clears (100,-6) instead.
   */
  hives: { x: 92, z: -6 },
  scarecrow: { x: 8, z: 40 },
  valleyR: 158,
};

/** the 5 straw nests, in the coop run where the player can reach them */
export const NESTS = [
  { x: -27.2, z: 20.8 }, { x: -25.9, z: 21.9 }, { x: -24.4, z: 20.6 },
  { x: -23.1, z: 21.7 }, { x: -26.4, z: 22.6 },
];

/**
 * Fallback solids: the building footprints from DESIGN 1.2.  land's
 * World.collide is the real thing, but life must never leave a hen standing
 * inside the farmhouse when land has not built it (or when the two disagree),
 * so every animal is also pushed out of these by hand.  Cheap: 13 boxes.
 */
export const SOLIDS = [
  { x0: -24.4, z0: -16.9, x1: -11.6, z1: -7.1 },   // farmhouse
  { x0: 5.6, z0: -17.4, x1: 22.4, z1: -4.6 },      // barn
  { x0: -30.9, z0: 2.6, x1: -23.1, z1: 9.4 },      // tool shed
  { x0: 0.2, z0: 3.4, x1: 5.8, z1: 6.6 },          // farm trailer
  { x0: 18.2, z0: 6.6, x1: 23.8, z1: 11.4 },       // shop stall
  { x0: -8.4, z0: 7.6, x1: -5.6, z1: 10.4 },       // well
  { x0: -28.4, z0: 15.1, x1: -21.6, z1: 20.9 },    // chicken coop
  { x0: -15, z0: 16, x1: -13, z1: 18 },            // doghouse
  { x0: 22.4, z0: -3.6, x1: 25.6, z1: -0.4 },      // hay bale
  { x0: 25.4, z0: 2.4, x1: 28.6, z1: 5.6 },        // hay bale
  { x0: -31.6, z0: -7.6, x1: -28.4, z1: -4.4 },    // hay bale
  { x0: 6.4, z0: 38.4, x1: 9.6, z1: 41.6 },        // scarecrow post
];

export function inRect(r, x, z) { return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1; }

/**
 * The pasture fence is solid for the cows (DESIGN 20.1).  land's fence is in
 * World.debugSolids, but life must not depend on it: this is the same
 * rectangle with a margin, so a cow can never end up outside the rails even
 * when a push, a dodge or a bad target would have taken her through.
 */
export function clampToRect(a, r, m) {
  if (a.x < r.x0 + m) a.x = r.x0 + m; else if (a.x > r.x1 - m) a.x = r.x1 - m;
  if (a.z < r.z0 + m) a.z = r.z0 + m; else if (a.z > r.z1 - m) a.z = r.z1 - m;
}

/** is (x, z) inside the pasture, with a margin? */
export function inPasture(x, z, m) {
  const r = P.pasture;
  return x >= r.x0 + m && x <= r.x1 - m && z >= r.z0 + m && z <= r.z1 - m;
}

export function clampRect(r, a) {
  if (a.x < r.x0) a.x = r.x0; else if (a.x > r.x1) a.x = r.x1;
  if (a.z < r.z0) a.z = r.z0; else if (a.z > r.z1) a.z = r.z1;
}

/** push a point (with radius rad) out of every solid; skip = index to ignore */
export function pushOutOfSolids(a, rad, skip) {
  for (let i = 0; i < SOLIDS.length; i++) {
    if (i === skip) continue;
    const s = SOLIDS[i];
    const x0 = s.x0 - rad, x1 = s.x1 + rad, z0 = s.z0 - rad, z1 = s.z1 + rad;
    if (a.x <= x0 || a.x >= x1 || a.z <= z0 || a.z >= z1) continue;
    // leave through the nearest side
    const dl = a.x - x0, dr = x1 - a.x, du = a.z - z0, dd = z1 - a.z;
    let m = dl; let dir = 0;
    if (dr < m) { m = dr; dir = 1; }
    if (du < m) { m = du; dir = 2; }
    if (dd < m) { m = dd; dir = 3; }
    if (dir === 0) a.x = x0; else if (dir === 1) a.x = x1;
    else if (dir === 2) a.z = z0; else a.z = z1;
  }
}

/** keep a point inside the valley and out of the buildings */
export function keepInWorld(a, rad) {
  const r2 = a.x * a.x + a.z * a.z;
  const R = P.valleyR;
  if (r2 > R * R) { const s = R / Math.sqrt(r2); a.x *= s; a.z *= s; }
  pushOutOfSolids(a, rad);
}

export function dist2(ax, az, bx, bz) { const dx = ax - bx, dz = az - bz; return dx * dx + dz * dz; }

/**
 * ROUND 15 (P10, the owner's clock). core landed a 900 s day and a 120 s night
 * (DESIGN 34.3 #1): the day band is t 0.20-0.80 and runs at rate 1, the night
 * band t 0.80-1.00-0.20 runs at rate 5, so a whole cycle is 1020 s and the
 * night is two minutes of it.
 *
 * Every schedule in this module is keyed to `t`, never to `S.dayLength` or to a
 * seconds-since-dawn counter: `t` is the one number both clocks agree on, and
 * `State.clockInfo()` publishes the seconds. Round 14's `isNight` used 0.22 /
 * 0.80, which on the NEW clock left the animals in the dark for the 30 s the
 * sun takes to climb from 0.20 to 0.22 - and, worse, gave the hens no warning
 * at all before a two-minute night started. The thresholds are now the day
 * band's own edges, and `duskLead` buys the walk home time.
 */
export const DAY_T0 = 0.20;          // sunrise  (core's day band, low edge)
export const DAY_T1 = 0.80;          // sunset   (core's day band, high edge)
/** the last slice of the day the animals use to get home: 0.075 of t = 112 s */
export const DUSK_LEAD = 0.075;
/** the first slice of the morning they are still in bed: 0.006 of t = 9 s, so
    the flock trickles out of the run instead of teleporting into the yard */
export const DAWN_LAG = 0.006;

/** true while the sun is down - the roost window, exactly core's night band */
export function isNight(t) { return t < DAY_T0 || t > DAY_T1; }

/**
 * true from DUSK_LEAD before sunset until sunrise: the window in which an
 * animal that walks home (the hens, the dog) is already on its way. On the
 * owner's clock that is 112 s of walking before a 120 s night, so a hen 30 m
 * from the coop at 1.6 m/s is in bed with time to settle.
 */
export function isDusk(t) {
  return t > DAY_T1 - DUSK_LEAD || t < DAY_T0;
}

/** true for the first DAWN_LAG of the day: still in bed, the sun is up */
export function isDawn(t) { return t >= DAY_T0 && t < DAY_T0 + DAWN_LAG; }

/** 0 at night, 1 in full daylight - drives wildlife activity */
export function daylight(t) {
  if (t < DAY_T0 - 0.02 || t > DAY_T1 + 0.04) return 0;
  if (t < DAY_T0 + 0.10) return (t - (DAY_T0 - 0.02)) / 0.12;
  if (t > DAY_T1 - 0.08) return ((DAY_T1 + 0.04) - t) / 0.12;
  return 1;
}

/** true when the sun is up enough for butterflies, birds and pollen */
export function isDay(t) { return t > DAY_T0 + 0.04 && t < DAY_T1 - 0.02; }
