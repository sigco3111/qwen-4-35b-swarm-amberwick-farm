// AMBERWICK FARM - the whole UI (owner: hud).
//
//   Hud.init(root)            root is the <div id="ui"> core puts in index.html
//   Hud.update(dt)            every frame, after Farmer.update
//   Hud.openScreen(name)      title|pause|shop|skills|journal|howto|settings|report|win
//   Hud.closeScreen()         back to the game
//   Hud.screen                read by core: while it is 'title' core drives the cinematic camera
//   Hud.toast(title,text,kind) / Hud.setPrompt(p) / Hud.clearPrompt() / Hud.setQuality(q)
//
// Nothing here imports another module statically (see deps.js): if world, crops or life are
// missing the HUD still draws, it simply has less to show.

import { D, loadDeps, loadSettings, saveSettings } from './deps.js';
import { el, money } from './dom.js';
import { createHud } from './hud.js';
import { createScreens } from './screens.js';
import { createShop } from './shop.js';
import { createSkills } from './skills.js';
import { createJournal } from './journal.js';
import { createPrompts } from './prompts.js';
import { createToasts } from './toasts.js';
import { createTutorial } from './tutorial.js';
import { createPhoto } from './photo.js';
import { createFishing } from './fishing.js';
// ROUND 17 (T1a): drag-to-scroll and the up/down keys for the shop, the skill tree and the journal
import { initScroll, scrollInfo, syncScroll } from './scroll.js';

const TIME_KEYS = { Digit1: 0.24, Digit2: 0.50, Digit3: 0.635, Digit4: 0.76, Digit5: 0.92 };

export const Hud = {
  screen: null,
  ready: false,
};

// ROUND 17 (T1a): the overlay-scroll probe, published for `DBG.scroll()` in core/main.js
Hud.scrollInfo = scrollInfo;

let ui = null, layer = null, hud = null, screens = null, shop = null, skills = null, journal = null;
let toasts = null, prompts = null, tutorial = null, photo = null, fishing = null;
let backTo = null, elapsed = 0, wired = false, lastQuality = null;
const dayGoals = [];               // goal titles reached since the last sleep (for the report)
const dayMs = [];                  // ...and the milestone titles, for the report's milestone line
const lastKey = Object.create(null);

/* ------------------------------------------------------------- screens */
function openScreen(name, data){
  if (!ui) return;
  Hud.screen = name;
  screens.show(name, data);
  // a screen takes the whole screen: the HUD steps out of the way
  ui.classList.toggle('hud-hidden', !!name);
  const blocking = name && name !== 'title' && name !== 'loading';
  if (blocking){
    D.S.paused = true;
    D.emit('game:pause', { paused: true });
    try { D.input?.unlock?.(); } catch (e){}
  }
  if (name === 'shop') shop.refresh();
  if (name === 'skills') skills.show();
  if (name === 'journal') journal.show();
  // ROUND 17 (T1a): the content of a screen is only final once it is built, so the drawn scroll
  // rail is synced here as well as on every scroll and every resize (hud/scroll.js)
  try { syncScroll(); } catch (e){ /* the rail is decoration: never let it break a screen */ }
  if (name === 'pause'){ const p = screens.get('pause'); if (p && p.sync) p.sync(); }
  if (name === 'title') screens.get('title').setSave(hasSave());
}

function closeScreen(){
  if (!ui) return;
  const was = Hud.screen;
  Hud.screen = null;
  screens.hide();
  backTo = null;
  // photo mode owns the screen while it is on: closing a screen must not bring the HUD back
  ui.classList.toggle('hud-hidden', !!photo?.on);
  if (was === 'loading' && !D.S.started) return;      // still booting, keep the state as it is
  if (D.S.started && !D.S.photo){
    D.S.paused = false;
    D.emit('game:pause', { paused: false });
  }
  if (D.S.started) tutorial?.start();
}

function hasSave(){
  try { return D.state?.hasSave?.() === true; } catch (e){ return false; }
}

/**
 * The win screen's numbers (round 4, b67b). `game:won { stats }` carries core's rich
 * State.stats() object; S.stats alone has no machines / fields / level. Whichever event
 * arrives first, the card reads the rich one.
 */
function winStats(payload){
  const p = payload && payload.stats;
  if (p && (p.machines != null || p.fields != null || p.cut != null && p.day != null)) return p;
  try {
    if (typeof D.state?.stats === 'function') return D.state.stats() || p || D.S.stats || {};
  } catch (e){ /* fall through */ }
  return p || D.S.stats || {};
}

const cb = {
  newGame(){
    D.state?.newGame?.(false);
    tutorial?.reset();
    closeScreen();
  },
  continueGame(){
    const ok = D.state?.load?.();
    if (ok === false){ toasts?.bad('No save yet', 'Start a new farm instead.'); return; }
    closeScreen();
  },
  resume(){ closeScreen(); },
  quit(){
    // core owns the transition now (State.toTitle: save, started = false, paused = true).
    // Until it exists hud falls back to writing the two flags itself.
    if (typeof D.state?.toTitle === 'function'){
      D.state.toTitle();
    } else {
      D.state?.save?.();
      D.S.started = false;
      D.S.paused = true;
    }
    openScreen('title');
    D.emit('game:pause', { paused: true });
  },
  show(name, from){ backTo = from || null; openScreen(name); },
  back(){ if (backTo) openScreen(backTo); else closeScreen(); },
  // the pause menu's time-of-day switcher (round 7, PROMPT 8): the same five hours the
  // Digit1-5 keys set, through the one door that owns the write.
  time(t){
    D.emit('time:set', { t });
    D.S.t = t;
    toasts?.push('Time', timeName(t), '', 1.8);
    const p = screens.get('pause');
    if (p && p.classList.contains('on') && p.sync) p.sync();
  },
  quality(q){
    D.S.quality = q;
    Hud.setQuality(q);
    D.state?.setQuality?.(q);
    saveSettings();
    if (screens.get('settings').classList.contains('on')) screens.get('settings').sync();
  },
};

/* -------------------------------------------------------------- build */
function build(root){
  ui = root;
  if (!ui.id) ui.id = 'ui';
  ui.appendChild(el('div', 'vignette'));
  layer = el('div', 'hud-layer');
  ui.appendChild(layer);

  hud = createHud(layer, {
    // round 5 (P0-1): the first sale of the day raises a toast and a milestone.
    // `toasts` is still null here - the hook runs long after build(), so the late
    // binding is safe.
    onSale(total, day, sales){
      if (!toasts) return;
      toasts.push('Sold ' + money(total), 'Day ' + day + ' - the trailer takes it.', 'good', 3.2);
      // core emits its own `ms_firstsale` milestone a moment earlier; the queue's
      // `seen` set drops the repeat because the id matches.
      if (sales <= 1) toasts.milestone('ms_firstsale', 'First Sale', 'The trailer is empty and your purse is not.');
    },
  });
  toasts = createToasts(hud.hosts.tc);
  // the fishing bar lives under the crosshair and tells the prompt stack where it is
  fishing = createFishing(layer, { blocked: () => !!Hud.screen || !!photo?.on });
  // prompt pills stop the moment a screen (or photo mode) is up
  prompts = createPrompts(layer, {
    blocked: () => !!Hud.screen || !!photo?.on,
    // round 4 (b68): the pills stay off EVERY live panel - the machine card, the miller chip,
    // the money and field cards, the goal chip, a banner - plus the fishing bar and the
    // tutorial pill. prompts.js resolves against this list and against the pills it places.
    avoid: () => {
      const list = hud.avoidRects();
      const fr = fishing.shown ? fishing.rect() : null;
      if (fr) list.push(fr);
      const t = tutorial && tutorial.active ? tutorial.el : null;
      if (t && !t.classList.contains('hidden')){
        const r = t.getBoundingClientRect();
        if (r.width > 2 && r.height > 2){
          list.push({ x0: r.left - 8, y0: r.top - 8, x1: r.right + 8, y1: r.bottom + 8 });
        }
      }
      return list;
    },
  });

  screens = createScreens(ui, cb);
  shop = createShop(ui, { close: () => closeScreen() });
  skills = createSkills(ui, { close: () => closeScreen() });
  journal = createJournal(ui, { close: () => closeScreen() });

  /* ROUND 14 (R11b). The tutorial pill used to sit in the bottom-centre column, and its
     right end (x 875 at 1280) fell inside farmer's view-model bounding box (x0 719 at
     rest, 685 mid-swing) - the acceptance row for this round is "nothing overlaps the
     tool's box", and a centred bottom pill can never clear a right-hand tool at any
     width. It moves to the LEFT column under the field card: clear of the tool at every
     swing phase, clear of the crosshair, and inside `.corner.tl`, which the banner
     column's fit() already measures, so a banner can never land on it either. */
  tutorial = createTutorial(hud.hosts.tl);

  photo = createPhoto(ui, ui);

  // the skill-point badge and its pill open the tree
  const openSkills = () => { if (D.S.started && Hud.screen !== 'skills') openScreen('skills'); };
  hud.badge.addEventListener('click', openSkills);
  hud.soloTip.addEventListener('click', openSkills);

  Hud.hud = hud; Hud.screens = screens; Hud.shop = shop; Hud.skills = skills;
  Hud.journal = journal; Hud.toasts = toasts; Hud.prompts = prompts;
  Hud.tutorial = tutorial; Hud.photo = photo;
  // ROUND 17 (T1a): the second way into every overlay - drag, and the arrow / page keys
  initScroll(ui);

  openScreen('loading');
}

/* ---------------------------------------------------------- bus wiring */
function wire(){
  if (wired) return;
  wired = true;

  D.on('game:start', () => {
    if (Hud.screen === 'loading' || Hud.screen === 'title') closeScreen();
    screens.get('loading').setProgress(1);
    tutorial?.start();
  });

  // a fresh farm: clear the screen of anything the old one left behind
  D.on('game:new', () => {
    toasts?.clearAll();
    prompts?.clear();
    hud?.bumpMoney?.();
    tutorial?.reset();
  });
  D.on('game:loaded', () => {
    if (Hud.screen === 'loading' || Hud.screen === 'title') closeScreen();
  });
  // core's State.toTitle() emits this: the farm is saved and the title is up again
  D.on('game:title', () => {
    toasts?.clearAll();
    prompts?.clear();
    tutorial?.reset();
  });

  D.on('milestone', e => {
    if (!e) return;
    toasts.milestone(e.id || e.title, e.title || 'Milestone', e.text || '');
    // round 8 (P2): the morning report names the milestones the day raised
    dayMs.push(e.title || e.id);
  });
  D.on('goal:done', e => {
    if (!e) return;
    dayGoals.push(e.title || e.id);
    toasts.goal(e.id || e.title, 'Goal complete',
      (e.title || e.id) + (e.reward ? '  -  ' + money(e.reward) : ''));
  });
  D.on('level:up', e => {
    if (!e) return;
    toasts.level(e.level, e.points ? '+' + e.points + ' skill point - press Tab' : 'Press Tab to spend it');
    skills.refresh();
  });
  // b100 (round 6): ONE miller surface. The order lives in the chip under the clock and
  // nowhere else while it is open - the top-centre banner used to say the same words at
  // the same time as the chip. The banner is now reserved for the two moments that are
  // news: the order being accepted (filled / done) and it being missed.
  D.on('order:new', e => { hud?.orderChip?.pulse(); });
  D.on('order:filled', e => toasts.orderFilled(e?.order || e));
  D.on('order:done', e => toasts.orderFilled(e?.order || e));
  D.on('order:failed', e => toasts.orderFailed(e?.order || e));
  D.on('toast', e => { if (e) toasts.push(e.title || '', e.text || '', e.kind || '', 3.6); });
  // the crown: core sets S.won and emits game:won { stats } (round 3, DESIGN 21.4).
  // Round 4 (b67b): DBG.win() emits item:bought BEFORE game:won, and core's own listener on
  // item:bought calls State.win() - so the raw S.stats payload used to land last and the card
  // showed "Machines 0". Both handlers now resolve the RICH object from State.stats().
  D.on('game:won', e => { openScreen('win', { stats: winStats(e) }); });
  D.on('item:bought', e => {
    if (e && e.id === 'crown') openScreen('win', { stats: winStats(null) });
  });
  D.on('time:slept', e => {
    // core's report shape is { day, earned, cut, money, filled, failed }; the goals reached
    // since the last sleep are hud's own list
    openScreen('report', {
      day: (e && e.day) || D.S.day || 1,
      report: (e && e.report) || D.S.time?.dayReport || null,
      goals: dayGoals.slice(),
      ms: dayMs.slice(),
    });
    dayGoals.length = 0;
    dayMs.length = 0;
  });
  /* ROUND 15 (P10). The owner's clock makes the day end on its own every 17 minutes, so the
     morning report can no longer depend on the player finding the bed. `newDay()` emits
     `time:wrap { day }` and nothing else, so today the report still only fires on sleep - and
     that is deliberate: hud will not invent a day's earnings, because `S.time.dayEarned` is
     reset by `sleep()` and NOT by the wrap, so a report built here would add the new day's
     money to the old day's. The moment core attaches the report to the wrap payload (asked in
     API.md) this listener opens it with no further change from me. */
  D.on('time:wrap', e => {
    if (!e || !e.report) return;
    if (Hud.screen) return;                       // never yank a player out of a screen
    openScreen('report', {
      day: e.day || D.S.day || 1,
      report: e.report,
      goals: dayGoals.slice(),
      ms: dayMs.slice(),
    });
    dayGoals.length = 0;
    dayMs.length = 0;
  });
  D.on('field:bought', e => { shop.refresh(); });
  D.on('quality:set', e => { Hud.setQuality(e && e.quality); });
  D.on('prompt:show', p => prompts.set(p));
  D.on('prompt:hide', () => prompts.clear());

  // keys core forwards as key:<code>
  for (const code of ['Escape', 'Tab', 'KeyJ', 'KeyP', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5']){
    D.on('key:' + code, () => handleKey(code));
  }
}

function handleKey(code){
  const now = performance.now();
  if (lastKey[code] && now - lastKey[code] < 120) return;   // core and our own listener both fired
  lastKey[code] = now;

  // photo mode only makes sense over the live scene, never over a screen
  if (code === 'KeyP'){ if (Hud.screen === null) photo.toggle(); return; }
  if (photo.on){
    if (code === 'Escape') photo.set(false);
    // b101: G toggles the rule-of-thirds / horizon guides while the frame is up
    else if (code === 'KeyG') photo.toggleGuides();
    // round 8 (P2): H hides photo mode's own chrome - chip, note, grade strip, grade row
    else if (code === 'KeyH') photo.toggleClean();
    // round 15 (stretch): F cycles the three grade filters - plain / warm / cool / mono
    else if (code === 'KeyF'){
      const id = photo.cycleFilter();
      toasts?.push('Grade', id === 'none' ? 'No filter - the picture as core graded it.'
        : id + ' filter on the canvas (F cycles).', '', 1.6);
    }
    return;
  }
  if (code === 'Escape'){
    if (Hud.screen === 'loading') return;
    if (Hud.screen === null){
      // Esc always pauses; a live tutorial hint goes with it
      if (tutorial?.active){ tutorial.skipAll(); toasts.push('Hints off', 'Press J for the journal when you want them back.'); }
      openScreen('pause');
    } else if (Hud.screen === 'pause'){
      closeScreen();                       // Esc on the pause menu resumes
    } else if (Hud.screen !== 'title'){
      // Esc closes a screen; a screen opened from the pause menu goes back to it
      if (backTo === 'pause') cb.back(); else closeScreen();
    }
    return;
  }
  if (Hud.screen === 'loading') return;
  if (code === 'Tab'){
    if (Hud.screen === 'skills') closeScreen(); else { backTo = D.S.started ? null : 'title'; openScreen('skills'); }
    return;
  }
  if (code === 'KeyJ'){
    if (Hud.screen === 'journal') closeScreen(); else { backTo = D.S.started ? null : 'title'; openScreen('journal'); }
    return;
  }
  if (TIME_KEYS[code] != null && D.S.started){
    D.emit('time:set', { t: TIME_KEYS[code] });
    D.S.t = TIME_KEYS[code];
    toasts.push('Time', timeName(TIME_KEYS[code]), '', 1.8);
  }
}

function timeName(t){
  return t === 0.24 ? 'Dawn' : t === 0.50 ? 'Noon' : t === 0.635 ? 'Golden hour' : t === 0.76 ? 'Sunset' : 'Night';
}

// A safety net: if core ever stops forwarding key:<code>, these still work.
function ownKeys(e){
  const code = e.code;
  if (!['Escape', 'Tab', 'KeyJ', 'KeyP', 'KeyG', 'KeyH', 'KeyF', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(code)) return;
  if (e.repeat) return;
  if (code === 'Tab') e.preventDefault();     // keep the focus on the canvas
  handleKey(code);
}

/* ---------------------------------------------------------------- api */
Hud.init = function(root){
  build(root || document.getElementById('ui') || document.body);
  window.addEventListener('keydown', ownKeys, true);
  loadDeps().then(() => {
    loadSettings();
    wire();
    Hud.setQuality(D.S.quality || 'high');
    shop.refresh(); skills.refresh(); journal.refresh();
    screens.get('title').setSave(hasSave());
    screens.get('settings').sync();
    D.audio?.setVolume?.(D.S.volume);
    D.audio?.setMusic?.(D.S.musicOn);
    Hud.ready = true;
  }).catch(e => console.warn('hud: deps', e && e.message));
};

let loadP = 0.08;
Hud.update = function(dt){
  if (!ui) return;
  elapsed += dt;
  // the loading screen hands over to the title as soon as the scene is up
  if (Hud.screen === 'loading'){
    loadP = Math.min(0.92, loadP + dt * 0.55);
    screens.get('loading')?.setProgress?.(loadP);
    if (elapsed > 0.7 && !D.S.started) openScreen('title');
  }
  hud.update(dt);
  toasts.update(dt);
  fishing.update(dt);
  prompts.update(dt);
  tutorial.update(dt);
  photo.update(dt);
  screens.tick(dt);
  // core (or DBG.fly) may set S.photo without telling us, and DBG.quality does not emit:
  // watch both every frame so the screen always matches the state
  photo.sync();
  if (D.S.quality !== lastQuality){ lastQuality = D.S.quality; Hud.setQuality(lastQuality); }
};

Hud.openScreen = function(name, data){
  if (name == null) return closeScreen();
  openScreen(name, data);
};
Hud.closeScreen = closeScreen;
Hud.toast = function(title, text, kind){ toasts?.push(title, text || '', kind || '', 3.6); };
Hud.setPrompt = function(p){ prompts?.set(p); };
Hud.clearPrompt = function(){ prompts?.clear(); };
Hud.setQuality = function(q){
  if (!ui) return;
  ui.classList.toggle('lowq', q === 'low');
  hud?.setQuality?.(q);
};
Hud.setTime = function(t){ D.emit('time:set', { t }); };
/* ROUND 16 (T1.1): farmer asks this before he draws his own "+N" sprite, so the frame
   never carries two cut numbers at once. true while the hud's float is live. */
Hud.cutFloatLive = function(){ return !!(hud && hud.cutFloatLive && hud.cutFloatLive()); };
/* round 13 (F12): the skill tree's geometry probe - see skills.js. Console-only. */
Hud.skillProbe = function(){ return skills?.probe?.() || []; };
/* round 13 (F12 proof): magnify one row of the tree into a fixed box, top-left of frame. */
Hud.skillZoom = function(on){ return skills?.zoomRow?.(on !== false) || false; };
/* ROUND 14 (R11a/R11b proof): "nothing overlaps the tool's box". Reads farmer's live
   view-model pixel box (`DBG.toolProbe()`) and every rectangle hud places itself -
   the ten chips of `avoidRects()`, the prompt pills and the cut floats - and reports
   which of them touch it. `overlaps` must be empty while the tool is on screen. */
/* Every visible piece of chrome, read straight off the DOM so nothing can hide from it:
   the ten chips, the tutorial pill, the save pill, the fishing bar, the prompt pills and
   the cut floats. Each is tested against the tool's live pixel box. */
const CHROME_SEL = [
  ['field', '.field-card'], ['money', '.money-card'], ['clock', '.clock-card'],
  ['miller', '.order-chip'], ['goal', '.goal-chip'], ['badge', '.skill-badge'],
  ['machine', '.machine-card'], ['tut', '.tut'], ['save', '.savepill'],
  ['fish', '.fishbar'], ['banner', '.toasts .toast'],
];
Hud.toolClearProbe = function(){
  const px = (window.DBG && window.DBG.toolProbe) ? window.DBG.toolProbe() : null;
  const out = { tool: px ? px.px : null, chips: [], pills: [], floats: [], overlaps: [] };
  if (!out.tool) return out;
  const t = out.tool;
  const hit = (x0, y0, x1, y1) => x1 > t.x0 && x0 < t.x1 && y1 > t.y0 && y0 < t.y1;
  const add = (list, name, r) => {
    if (r.width < 2 || r.height < 2) return;
    const box = [r.left | 0, r.top | 0, r.right | 0, r.bottom | 0];
    list.push([name].concat(box));
    if (hit(r.left, r.top, r.right, r.bottom)) out.overlaps.push(name);
  };
  for (const [name, sel] of CHROME_SEL){
    for (const n of document.querySelectorAll('#ui ' + sel)) add(out.chips, name, n.getBoundingClientRect());
  }
  for (const n of document.querySelectorAll('#ui .prompts .prompt')) add(out.pills, 'pill', n.getBoundingClientRect());
  for (const n of document.querySelectorAll('#ui .floats .float')) add(out.floats, 'float', n.getBoundingClientRect());
  return out;
};
/* round 13 (H1): THE CONTRAST TABLE, measured instead of remembered.
   Every cell names a real element, reads its rendered text colour from the DOM, samples
   the LIVE scene behind that element with core's `DBG.box`, composites the glass stack
   the CSS actually declares over it (scrim -> card -> surface, alphas verbatim from
   ui.css) and returns the WCAG ratio of text over that composite. Four phases means four
   probe calls with `DBG.setTime` / `DBG.storm` in between. Console-only. */
const CONTRAST_CELLS = [
  ['money value',    '.money-card .amt',            [[20,26,36,.78]]],
  ['sack label',     '.money-card .stop .label',    [[20,26,36,.78]]],
  ['field name',     '.field-card .fname',          [[20,26,36,.78]]],
  ['field meta',     '.field-card .fmeta .tiny',    [[20,26,36,.78]]],
  ['clock',          '.clock-card .clock',          [[20,26,36,.78]]],
  ['phase word',     '.clock-card .phase',          [[20,26,36,.78]]],
  /* round 15 (P10): the owner's clock put a third line on the chip - "night in 7:23".
     It is the same cool hue as the phase word, so it joins the table with it. */
  ['clock countdown','.clock-card .csub',           [[20,26,36,.78]]],
  ['goal name',      '.goal-chip .gname',           [[20,26,36,.78]]],
  ['goal need',      '.goal-chip .gneed',           [[20,26,36,.78]]],
  ['prompt pill',    '.prompt',                     [[16,21,29,.84]]],
  ['banner',         '.toast',                      [[20,26,36,.78]]],
  ['tutorial pill',  '.tut .tt',                    [[34,43,58,.93]]],
  ['card h2',        '.card h2',                    [[6,10,17,.69],[28,36,49,.95]]],
  ['card sub',       '.card .sub',                  [[6,10,17,.69],[28,36,49,.95]]],
  ['node name',      '.node .nn',                   [[6,10,17,.69],[28,36,49,.95],[36,46,62,.81]]],
  ['node desc',      '.node .nd',                   [[6,10,17,.69],[28,36,49,.95],[36,46,62,.81]]],
  ['node state',     '.node .ns',                   [[6,10,17,.69],[28,36,49,.95],[36,46,62,.81]]],
  ['node state lock','.node.locked .ns',            [[6,10,17,.69],[28,36,49,.95],[20,26,35,.85]]],
  ['node name lock', '.node.locked .nn',            [[6,10,17,.69],[28,36,49,.95],[20,26,35,.85]]],
  ['journal name',   '.jrow .jn',                   [[6,10,17,.69],[28,36,49,.95]]],
  ['journal reward', '.jrow .jwr',                  [[6,10,17,.69],[28,36,49,.95]]],
  ['report value',   '.rep-tile .rt-v',             [[6,10,17,.69],[28,36,49,.95]]],
  /* round 15 (P10): the read-only clock row on the settings card - the value and its note.
     The note used to ride on `--muted-2` (a 0.48 alpha), which is the dimmest cool word in
     the UI; both cells are in the table now so a dim note cannot slip back in. */
  ['settings clock value', '.opt.readonly .oval',   [[6,10,17,.69],[28,36,49,.95]]],
  ['settings clock note',  '.opt.readonly .odesc',  [[6,10,17,.69],[28,36,49,.95]]],
  ['primary button', '.btn.primary',                [[240,208,137,1]]],
];
function lumOf(c){
  const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function parseRgb(s){
  const n = String(s).match(/\d+(?:\.\d+)?/g) || [];
  return [ +n[0] || 0, +n[1] || 0, +n[2] || 0 ];
}
/** `name` opens the screen the screen-cells live on (skills|journal|report|pause|null)
    for the length of the call and closes it again, so one call measures one phase. */
Hud.contrastProbe = function(name){
  const out = [];
  if (name) openScreen(name);
  for (const [id, sel, stack] of CONTRAST_CELLS){
    let e = null;
    for (const cand of document.querySelectorAll(sel)){
      const cr = cand.getBoundingClientRect();
      if (cr.width >= 2 && cr.height >= 2){ e = cand; break; }
    }
    if (!e){ out.push({ id, skip: 'off' }); continue; }
    const r = e.getBoundingClientRect();
    const box = window.DBG && window.DBG.box ? window.DBG.box(Math.round(r.left), Math.round(r.top),
      Math.max(2, Math.round(r.width)), Math.max(2, Math.round(r.height))) : null;
    if (!box){ out.push({ id, skip: 'no box' }); continue; }
    let c = [box.r, box.g, box.b];
    for (const [rr, gg, bb, a] of stack) c = [rr * a + c[0] * (1 - a), gg * a + c[1] * (1 - a), bb * a + c[2] * (1 - a)];
    const t = parseRgb(getComputedStyle(e).color);
    const l1 = lumOf(t), l2 = lumOf(c);
    const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    out.push({ id, ratio: +((hi + 0.05) / (lo + 0.05)).toFixed(2), text: t.join(','), bg: c.map(x => Math.round(x)).join(',') });
  }
  if (name) closeScreen();
  return out;
};

/* round 13 (F12 proof): the 1920x1080 case without a 1920 window. shot.mjs pins the
   viewport at 1280x720 and nothing in the page can change it, but for the skill panel
   the ONLY thing that differs between the two windows is the clamped scale: the card is
   min(1000px,94vw) and 94vw is above 1000 at both sizes, so the structure is identical
   and only the vmin clamps move. At 1920x1080 vmin = 10.8 px, which puts every clamp in
   ui.css on one of its stops. simWide(1) pins those stops, so a 1280x720 png shows the
   panel laid out at the 1920 type scale and the 28 px icon column; simWide(0) removes it.
   Console-only. */
const WIDE1920 = [
  '--fs:18px', '--fs-s:14px', '--fs-m:20px', '--fs-l:30px', '--fs-xl:82.08px',
  '--pad:13px', '--gap:10px', '--mini:190px', '--icw:28px',
].join(';');
Hud.simWide = function(on){
  let st = document.getElementById('hud-wide');
  if (!on){ if (st) st.remove(); return false; }
  if (!st){
    st = document.createElement('style');
    st.id = 'hud-wide';
    document.head.appendChild(st);
  }
  st.textContent = ':root{' + WIDE1920 + '}';
  return true;
};
/* round 15 (P12): the SMALL window, the same trick the other way. shot.mjs pins the viewport
   at 1280x720 and nothing in the page can change it, but every size in ui.css is a clamp on
   vmin, so a 900x560 window resolves each clamp to its minimum. Pinning those minimums makes
   a 1280x720 png lay the HUD out at the small-window type scale - which is the only thing that
   differs between the two. Console-only. */
const SMALL = [
  '--fs:12px', '--fs-s:10px', '--fs-m:12px', '--fs-l:16px', '--fs-xl:34px',
  '--pad:7px', '--gap:5px', '--mini:120px', '--icw:22px',
].join(';');
Hud.simSmall = function(on){
  let st = document.getElementById('hud-small');
  if (!on){ if (st) st.remove(); return false; }
  if (!st){
    st = document.createElement('style');
    st.id = 'hud-small';
    document.head.appendChild(st);
  }
  st.textContent = ':root{' + SMALL + '}';
  return true;
};

export default Hud;
