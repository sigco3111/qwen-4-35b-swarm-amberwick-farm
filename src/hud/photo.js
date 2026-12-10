// Photo mode (DESIGN 14, round 2 rule in DESIGN 20.7, round 6 brief b101).
//
// P hides the WHOLE hud - the money card, the field card, the minimap, the clock, the
// crosshair, the prompt pills, the miller chip, the skill badge, the tutorial - and
// (through game:photo) the tool and the avatar, so a player can take a clean postcard.
//
// Round 6 adds the tools a photo mode is supposed to have:
//   * framing guides - rule-of-thirds lines and a horizon level worked out from the live
//     camera, toggleable with G;
//   * a grade strip along the bottom: the live phase, the weather and the real
//     renderer exposure, so the player can see the picture they are grading;
//   * a shutter flash and a one-frame white pop the moment the frame is taken;
//   * a note in the corner saying what P did and how to get back.
//
// sync() watches S.photo every frame: core's DBG.fly() or any other writer of S.photo
// hides the hud too, instead of leaving the money card floating over the photo.

import { D, camera, renderer } from './deps.js';
import { el, clamp } from './dom.js';

/* ROUND 14 (R11c). The orchestrator's night frame (`farm-125112-85106-02.png`) had four
   pieces of my chrome over an otherwise clean picture: the corner note, the EXP/VIG row,
   the grade strip and the exit chip. Photo mode is supposed to be SILENT - the world and
   the corner brackets, nothing else - so all four now fade after CHROME seconds of no
   interaction, and H pins them back on (H again hides them). The hairline frame keeps
   its own shorter clock; the four corner brackets no longer fade at all, because they
   are the one piece of chrome the frame is allowed to keep. */
const CHROME = 3.0;      // seconds of silence before the note / chip / strip / row fade
const FRAME = 3.6;       // seconds the hairline frame stays (the corners stay with it)
const GRADE = 0.25;      // seconds between grade-strip refreshes

/* ROUND 15 STRETCH - three grade filters. The brief asks for them "applied as CSS filters on
   the canvas wrapper so they cost nothing": the scene is rendered once by core and the browser
   composites the filter over the finished frame, so a warm, a cool and a mono grade cost the
   renderer exactly zero extra triangles, draws or shader work - unlike the exposure and
   vignette overlays above, which are real pixels. `F` cycles them; the note lists them; the
   grade strip names the live one. The filter goes on the CANVAS element (#app, core's) and
   nowhere else, so no piece of the interface is ever tinted, and it is cleared the moment
   photo mode ends - a stale filter on the canvas would follow the player back into the game. */
const FILTERS = [
  { id: 'none', label: 'plain', css: '' },
  { id: 'warm', label: 'warm',  css: 'saturate(1.14) sepia(0.16) hue-rotate(-6deg) brightness(1.03)' },
  { id: 'cool', label: 'cool',  css: 'saturate(1.06) hue-rotate(10deg) brightness(0.99) contrast(1.03)' },
  { id: 'mono', label: 'mono',  css: 'grayscale(1) contrast(1.08) brightness(1.02)' },
];

export function createPhoto(root, ui){
  const frame = el('div', 'photo-frame');
  /* ROUND 14 (R11c): the four viewfinder corners moved OUT of `.photo-frame` into their
     own node. The hairline frame fades on its clock; the corners are the one piece of
     chrome the postcard keeps, so they live as long as photo mode does (and H does not
     hide them - "the world and the corner brackets, nothing else"). */
  const corners = el('div', 'photo-corners');
  for (let i = 0; i < 4; i++) corners.appendChild(el('i', 'pf-c pf-c' + i));

  // ---- the framing guides: rule of thirds plus a horizon level (b101)
  const guides = el('div', 'photo-guides hidden');
  for (let i = 1; i <= 2; i++){
    guides.appendChild(el('i', 'pg-v pg-v' + i));
    guides.appendChild(el('i', 'pg-h pg-h' + i));
  }
  const horizon = el('i', 'pg-horizon');
  guides.appendChild(horizon);
  root.appendChild(guides);

  // ---- the grade strip: phase, weather and the live exposure (b101)
  const strip = el('div', 'photo-grade hidden');
  const gPhase = el('span', 'pg-phase', '');
  const gWx = el('span', 'pg-wx', '');
  const gEv = el('span', 'pg-ev', '');
  const gFilter = el('span', 'pg-filter', '');
  strip.appendChild(gPhase); strip.appendChild(el('i', 'pg-dot'));
  strip.appendChild(gWx); strip.appendChild(el('i', 'pg-dot'));
  strip.appendChild(gEv); strip.appendChild(el('i', 'pg-dot'));
  strip.appendChild(gFilter);
  root.appendChild(strip);

  const chip = el('div', 'photo-chip', 'Photo mode - P or Esc to exit');
  const note = el('div', 'photo-note',
    'P hid the whole HUD.  G guides  ·  H chrome  ·  F grade (plain / warm / cool / mono)  ·  ' +
    'this note fades in 3 s  ·  P or Esc to bring it back.');
  const flash = el('div', 'photo-flash');
  const pop = el('div', 'photo-pop');

  // ---- round 8 (P2, b126): the grade row - three exposure stops and three vignette
  // stops, drawn as two little segments. They are OVERLAYS on the frame, not a rewrite
  // of core's tone mapping: a warm veil for +, a cool veil for -, and a radial for the
  // vignette. Everything else in photo mode stays pointer-events:none; the row is the
  // one thing you may click (ui.css 22d), and H hides it with the rest of the chrome.
  const ev = el('div', 'photo-ev');
  const vg = el('div', 'photo-vg');
  const row = el('div', 'photo-row');
  const EV_STOPS = [-0.30, 0, 0.30];
  const VG_STOPS = [0, 0.20, 0.38];
  let evI = 1, vgI = 0;
  function seg(labels, get, set){
    const node = el('div', 'seg');
    const btns = labels.map((lab, i) => {
      const b = el('button', null, lab);
      // R11c: touching the grade row is an interaction - it resets the silence clock so
      // the row cannot fade out from under the player's cursor mid-adjustment.
      b.addEventListener('click', e2 => { e2.stopPropagation(); set(i); apply(); touch(); });
      node.appendChild(b);
      return b;
    });
    return { node, sync(){ btns.forEach((b, i) => b.classList.toggle('on', get() === i)); } };
  }
  const evSeg = seg(['-1', '0', '+1'], () => evI, i => { evI = i; });
  const vgSeg = seg(['off', 'soft', 'deep'], () => vgI, i => { vgI = i; });
  row.appendChild(el('span', 'pr-l', 'exp'));
  row.appendChild(evSeg.node);
  row.appendChild(el('span', 'pr-l', 'vig'));
  row.appendChild(vgSeg.node);
  function apply(){
    const e = EV_STOPS[evI];
    ev.style.background = e < 0 ? 'rgba(4,8,14,' + (-e * 0.62).toFixed(3) + ')'
                                : 'rgba(255,244,214,' + (e * 0.40).toFixed(3) + ')';
    evSeg.sync(); vgSeg.sync();
  }
  apply();

  root.appendChild(ev);
  root.appendChild(vg);
  root.appendChild(row);
  root.appendChild(frame);
  root.appendChild(corners);
  root.appendChild(chip);
  root.appendChild(note);
  root.appendChild(flash);
  root.appendChild(pop);

  let on = false, t = 0, idle = 0, gradeAcc = 0, guidesOn = true, guidesHold = false, clean = false;

  /* R11c: one clock decides what is on the frame. `idle` is the seconds since the last
     thing the player did IN photo mode (a key, or a click on the grade row); after
     CHROME seconds of silence every piece of chrome - the note, the exit chip, the grade
     strip, the grade row and the framing guides - is gone and only the world and the four
     corner brackets are left. G re-shows the guides and HOLDS them (a player composing
     with guides does not want them to vanish mid-frame); H hides all the chrome at once. */
  function paint(v){
    ui.classList.toggle('photo', v);
    // H: the clean frame. The chrome goes and the frame itself keeps fading on its own clock.
    ui.classList.toggle('clean', v && clean);
    const quiet = v && !clean && idle >= CHROME;
    frame.classList.toggle('on', v && t < FRAME);
    corners.classList.toggle('on', v);
    chip.classList.toggle('on', v && !clean && !quiet);
    note.classList.toggle('on', v && !clean && !quiet);
    guides.classList.toggle('hidden', !(v && guidesOn && !clean && (!quiet || guidesHold)));
    strip.classList.toggle('hidden', !v || clean || quiet);
    row.classList.toggle('on', v && !clean && !quiet);
    // the two grade overlays live only while the frame is up
    ev.style.opacity = (v && EV_STOPS[evI] !== 0) ? '1' : '0';
    vg.style.opacity = (v && VG_STOPS[vgI] > 0) ? String(VG_STOPS[vgI]) : '0';
  }

  /** anything the player does in photo mode resets the silence clock */
  function touch(){ idle = 0; }

  /** H: hide or show photo mode's own chrome */
  function toggleClean(){
    clean = !clean;
    touch();
    paint(on);
  }

  /** the shutter: a one-off white flash plus a single-frame pop over the frame */
  function shutter(){
    flash.classList.remove('on');
    pop.classList.remove('on');
    void flash.offsetWidth;                 // restart the CSS animations
    flash.classList.add('on');
    pop.classList.add('on');
    // the pop is ONE frame: it is removed on the next animation frame
    requestAnimationFrame(() => requestAnimationFrame(() => pop.classList.remove('on')));
  }

  /**
   * The horizon level from the live camera. A ray at eye level projects to
   * NDC y = -tan(pitch) / tan(fov/2): looking DOWN (negative pitch in three.js,
   * rotation.x) puts the horizon ABOVE the middle of the frame, which is what the
   * player sees, so the sign matters.
   */
  function drawHorizon(W, H){
    const cam = camera();
    if (!cam || !cam.isCamera){ horizon.style.display = 'none'; return; }
    horizon.style.display = '';
    const pitch = (cam.rotation && cam.rotation.x) || 0;
    const fovTan = Math.tan(((cam.fov || 70) * 0.5) * Math.PI / 180) || 0.7;
    const ndc = clamp(-Math.tan(pitch) / fovTan, -1.2, 1.2);
    const y = clamp((0.5 - ndc * 0.5) * H, 0, H);
    horizon.style.top = y.toFixed(1) + 'px';
  }

  function syncGrade(){
    const S = D.S;
    const ph = S.phase || '';
    gPhase.textContent = ph ? ph.charAt(0).toUpperCase() + ph.slice(1) : 'Golden hour';
    const k = (S.weather && S.weather.kind) || 'clear';
    gWx.textContent = k === 'clear' ? 'clear' : k;
    const r = renderer();
    const ev = r ? r.toneMappingExposure : null;
    gEv.textContent = ev == null ? 'ev -' : 'ev ' + (+ev).toFixed(2);
    gFilter.textContent = 'grade ' + FILTERS[filterI].label;
  }

  /* ---------------------------------------------------- the grade filters (round 15) */
  let filterI = 0;
  /** the canvas core renders into. Never created here, never removed - only its filter. */
  function canvasEl(){
    return (typeof document !== 'undefined') ? document.getElementById('app') : null;
  }
  function applyFilter(){
    const c = canvasEl();
    if (!c || !c.style) return;
    const css = (on && FILTERS[filterI].css) ? FILTERS[filterI].css : '';
    if (c.style.filter !== css) c.style.filter = css;
  }
  /** F cycles plain -> warm -> cool -> mono -> plain */
  function cycleFilter(){
    filterI = (filterI + 1) % FILTERS.length;
    touch();
    applyFilter();
    syncGrade();
    return FILTERS[filterI].id;
  }

  function set(v){
    v = !!v;
    if (on === v) { paint(v); return; }
    on = v;
    t = 0;
    idle = 0;
    guidesHold = false;
    D.S.photo = v;
    paint(v);
    applyFilter();                 // on: the grade goes on the canvas; off: it comes off
    if (v){ shutter(); syncGrade(); }
    D.emit('game:photo', { on: v });
    if (D.input && D.input.unlock) { try { D.input.unlock(); } catch (e){ /* ignore */ } }
  }

  function toggle(){ set(!on); }

  /** G toggles the framing guides while photo mode is up (b101). Turning them ON holds
      them past the silence clock - the player asked for them (R11c). */
  function toggleGuides(){
    guidesOn = !guidesOn;
    if (guidesOn) guidesHold = true;
    touch();
    paint(on);
  }

  function update(dt){
    if (!on) return;
    t += dt;
    idle += dt;
    paint(true);
    gradeAcc += dt;
    if (gradeAcc > GRADE){ gradeAcc = 0; syncGrade(); }
    if (guidesOn) drawHorizon(window.innerWidth, window.innerHeight);
  }

  /** keep the hud in step with S.photo however it was set */
  function sync(){
    const want = !!D.S.photo;
    if (want === on) return;
    set(want);
  }

  return { toggle, set, toggleGuides, toggleClean, cycleFilter, sync, update,
           get on(){ return on; }, get guidesOn(){ return guidesOn; }, get clean(){ return clean; },
           get filter(){ return FILTERS[filterI].id; },
           /** the live CSS filter on the canvas, for a probe */
           probe(){ const c = canvasEl(); return { filter: FILTERS[filterI].id,
             css: (c && c.style && c.style.filter) || '', on }; } };
}
