// Loading, title, pause, settings, how to play, the morning report and the win screen.
// Every screen is a .screen overlay; only the title sits on the live scene with the middle
// of the screen clear so the cinematic camera can show the farm.

import { D, saveSettings, clockInfo } from './deps.js';
import { el, canvas, money, drawSheaf, drawIcon, clockOf, keySpan, grp, iconCanvas } from './dom.js';
import { readOrder, itemLabel } from './orders.js';

const CONTROLS = [
  ['Click', 'lock the mouse (drag also looks)'],
  ['Mouse', 'look around'],
  ['W A S D', 'walk, drive and steer'],
  ['Shift', 'run'],
  ['Space', 'jump - brake in a machine'],
  ['LMB', 'swing the scythe'],
  ['RMB', 'hold to gather grain'],
  ['E', 'use: sell, shop, milk, pet, sleep, fish'],
  ['Tab', 'skill tree'],
  ['J', 'farm journal'],
  ['P', 'photo mode'],
  ['V', 'cycle the camera'],
  ['M', 'music on and off'],
  ['Esc', 'pause'],
  ['1 2 3 4 5', 'morning, noon, golden, sunset, night'],
];

function btn(label, cls, fn){
  const b = el('button', 'btn' + (cls ? ' ' + cls : ''), label);
  b.addEventListener('click', ev => { ev.stopPropagation(); fn(ev); });
  return b;
}

function closeX(fn){
  const x = el('div', 'x');
  x.innerHTML = '&#215;';                     // ASCII-safe cross
  x.addEventListener('click', ev => { ev.stopPropagation(); fn(); });
  return x;
}

export function createScreens(root, cb){
  const screens = {};

  function screen(id){
    const s = el('div', 'screen');
    s.id = 'hud-' + id;
    s.dataset.screen = id;
    root.appendChild(s);
    screens[id] = s;
    return s;
  }

  /* ------------------------------------------------------- loading
     Round 6 (b112): a real progress read-out and a line of flavour that changes while
     the world boots, over a dusk sky that is never a black frame (ui.css 21f). */
  {
    const s = screen('loading');
    const sheaf = canvas(160, 160);
    sheaf.className = 'sheaf';
    drawSheaf(sheaf.getContext('2d'), 160);
    const bar = el('div', 'bar'); const fill = el('i'); bar.appendChild(fill);
    const pct = el('div', 'lpct', '8%');
    const txt = el('div', 'ls', 'growing the wheat...');
    s.appendChild(sheaf);
    s.appendChild(el('div', 'lt', 'Amberwick Farm'));
    s.appendChild(bar);
    s.appendChild(pct);
    s.appendChild(txt);
    const FLAVOUR = [
      'growing the wheat...',
      'waking the roosters...',
      'filling the trailer...',
      'sharpening the scythe...',
      'teaching the dog to follow...',
      'waiting for the light to turn gold...',
    ];
    let flav = 0, flavT = 0, lastP = -1;
    s.setProgress = p => {
      const q = Math.max(0, Math.min(1, p || 0));
      fill.style.width = Math.round(q * 100) + '%';
      const n = Math.round(q * 100);
      if (n !== lastP){ lastP = n; pct.textContent = n + '%'; }
    };
    s.tickLoad = dt => {
      flavT += dt;
      if (flavT > 2.6){
        flavT = 0;
        flav = (flav + 1) % FLAVOUR.length;
        if (txt.textContent !== FLAVOUR[flav]) txt.textContent = FLAVOUR[flav];
      }
    };
    s.setProgress(0.08);
  }

  /* --------------------------------------------------------- title
     Round 5 (brief P1-5): ONE COMPOSED CARD. A cool neutral panel holds the kicker,
     the warm display title, the gold rule, the tagline, the four buttons, the save
     line and the footer keys - so the title reads as interface over the postcard
     instead of as a brown wash painted down the left third of the frame. */
  {
    const s = screen('title');
    const poster = el('div', 'poster');
    const card = el('div', 'tcard');
    card.appendChild(el('div', 'kicker', 'a harvest farm in the valley'));
    const h1 = el('h1');
    h1.appendChild(document.createTextNode('Amberwick'));
    h1.appendChild(el('em', null, 'Farm'));
    card.appendChild(h1);
    card.appendChild(el('div', 'trule'));
    card.appendChild(el('div', 'tagline', 'Golden wheat to the horizon. One scythe, one sack, one summer.'));
    const menu = el('div', 'menu');
    const bNew = btn('New Game', 'primary', () => cb.newGame());
    const bCont = btn('Continue', '', () => cb.continueGame());
    menu.appendChild(bNew); menu.appendChild(bCont);
    // the save line under Continue: "Day 5 - $1 000 000" (P1-5)
    const saveLine = el('div', 'tsave');
    menu.appendChild(saveLine);
    menu.appendChild(btn('How to Play', '', () => cb.show('howto', 'title')));
    menu.appendChild(btn('Settings', '', () => cb.show('settings', 'title')));
    card.appendChild(menu);
    const foot = el('div', 'tfoot');
    foot.innerHTML = 'Esc pause&#160;&#160;&#183;&#160;&#160;Tab skills&#160;&#160;&#183;&#160;&#160;J journal&#160;&#160;&#183;&#160;&#160;P photo mode';
    card.appendChild(foot);
    poster.appendChild(card);
    s.appendChild(poster);
    // Round 6 (b100): the floating sheaf mark in the bottom-right corner was removed.
    // Over the live scene it read as a white pom-pom prop glued to the screen, which is
    // the one thing a title card must never have. The card is the mark now.

    /**
     * What the save holds. `State.hasSave()` only answers yes/no, so hud reads the
     * record itself (read-only, guarded) to print the day and the purse - and has
     * asked core for a proper `State.saveInfo()` in API.md.
     */
    function saveInfo(){
      try {
        if (typeof D.state?.saveInfo === 'function'){
          const i = D.state.saveInfo();
          if (i) return i;
        }
        const key = (D.state && D.state.SAVE_KEY) || 'amberwick.farm.v1';
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const d = JSON.parse(raw);
        if (!d || typeof d !== 'object') return null;
        return { day: d.day || 1, money: d.money || 0, t: d.t };
      } catch (e){ return null; }
    }

    s.setSave = has => {
      bCont.classList.toggle('off', !has);
      if (has) bCont.removeAttribute('disabled'); else bCont.setAttribute('disabled', '');
      bCont.textContent = has ? 'Continue' : 'Continue - no save yet';
      saveLine.textContent = '';
      if (!has) return;
      const info = saveInfo();
      if (!info){ saveLine.textContent = 'A farm is waiting.'; return; }
      saveLine.innerHTML = '';
      saveLine.appendChild(document.createTextNode('Day '));
      saveLine.appendChild(el('b', null, String(info.day || 1)));
      saveLine.appendChild(document.createTextNode(' - '));
      saveLine.appendChild(el('b', null, money(info.money || 0)));
      saveLine.appendChild(document.createTextNode(' in the jar'));
    };
    s.setSave(false);
  }

  /* --------------------------------------------------------- pause */
  {
    const s = screen('pause');
    s.appendChild(el('div', 'scrim'));
    const card = el('div', 'card');
    card.appendChild(el('h2', null, 'Paused'));
    card.appendChild(el('div', 'sub', 'The valley waits.'));
    const list = el('div', 'menu-list');
    list.appendChild(btn('Resume', 'primary wide', () => cb.resume()));
    list.appendChild(btn('Settings', 'wide', () => cb.show('settings', 'pause')));
    list.appendChild(btn('How to Play', 'wide', () => cb.show('howto', 'pause')));
    list.appendChild(btn('Save and quit to title', 'wide', () => cb.quit()));
    card.appendChild(list);
    // round 7 (PROMPT 8): a VISIBLE time-of-day switcher. The keys 1-5 already work and
    // the how-to lists them; this is the same five hours you can see and click, and the
    // one that matches the sky is lit.
    const tRow = el('div', 'trow');
    tRow.appendChild(el('div', 'tlabel', 'Time of day'));
    const seg = el('div', 'seg tseg');
    const TIMES = [['Morning', 0.24], ['Noon', 0.50], ['Golden', 0.635], ['Sunset', 0.76], ['Night', 0.92]];
    const tbtns = [];
    for (const [lab, t] of TIMES){
      const b = el('button', null, lab);
      b.addEventListener('click', ev => { ev.stopPropagation(); cb.time(t); });
      seg.appendChild(b); tbtns.push([b, t]);
    }
    tRow.appendChild(seg);
    card.appendChild(tRow);
    s.appendChild(card);
    s.sync = () => {
      const ph = D.S.phase || '';
      const want = ph === 'night' ? 0.92 : ph === 'dawn' || ph === 'morning' ? 0.24
                 : ph === 'noon' ? 0.50 : ph === 'sunset' ? 0.76 : 0.635;
      for (const [b, t] of tbtns) b.classList.toggle('on', t === want);
    };
  }

  /* ------------------------------------------------------ settings */
  {
    const s = screen('settings');
    s.appendChild(el('div', 'scrim'));
    const card = el('div', 'card');
    card.appendChild(closeX(() => cb.back()));
    card.appendChild(el('h2', null, 'Settings'));
    const body = el('div', null);
    body.style.marginTop = '.6em';

    function opt(name, node, desc){
      const row = el('div', 'opt');
      row.appendChild(el('div', 'oname', name));
      row.appendChild(node);
      if (desc) row.appendChild(el('div', 'odesc', desc));
      body.appendChild(row);
      return row;
    }

    const vol = el('input', 'rng'); vol.type = 'range'; vol.min = '0'; vol.max = '100'; vol.step = '1';
    vol.addEventListener('input', () => {
      D.S.volume = vol.value / 100;
      D.audio?.setVolume?.(D.S.volume);
      saveSettings();
    });
    opt('Volume', vol, '');

    const music = el('div', 'toggle'); music.appendChild(el('i'));
    music.addEventListener('click', () => {
      D.S.musicOn = !D.S.musicOn;
      music.classList.toggle('on', D.S.musicOn);
      D.audio?.setMusic?.(D.S.musicOn);
      saveSettings();
    });
    opt('Music', music, 'M also toggles it');

    const sens = el('input', 'rng'); sens.type = 'range'; sens.min = '20'; sens.max = '300'; sens.step = '5';
    sens.addEventListener('input', () => { D.S.sensitivity = sens.value / 100; saveSettings(); });
    opt('Mouse sensitivity', sens, '');

    const qseg = el('div', 'seg');
    const qh = el('button', null, 'High'), ql = el('button', null, 'Low');
    qh.addEventListener('click', () => cb.quality('high'));
    ql.addEventListener('click', () => cb.quality('low'));
    qseg.appendChild(qh); qseg.appendChild(ql);
    opt('Quality', qseg, 'Low is faster on a laptop');

    const fpsT = el('div', 'toggle'); fpsT.appendChild(el('i'));
    fpsT.addEventListener('click', () => {
      D.S.showFps = !D.S.showFps;
      fpsT.classList.toggle('on', D.S.showFps);
      saveSettings();
    });
    opt('FPS counter', fpsT, '');

    /* ROUND 15 (P10, the owner's clock): one READ-ONLY row. The owner asked for a 15-minute
       day and a 2-minute night; a player cannot tell how long a day is from the HUD alone,
       so the settings card says it. The figures are read from `clockInfo()` when core
       publishes them and fall back to the owner's own words, and the row carries no control:
       nothing on it is adjustable, by design. */
    const clockRow = el('div', 'opt readonly');
    clockRow.appendChild(el('div', 'oname', 'Day and night'));
    const clockVal = el('div', 'oval', 'Day 15 min / Night 2 min');
    clockRow.appendChild(clockVal);
    clockRow.appendChild(el('div', 'odesc', "the owner's clock"));
    body.appendChild(clockRow);

    card.appendChild(body);
    s.appendChild(card);
    s.sync = () => {
      const S = D.S;
      vol.value = String(Math.round((S.volume ?? 0.8) * 100));
      sens.value = String(Math.round((S.sensitivity ?? 1) * 100));
      music.classList.toggle('on', !!S.musicOn);
      fpsT.classList.toggle('on', !!S.showFps);
      qh.classList.toggle('on', S.quality !== 'low');
      ql.classList.toggle('on', S.quality === 'low');
      let txt = "Day 15 min / Night 2 min", stub = true;
      try {
        const ci = clockInfo();
        stub = !!(ci && ci.stub);
        const dm = ci && typeof ci.daySeconds === 'number' ? Math.round(ci.daySeconds / 60) : 15;
        const nm = ci && typeof ci.nightSeconds === 'number' ? Math.round(ci.nightSeconds / 60) : 2;
        if (dm > 0 && nm > 0) txt = 'Day ' + dm + ' min / Night ' + nm + ' min';
      } catch (e){ /* nothing answered: the owner's figures stand */ }
      if (clockVal.textContent !== txt) clockVal.textContent = txt;
      clockRow.dataset.clockStub = String(stub);
    };
  }

  /* ------------------------------------------------------ how to play */
  {
    const s = screen('howto');
    s.appendChild(el('div', 'scrim'));
    const card = el('div', 'card');
    card.appendChild(closeX(() => cb.back()));
    card.appendChild(el('h2', null, 'How to play'));
    card.appendChild(el('div', 'sub', 'Cut the wheat, gather it, sell it at the trailer, and grow the farm.'));
    const grid = el('div', 'keys');
    for (const [k, what] of CONTROLS){
      const row = el('div', 'krow');
      row.appendChild(keySpan(k));
      row.appendChild(el('span', null, what));
      grid.appendChild(row);
    }
    card.appendChild(grid);
    const tip = el('div', 'sub');
    tip.style.marginTop = '.9em';
    tip.textContent = 'Sell at the trailer by the barn. Spend the money in the shop stall - a bigger sack first, then the tractor.';
    card.appendChild(tip);
    const back = btn('Back', 'primary', () => cb.back());
    back.style.marginTop = '1em';
    card.appendChild(back);
    s.appendChild(card);
  }

  /* ------------------------------------------------ morning report
     Round 4 (c48): a real card, not a list. A drawn sun, the day number in the serif, four
     stat tiles, the goals reached since the last sleep, the miller's order for today and a
     hint that the bed does this again. */
  {
    const s = screen('report');
    s.appendChild(el('div', 'scrim'));
    const card = el('div', 'card report-card');
    const head = el('div', 'rep-head');
    const sun = iconCanvas('sun', 46); sun.className = 'rep-sun';
    const headTx = el('div', 'rep-headtx');
    const kicker = el('div', 'rep-kicker', 'Amberwick Farm - morning report');
    const h = el('h2', null, 'Day 1');
    headTx.appendChild(kicker); headTx.appendChild(h);
    head.appendChild(sun); head.appendChild(headTx);
    card.appendChild(head);
    card.appendChild(el('div', 'rule rep-rule'));
    const sub = el('div', 'sub');
    card.appendChild(sub);
    const grid = el('div', 'rep-grid');
    card.appendChild(grid);
    // round 8 (P2): the milestone line - what the day raised, in the new glass
    const msLine = el('div', 'rep-ms');
    card.appendChild(msLine);
    const orderBox = el('div');
    card.appendChild(orderBox);
    const hint = el('div', 'rep-hint');
    card.appendChild(hint);
    const go = btn('Start the day', 'primary', () => cb.resume());
    go.style.marginTop = '1em';
    card.appendChild(go);
    s.appendChild(card);
    // core's shape (state.js buildDayReport): { day, earned, dayEarned, cut, money, filled,
    // failed }. Anything missing is shown as a dash rather than a wrong zero, and the goals
    // reached since the last sleep come from hud's own list (index.js fills `goals`).
    s.set = (day, report, goals, ms) => {
      const r = report || {};
      const d = day || r.day || D.S.day || 1;
      h.textContent = 'Day ' + d;
      const wet = (D.S.weather?.kind === 'rain' || D.S.weather?.kind === 'storm');
      sub.textContent = 'You slept well. The fields are growing again' +
        (wet ? ', and the rain is falling.' : '.') +
        (D.S.growBoost > 1 ? ' The fertiliser is working today.' : '');
      grid.textContent = '';
      const dash = '-';
      const num = v => (v == null ? dash : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
      // core's report carries the running total (state.js buildDayReport); a per-day figure
      // wins when it exists - asked for it in API.md and he answered it in round 3
      const earnedLabel = r.dayEarned != null ? 'earned yesterday' : 'earned so far';
      const earnedVal = r.dayEarned != null ? money(r.dayEarned)
        : (r.earned != null ? money(r.earned) : dash);
      const tiles = [
        [earnedVal, earnedLabel, 'gold'],
        [r.money != null ? money(r.money) : money(D.S.money || 0), 'in the jar', ''],
        [num(r.cut), 'plants cut yesterday', ''],
        [num(r.filled), 'orders filled', r.filled > 0 ? 'green' : ''],
      ];
      for (const [v, l, cls] of tiles){
        const t = el('div', 'rep-tile' + (cls ? ' ' + cls : ''));
        t.appendChild(el('div', 'rt-v', v));
        t.appendChild(el('div', 'rt-l', l));
        grid.appendChild(t);
      }
      // round 8 (P2): the milestone line, and the missed orders beside it
      const msList = Array.isArray(ms) ? ms.filter(Boolean) : [];
      msLine.textContent = '';
      if (msList.length){
        msLine.appendChild(document.createTextNode('Milestones: ' + msList.join(', ')));
      } else {
        msLine.appendChild(document.createTextNode('No milestones today - the valley kept its secrets.'));
        msLine.style.color = 'var(--muted)';
      }
      if (msList.length) msLine.style.color = '';
      orderBox.textContent = '';
      if (r.failed > 0){
        const miss = el('div', 'rep-miss');
        miss.textContent = r.failed === 1 ? 'One order missed - only the bonus is gone.'
                                          : r.failed + ' orders missed - only the bonuses are gone.';
        orderBox.appendChild(miss);
      }
      const list = Array.isArray(goals) ? goals.filter(Boolean) : [];
      if (list.length){
        const box = el('div', 'order-card goals');
        box.appendChild(el('h3', null, 'Goals reached'));
        for (const g of list) box.appendChild(el('div', 'tiny gold', g));
        orderBox.appendChild(box);
      }
      const o = readOrder();
      if (o){
        const box = el('div', 'order-card');
        box.appendChild(el('h3', null, "The miller's order"));
        box.appendChild(el('div', 'tiny', 'Bring ' + grp(o.need) + ' ' + itemLabel(o.item) +
          ' by ' + clockOf(o.t) + ' - bonus ' + money(o.bonus)));
        orderBox.appendChild(box);
      }
      hint.textContent = 'Sleep again in the farmhouse bed to skip to the next morning. ' +
        'Tab spends skill points, J opens the journal.';
    };
  }

  /* -------------------------------------------------------- win */
  {
    const s = screen('win');
    s.appendChild(el('div', 'scrim'));
    // the 2D fireworks live in their own canvas behind the card (hud owns any 2D
    // overlay; land draws the village ones in the 3D world). Round 6: the buffer went
    // 640x360 -> 960x540 and the cores got a bright spark and two rays, because scaled
    // up from 640 the bursts read as grey blobs against the new sky.
    const fw = canvas(960, 540); fw.className = 'win-fw';
    fw.style.width = ''; fw.style.height = '';      // the CSS sizes it, the buffer stays small
    s.appendChild(fw);
    const card = el('div', 'card');
    const crown = canvas(120, 120); crown.className = 'crown';
    drawIcon(crown.getContext('2d'), 'crown', 120);
    card.appendChild(crown);
    card.appendChild(el('h2', null, 'The Harvest Crown'));
    card.appendChild(el('div', 'sub', 'Amberwick has the best farm in the valley. ' +
      'The village will light up the sky every evening from now on.'));
    const purse = el('div', 'win-purse');
    card.appendChild(purse);
    const stats = el('div', 'rstats');
    card.appendChild(stats);
    const thanks = el('div', 'sub win-thanks',
      'Thank you for playing. The farm is yours - keep going as long as you like.');
    card.appendChild(thanks);
    const go = btn('Keep playing', 'primary', () => cb.resume());
    go.style.marginTop = '1em';
    card.appendChild(go);
    s.appendChild(card);

    // a slow 2D firework burst behind the card: pooled particles, no allocation
    const g = fw.getContext('2d');
    const FW = [];
    for (let i = 0; i < 220; i++) FW.push({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, c: '#ffd98a' });
    let fwT = 0, fwOn = false;
    const COLS = ['#ffd98a', '#f6a35c', '#9fd0e8', '#e88ab0', '#cde79a'];
    function burst(x, y, col){
      let made = 0;
      for (const p of FW){
        if (p.life > 0) continue;
        const a = Math.random() * Math.PI * 2, sp = 55 + Math.random() * 130;
        p.x = x; p.y = y; p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp - 22;
        p.max = 1.0 + Math.random() * 1.0; p.life = p.max; p.c = col;
        if (++made >= 55) break;
      }
    }
    // round 7: at 960x540 stretched over the frame the old bursts were a faint smudge -
    // brighter cores, a wider halo, three rays and a faster cadence so the win screen
    // reads as fireworks from across the room (the brief: "the fireworks read")
    function fwUpdate(dt){
      if (!fwOn) return;
      fwT -= dt;
      if (fwT <= 0){
        fwT = 0.30 + Math.random() * 0.55;
        burst(60 + Math.random() * 840, 30 + Math.random() * 260, COLS[(Math.random() * COLS.length) | 0]);
      }
      g.clearRect(0, 0, 960, 540);
      g.globalCompositeOperation = 'lighter';
      for (const p of FW){
        if (p.life <= 0) continue;
        p.life -= dt;
        p.vy += 52 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        const a = Math.max(0, p.life / p.max);
        // round 9 (b146, the win row of the brief): the round-7 halo (18 px at alpha .30)
        // stretched over the frame turned every spark into a bokeh disc - the png read as
        // a sky full of soft circles. The halo is now a thin glow, the core is small and
        // white-hot, and the rays are long and bright so a spark reads as a spark.
        g.globalAlpha = a * 0.16;
        g.fillStyle = p.c;
        g.beginPath(); g.arc(p.x, p.y, 3.5 + a * 5, 0, 7); g.fill();
        if (a > 0.25){
          g.globalAlpha = Math.min(1, (a - 0.25) * 1.9);
          g.strokeStyle = p.c; g.lineWidth = 1.5;
          const r = 7 + a * 15;
          g.beginPath();
          g.moveTo(p.x - r, p.y); g.lineTo(p.x + r, p.y);
          g.moveTo(p.x, p.y - r); g.lineTo(p.x, p.y + r);
          g.moveTo(p.x - r * 0.7, p.y - r * 0.7); g.lineTo(p.x + r * 0.7, p.y + r * 0.7);
          g.moveTo(p.x + r * 0.7, p.y - r * 0.7); g.lineTo(p.x - r * 0.7, p.y + r * 0.7);
          g.stroke();
        }
        g.globalAlpha = Math.min(1, a * 1.3);
        g.fillStyle = '#fff6e2';
        g.beginPath(); g.arc(p.x, p.y, 1.5 + a * 1.6, 0, 7); g.fill();
        g.globalAlpha = a * 0.9;
        g.fillStyle = p.c;
        g.beginPath(); g.arc(p.x, p.y, 0.9 + a * 1.1, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
    s.tick = fwUpdate;
    s.set = (payload) => {
      fwOn = true;
      // core's game:won { stats } is the rich object from State.stats(); S.stats alone has no
      // machines / fields / level, which is what made round 3 read "Machines 0" (b67b).
      let st = (payload && payload.stats) || null;
      if (!st || st.machines == null){
        try {
          st = (typeof D.state?.stats === 'function' ? D.state.stats() : null) || st || D.S.stats || {};
        } catch (e){ st = st || D.S.stats || {}; }
      }
      const S = D.S;
      const pick = (a, b) => (st[a] != null ? st[a] : (st[b] != null ? st[b] : 0));
      stats.textContent = '';
      const num = v => String(v == null ? 0 : v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
      const fields = st.fields != null ? st.fields : Object.keys(S.fieldsOpen || {}).length;
      const machines = pick('machines');
      const rows = [
        ['Days on the farm', num(pick('day', 'days') || S.day || 1)],
        ['Earned', money(pick('earned'))],
        ['Plants cut', num(pick('cut', 'plants'))],
        ['Golden ears', num(pick('golden'))],
        ['Fields owned', num(fields) + ' of 6'],
        ['Machines', num(machines) + (machines > 1 ? ' - tractor and combine'
          : machines === 1 ? ' - the tractor' : '')],
        ['Level', num(pick('level') || S.level || 1)],
        ['Fish caught', num(pick('fish')) + (pick('koi') ? '  -  ' + num(pick('koi')) + ' koi' : '')],
        ['Eggs and milk', num((st.eggs || 0) + (st.milk || st.milked || 0))],
        ['Orders filled', num(pick('orders', 'ordersFilled'))],
      ];
      for (const [k, v] of rows){
        const row = el('div', 'rs');
        row.appendChild(el('span', null, k));
        row.appendChild(el('b', null, v));
        stats.appendChild(row);
      }
      if (purse) purse.textContent = 'In the purse: ' + money(pick('money', 'purse') || S.money || 0);
    };
    s.hide = () => { fwOn = false; };
  }

  // shop, skills and journal build their own .screen nodes, so everything is looked up
  // through the DOM instead of a private map
  function all(){ return root.querySelectorAll('.screen'); }
  function get(id){ return root.querySelector('.screen[data-screen="' + id + '"]'); }

  return {
    screens,
    get,
    show(id, data){
      for (const s of all()) s.classList.toggle('on', s.dataset.screen === id);
      const s = get(id);
      if (!s) return;
      if (id === 'settings' && s.sync) s.sync();
      if (id === 'report' && s.set) s.set((data && data.day) || D.S.day, data && data.report,
        data && data.goals, data && data.ms);
      if (id === 'win' && s.set) s.set(data);
    },
    /** the win screen's 2D fireworks; called every frame from Hud.update */
    tick(dt){
      const w = get('win');
      if (w && w.tick && w.classList.contains('on')) w.tick(dt);
      const l = get('loading');
      if (l && l.tickLoad && l.classList.contains('on')) l.tickLoad(dt);
    },
    hide(){
      for (const s of all()) s.classList.remove('on');
      const w = get('win');
      if (w && w.hide) w.hide();
    },
  };
}
