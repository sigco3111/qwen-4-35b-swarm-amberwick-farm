// scroll.js - owner: hud. ROUND 17 (T1a) - "the store is not scrollable".
//
// input.js stopped cancelling every wheel event (see its onWheel), so the browser's own scrolling
// now reaches `.shop-body`, the skill tree card and the journal card. This module adds the two
// SECOND ways in the brief asks for, because a wheel is not the only pointer anyone has:
//
//   1. drag to scroll - press and pull inside an `.af-scroll` element. A drag that travels more
//      than DRAG_SLOP px scrolls; a press that stays inside the slop is still a click, so buying a
//      shop row does not need a careful hand. When a real drag did happen, the click that follows
//      is swallowed once (capture phase), so a pull across a row can never buy it.
//   2. the keys - ArrowUp / ArrowDown / PageUp / PageDown / Home / End scroll the body of the
//      screen that is open. input.js already preventDefaults the arrows, so nothing else can read
//      them and there is no fight over them.
//
// Nothing here touches the game's own input: it listens, it scrolls, it gets out of the way.
// Listeners are attached once at init and live for the session; no per-frame work and no
// allocation on the scroll path.

/** px of pointer travel before a press becomes a scroll drag instead of a click. */
const DRAG_SLOP = 6;
/** how much of the pointer travel becomes scroll, so a slow pull still moves the content. */
const DRAG_GAIN = 1.15;
/** px one arrow / page key moves. */
const KEY_STEP = 96;

let live = [];            // the .af-scroll elements we attached to
let drag = null;          // { el, y0, x0, top, moved }
let host = null;
let onDown = null, onMove = null, onUp = null, onKey = null;

/** Is `el` inside a screen that is actually on screen? (a hidden screen must not scroll) */
function shown(el) {
  let n = el;
  while (n && n.nodeType === 1) {
    if (n.classList && n.classList.contains('screen')) return n.classList.contains('on');
    n = n.parentElement;
  }
  return false;
}

function canScroll(el) {
  return el.scrollHeight - el.clientHeight > 2;
}

function beginDrag(e, el) {
  if (e.button !== 0 || !canScroll(el) || !shown(el)) return;
  drag = { el, y0: e.clientY, x0: e.clientX, top: el.scrollTop, moved: 0 };
  el.classList.add('af-drag');
}

function moveDrag(e) {
  if (!drag) return;
  const dy = e.clientY - drag.y0;
  const dx = e.clientX - drag.x0;
  drag.moved = Math.max(drag.moved, Math.abs(dy) + Math.abs(dx) * 0.35);
  if (drag.moved <= DRAG_SLOP) return;
  drag.el.scrollTop = drag.top - dy * DRAG_GAIN;
  if (e.cancelable) e.preventDefault();
}

function endDrag() {
  if (!drag) return;
  const wasDrag = drag.moved > DRAG_SLOP;
  const el = drag.el;
  drag = null;
  el.classList.remove('af-drag');
  // a real drag swallows the click that lands under the pointer, exactly once
  if (wasDrag) {
    const kill = (ev) => { ev.stopPropagation(); if (ev.cancelable) ev.preventDefault(); };
    el.addEventListener('click', kill, { capture: true, once: true });
    setTimeout(() => el.removeEventListener('click', kill, { capture: true }), 0);
  }
}

/* ------------------------------------------------- the drawn scroll rail (round 17, T1a)
   Measured, not assumed: this Chrome build renders OVERLAY scrollbars - a 100x50 test div with
   `overflow:scroll` and 300 px of content came back `offsetWidth - clientWidth === 0`, and so did
   `.shop-body` with a `::-webkit-scrollbar{width:40px;background:red}` rule injected (the rule
   matched - `getComputedStyle(el,'::-webkit-scrollbar').width` read 40px - and the bar still took
   no space). A native bar therefore cannot be the proof that a surface scrolls, in a still frame
   or otherwise, here. The styled webkit + Firefox bars above stay, because on a real desktop they
   take space and are exactly right; on top of them this rail is drawn by us, so "there is more
   below" is visible in every browser and in every screenshot. It is 5 px of glass in the same
   language as the bar it mirrors, and it is `pointer-events:none`, so it never eats a click. */
const RAIL_W = 5;          // px, the rail's width
const RAIL_GAP = 7;        // px in from the right edge of the scroll surface
const THUMB_MIN = 20;      // px, the shortest the thumb ever gets

let rails = [];            // { el, parent, rail, thumb }
let ro = null;             // one ResizeObserver for every surface

function buildRail(rec) {
  const el = rec.el;
  const parent = el.parentElement;
  if (!parent) return;
  let st = null;
  try { st = window.getComputedStyle(parent); } catch (e) { st = null; }
  if (st && st.position === 'static') parent.style.position = 'relative';
  const rail = document.createElement('div');
  rail.className = 'af-rail';
  const thumb = document.createElement('i');
  rail.appendChild(thumb);
  parent.appendChild(rail);
  rec.rail = rail;
  rec.thumb = thumb;
  rec.parent = parent;
  syncRail(rec);
}

function placeRail(rec) {
  const el = rec.el, parent = rec.parent, rail = rec.rail;
  if (!el || !parent || !rail) return;
  let pr, r;
  try { pr = parent.getBoundingClientRect(); r = el.getBoundingClientRect(); } catch (e) { return; }
  rail.style.left = Math.round(r.right - pr.left - RAIL_GAP - RAIL_W) + 'px';
  rail.style.top = Math.round(r.top - pr.top) + 'px';
  rail.style.height = Math.round(r.height) + 'px';
  rail.style.width = RAIL_W + 'px';
}

/** Move the thumb to where the content actually is. Cheap: three style writes, no allocation. */
function syncRail(rec) {
  const el = rec.el, rail = rec.rail, thumb = rec.thumb;
  if (!el || !rail || !thumb) return;
  const max = el.scrollHeight - el.clientHeight;
  placeRail(rec);
  const rh = el.clientHeight ? rail.clientHeight || parseFloat(rail.style.height) || 0 : 0;
  if (max <= 2 || rh <= 4) { rail.classList.remove('on'); return; }
  const track = Math.max(THUMB_MIN, rh);
  const th = Math.max(THUMB_MIN, Math.round((el.clientHeight / el.scrollHeight) * rh));
  const frac = max > 0 ? el.scrollTop / max : 0;
  thumb.style.height = th + 'px';
  thumb.style.top = Math.round(frac * (rh - th)) + 'px';
  rail.classList.add('on');
}

function syncAll() {
  for (let i = 0; i < rails.length; i++) syncRail(rails[i]);
}

/** Every scroll surface, re-synced. hud calls this when a screen opens or its content is rebuilt. */
export function syncScroll() { syncAll(); }

function onScrollEvt() { syncAll(); }

/* The scrollable body of the screen that is open right now, if any. */
export function activeScrollBody() {
  const s = document.querySelector('.screen.on');
  if (!s) return null;
  const list = s.querySelectorAll('.af-scroll');
  for (let i = 0; i < list.length; i++) if (canScroll(list[i])) return list[i];
  return null;
}

function keyScroll(e) {
  const el = activeScrollBody();
  if (!el) return;
  const k = e.code;
  let d = 0;
  if (k === 'ArrowDown') d = KEY_STEP;
  else if (k === 'ArrowUp') d = -KEY_STEP;
  else if (k === 'PageDown') d = el.clientHeight * 0.86;
  else if (k === 'PageUp') d = -el.clientHeight * 0.86;
  else if (k === 'End') { el.scrollTop = el.scrollHeight; e.preventDefault(); return; }
  else if (k === 'Home') { el.scrollTop = 0; e.preventDefault(); return; }
  else return;
  e.preventDefault();
  el.scrollTop += d;
}

/**
 * Attach the drag and the key helpers. Call once from hud/index.js after the screens are built.
 * @param {HTMLElement} root the `#ui` layer every screen lives in
 */
export function initScroll(root) {
  if (!root) return;
  host = root;
  live = Array.prototype.slice.call(root.querySelectorAll('.af-scroll'));
  for (let i = 0; i < live.length; i++) {
    const rec = { el: live[i], rail: null, thumb: null, parent: null };
    rails.push(rec);
    buildRail(rec);
    live[i].addEventListener('scroll', onScrollEvt, { passive: true });
  }
  if (typeof window.ResizeObserver === 'function') {
    ro = new window.ResizeObserver(() => syncAll());
    for (let i = 0; i < rails.length; i++) ro.observe(rails[i].el);
  }
  onDown = (e) => {
    for (let i = 0; i < live.length; i++) {
      if (live[i].contains(e.target)) { beginDrag(e, live[i]); return; }
    }
  };
  onMove = moveDrag;
  onUp = endDrag;
  onKey = keyScroll;
  root.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onScrollEvt);
}

/** Drop every listener and every drawn rail (tests, hot reset). */
export function destroyScroll() {
  if (host && onDown) host.removeEventListener('pointerdown', onDown);
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  window.removeEventListener('pointercancel', onUp);
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', onScrollEvt);
  if (ro) { try { ro.disconnect(); } catch (e) { /* already gone */ } ro = null; }
  for (let i = 0; i < rails.length; i++) {
    const r = rails[i];
    if (r.rail && r.rail.parentElement) r.rail.parentElement.removeChild(r.rail);
    if (r.el) r.el.removeEventListener('scroll', onScrollEvt);
  }
  rails = [];
  drag = null;
  live = [];
  onDown = onMove = onUp = onKey = null;
}

/**
 * The probe's eye (round 17, row O1): what the scroll surfaces of the open screen can do now.
 *   scrollInfo() -> { screen, bodies:[{ sel, scrollHeight, clientHeight, scrollTop, max, bar }] }
 * `bar` is the styled scrollbar's width in px, so a probe can tell "the content moves" from "the
 * content moves and you can SEE that it does".
 */
export function scrollInfo() {
  const s = document.querySelector('.screen.on');
  const out = { screen: s ? (s.dataset.screen || s.id) : null, bodies: [] };
  if (!s) return out;
  const list = s.querySelectorAll('.af-scroll');
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    let bar = 0;
    try { bar = Math.max(0, el.offsetWidth - el.clientWidth); } catch (err) { bar = 0; }
    out.bodies.push({
      sel: String(el.className).split(' ').join('.'),
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollTop: Math.round(el.scrollTop),
      max: Math.max(0, el.scrollHeight - el.clientHeight),
      bar,
      rail: (function () {
        for (let i = 0; i < rails.length; i++) {
          if (rails[i].el === el && rails[i].rail) {
            return { on: rails[i].rail.classList.contains('on'), h: Math.round(rails[i].rail.getBoundingClientRect().height) };
          }
        }
        return null;
      })(),
    });
  }
  return out;
}

export default { initScroll, destroyScroll, scrollInfo, activeScrollBody };
