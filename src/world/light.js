// light.js - owner: land
// One DirectionalLight for the sun (which becomes the moon at night), a hemisphere light and a
// small night ambient, plus the scene fog. The shadow camera follows the player, snapped to 0.5 m
// so it does not shimmer, over a +/-46 m box.
// ROUND 2: the fog colour is now the SKY'S HORIZON COLOUR, tone mapped with exactly the same ACES
// curve the sky dome uses, so the far hills melt into the sky with no seam at any hour. The sun is
// kept low and warm for golden hour, the shadows are soft, and a lightning `flash` can boost the
// whole lighting for 0.12 s.
import * as THREE from 'three';
import { sunDirection, sunElevation, daylight, nightness } from './suntime.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ROUND 5 (DESIGN 23.3) - THE LIGHT RIG. Round 4's rig was one warm key and one warm-ish
   hemisphere, so every surface that faced away from the sun came out brown and the whole frame sat
   at one value. A postcard at golden hour needs FIVE things and the rig owns four of them:
     1. a warm KEY  - the sun, #ffce89, intensity 2.6-2.9, never desaturated;
     2. a COOL SKY  - the hemisphere sky colour, blue at every hour, which is what turns every
                      shadow-facing surface from brown to blue-ish;
     3. a warm GROUND bounce - #6b5334, so the underside of a leaf and the ground itself stay warm;
     4. a COOL ANTI-SUN FILL - one extra DirectionalLight from the anti-sun direction, no shadow,
                      coloured with the hemisphere sky, which is what makes the side of a barn away
                      from the sun read blue instead of black (life's round-4 complaint about every
                      animal's side faces is the same bug);
     5. a COOL AMBIENT that is strong enough at night to read the ground (DESIGN 23.2 row 8).
   The grade (core) cannot fix a flat rig and the rig cannot fix a warm-only grade. */
const SUN_HIGH = new THREE.Color('#fff0cf');
const SUN_GOLD = new THREE.Color('#ffce89');
const SUN_LOW = new THREE.Color('#ff9243');
const MOON = new THREE.Color('#8fa8d8');
// round 3: in rain the SUN itself has to go grey and dim, or the scene stays brightly lit under a
// grey sky and the grass turns plastic (brief task 6)
/* ROUND 14 (R1): '#9aa4ae' is sat 0.12 hue 210 - a cool grey key. At lerp 0.66 it took the gold
   out of the field under the storm and left the dead olive of `farm-125527-88508-03.png`. The key
   of a shower is a WARM grey (the sun still wins where it reaches), so '#b3a189': sat 0.20 hue 33. */
const RAIN_SUN = new THREE.Color('#b3a189');
const RAIN_SKY = new THREE.Color('#8d949c');
// ---- the hemisphere. The SKY colour is cool at EVERY hour (23.3); round 4 lerped towards a warm
//      #ffc79a at mid daylight, which is most of the reason the shadows read brown.
const HEMI_SKY_NOON = new THREE.Color('#bcd8ff');
const HEMI_SKY_GOLD = new THREE.Color('#9fc0ea');
const HEMI_SKY_NIGHT = new THREE.Color('#2a3a63');
const HEMI_GROUND = new THREE.Color('#6b5334');          // warm earth bounce
const HEMI_GROUND_NIGHT = new THREE.Color('#33291a');
const AMB_COOL = new THREE.Color('#22304f');
const FLASH = new THREE.Color('#e8f0ff');

/**
 * The hemisphere sky colour, keyed on SUN ELEVATION rather than on `t` so dawn and dusk agree.
 * -6 deg and below is night #2a3a63; the ramp reaches the golden-hour #9fc0ea at 8 deg and HOLDS it
 * until 11 (golden hour proper measures 7-11 deg, so it has to be flat across that whole band or the
 * colour drifts while the player watches the sun set); 45 deg and above is noon #bcd8ff.
 */
function hemiSkyColor(elev, out) {
  if (elev <= -6) return out.copy(HEMI_SKY_NIGHT);
  if (elev < 8) return out.copy(HEMI_SKY_NIGHT).lerp(HEMI_SKY_GOLD, (elev + 6) / 14);
  if (elev < 11) return out.copy(HEMI_SKY_GOLD);
  if (elev < 45) return out.copy(HEMI_SKY_GOLD).lerp(HEMI_SKY_NOON, (elev - 11) / 34);
  return out.copy(HEMI_SKY_NOON);
}

/* ---------------------------------------------- the fog height falloff (DESIGN 23.3)
   three.js `Fog` is a pure distance fog: `smoothstep(fogNear, fogFar, vFogDepth)`. That is why the
   aerial frames were a cream wall - from 70 m up, everything past 200 m was 100% fog colour. The
   haze is a GROUND layer, so its density has to fall with height:
       density *= 1 - 0.55 * clamp((y - 12) / 60, 0, 1)
   `y` is the height of the point being fogged, but a ray that STARTS high spends most of its length
   in the thin upper air, so the camera height is folded in with `max(fragY, camY - 8)`. At eye
   level that is `max(0, -6.3) = 0` and the factor is exactly 1, so nothing about the ground-level
   look changes; at 40 m up it is 0.82 and at 70 m up 0.54.

   The four fog chunks are patched ONCE, at module load, before any material in the game compiles
   (world/index.js is imported by main.js before anything creates a material). `position` and
   `instanceMatrix` are used rather than `transformed` because the sprite vertex shader includes
   <fog_vertex> without ever running <begin_vertex>, and referencing `transformed` there would be a
   compile error in every sprite in the scene. */
let FOG_PATCHED = false;
function patchFogHeight() {
  if (FOG_PATCHED) return;
  const C = THREE.ShaderChunk;
  if (!C || typeof C.fog_fragment !== 'string') return;
  FOG_PATCHED = true;
  C.fog_pars_vertex = '#ifdef USE_FOG\n\tvarying float vFogDepth;\n\tvarying float vFogWorldY;\n#endif';
  C.fog_vertex = [
    '#ifdef USE_FOG',
    '\tvFogDepth = - mvPosition.z;',
    '\t#ifdef USE_INSTANCING',
    '\t\tvFogWorldY = ( modelMatrix * instanceMatrix * vec4( position, 1.0 ) ).y;',
    '\t#else',
    '\t\tvFogWorldY = ( modelMatrix * vec4( position, 1.0 ) ).y;',
    '\t#endif',
    '#endif',
  ].join('\n');
  C.fog_pars_fragment = [
    '#ifdef USE_FOG',
    '\tuniform vec3 fogColor;',
    '\tvarying float vFogDepth;',
    '\tvarying float vFogWorldY;',
    '\t#ifdef FOG_EXP2',
    '\t\tuniform float fogDensity;',
    '\t#else',
    '\t\tuniform float fogNear;',
    '\t\tuniform float fogFar;',
    '\t#endif',
    '#endif',
  ].join('\n');
  C.fog_fragment = [
    '#ifdef USE_FOG',
    '\t#ifdef FOG_EXP2',
    '\t\tfloat fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );',
    '\t#else',
    '\t\tfloat fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
    '\t#endif',
    // ---- the height falloff. `cameraPosition` is already in the fragment prefix.
    '\tfloat fogH = max( vFogWorldY, cameraPosition.y - 8.0 );',
    '\tfogFactor *= 1.0 - 0.55 * clamp( ( fogH - 12.0 ) / 60.0, 0.0, 1.0 );',
    '\tgl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    '#endif',
  ].join('\n');
}
patchFogHeight();

/* ---------------------------------------------------- the ACES tone mapper
   A JS copy of three's ACESFilmicToneMapping (vendor/three.module.js, tonemapping_pars_fragment)
   plus the sRGB encode. light.js needs it because the fog is mixed into the frame AFTER tone
   mapping and colour space conversion, so the fog colour has to be the tone mapped horizon or the
   hills would show a bright seam against the sky. */
let EXPOSURE = 1.06;
function acesInto(c) {
  let r = c.r * (EXPOSURE / 0.6), g = c.g * (EXPOSURE / 0.6), b = c.b * (EXPOSURE / 0.6);
  // ACESInputMat (column major in GLSL)
  const ir = 0.59719 * r + 0.35458 * g + 0.04823 * b;
  const ig = 0.07600 * r + 0.90834 * g + 0.01566 * b;
  const ib = 0.02840 * r + 0.13383 * g + 0.83777 * b;
  // RRTAndODTFit, per channel
  const fit = (v) => {
    const a = v * (v + 0.0245786) - 0.000090537;
    const d = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / d;
  };
  const fr = fit(ir), fg = fit(ig), fb = fit(ib);
  // ACESOutputMat
  let or_ = 1.60475 * fr - 0.53108 * fg - 0.07367 * fb;
  let og = -0.10208 * fr + 1.10813 * fg - 0.00605 * fb;
  let ob = -0.00327 * fr - 0.07276 * fg + 1.07602 * fb;
  c.setRGB(clamp(or_, 0, 1), clamp(og, 0, 1), clamp(ob, 0, 1));
  return c;
}

const _c1 = new THREE.Color(), _c2 = new THREE.Color(), _fogC = new THREE.Color();

/* three.js runs `fog_fragment` AFTER `tonemapping_fragment` and `colorspace_fragment`, so the space
   the fog colour lives in depends on WHERE the frame is being drawn:
     - into the composer's render target: tone mapping and the colour-space conversion are both
       disabled in the material (three.js keys them off `currentRenderTarget === null`), so the fog
       is mixed into LINEAR values and OutputPass tone maps it at the end. fog.color must be LINEAR.
     - straight to the canvas: the material has already tone mapped and sRGB-encoded, so fog.color
       must be the sRGB-encoded, tone mapped value.
   `env.post` says which one is live; worldcore sets it from the quality setting. */
function srgbEncode(v) {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function createLights(scene) {
  const sun = new THREE.DirectionalLight(SUN_GOLD.getHex(), 2.6);
  sun.castShadow = true;
  /* ---- the cool anti-sun fill (DESIGN 23.3). One extra DirectionalLight pointing FROM the
     anti-sun direction, no shadow map, coloured with the hemisphere sky. This is the single change
     that makes the side of a barn, an animal or a tree away from the sun read blue instead of
     black, and it costs one extra uniform per material. `fillDir` is reused every frame. */
  const fill = new THREE.DirectionalLight(HEMI_SKY_GOLD.getHex(), 0.5);
  fill.castShadow = false;
  scene.add(fill);
  scene.add(fill.target);
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -64; sc.right = 64; sc.top = 64; sc.bottom = -64;
  sc.near = 1; sc.far = 460;
  // a low sun needs a little more normal bias than a high one, or the terrain acnes
  sun.shadow.bias = -0.00042;
  sun.shadow.normalBias = 0.028;
  sun.shadow.radius = 3;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(HEMI_SKY_GOLD.getHex(), HEMI_GROUND.getHex(), 0.85);
  scene.add(hemi);
  const amb = new THREE.AmbientLight(AMB_COOL.getHex(), 0.0);
  scene.add(amb);

  const fog = new THREE.Fog(0xf3d9a6, 130, 820);
  scene.fog = fog;

  const dir = { x: 0, y: 1, z: 0 };
  const md = { x: 0, y: 1, z: 0 };
  const info = { day: 1, night: 0, elev: 0 };
  let lastX = 1e9, lastZ = 1e9;
  let fogLock = null;          // DBG.fog() override
  let sunLock = null;          // DBG.sun() override
  let rigT = 0;                // the lightRig refresh timer (4 Hz)

  /* ---- `World.lightRig` (DESIGN 23.6 #2). A LIVE object that is never replaced: core reads it
     once a second for its report and never writes it, so the two halves of 23.3 (the rig here and
     the grade in main.js) cannot drift apart. Every field is refreshed at the end of update(). */
  const rig = {
    sun: { hex: '#ffce89', intensity: 2.7 },
    hemiSky: '#9fc0ea',
    hemiGround: '#6b5334',
    hemiIntensity: 0.85,
    fill: { hex: '#9fc0ea', intensity: 0.5 },
    ambient: { hex: '#22304f', intensity: 0 },
    fog: { near: 130, far: 820, hex: '#f3d9a6' },
    exposure: 1.1,
    /* ---- ROUND 6 (DESIGN 24.5 #3). land owns the sun's shadow CAMERA extent, bias and
       normalBias and publishes them here; core owns renderer.shadowMap.type, the resolution and
       the apply. Neither writes the other's keys. `extent` is the half-width of the ortho box in
       metres and follows the player, snapped to 0.5 m.
       ROUND 5 USED extent 46 / near 1 / far 420 / bias -0.00025 / normalBias 0.055. At t = 0.635
       the sun is at 11 degrees, so a 6.5 m barn throws a 33 m shadow and a 46 m box centred on the
       player cannot hold it; normalBias 0.055 m is also more than a third of the 0.045 m texel,
       which is enough to push a thin caster's own shadow off itself. Both are fixed below. */
    shadow: { extent: 64, near: 1, far: 460, bias: -0.00042, normalBias: 0.028, mapSize: 2048 },
    /* ---- ROUND 9 (DESIGN 27.5). The FROZEN contract keys crops reads every frame. They are
       written EVERY frame (the block above runs at 4 Hz because getHexString() allocates; these are
       plain numbers and array writes, so they cost nothing) and they are never renamed.
         sunCol   the sun's linear rgb, three.js working space - NOT the sRGB hex in rig.sun.hex
         sunInt   the sun's intensity, flash included
         ambCol   the WHOLE non-sun ambient as one linear rgb: ambient + hemisphere sky + anti-sun
                  fill, each weighted by its own intensity and divided by the total, so multiplying
                  a surface by ambCol * ambInt gives that surface's entire non-sun lighting
         ambInt   that total weight (0.6-1.6 by day, 0.7-1.0 at night)
         fogCol   the fog colour in LINEAR space (the sky's haze anchor), whatever the post path
         fogDensity  the exp2 density that matches this scene's linear fog at mid distance, so a
                  shader that wants 1 - exp(-d^2 * k^2) agrees with three.js's smoothstep(near,far)
         wet      the weather's 0..1 */
    sunCol: [1, 0.78, 0.45], sunInt: 2.75,
    ambCol: [0.42, 0.56, 0.86], ambInt: 0.9,
    fogCol: [0.85, 0.68, 0.42], fogDensity: 0.0018,
    wet: 0,
  };

  const api = {
    sun, hemi, amb, fog, dir, fill, rig,
    setExposure(v) { EXPOSURE = v || 1; },

    /**
     * t = time of day, px/py/pz = the point the shadows should cover.
     * env = { sky, flash, wet } - sky is the object sky.update() returned (it carries the horizon
     * colour the fog has to match), flash is the lightning boost 0..1, wet is the rain 0..1.
     */
    update(dt, elapsed, t, px, py, pz, env) {
      sunDirection(t, dir);
      const day = daylight(t);
      const night = nightness(t);
      const elev = sunElevation(t);
      const flash = env && env.flash ? env.flash : 0;
      const wetNow = env && env.wet ? env.wet : 0;

      // ---- the light itself: the sun by day, the moon by night
      if (day > 0.02) {
        const d = dir;
        md.x = d.x; md.y = Math.max(0.24, -d.y); md.z = d.z;
        const l = Math.hypot(md.x, md.y, md.z) || 1;
        md.x /= l; md.y /= l; md.z /= l;
        if (elev < 9) _c1.copy(SUN_LOW).lerp(SUN_GOLD, clamp(elev / 9, 0, 1));
        else _c1.copy(SUN_GOLD).lerp(SUN_HIGH, clamp((elev - 9) / 34, 0, 1));
        sun.color.copy(_c1);
        /* ROUND 12 (W4a) THE STORM IS WET, NOT DEAD. Round 11 greyed the sun 55% and cut its
           intensity by 62%, which took the whole rig down to sunInt 1.26 / ambInt 0.76 against
           2.90 / 0.93 in the clear - a 55% cut - and the home field measured rgb(77.1,55.0,32.7),
           hue 30.1 sat 0.576 lum 58.1: in range on hue and lum, out on sat, and dead brown on the
           picture. W4 wants wet GOLD (hue 20-50, sat 0.30-0.55, lum 45-85), so the sun keeps more of
           its key and greys further, and the cool half of the rig is lifted instead of cut: a wet
           field is a LIT field seen through water, not an unlit one. */
        if (wetNow > 0.01) sun.color.lerp(RAIN_SUN, wetNow * 0.45);
        // 23.3: the warm key stays the warm key. Golden hour (elev 11) lands on 2.75 and noon on
        // 2.9, inside the 2.6-2.9 band, and it is never desaturated - the COOL comes from the
        // hemisphere and the fill, not from weakening the sun.
        sun.intensity = (2.60 + 0.30 * day) * (1 + flash * 2.6) * (1 - wetNow * 0.24);
      } else {
        const d = dir;
        md.x = -d.x; md.y = Math.max(0.3, -d.y); md.z = -d.z;
        const l = Math.hypot(md.x, md.y, md.z) || 1;
        md.x /= l; md.y /= l; md.z /= l;
        sun.color.copy(MOON);
        sun.intensity = 0.42 * night + flash * 1.6;
      }
      if (sunLock) { sun.color.set(sunLock.hex); sun.intensity = sunLock.intensity; }
      if (flash > 0) sun.color.lerp(FLASH, flash * 0.55);

      // ---- shadow box follows the player, snapped to 0.5 m. The fill rides the same box.
      const sx = Math.round(px * 2) / 2, sz = Math.round(pz * 2) / 2;
      if (Math.abs(sx - lastX) > 0.001 || Math.abs(sz - lastZ) > 0.001) {
        lastX = sx; lastZ = sz;
        sun.target.position.set(sx, py, sz);
        sun.position.set(sx + md.x * 190, py + md.y * 190, sz + md.z * 190);
        sun.target.updateMatrixWorld();
        // the fill comes FROM the anti-sun direction: its position is the mirror of the sun's
        // through the player, lifted a little so it rakes the shadow side rather than flat-lighting
        // it. No shadow map, so it costs one uniform per material and nothing else.
        fill.target.position.set(sx, py, sz);
        fill.position.set(sx - md.x * 190, py + Math.max(0.35, md.y * 0.55) * 190, sz - md.z * 190);
        fill.target.updateMatrixWorld();
      }

      // ---- hemisphere: COOL sky at every hour (23.3), warm ground bounce
      hemiSkyColor(elev, _c2);
      hemi.color.copy(_c2);
      hemi.groundColor.copy(HEMI_GROUND_NIGHT).lerp(HEMI_GROUND, 0.25 + 0.75 * day);
      if (wetNow > 0.01) {
        hemi.color.lerp(RAIN_SKY, wetNow * 0.6);
        hemi.groundColor.lerp(RAIN_SKY, wetNow * 0.35);
      }
      /* ROUND 12 (W4a): the cool half of the rig is now LIFTED in a shower instead of cut. The
         hemisphere is the sky's own light on every up-facing surface and the fill is the anti-sun
         side; between them they are the only blue in the frame, and round 11 took 22% and 35% off
         them exactly when the field needed blue to stop being brown. */
      hemi.intensity = (0.62 + 0.43 * day) * (1 + wetNow * 0.16) + flash * 1.4;

      // ---- the cool anti-sun fill: 0.35*day + 0.15, coloured with the hemisphere sky
      fill.color.copy(hemi.color);
      fill.intensity = (0.35 * day + 0.15) * (1 + wetNow * 0.30) + flash * 0.9;

      // ---- ambient: cool, and strong enough at night to read the ground (row 8 wants lum 22-60)
      amb.color.copy(AMB_COOL);
      amb.intensity = (0.10 + 0.62 * night) * (1 - wetNow * 0.4) + wetNow * day * 0.30 + flash * 1.1;

      // ---- fog: EXACTLY the sky's horizon colour at the current phase, every phase (c37). Far
      //      hills therefore melt into gold at golden hour, blue-grey at noon and indigo at night,
      //      and never into white. The horizon colour is already a linear dome value, so it goes
      //      through the same ACES curve the dome uses and lands on the same display pixel.
      const sky = env && env.sky;
      const post = !env || env.post !== false;
      if (fogLock) {
        fog.color.set(fogLock.hex);
      } else if (sky) {
        /* ROUND 8 (DESIGN 26.2): the fog is the horizon anchor LIFTED 4 percent in value (sky.js
           `hazeCol`), not the anchor itself, so the hills melt into the horizon gold a shade bright
           and never sit on a seam. Falls back to `horizon` if an older sky object is passed. */
        _fogC.copy(sky.hazeCol || sky.horizon);
        if (!post) {
          // straight to the canvas: three.js has already tone mapped and sRGB-encoded the fragment,
          // so the fog colour has to arrive in the same space
          EXPOSURE = env.exposure || 1.1;
          acesInto(_fogC);
          _fogC.setRGB(srgbEncode(_fogC.r), srgbEncode(_fogC.g), srgbEncode(_fogC.b));
        }
        fog.color.setRGB(_fogC.r, _fogC.g, _fogC.b);
      } else {
        fog.color.copy(HEMI_SKY_GOLD);
      }
      const wet = env && env.wet ? env.wet : 0;
      /* ---- ROUND 9 (DESIGN 27.5): the frozen contract keys, written EVERY frame. `sun.color`,
         `hemi.color`, `fill.color` and `amb.color` are all in the linear working space already
         (three.js converted them from their sRGB hex at construction), so these are the linear rgb
         arrays crops multiplies by. `ambCol` is the whole non-sun ambient as ONE colour and
         `ambInt` its total weight, so `surface * ambCol * ambInt` is that surface's non-sun light. */
      const aw = amb.intensity + hemi.intensity * 0.60 + fill.intensity * 0.40;
      rig.wet = wet;
      rig.sunInt = sun.intensity;
      rig.sunCol[0] = sun.color.r; rig.sunCol[1] = sun.color.g; rig.sunCol[2] = sun.color.b;
      rig.ambInt = +aw.toFixed(4);
      if (aw > 1e-4) {
        rig.ambCol[0] = (amb.color.r * amb.intensity + hemi.color.r * hemi.intensity * 0.60
          + fill.color.r * fill.intensity * 0.40) / aw;
        rig.ambCol[1] = (amb.color.g * amb.intensity + hemi.color.g * hemi.intensity * 0.60
          + fill.color.g * fill.intensity * 0.40) / aw;
        rig.ambCol[2] = (amb.color.b * amb.intensity
          + hemi.color.b * hemi.intensity * 0.60 + fill.color.b * fill.intensity * 0.40) / aw;
      }
      /* ROUND 5 (23.3). Round 4's `near 55 / far 470` is why the valley does not exist: by 150 m the
         hills, the hedges, the village and the windmill were all gone and 40-55% of every wide frame
         was a featureless cream wall. The haze now STARTS far away and the height falloff above takes
         care of the aerial. Golden 130/820, noon 110/900, night 60/420, storm 45/300. */
      const noon = clamp((elev - 20) / 30, 0, 1);          // 0 at golden hour, 1 by 50 degrees
      fog.near = 130 - 20 * noon - 70 * night - 85 * wet;
      fog.far = 820 + 80 * noon - 400 * night - 520 * wet;
      if (fog.near < 20) fog.near = 20;
      if (fog.far < fog.near + 60) fog.far = fog.near + 60;
      /* `fogCol` is always the LINEAR haze the fog is built from, whether or not the frame is being
         drawn through the composer: when post is off `fog.color` has already been tone mapped and
         sRGB-encoded, and handing that to a shader would double-convert it. `fogDensity` is the
         exp2 density that puts this fog's own mid-distance factor at 0.5, so a shader that wants
         1 - exp(-d^2 k^2) agrees with three.js's smoothstep(near, far, d). */
      {
        const src = (sky && sky.hazeCol) || HEMI_SKY_GOLD;
        rig.fogCol[0] = src.r; rig.fogCol[1] = src.g; rig.fogCol[2] = src.b;
        rig.fogDensity = +(0.8326 / Math.max(20, (fog.near + fog.far) * 0.5)).toFixed(6);
      }

      // ---- refresh `World.lightRig` (23.6 #2) at 4 Hz, not every frame: `getHexString()` and
      //      `toFixed()` allocate, and farmer measured a heap climb back in round 3. Core reads the
      //      rig once a second, so 4 Hz is already four times more often than it needs.
      rigT -= dt;
      if (rigT <= 0) {
        rigT = 0.25;
        rig.sun.hex = '#' + sun.color.getHexString();
        rig.sun.intensity = +sun.intensity.toFixed(3);
        rig.hemiSky = '#' + hemi.color.getHexString();
        rig.hemiGround = '#' + hemi.groundColor.getHexString();
        rig.hemiIntensity = +hemi.intensity.toFixed(3);
        rig.fill.hex = '#' + fill.color.getHexString();
        rig.fill.intensity = +fill.intensity.toFixed(3);
        rig.ambient.hex = '#' + amb.color.getHexString();
        rig.ambient.intensity = +amb.intensity.toFixed(3);
        rig.fog.near = +fog.near.toFixed(1);
        rig.fog.far = +fog.far.toFixed(1);
        rig.fog.hex = '#' + fog.color.getHexString();
        rig.exposure = +(env && env.exposure ? env.exposure : EXPOSURE).toFixed(3);
        // DESIGN 24.5 #3: the shadow half of the contract. core reads these and applies them.
        rig.shadow.extent = sc.right;
        rig.shadow.near = sc.near;
        rig.shadow.far = sc.far;
        rig.shadow.bias = sun.shadow.bias;
        rig.shadow.normalBias = sun.shadow.normalBias;
        rig.shadow.mapSize = sun.shadow.mapSize.x;
      }

      info.day = day; info.night = night; info.elev = elev;
      return info;
    },

    /** debug hooks (core asked for DBG.sun / DBG.fog; these are the world side of them) */
    setSun(hex, intensity) { sunLock = hex == null ? null : { hex, intensity: intensity == null ? 2.6 : intensity }; },
    setFog(near, far, hex) { fogLock = near == null ? null : { near, far, hex }; },
    applyLocks() {
      if (fogLock) { fog.color.set(fogLock.hex); fog.near = fogLock.near; fog.far = fogLock.far; }
    },

    setQuality(q) {
      const size = q === 'low' ? 1024 : 2048;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      }
      sun.castShadow = q !== 'low';
    },
  };
  return api;
}
