// worldcore.js - owner: land
// All of the world's logic, but WITHOUT importing core's state or bus: init() is handed S, on and
// emit. index.js is the thin wrapper that plugs core's real modules in (and this file is what the
// scratch harness drives, so the world can be looked at before core has finished its files).
import * as THREE from 'three';
import { groundAt, POND, JETTY } from './height.js';
import { createTerrain } from './terrain.js';
import { createSky } from './sky.js';
import { createLights } from './light.js';
import { createWeather } from './weather.js';
import { createDecals, setDecalEnv } from './decals.js';
import { createBuildings } from './buildings.js';
import { createProps, createSmoke, createFireworks } from './props.js';
import { makeGlows } from './vox.js';
import { debugLanes, debugFields } from './decals.js';
import { createNature, createDressing } from './nature.js';
import { createWater } from './water.js';
import { createMills } from './mills.js';
import { MAT } from './vox.js';
import * as Solids from './solids.js';
import { daylight, nightness, sunDirection } from './suntime.js';

const _glassDay = new THREE.Color('#33465c');
/* ROUND 5 (P0-5, DESIGN 23.2 row 9): "no material in the scene may have a base colour darker than
   #1a1a1a". #111a2c has r = 0x11 = 17, which is under 0x1a = 26 - the only literal violation in
   src/world. This is the night window glass, so it also has to stay clearly darker than the lit
   pane; #1b2438 is 27,36,56 and reads as unlit glass at night without breaking the rule. */
const _glassNight = new THREE.Color('#2c3550');
const _glow = new THREE.Color('#ffd27a');
const _lampOn = new THREE.Color('#ffcf8a');
const _c = new THREE.Color();
// reused every frame: the lighting env object must not allocate.
// `post` says whether the frame is being drawn through the composer (true) or straight to the
// canvas (false); light.js needs it because three.js runs the fog AFTER tone mapping and the colour
// space conversion, so the space fog.color lives in depends on which path is live.
const lightEnv = { sky: null, flash: 0, wet: 0, post: true, exposure: 1.1 };
// round 4 (b60): the combine's unload pad, 4 m south of the barn doors (the doors face +Z at
// z = -5, the barn is 16 x 12 m at (14, -11)). Reused object, never reallocated.
const BARN_POINT = { x: 14, z: -1 };
/* ROUND 10 (DESIGN 28.5, hud's round-9 request): the jetty's ends and the pond's circle as REUSED
   objects, so hud's minimap can poll them every frame without allocating. `r` is measured, not
   POND.r: the basin's rim is at 30 m and the bed crosses waterY at 18.9 m from the centre, so the
   drawn circle is the water hud's minimap will actually show. */
const JETTY_POINT = { ax: JETTY.ax, az: JETTY.az, bx: JETTY.bx, bz: JETTY.bz };
const POND_POINT = { x: POND.x, z: POND.z, r: 19 };
// reused every frame: what nature.js needs (daylight, the sun direction, its intensity)
const natureEnv = { day: 1, wet: 0, sunDir: { x: 0, y: 1, z: 0 }, sunI: 1 };
// reused every frame by isIndoor(x, y, z) so the numeric form never allocates
const _indProbe = { x: 0, y: 0, z: 0 };
// round 6 (b102): the yard sun-shadow refresh timer, in seconds
let shadowT = 0;

/* ROUND 14 (core's C1, from my side): the persistent named-mesh ablation set. `World.only('yard',
   true)` adds a lower-cased substring; every frame, after all module updates, any scene child whose
   name contains it is hidden. `World.only(null)` clears the whole set and restores nothing it did
   not hide (the modules own their own visibility again on the next update). */
const ONLY_SET = new Set();
function _onlyVisit(o) {
  if (!o.name) return;
  const n = o.name.toLowerCase();
  for (const s of ONLY_SET) {
    if (n.indexOf(s) >= 0) { o.visible = false; return; }
  }
}

/* ROUND 15 (P1/P3, DESIGN 34.3 #2): `World.blobProbe(pattern, x, y, w, h)` - core's contract, from
   my side, because `DBG.blobProbe` is not in the build yet. It renders the frame twice (once with
   every mesh whose name contains `pattern` visible, once with them all hidden), diffs the two inside
   the box and measures WHAT THE PATTERN PUTS ON SCREEN.

   THE ONE DEFINITION THAT MATTERS. `maxBlobPx` is the widest dimension ACROSS a blob - its
   thickness - not its bounding-box diagonal, because the row it serves is "no soft disc WIDER than
   8 px anywhere in the frame" and a 40 px long 2 px rain streak is not a disc. Two measures come
   back for every blob and both are reported:
     thick = 2 * sqrt(3 * lambda_min)   the short side of the equivalent rectangle (covariance)
     stroke = 2 * area / perimeter      the mean stroke width (an annulus scores its rim, a disc its radius)
   `maxSpanPx` (the bbox diagonal) is returned too, so anybody who meant the diagonal can read it.

   It renders with `renderer.render` straight to the canvas, so the numbers are the RAW frame - no
   bloom, no grade. That is deliberate: a bokeh disc is a geometry fact and the grade only hides it.
   Console probe only; it forces two frames and allocates. */
const _bp = { bufA: null, bufB: null, lenA: 0, lenB: 0, mask: null, maskLen: 0, seen: null, seenLen: 0, stack: null, stackLen: 0 };
/** ROUND 15: the smallest component `minCluster` will count. See the note inside blobProbe(). */
const MIN_BLOB_PX = 6;
function _bpBuf(which, need) {
  const k = which === 'a' ? 'bufA' : 'bufB';
  const lk = which === 'a' ? 'lenA' : 'lenB';
  if (!_bp[k] || _bp[lk] < need) { _bp[k] = new Uint8Array(need); _bp[lk] = need; }
  return _bp[k];
}
function blobProbe(pattern, x, y, w, h, unitPx) {
  const r = this.renderer, sc = this.scene, cam = this.camera;
  if (!r || !sc || !cam) return null;
  x = x | 0; y = y | 0; w = Math.max(1, w | 0); h = Math.max(1, h | 0);
  const gl = r.getContext();
  const cv = r.domElement;
  const W = cv.width, H = cv.height;
  const kx = W / Math.max(1, window.innerWidth), ky = H / Math.max(1, window.innerHeight);
  const sx = Math.max(0, Math.min(W - 1, Math.round(x * kx)));
  const sy = Math.max(0, Math.min(H - 1, Math.round((window.innerHeight - y - h) * ky)));
  const sw = Math.max(1, Math.min(W - sx, Math.round(w * kx)));
  const sh = Math.max(1, Math.min(H - sy, Math.round(h * ky)));
  const n = sw * sh, need = n * 4;
  const A = _bpBuf('a', need), B = _bpBuf('b', need);
  if (!_bp.mask || _bp.maskLen < n) { _bp.mask = new Uint8Array(n); _bp.maskLen = n; }
  if (!_bp.seen || _bp.seenLen < n) { _bp.seen = new Uint8Array(n); _bp.seenLen = n; }
  if (!_bp.stack || _bp.stackLen < n) { _bp.stack = new Int32Array(n); _bp.stackLen = n; }
  const mask = _bp.mask, seen = _bp.seen, stack = _bp.stack;
  const grab = (buf) => {
    r.setRenderTarget(null);
    r.render(sc, cam);
    gl.readPixels(sx, sy, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  };
  // ---- pass 1: everything on
  grab(A);
  // ---- pass 2: the pattern hidden
  const hidden = [];
  const pat = pattern === null || pattern === undefined ? null : String(pattern).toLowerCase();
  if (pat) {
    sc.traverse((o) => {
      if (!o.name || !o.visible) return;
      if (o.name.toLowerCase().indexOf(pat) >= 0) { hidden.push(o); o.visible = false; }
    });
  }
  grab(B);
  for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;

  // ---- the diff mask
  let added = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const d = Math.max(Math.abs(A[p] - B[p]), Math.abs(A[p + 1] - B[p + 1]), Math.abs(A[p + 2] - B[p + 2]));
    const on = d > 6 ? 1 : 0;
    mask[i] = on; seen[i] = 0;
    added += on;
  }
  // ---- connected components (4-neighbour, iterative)
  const px = new Float32Array(n), py = new Float32Array(n);
  const blobs = [];
  let minArea = 1e9, slantSum = 0, slantN = 0, slantMin = 90, slantMax = -90;
  let maxSpan = 0, maxMajor = 0, minAreaIn = 1e9, slantW = 0, slantA = 0, minAreaF = 1e9;
  for (let s = 0; s < n; s++) {
    if (!mask[s] || seen[s]) continue;
    let sp = 0;
    stack[sp++] = s; seen[s] = 1;
    let area = 0, sx0 = 1e9, sy0 = 1e9, sx1 = -1e9, sy1 = -1e9;
    let cx = 0, cy = 0, per = 0;
    while (sp > 0) {
      const q = stack[--sp];
      const qx = q % sw, qy = (q / sw) | 0;
      px[area] = qx; py[area] = qy;
      area++;
      if (qx < sx0) sx0 = qx; if (qx > sx1) sx1 = qx;
      if (qy < sy0) sy0 = qy; if (qy > sy1) sy1 = qy;
      cx += qx; cy += qy;
      // perimeter test: any 4-neighbour outside the component
      if (qx === 0 || !mask[q - 1] || qx === sw - 1 || !mask[q + 1]
        || qy === 0 || !mask[q - sw] || qy === sh - 1 || !mask[q + sw]) per++;
      if (qx > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack[sp++] = q - 1; }
      if (qx < sw - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack[sp++] = q + 1; }
      if (qy > 0 && mask[q - sw] && !seen[q - sw]) { seen[q - sw] = 1; stack[sp++] = q - sw; }
      if (qy < sh - 1 && mask[q + sw] && !seen[q + sw]) { seen[q + sw] = 1; stack[sp++] = q + sw; }
    }
    if (!area) continue;
    cx /= area; cy /= area;
    let vxx = 0, vyy = 0, vxy = 0;
    for (let i = 0; i < area; i++) {
      const dx = px[i] - cx, dy = py[i] - cy;
      vxx += dx * dx; vyy += dy * dy; vxy += dx * dy;
    }
    vxx /= area; vyy /= area; vxy /= area;
    const tr = vxx + vyy, det = vxx * vyy - vxy * vxy;
    const disc = Math.max(0, tr * tr * 0.25 - det);
    const l1 = tr * 0.5 + Math.sqrt(disc), l2 = Math.max(0, tr * 0.5 - Math.sqrt(disc));
    const thick = 2 * Math.sqrt(3 * l2);
    const major = 2 * Math.sqrt(3 * l1);
    const stroke = per > 0 ? (2 * area) / per : major;
    /* ROUND 15: the major axis as an angle from the VERTICAL, + = the top leans right. The
       eigenvector of l1 is (vxy, l1 - vxx); in SCREEN coordinates y runs DOWN, so the angle from
       the up direction (0,-1) is atan2(mx, -my). Round 15's first attempt used
       0.5 * atan2(2vxy, vxx - vyy), which returns the angle from the horizontal and wraps to the
       wrong quadrant for a near-vertical streak - it reported -20 degrees for streaks that lean 20
       degrees off vertical, which is why the first measurement of the storm read "no slant". */
    let mx = vxy, my = l1 - vxx;
    if (Math.abs(mx) < 1e-9 && Math.abs(my) < 1e-9) { mx = 0; my = 1; }
    let ang = Math.atan2(mx, -my) * 180 / Math.PI;
    if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
    slantSum += ang; slantN++;
    if (ang < slantMin) slantMin = ang;
    if (ang > slantMax) slantMax = ang;
    /* ROUND 15: the slant that is reported is the AREA-WEIGHTED mean over the blobs big enough to
       have an axis. A 3 x 3 px fragment of a far streak is isotropic and its principal axis is
       noise; round 15's first storm measurement averaged 491 of those with 200 real streaks and
       reported 2.1 degrees for rain that visibly leans 15. Blobs under 16 px squared are counted in
       `slantN` but not in `slantW`. */
    if (area >= 16) { slantW += ang * area; slantA += area; }
    if (area < minArea) minArea = area;
    /* ROUND 15: `minCluster` is the smallest component of at least MIN_BLOB_PX pixels. A component
       of one to three pixels is a blade TIP or an anti-aliasing sliver of a drift 30 m away, not a
       tuft, and a metric whose floor is one pixel can never report "five blades' worth" however well
       the scene is built - round 15's first yard measurement reported minCluster 1 next to two
       drifts of 950 and 845 px in the same box. `minClusterRaw` is the unfiltered value, so nothing
       is hidden: both are returned and the report gives both. */
    if (area >= MIN_BLOB_PX && area < minAreaF) minAreaF = area;
    /* `minClusterInner` ignores any component that touches the edge of the probe box. A box always
       cuts through something, and a tuft drift clipped by the border leaves a one-pixel sliver that
       is a property of the BOX, not of the scene - which is exactly what round 15's first yard
       measurement reported (minCluster 1 with nineteen real clumps of 200-900 px in the same box).
       Both numbers are returned; the row's "no singleton tuft" is about `minClusterInner`. */
    const inner = sx0 > 0 && sy0 > 0 && sx1 < sw - 1 && sy1 < sh - 1;
    if (inner && area < minAreaIn) minAreaIn = area;
    const span = Math.hypot(sx1 - sx0 + 1, sy1 - sy0 + 1);
    if (span > maxSpan) maxSpan = span;
    if (major > maxMajor) maxMajor = major;
    blobs.push({
      area, thick: +thick.toFixed(2), major: +major.toFixed(2), stroke: +stroke.toFixed(2),
      span: +span.toFixed(2), ang: +ang.toFixed(1),
      x: Math.round((sx + sx0) / kx), y: Math.round((H - (sy + sy1 + 1)) / ky),
      w: Math.round((sx1 - sx0 + 1) / kx), h: Math.round((sy1 - sy0 + 1) / ky),
    });
  }
  blobs.sort((a, b) => b.thick - a.thick);
  /* p95 = the value 95 percent of the blobs are BELOW. The array is sorted thick-descending, so that
     is index floor(0.05 * n), not floor(0.95 * n) - the first cut had it the wrong way round and
     reported 0 for every storm. */
  const q = (f, fromTop) => (blobs.length
    ? +f(blobs[Math.min(blobs.length - 1, Math.floor((1 - fromTop) * blobs.length))]).toFixed(2) : 0);
  return {
    pattern: pat, box: { x, y, w, h }, n,
    added, cover: +(added / n).toFixed(4),
    blobs: blobs.length,
    maxBlobPx: blobs.length ? blobs[0].thick : 0,
    p95BlobPx: q((b) => b.thick, 0.95),
    maxStrokePx: blobs.length ? blobs[0].stroke : 0,
    p95StrokePx: q((b) => b.stroke, 0.95),
    maxSpanPx: +maxSpan.toFixed(2),
    maxMajorPx: +maxMajor.toFixed(2),
    slantDeg: slantA > 0 ? +(slantW / slantA).toFixed(1) : (slantN ? +(slantSum / slantN).toFixed(1) : 0),
    slantSpread: slantN ? +(slantMax - slantMin).toFixed(1) : 0,
    slantBlobs: slantA > 0 ? 1 : 0,
    minCluster: minAreaF < 1e9 ? minAreaF : (blobs.length ? minArea : 0),
    minClusterRaw: blobs.length ? minArea : 0,
    minClusterInner: minAreaIn < 1e9 ? minAreaIn : 0,
    minClusterUnits: unitPx ? +(minArea / unitPx).toFixed(2) : null,
    minClusterInnerUnits: unitPx && minAreaIn < 1e9 ? +(minAreaIn / unitPx).toFixed(2) : null,
    unitPx: unitPx || null,
    hidden: hidden.length,
    top: blobs.slice(0, 5),
  };
}
/**
 * The shape of `World.lightRig` before init() has run, so a reader that polls it during boot sees
 * golden-hour numbers instead of `undefined`. light.js replaces this with its own live object at
 * init(); the two have exactly the same fields (DESIGN 23.6 #2).
 */
const LIGHT_RIG_DEFAULT = {
  sun: { hex: '#ffce89', intensity: 2.75 },
  hemiSky: '#9fc0ea', hemiGround: '#6b5334', hemiIntensity: 0.9,
  fill: { hex: '#9fc0ea', intensity: 0.5 },
  ambient: { hex: '#22304f', intensity: 0.1 },
  fog: { near: 130, far: 820, hex: '#f3d9a6' },
  exposure: 1.1,
  /* ROUND 9 (DESIGN 27.5): the frozen keys, with the same shape light.js writes every frame. */
  sunCol: [1, 0.78, 0.45], sunInt: 2.75,
  ambCol: [0.42, 0.56, 0.86], ambInt: 0.9,
  fogCol: [0.85, 0.68, 0.42], fogDensity: 0.0018,
  wet: 0,
};

export function createWorldCore() {
  return {
    /* ---- points of interest (DESIGN 4.1) */
    spawn: { x: 0, z: 18, yaw: 0 },
    // hx / hz are the trailer's half extents (farmer asked twice, API.md): the pill can then
    // measure to the real 5 x 2.6 m box instead of guessing a radius
    sellPoint: { pos: new THREE.Vector3(3, 0, 5), radius: 4, hx: 2.5, hz: 1.3 },
    sleepPoint: { pos: new THREE.Vector3(-20, 0, -14) },
    shopPoint: { pos: new THREE.Vector3(21, 0, 9) },
    fishPoint: { pos: new THREE.Vector3(-72, 0, 112) },
    /** the pond water surface (life asked for it: ducks, fish jumps and ripples sit on it) */
    waterY: POND.water,
    /* ROUND 10 (hud's round-9 request, DESIGN 28.5): the jetty's two ends and the pond's circle, so
       the minimap and the fishing pill can draw the real thing instead of hud's fallback
       {ax:-58,az:97,bx:-71,bz:113} / {x:-70,z:120,r:26}. REUSED objects - hud may poll them.
       `r` is the SHORE radius (where the bed crosses waterY), not POND.r: the basin's rim is at
       POND.r + 8 and the visible waterline measures 18.9 m from the centre. */
    jetty: JETTY_POINT,
    pond: POND_POINT,
    /** a safe high spot for the cat: the barn ridge */
    catSpot: { x: 14, y: 6.45, z: -14 },
    /** round 2: where farmer puts the Big Harvest bell interactable (land owns the model) */
    get bellPoint() { return this.props ? this.props.bell : null; },
    /** round 2: the cow pasture rectangle, x -36..0 z 62..96 (DESIGN 20.1) */
    get pasture() { return this.props ? this.props.pasture : null; },
    /** round 4 (b60): the combine's unload pad, 4 m south of the barn doors (they face +Z at
     *  z = -5). A REUSED object - never allocate a new one per read, farmer may poll it. */
    get barnPoint() { return BARN_POINT; },
    /** round 4 (b60): strike the Big Harvest bell - a damped pendulum over ~2 s (DESIGN 22.6.3) */
    ringBell() { return this.props ? this.props.ringBell() : false; },

    /* ---- ROUND 5 (DESIGN 23.3 / 23.6 #2). `lightRig` is a LIVE object created in light.js and
       never replaced; core reads it once a second and never writes it. Before init() it carries the
       golden-hour defaults, so a reader can never see undefined. */
    get lightRig() { return this.lights ? this.lights.rig : LIGHT_RIG_DEFAULT; },
    /** unit vector from the ground towards the sun (below the horizon at night). `out` is reused. */
    sunDirection(t, out) { return sunDirection(t, out); },
    /** true inside the farmhouse or the barn. Accepts (x, y, z) or a {x, y, z} object. */
    isIndoor(a, b, c) {
      if (typeof a === 'number') { _indProbe.x = a; _indProbe.y = b || 0; _indProbe.z = c || 0; return Solids.isIndoor(_indProbe); }
      return Solids.isIndoor(a);
    },
    /** round 2: what the minimap draws (hud asked for these in API.md) */
    debugLanes,
    debugFields,

    quality: 'high',
    ready: false,

    init(scene, renderer, camera, S, on, emit, audio) {
      this.scene = scene;
      this.renderer = renderer;
      this.camera = camera;
      this.S = S;
      this.audio = audio;
      Solids.clearSolids();

      this.sky = createSky();
      scene.add(this.sky.group);

      this.lights = createLights(scene);

      this.terrain = createTerrain();
      scene.add(this.terrain.mesh);

      this.decals = createDecals();
      scene.add(this.decals.group);

      this.buildings = createBuildings();
      scene.add(this.buildings.group);

      this.props = createProps();
      scene.add(this.props.group);

      this.nature = createNature();
      scene.add(this.nature.group);
      /* ROUND 16 (T2): the mid-ground - hedge rows, tree clumps, stone walls and flower drifts
         in the 30-150 m band that was a flat felt. Four instanced draw calls. */
      this.dressing = createDressing();
      scene.add(this.dressing.group);

      /* ---- round 5 (c40): the yard dressing. Built HERE, after buildings + props + nature have
         all registered their solids, so `buildContacts` can generate a radial contact decal under
         every single one of them from `Solids.debugSolids` instead of a hand-kept list. */
      this.decals.dress(Solids.debugSolids);

      this.water = createWater();
      scene.add(this.water.group);

      this.mills = createMills();
      scene.add(this.mills.group);

      this.weather = createWeather(S, emit, audio);
      scene.add(this.weather.group);
      /* ROUND 12 (W5): the cloud probe needs a camera to project with. One line at init, no
         per-frame cost, and `World.weather` is not part of the public contract so nobody else
         sees it. */
      this.weather.setCamera(camera);
      /* ROUND 15 (P1): the rain's streak size is now specified in PIXELS, so the weather needs the
         live projection scale. One line at init. */
      this.weather.setView(camera, renderer);

      // ---- round 2: chimney smoke on the farmhouse and the barn (buildings collects the tops)
      this.smoke = createSmoke(this.buildings.smoke);
      scene.add(this.smoke.group);

      // ---- round 3: village fireworks every evening once S.won (DESIGN 21.4)
      this.fireworks = createFireworks({ x: -330, y: groundAt(-330, 400), z: 400 });
      scene.add(this.fireworks.group);

      // ---- round 2: warm haloes on every lamp and window, so they read from 40 m at night
      const glowSpots = [];
      for (const l of this.buildings.lamps) glowSpots.push({ x: l.x, y: l.y, z: l.z, s: l.indoor ? 4.5 : 8 });
      for (const w of this.buildings.windows) glowSpots.push({ x: w.x, y: w.y, z: w.z, s: 3.6 });
      this.glows = makeGlows(glowSpots);
      scene.add(this.glows.group);

      // ---- points of interest, with their real heights
      this.sellPoint.pos.set(3, groundAt(3, 5), 5);
      this.sleepPoint.pos.set(-20, groundAt(-20, -14), -14);
      this.shopPoint.pos.set(21, groundAt(21, 9), 9);
      this.fishPoint.pos.set(this.water.fishPoint.x, this.water.fishPoint.y, this.water.fishPoint.z);

      // ---- the soil of every field that is already open
      if (S.fieldsOpen) for (const id in S.fieldsOpen) if (S.fieldsOpen[id]) this.decals.openField(id);

      // ---- events
      on('field:bought', (e) => {
        this.decals.openField(e.id);
        this.props.onFieldBought(e.id);
      });
      // the hive stand and the scarecrow appear with the shop item (brief task 6)
      on('item:bought', (e) => { if (e && e.id) this.props.onItemBought(e.id); });
      this.props.setOwned(S.owns);

      this.setQuality(S.quality || 'high');
      this.ready = true;
      return this;
    },

    update(dt, elapsed) {
      if (!this.ready) return;
      const S = this.S;
      const t = S.t;
      const p = S.player.pos;
      const day = daylight(t), night = nightness(t);

      // ---- weather first: the sky, the lights and the ground all read what it decided
      this.weather.update(dt, elapsed, p.x, p.y, p.z);
      const wx = this.weather;
      const skyInfo = this.sky.update(dt, elapsed, this.camera, t, wx.skyEnv);
      this.weather.setHaze(skyInfo.horizon);
      lightEnv.sky = skyInfo;
      lightEnv.flash = wx.flash;
      lightEnv.wet = wx.wet;
      // the composer is only live on high quality AND when the postprocessing addons built
      lightEnv.post = this.quality !== 'low' && !!this.renderer;
      if (this.renderer) lightEnv.exposure = this.renderer.toneMappingExposure || 1.1;
      this.lights.update(dt, elapsed, t, p.x, p.y, p.z, lightEnv);
      /* ROUND 16 (T4): the storm's hold on the ground and on the painted surfaces - 0 in clear,
         up to 1 in a storm, a third of that in a shower. */
      const wkind = wx.kindNow || null;
      const wint = wx.intensityNow || 0;
      const stormK = wkind === 'storm' ? 0.45 + 0.55 * wint : (wkind === 'rain' ? 0.30 * wint : 0);
      this.terrain.setEnv(wx.wet, wx.cloudShadow, wx.scroll, p.x, p.z, stormK);
      /* ROUND 6 (c60 item 7): the painted ground and the lanes now carry a broad 20-60 m light
         fall-off keyed on the sun's own azimuth, so the sunlit half of the yard is a step above the
         shaded half at every hour instead of only where a texture happens to be pale. */
      setDecalEnv(wx.wet, wx.cloudShadow, wx.scroll, p.x, p.z, skyInfo.sunDir.x, skyInfo.sunDir.z, stormK);
      this.terrain.setSunSide(skyInfo.sunDir.x, skyInfo.sunDir.z, skyInfo.sunDir.y);
      /* ROUND 6 (b102): the long yard shadows follow the sun. 8 Hz - the shadow only has to move
         when the sun moves, and the sun moves at 0.0033 rad/s. */
      shadowT -= dt;
      if (shadowT <= 0) {
        shadowT = 0.125;
        this.decals.sunShadow(skyInfo.sunDir, day);
      }

      // ---- the weathervane turns into the wind
      if (this.buildings.weathervane) {
        const w = S.wind;
        const want = Math.atan2(w.z, w.x);
        const cur = this.buildings.weathervane.rotation.y;
        let d = want - cur;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        this.buildings.weathervane.rotation.y = cur + d * Math.min(1, dt * 1.5);
      }
      /* ROUND 17 (T1b): the gate proximity test wants the position of whatever is APPROACHING. On
         foot that is the player; in a vehicle it is the machine - `S.player.pos` already follows
         the seat, but a frame of lag between worldcore and farmer would let a gate snap shut on a
         tractor at 5 m/s, so the machine's own position is read straight from `S.machines`. */
      let gpx = p.x, gpz = p.z;
      if (S.player.inVehicle) {
        const vm = S.machines && S.machines[S.player.inVehicle];
        if (vm && vm.pos) { gpx = vm.pos.x; gpz = vm.pos.z; }
      }
      this.props.update(dt, elapsed, night, gpx, gpz, S.wind);
      natureEnv.day = day;
      natureEnv.wet = wx.wet;
      natureEnv.sunDir.x = skyInfo.sunDir.x;
      natureEnv.sunDir.y = skyInfo.sunDir.y;
      natureEnv.sunDir.z = skyInfo.sunDir.z;
      natureEnv.sunI = skyInfo.sunI;
      this.nature.update(dt, elapsed, this.camera, S.wind, natureEnv);
      /* ROUND 9 (c94): the water is tinted by the light rig, so it is handed the rig and the
         weather's wet. The rig is written by this.lights.update() two calls above, so it is this
         frame's. */
      this.water.update(dt, elapsed, skyInfo, day, this.lights.rig, wx.wet);
      this.mills.update(dt, elapsed, S.wind);
      this.smoke.update(dt, elapsed, S.wind, wx.wet);
      this.fireworks.update(dt, elapsed, !!S.won, t, this.audio);

      // ---- the Harvest Crown (DESIGN 21.4): core sets S.won and emits game:won; land draws it
      const crown = this.buildings.crown;
      if (crown) {
        crown.group.visible = !!S.won;
        if (S.won) {
          crown.group.rotation.y += dt * 0.35;
          crown.mat.emissive.setRGB(0.40 * night, 0.28 * night, 0.07 * night);
        }
      }

      // ---- night: the windows and the lamps light up, and their haloes come out
      _c.copy(_glassDay).lerp(_glassNight, night);
      MAT.glass.color.copy(_c);
      MAT.glass.emissive.copy(_glow).multiplyScalar(night * 1.9);
      MAT.lamp.emissive.copy(_lampOn).multiplyScalar(night * 1.7);
      const lampOn = night > 0.04;
      this.glows.mat.opacity = lampOn ? Math.min(1, night * 1.1) * 0.8 : 0;
      this.props.glows.mat.opacity = this.glows.mat.opacity;
      /* ROUND 10 (g8): cap every halo at 60 px of the frame. The yard lamp's halo was a 6.5 m world
         sprite, i.e. 167 px at 20 m and 280 px at 12 m - the bokeh disc in
         shots/farm-075056-49187-02.png. It is land's sprite, not core's bloom. */
      if (this.camera && this.glows.mat.opacity > 0.001) {
        this.glows.cap(this.camera, this.camera.fov, window.innerHeight || 720);
        this.props.glows.cap(this.camera, this.camera.fov, window.innerHeight || 720);
      }
      for (const l of this.props.lamps) {
        l.light.intensity = night * 3.4;
        l.light.visible = lampOn && this.quality !== 'low';
      }
      for (const l of this.buildings.lamps) {
        if (!l.light) continue;
        l.light.intensity = (l.indoor ? 0.9 : 2.0) * (0.3 + night) * 1.5;
        l.light.visible = this.quality !== 'low' && (lampOn || l.indoor);
      }
      S.indoors = Solids.isIndoor(p);

      /* ROUND 14 (R1/R2, core's C1): the PERSISTENT named-mesh ablation. Every module rewrites
         `visible` every frame, so a console `visible = false` is a no-op (round 11 ablated the
         wrong mesh that way, and round 13 proved it again). core's brief asks for `DBG.only()`;
         until it lands this is the same instrument inside my own module: a Set of lower-cased
         substrings applied AFTER every module update and BEFORE the render, hiding any scene
         child whose name contains one of them. `World.only(null)` clears it. */
      if (ONLY_SET.size && this.scene) {
        this.scene.traverse(_onlyVisit);
      }
    },

    /** farmer calls this after a sale: 0..1 raises the golden pile in the trailer */
    setTrailerFill(v) {
      const pile = this.buildings && this.buildings.pile;
      if (!pile) return;
      const f = Math.max(0, Math.min(1, v || 0));
      pile.scale.set(1, 0.06 + f * 1.5, 1);
      pile.position.y = this.buildings.trailer.y + 0.9 + f * 0.1;
    },

    setWeather(kind, intensity) { if (this.weather) this.weather.setWeather(kind, intensity); },

    /* ROUND 12 (W5): the cloud material's uniforms and the cumulus screen-space probe, so the
       round-12 report can ablate a cloud by name. Additive, not part of the contract. */
    get cloudUni() { return this.weather ? this.weather.cloudUni : null; },
    cloudProbe() { return this.weather ? this.weather.cloudProbe() : null; },
    /* ROUND 15 (P1): the rain material's uniform bag - uLenPx / uWidePx / uOpacity / uF / uShear.
       Additive; nothing reads it but the console. */
    get rainUni() { return this.weather ? this.weather.rainUni : null; },
    get rainSlantDeg() { return this.weather ? this.weather.rainSlantDeg : 0; },
    /* ROUND 13 (F7): the persistent layer ablation the rain row needs. 1 mist, 2 splash, 3 rain,
       4 cumulus, 5 cirrus, 0 restores all. Pass-through to weather.js. */
    ablate(code) { return this.weather ? this.weather.ablate(code) : null; },
    /* ROUND 16 (T4): force a lightning bolt now, for the proof png */
    forceBolt() { return this.weather ? this.weather.forceBolt() : false; },
    /* ROUND 14 (core's C1): `only(pattern, on)` - the persistent named-mesh ablation. Returns the
       size of the active set. core can pass `DBG.only` straight through to this. */
    only(pattern, on) {
      if (pattern === null || pattern === undefined) { ONLY_SET.clear(); return 0; }
      const s = String(pattern).toLowerCase();
      if (on === false) ONLY_SET.delete(s); else ONLY_SET.add(s);
      return ONLY_SET.size;
    },
    /* ROUND 15 (DESIGN 34.3 #2): `World.blobProbe(pattern, x, y, w, h, unitPx)`. core's DBG.blobProbe
       should pass straight through to this. See the function above for what each key means. */
    blobProbe(pattern, x, y, w, h, unitPx) { return blobProbe.call(this, pattern, x, y, w, h, unitPx); },

    /** the world side of core's DBG.sun / DBG.fog, for testing the mood from the console */
    debugSun(hex, intensity) { if (this.lights) this.lights.setSun(hex, intensity); },
    debugFog(near, far, hex) {
      if (!this.lights) return;
      this.lights.setFog(near, far, hex);
      this.lights.applyLocks();
    },

    setQuality(q) {
      this.quality = q;
      if (!this.ready) return;
      this.lights.setQuality(q);
      this.props.setQuality(q);
      this.nature.setQuality(q);
      if (this.dressing) this.dressing.setQuality(q);
      this.water.setQuality(q);
      this.mills.setQuality(q);
      this.smoke.setQuality(q);
      this.weather.setQuality(q);
      this.fireworks.setQuality(q);
      this.glows.group.visible = q !== 'low';
    },

    stats() {
      return {
        terrainVerts: this.terrain ? this.terrain.verts : 0,
        terrainTris: this.terrain ? this.terrain.tris : 0,
        solids: Solids.solids.length, circles: Solids.circles.length,
        trees: this.nature ? this.nature.trees : 0,
        decals: this.decals ? this.decals.stats() : null,
        /* ROUND 11 (A9, DESIGN 29.5): the rain's drop count for core's DBG.rainInfo(). 0 in
           clear, 8 000 in a shower, 16 000 in a storm. */
        rainDrops: this.weather ? this.weather.drops : 0,
      };
    },
  };
}