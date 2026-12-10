// index.js - owner: land
// The world module's public face (DESIGN 4.1). Everything lives in worldcore.js; this file only
// plugs core's state and bus in and re-exports the pure functions everyone else depends on.
import { S } from '../state.js';
import { on, emit } from '../bus.js';
import { Audio } from '../audio.js';
import { groundAt } from './height.js';
import { createWorldCore } from './worldcore.js';
import * as Solids from './solids.js';

const core = createWorldCore();

export const World = {
  /* ---- the world's shape: pure, valid before init() */
  groundAt,
  collide(pos, radius) { return Solids.collide(pos, radius); },
  /** round 5: accepts BOTH forms - `isIndoor(pos)` (unchanged, farmer/life/audio) and
   *  `isIndoor(x, y, z)` (core's indoor rain muffling asked for this). Same answer either way. */
  isIndoor(a, b, c) { return core.isIndoor(a, b, c); },
  debugSolids: Solids.debugSolids,
  /** round 5 (DESIGN 23.6 #2): the live light rig. core reads it once a second, never writes it. */
  get lightRig() { return core.lightRig; },
  /** round 5: unit vector towards the sun, `out` a reusable {x,y,z}. crops asked for this in
   *  round 4 for his back-light rim (API.md, "the back-light needs the sun direction"). */
  sunDirection(t, out) { return core.sunDirection(t, out); },
  /* ---- round 2: the minimap feed hud asked for (API.md) */
  debugLanes: core.debugLanes,
  debugFields: core.debugFields,

  /* ---- points of interest */
  spawn: core.spawn,
  sellPoint: core.sellPoint,
  sleepPoint: core.sleepPoint,
  shopPoint: core.shopPoint,
  fishPoint: core.fishPoint,
  waterY: core.waterY,
  catSpot: core.catSpot,
  /* ROUND 10 (DESIGN 28.5, hud's round-9 request): the jetty's two ends {ax,az,bx,bz} and the
     pond's circle {x,z,r}. Reused objects - poll them, do not copy them into a new object. */
  get jetty() { return core.jetty; },
  get pond() { return core.pond; },
  /** round 2: the bell on the north-west ridge and the new cow pasture rectangle */
  get bellPoint() { return core.bellPoint; },
  get pasture() { return core.pasture; },
  /** round 4 (b60, DESIGN 22.6.3): the combine's unload pad and the bell swing */
  get barnPoint() { return core.barnPoint; },
  ringBell() { return core.ringBell(); },

  /* ---- lifecycle. audio is handed to the weather so it can call Audio.setRain / play('thunder') */
  init(scene, renderer, camera) { return core.init(scene, renderer, camera, S, on, emit, Audio); },
  update(dt, elapsed) { return core.update(dt, elapsed); },
  setQuality(q) { return core.setQuality(q); },
  setWeather(kind, intensity) { return core.setWeather(kind, intensity); },
  debugSun(hex, intensity) { return core.debugSun(hex, intensity); },
  debugFog(near, far, hex) { return core.debugFog(near, far, hex); },
  setTrailerFill(v) { return core.setTrailerFill(v); },
  stats() { return core.stats(); },
  /* ROUND 12 (W5): the cloud ablation hook and the cumulus screen probe. `World.cloudUni.uDbg` is
     0 (the real ramp) / 1 (uTop) / 2 (uSide) / 3 (uCool); `World.cloudProbe()` answers
     [{x,y,w,h,d,n}] in CSS pixels, one per cumulus, nearest the frame centre first. */
  get cloudUni() { return core.cloudUni; },
  cloudProbe() { return core.cloudProbe(); },
  /* ROUND 15 (P1): the rain material's uniform bag, so the round's numbers can be read instead of
     guessed: `World.rainUni.uLenPx.value` / `.uWidePx.value` / `.uOpacity.value` / `.uF.value`. */
  get rainUni() { return core.rainUni; },
  /* ROUND 15 (P1): the slant the rain SHOULD show, degrees from the vertical, so `blobProbe`'s
     `slantDeg` can be checked against the wind instead of against a guess. */
  get rainSlantDeg() { return core.rainSlantDeg; },
  /* ROUND 17: the weather module itself, so `DBG.storm()` (core/main.js) and the orchestrator's
     probes can start a shower, a storm or a lightning bolt without waiting for the cycle. Read-only
     from outside: nothing here writes S.weather, weather.js still owns it. Additive - API.md r17. */
  get weather() { return core.weather; },
  /* ROUND 13 (F7): `World.ablate(1..5)` hides mist / splash / rain / cumulus / cirrus PERSISTENTLY
     (update() honours the override), 0 restores. Needed because update() rewrites every one of those
     visibilities every frame, so a console `visible = false` never sticks. */
  ablate(code) { return core.ablate(code); },
  /* ROUND 16 (T4): force a lightning bolt now, for the proof png */
  forceBolt() { return core.forceBolt(); },
  /* ROUND 14 (core's C1): `World.only(pattern, on)` - a PERSISTENT named-mesh ablation. core's
     `DBG.only` should pass straight through to this; until it does, this is the instrument.
     `World.only('yardStraw', true)` hides every scene child whose name contains "yardStraw" and
     keeps it hidden across frames; `World.only(null)` clears the set. */
  only(pattern, on) { return core.only(pattern, on); },
  /* ROUND 15 (DESIGN 34.3 #2): `World.blobProbe(pattern, x, y, w, h, unitPx)` - core's contract for
     `DBG.blobProbe`, implemented here until core wires his. Hides every mesh whose name contains
     `pattern`, diffs two rendered frames inside the box and measures the blobs the pattern added:
     { added, cover, blobs, maxBlobPx, p95BlobPx, maxStrokePx, maxSpanPx, slantDeg, minCluster, top }.
     `maxBlobPx` is a blob's THICKNESS (the short side of its equivalent rectangle), because the row
     it serves is "no soft disc wider than 8 px". `unitPx` (optional) divides `minCluster` into
     `minClusterUnits`, which is how the yard's "minCluster >= 5 blades" is counted. */
  blobProbe(pattern, x, y, w, h, unitPx) { return core.blobProbe(pattern, x, y, w, h, unitPx); },
  get ready() { return core.ready; },
  get quality() { return core.quality; },
};

export default World;