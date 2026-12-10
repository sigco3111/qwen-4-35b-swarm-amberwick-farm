// ---------------------------------------------------------------------------
// The miller's order (DESIGN 9.6, round 3 DESIGN 21.4).
//
// core owns the data and is writing it this round. The shape he is writing is
//
//   S.orders.active  = { item, need, have, deadline, bonus, state }
//   S.orders.history = [ ...the same shape, the last few days ]
//   events order:new / order:done / order:failed
//
// The round 2 shape was an ARRAY of { id, want, amount, deadlineDay, deadlineT,
// reward, filled }. Both are read here so the chip works whichever lands first
// and never breaks when the other one is still in a save. `readOrder()` is the
// one normalising reader; everything else in hud goes through it.
//
// What is drawn:
//   * a chip under the clock - "Miller  780 grain by 21:00  $420" with a thin
//     progress bar for have / need;
//   * it counts the time down, turns red inside an hour and greys out once the
//     order is delivered;
//   * the journal panel shows the live order and the last few from history.
// Owner: hud.
// ---------------------------------------------------------------------------

import { D } from './deps.js';
import { el, money, clockOf, clamp, grp } from './dom.js';

/** The open order in either shape, normalised, or null. */
export function readOrder(){
  const S = D.S;
  const box = S && S.orders;
  if (!box) return null;

  // --- core's round 3 shape: an object with .active
  if (!Array.isArray(box)){
    const a = box.active;
    if (a && (a.need > 0 || a.item)) return norm(a, box);
    return null;
  }

  // --- the round 2 shape: an array of orders, the first one still open
  for (const o of box){
    if (o && !o.filled) return norm(o, box);
  }
  return null;
}

/** Normalise either of core's order shapes into the one hud reads. Exported for toasts. */
export function normOrder(o){ return norm(o, (D.S && D.S.orders) || null); }

function norm(o, box){
  const item = o.item || o.want || 'grain';
  const need = Math.max(1, Math.round(o.need != null ? o.need : (o.amount || 0)));
  // `have`: core may track it, or the sack is the truth for grain and goods
  let have = o.have;
  if (have == null) have = haveOf(o.good || item);
  const st = String(o.state || (o.filled ? 'done' : 'open')).toLowerCase();
  return {
    id: o.id != null ? String(o.id) : item + need,
    item: item,
    good: o.good || item,
    // core's order carries the display name ("Sunflower Seed"); use it when he does
    label: o.name || o.label || itemLabel(o.good || item),
    need: need,
    have: clamp(Math.round(have || 0), 0, need),
    bonus: Math.round(o.bonus != null ? o.bonus : (o.reward || 0)),
    state: st,
    day: o.deadlineDay != null ? o.deadlineDay : (o.day != null ? o.day : D.S.day),
    t: deadlineT(o),
    label2: o.deadlineLabel || null,
    day0: D.S.day || 1,
    box: box,
  };
}

/** What the sack holds of one order good - the honest `have` when core has none. */
function haveOf(item){
  const sack = D.S.sack || { grain: 0, items: {} };
  if (item === 'grain' || item === 'wheat') return sack.grain || 0;
  const it = sack.items || {};
  return it[item] || 0;
}

/**
 * The deadline as a fraction of a day. core's `deadline` may be a t (0..1), a
 * {day, t} pair or an hour of the day; all three are read.
 */
function deadlineT(o){
  const d = o.deadline != null ? o.deadline : o.deadlineT;
  if (typeof d === 'number'){
    if (d >= 0 && d <= 1.0001) return d;
    if (d > 1 && d <= 24) return d / 24;                 // an hour of the day
    return 0.875;
  }
  if (d && typeof d === 'object'){
    if (typeof d.t === 'number') return d.t;
    if (typeof d.hour === 'number') return d.hour / 24;
  }
  if (typeof d === 'string'){
    const m = /^(\d{1,2}):(\d{2})/.exec(d);
    if (m) return (Number(m[1]) * 60 + Number(m[2])) / 1440;
  }
  return o.deadlineT != null ? o.deadlineT : 0.875;
}

/**
 * Hours of GAME time left, or null when the deadline has passed.
 *
 * ROUND 15 (P10): this is `span * 24` and it stays correct under the owner's clock - the
 * deadline is written as a fraction of the game day ("by 21:00"), so the gap between now
 * and it is a gap in game hours whatever the real-time rate is. What changed is the UNIT
 * the player sees: with a 15-minute day, one game hour is 37.5 real seconds, so "33 m left"
 * read as real minutes was a lie by a factor of 55. The chip now says "game" (below), and
 * the real-time countdown lives on the clock chip, read from `clockInfo().secsToDusk`.
 * The dead `S.dayLength` read that used to sit here is gone: `dayLength` is now the whole
 * 1020 s cycle and nothing in this file may derive a second from it.
 */
export function hoursLeft(o){
  if (!o) return null;
  const S = D.S;
  let span = (o.t - (S.t || 0));
  if (o.day > (S.day || 1)) span += (o.day - (S.day || 1));
  if (span < 0) return 0;
  return span * 24;
}

function leftText(o){
  const h = hoursLeft(o);
  if (h == null) return '';
  if (h <= 0) return 'now';
  if (h < 1) return Math.max(1, Math.round(h * 60)) + ' m game';
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return hh + ' h ' + String(mm).padStart(2, '0') + ' game';
}

export function itemLabel(item){
  const c = D.data?.CROPS || {};
  const g = D.data?.GOODS || {};
  const key = String(item || 'grain');
  if (c[key] && c[key].name) return c[key].name.toLowerCase();
  if (g[key] && g[key].name) return g[key].name.toLowerCase();
  return key;
}

/* ------------------------------------------------------------- the chip */

export function createOrderChip(parent){
  const chip = el('div', 'panel order-chip hidden');
  const top  = el('div', 'oct');
  const who  = el('span', 'oc-who', 'Miller');
  const what = el('span', 'oc-what', '');
  const when = el('span', 'oc-when', '');
  const pay  = el('span', 'oc-pay', '');
  top.appendChild(who); top.appendChild(what); top.appendChild(when); top.appendChild(pay);
  const bar  = el('div', 'bar thin');
  const fill = el('i'); bar.appendChild(fill);
  const foot = el('div', 'ocf');
  const nums = el('span', 'oc-num', '');
  const time = el('span', 'oc-time', '');
  foot.appendChild(nums); foot.appendChild(time);
  chip.appendChild(top); chip.appendChild(bar); chip.appendChild(foot);
  parent.appendChild(chip);

  let key = '';

  function sync(){
    const o = readOrder();
    if (!o){
      if (!chip.classList.contains('hidden')){ chip.classList.add('hidden'); key = ''; }
      return;
    }
    const done = o.state === 'done' || o.state === 'filled' || o.state === 'delivered';
    const h = hoursLeft(o);
    const urgent = !done && h != null && h < 1;
    const k = o.id + '|' + o.have + '|' + o.need + '|' + (done ? 1 : 0) + '|' +
              (urgent ? 1 : 0) + '|' + (h == null ? '-' : Math.round(h * 6));
    if (k === key) return;
    key = k;

    chip.classList.remove('hidden');
    chip.classList.toggle('done', done);
    chip.classList.toggle('urgent', urgent);
    what.textContent = grp(o.need) + ' ' + (o.label || itemLabel(o.item));
    when.textContent = done ? 'delivered' : 'by ' + (o.label2 || clockOf(o.t));
    pay.textContent = done ? '' : money(o.bonus);
    pay.style.display = done ? 'none' : '';
    fill.style.width = (o.have / o.need * 100).toFixed(1) + '%';
    bar.classList.toggle('green', done || o.have >= o.need);
    nums.textContent = grp(o.have) + ' / ' + grp(o.need);
    time.textContent = done ? 'thank you' : leftText(o);
  }

  /**
   * b100 (round 6): the chip is the ONE miller surface, so the moment a new order lands
   * has to be announced here instead of by a top-centre banner. A short gold-rimmed
   * highlight says "this is new" without a second panel saying the same words.
   */
  function pulse(){
    chip.classList.remove('pulse');
    void chip.offsetWidth;
    chip.classList.add('pulse');
  }

  return { el: chip, sync, pulse, get order(){ return readOrder(); } };
}

/* ------------------------------------------------------ the journal panel */

/** The live order plus the last few from history, newest first. */
export function orderHistory(limit){
  const box = D.S && D.S.orders;
  const out = [];
  const live = readOrder();
  if (live) out.push(live);
  let hist = null;
  if (box && !Array.isArray(box) && Array.isArray(box.history)) hist = box.history;
  else if (Array.isArray(box)) hist = box.filter(o => o && o.filled);
  if (Array.isArray(hist)){
    for (let i = hist.length - 1; i >= 0 && out.length < (limit || 5); i--){
      const h = hist[i];
      if (!h) continue;
      out.push(norm(h, box));
    }
  }
  return out;
}

/** One row of the journal's miller panel. */
export function orderRow(o){
  const row = el('div', 'orow');
  const line = el('div', 'tiny');
  const done = o.state === 'done' || o.state === 'filled' || o.state === 'delivered';
  line.textContent = grp(o.need) + ' ' + (o.label || itemLabel(o.item)) +
    (done ? ' - delivered' : ' by ' + (o.label2 || clockOf(o.t))) + ' - ' + money(o.bonus);
  row.appendChild(line);
  const bar = el('div', 'bar thin' + (done ? ' green' : ''));
  const fill = el('i');
  fill.style.width = (o.have / o.need * 100).toFixed(1) + '%';
  bar.appendChild(fill);
  row.appendChild(bar);
  const foot = el('div', 'orowf tiny dim');
  foot.textContent = grp(o.have) + ' / ' + grp(o.need) + (done ? '' : '  -  ' + leftText(o));
  row.appendChild(foot);
  return row;
}
