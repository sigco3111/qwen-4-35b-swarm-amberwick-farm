// The in-game HUD (DESIGN.md 14). Four corners, a crosshair and a float layer.
// Every number is read from S; the DOM is only touched when a value actually changes.

import { D, cropPal, camera, toolBox, clockInfo } from './deps.js';
import { el, canvas, money, clockOf, phaseOf, titleCase, drawIcon, clamp, iconCanvas, grp } from './dom.js';
import { createMinimap } from './minimap.js';
import { createOrderChip } from './orders.js';
import { createPour } from './pour.js';
import { FIELDS } from './layout.js';

const GOODS_ICON = { egg:'egg', milk:'milk', honey:'honey', pumpkin:'pumpkin', seed:'seed' };
function goodIcon(kind){ return kind.startsWith('fish') ? 'fish' : (GOODS_ICON[kind] || 'seed'); }
function goodName(kind){ return kind.startsWith('fish_') ? titleCase(kind.slice(5)) : titleCase(kind); }

// the six crops and the icon each one gets (round 4, brief 5). dom.js draws every one.
const CROP_ICON = { wheat:'wheat', barley:'barley', sunflower:'sunflower', corn:'corn',
                    pumpkin:'pumpkin', lavender:'lavender' };

export function createHud(layer, opts){
  const S = () => D.S;
  // index.js hands us the banner queue so a sale can raise a toast / a milestone
  const hooks = opts || {};

  /* ------------------------------------------------------------ hosts */
  // the pour canvas goes in FIRST so every panel paints over it
  const pour = createPour(layer);
  const tl = el('div', 'corner tl');
  const tr = el('div', 'corner tr');
  const bl = el('div', 'corner bl');
  const bc = el('div', 'corner bc');
  const tc = el('div', 'corner tc');
  const floats = el('div', 'floats');
  layer.appendChild(tl); layer.appendChild(tr); layer.appendChild(bl);
  layer.appendChild(bc); layer.appendChild(tc); layer.appendChild(floats);

  /* -------------------------------------------------- top left: field
     Round 4 (brief 5): the crop's own colour and a drawn icon, the % harvested as a
     thin bar in the crop colour, and the "N m away" line ONLY while the player is
     outside the field. Inside the field the bar and the % are all there is. */
  const fieldCard = el('div', 'panel field-card');
  const fieldHead = el('div', 'fhead');
  const fieldIcon = canvas(20, 20); fieldIcon.className = 'ficon';
  const fieldSwatch = el('span', 'fswatch');
  const fieldName = el('div', 'fname', 'Amberwick Farm');
  fieldHead.appendChild(fieldIcon); fieldHead.appendChild(fieldSwatch); fieldHead.appendChild(fieldName);
  const fieldBar = el('div', 'bar thin'); const fieldFill = el('i');
  fieldBar.appendChild(fieldFill);
  // Round 8 (b126): the chip has TWO lines and never says the crop twice. The title is
  // the field's own name ("Home Wheat"), the second line is the STATE of the field -
  // "nothing cut yet", "12 / 6 684 cut", "3.4 % harvested", or "34 m away" while the
  // player is outside it. The crop identity lives in the drawn icon and the swatch.
  const fieldMeta = el('div', 'fmeta');
  const fieldPct = el('span', 'tiny gold', '');
  fieldMeta.appendChild(fieldPct);
  fieldCard.appendChild(fieldHead); fieldCard.appendChild(fieldBar); fieldCard.appendChild(fieldMeta);
  tl.appendChild(fieldCard);
  // the crop icon and swatch are repainted only when the crop changes (5 Hz reader).
  // b110: the colour is core's CROPS[id].pal - headLit over head - never a literal.
  let lastCropIcon = '';
  function paintCrop(crop, pal){
    const key = crop + '|' + (pal && pal.head || '');
    if (key === lastCropIcon) return;
    lastCropIcon = key;
    const g = fieldIcon.getContext('2d');
    const dpr = fieldIcon.width / 20;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, 20, 20);
    drawIcon(g, CROP_ICON[crop] || 'wheat', 20);
    const head = (pal && pal.head) || '#d9a63f';
    const lit = (pal && pal.headLit) || head;
    fieldSwatch.style.background = head;
    fieldSwatch.style.boxShadow = '0 0 8px ' + head;
    fieldFill.style.background = 'linear-gradient(180deg,' + lit + ',' + head + ')';
    fieldFill.style.boxShadow = '0 0 8px ' + head;
  }

  /* ------------------------------------------------ top right: clock */
  const clockCard = el('div', 'panel clock-card');
  const clockRow = el('div', 'row');
  const weatherCv = canvas(24, 24); weatherCv.className = 'weather';
  const clockText = el('div', 'clock', 'Day 1 - 17:20');
  const phaseText = el('div', 'phase', 'Golden hour');
  /* ROUND 15 (P10, the owner's clock). The owner asked for a 15-minute day and a 2-minute
     night, so "Day 5 - 15:35" alone no longer tells a player anything about how much time
     is left: the day band races at 1x and the night band at 5x, and `S.dayLength` is now the
     whole 1020 s cycle. This third line reads core's `State.clockInfo()` and counts the REAL
     seconds to the next boundary - "night in 7:23" by day, "dawn in 1:41" at night - and it
     is never derived from `dayLength` (deps.js `clockInfo()` is the only door). */
  const clockSub = el('div', 'csub', '');
  clockRow.appendChild(weatherCv); clockRow.appendChild(clockText);
  clockCard.appendChild(clockRow); clockCard.appendChild(phaseText); clockCard.appendChild(clockSub);
  tr.appendChild(clockCard);

  // the miller's order rides right under the clock (round 3, DESIGN 21.4)
  const orderChip = createOrderChip(tr);

  const mini = createMinimap();
  tr.appendChild(mini.el);

  const fpsEl = el('div', 'fps hidden', '60 fps');
  tr.appendChild(fpsEl);

  /* --------------------------------------------- bottom left: money */
  const moneyCard = el('div', 'panel money-card');
  // round 5 (P0-1): the line above the money while a pour runs - "3 600 grain in"
  const saleLine = el('div', 'saleline');
  const moneyRow = el('div', 'money');
  const curSym = el('span', 'cur', '$');
  const amtText = el('span', 'amt num', '0');
  moneyRow.appendChild(curSym); moneyRow.appendChild(amtText);
  const sack = el('div', 'sack');
  const sackTop = el('div', 'stop');
  const sackLabel = el('span', 'label', 'Sack');
  const sackCap = el('span', 'cap num', '0 / 200');
  sackTop.appendChild(sackLabel); sackTop.appendChild(sackCap);
  const sackBar = el('div', 'bar'); const sackFill = el('i'); sackBar.appendChild(sackFill);
  const sackWarn = el('div', 'warn', 'Sack full - sell at the trailer');
  sack.appendChild(sackTop); sack.appendChild(sackBar); sack.appendChild(sackWarn);
  const goods = el('div', 'goods');
  moneyCard.appendChild(saleLine);
  moneyCard.appendChild(moneyRow); moneyCard.appendChild(sack); moneyCard.appendChild(goods);
  bl.appendChild(moneyCard);
  /* round 13 (H1): the autosave indicator. Core's round-13 answer to my round-12 request
     was not in API.md when this round started, so the pill is wired to the door I offered
     there - a `save:done {ms}` event on the bus - and stays HIDDEN until something emits
     it. If core never emits, the pill never shows and nothing regresses; if core emits,
     the player gets one quiet 1.5 s line above the money card. */
  const savePill = el('div', 'savepill hidden');
  savePill.appendChild(el('i', 'dot'));
  savePill.appendChild(el('span', null, 'saved'));
  bl.insertBefore(savePill, moneyCard);
  let savePillT = 0;
  D.on('save:done', e => {
    const ms = e && typeof e.ms === 'number' ? ' - ' + Math.round(e.ms) + ' ms' : '';
    savePill.lastChild.textContent = 'saved' + ms;
    savePill.classList.remove('hidden');
    if (savePillT) clearTimeout(savePillT);
    savePillT = setTimeout(() => { savePillT = 0; savePill.classList.add('hidden'); }, 1500);
  });

  /* -------------------------------------------- bottom left: machine */
  // While S.player.inVehicle is set: the tank, the trailer, the speed and the cutter width
  // (round 2 brief 4). It rides ABOVE the money card so the money never moves.
  const machineCard = el('div', 'panel machine-card hidden');
  const mRowTop = el('div', 'mrow');
  const machineKind = el('div', 'mk', 'Tractor');
  const speedEl = el('div', 'mspd num', '0 km/h');
  mRowTop.appendChild(machineKind); mRowTop.appendChild(speedEl);
  const tankRow = el('div', 'mrow');
  const tankLabel = el('div', 'mlab', 'Tank');
  const tankBar = el('div', 'bar'); const tankFill = el('i'); tankBar.appendChild(tankFill);
  const tankNum = el('div', 'mnum num', '0');
  tankRow.appendChild(tankLabel); tankRow.appendChild(tankBar); tankRow.appendChild(tankNum);
  const trailerRow = el('div', 'mrow');
  const trailerLabel = el('div', 'mlab', 'Trailer');
  const trailerBar = el('div', 'bar'); const trailerFill = el('i'); trailerBar.appendChild(trailerFill);
  const trailerNum = el('div', 'mnum num', '0');
  trailerRow.appendChild(trailerLabel); trailerRow.appendChild(trailerBar); trailerRow.appendChild(trailerNum);
  // the full warning (round 3, DESIGN 21.3; round 4 brief 1 gives it the right words per
  // machine): the combine unloads at the barn or the trailer, the tractor's grain lives in
  // the towed trailer and is sold at the farm trailer.
  const tankFull = el('div', 'mfull hidden', 'Tank full - park by the trailer and press E');
  // the straw chute and the unloading arm, lit while they run (combine)
  const mWork = el('div', 'mwork hidden');
  const chutePill = el('span', 'mchip', 'straw chute');
  const armPill = el('span', 'mchip', 'unloading arm');
  mWork.appendChild(chutePill); mWork.appendChild(armPill);
  const mFoot = el('div', 'mfoot');
  const cutEl = el('span', 'cut', 'Cutter 3 m');
  const modeEl = el('span', 'mode dim', 'idle');
  mFoot.appendChild(cutEl); mFoot.appendChild(modeEl);
  machineCard.appendChild(mRowTop); machineCard.appendChild(tankRow);
  machineCard.appendChild(trailerRow);
  machineCard.appendChild(tankFull); machineCard.appendChild(mWork);
  machineCard.appendChild(mFoot);
  bl.insertBefore(machineCard, moneyCard);

  /* ------------------------------------------ bottom centre: goal chip */
  const goalWrap = el('div', 'goal-wrap');
  const goalChip = el('div', 'goal-chip hidden');
  goalChip.appendChild(el('span', 'dot'));
  const goalName = el('span', 'gname', '');
  const goalNeed = el('span', 'gneed', '');
  goalChip.appendChild(goalName); goalChip.appendChild(goalNeed);
  const badge = el('div', 'skill-badge hidden', '1');
  badge.title = 'Skill points - press Tab';
  badge.style.pointerEvents = 'auto'; badge.style.cursor = 'pointer';
  // when everything is bought the goal chip goes away; the points then get their own pill
  const soloTip = el('div', 'goal-chip hidden');
  soloTip.style.pointerEvents = 'auto'; soloTip.style.cursor = 'pointer';
  soloTip.title = 'Skill points - press Tab';
  const soloNum = el('span', 'gname', '1');
  soloTip.appendChild(el('span', 'dot'));
  soloTip.appendChild(soloNum);
  soloTip.appendChild(el('span', 'gneed', 'skill points - Tab'));
  goalWrap.appendChild(goalChip); goalWrap.appendChild(badge); goalWrap.appendChild(soloTip);
  bc.appendChild(goalWrap);

  /* ------------------------------------------------------ crosshair */
  const cross = el('div', 'cross mid');
  layer.appendChild(cross);

  /* ------------------------------------------------------------- state */
  let dispMoney = 0, lastMoneyStr = '', lastField = '', lastPctStr = '', lastClock = '', lastPhase = '';
  let lastWeather = '', lastGoalKey = '', lastTank = -1, lastTrailer = -1, lastFpsStr = '';
  let lastSpeed = -1, lastCut = -1, lastFull = -1, lastWork = '';
  let goalAcc = 0, fieldAcc = 0;
  const goodsEls = new Map();

  // The weather icon follows S.weather.kind (DBG.rain(true), a storm) and the hour: sun by
  // day, moon at night, cloud, rain, storm, rainbow. Redrawn only when the picture changes.
  // `icon` overrides the kind when the sky line knows better (round 7, b125).
  function drawWeather(kind, night, icon){
    const k = kind || 'clear';
    const name = icon || (k === 'rain' ? 'rain' : k === 'storm' ? 'storm'
               : k === 'rainbow' ? 'rainbow'
               : k === 'cloud' ? (night ? 'mooncloud' : 'cloud')
               : (night ? 'moon' : 'sun'));
    const key = name + (night ? '|n' : '|d');
    if (key === lastWeather) return;
    lastWeather = key;
    const g = weatherCv.getContext('2d');
    const dpr = weatherCv.width / 24;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, 24, 24);
    drawIcon(g, name, 24);
    weatherCv.classList.toggle('night', !!night);
  }

  /* ------------------------------------------------- the sky line (b125, round 7; round 11, A11)
     The line under the time used to be the PHASE and nothing else, so a storm at
     golden hour still read "GOLDEN HOUR" under a grey sky. It now reads the SKY:
     a storm, a shower and a rainbow each get their own words and their own icon,
     and the moment the weather clears, the phase comes back by itself - the line
     is computed from the live state every frame, never latched.

     ROUND 11 (A11, the chip that lied): the old line read the rainbow by INFERENCING
     it - a shower ending in daylight opened a 6 s window and the chip said RAINBOW
     over whatever sky land was still drawing, which is how `shots/farm-085429-6593-02.png`
     came to read RAINBOW under a storm. Core makes the rainbow its own state this
     round (API.md): `S.weather.bow` is 0..1 and `weather:set` carries
     `{kind, intensity, bow}`, with `kind` staying clear / rain / storm for the whole
     shower. So the chip now reads that and nothing else:
       * kind === 'storm'  -> the storm icon and the word STORM, whatever the sky does;
       * kind === 'rain'   -> the rain icon and RAIN;
       * kind === 'clear' AND bow > 0 -> the rainbow icon and Rainbow;
       * otherwise the phase, and the cloud icon when kind === 'cloud'.
     `bow` is read in this order and never guessed at: `S.weather.bow`, then the last
     `weather:set` payload that carried one, then `World.rainbow` if land ever exports
     it. With none of the three the bow is 0 and the chip shows the phase - honest. */
  const WEATHER_SKY = {
    storm: { text: 'Storm',        cls: 'wx-storm',   icon: 'storm'   },
    rain:  { text: 'Rain showers', cls: 'wx-rain',    icon: 'rain'    },
  };
  let bowLatch = -1;                       // the last `bow` a weather:set payload carried
  /** the rainbow, 0..1, from core's state - never inferred, never latched past the payload */
  function bowOf(s){
    const w = (s && s.weather) || null;
    let b = w ? w.bow : undefined;
    if (typeof b !== 'number' || !isFinite(b)) b = bowLatch;
    if (typeof b !== 'number' || !isFinite(b)){
      try {
        const r = D.world && D.world.rainbow;
        if (typeof r === 'boolean') b = r ? 1 : 0;
      } catch (e){ /* world not up yet */ }
    }
    if (typeof b !== 'number' || !isFinite(b)) return 0;
    return b < 0 ? 0 : (b > 1 ? 1 : b);
  }
  /** true while the sky really carries a bow: clear weather and a non-zero bow */
  function bowUp(s){
    return ((s.weather && s.weather.kind) || 'clear') === 'clear' && bowOf(s) > 0;
  }
  function skyLine(s, ph){
    const w = (s.weather && s.weather.kind) || 'clear';
    const wx = WEATHER_SKY[w];
    if (wx) return wx;
    if (bowUp(s)) return { text: 'Rainbow', cls: 'wx-rainbow', icon: 'rainbow' };
    const base = titleCase(ph === 'golden' ? 'golden hour' : ph);
    if (w === 'cloud') return { text: base, cls: 'wx-cloud', icon: ph === 'night' || ph === 'dawn' ? 'mooncloud' : 'cloud' };
    return { text: base, cls: '', icon: '' };
  }

  /* ------------------------------------------- the clock's third line (round 15, P10)
     "night in 7:23" by day, "dawn in 1:41" at night. Two rules, both from the brief:
       * the number comes from core's `clockInfo().secsToDusk / .secsToDawn` - REAL seconds,
         integrated over the warped rate - and never from `S.dayLength`, which is now the
         whole 1020 s cycle and would overstate the day by 7 minutes;
       * the label names the boundary that is coming, so the line can never read as a
         countdown to something else.
     `deps.clockInfo()` caches for 0.1 s, so this is cheap enough to run every frame; the
     text is only written when it actually changes (once a second at worst). */
  // a sentinel, not '': the source stamp below must be written even when the line is empty
  let lastSub = null;
  function mmss(secs){
    if (!isFinite(secs) || secs < 0) return '';
    const s = Math.round(secs);
    if (s >= 3600){
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
      return h + ':' + String(m).padStart(2, '0');                 // the brief's "h:mm"
    }
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');   // "m:ss"
  }
  function syncClockSub(s, ph){
    const ci = clockInfo();
    let txt = '';
    if (ci){
      const night = ph === 'night';
      const secs = night ? ci.secsToDawn : ci.secsToDusk;
      const alt = night ? ci.secsToDusk : ci.secsToDawn;
      const v = (typeof secs === 'number' && isFinite(secs) && secs > 0) ? secs
              : (typeof alt === 'number' && isFinite(alt) && alt > 0 ? alt : null);
      if (v != null){
        // two words, two sources, exactly as the contract maps them: the day counts down to
        // night (secsToDusk) and the night counts down to dawn (secsToDawn)
        txt = (night ? 'dawn in ' : 'night in ') + mmss(v);
      }
    }
    if (txt !== lastSub){
      lastSub = txt;
      clockSub.textContent = txt;
      clockSub.classList.toggle('hidden', !txt);
      // which door answered: 'state' / 'dbg' = core's clock, 'stub' = my local arithmetic
      clockCard.dataset.clockSrc = (ci && ci.src) || 'none';
      clockCard.dataset.clockStub = String(!!(ci && ci.stub));
    }
  }

  /** the live field record for an id (Crops.fields is the live array; 6 entries, 5 Hz) */
  function findField(id){
    const list = (D.crops && D.crops.fields) || null;
    if (!list) return null;
    for (let i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  /* ---------------------------------------------------------- floats
     ROUND 12 (W12a). The "+N" used to be a 34-58 px GOLD number launched from
     `cutSpot()`, whose first candidate was 46 px above the crosshair and whose
     animation then carried it a further 96 px up - so at (60,30) in the home
     field it landed at about (600,230), UP IN THE SKY, above the horizon and in
     the slot a banner uses (`shots/farm-093229-52313-03.png`). It is now:

       * 34-40 px, warm cream, a soft dark edge - no gold, no glow;
       * anchored 90 px ABOVE THE CROSSHAIR and rising only 0.8 m worth of pixels;
       * fading over 0.9 s, so it is gone before the next swing;
       * QUEUED - a 90-clump swing that fires several `crop:cut` events in one
         frame no longer stacks them into one blob: they are released one at a
         time, 0.16 s apart, and each takes the next free lane so two numbers
         never sit on top of each other;
       * and it still never lands on a banner, the miller chip or any other live
         panel (`avoidRects()`), because the anchor is only the FIRST candidate. */
  const MAX_FLOATS = 26;
  let floatCount = 0;
  /* ROUND 16 (T1.1): how long, in seconds, a "+N" cut float is still on screen. farmer's
     view-model draws its OWN "+N" sprite 37 px over the crosshair for 0.9 s; the two were on
     the frame together for a second after every swing (farmer's round-15 report). This timer
     is the gate: `cutFloatLive()` is what farmer asks before he draws his own. */
  let cutLiveT = 0;
  function float(text, cls, x, y, life){
    if (floatCount > MAX_FLOATS) return null;
    const f = el('div', 'float' + (cls ? ' ' + cls : ''), text);
    f.style.left = x + 'px'; f.style.top = y + 'px';
    floats.appendChild(f); floatCount++;
    const kill = () => { if (f.parentNode){ f.remove(); floatCount--; } };
    f.addEventListener('animationend', kill);
    setTimeout(kill, life || 1600);
    return f;
  }
  /** the fly-up over the money card. `earn` is the sale version: bigger, warmer. */
  function floatAtMoney(text, bad, earn){
    const r = moneyCard.getBoundingClientRect();
    float(text, bad ? 'bad' : (earn ? 'earn' : ''), r.left + r.width * 0.5, r.top - 4);
  }

  /* ---- the cut-number queue (W12a) ----------------------------------------
     `crop:cut` can fire several times in one frame (a machine pass, the bell, a
     fast swing). Rather than drop all but one - which is what the old
     `cutFloatAcc` throttle did, and which is why a 90-clump swing read as a
     single number - they are queued and released on a 0.16 s cadence. The queue
     is capped; the oldest is dropped so a long machine pass cannot fill the
     screen with numbers an hour later. */
  const CUT_Q_MAX = 6;
  const CUT_Q_GAP = 0.16;         // seconds between two released numbers
  const cutQueue = [];            // { text, cls, n }
  let cutQAcc = 0;

  /**
   * How many px 0.8 m covers at the distance the crosshair is pointing at.
   * pixels-per-metre = (H/2) / (z * tan(fov/2)); z is the ground distance to the
   * point under the crosshair - the scythe reaches 2.3-3.0 m, so 2.6 m is the
   * middle of that band. This is the same projection pour.js uses, by hand.
   *
   * The CLAMP IS THE POINT. At 720p and fov 70 the true 0.8 m is about 158 px,
   * and a number that starts 90 px above the crosshair and then climbs another
   * 158 px ends up at 248 px above it - higher than the old bug ever got, which
   * is the opposite of the fix. So the rise is capped at 46 px: the number still
   * travels and still reads as a rise, but the whole animation stays inside the
   * 90-136 px band above the crosshair. (Round 11's number started 46 px above
   * the crosshair and climbed 96 px, i.e. it ended 142 px up at 58 px tall.)
   */
  function risePx(){
    const H = window.innerHeight || 720;
    const cam = camera();
    const fov = (cam && cam.fov) || 70;
    const tanH = Math.tan(fov * 0.5 * Math.PI / 180) || 0.7;
    const z = 2.6;
    const ppm = (H * 0.5) / (z * tanH);
    return clamp(0.8 * ppm, 20, 46);
  }

  /** the lanes a queued number may take, in px off the anchor, nearest first */
  const CUT_LANES = [0, 74, -74, 132, -132, 44];

  /**
   * Where a cut number goes: 90 px above the crosshair, then the next free lane,
   * then - only if every lane touches a live panel - the old side candidates.
   * The anchor is the FIRST candidate, so in the normal case the number is
   * exactly where the brief asks for it and nothing else moves it.
   */
  function cutSpot(size, lane){
    const w = window.innerWidth, h = window.innerHeight;
    const cx = w * 0.5, cy = h * 0.5;
    const hw = 26 + size * 0.62, hh = size * 0.62 + 8;
    const rects = avoidRects();
    const hits = (x, y) => {
      for (let i = 0; i < rects.length; i++){
        const r = rects[i];
        if (x + hw > r.x0 && x - hw < r.x1 && y + hh > r.y0 && y - hh < r.y1) return true;
      }
      return false;
    };
    const anchorY = cy - 90;
    const order = [lane != null ? lane : 0];
    for (let i = 0; i < CUT_LANES.length; i++) if (order.indexOf(CUT_LANES[i]) < 0) order.push(CUT_LANES[i]);
    for (let i = 0; i < order.length; i++){
      const x = cx + CUT_LANES[order[i]];
      if (!hits(x, anchorY)) return { x: x, y: anchorY };
    }
    // every lane is blocked: fall back to the sides, then give up on the anchor
    const sides = [[cx - w * 0.18, cy - 40], [cx + w * 0.18, cy - 40], [cx, cy + 56]];
    for (let i = 0; i < sides.length; i++){
      if (!hits(sides[i][0], sides[i][1])) return { x: sides[i][0], y: sides[i][1] };
    }
    return { x: cx, y: anchorY };
  }

  let cutLaneI = 0;
  /* round 13 (H2 proof): push k numbers through the REAL queue and let the REAL pump
     release them, so one png can show four queued "+N" in four lanes. Console-only;
     nothing in the game calls it. */
  function queueN(k){
    const n = [88, 132, 24, 205, 61, 97];
    const c = Math.max(1, Math.min(6, k || 4));
    for (let i = 0; i < c; i++) queueCut(n[i % n.length], i === 3, i % 2 === 0);
    return cutQueue.length;
  }
  /** queue one cut number. `n` is the clump count, `golden` the golden ears. */
  function queueCut(n, golden, big){
    const text = '+' + n + (golden ? ' golden!' : '');
    if (cutQueue.length >= CUT_Q_MAX) cutQueue.shift();
    cutQueue.push({ text: text, n: n | 0, big: !!big });
  }
  /** release at most one queued number per CUT_Q_GAP seconds (called from update) */
  function pumpCuts(dt){
    if (!cutQueue.length) return;
    cutQAcc -= dt;
    if (cutQAcc > 0) return;
    cutQAcc = CUT_Q_GAP;
    const it = cutQueue.shift();
    // 34 px at n=25 up to 40 px at n=120 - the brief's band, and never a banner
    const size = it.big ? Math.round(clamp(34 + (it.n || 0) * 0.05, 34, 40)) : 34;
    it.size = size;
    const lane = CUT_LANES[cutLaneI % CUT_LANES.length];
    cutLaneI++;
    const p = cutSpot(size, CUT_LANES.indexOf(lane));
    const f = float(it.text, it.big ? 'cut big' : 'cut', p.x, p.y, 1000);
    if (f) cutLiveT = 1.0;      // ROUND 16 (T1.1): the gate farmer reads
    if (f){
      f.style.fontSize = size + 'px';
      // the rise is 0.8 m through the live camera, handed to the keyframes
      f.style.setProperty('--rise', risePx().toFixed(1) + 'px');
    }
  }

  /* ----------------------------------------------------------- goods */
  function syncGoods(items){
    const keys = Object.keys(items || {}).filter(k => items[k] > 0);
    for (const [k, node] of goodsEls){
      if (!keys.includes(k)){ node.remove(); goodsEls.delete(k); }
    }
    for (const k of keys){
      let node = goodsEls.get(k);
      if (!node){
        node = el('div', 'good');
        const cv = iconCanvas(goodIcon(k), 18);
        node.appendChild(cv);
        const n = el('span', 'num');
        node.appendChild(n);
        node.title = goodName(k);
        goods.appendChild(node);
        goodsEls.set(k, node);
        node._n = n;
      }
      const txt = String(items[k]);
      if (node._n.textContent !== txt) node._n.textContent = txt;
    }
  }

  /* -------------------------------------------------------- the goal */
  function nextGoal(){
    const s = S();
    const shop = D.data?.SHOP || [];
    const owns = s.owns || {}, open = s.fieldsOpen || {}, ups = s.upgrades || {};
    let best = null;
    for (const it of shop){
      if (!it || it.id == null) continue;
      const isField = it.kind === 'field' || it.id.indexOf('field:') === 0;
      const fid = isField ? it.id.slice(6) : null;
      if (isField ? open[fid] : (owns[it.id] || ups[it.id] > 0)) continue;
      const req = it.requires;
      if (req){
        const list = Array.isArray(req) ? req : [req];
        let ok = true;
        for (const r of list){
          if (typeof r !== 'string') continue;
          if (!(owns[r] || ups[r] > 0 || open[r])) ok = false;
        }
        if (!ok) continue;
      }
      if (it.id === 'crown' && (s.money || 0) < (it.price || 0) * 0.35) continue;   // not "next" yet
      if (!best || (it.price || 0) < (best.price || 0)) best = it;
    }
    return best;
  }

  function syncGoal(){
    const s = S();
    const g = nextGoal();
    if (!g){
      goalChip.classList.add('hidden');
      lastGoalKey = '';
      const p = s.skillPoints || 0;
      if (p > 0){
        soloTip.classList.remove('hidden');
        badge.classList.add('hidden');
        if (soloNum.textContent !== String(p)) soloNum.textContent = String(p);
      } else { soloTip.classList.add('hidden'); badge.classList.add('hidden'); }
      return;
    }
    goalChip.classList.remove('hidden');
    soloTip.classList.add('hidden');
    const key = g.id + ':' + Math.floor((s.money || 0) / 25);
    if (key === lastGoalKey) return;
    lastGoalKey = key;
    goalName.textContent = g.name || g.id;
    const price = g.price || 0;
    const need = price - (s.money || 0);
    goalNeed.textContent = need > 0 ? money(need) + ' to go' : 'ready - ' + money(price);
  }

  function syncBadge(){
    const p = S().skillPoints || 0;
    // the little gold circle only rides on the goal chip; with no chip the pill takes over
    const solo = !soloTip.classList.contains('hidden');
    if (p > 0 && !solo){
      badge.classList.remove('hidden');
      if (badge.textContent !== String(p)) badge.textContent = String(p);
    } else badge.classList.add('hidden');
  }

  /* --------------------------------------------------------- machine */
  const fmt = grp;

  // core's buy() does not push `gives.cutter` / `gives.trailerCap` / `gives.tank` onto the
  // machine it already made, so the card takes the better of the two numbers (asked for).
  // Each upgrade belongs to one machine only, so the caps are chosen per kind.
  function capOf(m, key, ownedId, fallback, base){
    const a = (m && m[key]) || 0;
    const b = S().owns?.[ownedId] ? fallback : 0;
    return Math.max(a, b, base || 0, 1);
  }
  // the combine calls it a header, the tractor a cutter (DESIGN 21.3)
  function cutterWidth(kind, m){
    if (kind === 'combine'){
      if (m && typeof m.header === 'number' && m.header > 0) return m.header;
      if (m && typeof m.cutter === 'number' && m.cutter > 0) return m.cutter;
      return S().owns?.header2 ? 9 : 6;
    }
    if (m && typeof m.cutter === 'number' && m.cutter > 0) return m.cutter;
    return S().owns?.widecutter ? 5 : 3;
  }

  const MODE_WORD = {
    idle: 'idle', parked: 'parked', driving: 'driving', cut: 'cutting',
    cutting: 'cutting', unloading: 'unloading', full: 'trailer full',
  };

  function syncMachine(){
    const s = S();
    const kind = s.player?.inVehicle;
    if (!kind){
      if (!machineCard.classList.contains('hidden')){
        machineCard.classList.add('hidden');
        lastTank = -1; lastTrailer = -1; lastSpeed = -1; lastCut = -1; lastFull = -1;
        lastWork = '';
      }
      return;
    }
    machineCard.classList.remove('hidden');
    const m = s.machines?.[kind];
    const isCombo = kind === 'combine';
    const name = isCombo ? 'Combine' : 'Tractor';
    if (machineKind.textContent !== name) machineKind.textContent = name;
    // round 4 brief 1 (b67a): the combine has NO towed trailer - m.trailer stays 0 - so the
    // trailer row is hidden for it and the card speaks in tank terms; the tractor keeps the
    // trailer row and its hopper is relabelled, because that is where its grain lives.
    if (machineCard.dataset.kind !== kind){
      machineCard.dataset.kind = kind;
      machineCard.classList.toggle('is-combine', isCombo);
      machineCard.classList.toggle('is-tractor', !isCombo);
      trailerRow.classList.toggle('hidden', isCombo);
      tankLabel.textContent = isCombo ? 'Tank' : 'Hopper';
      trailerLabel.textContent = 'Trailer';
      tankFull.textContent = isCombo
        ? 'Tank full - park by the barn or the trailer and press E'
        : 'Trailer full - park by the farm trailer and press E to sell';
    }

    const tank = (m && m.tank) || 0;
    const tcap = isCombo ? capOf(m, 'tankCap', 'tank2', 30000, 18000)
                         : Math.max((m && m.tankCap) || 0, 6000, 1);
    const tr = (m && m.trailer) || 0;
    const trcap = capOf(m, 'trailerCap', 'bigtrailer', 12000, 6000);
    if (tank !== lastTank){
      lastTank = tank;
      tankFill.style.width = clamp(tank / tcap * 100, 0, 100).toFixed(1) + '%';
      tankNum.textContent = fmt(tank) + ' / ' + fmt(tcap);
      tankFill.parentElement.classList.toggle('full', tank >= tcap * 0.999);
    }
    // the full state (DESIGN 21.3, round 4 brief 1): for the combine it is the TANK, for the
    // tractor it is the towed TRAILER - the one thing the player must be told either way.
    const full = ((isCombo ? tank : tr) >= (isCombo ? tcap : trcap) * 0.995 &&
                  (isCombo ? tcap : trcap) > 0) ? 1 : 0;
    if (full !== lastFull){
      lastFull = full;
      tankFull.classList.toggle('hidden', !full);
      machineCard.classList.toggle('tankfull', !!full);
    }
    if (tr !== lastTrailer){
      lastTrailer = tr;
      trailerFill.style.width = clamp(tr / trcap * 100, 0, 100).toFixed(1) + '%';
      trailerNum.textContent = fmt(tr) + ' / ' + fmt(trcap);
      trailerFill.parentElement.classList.toggle('full', tr >= trcap * 0.999);
    }
    const spd = Math.abs((m && m.speed != null ? m.speed : (s.player?.speed || 0)) * 3.6);
    if (Math.abs(spd - lastSpeed) > 0.4){
      lastSpeed = spd;
      speedEl.textContent = spd.toFixed(0) + ' km/h';
    }
    const cw = cutterWidth(kind, m);
    if (cw !== lastCut){
      lastCut = cw;
      cutEl.textContent = (isCombo ? 'Header ' : 'Cutter ') + cw + ' m';
    }

    // farmer's mode wins when he sets one; 'idle' while moving is just the default
    // value, so the speed tells the truth instead
    let mode = (m && m.mode) || 'idle';
    if (mode === 'idle' && spd > 0.3) mode = 'driving';
    const word = MODE_WORD[mode] || mode;
    if (modeEl.textContent !== word) modeEl.textContent = word;

    // the straw chute and the unloading arm (combine only). farmer sets
    // S.machines.combine.mode = 'unloading' while the arm pours; the chute runs
    // whenever the header is cutting, which is mode 'cut' or any forward speed.
    const unloading = mode === 'unloading' || (m && m.unloading === true);
    const cutting = (mode === 'cut' || mode === 'cutting') || (spd > 0.6 && !unloading);
    const wk = (isCombo ? (cutting ? 'c' : '') + (unloading ? 'a' : '') : '') || '-';
    if (wk !== lastWork){
      lastWork = wk;
      mWork.classList.toggle('hidden', !isCombo || wk === '-' || wk === '');
      chutePill.classList.toggle('on', isCombo && cutting && !unloading);
      armPill.classList.toggle('on', isCombo && unloading);
    }
  }

  /* ------------------------------------------- the sale (round 5, P0-1 / b74)
     `econ:sale` is the one event that says a load went into the trailer. It starts
     four things at once: the golden pour on the overlay canvas, the rolling money
     count with a coin tick per step, the fly-up over the money card, and the flash
     on the sack bar as it empties. The first sale of the day also raises a toast
     and a milestone. Nothing here invents state: the amount comes from the event
     and the trailer fill from `S.machines` / the sack, both of which core owns. */
  let countFrom = 0, countTo = 0, countT = -1, countDur = 1, tickAcc = 0, saleDay = 0;
  let sackFlashT = 0, saleLineT = 0;
  // Round 8 (b126): the sale is a SEQUENCE, not a simultaneous burst. t = 0 the pour
  // starts and the units line appears; t = 0..1.6 the money rolls; t = 0.9 the first
  // sale of the day raises its toast and the milestone banner, by which time the pour
  // is mid-air and the number is still climbing. Nothing overlaps the miller chip:
  // the banner column is top-centre and the chip is top-right (avoidRects proves it).
  let saleHookT = -1, saleHookArgs = null;

  function sackFlash(){
    sack.classList.remove('flash');
    void sack.offsetWidth;                 // restart the CSS animation
    sack.classList.add('flash');
    sackFlashT = 0.6;
  }

  function startSale(total, grain, units){
    // the pour is sized by the COUNT of plants, not by the money (round 7: core added
    // breakdown.units in round 6; breakdown.grain is still the money half)
    const n = units > 0 ? units : grain;
    pour.sale(n);
    sackFlash();
    saleLine.textContent = n > 0 ? grp(n) + ' grain into the trailer'
                                 : 'The grain is in the trailer';
    saleLine.classList.add('on');
    saleLineT = 2.6;
    // the rolling count: from where the number is now to where it is going
    countFrom = dispMoney;
    countTo = S().money || 0;
    countT = 0;
    countDur = clamp(0.55 + Math.abs(countTo - countFrom) / 5200, 0.6, 1.6);
    tickAcc = 0;
    moneyCard.classList.add('counting');
    // the fly-up
    floatAtMoney('+' + money(total), false, true);
    // the first sale of the day: a toast and a milestone - 0.9 s later, so the pour
    // and the rolling number are read first (round 8, b126)
    const day = S().day || 1;
    if (day !== saleDay){
      saleDay = day;
      saleHookT = 0.9;
      saleHookArgs = [total, day, S().stats?.sales || 0];
    }
  }

  /* ------------------------------------------------- weather on the glass (b100)
     Round 6: the HUD used to ignore the weather completely - the same warm glass on a
     grey frame while the rain fell past it. Now:
       * `storm`  -> the layer carries `.storm`: the panels dim and turn cool, and a
         faint rain-streak film runs across the glass itself (ui.css);
       * round 11 (A11): the warm gold accent follows CORE's bow state (`S.weather.bow` /
         the `weather:set` payload), not an inference. The old 6 s "a shower just ended"
         window is gone - it is what put RAINBOW on the chip over a storm. */
  let lastKind = '';
  function syncWeatherSkin(kind){
    const k = kind || 'clear';
    if (k === lastKind) return;
    lastKind = k;
    layer.classList.toggle('storm', k === 'storm');
    // round 9 (b146): the screens are siblings of the layer, so the storm skin goes on
    // the #ui root as well - the shop, the tree and the journal dim with the rest of
    // the glass instead of staying bright in a storm (ui.css 21b).
    layer.parentElement?.classList.toggle('storm', k === 'storm');
  }

  /* ---------------------------------------------------------- update */
  function update(dt){
    const s = S();
    if (!s) return;
    if (cutLiveT > 0) cutLiveT -= dt;      // ROUND 16 (T1.1)
    syncWeatherSkin(s.weather?.kind);
    // the one warm accent while core's bow is up: clear weather and bow > 0, read live
    // every frame so it fades with the bow instead of latching (round 11, A11)
    layer.classList.toggle('rainbow', bowUp(s));

    // money counts up smoothly - and deliberately slower while a sale rolls it
    const target = s.money || 0;
    if (countT >= 0){
      countT += dt;
      const k = clamp(countT / countDur, 0, 1);
      const e = 1 - Math.pow(1 - k, 3);                 // ease-out cubic
      dispMoney = countFrom + (countTo - countFrom) * e;
      // a coin tick per step: core owns the sound, hud owns the number
      tickAcc += dt;
      if (k < 1 && tickAcc > 0.11){
        tickAcc = 0;
        // core owns the mix: `gain` sits the tick under the bed (asked for in round 5,
        // answered this round - the field is ignored until then, so it is safe both ways)
        D.emit('sfx', { name: 'coin', gain: 0.55 });
      }
      if (k >= 1){
        countT = -1; dispMoney = target;
        moneyCard.classList.remove('counting');
      }
    } else if (Math.abs(target - dispMoney) < 0.6) dispMoney = target;
    else dispMoney += (target - dispMoney) * clamp(dt * 6, 0, 1);
    const ms = money(dispMoney);
    if (ms !== lastMoneyStr){ lastMoneyStr = ms; amtText.textContent = ms.replace(/^-\$/, '-').replace('$', ''); }

    if (sackFlashT > 0){
      sackFlashT -= dt;
      if (sackFlashT <= 0) sack.classList.remove('flash');
    }
    if (saleLineT > 0){
      saleLineT -= dt;
      if (saleLineT <= 0) saleLine.classList.remove('on');
    }
    pour.update(dt);
    // the first-sale toast / milestone, 0.9 s after the pour started (round 8, b126)
    if (saleHookT > 0){
      saleHookT -= dt;
      if (saleHookT <= 0 && saleHookArgs && typeof hooks.onSale === 'function'){
        const a = saleHookArgs; saleHookArgs = null;
        try { hooks.onSale(a[0], a[1], a[2]); } catch (e){ /* never break the hud */ }
      }
    }

    // sack
    const sackS = s.sack || { grain: 0, cap: 200, items: {} };
    const grain = sackS.grain || 0, cap = sackS.cap || 200;
    sackFill.style.width = clamp(grain / Math.max(1, cap) * 100, 0, 100).toFixed(1) + '%';
    const capStr = Math.round(grain) + ' / ' + Math.round(cap);
    if (sackCap.textContent !== capStr) sackCap.textContent = capStr;
    sack.classList.toggle('full', grain >= cap && cap > 0);
    syncGoods(sackS.items);

    // field (5 Hz - fieldAt walks a spatial hash)
    fieldAcc += dt;
    if (fieldAcc > 0.2){
      fieldAcc = 0;
      const p = s.player?.pos;
      let f = p && D.crops?.fieldAt ? D.crops.fieldAt(p.x, p.z) : null;
      let near = 0;
      if (!f && p){
        // not standing in a field: name the nearest one so the corner is never empty
        let best = null;
        for (const fd of (D.crops?.fields || []).length ? D.crops.fields : FIELDS){
          const def = fd.def || fd;
          const cx = clamp(p.x, def.x0, def.x1), cz = clamp(p.z, def.z0, def.z1);
          const d = Math.hypot(p.x - cx, p.z - cz);
          if (!best || d < best.d) best = { def, d };
        }
        if (best){ f = best.def; near = best.d; }
      }
      if (fieldCard.style.display === 'none') fieldCard.style.display = '';
      if (f){
        const name = f.name || f.def?.name || titleCase(f.id || 'Field');
        if (name !== lastField){ lastField = name; fieldName.textContent = name; }
        const id = f.id || '';
        const inside = near <= 1;
        // round 7: crops' f.total now counts the VOLUNTEERS outside the fence, so the
        // honest "harvested" fraction is the cut plants over the PLANTED rows
        // (f.planted_n). fieldPct() is the fallback for a record that has neither.
        const rec0 = inside ? findField(id) : null;
        const tot0 = rec0 ? (rec0.planted_n || rec0.total || 0) : 0;
        const pct = inside
          ? (tot0 > 0 ? clamp((rec0.cutCount | 0) / tot0, 0, 1)
                      : ((D.crops?.fieldPct ? D.crops.fieldPct(id) : 0) || 0))
          : 0;
        // the crop's colour and icon: painted only when the crop changes
        const cropName = (f.crop || f.def?.crop || '').toLowerCase();
        paintCrop(cropName, cropPal(cropName));
        // inside the field: the % harvested and the bar. Outside: the distance only, and the
        // bar steps aside (round 4 brief 5) so the corner never claims a harvest it cannot see.
        fieldCard.classList.toggle('away', !inside);
        // b125: under one percent a rounded number never moves - cutting 13 clumps out of
        // 4 712 still printed "0% harvested". So below one percent the chip counts instead
        // ("13 / 4 712 cut", against the PLANTED rows - crops' f.planted_n, not the
        // volunteers outside the fence), and the bar keeps a sliver so the cut is visible
        // before the number is. From one percent up it is the percentage again, with one
        // decimal while it is small.
        const cutN = rec0 ? (rec0.cutCount | 0) : 0;
        const totN = tot0;
        const pctv = clamp(pct * 100, 0, 100);
        fieldFill.style.width = (inside ? Math.max(pctv, cutN > 0 ? 1.2 : 0) : 0).toFixed(1) + '%';
        const ps = !inside ? Math.round(near) + ' m away'
          : pctv < 1 ? (cutN > 0 ? grp(cutN) + ' / ' + grp(totN) + ' cut' : 'nothing cut yet')
          : (pctv < 10 ? pctv.toFixed(1) : String(Math.round(pctv))) + '% harvested';
        if (ps !== lastPctStr){
          lastPctStr = ps;
          fieldPct.textContent = ps;
          fieldPct.classList.toggle('dim', !inside);
          fieldPct.classList.toggle('gold', inside);
        }
        fieldPct.title = totN ? grp(totN) + ' planted rows in this field' : '';
      } else {
        fieldCard.style.display = 'none';
      }
    }

    // clock (4 Hz)
    const t = s.t || 0;
    const ph = s.phase || phaseOf(t);
    const cs2 = 'Day ' + (s.day || 1) + ' - ' + clockOf(t);
    if (cs2 !== lastClock){ lastClock = cs2; clockText.textContent = cs2; }
    syncClockSub(s, ph);
    const sky = skyLine(s, ph);
    if (sky.text !== lastPhase){
      lastPhase = sky.text;
      phaseText.textContent = sky.text;
      const cls = 'phase' + (sky.cls ? ' ' + sky.cls : '');
      if (phaseText.className !== cls) phaseText.className = cls;
    }
    drawWeather(s.weather?.kind || 'clear', ph === 'night' || ph === 'dawn', sky.icon || null);

    // fps
    if (s.showFps){
      fpsEl.classList.remove('hidden');
      const fs2 = Math.round(s.fps || 0) + ' fps';
      if (fs2 !== lastFpsStr){ lastFpsStr = fs2; fpsEl.textContent = fs2; }
    } else fpsEl.classList.add('hidden');

    syncMachine();

    goalAcc += dt;
    if (goalAcc > 0.5){ goalAcc = 0; syncGoal(); syncBadge(); orderChip.sync(); }

    // the queued cut numbers, one every 0.16 s (round 12, W12a)
    pumpCuts(dt);
    mini.update(dt);
  }

  /* ------------------------------------------------------- bus wiring */
  function wire(){
    D.on('econ:money', e => {
      if (!e) return;
      // the next-goal chip must react the moment the money moves (round 2 brief 5)
      lastGoalKey = '';
      syncGoal();
      const d = e.delta || 0;
      if (Math.abs(d) < 1) return;
      // a sale floats its own, bigger fly-up from startSale(); this is every other move
      if (e.reason === 'sale') return;
      floatAtMoney((d > 0 ? '+' : '-') + money(Math.abs(d)), d < 0);
    });
    // PROMPT 2.3: the sale moment (round 5, P0-1 / b74)
    D.on('econ:sale', e => {
      if (!e) return;
      const total = Math.max(0, Math.round(e.total || 0));
      if (!(total > 0)) return;
      const grain = (e.breakdown && e.breakdown.grain) || 0;
      const units = (e.breakdown && e.breakdown.units) || 0;
      startSale(total, grain || 120, units);
    });
    let firstCut = true;
    D.on('crop:cut', e => {
      if (!e || !e.count) return;
      const n = e.count | 0;
      // P1-4: a swing that hits nothing is silent; 10 and up is a number.
      // Round 12 (W12a): the number is QUEUED, not throttled - several events in
      // one frame are released one at a time instead of all but one being dropped.
      if (n < 10) return;
      // b113: the FIRST swing of the session gets the big treatment whatever it hit, so
      // the core loop announces itself with weight instead of a polite +14.
      const big = n >= 25 || firstCut;
      firstCut = false;
      queueCut(n, e.golden, big);
      if (big) sackFlash();
    });
    D.on('sack:full', () => { sack.classList.add('full'); });
    // farmer emits machine:tank {kind, fill, cap} while he drives; the card also reads
    // S.machines[kind] every frame, so this only has to invalidate the cache
    D.on('machine:tank', () => { lastTank = -1; lastTrailer = -1; });
    D.on('machine:enter', e => {
      lastTank = -1; lastTrailer = -1; lastSpeed = -1; lastCut = -1;
      if (e && e.kind) machineKind.textContent = e.kind === 'combine' ? 'Combine' : 'Tractor';
      machineCard.classList.remove('hidden');
    });
    D.on('machine:exit', () => { machineCard.classList.add('hidden'); lastTank = -1; lastTrailer = -1; });
    D.on('weather:set', e => {
      // round 11 (A11): latch the payload's bow so the chip can read it even in the
      // frames before `S.weather.bow` itself is written; a payload without one clears
      // the latch, so a stale bow can never outlive the shower that raised it
      if (e && typeof e.bow === 'number' && isFinite(e.bow)) bowLatch = e.bow;
      else if (e) bowLatch = -1;
      lastWeather = '';
      drawWeather((e && e.kind) || 'clear', (S().phase || '') === 'night');
    });
    D.on('time:tick', () => { lastClock = ''; });
    D.on('item:bought', () => { lastGoalKey = ''; syncGoal(); lastCut = -1; });
    D.on('field:bought', () => { fieldAcc = 1; });
    // the miller chip follows the order the moment it changes (round 3)
    for (const ev of ['order:new', 'order:filled', 'order:done', 'order:failed', 'sack:change']){
      D.on(ev, () => orderChip.sync());
    }
  }

  wire();

  /* ------------------------------------------- the rectangles to avoid (round 4, b68)
     Every panel the prompt pills must not land on. Index.js adds the fishing bar and the
     tutorial pill; prompts.js resolves against the lot, plus the pills already placed. */
  let tutNode = null, toastNode = null;
  function lazyNodes(){
    // round 14 (R11b): the tutorial pill lives in the LEFT column now, so look there
    // first - the bottom-centre copy is kept as a fallback for an older layout.
    if (tutNode === null) tutNode = (tl.querySelector('.tut') || bc.querySelector('.tut')) || false;
    if (toastNode === null) toastNode = tc.querySelector('.toasts') || false;
  }
  function avoidRects(){
    lazyNodes();
    const out = [];
    const push = (node, pad) => {
      if (!node || node === false) return;
      if (node.classList.contains('hidden')) return;
      const r = node.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      const p = pad == null ? 8 : pad;
      out.push({ x0: r.left - p, y0: r.top - p, x1: r.right + p, y1: r.bottom + p });
    };
    push(machineCard, 10); push(orderChip.el, 10); push(moneyCard, 8); push(fieldCard, 8);
    push(goalChip, 8); push(soloTip, 8); push(tutNode, 8); push(toastNode, 6);
    push(clockCard, 8); push(mini.el, 6);
    /* ROUND 14 (R11a/R11d). farmer's view-model publishes its own tight pixel box
       (`DBG.toolProbe()` -> `Tools.probe()`), and the acceptance row for this round is
       "nothing overlaps the tool's box". So the box joins the obstacle list every panel
       and every pill resolves against - a pill aimed at something standing behind the
       scythe slides off the blade instead of sitting on it, and the "+N" numbers do the
       same. Null while the tool is hidden (title, third person, a machine cab), which
       is exactly when there is nothing to avoid. */
    const tb = toolBox();
    if (tb) out.push({ x0: tb.x0 - 6, y0: tb.y0 - 6, x1: tb.x1 + 6, y1: tb.y1 + 6, tool: true });
    return out;
  }

  return {
    el: layer, hosts: { tl, tr, bl, bc, tc, floats }, mini, orderChip, pour,
    badge, soloTip, goalChip, fieldCard, moneyCard, machineCard,
    avoidRects,
    update, float, floatAtMoney, nextGoal, syncGoal, sackFlash, queueN,
    /** ROUND 16 (T1.1): true while a "+N" cut float is on the frame, so farmer's
     *  view-model sprite can stay out of the same band. */
    cutFloatLive(){ return cutLiveT > 0 || cutQueue.length > 0; },
    bumpMoney(){ lastMoneyStr = ''; lastGoalKey = ''; syncGoal(); },
    setQuality(q){ layer.classList.toggle('lowq', q === 'low'); },
  };
}
