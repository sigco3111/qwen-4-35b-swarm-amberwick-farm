// The tutorial (round 2 brief 7, rebuilt round 8 / b126, DESIGN 26.7):
//
//   THE FIRST THREE HINTS POINT AT THE GATE, THEN THE WHEAT, THEN THE TRAILER.
//
// Round 7 measured the geometry with World.collide on a 1 m grid and routed around a
// fence the world had not opened. Round 8 says the hints themselves are the task:
// gate, wheat, trailer - in that order - with the round-7 timings as the FLOOR, not the
// target: first cut 923 ms, sack filled 1 473 ms, first sale 3 925 ms from New Game.
// So the cut and the gather are ONE hint at the wheat (a player who has just walked
// 34 m does not need two pills for two mouse buttons), and the sell hint points back
// at the trailer with a live arrow and a metre count.
//
// Each hint is ONE small pill near the bottom (above the goal chip, well below the
// crosshair). It advances by itself from S, it can be dismissed with its own cross or
// with Esc, and it never fights the prompt pills or the banner column for space.
//
// The walking step has THREE legs, all measured walkable this round with
// World.collide(x,z,0.45): the lane south of the shop stall (26,14), the yard's east
// gap on lane A (31,10), then the field gate (34,14). Farmer's round-8 spawn
// (-2.6,19.4) yaw -1.44 runs down lane A and reaches x = 47 in 12 s, so in practice
// the legs are a safety net for a player who wanders, not a maze.

import { D } from './deps.js';
import { el, keySpan } from './dom.js';

const GATE  = { x: 34, z: 14 };     // land's FIELD_GATES.home
const LEGS  = [ { x: 26, z: 14 }, { x: 31, z: 10 } ];   // south of the shop, then the yard gap
const WHEAT = { x: 52, z: 24 };     // a point inside the home field, for the arrow
const TRAIL = { x: 3,  z: 5  };     // the farm trailer (World.sellPoint when land has it)

const STEPS = [
  { id:'gate',    title:'To the wheat',     key:'W',
    text:'Hold Shift and run east down the lane to the gate in the field fence',
    legs: LEGS, target: GATE },
  { id:'wheat',   title:'Your first swing', key:'LMB',
    text:'Left click to swing the scythe through the wheat',
    then:'Hold the right button - the loose grain flies into your sack',
    target: WHEAT },
  { id:'sell',    title:'Sell it',          key:'E',
    text:'Walk back to the trailer by the barn and press E to pour it in',
    target: TRAIL },
  { id:'machine', title:'The tractor',      key:'E',
    text:'Buy the tractor in the shop, walk up to it and press E to climb in' },
];

const TIMEOUT = 90;      // never trap a player on a step

export function createTutorial(parent){
  const card = el('div', 'tut hidden');
  const keyWrap = el('div', 'tkey');
  const dir = el('span', 'tdir hidden');          // the little arrow for "walk that way"
  dir.appendChild(el('i'));
  const tt = el('div', 'tt');
  const tx = el('div', 'tx');
  const x = el('div', 'tx-x');
  x.innerHTML = '&#215;';
  x.title = 'Turn the hints off';
  card.appendChild(dir); card.appendChild(keyWrap); card.appendChild(tt); card.appendChild(tx); card.appendChild(x);
  parent.appendChild(card);
  x.addEventListener('click', ev => { ev.stopPropagation(); skipAll(); });
  card.addEventListener('click', () => next());        // clicking the pill moves on

  let i = -1, done = false, timer = 0, started = false, lastD = -1, lastTxt = '';
  let leg = 0;                       // which leg of the walking step is live
  const S = () => D.S;

  /** the trailer's live position when land publishes one, else the layout copy */
  function sellPoint(){
    try {
      const p = D.world && D.world.sellPoint;
      if (p && typeof p.x === 'number') return p;
    } catch (e){ /* world not up yet */ }
    return TRAIL;
  }

  /** the point the arrow and the metre count are aimed at right now */
  function legTarget(st){
    if (!st) return null;
    if (st.id === 'sell') return sellPoint();
    if (!st.target) return null;
    // the wheat hint only points while the player is still outside the field
    if (st.id === 'wheat'){
      const p0 = S().player?.pos;
      if (p0 && p0.x > 35) return null;
    }
    if (!st.legs || leg >= st.legs.length) return st.target;
    const p = S().player?.pos;
    if (p){
      const v = st.legs[leg];
      if (Math.hypot(p.x - v.x, p.z - v.z) < 4) leg++;
    }
    return leg < st.legs.length ? st.legs[leg] : st.target;
  }

  function start(){
    if (started || done) return;
    started = true;
    const s = S();
    if (!s || s.test) return;                                    // the #all start is not a tutorial
    if (s.tutorialDone) return;
    if ((s.stats?.cut || 0) > 0 || (s.stats?.sales || 0) > 0) return;   // not a new player
    i = 0;
    show();
  }

  function show(){
    const st = STEPS[i];
    if (!st){ finish(); return; }
    card.classList.remove('hidden');
    tt.textContent = st.title + '  ' + (i + 1) + '/' + STEPS.length;
    keyWrap.textContent = '';
    keyWrap.appendChild(keySpan(st.key));
    tx.textContent = st.text;
    lastTxt = st.text;
    // only the walking steps have somewhere to point
    dir.classList.toggle('hidden', !st.target);
    timer = 0; lastD = -1; leg = 0;
    point();
  }

  function setTx(t){
    if (t === lastTxt) return;
    lastTxt = t;
    tx.textContent = t;
  }

  /** rotate the little arrow towards the step's target (0 rad = straight ahead) */
  function point(){
    const st = STEPS[i];
    if (!st) return;
    const tgt = legTarget(st);
    dir.classList.toggle('hidden', !tgt);
    if (!tgt) return;
    const p = S().player?.pos;
    if (!p) return;
    const yaw = S().player.yaw || 0;
    const dx = tgt.x - p.x, dz = tgt.z - p.z;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);      // forward
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);       // right
    const a = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
    dir.style.transform = 'rotate(' + a.toFixed(3) + 'rad)';
    const d = Math.round(Math.hypot(dx, dz) / 2) * 2;
    if (d !== lastD){ lastD = d; setTx(st.text + '  (' + d + ' m)'); }
  }

  function next(){
    i++;
    if (i >= STEPS.length) finish(); else show();
  }

  function finish(){
    done = true;
    card.classList.add('hidden');
  }

  function skipAll(){
    if (done) return;
    D.S.tutorialDone = true;
    finish();
  }

  function update(dt){
    if (done || i < 0) return;
    if (S().photo) return;                        // photo mode is not the time for a hint
    const s = S();
    const st = STEPS[i];
    timer += dt;
    if (st.target) point();
    if (st.id === 'gate'){
      // reached the gate, or walked into the field through it
      const p = s.player?.pos;
      const near = p && Math.hypot(p.x - GATE.x, p.z - GATE.z) < 9;
      const inField = p && s.fieldsOpen?.home && p.x > 35;
      if (near || inField || (s.stats?.cut || 0) > 0) next();
      else if (timer > TIMEOUT) next();
    }
    else if (st.id === 'wheat'){
      // ONE hint, two halves: the swing first, then the gather. The text flips the
      // moment the first clumps fall, so the player is never told to gather grain
      // that is not lying on the ground yet, and the step only ends when both have
      // happened - which is exactly the round-7 timing (cut 923 ms, sack 1 473 ms).
      const cut = s.stats?.cut || 0, grain = s.sack?.grain || 0;
      if (cut > 0 && grain <= 0) setTx(st.then);
      if (cut > 0 && grain > 0) next();
      else if (timer > TIMEOUT) next();
    }
    else if (st.id === 'sell' && (s.stats?.sales || 0) > 0) next();
    else if (st.id === 'machine' && (s.player?.inVehicle || s.owns?.tractor)) next();
    else if (timer > TIMEOUT) next();
  }

  function reset(){
    done = false; started = false; i = -1; timer = 0; lastD = -1; leg = 0;
    card.classList.add('hidden');
    dir.classList.add('hidden');
  }

  return { el: card, start, update, skipAll, skip: skipAll, next, reset,
           get active(){ return !done && i >= 0; } };
}
