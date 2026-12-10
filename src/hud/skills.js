// The skill tree (DESIGN.md 9.3): three branches of three, four combos between them,
// connector lines drawn on a canvas behind the nodes. Clicking spends one skill point
// through State.buySkill().

import { D } from './deps.js';
import { el, iconCanvas, clamp } from './dom.js';

// Round 8 (b133): every skill gets a drawn icon, not a coloured rectangle. One per
// skill where the meaning has a picture, one per branch otherwise; the combos get the
// spark. dom.js draws all of them with paths - no fonts, no images.
const SKILL_ICON = {
  g1:'hand', g2:'sack2', g3:'magnet',
  c1:'blade', c2:'scythe', c3:'header',
  s1:'coin', s2:'honey', s3:'cart',
  x1:'scythe', x2:'spark', x3:'magnet', x4:'goldenscythe',
};
const BRANCH_ICON = { g:'hand', c:'scythe', s:'coin' };

const COLS = [
  { key:'g', title:'Gathering', colour:'#8fbb52' },
  { key:'c', title:'Cutting',   colour:'#e8c15a' },
  { key:'s', title:'Selling',   colour:'#c8452f' },
];

function branchOf(it){
  const b = (it.branch || it.group || it.column || '').toLowerCase();
  if (b.indexOf('gath') === 0) return 'g';
  if (b.indexOf('cut') === 0) return 'c';
  if (b.indexOf('sell') === 0 || b.indexOf('market') === 0) return 's';
  const id = String(it.id || '');
  if (id[0] === 'g') return 'g';
  if (id[0] === 'c') return 'c';
  if (id[0] === 's') return 's';
  return null;
}
function isCombo(it){
  const b = (it.branch || it.group || '').toLowerCase();
  return it.combo === true || b.indexOf('comb') >= 0 || String(it.id || '')[0] === 'x';
}
function reqsOf(it){
  const r = it.requires || it.req || it.prereq;
  if (!r) return [];
  if (Array.isArray(r)) return r.filter(x => typeof x === 'string');
  if (typeof r === 'string') return r.split(/[+,]/).map(s => s.trim()).filter(Boolean);
  return [];
}

export function createSkills(root, cb){
  const s = el('div', 'screen');
  s.id = 'hud-skills';
  s.dataset.screen = 'skills';
  const scrim = el('div', 'scrim');
  scrim.addEventListener('click', () => cb.close());
  s.appendChild(scrim);

  // ROUND 17 (T1a): the tree card is the scrollable body when it is taller than 88vh.
  const card = el('div', 'card af-scroll');
  const x = el('div', 'x'); x.innerHTML = '&#215;';
  x.addEventListener('click', () => cb.close());
  card.appendChild(x);

  const head = el('div', 'row');
  head.style.paddingRight = '2.8em';        // keep clear of the close button
  head.appendChild(el('h2', null, 'Skills'));
  head.appendChild(el('div', 'spacer'));
  const badge = el('div', 'ptbadge');
  badge.appendChild(el('span', null, 'Skill points'));
  const pts = el('b', null, '0');
  badge.appendChild(pts);
  head.appendChild(badge);
  card.appendChild(head);
  card.appendChild(el('div', 'sub', 'One point per level. A combo needs one skill from each of two branches.'));

  const tree = el('div', 'tree');
  const lines = document.createElement('canvas');
  tree.appendChild(lines);
  const cols = el('div', 'cols');
  const nodes = new Map();
  for (const c of COLS){
    const col = el('div', 'col');
    const h = el('div', 'col-h', c.title);
    h.style.color = c.colour;
    col.appendChild(h);
    col.dataset.col = c.key;
    cols.appendChild(col);
  }
  tree.appendChild(cols);
  // round 9 (b144): the empty band the combo links cross the tree through
  const trunk = el('div', 'trunk');
  tree.appendChild(trunk);
  const combos = el('div', 'combos');
  tree.appendChild(combos);          // inside .tree so one canvas can link everything
  card.appendChild(tree);
  s.appendChild(card);
  root.appendChild(s);

  const columnEls = {};
  for (const child of cols.children) columnEls[child.dataset.col] = child;

  function has(id){ return !!D.S.skills?.[id]; }
  function ready(it){ return reqsOf(it).every(r => has(r)); }

  function node(it, cls){
    const n = el('div', 'node ' + cls + (has(it.id) ? ' have' : ready(it) ? ' ready' : ' locked'));
    const branch = cls === 'combo' ? 'g' : cls;
    const ic = iconCanvas(SKILL_ICON[it.id] || BRANCH_ICON[branch] || 'spark', 28);
    ic.className = 'nic';
    // dom.js canvas() pins an inline px size; the row's fixed icon column (--icw) has to
    // win, so the inline size is cleared and the CSS clamp governs (round 13, F12).
    ic.style.width = ''; ic.style.height = '';
    n.appendChild(ic);
    n.appendChild(el('div', 'nn', it.name || it.id));
    n.appendChild(el('div', 'nd', it.desc || ''));
    // round 13 (F12): the state is its own grid column, third and last, so the icon and
    // the label can never share a cell and a long name never pushes the state left.
    n.appendChild(el('div', 'ns', ''));
    n.dataset.id = it.id;
    n.addEventListener('click', () => {
      if (has(it.id)) return;
      if (!ready(it)){ D.audio?.play?.('error'); return; }
      if ((D.S.skillPoints || 0) <= 0){ D.audio?.play?.('error'); return; }
      const ok = D.state?.buySkill?.(it.id);
      if (ok === false) D.audio?.play?.('error');
      refresh();
    });
    nodes.set(it.id, n);
    return n;
  }

  function refresh(){
    pts.textContent = String(D.S.skillPoints || 0);
    // round 7 (P2): the badge glows while a point is unspent and goes quiet when none is
    badge.classList.toggle('zero', (D.S.skillPoints || 0) <= 0);
    for (const col of cols.children) { while (col.children.length > 1) col.removeChild(col.lastChild); }
    combos.textContent = '';
    nodes.clear();

    const all = D.data?.SKILLS || [];
    for (const it of all){
      if (isCombo(it)){
        const n = node(it, 'combo');     // not "x": that is the close-button class
        combos.appendChild(n);
      } else {
        const b = branchOf(it) || 'g';
        (columnEls[b] || columnEls.g).appendChild(node(it, b));
      }
    }
    // mark the locked ones again (buySkill may have changed things)
    for (const [id, n] of nodes){
      const it = all.find(o => o.id === id);
      if (!it) continue;
      const own = has(id), rdy = ready(it);
      n.classList.toggle('have', own);
      n.classList.toggle('locked', !own && !rdy);
      n.classList.toggle('ready', !own && rdy);
      const st = n.querySelector('.ns');
      if (st) st.textContent = own ? 'Owned' : rdy ? 'Ready' : 'Locked';
    }
    scheduleDraw();
  }

  /* Round 10 (g14c). The card enters with `cardIn` (.3 s, translateY(14px) scale(.985)),
     and getBoundingClientRect() reports the ANIMATED box. A single rAF draw can therefore
     lay the links out from geometry that is up to 14 px out, and because drawLines runs
     once per refresh those stale horizontals stay on the canvas - the "faint ticks in the
     row gaps" of round 9. Draw again after the animation has settled, and once more on
     transitionend, so the links always match the boxes a player sees. */
  let drawTimer = 0;
  function scheduleDraw(){
    requestAnimationFrame(drawLines);
    if (drawTimer) clearTimeout(drawTimer);
    drawTimer = setTimeout(() => { drawTimer = 0; drawLines(); }, 420);
  }

  // Round 9 (b144, DESIGN 27.3 D): the routing table. A combo link must never cross a
  // row of nodes, so it leaves its parent SIDEWAYS into one of four vertical channels
  // (the two gutters between the columns and the two outer margins the canvas owns),
  // runs down that channel, crosses the tree in the empty .trunk band and drops into
  // the combo's top edge. `ch` 0..3 = left margin, g|c gutter, c|s gutter, right margin;
  // `off` nudges two links that share a channel apart; `lane` is the row in the band
  // (the order below is the one that was checked segment by segment for crossings);
  // `port` is which side of the combo's top edge the link lands on.
  const ROUTE = {
    'g1>x1': { ch:0, off:-3, lane:3, port:'l' },
    'c1>x1': { ch:1, off:-4, lane:0, port:'r' },
    'c2>x2': { ch:1, off: 4, lane:1, port:'l' },
    's1>x2': { ch:2, off:-6, lane:4, port:'r' },
    'g3>x3': { ch:0, off: 3, lane:2, port:'l' },
    'c3>x3': { ch:2, off: 0, lane:6, port:'r' },
    's3>x4': { ch:3, off:-3, lane:7, port:'l' },
    'c1>x4': { ch:2, off: 6, lane:5, port:'r' },
  };

  /** the box of a node, in canvas coordinates (0 = .tree's left edge) */
  function boxOf(n){
    const tr = tree.getBoundingClientRect();
    const r = n.getBoundingClientRect();
    return { l: r.left - tr.left, t: r.top - tr.top, r: r.right - tr.left,
             b: r.bottom - tr.top, cx: r.left - tr.left + r.width / 2,
             cy: r.top - tr.top + r.height / 2, w: r.width };
  }

  /** a polyline stroked with rounded corners, so a routed link reads as one curve */
  function trace(g, pts, rad){
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++){
      const a = pts[i - 1], p = pts[i], b = pts[i + 1];
      let ux = a.x - p.x, uy = a.y - p.y, la = Math.hypot(ux, uy) || 1;
      let vx = b.x - p.x, vy = b.y - p.y, lb = Math.hypot(vx, vy) || 1;
      const r = Math.min(rad, la / 2, lb / 2);
      ux /= la; uy /= la; vx /= lb; vy /= lb;
      g.lineTo(p.x + ux * r, p.y + uy * r);
      g.quadraticCurveTo(p.x, p.y, p.x + vx * r, p.y + vy * r);
    }
    const last = pts[pts.length - 1];
    g.lineTo(last.x, last.y);
    g.stroke();
  }

  function drawLines(){
    const tr = tree.getBoundingClientRect();
    const PAD = 16;                              // the canvas overhang, see build()
    const H = Math.max(tr.height, 40);
    const W = tr.width + PAD * 2;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    lines.width = Math.max(1, Math.round(W * dpr));
    lines.height = Math.max(1, Math.round(H * dpr));
    lines.style.width = W + 'px';
    lines.style.height = H + 'px';
    lines.style.left = -PAD + 'px';
    const g = lines.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.save();
    g.translate(PAD, 0);                          // 0,0 = .tree's top-left again
    g.lineCap = 'round';
    g.lineJoin = 'round';

    const all = D.data?.SKILLS || [];
    const colRects = [];
    for (const c of cols.children) colRects.push(boxOf(c));
    // the four vertical channels: outer margins first, then the two gutters
    const chX = colRects.length === 3
      ? [colRects[0].l - 10, (colRects[0].r + colRects[1].l) / 2,
         (colRects[1].r + colRects[2].l) / 2, colRects[2].r + 10]
      : null;
    const trunkR = trunk.getBoundingClientRect();
    const trunkTop = trunkR.top - tr.top;
    const comboKids = Array.from(combos.children);
    // the routed layout only exists at the four-wide combo row; below it fall back to
    // the plain arc so a narrow window still links everything, just less elegantly
    const routed = !!chX && trunkR.height >= 8 && comboKids.length === 4;

    for (const it of all){
      const from = reqsOf(it);
      const to = nodes.get(it.id);
      if (!to) continue;
      const a = boxOf(to);
      for (const r of from){
        const src = nodes.get(r);
        if (!src) continue;
        const b = boxOf(src);
        const lit = has(r) && has(it.id);
        const ready = has(r) && !has(it.id);
        g.strokeStyle = lit ? 'rgba(232,196,106,.9)'
                       : ready ? 'rgba(243,217,166,.42)' : 'rgba(243,217,166,.17)';
        g.lineWidth = lit ? 2.2 : ready ? 1.6 : 1.2;

        const rt = routed && isCombo(it) ? ROUTE[r + '>' + it.id] : null;
        if (rt && chX){
          const cx = chX[rt.ch] + rt.off;
          // round 10 (g14c): a lane may never leave the trunk band. Clamped, so a layout
          // shift can never put a horizontal segment in a row gap again.
          const laneY = clamp(trunkTop + 6 + rt.lane * 4.6, trunkTop + 3, trunkTop + trunkR.height - 3);
          const portX = a.l + a.w * (rt.port === 'l' ? 0.30 : 0.70);
          const sideX = cx < b.cx ? b.l - 0.5 : b.r + 0.5;
          const pts = [
            { x: sideX, y: b.cy },
            { x: cx, y: b.cy },
            { x: cx, y: laneY },
            { x: portX, y: laneY },
            { x: portX, y: a.t + 0.5 },
          ];
          // drop the points that collapsed onto each other
          const keep = [pts[0]];
          for (let i = 1; i < pts.length; i++){
            const p = pts[i], q = keep[keep.length - 1];
            if (Math.abs(p.x - q.x) > 0.4 || Math.abs(p.y - q.y) > 0.4) keep.push(p);
          }
          if (keep.length > 1) trace(g, keep, 7);
          g.fillStyle = g.strokeStyle;
          g.beginPath(); g.arc(sideX, b.cy, 1.7, 0, 7); g.fill();
          g.beginPath(); g.arc(portX, a.t + 0.5, 1.7, 0, 7); g.fill();
        } else {
          // adjacent nodes: one gentle arc, bottom edge to top edge
          const x1 = b.cx, y1 = b.b - 0.5, x2 = a.cx, y2 = a.t + 0.5;
          const bow = (Math.abs(x1 - x2) < 2 ? 3.5 : 0) * (x1 <= x2 ? 1 : -1);
          g.beginPath();
          g.moveTo(x1, y1);
          g.quadraticCurveTo((x1 + x2) / 2 + bow, (y1 + y2) / 2, x2, y2);
          g.stroke();
          g.fillStyle = g.strokeStyle;
          g.beginPath(); g.arc(x1, y1, 1.5, 0, 7); g.fill();
          g.beginPath(); g.arc(x2, y2, 1.5, 0, 7); g.fill();
        }
      }
    }
    g.restore();
  }

  /* Round 13 (F12): the geometry probe. F12 is "the icon sits on the first letter",
     which is a layout claim, so it has to be measured, not looked at. Returns one entry
     per row: the node box, the icon box, the label box and the computed display, so a
     png can be paired with numbers (DESIGN 32.2's clause). Console-only; never runs
     per frame. */
  function probe(){
    const out = [];
    const R = e => {
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
    };
    for (const [id, n] of nodes){
      const ic = n.querySelector('.nic'), nn = n.querySelector('.nn'), nd = n.querySelector('.nd');
      const st = n.querySelector('.ns');
      const cs = getComputedStyle(n), ci = ic ? getComputedStyle(ic) : null;
      const b = R(ic), l = R(nn);
      out.push({
        id, display: cs.display, cols: cs.gridTemplateColumns,
        node: R(n), icon: b, name: l, desc: R(nd), state: R(st),
        stateText: st ? st.textContent : null,
        // the F12 claim, as numbers: the icon's right edge must clear the label's left
        iconClearsLabel: !!(b && l && b[0] + b[2] <= l[0]),
        iconPos: ci ? ci.position : null, iconCol: ci ? ci.gridColumnStart : null,
        nameCol: nn ? getComputedStyle(nn).gridColumnStart : null,
      });
    }
    return out;
  }

  /* Round 13 (F12 proof): the magnifier. Clones the FIRST row into a fixed 3.4x box at the
     top-left of the frame and redraws its icon - a cloned <canvas> comes back blank, so the
     glyph has to be drawn again or the png proves nothing. Console-only, never per frame. */
  function zoomRow(on){
    let m = document.getElementById('hud-zoomrow');
    if (!on){ if (m) m.remove(); return true; }
    const n = nodes.values().next().value;
    if (!n) return false;
    if (!m){
      m = el('div');
      m.id = 'hud-zoomrow';
      m.style.cssText = 'position:fixed;left:56px;top:56px;z-index:99;pointer-events:none;' +
        'transform:scale(3.4);transform-origin:0 0;';
      root.appendChild(m);
    }
    m.textContent = '';
    const c = n.cloneNode(true);
    c.style.margin = '0';
    c.style.width = Math.round(n.getBoundingClientRect().width) + 'px';
    const oc = c.querySelector('canvas');
    if (oc){
      const nc = iconCanvas(SKILL_ICON[n.dataset.id] || BRANCH_ICON[branchOf(n.dataset.id)] || 'spark', 28);
      nc.className = 'nic';
      nc.style.width = ''; nc.style.height = '';
      oc.parentNode.replaceChild(nc, oc);
    }
    m.appendChild(c);
    return true;
  }

  refresh();
  D.on('skill:bought', () => refresh());
  D.on('level:up', () => refresh());
  window.addEventListener('resize', () => { if (s.classList.contains('on')) scheduleDraw(); });
  // the card's own entry animation: redraw when it finishes, whatever the timer did
  card.addEventListener('animationend', () => { if (s.classList.contains('on')) drawLines(); });

  return { el: s, refresh, show(){ refresh(); scheduleDraw(); }, probe, zoomRow };
}
