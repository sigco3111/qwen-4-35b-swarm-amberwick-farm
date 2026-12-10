// Banners: milestones, goals, level-ups, miller orders and plain toasts all go through
// ONE queue (round 2, DESIGN 20.7).
//
//   * one at a time, 4 s each, the next starting when the previous one has LEFT;
//   * they live in the top-centre column and never reach the middle 40% of the frame, so
//     the crosshair and the wheat stay visible (round 1 stacked three over the view);
//   * the same milestone or goal never fires twice in one session: every banner carries a
//     key ('ms:<id>', 'gl:<id>', 'lv:<n>', 'on:<id>') and a `seen` set drops the repeats.
//
// The queue is capped; when it overflows the lowest-ranked oldest item is dropped.
//
// ROUND 12 (W12b). Two things changed and one was measured, not assumed:
//
//   1. EVERY banner is 4 s. The old mix (3.4 / 3.5 / 3.8 / 4 / 4.2 / 4.4) meant the
//      queue's rhythm depended on which kind happened to fire, and a milestone at 4.2 s
//      still overlapped the tail of a goal at 3.4 s + 0.34 s out. One number, 4 s.
//   2. The column can never reach the miller chip. `shots/farm-093229-52313-03.png` has
//      a Goal complete banner at the top centre and the miller chip at the top right in
//      the same frame. At 1280 wide they clear each other by 123 px (measured: the column
//      is 360..920, the top-right column starts at 1043) - but the column is a flat
//      `min(560px, 62vw)`, so at 900 px wide it would reach 675 while the chip starts at
//      675. `fit()` below measures the two corner columns every time a banner is shown
//      and on resize, and clamps the column into the free band between them.
//   3. The glass is the cool glass the rest of the HUD uses (ui.css 9): the milestone
//      lost its gold gradient and its 26 px gold glow.

import { el, money, clockOf } from './dom.js';
import { normOrder } from './orders.js';

const SPACE = String.fromCharCode(8202);   // thin space for "$1 240", keeps this file ASCII
const LIFE = 4.0;      // ROUND 12 (W12b): every banner, one number
const OUT = 0.34;      // the exit animation, matched by .toast.out in ui.css
const MAXQ = 8;        // queue cap
const RANK = { milestone: 0, goal: 1, order: 2, bad: 2, good: 3, toast: 4 };
const MAXW = 560;      // the widest the column may ever be
const MINW = 240;      // below this the column is narrower than a title needs; clamp anyway
const PAD = 12;        // px of air kept between the column and either corner column

export function createToasts(layer){
  const wrap = el('div', 'toasts');
  layer.appendChild(wrap);

  const queue = [];          // pending items, in arrival order
  const seen = new Set();    // de-dup keys, this session only
  let cur = null;            // { node, ttl, out, die }
  let queued = 0;

  /* ------------------------------------------------------------- the fit
     The banner column is centred on the frame, so the space it may use is set by
     whichever corner column is nearest the middle. Measure both, take the smaller
     half-band, and clamp. Never touches a rect it cannot see, and never throws if
     the corners are not built yet. */
  function cornerRect(sel){
    const n = layer.ownerDocument ? layer.ownerDocument.querySelector(sel) : null;
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return (r.width > 2 && r.height > 2) ? r : null;
  }
  function fit(){
    const vw = window.innerWidth || 1280;
    const cx = vw * 0.5;
    const tl = cornerRect('#ui .corner.tl');
    const tr = cornerRect('#ui .corner.tr');
    // how far the column may reach left and right before it touches a corner
    let half = cx - 16;
    if (tl) half = Math.min(half, cx - (tl.right + PAD));
    if (tr) half = Math.min(half, (tr.left - PAD) - cx);
    const w = Math.max(MINW, Math.min(MAXW, half * 2));
    wrap.style.width = Math.round(w) + 'px';
  }
  window.addEventListener('resize', fit);

  /* ------------------------------------------------------------- queue */
  function firstTime(key){
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }

  function enqueue(o){
    const kind = o.kind || 'toast';
    // W12b: `o.ttl` is deliberately NOT read. Every banner is LIFE (4 s); a per-kind
    // lifetime is what let a 4.2 s milestone still be on screen when the next thing
    // fired. The parameter stays in the signatures so no caller has to change.
    const item = {
      title: o.title || '', text: o.text || '', kind: kind,
      ttl: LIFE, key: o.key || '',
      rank: RANK[kind] != null ? RANK[kind] : 4,
    };
    if (!firstTime(item.key)) return null;
    while (queue.length >= MAXQ){
      let worst = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].rank > queue[worst].rank) worst = i;
      queue.splice(worst, 1);
    }
    queue.push(item);
    queued = queue.length;
    return item;
  }

  function build(item){
    const node = el('div', 'toast' + (item.kind ? ' ' + item.kind : ''));
    node.appendChild(el('div', 'tt', item.title));
    if (item.text) node.appendChild(el('div', 'tx', item.text));
    return node;
  }

  function next(){
    if (cur || !queue.length) return;
    // W12b: one node in the column, ever. If anything ever leaves a stale node
    // behind (a screen opened mid-banner, a quality switch), drop it here rather
    // than stacking a second banner on the first.
    while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
    fit();
    const item = queue.shift();
    queued = queue.length;
    cur = { node: build(item), ttl: LIFE, out: false, die: 0 };
    wrap.appendChild(cur.node);
  }

  function retire(){
    if (!cur || cur.out) return;
    cur.out = true;
    cur.die = OUT;
    cur.node.classList.add('out');
  }

  /* ----------------------------------------------------------- update */
  function update(dt){
    if (cur){
      if (cur.out){
        cur.die -= dt;
        if (cur.die <= 0){ cur.node.remove(); cur = null; next(); }
      } else {
        cur.ttl -= dt;
        if (cur.ttl <= 0) retire();
      }
    } else if (queue.length) next();
  }

  function clearAll(){
    queue.length = 0; queued = 0;
    if (cur){ cur.node.remove(); cur = null; }
  }

  /* --------------------------------------------------------------- api */
  function push(title, text, kind, ttl){
    return enqueue({ title: title, text: text, kind: kind, ttl: ttl });
  }

  // milestone(id, title, text) - or the round 1 shape milestone(title, text)
  function milestone(a, b, c){
    let id = a, title = b, text = c;
    if (c === undefined){ title = a; text = b || ''; id = title; }
    return enqueue({ title: title || 'Milestone', text: text || '', kind: 'milestone',
                     ttl: 4.2, key: 'ms:' + (id || title) });
  }

  function goal(a, b, c){
    let id = a, title = b, text = c;
    if (c === undefined){ title = a; text = b || ''; id = title; }
    return enqueue({ title: title || 'Goal complete', text: text || '', kind: 'goal',
                     ttl: 3.4, key: 'gl:' + (id || title) });
  }

  return {
    el: wrap, push, update, clearAll, milestone, goal, fit,
    /** W12b probe: the live column rect and how many nodes are in it (never > 1) */
    rect(){
      const r = wrap.getBoundingClientRect();
      return { x0: Math.round(r.left), y0: Math.round(r.top),
               x1: Math.round(r.right), y1: Math.round(r.bottom),
               nodes: wrap.childNodes.length };
    },
    level(n, text){
      return enqueue({ title: 'Level ' + n, text: text || '', kind: 'good', ttl: 3.4, key: 'lv:' + n });
    },
    bad(title, text){ return enqueue({ title: title, text: text || '', kind: 'bad', ttl: 4 }); },
    // core's round 3 shape is { item, need, have, deadline, bonus, state }; the round 2
    // one is { want, amount, deadlineT, reward }. orders.js normalises both.
    order(o){
      if (!o) return null;
      const n = normOrder(o);
      const want = String(n.need).replace(/\B(?=(\d{3})+(?!\d))/g, SPACE);
      return enqueue({ title: 'Miller wants ' + want + ' ' + n.label,
                       text: 'by ' + (n.label2 || clockOf(n.t)) + ' - bonus ' + money(n.bonus),
                       kind: 'order', ttl: 4.4, key: 'on:' + n.id });
    },
    orderFilled(o){
      const n = o ? normOrder(o) : null;
      return enqueue({ title: 'Order filled', text: 'The miller pays ' + money((n && n.bonus) || 0) + ' on top.',
                       kind: 'good', ttl: 3.8, key: 'of:' + ((n && n.id) != null ? n.id : Math.random()) });
    },
    orderFailed(o){
      return enqueue({ title: 'Order missed', text: 'No harm done - only the bonus is gone.',
                       kind: 'bad', ttl: 3.4, key: 'ox:' + ((o && o.id) != null ? o.id : Math.random()) });
    },
    get pending(){ return queued; },
    get showing(){ return !!cur && !cur.out; },
  };
}
