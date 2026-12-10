// ---------------------------------------------------------------------------
// The fishing mini-game bar (DESIGN 21.4, round 3). The only interaction in the
// game that had no UI at all.
//
// life owns the data. `Life.fishing` is a STABLE object mutated in place:
//   active, phase (idle|cast|wait|bite|reel|result), marker 0..1,
//   zone (full width), zoneC (centre), message, fish, price, needs, got, t
//
// While `active` is true this draws:
//   * the message in the same pill style as the prompt pills, above the track;
//   * a horizontal track with the green zone at zoneC +/- zone/2 and a marker
//     sliding at `marker` (the zone and the marker only mean something in
//     `reel`; before that the track is shown dim so the player knows what is
//     coming);
//   * `needs` pips that fill as `got` climbs;
//   * on `result` the fish name and the price with a little coin tick, or the
//     failure message in red.
//
// It sits under the crosshair and follows the same clamping rules as prompts.js,
// and it publishes its rectangle so the prompt stack can stay out of the way.
// Owner: hud.
// ---------------------------------------------------------------------------

import { D } from './deps.js';
import { el, clamp, iconCanvas, money } from './dom.js';

export function createFishing(layer, opts){
  const host  = el('div', 'fishbar hidden');
  const msg   = el('div', 'fb-msg');
  const key   = el('span', 'key', 'LMB');
  const txt   = el('span', 'fb-txt', '');
  msg.appendChild(key); msg.appendChild(txt);

  const track = el('div', 'fb-track');
  const zone  = el('div', 'fb-zone');
  const mark  = el('div', 'fb-mark');
  track.appendChild(zone); track.appendChild(mark);

  const pips  = el('div', 'fb-pips');

  const res   = el('div', 'fb-res');
  const coin  = iconCanvas('coin', 22); coin.className = 'fb-coin';
  const fname = el('span', 'fb-fish', '');
  const fprice= el('span', 'fb-price', '');
  res.appendChild(coin); res.appendChild(fname); res.appendChild(fprice);

  host.appendChild(msg); host.appendChild(track); host.appendChild(pips); host.appendChild(res);
  layer.appendChild(host);

  let shown = false, phase = '', lastTxt = '', pipN = -1, pipGot = -1, resKey = '';

  function blocked(){
    try { return !!(opts && opts.blocked && opts.blocked()); } catch (e){ return false; }
  }

  function hide(){
    if (!shown) return;
    shown = false; phase = ''; resKey = '';
    host.classList.add('hidden');
  }

  function syncPips(needs, got){
    const n = clamp(needs | 0, 0, 8);
    if (n !== pipN){
      pipN = n; pipGot = -1;
      pips.textContent = '';
      for (let i = 0; i < n; i++) pips.appendChild(el('i'));
    }
    if (got === pipGot) return;
    pipGot = got;
    const kids = pips.children;
    for (let i = 0; i < kids.length; i++) kids[i].className = i < got ? 'on' : '';
  }

  function place(){
    // under the crosshair, never over it, and never in the bottom band the goal
    // chip and the tutorial pill own - the same rules prompts.js uses
    const H = innerHeight;
    const h = host.offsetHeight || 96;
    let y = H * 0.60;
    y = clamp(y, H * 0.5 + h * 0.5 + 24, H - h * 0.5 - H * 0.20);
    host.style.top = y.toFixed(1) + 'px';
  }

  function update(){
    const f = D.life && D.life.fishing;
    if (!f || !f.active || blocked()){ hide(); return; }
    if (!shown){ shown = true; host.classList.remove('hidden'); place(); }

    const ph = f.phase || 'idle';
    if (ph !== phase){
      phase = ph;
      host.classList.toggle('reel', ph === 'reel');
      host.classList.toggle('bite', ph === 'bite');
      host.classList.toggle('early', ph === 'cast' || ph === 'wait');
      host.classList.toggle('result', ph === 'result');
      // the key hint only means something while there is a click to make
      const showKey = ph === 'cast' || ph === 'bite' || ph === 'reel';
      key.style.display = showKey ? '' : 'none';
    }

    // on a result the result line carries the words, so the pill steps aside
    msg.style.display = ph === 'result' ? 'none' : '';
    const m = f.message || '';
    if (m !== lastTxt){ lastTxt = m; txt.textContent = m; }

    // the track: the zone and the marker are only live in the reel phase
    const inReel = ph === 'reel';
    track.classList.toggle('live', inReel);
    if (inReel){
      const z = clamp(f.zone || 0.2, 0.02, 1);
      const c = clamp(f.zoneC == null ? 0.5 : f.zoneC, z * 0.5, 1 - z * 0.5);
      zone.style.left = ((c - z * 0.5) * 100).toFixed(2) + '%';
      zone.style.width = (z * 100).toFixed(2) + '%';
      mark.style.left = (clamp(f.marker || 0, 0, 1) * 100).toFixed(2) + '%';
    }
    const showPips = inReel || ph === 'result';
    pips.style.display = showPips ? '' : 'none';
    if (showPips) syncPips(f.needs || 0, f.got || 0);
    // the result line only exists on a result
    res.style.display = ph === 'result' ? '' : 'none';

    // the result line: the fish and its price, or the failure in red
    if (ph === 'result'){
      const caught = !!(f.price > 0 && f.fish);
      const rk = (caught ? 'c' : 'f') + f.fish + '|' + f.price + '|' + m;
      if (rk !== resKey){
        resKey = rk;
        res.classList.toggle('good', caught);
        res.classList.toggle('bad', !caught);
        fname.textContent = caught ? (f.fish || 'Fish') : (m || 'Nothing');
        fprice.textContent = caught ? money(f.price) : '';
        fprice.style.display = caught ? '' : 'none';
        // the coin tick: restart the little pop for every new result
        res.classList.remove('tick');
        void res.offsetWidth;
        res.classList.add('tick');
      }
    } else if (resKey){
      resKey = '';
      res.classList.remove('tick');
    }
  }

  /** the rectangle the prompt pills must stay out of (null while the bar is down) */
  function rect(){
    if (!shown) return null;
    try {
      const r = host.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return null;
      return { x0: r.left - 12, y0: r.top - 12, x1: r.right + 12, y1: r.bottom + 12 };
    } catch (e){ return null; }
  }

  return { el: host, update, rect, hide, get shown(){ return shown; } };
}
