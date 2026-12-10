// The round minimap (DESIGN.md 14, round 5 brief P1-3 / b77).
//
// PROMPT 13 wants "fields, lanes, buildings, the pond, the machines, the dog, animals,
// eggs, crows and you". Round 4 drew a green circle with yellow rectangles; round 5 draws
// a MAP:
//   * every field in its own crop colour, with the harvested fraction as a darker fill
//     level climbing from the north edge;
//   * lanes as two thin tan ruts with a grassy middle;
//   * the pond and the stream in blue;
//   * buildings as small ROOF-SHAPED marks (a body plus a ridge), the barn red and the
//     farmhouse cream, plus the well, the coop and the shop;
//   * a north needle that is fixed north-up with an "N";
//   * the player as an arrow that turns with the yaw;
//   * dots for the machines, the dog, the animals, the eggs and the crows, each in its own
//     colour and size with a soft halo so they read on the green;
//   * a soft inner vignette and a 1 px rim, so it reads as an instrument.
//
// Still north up, still 256 px, still 30 Hz, still reads World.debugSolids / debugFields /
// debugLanes, Crops.fields, Life.minimapDots, S.machines and S.player.

import { D, cropPal } from './deps.js';
import { FIELDS, LANES, POND, STREAM, JETTY, YARD, BUILDINGS } from './layout.js';
import { clamp, lerp, el } from './dom.js';

const N = 256, R = N / 2;

// Life.minimapDots kinds. Anything not listed here is skipped (never guessed at): a new
// kind from life simply does not draw until hud learns it, which is safer than a wrong dot.
// Round 5: each kind gets its own colour AND its own radius, and every dot is drawn with a
// soft halo first so it reads on the green instead of disappearing into it.
const DOT_COLOUR = {
  chicken:'#f6e7c8', cow:'#efe3c6', dog:'#f0a83c', egg:'#fff8e2', crow:'#3a3a46',
  duck:'#f2ecd8', sheep:'#fbf7ec', horse:'#a06a42', cat:'#d8b078', fish:'#9fd8f0',
  rabbit:'#e2d6bc', hive:'#e8c07a', bee:'#f6cc3a',
};
const DOT_GLOW = {
  chicken:0.5, cow:0.55, dog:1.0, egg:0.9, crow:0.7, duck:0.5, sheep:0.5,
  horse:0.5, cat:0.6, fish:0.8, rabbit:0.5, hive:0.8, bee:0.7,
};
const DOT_R = { cow: 3.0, dog: 2.8, hive: 2.6, horse: 2.5, sheep: 2.4, crow: 2.2, egg: 1.9,
                chicken: 1.9, duck: 1.9, cat: 1.9, rabbit: 1.9, fish: 2.0, bee: 1.5 };

// the kinds land publishes in World.debugSolids (API.md): every entry is {x, z, w, d, kind}
// centred on x,z - trees and round props are squares of side 2r
const BUILDING_COLOUR = {
  house:'#f0e6cd', barn:'#c0392b', shed:'#8a6a45', trailer:'#d8b45a', stall:'#c8452f',
  shop:'#c8452f', well:'#a8a294', coop:'#9a7a52', doghouse:'#9a7a52', fence:'#8a6a45',
  bale:'#e0bc78', lamp:'#f6d98a', tree:'#3f6b2a', wall:'#a8a294',
  windmill:'#e8dfc6', bell:'#e8c46a', hive:'#e0b872',
};
// which kinds get a roof ridge drawn over the body (round 5: a roof mark, not a slab)
const ROOFED = { house:1, barn:1, shed:1, coop:1, doghouse:1, stall:1, shop:1, windmill:1 };

// the ground under the map, day and night. Round 5: a cooler, desaturated sage instead of
// a bright lawn green, so the crop colours and the dots are the loudest things on it.
const GROUND_DAY = ['#5f7448', '#425334'];
const GROUND_NIGHT = ['#2c3850', '#1e2739'];

// ---------------------------------------------------------------- b110
// The field colours are NOT hard-coded here any more. DESIGN 24.5 #2 says core publishes
// `CROPS[id].pal` in data.js and nobody picks a crop colour anywhere else, so the map,
// the fields and the HUD read the one table through `cropPal()` (deps.js). The old
// literal table is kept only as the last-resort fallback for a crop core does not know.
const CROP_FALLBACK = {
  wheat:'#d9a63f', barley:'#e6cf92', sunflower:'#e8a81e', corn:'#e2c052',
  pumpkin:'#c9631c', lavender:'#7e63a8',
};
/** the three stops a field is drawn with: lit head, head, dark head (all from the table) */
function fieldColours(crop){
  const p = cropPal(crop);
  return { lit: p.headLit, mid: p.head, dark: p.headDark, soil: p.soil, stalk: p.stalk };
}

function mix(a, b, t){
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) + (((pb >> 16) & 255) - ((pa >> 16) & 255)) * t);
  const g = Math.round(((pa >> 8) & 255) + (((pb >> 8) & 255) - ((pa >> 8) & 255)) * t);
  const bl = Math.round((pa & 255) + ((pb & 255) - (pa & 255)) * t);
  return 'rgb(' + r + ',' + g + ',' + bl + ')';
}

// 0 in full daylight, 1 in the middle of the night
function nightOf(t){
  const x = ((t % 1) + 1) % 1;
  if (x >= 0.84 || x < 0.16) return 1;
  if (x >= 0.20 && x < 0.26) return 1 - (x - 0.16) / 0.10;
  if (x >= 0.74 && x < 0.84) return (x - 0.74) / 0.10;
  return 0;
}

export function createMinimap(){
  const wrap = el('div', 'mini-wrap');
  const cv = document.createElement('canvas');
  cv.width = N; cv.height = N;
  const g = cv.getContext('2d');
  wrap.appendChild(cv);
  wrap.appendChild(el('div', 'mini-ring'));
  wrap.appendChild(el('div', 'mini-n', 'N'));

  let scale = 2.4, acc = 0, lastPx = 1e9, lastPz = 1e9;
  // round 11 probe hook: `setZoom(v)` PINS the map scale (v > 0) so a proof can hold the
  // near (1.9) and far (0.5) ends of the curve still; `setZoom(0)` hands it back to the
  // distance curve. Nothing in the game calls it - DBG does, from a probe.
  let pinned = 0;

  function fields(){
    const cf = D.crops?.fields;
    if (Array.isArray(cf) && cf.length) return cf;
    return FIELDS.map(f => ({ id: f.id, def: f, alive: 0, total: 0 }));
  }

  // World.debugFields = [{id, x0, z0, x1, z1}] when land exports it (API.md request);
  // until then the copies in layout.js are used.
  function rects(){
    const df = D.world?.debugFields;
    const out = [];
    if (Array.isArray(df) && df.length){
      for (const r of df){
        if (!r || r.x0 == null) continue;
        const known = FIELDS.find(f => f.id === r.id);
        out.push({ id: r.id, x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1,
                   colour: (known && known.colour) || (r.colour) || '#e8c15a',
                   name: (known && known.name) || r.name || r.id });
      }
    }
    if (!out.length){
      for (const f of FIELDS) out.push({ id: f.id, x0: f.x0, z0: f.z0, x1: f.x1, z1: f.z1,
                                         colour: f.colour, name: f.name });
    }
    return out;
  }

  function owned(id){ return !!(D.S.fieldsOpen && D.S.fieldsOpen[id]); }

  /* Round 10 (g14b): the pond and the jetty come from land when he publishes them
     (`World.pond = {x,z,r}`, `World.jetty = {ax,az,bx,bz}`, API.md request of round 9,
     repeated in the round-10 brief). The layout.js copies stay the fallback so the map
     is never blank, and every draw below reads these two readers instead of the copies. */
  function pondData(){
    const p = D.world && D.world.pond;
    if (p && p.x != null && p.z != null){
      return { x: +p.x, z: +p.z, r: (p.r > 0 ? +p.r : POND.r), src: 'world' };
    }
    return { x: POND.x, z: POND.z, r: POND.r, src: 'layout' };
  }
  function jettyData(){
    const j = D.world && D.world.jetty;
    if (j && j.ax != null && j.bx != null) return { ax:+j.ax, az:+j.az, bx:+j.bx, bz:+j.bz, src:'world' };
    return { ax: JETTY.ax, az: JETTY.az, bx: JETTY.bx, bz: JETTY.bz, src: 'layout' };
  }
  /** which way a field's drill rows run: core's `rowAxis` on the live field def, else the table */
  function rowAxisOf(f, r){
    const def = (f && f.def) || null;
    const id = (r && r.id) || (f && f.id) || '';
    const live = (D.data && D.data.FIELDS ? D.data.FIELDS : []).find(x => x && x.id === id);
    const ax = (def && def.rowAxis) || (live && live.rowAxis) || (r && r.rowAxis) || 'x';
    return ax === 'z' ? 'z' : 'x';
  }

  function pctOf(f){
    // round 7: f.total counts the volunteers outside the fence, so the fill over the
    // drawn rectangle is the cut plants over the PLANTED rows (f.planted_n)
    if (f.planted_n > 0) return clamp((f.cutCount || 0) / f.planted_n, 0, 1);
    if (D.crops?.fieldPct){ const p = D.crops.fieldPct(f.id); if (typeof p === 'number') return p; }
    if (f.total > 0) return clamp(1 - (f.alive || 0) / f.total, 0, 1);
    const c = D.S.stats?.cut || 0;
    return owned(f.id) ? clamp(c / 4000, 0, 1) : 0;
  }

  function update(dt){
    acc += dt;
    const p = D.S.player?.pos;
    const px = p ? p.x : 0, pz = p ? p.z : 0;
    const dist = Math.hypot(px, pz);
    // round 3: the old curve sat at 2.6 in the yard, which turned the 60 m dirt
    // rectangle into a blob that filled the map and hid the six fields. 1.9 keeps
    // the yard readable and still shows three or four fields around it.
    const want = pinned > 0 ? pinned : clamp(96 / (dist * 0.62 + 50), 0.5, 1.9);
    scale = lerp(scale, want, clamp(dt * 3, 0, 1));
    if (acc < 1 / 30 && Math.abs(px - lastPx) < 0.05 && Math.abs(pz - lastPz) < 0.05) return;
    acc = 0; lastPx = px; lastPz = pz;
    draw(px, pz);
  }

  /** a rounded rectangle path (the canvas has no roundRect everywhere) */
  function rrPath(x, y, w, h, r){
    const rr = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rr, y);
    g.lineTo(x + w - rr, y); g.quadraticCurveTo(x + w, y, x + w, y + rr);
    g.lineTo(x + w, y + h - rr); g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    g.lineTo(x + rr, y + h); g.quadraticCurveTo(x, y + h, x, y + h - rr);
    g.lineTo(x, y + rr); g.quadraticCurveTo(x, y, x + rr, y);
    g.closePath();
  }

  /** the normal of a polyline point, so a lane can be drawn as two ruts */
  function normalAt(lane, i, out){
    const a = lane[Math.max(0, i - 1)], b = lane[Math.min(lane.length - 1, i + 1)];
    const ax = a[0] != null ? a[0] : a.x, az = a[1] != null ? a[1] : a.z;
    const bx = b[0] != null ? b[0] : b.x, bz = b[1] != null ? b[1] : b.z;
    let dx = bx - ax, dz = bz - az;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l; dz /= l;
    out.x = -dz; out.z = dx;
    return out;
  }
  const NM = { x: 0, z: 0 };

  function draw(px, pz){
    const S = D.S;
    // round 8 (b132): at Low quality the map drops its decoration - no drill rows, no
    // cut line, no halos, no vignette - and keeps the six flat crop fills, the lanes,
    // the water, the buildings, the marks and the rim. It must never break.
    const lowq = S && S.quality === 'low';
    g.save();
    g.clearRect(0, 0, N, N);
    // ground
    const nt = nightOf(S.t || 0);
    const grd = g.createRadialGradient(R, R, 10, R, R, R);
    grd.addColorStop(0, mix(GROUND_DAY[0], GROUND_NIGHT[0], nt));
    grd.addColorStop(1, mix(GROUND_DAY[1], GROUND_NIGHT[1], nt));
    g.fillStyle = grd; g.beginPath(); g.arc(R, R, R, 0, 7); g.fill();

    g.beginPath(); g.arc(R, R, R - 1, 0, 7); g.clip();
    g.translate(R, R); g.scale(scale, scale); g.translate(-px, -pz);
    const k = 1 / scale;                       // one screen pixel, in world metres

    // ---- yard: a soft dirt patch with a feathered edge, not a hard brown slab
    const ycx = (YARD.x0 + YARD.x1) / 2, ycz = (YARD.z0 + YARD.z1) / 2;
    const yrad = Math.max(YARD.x1 - YARD.x0, YARD.z1 - YARD.z0) * 0.66;
    const yg = g.createRadialGradient(ycx, ycz, yrad * 0.25, ycx, ycz, yrad);
    yg.addColorStop(0, 'rgba(150,120,82,.80)');
    yg.addColorStop(0.66, 'rgba(140,112,76,.55)');
    yg.addColorStop(1, 'rgba(140,112,76,0)');
    g.fillStyle = yg;
    rrPath(YARD.x0 - 4, YARD.z0 - 4, (YARD.x1 - YARD.x0) + 8, (YARD.z1 - YARD.z0) + 8, 12);
    g.fill();

    // ---- water (round 9, b145). Land rebuilt the pond as blue-green water with a
    // shore band, lily pads and a lit jetty (c94, DESIGN 27.3 B), so the map's water
    // follows him instead of the old flat blue: a sand shore ring, a blue-green body
    // with a cooler deep centre, a pale rim, the stream as the same ribbon, and the
    // jetty as a plank tick from the bank to its far end. The two water hexes are
    // land's own palette stops (uShallow / uDeep in src/world/water.js) lifted one
    // value step so they still read on the map at night and at Low quality.
    const WAT_SHALLOW = '#4e7d6a';
    const WAT_DEEP = '#1d4a52';
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(78,125,106,.75)'; g.lineWidth = 5;
    g.beginPath();
    STREAM.forEach((p2, i) => { if (i === 0) g.moveTo(p2[0], p2[1]); else g.lineTo(p2[0], p2[1]); });
    g.stroke();
    g.strokeStyle = 'rgba(170,215,220,.4)'; g.lineWidth = 1.6 * k;
    g.beginPath();
    STREAM.forEach((p2, i) => { if (i === 0) g.moveTo(p2[0], p2[1]); else g.lineTo(p2[0], p2[1]); });
    g.stroke();
    // the pond: an ellipse squashed a little, so it reads as water and not as a dot.
    // Round 10 (g14b): the centre and the radius are land's `World.pond` when he publishes it.
    const P = pondData();
    const pw = P.r, ph = P.r * 0.82;
    g.strokeStyle = 'rgba(214,196,150,.62)'; g.lineWidth = 3.4 * k;      // the shore band
    g.beginPath(); g.ellipse(P.x, P.z, pw + 1.8, ph + 1.5, 0.3, 0, 7); g.stroke();
    const wg = g.createRadialGradient(P.x, P.z, pw * 0.15, P.x, P.z, pw);
    wg.addColorStop(0, WAT_DEEP);
    wg.addColorStop(0.62, mix(WAT_DEEP, WAT_SHALLOW, 0.55));
    wg.addColorStop(1, WAT_SHALLOW);
    g.fillStyle = wg;
    g.beginPath(); g.ellipse(P.x, P.z, pw, ph, 0.3, 0, 7); g.fill();
    g.strokeStyle = 'rgba(178,224,214,.5)'; g.lineWidth = 1.2 * k;
    g.beginPath(); g.ellipse(P.x, P.z, pw, ph, 0.3, 0, 7); g.stroke();
    // the jetty: a dark under-line, a warm plank line on top and a lit dot at the end
    const jt = jettyData();
    if (jt && jt.ax != null){
      g.strokeStyle = 'rgba(18,13,7,.85)'; g.lineWidth = 3.6 * k;
      g.beginPath(); g.moveTo(jt.ax, jt.az); g.lineTo(jt.bx, jt.bz); g.stroke();
      g.strokeStyle = '#a8834e'; g.lineWidth = 2.0 * k;
      g.beginPath(); g.moveTo(jt.ax, jt.az); g.lineTo(jt.bx, jt.bz); g.stroke();
      g.fillStyle = '#f0c878';
      g.beginPath(); g.arc(jt.bx, jt.bz, 1.5 * k + 0.8, 0, 7); g.fill();
    }

    // ---- lanes: TWO thin tan ruts with the grassy middle left showing (P1-3)
    const lanes = D.world?.debugLanes || LANES;
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = 'rgba(196,166,116,.9)'; g.lineWidth = Math.max(1.1, 1.5 * k);
    for (const lane of lanes){
      if (!lane || lane.length < 2) continue;
      for (const side of [-1, 1]){
        g.beginPath();
        for (let i = 0; i < lane.length; i++){
          normalAt(lane, i, NM);
          const a = lane[i];
          const x = (a[0] != null ? a[0] : a.x) + NM.x * 1.5 * side;
          const z = (a[1] != null ? a[1] : a.z) + NM.z * 1.5 * side;
          if (i === 0) g.moveTo(x, z); else g.lineTo(x, z);
        }
        g.stroke();
      }
    }

    // ---- fields: each in its own crop colour, the harvested fraction as a darker fill
    // level climbing from the north edge (P1-3)
    const rs = rects();
    const fl = fields();
    for (const r of rs){
      const f = fl.find(x => x.id === r.id) || { id: r.id, def: r, alive: 0, total: 0 };
      const w = r.x1 - r.x0, d = r.z1 - r.z0;
      const has = owned(r.id);
      const p = has ? clamp(pctOf(f), 0, 1) : 0;
      const crop = String(f.crop || (f.def && f.def.crop) || r.crop || '').toLowerCase();
      // b110: the colour comes from core's CROPS[id].pal, never from a literal here
      const fc = fieldColours(crop);
      const col = fc.mid || CROP_FALLBACK[crop] || '#d9a63f';
      g.save();
      rrPath(r.x0, r.z0, w, d, 2.5);
      g.fillStyle = has ? col : '#7d7a6d';
      g.globalAlpha = has ? 0.95 : 0.45;
      g.fill();
      // drill rows: darker lines in the crop's own dark stop, RUNNING THE WAY THE FIELD IS
      // PLANTED. Round 10 (g14b): core's `rowAxis` ('x' or 'z', data.js FIELDS and every
      // Crops.fields[i].def) decides it - round 9 drew every field's rows along z, which
      // turned the two rowAxis:'z' fields right and the four rowAxis:'x' fields sideways.
      if (has && Math.max(w, d) * scale > 26 && !lowq){
        const axis = rowAxisOf(f, r);
        g.globalAlpha = 0.16;
        g.strokeStyle = fc.dark; g.lineWidth = 0.7 * k;
        g.beginPath();
        if (axis === 'z'){
          const step = Math.max(3, w / 8);
          for (let x = r.x0 + step; x < r.x1 - 0.5; x += step){ g.moveTo(x, r.z0 + 1); g.lineTo(x, r.z1 - 1); }
        } else {
          const step = Math.max(3, d / 8);
          for (let z = r.z0 + step; z < r.z1 - 0.5; z += step){ g.moveTo(r.x0 + 1, z); g.lineTo(r.x1 - 1, z); }
        }
        g.stroke();
      }
      // the harvested fraction: stubble from the north edge down, with a bright cut line
      if (has && p > 0.004 && !lowq){
        g.globalAlpha = 1;
        const hh = d * p;
        g.save();
        rrPath(r.x0, r.z0, w, d, 2.5); g.clip();
        // the stubble is the crop's own soil/stalk stop, not a brown I invented
        g.fillStyle = mix(fc.soil, fc.stalk, 0.35);
        g.globalAlpha = 0.78;
        g.fillRect(r.x0, r.z0, w, hh);
        g.globalAlpha = 1;
        g.strokeStyle = fc.headLit; g.lineWidth = 1.1 * k;
        g.beginPath(); g.moveTo(r.x0, r.z0 + hh); g.lineTo(r.x1, r.z0 + hh); g.stroke();
        g.restore();
      }
      g.globalAlpha = 1;
      g.strokeStyle = has ? 'rgba(242,230,205,.45)' : 'rgba(242,230,205,.6)';
      g.lineWidth = 1.1 * k * 1.5;
      g.stroke();
      g.restore();
      if (!has && w * scale > 34){
        g.save();
        g.translate(r.x0 + w / 2, r.z0 + d / 2);
        g.scale(k, k);
        g.fillStyle = 'rgba(12,17,25,.82)';
        const tw = 56, th = 14;
        rrPath(-tw / 2, -th / 2, tw, th, 4); g.fill();
        g.fillStyle = '#f2e6cd'; g.font = '600 9px ' + 'Noto Serif KR,Georgia,serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('매물', 0, 1);
        g.restore();
      }
    }

    // ---- buildings: a body plus a ROOF RIDGE, so a barn reads as a barn (P1-3)
    const solids = D.world?.debugSolids;
    const list = Array.isArray(solids) && solids.length ? solids : BUILDINGS;
    for (let i = 0; i < list.length; i++){
      const b = list[i];
      if (!b || b.x == null) continue;
      const w = Math.max(b.w || 3, 1.2), d = Math.max(b.d || 3, 1.2);
      const kind = b.kind || '';
      const col = BUILDING_COLOUR[kind] || '#b9ab8e';
      if (kind === 'tree'){
        g.fillStyle = col;
        g.beginPath(); g.arc(b.x, b.z, Math.max(w, d) * 0.5, 0, 7); g.fill();
        continue;
      }
      const x0 = b.x - w / 2, z0 = b.z - d / 2;
      g.fillStyle = col;
      g.fillRect(x0, z0, w, d);
      if (ROOFED[kind]){
        // the ridge runs along the long axis: a darker band down the middle
        g.fillStyle = 'rgba(20,14,8,.34)';
        if (w >= d) g.fillRect(x0, b.z - d * 0.16, w, d * 0.32);
        else g.fillRect(b.x - w * 0.16, z0, w * 0.32, d);
      }
      g.strokeStyle = 'rgba(16,12,6,.55)'; g.lineWidth = 0.9 * k;
      g.strokeRect(x0, z0, w, d);
    }

    // ---- machines, with a nose so you can see which way one is pointing
    for (const mk of ['tractor', 'combine']){
      const m = S.machines?.[mk];
      if (!m || !m.pos) continue;
      const rr = 3.6 * k;
      dot(m.pos.x, m.pos.z, rr, mk === 'tractor' ? '#f05a3c' : '#37b06a', 1.0);
      const yaw = m.yaw || 0;
      g.strokeStyle = 'rgba(242,230,205,.9)'; g.lineWidth = 1.2 * k;
      g.beginPath();
      g.moveTo(m.pos.x, m.pos.z);
      g.lineTo(m.pos.x - Math.sin(yaw) * rr * 2.1, m.pos.z - Math.cos(yaw) * rr * 2.1);
      g.stroke();
    }

    // ---- life: chickens, eggs, cows, the dog, sheep, ducks, horses, the cat, crows,
    // rabbits, fish and the hives. Each in its own colour and size with a soft halo.
    const dots = D.life?.minimapDots;
    if (Array.isArray(dots)){
      for (let i = 0; i < dots.length; i++){
        const d = dots[i];
        if (!d || d.x == null) continue;
        const col = DOT_COLOUR[d.kind];
        if (!col) continue;
        dot(d.x, d.z, (DOT_R[d.kind] || 1.8) * k, col, DOT_GLOW[d.kind] == null ? 0.6 : DOT_GLOW[d.kind]);
      }
    }
    // the dog, straight from S if life has not published dots yet
    if ((!Array.isArray(dots) || !dots.length) && S.dog?.pos){
      dot(S.dog.pos.x, S.dog.pos.z, 2.6 * k, DOT_COLOUR.dog, 1);
    }

    g.restore();

    // ---- the player: an arrow that turns with the yaw, always the same size
    g.save();
    g.translate(R, R);
    const yaw = S.player?.yaw || 0;
    g.rotate(-yaw);
    const ar = 9;
    g.beginPath();
    g.moveTo(0, -ar); g.lineTo(ar * 0.62, ar * 0.78); g.lineTo(0, ar * 0.42); g.lineTo(-ar * 0.62, ar * 0.78);
    g.closePath();
    g.fillStyle = '#f2e6cd'; g.fill();
    g.strokeStyle = 'rgba(10,15,22,.9)'; g.lineWidth = 1.6; g.stroke();
    g.restore();

    // ---- the north needle: fixed north-up, with an N (P1-3)
    g.save();
    g.translate(R, 13);
    g.beginPath();
    g.moveTo(0, -7); g.lineTo(4.6, 5); g.lineTo(0, 2.4); g.lineTo(-4.6, 5); g.closePath();
    g.fillStyle = 'rgba(232,196,106,.92)'; g.fill();
    g.strokeStyle = 'rgba(10,15,22,.7)'; g.lineWidth = 1; g.stroke();
    g.restore();
    g.save();
    g.font = '700 10px ' + 'Noto Serif KR,Georgia,serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(242,230,205,.95)';
    g.shadowColor = 'rgba(6,10,17,.9)'; g.shadowBlur = 3;
    g.fillText('N', R, 27);
    g.restore();

    // ---- a soft inner vignette and a 1 px DARK rim: an instrument, not a sticker
    // (round 8, b132: the rim is dark so the map reads as a card on any sky, and the
    // vignette is skipped at Low quality with the rest of the decoration)
    if (!lowq){
      const vg = g.createRadialGradient(R, R, R * 0.58, R, R, R);
      vg.addColorStop(0, 'rgba(8,12,19,0)');
      vg.addColorStop(0.74, 'rgba(8,12,19,.10)');
      vg.addColorStop(1, 'rgba(8,12,19,.46)');
      g.fillStyle = vg; g.beginPath(); g.arc(R, R, R, 0, 7); g.fill();
    }
    g.strokeStyle = 'rgba(8,12,19,.92)'; g.lineWidth = 1;
    g.beginPath(); g.arc(R, R, R - 0.5, 0, 7); g.stroke();
    // round 11 (A11, the contrast table): the dark rim alone reads on a BRIGHT sky and
    // disappears on a night one (1.18:1 against rgb(20,30,58)). A cool light hairline one
    // pixel inside it is the other half of the pair: on a night sky IT is the edge that
    // reads (3.6:1), on a bright sky the dark rim does (8.7:1). Together the disc has a
    // boundary at every hour.
    g.strokeStyle = 'rgba(242,230,205,.45)'; g.lineWidth = 1;
    g.beginPath(); g.arc(R, R, R - 2, 0, 7); g.stroke();
  }

  /** one dot: a soft halo first so it reads on the green, then the core (P1-3) */
  function dot(x, y, r, col, glow){
    if (glow > 0 && D.S?.quality !== 'low'){
      g.globalAlpha = 0.28 * glow;
      g.fillStyle = col;
      g.beginPath(); g.arc(x, y, r * 2.5, 0, 7); g.fill();
      g.globalAlpha = 1;
    }
    g.fillStyle = col;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    g.strokeStyle = 'rgba(10,15,22,.55)'; g.lineWidth = 0.7;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
  }

  draw(0, 18);
  /* ---------------------------------------------------------------- round 13 (H1)
     The six field fills, measured where they are made. `draw()` puts body =
     CROPS[id].pal.head at .95 alpha over the map ground and the harvested band =
     mix(soil, stalk, .35) at .78 over that body; this reproduces both composites and
     returns the Lab deltaE76 between every pair of bodies and between each body and its
     own band, because the row is a NUMBER ("minimum Lab deltaE 15 between any two field
     fills") and a png cannot prove a number. Console-only, never per frame. */
  function rgb2lab(c){
    const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const r = f(c[0]), g2 = f(c[1]), b = f(c[2]);
    const x = (r * 0.4124 + g2 * 0.3576 + b * 0.1805) / 0.95047;
    const y = (r * 0.2126 + g2 * 0.7152 + b * 0.0722);
    const z = (r * 0.0193 + g2 * 0.1192 + b * 0.9505) / 1.08883;
    const q = v => v > 0.008856 ? Math.cbrt(v) : (7.787 * v + 16 / 116);
    const X = q(x), Y = q(y), Z = q(z);
    return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
  }
  function dE76(a, b){
    const la = rgb2lab(a), lb = rgb2lab(b);
    return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
  }
  function hx(h){
    const n = parseInt(String(h).slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function fillProbe(){
    const ids = ['wheat', 'barley', 'sunflower', 'corn', 'pumpkin', 'lavender'];
    const base = hx(GROUND_DAY[0]);
    const rows = [];
    for (const id of ids){
      const p = cropPal(id);
      const body = [0, 1, 2].map(i => Math.round(hx(p.head)[i] * 0.95 + base[i] * 0.05));
      const soil = hx(p.soil), stalk = hx(p.stalk);
      const bandSrc = [0, 1, 2].map(i => Math.round(soil[i] + (stalk[i] - soil[i]) * 0.35));
      const band = [0, 1, 2].map(i => Math.round(bandSrc[i] * 0.78 + body[i] * 0.22));
      rows.push({ id, head: p.head, body, band });
    }
    const pairs = [];
    let min = 1e9, minPair = '';
    for (let i = 0; i < rows.length; i++){
      for (let j = i + 1; j < rows.length; j++){
        const d = dE76(rows[i].body, rows[j].body);
        pairs.push(rows[i].id + '/' + rows[j].id + ' ' + d.toFixed(1));
        if (d < min){ min = d; minPair = rows[i].id + '/' + rows[j].id; }
      }
    }
    return {
      minBodyDeltaE: +min.toFixed(1), minPair, pairs,
      bandDeltaE: rows.map(r => r.id + ' ' + dE76(r.body, r.band).toFixed(1)),
      bodies: rows.map(r => r.id + ' ' + r.head + ' -> ' + r.body.join(',')),
    };
  }

  return {
    el: wrap, update, draw, canvas: cv,
    /** probe hook (round 11): pin the map scale for a still proof, 0 to release */
    setZoom(v){ pinned = (typeof v === 'number' && v > 0) ? v : 0; acc = 1; lastPx = 1e9; },
    get zoom(){ return scale; },
    /** probe hook (round 13): the six field fills and their deltaE, see above */
    fillProbe,
  };
}
