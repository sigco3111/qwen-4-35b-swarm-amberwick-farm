// The farm journal (J): the 14 goals of DESIGN.md 9.4 with progress bars and rewards,
// the milestone list, and the miller's order that is still open.

import { D, cropPal } from './deps.js';
import { el, money, clockOf, clamp, grp } from './dom.js';
import { orderHistory, orderRow } from './orders.js';

const MACHINES = ['tractor', 'combine', 'bell'];

// Round 8 (b133): every goal bar wears a colour that belongs to the thing it counts.
// A crop goal wears core's CROPS[id].pal (the same table the field chip, the shop and
// the minimap read); an animal or machine goal wears the palette the HUD already uses.
// No colour is invented here that the rest of the game does not already carry.
const GOAL_TONE = {
  cut100:'wheat', cut1000:'wheat', cut10000:'wheat', golden25:'wheat',
  firstsale:'wheat', sell5000:'wheat', sell50000:'wheat', bigharvest:'wheat',
  fields3:'sunflower', machine:'corn', day8:'lavender',
  eggs12:'egg', milk5:'milk', koi:'fish',
};
const TONE_FLAT = { egg:'#f7efdd', milk:'#cfe0ee', fish:'#6aa9cf' };
function toneOf(id){
  const t = GOAL_TONE[id] || 'wheat';
  if (TONE_FLAT[t]) return { a: TONE_FLAT[t], b: TONE_FLAT[t] };
  const p = cropPal(t);
  return { a: p.headLit || p.head, b: p.head || '#d9a63f' };
}

function progressOf(it){
  const S = D.S;
  const st = S.stats || {};
  if (typeof it.progress === 'function'){ try { return it.progress(S); } catch (e){ return 0; } }
  // core knows how every stat is derived (fields, machine, day, crown, fullTanks)
  if (it.stat && D.state && typeof D.state.statValue === 'function'){
    try { const v = D.state.statValue(it.stat); if (typeof v === 'number') return v; } catch (e){ /* stub */ }
  }
  const id = String(it.id || '');
  switch (id){
    case 'cut100': case 'cut1000': case 'cut10000': return st.cut || 0;
    case 'firstsale': return st.sales || 0;
    case 'sell5000': case 'sell50000': return st.earned || 0;
    case 'eggs12': return st.eggs || 0;
    case 'milk5': return st.milk || 0;
    case 'koi': return st.koi || 0;
    case 'golden25': return st.golden || 0;
    case 'fields3': return Object.keys(S.fieldsOpen || {}).length;
    case 'machine': return MACHINES.some(m => S.owns?.[m]) ? 1 : 0;
    case 'day8': return S.day || 1;
    case 'bigharvest': return st.bigHarvests || 0;
    default: break;
  }
  if (it.stat && st[it.stat] != null) return st[it.stat];
  if (it.key && st[it.key] != null) return st[it.key];
  return S.goals?.[id] ? (it.target || 1) : 0;
}

export function createJournal(root, cb){
  const s = el('div', 'screen');
  s.id = 'hud-journal';
  s.dataset.screen = 'journal';
  const scrim = el('div', 'scrim');
  scrim.addEventListener('click', () => cb.close());
  s.appendChild(scrim);

  // ROUND 17 (T1a): the journal card is the scrollable body when it is taller than 88vh.
  const card = el('div', 'card af-scroll');
  const x = el('div', 'x'); x.innerHTML = '&#215;';
  x.addEventListener('click', () => cb.close());
  card.appendChild(x);

  const head = el('div', 'row');
  head.style.paddingRight = '2.8em';        // keep clear of the close button
  head.appendChild(el('h2', null, 'Farm journal'));
  head.appendChild(el('div', 'spacer'));
  const tally = el('div', 'ptbadge');
  head.appendChild(tally);
  card.appendChild(head);

  const body = el('div', 'jcols');
  const left = el('div');
  const right = el('div');
  body.appendChild(left); body.appendChild(right);
  card.appendChild(body);
  s.appendChild(card);
  root.appendChild(s);

  function refresh(){
    const S = D.S;
    const goals = D.data?.GOALS || [];
    let done = 0;
    left.textContent = '';
    left.appendChild(el('h3', null, 'Goals'));
    const grid = el('div', 'jgrid');
    for (const g of goals){
      const target = g.target || 1;
      const p = clamp(progressOf(g) / target, 0, 1);
      const finished = !!(S.goals?.[g.id]) || p >= 1;
      if (finished) done++;
      const row = el('div', 'jrow' + (finished ? ' done' : ''));
      const jt = el('div', 'jt');
      jt.appendChild(el('span', 'jn', g.title || g.id));
      jt.appendChild(el('span', 'jp', finished ? '' : grp(clamp(progressOf(g), 0, target)) + ' / ' + grp(target)));
      row.appendChild(jt);
      // round 8 (b133): the bar wears the colour of what it counts, and the reward is
      // a LINE of its own under it - "reward +$200", green once it is paid.
      const bar = el('div', 'bar thin');
      const fill = el('i');
      fill.style.width = (p * 100).toFixed(1) + '%';
      const tone = toneOf(String(g.id || ''));
      if (!finished){
        fill.style.background = 'linear-gradient(180deg,' + tone.a + ',' + tone.b + ')';
        fill.style.boxShadow = '0 0 8px ' + tone.b;
      }
      bar.appendChild(fill);
      row.appendChild(bar);
      row.appendChild(el('div', 'jwr', finished ? 'reward paid' : 'reward  +' + money(g.reward || 0)));
      grid.appendChild(row);
    }
    left.appendChild(grid);
    tally.textContent = done + ' of ' + goals.length + ' done';

    right.textContent = '';
    // the miller: the live order and the last few he has sent (round 3, DESIGN 21.4).
    // orders.js reads both of core's shapes, so this works before and after his change.
    const hist = orderHistory(5);
    const oc = el('div', 'order-card');
    oc.appendChild(el('h3', null, "The miller"));
    if (hist.length){
      for (const o of hist) oc.appendChild(orderRow(o));
    } else {
      oc.appendChild(el('div', 'tiny dim', 'No order today. The miller writes most mornings.'));
    }
    right.appendChild(oc);

    // milestones
    const ms = D.data?.MILESTONES || [];
    const mw = el('div');
    mw.style.marginTop = '1em';
    mw.appendChild(el('h3', null, 'Milestones'));
    const list = el('div', 'mlist');
    for (const m of ms){
      const hit = !!S.milestones?.[m.id];
      const row = el('div', 'mi' + (hit ? ' done' : ''), (m.title || m.id) + (m.text ? ' - ' + m.text : ''));
      list.appendChild(row);
    }
    mw.appendChild(list);
    right.appendChild(mw);
  }

  refresh();
  D.on('goal:done', () => refresh());
  D.on('milestone', () => refresh());
  for (const ev of ['order:new', 'order:filled', 'order:done', 'order:failed']){
    D.on(ev, () => refresh());
  }

  return { el: s, refresh, show(){ refresh(); } };
}
