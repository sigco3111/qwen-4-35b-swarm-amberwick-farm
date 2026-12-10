// The rounded "[E] Sell grain  $0" pill (DESIGN 14). farmer sends it every frame through
// Hud.setPrompt() or the prompt:show event; hud projects nothing itself (farmer already did),
// but it clamps the pill inside the viewport, keeps it off the crosshair and off the bottom
// band where the goal chip and the tutorial pill live, and fades it with distance.
//
// Round 2: a small STACK of up to three pills, so two things in range do not overwrite each
// other. A pill that stops being sent fades away once the sender is visibly alive again (farmer
// only re-sends when the prompt moves, so a pill must not blink out while he is quiet), and
// everything hides while a screen or photo mode is open.

import { D, toolBox } from './deps.js';
import { el, clamp, money } from './dom.js';

const MAX = 3;          // pills on screen at once
const STALE = 0.55;     // seconds a pill may go without an update while the sender is alive
const SEND_LIVE = 0.4;  // if the sender has been quiet longer than this, stop expiring pills
const FADE = 6;         // fade speed

export function createPrompts(layer, opts){
  const host = el('div', 'prompts');
  layer.appendChild(host);

  const pool = [];      // { node, key, labNode, price, x, y, dist, age, fade, id, text }
  let blocked = false;
  let lastSend = -99;   // seconds since the last set() from farmer
  let since = 0;        // seconds since the last update()

  function blockedNow(){
    try { return !!(opts && opts.blocked && opts.blocked()); } catch (e){ return blocked; }
  }

  /** the rectangles the pills must stay out of this frame (round 4, b68): an array */
  function avoidNow(){
    try { return (opts && opts.avoid) ? opts.avoid() : null; } catch (e){ return null; }
  }

  /* --------------------------------------------------- collision (round 4, b68)
     A pill must never land on the crosshair, another pill, the fishing bar, the miller
     chip, the machine card, the money card, the goal chip, the tutorial pill or a banner.
     index.js hands us every live rectangle through opts.avoid(); the pills already placed
     this frame are added as we go. The exit with the smallest move wins, so a pill only
     ever slides a few pixels instead of teleporting across the frame. */
  const work = [];          // scratch: the live panels plus the pills placed so far, this frame
  const order = [];         // scratch: pool indices, nearest the crosshair first
  const EMPTY = [];
  function byCentre(a, b){ return centreDist(pool[a]) - centreDist(pool[b]); }
  function centreDist(p){
    const dx = p.x - innerWidth * 0.5, dy = p.y - innerHeight * 0.5;
    return dx * dx + dy * dy;
  }
  function hits(x, y, hw, hh, r){
    return x + hw > r.x0 && x - hw < r.x1 && y + hh > r.y0 && y - hh < r.y1;
  }
  function free(x, y, hw, hh, rects){
    for (let i = 0; i < rects.length; i++) if (hits(x, y, hw, hh, rects[i])) return false;
    return true;
  }
  function area(x, y, hw, hh, r){
    const ox = Math.min(x + hw, r.x1) - Math.max(x - hw, r.x0);
    const oy = Math.min(y + hh, r.y1) - Math.max(y - hh, r.y0);
    return ox > 0 && oy > 0 ? ox * oy : 0;
  }
  /**
   * Slide (x,y) clear of every rect. A candidate position is scored
   * (is it free ? 0 : 1) * 1e6 + overlapped area * 1e3 + distance moved, so the pill always
   * ends in the nearest spot that touches nothing, and in a crowded corner (the top-right
   * column: clock, miller chip, minimap) it slides out to the side instead of ping-ponging.
   */
  function resolve(x, y, hw, hh, rects, W, H){
    for (let it = 0; it < 4; it++){
      if (free(x, y, hw, hh, rects)) break;
      let best = null;
      for (let i = 0; i < rects.length; i++){
        const r = rects[i];
        if (!hits(x, y, hw, hh, r)) continue;
        const cand = [
          [r.x0 - hw - 5, y], [r.x1 + hw + 5, y],
          [x, r.y0 - hh - 5], [x, r.y1 + hh + 5],
          [r.x0 - hw - 5, r.y0 - hh - 5], [r.x1 + hw + 5, r.y0 - hh - 5],
          [r.x0 - hw - 5, r.y1 + hh + 5], [r.x1 + hw + 5, r.y1 + hh + 5],
        ];
        for (let k = 0; k < 8; k++){
          const nx = clamp(cand[k][0], hw + 6, W - hw - 6);
          const ny = clamp(cand[k][1], hh + 34, H - hh - 10);
          let oa = 0;
          for (let j = 0; j < rects.length; j++) oa += area(nx, ny, hw, hh, rects[j]);
          const score = (oa > 0 ? 1e6 : 0) + oa * 1e3 + Math.abs(nx - x) + Math.abs(ny - y);
          if (!best || score < best.score) best = { score, nx, ny };
        }
      }
      if (!best) break;
      x = best.nx; y = best.ny;
    }
    p_out.x = x; p_out.y = y;
    return p_out;
  }
  const p_out = { x: 0, y: 0 };

  /** true while farmer is actually sending: only then may a pill expire on its own */
  function senderAlive(){ return since - lastSend < SEND_LIVE; }

  function make(){
    const pill = el('div', 'prompt');
    const key = el('span', 'key');
    const label = el('span', 'plabel');
    const price = el('span', 'pprice');
    pill.appendChild(key); pill.appendChild(label); pill.appendChild(price);
    pill.style.opacity = '0';
    host.appendChild(pill);
    return { node: pill, key, labNode: label, price, x: 0, y: 0, dist: 4, age: 99, fade: 0,
             id: '', text: '', force: false, priceVal: 0, poor: false };
  }

  function find(id){
    for (const p of pool) if (p.id === id) return p;
    return null;
  }

  /** p = { key, label, price, screenPos:{x,y}, dist, radius, id, priceLabel } */
  function set(p){
    if (!p || blockedNow()) return clear();
    const id = String(p.id != null && p.id !== '' ? p.id : ((p.key || 'E') + ':' +
      (typeof p.label === 'function' ? (p.label() || '') : (p.label || ''))));
    let pill = find(id);
    if (!pill){
      if (pool.length < MAX){ pill = make(); pool.push(pill); }
      else {
        // every slot is busy and fresh: take the one that has waited longest
        pill = pool[0];
        for (const q of pool) if (q.age > pill.age) pill = q;
        if (pill.age < STALE) return;          // all three are live - leave them alone
      }
    }
    pill.id = id;
    pill.age = 0;
    pill.force = false;
    lastSend = since;
    pill.key.textContent = String(p.key || 'E').slice(0, 4);
    const lab = typeof p.label === 'function' ? (p.label() || '') : (p.label || '');
    if (lab !== pill.text){ pill.text = lab; pill.labNode.textContent = lab; }
    const pr = typeof p.price === 'function' ? p.price() : p.price;
    pill.priceVal = pr && pr > 0 ? pr : 0;
    if (pill.priceVal){
      pill.price.textContent = money(pill.priceVal);
      pill.price.classList.remove('free');
      pill.price.style.display = '';
    } else if (p.priceLabel){
      pill.price.textContent = p.priceLabel;
      pill.price.classList.add('free');
      pill.price.style.display = '';
    } else pill.price.style.display = 'none';
    const sp = p.screenPos;
    pill.x = sp && sp.x != null ? sp.x : innerWidth * 0.5;
    pill.y = sp && sp.y != null ? sp.y : innerHeight * 0.58;
    pill.dist = typeof p.dist === 'number' ? p.dist : (p.radius ? p.radius : 4);
  }

  function clear(){ for (const p of pool){ p.age = Math.max(p.age, STALE); p.force = true; } }

  function kill(p){
    p.node.remove();
    const i = pool.indexOf(p);
    if (i >= 0) pool.splice(i, 1);
  }

  function update(dt){
    const W = innerWidth, H = innerHeight;
    const cx = W * 0.5, cy = H * 0.5;
    const hide = blockedNow();
    const obs = hide ? EMPTY : (avoidNow() || EMPTY);
    since += dt;
    // farmer only re-sends a pill when it changes, so a pill is allowed to live while he is
    // quiet; once he is sending again, anything he has stopped sending fades away
    const alive = senderAlive();
    for (let i = pool.length - 1; i >= 0; i--){
      const p = pool[i];
      // b111: the price is the gold accent the moment it can be paid and goes grey the
      // moment it cannot - re-checked every frame because the purse moves between sends
      if (p.priceVal){
        const poor = (D.S.money || 0) < p.priceVal;
        if (poor !== p.poor){ p.poor = poor; p.price.classList.toggle('poor', poor); }
      }
      p.age += dt;
      if (hide || p.force){ p.fade = Math.max(0, p.fade - dt * 10); }
      else if (alive && p.age > STALE){ p.fade = Math.max(0, p.fade - dt * FADE); }
      else p.fade = Math.min(1, p.fade + dt * 9);
      if (p.fade <= 0.001 && (hide || p.force || (alive && p.age > STALE + 0.2))) kill(p);
    }
    if (!pool.length) return;

    // place them: the pill nearest the crosshair (the one the player is aiming at) keeps its
    // spot, the others slide out of the way of it and of every panel
    order.length = 0;
    for (let i = 0; i < pool.length; i++) order.push(i);
    if (order.length > 1) order.sort(byCentre);
    // one working list per frame: the live panels, then each pill's rectangle as it lands
    work.length = 0;
    for (let i = 0; i < obs.length; i++) work.push(obs[i]);
    /* ROUND 14 (R11d1). The orchestrator's call on the round-13 observation ("the [E]
       Pet Bramble pill lands on the blade when the dog stands behind the scythe"):
       offset the pill AWAY from the tool's box. farmer publishes the box
       (`DBG.toolProbe()`, cached 0.1 s in deps.js) and hud.js already puts it in the
       avoid list, so `resolve()` below can never leave a pill on the blade; this is the
       first move - a pill whose WORLD ANCHOR falls inside the box leaves 40 px along the
       vector from the box centre through the anchor, so it exits on the side it was
       already on instead of being slid to an arbitrary edge. Degenerate anchor (dead
       centre) leaves up and to the left, off the blade's edge highlight. */
    const tb = toolBox();
    for (let n = 0; n < order.length; n++){
      const p = pool[order[n]];
      const w = p.node.offsetWidth || 150, h = p.node.offsetHeight || 30;
      const hw = w * 0.5, hh = h * 0.5;
      const mx = hw + 10, my = hh + 10;
      let ax = p.x, ay = p.y;
      if (tb && ax > tb.x0 && ax < tb.x1 && ay > tb.y0 && ay < tb.y1){
        const bcx = (tb.x0 + tb.x1) * 0.5, bcy = (tb.y0 + tb.y1) * 0.5;
        let vx = ax - bcx, vy = ay - bcy;
        const len = Math.sqrt(vx * vx + vy * vy);
        if (len < 1){ vx = -0.6; vy = -0.8; } else { vx /= len; vy /= len; }
        ax += vx * 40; ay += vy * 40;
      }
      let x = clamp(ax, mx, W - mx);
      let y = clamp(ay, my + 26, H - my);
      // never sit on the crosshair
      if (Math.abs(x - cx) < hw + 18 && Math.abs(y - cy) < hh + 18) y = cy + hh + 24;
      // never sit in the bottom band the goal chip and the tutorial pill own
      if (Math.abs(x - cx) < W * 0.24 && y > H - hh - H * 0.19) y = H - hh - H * 0.19;
      // and never on anything else that is live (round 4, b68)
      resolve(x, y, hw, hh, work, W, H);
      x = p_out.x; y = p_out.y;
      // Last word: still clear of the crosshair (round 6 fix). The old version just
      // pushed y down under the crosshair, which collapsed a second pill straight back
      // onto the first one - proved with two pills forced to the same point. Now the
      // push only happens when the spot it lands on touches nothing either.
      if (Math.abs(x - cx) < hw + 14 && Math.abs(y - cy) < hh + 14){
        const tries = [
          [x, cy + hh + 22], [x, cy - hh - 22],
          [cx - hw - 26, y], [cx + hw + 26, y],
        ];
        for (let k = 0; k < tries.length; k++){
          const tx = clamp(tries[k][0], hw + 6, W - hw - 6);
          const ty = clamp(tries[k][1], hh + 34, H - hh - 10);
          if (free(tx, ty, hw, hh, work)){ x = tx; y = ty; break; }
        }
      }
      p.node.style.left = x.toFixed(1) + 'px';
      p.node.style.top = y.toFixed(1) + 'px';
      const dist = clamp(1.25 - p.dist / 9, 0.42, 1) * p.fade;
      p.node.style.opacity = dist.toFixed(3);
      // this pill now owns its rectangle for the pills placed after it
      work.push({ x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh });
    }
  }

  return {
    el: host, set, clear, update,
    get count(){ return pool.length; },
    get current(){ return pool.length ? pool[0] : null; },
  };
}
