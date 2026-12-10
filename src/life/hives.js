// ---------------------------------------------------------------------------
// hives.js - three beehives by the sunflowers (shop, $3 000).  Each hive fills
// with honey over about six minutes - twice as fast when the sunflowers are
// ripe, 0.4x in the rain - up to six jars on the stand.  E collects them,
// $120 a jar.  The bees themselves are in wildlife.js so they can also visit
// the flower strips.
// Owner: life.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { D, regInteractable } from './deps.js';
import { buildVox, Rig, PointPool, rr } from './vox.js';
import { P } from './places.js';
import { groundY } from './herd.js';

const NH = 3, MAXJARS = 6;
export const hives = [];
let jarRig = null, hiveRig = null, tableRig = null, contacts = null, spark = null;
let act = null;
let filled = -1;
/** round 7: the fill timer, in seconds at the current rate (saved with the honey) */
let fillT = 0;
/** where the jars stand: a table 3.4 m south of the hive line, on the approach */
const STAND = { x: P.hives.x - 0.4, z: P.hives.z + 3.4 };
/**
 * Round 6 (b109): the round-5 note said the jars sat ON the table top but read
 * as hanging under it from a low eye.  The table is 0.72 m now - waist height,
 * the jars are clear of the rail - and a ready jar gets a warm spark over it, so
 * "there is honey to collect" is readable from ten metres and not only from the
 * E pill.
 */
const TOP = 0.72;

/** one skep: three boxes on a floor under a little roof, in four tones */
function hiveGeo() {
  return buildVox(v => {
    v.cube(0, 0.07, 0, 0.70, 0.14, 0.58, 0x8a6a45);            // the stand board
    v.cube(0, 0.055, 0.29, 0.70, 0.05, 0.06, 0x6f5334);        // its front edge, darker
    v.cube(0, 0.26, 0, 0.58, 0.24, 0.46, 0xe0d2b0);            // box 1
    v.cube(0, 0.50, 0, 0.58, 0.24, 0.46, 0xd0b87e);            // box 2
    v.cube(0, 0.72, 0, 0.58, 0.20, 0.46, 0xe0d2b0);            // box 3
    v.cube(0, 0.26, -0.235, 0.58, 0.24, 0.03, 0xc4b494);       // a shaded front face
    v.cube(0, 0.86, 0, 0.74, 0.09, 0.62, 0x6a4a2c);            // the roof
    v.cube(0, 0.905, 0, 0.62, 0.05, 0.50, 0x7d5a36);           // the roof ridge, lighter
    v.cube(0, 0.16, -0.245, 0.32, 0.05, 0.05, 0x2e2c2a);       // the entrance
    v.cube(0.20, 0.36, -0.245, 0.05, 0.05, 0.04, 0x2e2c2a);    // a propolised seam
  });
}

function jarGeo() {
  return buildVox(v => {
    v.cube(0, 0.09, 0, 0.13, 0.17, 0.13, 0xd89a2a, { jitter: 0.05 });
    v.cube(0, 0.155, 0, 0.135, 0.05, 0.135, 0xe8b83a, { jitter: 0.05 });  // the honey, lighter
    v.cube(0, 0.185, 0, 0.145, 0.035, 0.145, 0xc8452f, { jitter: 0.05 }); // the cloth lid
    v.cube(0, 0.10, -0.068, 0.09, 0.09, 0.012, 0xf2e2b0, { jitter: 0.04 });
  });
}

/**
 * The jar stand (round 3, brief 5; round 6, b109): a waist-high wooden table so
 * the jars are at eye height and the player can watch them fill instead of
 * hunting for six pots on the ground.  Built once, never moves.
 */
function tableGeo() {
  return buildVox(v => {
    v.cube(0, TOP, 0, 1.95, 0.08, 0.60, 0x8a6a45);             // the top
    v.cube(0, TOP - 0.055, 0, 1.78, 0.05, 0.46, 0x6a4a2c);     // the rail
    v.cube(0, TOP + 0.045, -0.26, 1.95, 0.05, 0.06, 0x9c7a50); // the front lip, lighter
    for (const sx of [-0.82, 0.82]) {
      for (const sz of [-0.22, 0.22]) {
        v.cube(sx, TOP * 0.5, sz, 0.10, TOP, 0.10, 0x7a5a3a);  // legs
      }
    }
    v.cube(0, TOP * 0.3, 0, 1.6, 0.05, 0.08, 0x6a4a2c);        // the stretcher
  });
}

function totalJars() {
  let n = 0;
  for (let i = 0; i < NH; i++) n += Math.floor(hives[i].fill);
  return n > MAXJARS ? MAXJARS : n;
}

function collect() {
  const jars = totalJars();
  if (jars <= 0) return;
  for (let i = 0; i < NH; i++) hives[i].fill -= Math.floor(hives[i].fill);
  if (D.State.addItem) D.State.addItem('honey', jars);
  if (D.State.bumpStat) D.State.bumpStat('honey', jars);
  if (D.Audio && D.Audio.play) D.Audio.play('coin');
  if (D.Bus && D.Bus.emit) D.Bus.emit('honey:collected', { jars: jars, x: P.hives.x, z: P.hives.z });
  filled = -1;
}

export function init(scene, contactPool) {
  contacts = contactPool;
  jarRig = new Rig(scene, [{ geo: jarGeo(), name: 'honey-jar' }], MAXJARS);
  // b109: a warm spark over every ready jar, so "collect" reads from a distance
  spark = new PointPool(scene, MAXJARS, 0.16, 0xffd47a, { spark: true, opacity: 0.9 });
  spark.points.name = 'life-honey-spark';
  spark.points.visible = false;
  spark.hideAll();
  spark.flush();
  hiveRig = new Rig(scene, [{ geo: hiveGeo(), name: 'hive' }], NH);
  tableRig = new Rig(scene, [{ geo: tableGeo(), name: 'jar-stand' }], 1);
  const y = groundY(P.hives.x, P.hives.z);
  const ty = groundY(STAND.x, STAND.z);
  for (let i = 0; i < NH; i++) {
    hives.push({ fill: 0, x: P.hives.x + (i - 1) * 2.2, z: P.hives.z - 1.4, y: y });
  }
  // the three hives themselves: one InstancedMesh, drawn once, never moves
  for (let i = 0; i < NH; i++) {
    const h = hives[i];
    const b = hiveRig.body(h.x, h.y, h.z, (i - 1) * 0.12, 1);
    hiveRig.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
    if (contacts) { h.slot = contacts.slot(); }
  }
  hiveRig.flush();
  const tb = tableRig.body(STAND.x, ty, STAND.z, 0, 1);
  tableRig.part(0, 0, tb, 0, 0, 0, 0, 0, 0, 1, 1, 1);
  tableRig.flush();
  act = regInteractable({
    id: 'hives:collect',
    pos: new THREE.Vector3(STAND.x, ty + 0.8, STAND.z),
    radius: 4.2,
    key: 'E',
    label: () => 'Collect honey',
    price: () => 0,
    enabled: () => !!(D.S.owns && D.S.owns.hives) && totalJars() > 0,
    action: collect,
    kind: 'pick',
  });
}

export function onBought() {
  // the hives are bought: they start empty and fill from now on
  for (let i = 0; i < NH; i++) hives[i].fill = 0;
}

export function update(dt, elapsed) {
  if (!jarRig) return;
  const S = D.S;
  const owned = !!(S.owns && S.owns.hives);
  if (hiveRig) hiveRig.setVisible(owned);
  if (tableRig) tableRig.setVisible(owned);
  if (!owned) {
    if (filled !== 0) { for (let i = 0; i < MAXJARS; i++) jarRig.hide(i); filled = 0; jarRig.flush(); }
    if (spark) { spark.points.visible = false; spark.hideAll(); spark.flush(); }
    return;
  }
  const rain = S.weather.kind === 'rain' || S.weather.kind === 'storm';
  let mul = 1;
  if (rain) mul = 0.4;
  if (S.fieldsOpen && S.fieldsOpen.sunflower) {
    const pct = D.Crops.fieldPct ? D.Crops.fieldPct('sunflower') : 0;
    if (pct < 0.85) mul *= 2;                 // the sunflowers are up and ripe
  }
  const rate = dt * mul / 180;                // two jars in six minutes per hive
  fillT += dt * mul;                          // round 7: the timer, at the same rate
  for (let i = 0; i < NH; i++) {
    const h = hives[i];
    if (h.fill < 2) h.fill = Math.min(2, h.fill + rate);
  }
  // whole jars plus a part-filled one, so the stand visibly rises between
  // collections instead of popping six pots onto the ground
  const whole = Math.floor(hives[0].fill + hives[1].fill + hives[2].fill);
  const frac = hives[0].fill + hives[1].fill + hives[2].fill - whole;
  const key = whole * 100 + Math.round(frac * 12);
  if (key !== filled) {
    filled = key;
    const ty = groundY(STAND.x, STAND.z) + TOP;
    for (let i = 0; i < MAXJARS; i++) {
      if (i < whole) {
        const b = jarRig.body(STAND.x - 1.0 + i * 0.4, ty, STAND.z, rr(0, 6.28), 1);
        jarRig.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
      } else if (i === whole && frac > 0.08) {
        // the next jar filling up: scaled in Y about its base
        const b = jarRig.bodyS(STAND.x - 1.0 + i * 0.4, ty, STAND.z, 0, 1, frac, 1);
        jarRig.part(0, i, b, 0, 0, 0, 0, 0, 0, 1, 1, 1);
      } else jarRig.hide(i);
    }
    jarRig.flush();
  }
  // the "there is honey" spark: one over each whole jar, pulsing
  if (spark) {
    const any = whole > 0;
    spark.points.visible = any;
    if (any) {
      const ty = groundY(STAND.x, STAND.z) + TOP;
      for (let i = 0; i < MAXJARS; i++) {
        if (i >= whole) { spark.hide(i); continue; }
        const k = 0.55 + 0.45 * Math.sin(elapsed * 2.2 + i * 1.3);
        spark.set(i, STAND.x - 1.0 + i * 0.4, ty + 0.30 + k * 0.06, STAND.z, k);
      }
      spark.flush();
    }
  }
}

export function resetDaily() { /* honey does not reset overnight */ }

// --------------------------------------------------------------- the save ---
/**
 * b71: how full each of the three hives is (0..2 jars), so the stand survives.
 * Round 7 (PROMPT 13) adds the FILL TIMER: `t` is how many seconds the three
 * hives have been filling at the current rate, which is what decides when the
 * next jar appears after a Continue.  Without it the hives come back full of
 * honey but the *pace* restarts from zero, and the player cannot tell.
 *   { fill:[f,f,f], t: seconds }
 */
export function fillState() {
  const out = [];
  for (let i = 0; i < NH; i++) {
    const h = hives[i];
    out.push(h ? Math.round(h.fill * 1000) / 1000 : 0);
  }
  return { fill: out, t: Math.round(fillT) };
}
export function setFill(o) {
  // round 4 shape: a bare [f,f,f] array.  Round 7 shape: { fill:[..], t:n }.
  const list = Array.isArray(o) ? o : (o && o.fill);
  if (!list) return;
  for (let i = 0; i < NH && i < list.length; i++) {
    if (!hives[i]) continue;
    hives[i].fill = Math.max(0, Math.min(2, +list[i] || 0));
  }
  if (o && !Array.isArray(o) && typeof o.t === 'number' && isFinite(o.t)) {
    fillT = Math.max(0, Math.min(600, o.t));
  }
  filled = -1;                     // redraw the jars on the next frame
}

/** internals for the console (window.DBG.life.subs.Hives.debug()) */
export function debug() {
  const out = { stand: [STAND.x, STAND.z], ground: +groundY(STAND.x, STAND.z).toFixed(2), jars: [] };
  for (let i = 0; i < MAXJARS; i++) {
    const m = new THREE.Matrix4();
    jarRig.meshes[0].getMatrixAt(i, m);
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    if (p.y > -100) out.jars.push([+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)]);
  }
  return out;
}
export function setQuality() {}
export function dodge() {}
export function writeDots(dots, i) {
  if (!(D.S.owns && D.S.owns.hives)) return i;
  const q = dots[i]; if (!q) return i;
  q.x = P.hives.x; q.z = P.hives.z; q.kind = 'hive';
  return i + 1;
}
