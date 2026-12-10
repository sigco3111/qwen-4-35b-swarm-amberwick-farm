// audio.js - every sound in the game is synthesised here, no files (owner: core).
// DESIGN.md section 13.
//
//   Audio.init()            call from a user gesture (click / keydown); makes the context
//   Audio.play('crunch')    one-shot
//   Audio.setWind(0.55) setRain(i, indoor) setEngine(rpm, load) setBirds(0..1)
//   Audio.setCrickets(0..1) setMusic(on) setVolume(v) stopAll()
//
// One AudioContext, one noise buffer, generated once. Continuous beds (wind, rain,
// birds, crickets, engine, music) are built once and only their gains/filters change,
// so nothing is allocated per frame. One-shots are short and rare, which is allowed.
// Every entry point is wrapped: a suspended or missing context is never an error.

import { on } from './bus.js';
import { S } from './state.js';

let ctx = null;              // AudioContext
let master = null;           // everything goes through here
let muffle = null;           // ROUND 5: the indoor lowpass between master and the speakers
let limiter = null;          // ROUND 10 (g10 audio): the soft ceiling, master -> limiter -> muffle
/** ROUND 10 (g10 audio): the ceiling's height. tanh(x/CEIL)*CEIL is bounded by CEIL, so the mix
 *  can never reach the speakers above this, and row G12's "peak < 0.4 at the bell" is a ceiling
 *  the graph guarantees rather than a level anybody has to remember. */
const MIX_CEIL = 0.40;
let outdoor = null;          // ROUND 5: the beds that only exist outside (wind, rain, birds, crickets)
let analyser = null;         // ROUND 5: the clipping meter (DBG.audio().clipping)
let sfxBus = null;
let musicBus = null;
let noiseBuf = null;         // 2 s of white noise, reused by every noise voice
let ready = false;
let failed = false;
let volume = 0.8;
let musicOn = true;

const beds = {};             // wind / rain / birds / crickets / engine nodes

/* ------------------------------------------------ROUND 5 (P1-4): the mix the orchestrator cannot hear
 *
 * `DBG.audio()` is how the mix gets checked without ears. Three things had to become measurable:
 *
 *  1. **indoor muffling** (PROMPT 8). While `World.isIndoor()` is true a 700 Hz lowpass sits on
 *     the master and the outdoor beds drop 8 dB (x0.398), both eased over 0.25 s.
 *  2. **the wind bed follows `S.wind`** - round 4 set it once at the first gesture and never
 *     touched it again, so a storm sounded exactly like a calm morning. `wind:set` (land, 2.5 Hz)
 *     drives it now, with a poll of `S.wind` behind it for when the weather module is missing.
 *  3. **clipping** is measured, not guessed: an AnalyserNode on the master output keeps the peak
 *     of the last second, so `clipping` is true when anything summed past 1.0.
 */

const INDOOR_HZ = 700;         // the master lowpass indoors (PROMPT 8)
const INDOOR_DB = -8;          // the outdoor beds, dB
const INDOOR_MUL = Math.pow(10, INDOOR_DB / 20);      // 0.398
const MUFFLE_TAU = 0.08;       // setTargetAtTime constant: ~0.25 s to settle

let indoor = false;            // the eased state
let indoorWant = false;        // what World.isIndoor() said last
let peakNow = 0;               // the loudest sample since the last window
let peakLast = 0;              // ...and the window before it (what `clipping` reports)
let peakClock = 0;
const clipBuf = (typeof Float32Array !== 'undefined') ? new Float32Array(2048) : null;

/** A ring of the end times of the one-shots that are still sounding (no allocation per shot). */
const VOICE_RING = 64;
const voiceEnds = new Float64Array(VOICE_RING);
let voiceHead = 0;
/** how long each one-shot lives, so `voices` is a real count and not a guess */
const VOICE_LEN = {
  swoosh: 0.35, crunch: 0.30, gather: 0.45, pour: 2.30, coin: 0.30, footstep: 0.22,
  error: 0.22, chime: 1.30, level: 0.70, milestone: 0.90, splash: 0.70, thunder: 4.80,
  firework: 3.40, bell: 4.80, buzz: 0.85, cluck: 0.35, moo: 1.10, bark: 0.35, sheep: 0.55,
  duck: 0.35, caw: 0.45, reel: 0.70,
};

// ------------------------------------------------------------------ setup

/** Create the context. Safe to call many times; only the first does anything. */
export function init() {
  if (ready || failed) return ready;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { failed = true; return false; }
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    // round 5: master -> the indoor lowpass -> the clipping analyser -> the speakers. The
    // lowpass sits at 20 kHz (transparent) until `World.isIndoor()` says otherwise.
    muffle = ctx.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 20000;
    muffle.Q.value = 0.0001;
    // ROUND 10 (g10 audio): **the mix's own filmic shoulder.** DESIGN 28.2 row G12 asks that the
    // bell's rain of 27 000 bits cannot clip the mix, and round 9's measured steady state was peak
    // 0.642 on the master (music 0.5 + birds 0.2 + wind 0.065, summing nearly coherently) - there
    // was no headroom left for a one-shot at all. Two moves together: the two continuous beds come
    // down (music 0.5 -> 0.30, birds/crickets x0.25 -> x0.14 / x0.16), and this waveshaper sits
    // between the master and the indoor lowpass as a SOFT CEILING: y = 0.40 * tanh(x / 0.40). It
    // is linear to within 1 % below 0.2 (the beds and the voices do not notice it), and tanh is
    // bounded by 1, so **no sum - chime + bit rain + thunder - can ever leave the node above 0.40**,
    // which is what row G12 asks for as a number. A DynamicsCompressor was tried first and removed:
    // Chrome's has no lookahead, so a 10 ms chime attack overshot its ceiling by 0.2 anyway
    // (measured 0.488-0.579 post-limiter at the bell).
    limiter = ctx.createWaveShaper();
    {
      const N = 2048, curve = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const x = (i / (N - 1)) * 2 - 1;
        curve[i] = MIX_CEIL * Math.tanh(x / MIX_CEIL);
      }
      limiter.curve = curve;
      limiter.oversample = '2x';
    }
    master.connect(limiter);
    limiter.connect(muffle);
    if (ctx.createAnalyser && clipBuf) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = clipBuf.length * 2;
      muffle.connect(analyser);
      analyser.connect(ctx.destination);
    } else {
      muffle.connect(ctx.destination);
    }
    // round 5: every bed that only exists *outside* goes through one gain, so the indoor pass
    // can drop them 8 dB without touching a single setter
    outdoor = ctx.createGain();
    outdoor.gain.value = 1;
    outdoor.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 1; sfxBus.connect(master);
    musicBus = ctx.createGain(); musicBus.gain.value = 0.0; musicBus.connect(master);
    /* ROUND 16 (T1.6): the golden-hour voice. One warm sustained chord under the pentatonic
       loop that only exists while the sun is low and warm (core's round-15 stretch ask, never
       done). It hangs off musicBus, so M mutes it with everything else and the indoor ease
       already reaches it. Its own gain is the golden amount, eased in scheduleMusic(). */
    goldenBus = ctx.createGain(); goldenBus.gain.value = 0; goldenBus.connect(musicBus);
    noiseBuf = makeNoise();
    buildBeds();
    ready = true;
    // round 5: the 200 ms mix tick - the indoor ease, the wind bed, the rain ramp and the
    // clipping meter. One interval for the lot, and it never throws.
    if (!mixTimer) { try { mixTimer = setInterval(mixTick, 200); } catch (e) { mixTimer = 0; } }
    peakClock = now();
    if (ctx.state === 'suspended' && ctx.resume) {
      const p = ctx.resume();
      if (p && p.catch) p.catch(() => {});
    }
    setMusic(musicOn);
    return true;
  } catch (e) {
    failed = true;
    ctx = null;
    return false;
  }
}

/** Resume a suspended context (browsers suspend until a gesture). */
export function resume() {
  if (!ctx || !ctx.resume) return;
  try {
    const p = ctx.resume();
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* ignore */ }
}

function makeNoise() {
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;         // a little brown tilt, sounds softer
    d[i] = w * 0.7 + last * 3;
  }
  return buf;
}

function now() { return ctx ? ctx.currentTime : 0; }

function noiseSource() {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  return s;
}

function env(gainNode, t, a, d, peak) {
  const g = gainNode.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(0.0001, t);
  g.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
  g.exponentialRampToValueAtTime(0.0001, t + a + d);
}

function tone(type, f0, f1, t, dur, peak, dest) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  const g = ctx.createGain();
  env(g, t, Math.min(0.02, dur * 0.2), dur, peak);
  o.connect(g); g.connect(dest || sfxBus);
  o.start(t); o.stop(t + dur + 0.05);
  return o;
}

// ------------------------------------------------------------------ one-shots (13)

const PLAYERS = {
  swoosh(t) {
    const s = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.exponentialRampToValueAtTime(3000, t + 0.18);
    const g = ctx.createGain();
    env(g, t, 0.02, 0.18, 0.25);
    s.connect(bp); bp.connect(g); g.connect(sfxBus);
    s.start(t); s.stop(t + 0.25);
  },
  /**
   * **ROUND 7 (b127 / DESIGN 25.5 #5): the crunch honours `o.pitch` and `o.gain`, and a big swing
   * gets straw rustle on top.**
   *
   * farmer's call site has been ready since round 6:
   *
   *     const k = Math.min(1, count / 90);
   *     play('crunch', { pitch: 0.88 + k * 0.62, gain: 0.80 + k * 0.55 });
   *
   * `o.gain` already worked - `play()` wraps every voice in a gain node - but `o.pitch` was ignored,
   * so a 6-plant nick and a 90-plant swing were the same sound at the same level. Now:
   *
   *   `o.pitch` (default 1, clamped 0.5-2.5) scales the highpass knee, the four kernel blips and
   *             the rustle band, so a 90-plant cut is brighter and tighter than a 6-plant one.
   *   `o.count` (optional) adds **straw rustle** above 24 plants: a bandpassed noise sweep that
   *             grows with the count. It is the one new node pair and only fires on a big swing, so
   *             the node count of an ordinary cut is exactly what it was in round 6.
   *   **and if `o.count` is not passed, it is read back out of `o.pitch` / `o.gain`.** farmer's
   *   call site has been sending `{ pitch: 0.88 + k*0.62, gain: 0.80 + k*0.55 }` with
   *   `k = min(1, count/90)` since round 6, so the size of the swing is already in the options -
   *   this voice just listens. Inverting either one gives k, and the rustle works with no edit in
   *   `src/farmer/tools.js`.
   *
   * With no `opts` at all the voice is bit-for-bit the round 6 crunch.
   */
  crunch(t, o) {
    const p = (o && typeof o.pitch === 'number' && isFinite(o.pitch))
      ? Math.max(0.5, Math.min(2.5, o.pitch)) : 1;
    let count = (o && typeof o.count === 'number' && isFinite(o.count)) ? o.count : -1;
    if (count < 0 && o) {
      // read the swing size back out of what farmer already sends (see the note above)
      let k = -1;
      if (typeof o.pitch === 'number' && o.pitch >= 0.88) k = (o.pitch - 0.88) / 0.62;
      if (typeof o.gain === 'number' && o.gain >= 0.80) {
        const k2 = (o.gain - 0.80) / 0.55;
        if (k2 > k) k = k2;
      }
      if (k >= 0) count = Math.round(Math.max(0, Math.min(1, k)) * 90);
    }
    if (count < 0) count = 0;
    // the probe: what this voice actually did (see crunchLast above)
    crunchLast.pitch = p;
    crunchLast.gain = (o && typeof o.gain === 'number') ? o.gain : 1;
    crunchLast.count = count;
    crunchLast.rustle = count >= 24;
    crunchLast.hpHz = Math.round(1200 * p);
    crunchLast.at = t;
    crunchLast.n++;
    const s = noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 1200 * p;
    const g = ctx.createGain();
    env(g, t, 0.005, 0.1, 0.3);
    s.connect(hp); hp.connect(g); g.connect(sfxBus);
    s.start(t); s.stop(t + 0.16);
    for (let i = 0; i < 4; i++) {
      tone('square', (900 + Math.random() * 900) * p, 300 * p, t + 0.01 + i * 0.018, 0.02, 0.06);
    }
    // ---- ROUND 7: straw rustle, only on a big swing. One noise source, one bandpass, one gain.
    if (count >= 24) {
      const k = Math.min(1, (count - 24) / 66);                 // 0 at 24 plants, 1 at 90
      const n2 = noiseSource();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 0.9;
      bp.frequency.setValueAtTime(2600 * p, t + 0.02);
      bp.frequency.exponentialRampToValueAtTime(900 * p, t + 0.20);
      const rg = ctx.createGain();
      // a slow attack: the straw arrives AFTER the snap, which is what reads as "a lot of it"
      rg.gain.setValueAtTime(0.0001, t);
      rg.gain.exponentialRampToValueAtTime(0.05 + 0.10 * k, t + 0.055);
      rg.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      n2.connect(bp); bp.connect(rg); rg.connect(sfxBus);
      n2.start(t); n2.stop(t + 0.28);
    }
  },
  gather(t) {
    for (let i = 0; i < 12; i++) {
      const tt = t + i * 0.033;
      const s = noiseSource();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 3;
      bp.frequency.value = 2000 + i * 250;
      const g = ctx.createGain();
      env(g, tt, 0.004, 0.03, 0.12);
      s.connect(bp); bp.connect(g); g.connect(sfxBus);
      s.start(tt); s.stop(tt + 0.06);
    }
  },
  /**
   * The pour into the trailer (PROMPT 12). **ROUND 8 (b127, DESIGN 26.8): it is grain now, not
   * water.** Round 7's pour had 34 kernel ticks evenly spread over 1.05 s - 32 a second - under a
   * noise body that opened from a 420 Hz lowpass to 1500 Hz. That is a *hiss with sprinkles*:
   * a constant-rate sprinkle is water, because water is a continuous stream and grain is not.
   *
   * Two changes, both about rate:
   *
   *  1. **the bed is granular.** The stream body keeps its sweep but gains a 6.5 Hz amplitude
   *     flutter and a bandpass instead of a bare lowpass, so the "stream" itself has grain in it
   *     from the first frame instead of only from the tick layer.
   *  2. **the ticks are rate-scheduled and they SLOW.** Six a second at the top of the pour,
   *     stretching to under two by the end, exactly as a stream thins: the interval between
   *     consecutive kernels grows with the pour's own decay curve. Each tick is a short detuned
   *     noise click with a tiny inharmonic ring under it, so it reads as a kernel hitting a
   *     metal trailer floor and not as a hi-hat. Eleven ticks in 1.5 s instead of 34, which is
   *     also two thirds fewer nodes.
   *
   * The pile thump (3) and round 7's four pentatonic blips (4) are unchanged - they are the
   * "the trailer is filling" event layer and the brief did not ask for them to move.
   */
  pour(t) {
    // 1. the stream itself: noise through a bandpass that opens as it falls, with a flutter
    const s = noiseSource();
    const bp0 = ctx.createBiquadFilter();
    bp0.type = 'bandpass'; bp0.Q.value = 0.8;
    bp0.frequency.setValueAtTime(520, t);
    bp0.frequency.linearRampToValueAtTime(1700, t + 1.1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.20, t + 0.18);
    g.gain.setValueAtTime(0.20, t + 0.95);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.40);
    // the flutter: grain in the stream, not a constant hiss (6.5 Hz, 35 % deep)
    const fl = ctx.createOscillator();
    fl.type = 'sine'; fl.frequency.value = 6.5;
    const flg = ctx.createGain(); flg.gain.value = 0.07;
    fl.connect(flg); flg.connect(g.gain);
    fl.start(t); fl.stop(t + 1.45);
    s.connect(bp0); bp0.connect(g); g.connect(sfxBus);
    s.start(t); s.stop(t + 1.45);
    // 2. ROUND 8: **the granular bed - six detuned ticks a second that slow as the stream thins.**
    //    The interval grows as 1/(1-k)^1.6 over the pour, so the rate falls from POUR_RATE0 to
    //    about POUR_RATE1 and the schedule itself is the proof (DBG.audio().pour publishes it).
    const POUR_DUR = 1.40, POUR_RATE0 = 6, POUR_RATE1 = 1.8;
    const gaps = [];
    let tt = t + 0.05;
    let k = 0;
    let guard = 0;
    while (tt < t + POUR_DUR - 0.06 && guard++ < 64) {
      k = Math.max(0, Math.min(1, (tt - t) / POUR_DUR));
      const rate = POUR_RATE0 + (POUR_RATE1 - POUR_RATE0) * Math.pow(k, 1.4);
      const gap = 1 / rate;
      gaps.push(Math.round(gap * 1000));
      const n = noiseSource();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 5 + Math.random() * 3;
      const f = 1400 + Math.random() * 2400;
      bp.frequency.value = f;
      const kg = ctx.createGain();
      // a kernel is quiet at the top of the pour (the stream is far from the floor) and closer
      // as it thins, but never louder than the first ones
      env(kg, tt, 0.002, 0.030 + Math.random() * 0.02, 0.070 * (0.75 + 0.25 * k));
      n.connect(bp); bp.connect(kg); kg.connect(sfxBus);
      n.start(tt); n.stop(tt + 0.09);
      // and a tiny inharmonic ring under the click, so it has a body: metal, not a hi-hat
      tone('sine', f * 0.5, f * 0.42, tt, 0.045, 0.020);
      tt += gap * (0.85 + Math.random() * 0.3);
    }
    pourLast.ticks = gaps.length;
    pourLast.rateHz = [POUR_RATE0, POUR_RATE1];
    pourLast.gaps = gaps;
    pourLast.dur = +(gaps.length ? (gaps.reduce((a, b) => a + b, 0) / 1000).toFixed(2) : 0);
    pourLast.at = now();
    pourLast.n++;
    // 3. the pile: a soft low body that swells while the trailer fills
    const o = ctx.createOscillator();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(64, t + 1.3);
    const olp = ctx.createBiquadFilter();
    olp.type = 'lowpass'; olp.frequency.value = 260;
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.11, t + 0.35);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
    o.connect(olp); olp.connect(og); og.connect(sfxBus);
    o.start(t); o.stop(t + 1.4);
    // 4. ROUND 7 (b127): **four detuned blips riding the rising stream.** Round 6's pour was all
    //    noise, so it had no pitch and no event in it - you could not hear the trailer fill. These
    //    are short filtered-noise "tk" bursts on a rising pentatonic run (one every ~0.26 s), each
    //    a bandpass whose centre climbs, so the ear hears the pile growing. They are the same shape
    //    as the coin's strike, quieter, and they sit UNDER the kernel ticks rather than over them.
    const BL = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < BL.length; i++) {
      const tt = t + 0.16 + i * 0.26;
      const n = noiseSource();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 7;
      bp.frequency.setValueAtTime(BL[i] * 1.6, tt);
      bp.frequency.exponentialRampToValueAtTime(BL[i] * 2.6, tt + 0.09);
      const bg = ctx.createGain();
      env(bg, tt, 0.006, 0.10, 0.085 - i * 0.008);
      n.connect(bp); bp.connect(bg); bg.connect(sfxBus);
      n.start(tt); n.stop(tt + 0.14);
      // and a sine a fifth under it, so the blip has a body and not just a click
      tone('sine', BL[i] * 0.5, BL[i] * 0.5, tt, 0.11, 0.045);
    }
  },
  /**
   * **ROUND 7 (b127): the coin tick gets body.** Round 6 was two sine blips - a "tick", not a coin.
   * Now it is a strike transient plus **four detuned partials** (a real coin is inharmonic: 1.00,
   * 1.71, 2.13, 2.92 of the fundamental) over a short noise click, so it reads as metal and not as a
   * UI beep. Six nodes, all short, and `opts.gain` still scales the whole thing from `play()`.
   */
  coin(t) {
    // the strike: a 6 ms noise click through a highpass
    const s = noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 3200;
    const cg = ctx.createGain();
    env(cg, t, 0.002, 0.03, 0.16);
    s.connect(hp); hp.connect(cg); cg.connect(sfxBus);
    s.start(t); s.stop(t + 0.05);
    // the four inharmonic partials, the two lower ones ringing longer
    const F = 1240;
    const R= [1.00, 1.71, 2.13, 2.92], D = [0.16, 0.11, 0.085, 0.06], A = [0.20, 0.13, 0.09, 0.06];
    for (let i = 0; i < 4; i++) {
      tone('sine', F * R[i], F * R[i], t + i * 0.004, D[i], A[i]);
    }
    // and the second, higher tick round 6 had - kept, so the two-note shape survives
    tone('sine', 1860, 1860, t + 0.055, 0.07, 0.12);
  },
  error(t) { tone('square', 140, 110, t, 0.16, 0.16); },
  footstep(t, o) {
    const p = (o && o.pitch) || (1 + (Math.random() * 0.16 - 0.08));
    const s = noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 500 * p;
    const g = ctx.createGain();
    env(g, t, 0.004, 0.06, 0.16);
    s.connect(lp); lp.connect(g); g.connect(sfxBus);
    s.start(t); s.stop(t + 0.1);
  },
  chime(t) {                                    // golden ear: bright FM bell
    const car = ctx.createOscillator();
    car.type = 'sine'; car.frequency.value = 1560;
    const mod = ctx.createOscillator();
    mod.type = 'sine'; mod.frequency.value = 1560 * 2.01;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(900, t);
    mg.gain.exponentialRampToValueAtTime(1, t + 0.5);
    mod.connect(mg); mg.connect(car.frequency);
    const g = ctx.createGain();
    env(g, t, 0.005, 0.8, 0.20);
    car.connect(g); g.connect(sfxBus);
    car.start(t); mod.start(t);
    car.stop(t + 0.9); mod.stop(t + 0.9);
  },
  level(t) { arp(t, [523.25, 659.25, 783.99, 1046.5], 0.5, 0.16); },
  milestone(t) { arp(t, [523.25, 659.25, 783.99, 1046.5, 1318.5], 0.7, 0.20); },
  splash(t) {
    const s = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 0.8;
    const g = ctx.createGain();
    env(g, t, 0.01, 0.25, 0.22);
    s.connect(bp); bp.connect(g); g.connect(sfxBus);
    s.start(t); s.stop(t + 0.3);
  },
  /**
   * Thunder (round 2): a *slow* attack - the rumble builds for 0.4 s, cracks, then rolls
   * away for three seconds over a sinking sub. land plays it 0.4-1.2 s after the flash.
   */
  thunder(t) {
    const s = noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, t);
    lp.frequency.exponentialRampToValueAtTime(70, t + 3.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.40);          // slow attack: the rumble arrives
    g.gain.exponentialRampToValueAtTime(0.46, t + 0.72);     // then the crack
    g.gain.exponentialRampToValueAtTime(0.0001, t + 3.6);    // and it rolls away
    s.connect(lp); lp.connect(g); g.connect(sfxBus);
    s.start(t); s.stop(t + 3.7);
    // the sub you feel more than hear
    tone('sine', 54, 26, t + 0.05, 2.9, 0.22);
    tone('sine', 37, 21, t + 0.22, 3.1, 0.16);
    // a few close ticks on top, so it is not one smooth blob
    for (let i = 0; i < 5; i++) {
      const tt = t + 0.05 + Math.random() * 0.5;
      const n = noiseSource();
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
      bp.frequency.value = 300 + Math.random() * 900; bp.Q.value = 1.1;
      const ng = ctx.createGain();
      env(ng, tt, 0.006, 0.12, 0.10);
      n.connect(bp); bp.connect(ng); ng.connect(sfxBus);
      n.start(tt); n.stop(tt + 0.18);
    }
  },
  /**
   * A firework (PROMPT 12, round 3 pass): whistle up, burst, then the crackle tail. `opts.dist`
   * (metres) darkens and softens it for the village on the horizon; `opts.size` 0.6-1.4 scales
   * the burst. Used by the win and by land's village evenings.
   */
  firework(t, o) {
    const dist = (o && o.dist) || 0;
    const size = (o && o.size) || 1;
    const far = Math.max(0, Math.min(1, dist / 400));          // 0 near, 1 across the valley
    const launch = 0.55 + far * 0.5;                            // the whistle is longer from far
    const boomAt = t + launch;
    const peak = (0.30 - far * 0.16) * size;
    // ROUND 13 (C5): record what the voice did, for `DBG.audio().firework`
    fwLast.dist = dist; fwLast.size = +size.toFixed(2); fwLast.launch = +launch.toFixed(2);
    fwLast.peak = +peak.toFixed(3); fwLast.at = now(); fwLast.n++;
    // the whistle: a sine that climbs, with a little noise on top
    const w = ctx.createOscillator();
    w.type = 'sine';
    w.frequency.setValueAtTime(420 + Math.random() * 120, t);
    w.frequency.exponentialRampToValueAtTime(1500 + Math.random() * 700, boomAt);
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.0001, t);
    wg.gain.exponentialRampToValueAtTime(0.035 * (1 - far * 0.6), boomAt - 0.05);
    wg.gain.exponentialRampToValueAtTime(0.0001, boomAt + 0.05);
    w.connect(wg); wg.connect(sfxBus);
    w.start(t); w.stop(boomAt + 0.1);
    // the burst: a low thump plus the air
    const n = noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600 - far * 1800, boomAt);
    lp.frequency.exponentialRampToValueAtTime(180, boomAt + 0.5);
    const bg = ctx.createGain();
    env(bg, boomAt, 0.006, 0.42 + far * 0.5, peak);
    n.connect(lp); lp.connect(bg); bg.connect(sfxBus);
    n.start(boomAt); n.stop(boomAt + 1.1);
    tone('sine', 150 - far * 60, 42, boomAt, 0.42 + far * 0.4, peak * 0.8);
    // the crackle: 26 tiny ticks that spatter out over the next second and a half
    const cracks = 18 + ((Math.random() * 12) | 0);
    for (let i = 0; i < cracks; i++) {
      const tt = boomAt + 0.06 + Math.pow(Math.random(), 0.7) * (0.9 + far * 0.8);
      const c = noiseSource();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.Q.value = 3 + Math.random() * 4;
      bp.frequency.value = (1400 + Math.random() * 3200) * (1 - far * 0.35);
      const cg = ctx.createGain();
      env(cg, tt, 0.002, 0.03 + Math.random() * 0.03, (0.055 - far * 0.03) * size);
      c.connect(bp); bp.connect(cg); cg.connect(sfxBus);
      c.start(tt); c.stop(tt + 0.09);
    }
  },
  /**
   * The Big Harvest bell (PROMPT 5 and 12, round 4 pass, b61): **a ridge bell, not a chime.**
   * DESIGN 22.6.4 and farmer's round 3 request ask for a 110-160 Hz fundamental, two or three
   * inharmonic partials, a 0.01 s attack, a 2.5-3.5 s decay and gain 0.5. Round 3 had 96 Hz with
   * five partials and a 4.2 s tail, which read as a church carillon.
   *
   *   hum   128 Hz   (the strike tone, decay 3.4 s)
   *   prime 1.99 x   (255 Hz, inharmonic on purpose - a real bell is not a harmonic series)
   *   tierce 2.74 x  (351 Hz)
   *   nominal 4.11 x (526 Hz, the "ring" you hear across the valley)
   *
   * plus the strike clack (a bandpassed noise burst, 0.01 s) and a very quiet 6.7x shimmer that
   * fades last. The whole voice peaks at 0.5, so `play('bell')` is already at the level the
   * brief asks for and `opts.gain` only scales it.
   */
  bell(t, o) {
    const gain = (o && typeof o.gain === 'number') ? o.gain : 1;
    const f0 = 128 * ((o && o.pitch) || 1);
    const PARTS = [
      { r: 1.00, p: 1.00, d: 3.4 },
      { r: 1.99, p: 0.62, d: 3.0 },
      { r: 2.74, p: 0.34, d: 2.6 },
      { r: 4.11, p: 0.26, d: 2.5 },
    ];
    // ROUND 13 (C5): record what the voice did, for `DBG.audio().bell`
    bellLast.gain = gain;
    bellLast.hz = PARTS.map((P) => Math.round(f0 * P.r)).join('/');
    bellLast.peak = +(0.5 * gain).toFixed(3);
    bellLast.at = now();
    bellLast.n++;
    for (let i = 0; i < PARTS.length; i++) {
      const P = PARTS[i];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      // every partial starts a cent or two sharp and settles: the beating of a real bell
      osc.frequency.setValueAtTime(f0 * P.r * 1.005, t);
      osc.frequency.exponentialRampToValueAtTime(f0 * P.r, t + 0.3);
      const g = ctx.createGain();
      // ROUND 10 (g10 audio): 0.5 -> 0.40. The chime was the loudest single voice in the mix and
      // row G12 wants the whole mix under 0.4 at the bell; with the beds at 0.30/0.14 and the
      // limiter above, 0.40 lands the chime at ~0.32 post-master and still the loudest thing there.
      const peak = 0.40 * gain * P.p;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.01);      // 0.01 s attack
      g.gain.exponentialRampToValueAtTime(peak * 0.30, t + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0001, t + P.d);     // 2.5-3.4 s decay
      osc.connect(g); g.connect(sfxBus);
      osc.start(t); osc.stop(t + P.d + 0.1);
    }
    // the strike: a metal clack on top of the hum (this is what makes it read as bronze)
    const s = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(2600, t);
    bp.frequency.exponentialRampToValueAtTime(760, t + 0.1);
    const sg = ctx.createGain();
    env(sg, t, 0.001, 0.11, 0.22 * gain);
    s.connect(bp); bp.connect(sg); sg.connect(sfxBus);
    s.start(t); s.stop(t + 0.18);
    // the shimmer: a very quiet high ring that fades last
    const sh = ctx.createOscillator();
    sh.type = 'sine'; sh.frequency.value = f0 * 6.7;
    const shg = ctx.createGain();
    env(shg, t + 0.05, 0.3, 2.4, 0.014 * gain);
    sh.connect(shg); shg.connect(sfxBus);
    sh.start(t); sh.stop(t + 2.9);
  },
  /**
   * The bees (round 4, b61, life's request): a soft 90-140 Hz saw with a slow amplitude wobble.
   * 0.7 s, gain 0.12, and life may scale it with `opts.gain` (the hives call
   * `Audio.play('buzz', { gain: 0.22 })` when the player is within 30 m of a hive). A no-op when
   * the audio context is not up, which is why life could call it all round without a stub.
   */
  /**
   * **ROUND 8 (b127, DESIGN 26.8): the bee buzz, rebuilt - and the reason it was inaudible.**
   *
   * Round 4 wrote a 96-136 Hz single saw with a 5.5 Hz wobble and life has been calling it every
   * 1.1-2.4 s since. It was silent for two reasons, and both are fixed here:
   *
   *  1. **the gain was applied twice.** `play()` already puts `opts.gain` on a gain node in front of
   *     the voice; `PLAYERS.buzz` then multiplied by `o.gain` AGAIN inside itself. Life attenuates
   *     with `0.26 * (1 - d/30)^2`, so at 10 m it sent 0.115 and the voice made it 0.115 * 0.115 *
   *     0.12 = **0.0016** - about -56 dB, i.e. nothing. The voice no longer touches `o.gain`; it is
   *     `play()`'s job and only `play()`'s job (the same contract `crunch` and the animals follow).
   *  2. **96-136 Hz is not a bee.** A honeybee's wingbeat is 200-250 Hz. The round 4 voice was a
   *     low motor hum under the wind bed.
   *
   * What it is now, per DESIGN 26.8: **three sawtooth partials at 210 / 236 / 262 Hz** - the gaps
   * (26 and 22 Hz) beat against each other inside one bandpass and that beating IS the buzz -
   * through a bandpass at 1.9 kHz Q 1.1 so it has a body and not just a whistle, an **LFO at
   * 7-9 Hz on the amplitude** (the wingbeat flutter), and a short attack/release so it never
   * clicks. `o.pitch` (life sends 0.92-1.1) scales all three partials.
   *
   * Distance and pan: `play()` pans from `opts.pan`, or from `opts.pos` when the caller sends a
   * world point and no pan (the thunder rule, now general). `o.dist` in metres attenuates INSIDE the
   * voice with `1/(1 + dist/9)` - 9 m is half level, which is a bee's ear - and a caller that sends
   * `dist` need not pre-attenuate `gain` at all. Life's own pre-attenuated `gain` still works
   * unchanged; it is simply no longer squared.
   */
  buzz(t, o) {
    const dur = 0.85;
    const pitch = (o && typeof o.pitch === 'number' && isFinite(o.pitch))
      ? Math.max(0.5, Math.min(2, o.pitch)) : 1;
    const dist = (o && typeof o.dist === 'number' && isFinite(o.dist) && o.dist >= 0) ? o.dist : -1;
    // the voice's own ceiling. play()'s gain node scales it; at life's 0.115 (10 m) this lands
    // near 0.03, which is a bee in a field and not a bee in your ear.
    const peak = 0.30 * (dist >= 0 ? 1 / (1 + dist / BUZZ_DIST_K) : 1);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900 * pitch;
    bp.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.10);
    // ...and the envelope fades it out before the flutter can click
    const eg = ctx.createGain();
    eg.gain.setValueAtTime(1, t);
    eg.gain.setValueAtTime(1, t + dur - 0.22);
    eg.gain.linearRampToValueAtTime(0.0001, t + dur);
    bp.connect(g); g.connect(eg); eg.connect(sfxBus);
    const hz = [210, 236, 262];
    for (let i = 0; i < 3; i++) {
      const o1 = ctx.createOscillator();
      o1.type = 'sawtooth';
      const f = hz[i] * pitch;
      o1.frequency.setValueAtTime(f, t);
      // each partial drifts a little on its own, so the cluster never locks into a chord
      o1.frequency.linearRampToValueAtTime(f * (0.97 + Math.random() * 0.06), t + dur);
      const og = ctx.createGain();
      og.gain.value = peak * (i === 1 ? 0.55 : 1) / 2.2;
      o1.connect(og); og.connect(bp);
      o1.start(t); o1.stop(t + dur + 0.02);
    }
    // the wingbeat: 7-9 Hz on the amplitude, plus a slow 1.9 Hz drift so two consecutive
    // calls do not sound like the same bee twice
    const lfoHz = 7 + Math.random() * 2;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine'; lfo.frequency.value = lfoHz;
    const lg = ctx.createGain(); lg.gain.value = peak * 0.45;
    lfo.connect(lg); lg.connect(g.gain);
    const lfo2 = ctx.createOscillator();
    lfo2.type = 'sine'; lfo2.frequency.value = 1.6 + Math.random() * 0.8;
    const lg2 = ctx.createGain(); lg2.gain.value = peak * 0.30;
    lfo2.connect(lg2); lg2.connect(g.gain);
    lfo.start(t); lfo.stop(t + dur + 0.02);
    lfo2.start(t); lfo2.stop(t + dur + 0.02);
    // the probe (see buzzLast): what the voice actually did, so life's call is a number
    buzzLast.gain = (o && typeof o.gain === 'number') ? +o.gain.toFixed(3) : 1;
    buzzLast.pitch = +pitch.toFixed(3);
    buzzLast.dist = dist;
    buzzLast.att = +(dist >= 0 ? 1 / (1 + dist / BUZZ_DIST_K) : 1).toFixed(3);
    buzzLast.pan = (o && typeof o.pan === 'number') ? +o.pan.toFixed(2)
      : ((o && o.pos) ? +panOfPoint(o.pos).toFixed(2) : 0);
    buzzLast.lfoHz = +lfoHz.toFixed(2);
    buzzLast.hz = hz.map((h) => Math.round(h * pitch)).join('/');
    buzzLast.pos = !!(o && o.pos);
    buzzLast.at = now();
    buzzLast.n++;
  },
  // animals (2-3 bandpassed saws with a pitch envelope)
  cluck(t) { animal(t, 700, 1100, 0.09, 3, 0.10); },
  moo(t) { animal(t, 180, 120, 0.9, 2, 0.20); },
  bark(t) { animal(t, 420, 260, 0.14, 3, 0.18); },
  sheep(t) { animal(t, 500, 380, 0.35, 2, 0.13); },
  duck(t) { animal(t, 620, 420, 0.12, 4, 0.11); },
  caw(t) { animal(t, 900, 500, 0.18, 5, 0.14); },
  /**
   * The combine reel (round 3 will call it every time the header turns over): a short
   * mechanical thrum - a low saw, a metallic ring and a burst of straw noise.
   */
  reel(t) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(96, t);
    o.frequency.exponentialRampToValueAtTime(72, t + 0.34);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 620; lp.Q.value = 3;
    const g = ctx.createGain();
    env(g, t, 0.03, 0.34, 0.13);
    o.connect(lp); lp.connect(g); g.connect(sfxBus);
    o.start(t); o.stop(t + 0.42);
    tone('square', 1180, 940, t + 0.02, 0.10, 0.030);          // the reel bars
    const s = noiseSource();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2600, t);
    bp.frequency.exponentialRampToValueAtTime(900, t + 0.3);
    bp.Q.value = 1.4;
    const ng = ctx.createGain();
    env(ng, t, 0.02, 0.30, 0.055);                             // straw through the teeth
    s.connect(bp); bp.connect(ng); ng.connect(sfxBus);
    s.start(t); s.stop(t + 0.36);
  },
};

/**
 * ROUND 6 (b105): the list of one-shots the synthesiser can play, frozen once at module load.
 * `DBG.audio().names` returns it, so PROMPT 12's checklist is a list anybody can read instead of
 * a claim: swoosh, crunch, gather, pour, coin, footstep, error, chime, level, milestone, splash,
 * thunder, firework, bell, buzz, cluck, moo, bark, sheep, duck, caw, reel.
 */
const VOICE_NAMES = Object.freeze(Object.keys(PLAYERS));

function arp(t, freqs, spread, peak) {
  const n = freqs.length;
  for (let i = 0; i < n; i++) {
    const tt = t + (i / n) * spread;
    tone('triangle', freqs[i], freqs[i], tt, 0.35, peak);
    tone('sine', freqs[i] * 2, freqs[i] * 2, tt, 0.2, peak * 0.3);
  }
}

function animal(t, f0, f1, dur, bands, peak) {
  for (let i = 0; i < bands; i++) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0 * (1 + i * 0.06), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * (1 + i * 0.05)), t + dur);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f0 * (1.4 + i * 1.7);
    bp.Q.value = 4;
    const g = ctx.createGain();
    env(g, t, dur * 0.15, dur, peak / bands);
    o.connect(bp); bp.connect(g); g.connect(sfxBus);
    o.start(t); o.stop(t + dur + 0.05);
  }
}

/* ------------------------------------------------ROUND 6 (row 8): distant thunder
   PROMPT 8 asks for "thunder and lightning" and the round 6 brief asks for the thunder to be
   **panned and delayed by the distance to the strike**. Land's storm puts the bolt 260 m out and
   95 m up (a 277 m slant) and calls `Audio.play('thunder')` 0.4-1.2 s later with no numbers, so
   the voice now takes them:

     Audio.play('thunder', { dist: 277 })                 // 0.81 s late, and 1/(1+277/420) as loud
     Audio.play('thunder', { dist: 1200, pos: boltPos })  // 3.5 s late, panned to the strike's side

   `dist` is metres from the player, `pos` is a `{x, z}` world point (the pan is then computed from
   the player's own view, exactly like the animals'), `pan` overrides both. With no `dist` the
   voice behaves exactly as it did in round 5 - no delay, no attenuation - so nothing that already
   works changes. `DBG.audio().thunder` reports the last one so the delay and the pan can be proved
   from the console instead of by ear. */

/** the speed of sound, m/s */
const SOUND_SPEED = 343;
/** a strike further than this is not worth more than 4 s of delay (1370 m) */
const THUNDER_MAX_DELAY = 4;
/** how fast the level falls with distance: 1/(1 + dist/DIST_K). 420 m is about half level. */
const THUNDER_DIST_K = 420;

/** the last thunder, for `DBG.audio().thunder` (a reused object, never reallocated) */
const thunderLast = { dist: -1, delay: 0, pan: 0, gain: 1, at: 0, explicit: false };

/**
 * ROUND 7 (b127): the last `crunch`, so "the crunch honours `o.pitch` and `o.gain`" is a number in
 * `DBG.audio().crunch` and not a claim. `pitch`/`gain` are what the caller sent (1 when it sent
 * nothing), `count` is the swing size the voice worked with - passed in as `o.count` or read back
 * out of the pitch/gain pair - and `rustle` is true when the straw layer fired (24 plants or more).
 * A reused object; `play()` never allocates for it.
 */
const crunchLast = { pitch: 1, gain: 1, count: 0, rustle: false, hpHz: 0, at: 0, n: 0 };

/**
 * ROUND 8 (b127): the last bee buzz, for `DBG.audio().buzz`. A bee is the one voice in the game
 * that life calls on a timer from a moving emitter, so "is it in the mix, how loud, from which
 * side" has to be readable from the console: `gain`/`pan`/`pitch` as the caller sent them, `dist`
 * -1 when it sent none, `att` the attenuation the voice applied, `hz` the three partials it is
 * actually sounding and `lfoHz` the wingbeat flutter. Reused object, never reallocated.
 */
const buzzLast = { gain: 1, pitch: 1, dist: -1, att: 1, pan: 0, lfoHz: 0, hz: '210/236/262', pos: false, at: 0, n: 0 };

/** ROUND 8: how fast the bee buzz falls with distance - 9 m is half level, a bee's own ear. */
const BUZZ_DIST_K = 9;

/**
 * ROUND 8: the voices that pan themselves from `opts.pos` when the caller sends a point and no
 * `pan`. Thunder has had this since round 6 with its own delay maths; the bees join it in round 8.
 * A voice NOT in here keeps panning only on an explicit `opts.pan`, so nothing changes for them.
 */
const POS_PAN = { buzz: 1 };

/**
 * ROUND 8 (b127): the last sale pour, for `DBG.audio().pour`. The pour is the one voice whose
 * *texture* changed this round - a rate-scheduled granular bed whose ticks slow as the stream
 * thins - so the schedule is published, not just the fact that it played: `ticks` how many,
 * `rateHz` the first and last tick rate, `gaps` the interval between consecutive ticks in ms
 * (a rising list is the proof that it slows) and `dur` the length of the bed.
 */
const pourLast = { ticks: 0, rateHz: [0, 0], gaps: [], dur: 0, at: 0, n: 0 };

/* ROUND 13 (C5): the bell and the firework had no counter, so "the chime and the fireworks fire"
   could only be argued from a screenshot of a silent medium. They join `crunch`/`pour`/`buzz` and
   `DBG.audio()` publishes them: `hz` are the partials the voice actually scheduled, `peak` the
   level it was built at, `dist`/`size` what the caller sent, `n` how many times it has run. */
const bellLast = { hz: '128/255/351/526', peak: 0.5, gain: 1, at: 0, n: 0, n_plants: 0 };
const fwLast = { dist: 0, size: 1, launch: 0, peak: 0, hz: '420->1500', at: 0, n: 0, volley: 0 };

/** Stereo pan of a world point against the player's own view (the same maths as `animal:sound`). */
function panOfPoint(pos) {
  const me = S.player && S.player.pos;
  if (!pos || !me || typeof pos.x !== 'number') return 0;
  const dx = pos.x - me.x, dz = (typeof pos.z === 'number' ? pos.z : me.z) - me.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 0.5) return 0;
  const yaw = S.player.yaw || 0;
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);      // the player's right-hand side
  return Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d));
}

/**
 * Play a one-shot.
 * @param {string} name one of PLAYERS
 * @param {{pitch?:number, gain?:number, pan?:number, dist?:number, pos?:{x:number,z:number}}} [opts]
 *        `gain` multiplies the voice (animals use it for the distance falloff), `pan` -1 left ..
 *        +1 right, `dist` metres to the strike (thunder only) and `pos` its world point.
 */
export function play(name, opts) {
  if (!ready || !ctx || failed) return;
  const fn = PLAYERS[name];
  if (!fn) return;
  try {
    if (ctx.state === 'suspended') resume();
    let gain = (opts && typeof opts.gain === 'number') ? Math.max(0, Math.min(4, opts.gain)) : 1;
    let pan = (opts && typeof opts.pan === 'number') ? Math.max(-1, Math.min(1, opts.pan)) : 0;
    let delay = 0;
    // ---- round 6: the distance to the strike, when the caller knows it
    if (name === 'thunder') {
      const dist = (opts && typeof opts.dist === 'number' && isFinite(opts.dist) && opts.dist >= 0)
        ? opts.dist : -1;
      if (dist >= 0) {
        delay = Math.min(THUNDER_MAX_DELAY, dist / SOUND_SPEED);
        gain *= 1 / (1 + dist / THUNDER_DIST_K);
        if (pan === 0 && opts && opts.pos) pan = panOfPoint(opts.pos);
      }
      thunderLast.dist = dist;
      thunderLast.delay = +delay.toFixed(2);
      thunderLast.pan = +pan.toFixed(2);
      thunderLast.gain = +gain.toFixed(3);
      thunderLast.at = now();
      thunderLast.explicit = dist >= 0;
    }
    let tail = sfxBus;                       // where the voice connects
    // ROUND 8 (b127): the thunder rule, made general. Any voice whose caller sends a world point
    // and no explicit pan is panned from that point, against the player's own view - the bees send
    // `pos` from round 8 on, and the animals have always done this maths inside their own voice.
    if (pan === 0 && opts && opts.pos && POS_PAN[name]) pan = panOfPoint(opts.pos);
    if (gain !== 1 || pan !== 0) {
      const g = ctx.createGain();
      g.gain.value = gain;
      g.connect(sfxBus);
      tail = g;
      if (pan !== 0 && ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        p.connect(g);
        tail = p;
      }
    }
    const save = sfxBus;
    sfxBus = tail;
    const t0 = now() + 0.001 + delay;
    fn(t0, opts);
    sfxBus = save;
    // round 5: keep the voice ring so DBG.audio().voices is a real count (no allocation: the
    // ring is a fixed Float64Array and one slot is overwritten per shot)
    voiceEnds[voiceHead] = t0 + (VOICE_LEN[name] || 0.6);
    voiceHead = (voiceHead + 1) % VOICE_RING;
    if (tail !== save) {
      // the temporary nodes go away once the longest voice has finished (the bell is 4.2 s)
      const d = tail;
      try { setTimeout(() => { try { d.disconnect(); } catch (e) { /* ignore */ } }, 5200); } catch (e) { /* ignore */ }
    }
  } catch (e) { /* audio must never break the game */ }
}

/**
 * A volley of fireworks (round 3): the win screen and the village evenings. Everything is
 * scheduled from here so a caller fires one event and the sky does the rest.
 * @param {number} n how many shells (1-24)
 * @param {{dist?:number, span?:number, spread?:number, size?:number}} [opts]
 *        `dist` metres across the valley (0 = right above the farm), `span` seconds to spread
 *        them over, `spread` -1..1 stereo spread.
 * @returns {number} how many were scheduled
 */
export function volley(n, opts) {
  if (!ready && !init()) return 0;
  const o = opts || {};
  const count = Math.max(1, Math.min(24, (n | 0) || 6));
  const span = Math.max(0.2, o.span || 3.2);
  const dist = o.dist || 0;
  const spread = (typeof o.spread === 'number') ? o.spread : 0.6;
  fwLast.volley = count;                       // ROUND 13 (C5): how many shells this volley threw
  for (let i = 0; i < count; i++) {
    const at = Math.random() * span;
    const size = (o.size || 1) * (0.7 + Math.random() * 0.7);
    const pan = (Math.random() * 2 - 1) * spread;
    try {
      setTimeout(() => { play('firework', { dist, size, pan }); }, at * 1000);
    } catch (e) { /* ignore */ }
  }
  return count;
}

// ------------------------------------------------------------------ continuous beds

function buildBeds() {
  // wind: noise through a bandpass, gain by S.wind.strength, plus a slow gust LFO
  {
    const s = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 380; bp.Q.value = 0.7;
    const g = ctx.createGain(); g.gain.value = 0;
    const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 0.13;
    const lg = ctx.createGain(); lg.gain.value = 0;
    lfo.connect(lg); lg.connect(g.gain);
    s.connect(bp); bp.connect(g); g.connect(outdoor);   // round 5: an outdoor bed
    s.start(); lfo.start();
    beds.wind = { g, lfo: lg, src: s, bp, level: 0 };
  }
  /* Rain: noise through a BODY lowpass (the storm's weight) into a MUFFLE lowpass (indoors and
     outdoors), plus a brighter outdoor layer and individual droplets.
     ROUND 19 (W2) SPLIT THE ONE FILTER INTO TWO. It used to be a single `lp` that did both jobs -
     4000 Hz in rain, 2400 Hz in a storm, 700 Hz indoors - so `DBG.audio().rainLpHz` read 2400
     outside a storm and row W2 ("outside it >= 12000, indoors 800-8000") could never pass without
     throwing away round 9's storm body. Now:
       `body` shapes the noise exactly as round 9 did (4000 rain / 2400 storm) and never moves
              indoors, because a wall does not change what rain sounds like, only how much;
       `lp`   is the MUFFLE the row measures - 16 kHz outdoors (transparent, above the noise's
              energy) and 1000 Hz indoors, on top of the master's own 700 Hz indoor pass.
     The chain is body -> g <- hi, then g -> lp -> master, so the muffle catches the body and the
     hiss together and `rainLpHz` is one honest number for "how muffled is the rain". */
  {
    const s = noiseSource();
    const body = ctx.createBiquadFilter();
    body.type = 'lowpass'; body.frequency.value = 4000;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 16000;
    const g = ctx.createGain(); g.gain.value = 0;
    s.connect(body); body.connect(g); g.connect(lp); lp.connect(master);
    s.start();
    // a second, brighter layer that only the outdoor rain gets: the hiss of drops on leaves
    const s2 = noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass'; hp.frequency.value = 2400; hp.Q.value = 0.6;
    const g2 = ctx.createGain(); g2.gain.value = 0;
    s2.connect(hp); hp.connect(g2); g2.connect(g);
    s2.start();
    beds.rain = { g, lp, body, hi: g2, src: s, indoor: false, next: 0 };
  }
  // engine: saw + square sub + noise chug through a lowpass
  {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 60;
    const sub = ctx.createOscillator(); sub.type = 'square'; sub.frequency.value = 30;
    const sg = ctx.createGain(); sg.gain.value = 0.35;
    const n = noiseSource();
    const nbp = ctx.createBiquadFilter(); nbp.type = 'bandpass'; nbp.frequency.value = 220; nbp.Q.value = 1.5;
    const ng = ctx.createGain(); ng.gain.value = 0.10;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400;
    const g = ctx.createGain(); g.gain.value = 0;
    o.connect(lp); sub.connect(sg); sg.connect(lp);
    n.connect(nbp); nbp.connect(ng); ng.connect(lp);
    lp.connect(g); g.connect(master);
    o.start(); sub.start(); n.start();
    beds.engine = { g, o, sub, ng, lp };
  }
  // reel: the combine header (round 3). A low saw + a straw-noise band, silent until setReel()
  {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 70;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 480; lp.Q.value = 2.5;
    const n = noiseSource();
    const nbp = ctx.createBiquadFilter(); nbp.type = 'bandpass'; nbp.frequency.value = 1800; nbp.Q.value = 1.2;
    const ng = ctx.createGain(); ng.gain.value = 0;
    const g = ctx.createGain(); g.gain.value = 0;
    o.connect(lp); lp.connect(g);
    n.connect(nbp); nbp.connect(ng); ng.connect(g);
    g.connect(master);
    o.start(); n.start();
    beds.reel = { g, o, ng };
  }
  // ROUND 9 (b148): the FIELD RUSTLE bed. A dry granular layer that only exists while the player
  // stands inside a field rect (`Crops.fieldAt`): white noise through a highpass and a bandpass for
  // the body, plus a grain scheduler on top whose rate and gain follow his speed. Silent outside a
  // field and faded out over 0.4 s when he steps onto a lane (see `rustleTick`).
  {
    const s = noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 1100;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.9;
    const g = ctx.createGain(); g.gain.value = 0;
    s.connect(hp); hp.connect(bp); bp.connect(g); g.connect(outdoor);   // an outdoor bed, like wind
    s.start();
    beds.rustle = { g, bp, hp, next: 0, level: 0, rate: 0, inField: false, fading: false, grains: 0 };
  }
  startBirds();
  startCrickets();
  startMusic();
  startRainDrops();
  startRustle();
}

/** Birds: random daytime chirps, 2-4 kHz FM blips, panned. */
function startBirds() {
  beds.birds = { gain: ctx.createGain(), next: 0 };
  beds.birds.gain.gain.value = 0;
  beds.birds.gain.connect(outdoor);            // round 5: an outdoor bed
  birdTimer = setInterval(() => {
    if (!ready || !ctx) return;
    const b = beds.birds;
    if (!b || b.gain.gain.value < 0.01) return;
    const t = now();
    if (t < b.next) return;
    b.next = t + 0.4 + Math.random() * 2.2;
    try {
      const n = 2 + ((Math.random() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const tt = t + i * (0.07 + Math.random() * 0.06);
        const f = 2000 + Math.random() * 2000;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(f, tt);
        o.frequency.exponentialRampToValueAtTime(f * (1.3 + Math.random()), tt + 0.05);
        const g = ctx.createGain();
        env(g, tt, 0.005, 0.06, 0.10 * b.gain.gain.value * 4);
        let dest = beds.birds.gain;
        if (ctx.createStereoPanner) {
          const p = ctx.createStereoPanner();
          p.pan.value = Math.random() * 2 - 1;
          p.connect(dest); dest = p;
        }
        o.connect(g); g.connect(dest);
        o.start(tt); o.stop(tt + 0.1);
      }
    } catch (e) { /* ignore */ }
  }, 500);
}

/**
 * Crickets: 4.6 kHz pulsed bursts at night.
 *
 * **ROUND 7 (b127): the night bed answers the lantern.** Three changes, all inside this one timer:
 *
 *  1. **a PAIR, not a swarm.** Round 6 fired one 6-pulse burst every 0.25-0.75 s from one place,
 *     which is a cicada. Now two crickets sit at fixed offsets inside 12 m of the player - one left,
 *     one right - and each answers the other with a gap, so the bed has a shape and a direction.
 *  2. **only late, and only outside.** `S.t` past 0.88 (or before 0.10) and `!S.indoors`: the brief's
 *     gate. Before that the bed is silent no matter what `setCrickets` was handed, so a dusk walk
 *     does not carry a midsummer chorus.
 *  3. **it dips under the lantern.** farmer's lamp is read through `lanternLevel()`; while the pool
 *     at the player's feet is bright the crickets pull back (to 35 %), which is what actually happens
 *     round a camp fire, and it makes the lantern audible as well as visible.
 *
 * Node count is FLAT: still two oscillators per chirp, still one interval, still no allocation when
 * the bed is silent. `DBG.audio().crickets` reports the pair so it can be proved from the console.
 */
function startCrickets() {
  beds.crickets = { gain: ctx.createGain(), next: 0, pair: [
    { x: CRICKET_PAIR[0][0], z: CRICKET_PAIR[0][1], f: 4450, side: -0.75, next: 0 },
    { x: CRICKET_PAIR[1][0], z: CRICKET_PAIR[1][1], f: 5150, side: 0.70, next: 0 },
  ] };
  beds.crickets.gain.gain.value = 0;
  beds.crickets.gain.connect(outdoor);         // round 5: an outdoor bed
  cricketTimer = setInterval(() => {
    if (!ready || !ctx) return;
    const c = beds.crickets;
    if (!c || c.gain.gain.value < 0.01) return;
    // ---- ROUND 7: the gate. Late in the night, and only when the player is outside.
    if (!cricketHour()) return;
    const t = now();
    if (t < c.next) return;
    c.next = t + 0.25 + Math.random() * 0.5;
    try {
      // ---- ROUND 7: the pair answers each other. Each cricket fires its own 4-6 pulse trill on
      // its own clock, so the two never line up into one buzz, and each is panned to the side it
      // sits on. `lanternDip()` pulls the whole bed down while the lantern pool is bright.
      const dip = lanternDip();
      for (let k = 0; k < c.pair.length; k++) {
        const cr = c.pair[k];
        if (t < cr.next) continue;
        cr.next = t + 0.55 + Math.random() * 1.5;          // sparse: a chirp every 0.55-2 s
        const n = 4 + ((Math.random() * 3) | 0);
        const lvl = 0.05 * c.gain.gain.value * 4 * dip;
        if (lvl < 0.0005) continue;
        let dest = c.gain;
        if (ctx.createStereoPanner) {
          const p = ctx.createStereoPanner();
          p.pan.value = cr.side;
          p.connect(dest); dest = p;
        }
        for (let i = 0; i < n; i++) {
          const tt = t + i * (0.042 + Math.random() * 0.012);
          const o = ctx.createOscillator();
          o.type = 'square';
          // a little drift per chirp, so no two trills are identical
          o.frequency.value = cr.f * (0.985 + Math.random() * 0.03);
          const g = ctx.createGain();
          env(g, tt, 0.002, 0.02, lvl);
          o.connect(g); g.connect(dest);
          o.start(tt); o.stop(tt + 0.03);
        }
        cricketLast.k = k; cricketLast.at = t; cricketLast.n = n;
        cricketLast.dip = +dip.toFixed(2); cricketLast.f = Math.round(cr.f);
      }
    } catch (e) { /* ignore */ }
  }, 400);
}

/* ------------------------------------------- ROUND 7 (b127): the night gate and the lantern dip
   The brief: "when `S.t` is past 0.88 and the player is outside, a sparse cricket pair within 12 m
   that dips when the lantern pool is bright." Three small pure functions, no state, no allocation. */

/** the two crickets' offsets from the player, metres - both inside the brief's 12 m */
const CRICKET_PAIR = [[-6.5, 4.0], [7.5, -5.0]];

/**
 * Is it cricket o'clock? `S.t` past 0.88 or before 0.10, and the player is not indoors.
 * `S.indoors` is written by land from `World.isIndoor()`; when the world module is missing it reads
 * false, which is the safe answer (crickets are an outdoor bed anyway and `outdoor` is muffled).
 */
function cricketHour() {
  const t = (S && typeof S.t === 'number') ? S.t : 0.635;
  if (!(t > 0.88 || t < 0.10)) return false;
  return !(S && S.indoors);
}

/**
 * **How bright is the lantern pool at the player's feet, 0..1.** farmer owns the lamp; core reads it
 * through the one handle he publishes and falls back to his own night ramp when it is not there, so
 * this never throws and never returns NaN. The lamp's own intensity is `7 * flick * boost * night`
 * (farmer, `avatar.js:427`), so 7 cd is "full" and the ratio is the pool brightness.
 */
function lanternLevel() {
  try {
    const F = (typeof window !== 'undefined') ? (window.DBG && window.DBG.farmer) : null;
    const av = F && F.modules && F.modules.avatar && F.modules.avatar.Avatar;
    if (av) {
      const l = av.light || av.fpLight;
      if (l && typeof l.intensity === 'number' && l.visible) {
        return Math.max(0, Math.min(1, l.intensity / 7));
      }
      if (typeof av.nightAmt === 'function') {
        return Math.max(0, Math.min(1, av.nightAmt(S.t)));
      }
    }
  } catch (e) { /* fall through to core's own ramp */ }
  // core's copy of farmer's ramp: full at 0.84, gone by 0.16 in the morning
  const t = (S && typeof S.t === 'number') ? S.t : 0.94;
  const r = (v, a, b) => { const u = (v - a) / (b - a); return u <= 0 ? 0 : (u >= 1 ? 1 : u * u * (3 - 2 * u)); };
  const evening = r(t, 0.72, 0.84), morning = 1 - r(t, 0.16, 0.28);
  return Math.max(0, Math.min(1, evening > morning ? evening : morning));
}

/**
 * The bed level multiplier while the lantern is on: **1.0 in the dark, 0.55 under a full pool.**
 * Crickets pull away from a light exactly like they pull away from a shadow, and it makes the
 * lantern read as a thing in the world rather than a decal. The floor is 0.55 and not 0.35 on
 * purpose: the lantern is on for the whole night outside, so a deep dip would simply delete the bed
 * at every hour it is meant to be heard. 0.55 is an audible pull-back, and `DBG.audio().crickets.dip`
 * prints the live number so it can be tuned from the console.
 */
function lanternDip() {
  return 1 - 0.45 * lanternLevel();
}

/** the last chirp, for `DBG.audio().crickets` (a reused object, never reallocated) */
const cricketLast = { k: -1, at: 0, n: 0, dip: 1, f: 0 };

let birdTimer = 0, cricketTimer = 0, musicTimer = 0, rainTimer = 0, rustleTimer = 0;

// ------------------------------------------------------------------ music (72 bpm pentatonic)

// C major pentatonic, two octaves, as MIDI-ish frequencies
const SCALE = [261.63, 293.66, 329.63, 392.00, 440.00, 523.25, 587.33, 659.25, 783.99, 880.00];
const BASS = [130.81, 98.00, 110.00, 87.31];
let musicStep = 0;
let musicNext = 0;
const musicState = { pad: null, timer: 0 };
/* ROUND 16 (T1.6): the golden-hour voice's bus and its level. `goldenAmt()` is the same shape
   the sky uses for the warm phase - zero outside t 0.555..0.755 - so the voice fades in as the
   sun drops and is gone by sunset. */
let goldenBus = null;
function goldenAmt() {
  const t = (S && typeof S.t === 'number') ? (((S.t % 1) + 1) % 1) : 0.65;
  const r = (v, a, b) => { const u = (v - a) / (b - a); return u <= 0 ? 0 : (u >= 1 ? 1 : u * u * (3 - 2 * u)); };
  return r(t, 0.555, 0.605) * (1 - r(t, 0.700, 0.755));
}
/** one warm chord: four sines through a lowpass, a 2.5 s attack and a long release */
function warmChord(f, t, dur, peak) {
  try {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 2.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 620; lp.Q.value = 0.4;
    const fs = [f, f * 1.5, f * 2, f * 2.5];
    for (let i = 0; i < fs.length; i++) {
      const o = ctx.createOscillator();
      o.type = i === 0 ? 'sine' : 'triangle';
      o.frequency.value = fs[i];
      o.detune.value = (i % 2 ? 4 : -4);
      o.connect(lp);
      o.start(t); o.stop(t + dur + 0.1);
    }
    lp.connect(g); g.connect(goldenBus);
  } catch (e) { /* audio must never break the game */ }
}

function startMusic() {
  musicState.pad = null;
  musicNext = now() + 0.2;
  musicStep = 0;
  musicTimer = setInterval(scheduleMusic, 100);   // 0.2 s lookahead, 0.1 s tick
}

function scheduleMusic() {
  if (!ready || !ctx || !musicOn) return;
  const beat = 60 / 72;                            // 72 bpm
  /* ROUND 16 (T1.6): the golden-hour voice's level follows the sun, eased over the tick. */
  const gAmt = goldenAmt();
  if (goldenBus) {
    const t = now();
    goldenBus.gain.cancelScheduledValues(t);
    goldenBus.gain.setValueAtTime(goldenBus.gain.value, t);
    goldenBus.gain.linearRampToValueAtTime(gAmt, t + 0.25);
  }
  const t0 = now();
  let guard = 0;
  while (musicNext < t0 + 0.25 && guard++ < 8) {
    const t = musicNext;
    const step = musicStep;
    // lead: a slow walk up the pentatonic, resting on the 5th
    if (step % 2 === 0) {
      const idx = (step * 3 + ((step / 8) | 0)) % SCALE.length;
      note(SCALE[idx], t, beat * 1.8, 0.055, 'triangle');
      if (step % 8 === 4) note(SCALE[idx] * 1.5, t + beat * 0.5, beat, 0.03, 'sine');
    }
    // bass every 2 beats
    if (step % 4 === 0) {
      note(BASS[((step / 4) | 0) % BASS.length], t, beat * 3.4, 0.06, 'sine');
    }
    // pad: two detuned saws through a lowpass, one chord per bar
    if (step % 16 === 0) pad(BASS[((step / 16) | 0) % BASS.length] * 2, t, beat * 16);
    /* ROUND 16 (T1.6): the warm voice - a G-major chord under the loop, only while the sun
       is in the golden band, one chord every two bars with a 2.2 s attack. */
    if (step % 32 === 0 && gAmt > 0.02) warmChord(98.0, t, beat * 30, 0.055 * gAmt);
    musicNext += beat * 0.5;                       // eighth notes
    musicStep++;
  }
}

function note(f, t, dur, peak, type) {
  try {
    const o = ctx.createOscillator();
    o.type = type || 'triangle';
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(musicBus);
    o.start(t); o.stop(t + dur + 0.05);
  } catch (e) { /* ignore */ }
}

function pad(f, t, dur) {
  try {
    if (musicState.pad) { try { musicState.pad.g.gain.cancelScheduledValues(t); } catch (e) {} }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.035, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 900;
    const a = ctx.createOscillator(); a.type = 'sawtooth'; a.frequency.value = f;
    const b = ctx.createOscillator(); b.type = 'sawtooth'; b.frequency.value = f * 1.005;
    a.connect(lp); b.connect(lp); lp.connect(g); g.connect(musicBus);
    a.start(t); b.start(t); a.stop(t + dur); b.stop(t + dur);
    musicState.pad = { g };
  } catch (e) { /* ignore */ }
}

// ------------------------------------------------------------------ setters

export function setVolume(v) {
  volume = Math.max(0, Math.min(1, v));
  S.volume = volume;
  if (master) { try { master.gain.value = volume; } catch (e) {} }
}

export function setMusic(on) {
  musicOn = !!on;
  S.musicOn = musicOn;
  if (!musicBus) return;
  try {
    const t = now();
    musicBus.gain.cancelScheduledValues(t);
    musicBus.gain.setValueAtTime(musicBus.gain.value, t);
    // ROUND 10 (g10 audio): 0.5 -> 0.30. The loop is meant to be SOFT and calm (PROMPT 12), and
    // at 0.5 it left no headroom for the bell (measured steady peak 0.642 pre-change).
    musicBus.gain.linearRampToValueAtTime(musicOn ? 0.30 : 0.0, t + 0.6);
    if (musicOn) { musicNext = Math.max(musicNext, now() + 0.1); }
  } catch (e) { /* ignore */ }
}

export function toggleMusic() { setMusic(!musicOn); return musicOn; }

/**
 * The wind bed (PROMPT 12: "wind, stronger in gusts and storms"). Round 4 set this **once**, at
 * the first user gesture, and never again - so a storm sounded exactly like a calm morning.
 * `wind:set` from land's weather (2.5 Hz) drives it now and `mixTick()` polls `S.wind` behind
 * it, so the bed follows the gusts and the 1.6x storm multiplier whether or not the event fires.
 * @param {number} strength 0..1.6 (a storm reads ~1.4)
 */
export function setWind(strength) {
  if (!beds.wind) return;
  try {
    const s = Math.max(0, Math.min(1.6, strength || 0));
    beds.wind.level = s;
    // ROUND 10 (g10 audio): **the wind bed follows `Crops.fieldAt` too.** Waist-high wheat breaks
    // up the wind before it reaches the ear, so standing in a field pulls the bed down to 80 %
    // while the rustle bed (which does follow fieldAt, round 9) comes up: the same moment reads as
    // "wind in the wheat" instead of "wind over a field of wheat". `mixTick` flips the flag and
    // re-calls setWind, so the 0.5 s ease below is what makes the switch a swell and not a click.
    const fm = beds.wind.field ? 0.80 : 1;
    const t = now();
    beds.wind.g.gain.setTargetAtTime((0.02 + s * 0.15) * fm, t, 0.5);
    // ROUND 6 (row 8): the brief asks the whole storm to settle in under 2.5 s. `setTargetAtTime`
    // reaches 95 % at three time constants, so the gust LFO's 0.8 s (2.4 s) came down to 0.45 s
    // (1.35 s) and the band with it - the storm now sounds like a storm inside two seconds.
    beds.wind.lfo.gain.setTargetAtTime((0.02 + s * 0.10) * fm, t, 0.45);
    // the band opens up with the wind: a gust is brighter than a calm
    beds.wind.bp.frequency.setTargetAtTime(300 + s * 260, t, 0.6);
  } catch (e) { /* ignore */ }
}

/**
 * The rain bed. `intensity` 0..1, `indoor` muffles it (a 700 Hz lowpass and a much lower
 * level) and drops the bright outdoor layer. land calls this every frame; the droplets
 * below are scheduled from the same gain, so they stop with the bed.
 */
export function setRain(intensity, indoor) {
  if (!beds.rain) return;
  try {
    const i = Math.max(0, Math.min(1, intensity || 0));
    const t = now();
    const muffle = !!indoor;
    // ROUND 9 (b148): **the storm is not a louder shower, it is a different sound.** The kind comes
    // off `S.weather` (land writes it; `weather.js` also calls this every frame) so the bed answers
    // the storm whether or not the event fired. Outdoor: gain x1.6 and the lowpass drops 4000 ->
    // 2400 Hz, so the hiss gives way to body - a storm is heard in the chest before the ears. The
    // bright outdoor layer comes DOWN a little in a storm (the hiss is leaves; a storm has no
    // leaves left to hiss on). Indoors the muffle path is untouched and still wins: 700 Hz and a
    // much lower level, because the wall does not care what kind of weather it is.
    const storm = !!(S && S.weather && S.weather.kind === 'storm');
    beds.rain.storm = storm;
    const gain = i * (muffle ? 0.07 * 1.35 : (storm ? 0.20 * 1.6 : 0.20));
    beds.rain.indoor = muffle;
    beds.rain.g.gain.setTargetAtTime(gain, t, 0.4);
    /* ROUND 19 (W2): the BODY keeps round 9's shape - a shower is brighter than a storm - and the
       MUFFLE is the indoor/outdoor switch the row measures. Indoors 1000 Hz sits inside W2's
       800-8000 band on top of the master's 700 Hz pass; outdoors 16 kHz is above the noise's own
       energy, so the bed is unfiltered and `rainLpHz` reads >= 12000 as the row asks. */
    if (beds.rain.body) beds.rain.body.frequency.setTargetAtTime(storm ? 2400 : 4000, t, 0.3);
    beds.rain.lp.frequency.setTargetAtTime(muffle ? 1000 : 16000, t, 0.3);
    beds.rain.hi.gain.setTargetAtTime(muffle ? 0.04 : (storm ? 0.30 : 0.45), t, 0.3);
  } catch (e) { /* ignore */ }
}

/**
 * Individual droplets on top of the bed: a short bandpassed noise "plink" that sinks in
 * pitch. Scheduled from a 250 ms timer, only while the bed is audible, never more often
 * than about 6 a second, and routed through the bed gain so they fade with the shower.
 */
function startRainDrops() {
  rainTimer = setInterval(() => {
    if (!ready || !ctx || failed) return;
    const r = beds.rain;
    if (!r || r.g.gain.value < 0.012) return;
    const t = now();
    if (t < r.next) return;
    const inten = Math.min(1, r.g.gain.value / 0.2);
    r.next = t + (0.42 - 0.26 * inten) * (0.45 + Math.random() * 1.1);
    droplet(t + 0.01, inten);
  }, 250);
}

function droplet(t, inten) {
  try {
    const indoor = !!(beds.rain && beds.rain.indoor);
    const s = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = indoor ? 3.5 : 2.2;
    const f0 = indoor ? 620 : 1700 + Math.random() * 1500;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(indoor ? 260 : f0 * 0.42, t + 0.085);
    const g = ctx.createGain();
    env(g, t, 0.004, 0.085, (indoor ? 0.05 : 0.11) * (0.5 + inten * 0.5));
    s.connect(bp); bp.connect(g);
    g.connect(beds.rain.g);                 // through the bed: it fades and muffles with it
    s.start(t); s.stop(t + 0.13);
  } catch (e) { /* ignore */ }
}

/**
 * **The field rustle bed (round 9, b148).** One 90 ms timer does both halves: it decides whether
 * the player is standing in a field and how fast he is moving, eases the bed's gain toward that,
 * and schedules the individual GRAINS - 8-18 ms bandpassed noise bursts at a rate that climbs with
 * his speed, which is what makes it read as straw rather than as wind.
 *
 *   standing still in a field   rate  5/s   bed gain 0.021   (a dry hush)
 *   walking   (1.6 m/s)         rate 14/s   bed gain 0.049
 *   running   (4.5 m/s)         rate 31/s   bed gain 0.085
 *   on a lane, indoors, or in a machine: gain ramps to 0 over **0.4 s** and the grains stop.
 *
 * `Crops.fieldAt` is reached through `window.AMBERWICK.crops` with a stub path, exactly like
 * `indoorNow()` reaches `World.isIndoor`, so a missing crops module silences the bed instead of
 * throwing every 90 ms.
 */
function startRustle() {
  rustleTimer = setInterval(() => {
    if (!ready || !ctx || failed) return;
    const r = beds.rustle;
    if (!r) return;
    try {
      const t = now();
      let inField = false, sp = 0;
      const Sx = (typeof window !== 'undefined') ? window.AMBERWICK : null;
      if (Sx && Sx.S && Sx.S.player && !Sx.S.player.inVehicle && !Sx.S.indoors) {
        const C = Sx.crops;
        if (C && typeof C.fieldAt === 'function') {
          const p = Sx.S.player.pos;
          if (C.fieldAt(p.x, p.z)) {
            inField = true;
            sp = Math.max(0, Math.min(1, (Sx.S.player.speed || 0) / 4.5));
          }
        }
      }
      r.inField = inField;
      r.rate = inField ? 5 + 26 * sp : 0;
      r.level = inField ? 0.25 + 0.75 * sp : 0;
      const target = inField ? (0.021 + 0.064 * sp) : 0;
      if (!inField) {
        // the brief's 0.4 s fade, as ONE linear ramp: re-scheduling it every tick would turn it
        // into a geometric tail that never quite arrives (measured 0.0076 still audible 0.9 s
        // after leaving the field), so a `fading` flag schedules it once and the bed sits at 0.
        if (!r.fading && r.g.gain.value > 0.0004) {
          r.g.gain.cancelScheduledValues(t);
          r.g.gain.setValueAtTime(r.g.gain.value, t);
          r.g.gain.linearRampToValueAtTime(0, t + 0.4);
          r.fading = true;
        }
        return;
      }
      r.fading = false;
      r.g.gain.setTargetAtTime(target, t, 0.22);
      r.bp.frequency.setTargetAtTime(1900 + 900 * sp, t, 0.35);
      // ---- the grains: rate-scheduled, never more than 4 at a time, never above the bed's gain
      if (t < r.next) return;
      const gap = 1 / Math.max(1, r.rate);
      r.next = t + gap * (0.55 + Math.random() * 0.9);
      rustleGrain(t + 0.005, sp, r);
    } catch (e) { /* audio must never break the game */ }
  }, 90);
}

/** One dry grain: a very short noise burst, bandpassed where the stalks rub, panned a little. */
function rustleGrain(t, sp, r) {
  try {
    const s = noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6 + Math.random() * 1.4;
    const f0 = 1500 + Math.random() * 2600 + sp * 900;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f0 * (0.5 + Math.random() * 0.3), t + 0.03);
    const g = ctx.createGain();
    const peak = (0.016 + 0.030 * sp) * (0.6 + Math.random() * 0.8);
    env(g, t, 0.002, 0.016 + Math.random() * 0.012, peak);
    s.connect(bp); bp.connect(g);
    let dest = r.g;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.random() * 1.2 - 0.6;
      p.connect(dest); dest = p;
    }
    g.connect(dest);
    s.start(t); s.stop(t + 0.06);
    r.grains++;
  } catch (e) { /* ignore */ }
}

/**
 * The engine bed (tractor and combine). `rpm` 0..1 is the rev fraction and `load` 0..1 is
 * how hard the machine is working: both drive the pitch (42-110 Hz) and the chug.
 * At rpm 0 and load 0 the bed goes fully silent - `machine:exit` calls this and the
 * engine really disappears instead of leaving a 0.05 hum behind (round 1 bug).
 */
export function setEngine(rpm, load) {
  if (!beds.engine) return;
  try {
    const r = Math.max(0, Math.min(1, rpm || 0));
    const l = Math.max(0, Math.min(1, load || 0));
    const t = now();
    const on = (r > 0.002 || l > 0.002) ? 1 : 0;
    const f = 42 + r * 62 + l * 6;                  // 42-110 Hz, the pitch tracks the revs
    beds.engine.o.frequency.setTargetAtTime(f, t, 0.12);
    beds.engine.sub.frequency.setTargetAtTime(f * 0.5, t, 0.12);
    beds.engine.ng.gain.setTargetAtTime(on * (0.05 + r * 0.10), t, 0.18);
    beds.engine.g.gain.setTargetAtTime(on * (0.05 + r * 0.11 + l * 0.05), t, 0.25);
    beds.engine.lp.frequency.setTargetAtTime(260 + r * 620 + l * 200, t, 0.2);
  } catch (e) { /* ignore */ }
}

/**
 * The combine reel/thrum bed (round 3). `level` 0..1 while the header turns; farmer drives
 * it from `machine:enter` / the header state. Built at init like every other bed.
 */
export function setReel(level) {
  if (!beds.reel) return;
  try {
    const l = Math.max(0, Math.min(1, level || 0));
    const t = now();
    beds.reel.g.gain.setTargetAtTime(l * 0.14, t, 0.25);
    beds.reel.o.frequency.setTargetAtTime(70 + l * 34, t, 0.25);
    beds.reel.ng.gain.setTargetAtTime(l * 0.05, t, 0.25);
  } catch (e) { /* ignore */ }
}

export function setBirds(v) {
  if (!beds.birds) return;
  // ROUND 10 (g10 audio): x0.25 -> x0.14, headroom for the bell (see the limiter in init())
  try { beds.birds.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, v)) * 0.14, now(), 1.0); }
  catch (e) { /* ignore */ }
}

export function setCrickets(v) {
  if (!beds.crickets) return;
  // ROUND 10 (g10 audio): x0.25 -> x0.16, same headroom reason; night keeps its crickets, softer
  try { beds.crickets.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, v)) * 0.16, now(), 1.0); }
  catch (e) { /* ignore */ }
}

// ------------------------------------------------ROUND 5 (P1-4): indoor muffling and the mix tick

/**
 * **Indoor muffling (PROMPT 8: "Indoors the rain sounds muffled").** While the player is inside
 * a building a 700 Hz lowpass sits on the master and the outdoor beds (wind, birds, crickets)
 * drop 8 dB. Both ease over ~0.25 s, so walking through the farmhouse door is a fade and not a
 * click. `World.isIndoor()` is the source of truth; `S.indoors` is what land writes every frame
 * from it, so reading the state avoids a cross-module call per frame.
 * @param {boolean} on
 */
export function setIndoor(on) {
  indoorWant = !!on;
  if (indoorWant === indoor) return;
  indoor = indoorWant;
  applyIndoor();
}

function applyIndoor() {
  if (!ctx || !muffle || !outdoor) return;
  try {
    const t = now();
    muffle.frequency.setTargetAtTime(indoor ? INDOOR_HZ : 20000, t, MUFFLE_TAU);
    outdoor.gain.setTargetAtTime(indoor ? INDOOR_MUL : 1, t, MUFFLE_TAU);
  } catch (e) { /* ignore */ }
}

/**
 * **ROUND 10 (g10 audio): is the player standing in a planted field?** The same lookup the rustle
 * bed uses (round 9): `window.AMBERWICK.crops.fieldAt` when crops is up, false when it is not, so a
 * missing module silences both beds instead of throwing every tick. Called from `mixTick` (200 ms)
 * and by the rustle timer (90 ms); `fieldAt` is a linear scan over six rects, which is why neither
 * of them calls it per frame.
 */
function fieldNow() {
  try {
    const Sx = (typeof window !== 'undefined') ? window.AMBERWICK : null;
    if (!Sx || !Sx.S || !Sx.S.player || Sx.S.player.inVehicle || Sx.S.indoors) return false;
    const C = Sx.crops;
    if (!C || typeof C.fieldAt !== 'function') return false;
    const p = Sx.S.player.pos;
    return !!C.fieldAt(p.x, p.z);
  } catch (e) { return false; }
}

/** Is the player indoors right now? `S.indoors` first (land writes it every frame), then World. */
function indoorNow() {
  if (S && typeof S.indoors === 'boolean') return S.indoors;
  try {
    const W = (typeof window !== 'undefined' && window.AMBERWICK) ? window.AMBERWICK.world : null;
    if (W && typeof W.isIndoor === 'function' && S && S.player) return !!W.isIndoor(S.player.pos);
  } catch (e) { /* ignore */ }
  return false;
}

let mixTimer = 0;
let windEvtAt = -99;

/**
 * The 200 ms mix tick: the indoor ease, the wind bed behind the `wind:set` event, and the
 * clipping meter. Four things, no allocation, and it never throws.
 */
function mixTick() {
  if (!ready || !ctx || failed) return;
  try {
    // ---- indoor
    if (indoorNow() !== indoorWant) setIndoor(indoorNow());

    // ---- the wind bed follows S.wind (gusts and storms), even with no weather module
    if (now() - windEvtAt > 2) {
      const w = S && S.wind;
      if (w) setWind((w.strength || 0) + 0.55 * (w.gust || 0));
    }

    // ---- ROUND 10 (g10 audio): and it follows Crops.fieldAt as well. One fieldAt call per
    // 200 ms tick, through the same AMBERWICK path the rustle bed uses, with a stub for a missing
    // crops module; the flag only changes when the answer changes, so setWind (and its 0.5 s
    // ease) is called at most once per step in or out of a field.
    if (beds.wind) {
      const inF = fieldNow();
      if (inF !== !!beds.wind.field) {
        beds.wind.field = inF;
        setWind(beds.wind.level);
      }
    }

    // ---- the rain bed ramps with S.weather.intensity when nothing else is driving it
    if (S && S.weather) {
      const k = S.weather.kind;
      if (k === 'rain' || k === 'storm') setRain(S.weather.intensity || 0, indoor);
    }

    // ---- clipping: the peak of the last second, measured on the master output
    const t = now();
    if (analyser) {
      analyser.getFloatTimeDomainData(clipBuf);
      let p = 0;
      for (let i = 0; i < clipBuf.length; i += 4) {
        const v = clipBuf[i] < 0 ? -clipBuf[i] : clipBuf[i];
        if (v > p) p = v;
      }
      if (p > peakNow) peakNow = p;
    }
    if (t - peakClock >= 1) { peakClock = t; peakLast = peakNow; peakNow = 0; }
  } catch (e) { /* audio must never break the game */ }
}

/** How many one-shots are still sounding right now (the ring is pruned here, never per shot). */
function voiceCount() {
  if (!ctx) return 0;
  const t = now();
  let n = 0;
  for (let i = 0; i < VOICE_RING; i++) if (voiceEnds[i] > t) n++;
  return n;
}

/**
 * **`DBG.audio()` (round 5, DESIGN 23.6 #3).** The mix, measured - the orchestrator cannot hear
 * the game, so this is how it gets checked.
 *
 *   { ready, state, master, muted, indoor, muffleHz, outdoorGain,
 *     beds: { wind, rain, birds, crickets, engine, reel, music },
 *     voices, clipping, peak }
 *
 * `clipping` is true when the peak of the **last second** on the master output reached 1.0, so a
 * bed plus a one-shot that together overrun the bus shows up here instead of as distortion.
 */
export function status() {
  if (!ready && !init()) {
    return { ready: false, state: 'none', master: 0, muted: true, indoor: false, muffleHz: 0,
             outdoorGain: 1, beds: {}, voices: 0, clipping: false, peak: 0 };
  }
  const g = (n) => (n && n.gain ? +n.gain.value.toFixed(4) : 0);
  return {
    ready: true,
    state: ctx ? ctx.state : 'none',
    master: +volume.toFixed(3),
    muted: volume <= 0.001,
    indoor: indoor,
    muffleHz: muffle ? Math.round(muffle.frequency.value) : 0,
    outdoorGain: outdoor ? +outdoor.gain.value.toFixed(3) : 1,
    beds: {
      wind: g(beds.wind && beds.wind.g),
      rain: g(beds.rain && beds.rain.g),
      birds: g(beds.birds && beds.birds.gain),
      crickets: g(beds.crickets && beds.crickets.gain),
      engine: g(beds.engine && beds.engine.g),
      reel: g(beds.reel && beds.reel.g),
      // ROUND 9 (b148): the field rustle, so "the bed is alive inside a field" is a number
      rustle: g(beds.rustle && beds.rustle.g),
      music: +musicBus.gain.value.toFixed(4),
      // ROUND 16 (T1.6): the golden-hour voice's live level, and the sun's golden amount
      golden: goldenBus ? +goldenBus.gain.value.toFixed(4) : 0,
    },
    goldenAmt: +goldenAmt().toFixed(3),
    // ROUND 9 (b148): the rustle's own state and the storm branch of the rain bed.
    rustle: {
      inField: !!(beds.rustle && beds.rustle.inField),
      level: beds.rustle ? +beds.rustle.level.toFixed(3) : 0,
      rateHz: beds.rustle ? +beds.rustle.rate.toFixed(1) : 0,
      grains: beds.rustle ? beds.rustle.grains : 0,
      bandHz: beds.rustle ? Math.round(beds.rustle.bp.frequency.value) : 0,
    },
    rainStorm: !!(beds.rain && beds.rain.storm),
    /* ROUND 19 (W2): `rainLpHz` is now the MUFFLE stage (16 kHz out / 1 kHz in) and `rainBodyHz`
       is the tone stage round 9 tuned (4000 shower / 2400 storm). Both are published so the row can
       be read without guessing which filter a number came from. */
    rainLpHz: beds.rain ? Math.round(beds.rain.lp.frequency.value) : 0,
    rainBodyHz: beds.rain && beds.rain.body ? Math.round(beds.rain.body.frequency.value) : 0,
    // ROUND 10 (g10 audio): the wind bed's fieldAt coupling, so "the wind follows the crop" is a
    // number and not a claim: 0.80 inside a planted field, 1.00 outside it.
    windField: !!(beds.wind && beds.wind.field),
    windMul: (beds.wind && beds.wind.field) ? 0.8 : 1,
    // ROUND 10 (g10 audio): the soft ceiling, so "the bell could not clip the mix" is a property of
    // the graph and not of a level: the curve is MIX_CEIL * tanh(x / MIX_CEIL), bounded by 0.40.
    limiter: limiter ? { kind: 'tanh-ceiling', ceil: MIX_CEIL, oversample: limiter.oversample } : null,
    voices: voiceCount(),
    clipping: (peakLast >= 1) || (peakNow >= 1),
    peak: +Math.max(peakLast, peakNow).toFixed(3),
    // ROUND 6 (b105): every one-shot name the synthesiser can actually play, so "is the sound in
    // the game and reachable?" is a list and not an argument. Built once from PLAYERS.
    names: VOICE_NAMES,
    // ROUND 6 (row 8): the last thunder - `dist` -1 means the caller passed no distance, so the
    // voice ran undelayed and unpanned exactly as in round 5.
    thunder: { dist: thunderLast.dist, delay: thunderLast.delay, pan: thunderLast.pan,
               gain: thunderLast.gain, explicit: thunderLast.explicit },
    // ROUND 7 (b127): the night gate and the lantern, so "the crickets answer the lantern" is a
    // number and not a claim. `hour` is `cricketHour()`, `lantern` is 0..1 pool brightness and
    // `dip` is the multiplier the bed is being played at right now.
    crickets: {
      hour: cricketHour(), lantern: +lanternLevel().toFixed(3), dip: +lanternDip().toFixed(3),
      pair: CRICKET_PAIR.map((p) => p[0].toFixed(1) + ',' + p[1]).join(' | '),
      last: { which: cricketLast.k, pulses: cricketLast.n, f: cricketLast.f, dip: cricketLast.dip },
    },
    // ROUND 7 (b127): the last cut crunch - `pitch`/`gain` as the caller sent them, `count` the
    // swing size the voice worked with, `rustle` whether the straw layer fired. Proves that
    // `PLAYERS.crunch(t, o)` honours `o.pitch` and `o.gain` (DESIGN 25.5 #5).
    crunch: { pitch: crunchLast.pitch, gain: crunchLast.gain, count: crunchLast.count,
              rustle: crunchLast.rustle, hpHz: crunchLast.hpHz, played: crunchLast.n },
    // ROUND 8 (b127): the bee buzz. `hz` are the three sawtooth partials actually sounding,
    // `lfoHz` the wingbeat flutter, `att` the voice's own distance attenuation (-1 `dist` = none)
    // and `pan` the side it was placed on. `played` is how many times life has called it.
    buzz: { gain: buzzLast.gain, pitch: buzzLast.pitch, dist: buzzLast.dist, att: buzzLast.att,
            pan: buzzLast.pan, lfoHz: buzzLast.lfoHz, hz: buzzLast.hz, pos: buzzLast.pos,
            played: buzzLast.n },
    // ROUND 8 (b127): the sale pour's granular bed. `gaps` is the interval between consecutive
    // kernel ticks in ms - a rising list IS the proof that the pour slows as the stream thins.
    pour: { ticks: pourLast.ticks, rateHz: pourLast.rateHz, gaps: pourLast.gaps,
            dur: pourLast.dur, played: pourLast.n },
    // ROUND 13 (C5): the Big Harvest bell and the fireworks. `hz` are the partials the voice
    // actually scheduled (the bell's four inharmonic ones over its 128 Hz hum), `peak` the level it
    // was built at before the tanh ceiling, `played` how many times it has run this session and
    // `volley` how many shells the last `Audio.volley()` scheduled.
    bell: { hz: bellLast.hz, peak: bellLast.peak, gain: bellLast.gain, played: bellLast.n,
            plants: bellLast.n_plants },
    firework: { dist: fwLast.dist, size: fwLast.size, launch: fwLast.launch, peak: fwLast.peak,
                hz: fwLast.hz, volley: fwLast.volley, played: fwLast.n },
  };
}

export function stopAll() {
  try {
    setWind(0); setRain(0, false); setEngine(0, 0); setBirds(0); setCrickets(0); setReel(0);
  } catch (e) { /* ignore */ }
}

// ------------------------------------------------------------------ bus wiring (core owns it)

on('crop:cut', (p) => {
  if (!p) return;
  play('swoosh');
  play('crunch');
  if (p.golden) play('chime');
});
on('crop:gather', () => play('gather'));
on('sack:full', () => play('error'));
on('econ:money', (p) => { if (p && p.delta > 0) play('coin'); });
on('econ:sale', () => { play('pour'); play('coin'); });
on('level:up', () => play('level'));
on('milestone', () => play('milestone'));
on('goal:done', () => play('chime'));
on('order:new', () => play('coin'));
on('order:done', () => { play('chime'); play('coin'); });
// ROUND 6 (hud's round 5 ask): `sfx` may carry a gain now. The money count-up emits one `coin`
// tick per step and wants to say how loud; `play` already multiplies the voice by `opts.gain`.
on('sfx', (p) => {
  if (!p || !p.name) return;
  play(p.name, (typeof p.gain === 'number' && isFinite(p.gain)) ? { gain: p.gain } : undefined);
});

/**
 * Animals (PROMPT 12, round 3 pass): every `animal:sound { kind, pos }` is attenuated by its
 * distance from the player and panned to the side it is on, and nothing beyond ANIMAL_REACH is
 * heard at all - a cow 200 m away in the next field must not sound like it is in the yard.
 */
const ANIMAL_REACH = 70;                 // metres
on('animal:sound', (p) => {
  if (!p || !p.kind) return;
  let gain = 1, pan = 0;
  const pos = p.pos, me = S.player && S.player.pos;
  if (pos && me && typeof pos.x === 'number') {
    const dx = pos.x - me.x, dz = pos.z - me.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > ANIMAL_REACH) return;                       // out of hearing
    const k = 1 - d / ANIMAL_REACH;
    gain = k * k * (0.35 + 0.65 * k);                   // soft, and quiet well before the cut-off
    const yaw = S.player.yaw || 0;
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);      // the player's right-hand side
    if (d > 0.5) pan = (dx * rx + dz * rz) / d;
  }
  play(p.kind, { gain: +gain.toFixed(3), pan: +pan.toFixed(2) });
});
on('egg:collected', () => play('cluck'));
on('milked', () => play('coin'));
on('honey:collected', () => play('coin'));
on('fish:caught', () => { play('splash'); play('coin'); });
on('petted', () => play('bark'));
/**
 * Round 5: the rain bed ramps with `S.weather.intensity`. Round 4 floored it at 0.6 for a shower
 * and 1.0 for a storm, so a light drizzle sounded like a downpour; now the event's own intensity
 * is used and `mixTick()` keeps it moving when the weather module is not running.
 */
on('weather:set', (p) => {
  if (!p) return;
  const kind = p.kind || 'clear';
  if (kind !== 'rain' && kind !== 'storm') { setRain(0, indoor); return; }
  const i = (typeof p.intensity === 'number' && isFinite(p.intensity))
    ? p.intensity : (kind === 'storm' ? 1 : 0.6);
  setRain(i, indoor);
});

/** Round 5: the wind bed follows the wind (land emits `wind:set` at 2.5 Hz). */
on('wind:set', (p) => {
  if (!p) return;
  windEvtAt = now();
  setWind((p.strength || 0) + 0.55 * (p.gust || 0));
});
on('machine:enter', (p) => {
  setEngine(0.35, 0.2);
  if (p && p.kind === 'combine') { play('reel'); setReel(0.5); }
});
// the engine and the reel really go quiet when you climb out (round 1 left a hum behind)
on('machine:exit', () => { setEngine(0, 0); setReel(0); });
on('machine:tank', () => { /* the reel loop is driven by farmer while the combine runs */ });

// time of day -> birds by day, crickets by night
const DAY_PHASES = { dawn: 0.5, morning: 1, noon: 1, golden: 0.7, sunset: 0.35, night: 0 };
let lastPhase = '';
on('time:tick', (p) => {
  if (!p) return;
  const ph = p.phase;
  if (ph === lastPhase) return;
  lastPhase = ph;
  const d = DAY_PHASES[ph];
  setBirds(d === undefined ? 0.5 : d);
  setCrickets(ph === 'night' ? 1 : (ph === 'dawn' ? 0.25 : (ph === 'sunset' ? 0.5 : 0)));
});

// M toggles the music (core/audio owns KeyM)
on('key:KeyM', () => { init(); toggleMusic(); });

// the win (DESIGN 21.4): the bell and the milestone chime. **No volley here** (round 4, b61):
// the fireworks belong to the village *evenings after* the win, which is what the brief asks for
// and what land draws in 3D. The evening volley is wired below, once a day, only when S.won.
on('game:won', () => {
  play('bell', { gain: 1 });
  play('milestone');
});

/**
 * ROUND 13 (C5) - **THE BIG HARVEST BELL WAS SILENT.** farmer's bell interaction
 * (`src/farmer/interact.js:370`) emits `bell:ring { n }` when the player presses E at land's bronze
 * bell on the north-west ridge, and **nothing in audio.js listened to it**: the `bell` voice only
 * ever ran on `game:won`. So PROMPT 5.5's finale - "one press at the bell ... thousands of bits
 * rain down into a golden carpet" - cut 27 032 plants in total silence, which I proved this round
 * (`DBG.ringBell()` cut 27 032 and `DBG.audio().bell.played` stayed **0**).
 *
 * The voice has existed since round 4 (128 Hz plus three inharmonic partials over a hum, peak
 * 0.5, ~3.4 s decay); this is the missing wire, not a new sound. `n` (the plant count) is recorded
 * for the probe but not used for level: the bell is a fixed instrument, and scaling it would make
 * the first ring of the day quieter than the last. The milestone chime is deliberately NOT played
 * here - `State` emits its own `milestone` for `bigharvest` and doubling it pays the sound twice.
 */
on('bell:ring', (p) => {
  init();
  play('bell', { gain: 1 });
  bellLast.n_plants = (p && typeof p.n === 'number') ? (p.n | 0) : 0;
});

/**
 * The village evening fireworks (round 4, b61): **only after the win, never on the win itself**,
 * and at most once per in-game day. `time:tick` arrives 4x a second with the phase, so the first
 * tick of `sunset` (t 0.72-0.80) or of the first `night` tick of a day that started already won
 * schedules one volley across the valley, five seconds later - the sky goes off while the player
 * is walking home, not while the win screen is open.
 */
let volleyDay = -1;
on('time:tick', (p) => {
  if (!p || !S || !S.won) return;
  if (p.phase !== 'sunset' && p.phase !== 'night') return;
  if (volleyDay === S.day) return;
  volleyDay = S.day;
  try {
    setTimeout(() => { volley(6, { dist: 340, span: 6, spread: 0.7 }); }, 5000);
  } catch (e) { /* audio must never break the game */ }
});

// ------------------------------------------------------------------ facade

/** One object with the whole API, for `import { Audio } from './audio.js'`. */
export const Audio = {
  init, resume, play, stopAll, volley,
  setVolume, setMusic, toggleMusic, setWind, setRain, setEngine, setReel, setBirds, setCrickets,
  // round 5 (P1-4): the indoor pass and the measured mix behind DBG.audio()
  setIndoor, status,
  get ready() { return ready; },
  get context() { return ctx; },
  get musicOn() { return musicOn; },
};

export default Audio;

// the first user gesture starts everything
function firstGesture() {
  if (!init()) return;
  resume();
  setVolume(S.volume);
  // round 5: the gust counts too, and the indoor pass starts from where the player actually is
  setWind(S.wind ? (S.wind.strength || 0) + 0.55 * (S.wind.gust || 0) : 0.5);
  setIndoor(indoorNow());
  setMusic(S.musicOn);
  window.removeEventListener('pointerdown', firstGesture, true);
  window.removeEventListener('keydown', firstGesture, true);
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', firstGesture, true);
  window.addEventListener('keydown', firstGesture, true);
}
