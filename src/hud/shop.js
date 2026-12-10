// The farm store (DESIGN.md 9.2). A grid of warm cards, grouped, each with a drawn icon,
// a one-line description, the price and its state: Buy / "$640 to go" / Owned.
// Buying always goes through State.buy() - hud never touches S.money.

import { D, cropPal } from './deps.js';
import { el, money, drawIcon, canvas, titleCase } from './dom.js';
import { FIELDS, POND } from './layout.js';

const GROUPS = [
  ['tools', 'Sack and tools'],
  ['fields', 'Fields'],
  ['machines', 'Machines and upgrades'],
  ['extras', 'Extras'],
];

const ICON_BY_ID = {
  sack2:'sack2', cart:'cart', tractor:'tractor', combine:'combine', rod:'rod', scarecrow:'scarecrow',
  hives:'hives', fertilizer:'fert', bell:'bell', crown:'crown', goldenscythe:'goldenscythe',
  engine:'engine', bigtrailer:'trailer', widecutter:'header', header2:'header', tank2:'tank',
  blade1:'blade', arc1:'blade', swing1:'scythe', hopper:'tank',
};

// the six crops and the icon each one gets (round 4 brief 5; round 8 puts them on the
// field rows of the shop as well, so a row is recognised by its crop at a glance)
const CROP_ICON = { wheat:'wheat', barley:'barley', sunflower:'sunflower', corn:'corn',
                    pumpkin:'pumpkin', lavender:'lavender' };

// core's data.js names some icons differently; map them onto the drawn ones
const ICON_ALIAS = {
  oil:'engine', bag:'fert', cutter:'header', hive:'hives', crow:'scarecrow',
  gold:'goldenscythe', arc:'blade', hopper:'tank', sack:'sack',
};

function groupOf(it){
  const id = String(it.id || '');
  if (it.group) return it.group;
  if (it.kind === 'field' || id.indexOf('field:') === 0) return 'fields';
  const k = it.kind || '';
  if (k === 'machine') return 'machines';
  if (k === 'sack' || k === 'tool') return 'tools';
  if (k === 'prop' || k === 'consumable' || k === 'finale') return 'extras';
  if (k === 'upgrade') return /blade|swing|arc|scythe|hinge/.test(id) ? 'tools' : 'machines';
  if (/tractor|combine|cutter|header|tank|trailer|engine|hopper|bell/.test(id)) return 'machines';
  if (/sack|cart|blade|swing|arc|scythe/.test(id)) return 'tools';
  return 'extras';
}

function fieldThumb(f, w, h){
  const c = canvas(w, h);
  const g = c.getContext('2d');
  // round 9 (b146): the old thumb squeezed the whole 285 x 235 m farm into 200 x 40,
  // which turned every field into a 10 px speck on green. It is now a LOCAL map centred
  // on this field - 130 m across - with the six fields in their crop colours (this one
  // lit, drilled and outlined), the yard dirt and the pond, so a row says both what
  // grows here and where it is. The crop colour still comes from core's pal (b110).
  const cx = (f.x0 + f.x1) / 2, cz = (f.z0 + f.z1) / 2;
  const s = w / 130;
  const ox = w / 2 - cx * s, oz = h / 2 - cz * s;
  g.fillStyle = '#4c6330'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(138,106,69,.8)';
  g.fillRect(ox - 30 * s, oz - 26 * s, 60 * s, 52 * s);
  // round 10 (g14b): the pond is land's `World.pond` when he publishes it, else the copy
  const P = (D.world && D.world.pond && D.world.pond.x != null) ? D.world.pond : POND;
  g.fillStyle = '#2e6b62';
  g.beginPath(); g.ellipse(ox + P.x * s, oz + P.z * s, P.r * s, P.r * 0.8 * s, 0, 0, 7); g.fill();
  for (const fd of FIELDS){
    const mine = fd.id === f.id;
    const x = ox + fd.x0 * s, y = oz + fd.z0 * s;
    const ww = (fd.x1 - fd.x0) * s, hh = (fd.z1 - fd.z0) * s;
    g.fillStyle = mine ? cropPal(fd.crop).head : 'rgba(246,236,216,.14)';
    g.fillRect(x, y, ww, hh);
    if (mine){
      g.save();
      g.beginPath(); g.rect(x, y, ww, hh); g.clip();
      g.globalAlpha = 0.28; g.strokeStyle = cropPal(fd.crop).headDark; g.lineWidth = 1;
      g.beginPath();
      // round 10 (g14b): the drill lines run the way the field is planted (core's rowAxis)
      if (fd.rowAxis === 'z'){
        for (let rx = x + 4; rx < x + ww; rx += 5){ g.moveTo(rx, y); g.lineTo(rx, y + hh); }
      } else {
        for (let ry = y + 4; ry < y + hh; ry += 5){ g.moveTo(x, ry); g.lineTo(x + ww, ry); }
      }
      g.stroke();
      g.restore();
      g.globalAlpha = 1;
      g.strokeStyle = '#fff3cf'; g.lineWidth = 1.5; g.strokeRect(x, y, ww, hh);
    }
  }
  return c;
}

export function createShop(root, cb){
  const s = el('div', 'screen');
  s.id = 'hud-shop';
  s.dataset.screen = 'shop';
  const scrim = el('div', 'scrim');
  scrim.addEventListener('click', () => cb.close());
  s.appendChild(scrim);

  const card = el('div', 'card');
  const x = el('div', 'x'); x.innerHTML = '&#215;';
  x.addEventListener('click', () => cb.close());
  card.appendChild(x);

  const head = el('div', 'shop-head');
  head.appendChild(el('h2', null, 'Amberwick Farm Store'));
  head.appendChild(el('div', 'spacer'));
  const purse = el('div', 'shop-money num', '$0');
  head.appendChild(purse);
  card.appendChild(head);
  card.appendChild(el('div', 'sub', 'Chalkboard sign by the stall - E opens it, Esc closes it.'));

  // ROUND 17 (T1a): `af-scroll` is the hook hud/scroll.js uses for drag-to-scroll and the
  // up/down keys; ui.css 24 gives it the visible slim scrollbar.
  const body = el('div', 'shop-body af-scroll');
  card.appendChild(body);
  s.appendChild(card);
  root.appendChild(s);

  function owned(it){
    const S = D.S;
    if (it.kind === 'field' || String(it.id).indexOf('field:') === 0) return !!S.fieldsOpen?.[String(it.id).slice(6)];
    return !!(S.owns?.[it.id] || (S.upgrades?.[it.id] || 0) > 0);
  }

  function missingReq(it){
    const req = it.requires;
    if (!req) return null;
    const list = Array.isArray(req) ? req : [req];
    const S = D.S;
    for (const r of list){
      if (typeof r !== 'string') continue;
      const def = (D.data?.SHOP || []).find(o => o.id === r);
      if (!(S.owns?.[r] || (S.upgrades?.[r] || 0) > 0 || S.fieldsOpen?.[r])){
        return def ? def.name : r;
      }
    }
    return null;
  }

  function cardFor(it){
    const S = D.S;
    const price = it.price || 0;
    const has = owned(it);
    const need = missingReq(it);
    const afford = (S.money || 0) >= price;
    // round 8 (b133): three states, one per row - can (gold edge), poor (cool edge),
    // owned (green edge). The class also drives the left stripe in ui.css 22b.
    const node = el('div', 'item' + (has ? ' owned' : afford ? ' can' : ' poor'));
    node.title = it.name;

    const iconWrap = el('div', 'ic');
    const isField = groupOf(it) === 'fields';
    // round 8 (b133): a field row wears its OWN crop, not the generic field glyph -
    // barley, sunflower, corn, pumpkin and lavender all draw differently now.
    const fdef = isField ? FIELDS.find(f2 => f2.id === String(it.id).slice(6)) : null;
    let iconName = isField ? (fdef ? CROP_ICON[fdef.crop] || 'field' : 'field')
                           : (ICON_BY_ID[it.id] || it.icon || 'wheat');
    iconName = ICON_ALIAS[iconName] || iconName;
    const ic = canvas(44, 44);
    ic.style.width = '100%'; ic.style.height = '100%';
    drawIcon(ic.getContext('2d'), iconName, 44);
    iconWrap.appendChild(ic);
    node.appendChild(iconWrap);

    const tx = el('div', 'tx');
    tx.appendChild(el('div', 'nm', it.name || it.id));
    tx.appendChild(el('div', 'ds', it.desc || ''));
    if (isField){
      const fid = String(it.id).slice(6);
      const f = FIELDS.find(f2 => f2.id === fid);
      if (f){
        const th = fieldThumb(f, 200, 40);
        th.className = 'thumb';
        th.style.width = '100%';
        tx.appendChild(th);
      }
    }
    node.appendChild(tx);

    const st = el('div', 'st');
    if (has){
      st.appendChild(el('div', 'p', 'Owned'));
    } else if (need){
      st.appendChild(el('div', 'p', money(price)));
      st.appendChild(el('div', 'tiny dim', 'needs ' + need));
      node.classList.add('poor');
    } else {
      st.appendChild(el('div', 'p', money(price)));
      if (afford) st.appendChild(el('div', 'tiny gold', 'Buy'));
      else if ((S.money || 0) > 0) st.appendChild(el('div', 'tiny dim', money(price - (S.money || 0)) + ' to go'));
    }
    node.appendChild(st);

    // round 8 (b133): a field row's price wears the crop's own colour from core's
    // CROPS[id].pal - the same table the field chip, the minimap and the thumbnails read
    if (isField && fdef && !has){
      const pEl = st.querySelector('.p');
      if (pEl){
        const c = cropPal(fdef.crop).head;
        if (c){ pEl.style.color = c; pEl.classList.add('crop'); }
      }
    }

    if (!has && !need){
      node.addEventListener('click', () => {
        const ok = D.state?.buy?.(it.id);
        if (ok === false){ D.audio?.play?.('error'); }
        refresh();
      });
    }
    return node;
  }

  // core's SHOP lists the five fields you can buy; the home field is free and already
  // yours, so the shop shows it too (round 2 brief 6: all six fields with an owned state).
  function catalogue(){
    const shop = (D.data?.SHOP || []).slice();
    const has = id => shop.some(it => String(it.id) === id);
    for (const f of FIELDS){
      const id = 'field:' + f.id;
      if (has(id)) continue;
      shop.push({ id: id, name: f.name, price: f.buy || 0, kind: 'field', icon: 'field',
                  requires: [], desc: (f.crop ? titleCase(f.crop) : 'Field') + ' - the first field, already yours.' });
    }
    return shop;
  }

  function refresh(){
    purse.textContent = money(D.S.money || 0);
    body.textContent = '';
    const shop = catalogue();
    for (const [gid, title] of GROUPS){
      const items = shop.filter(it => groupOf(it) === gid)
                        .sort((a, b) => (a.price || 0) - (b.price || 0));
      if (!items.length) continue;
      const box = el('div', 'shop-group');
      box.appendChild(el('h3', null, title));
      const grid = el('div', 'grid');
      for (const it of items) grid.appendChild(cardFor(it));
      box.appendChild(grid);
      body.appendChild(box);
    }
  }

  refresh();
  D.on('item:bought', () => refresh());
  D.on('econ:money', () => { if (s.classList.contains('on')) refresh(); });

  return { el: s, refresh };
}
