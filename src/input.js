// input.js - keyboard, mouse and pointer lock (owner: core). DESIGN.md sections 4.6 and 10.2.
//
//   Input.isDown('KeyW')      held right now
//   Input.pressed('KeyE')     went down THIS frame (edge; cleared by endFrame())
//   Input.consumeMouse()      -> { dx, dy, leftEdge, rightEdge } and zeroes them
//   Input.consumeLeftEdge()   -> true ONCE per real click (round 4, DESIGN 22.6.2)
//   Input.consumeRightEdge()  the same for the right button
//   Input.lock() / .unlock() / .locked
//
// Round 4 (c45). A real click is 80-120 ms but a *fast* one - two CDP round trips, or a light
// mouse - lands inside a single 16 ms frame: `mouse.left` is true on the mousedown and false
// again on the mouseup before any module has read it, so the swing is lost. `Input.mouse.left`
// stays the HELD level (gathers, drives, drag-to-look); the new latches are the EDGE and they
// survive to the next frame: `onMouseDown` sets them, `consumeLeftEdge()` returns the latch once
// and clears it, and `endFrame()` clears whatever is left. A click that lands on a real UI
// control does not latch (pressing "New Game" must not swing the scythe).
//
// Global keys are forwarded on the bus as `key:<code>` so hud and farmer can react
// without polling: key:Tab, key:KeyJ, key:KeyP, key:KeyV, key:KeyM, key:Escape,
// key:Digit1 .. key:Digit5.
//
// Ownership (DESIGN 19): farmer owns KeyV, the mouse and WASD; hud owns Escape, Tab,
// KeyJ, KeyP, Digit1-5; core/audio owns KeyM. Nothing here preventDefaults except
// Tab, Space and the right-click context menu.

import { emit } from './bus.js';

const GLOBAL_KEYS = {
  Tab: 1, KeyJ: 1, KeyP: 1, KeyV: 1, KeyM: 1, Escape: 1,
  Digit1: 1, Digit2: 1, Digit3: 1, Digit4: 1, Digit5: 1,
};

const down = Object.create(null);       // code -> true while held
const pressedSet = Object.create(null); // code -> true since the last endFrame()
const pressedList = [];                 // the same keys, so endFrame() allocates nothing

/* ---------------------------------------------------------------- ROUND 14 (C2b) - the edge latch
   Farmer's round-13 report was `Interact.dbg` reading **edges 0** over a 1200 ms hold with a useable
   pill on screen. The latch itself was fine for the two cases the contract names - a press-and-release
   inside one frame, and a slow hold - but it had a hole nobody had measured:

       endFrame() cleared `pressedSet` on EVERY frame, including frames in which no consumer ran.

   `main.js` only calls the module updates inside `if (!S.paused)`, and `InputNS.endFrame()` sits
   outside that block. So while the game is paused - a screen open, the pause menu, the title, or any
   module that failed to boot - every key edge was set by the DOM handler and then wiped by
   `endFrame()` before anything could read it. **PROVED**: with `S.paused = true`, `KeyE:900` left
   `Interact.dbg.edges` at 0, and it was still 0 after unpausing; the same hold on an unpaused frame
   gave `edges 1, fires 1`.

   The fix is a bounded input buffer. An edge is spent by `endFrame()` only when a consumer actually
   polled this frame (`polls > 0`). When nothing polled, the edge is RETAINED for at most
   `KEY_EDGE_TTL` ms so a press that lands on a paused frame still reaches the game when it resumes -
   and then it is dropped, so a key tapped while the pause menu was open cannot fire seconds later.
   Nothing about the running-game path changes: with `polls > 0` the behaviour is bit-identical to
   round 13's.

   The mouse edges are untouched by all of this. `edge.left` / `edge.right` are still set on
   mousedown, taken once by `consumeLeftEdge()` / `consumeRightEdge()`, and dropped by `endFrame()`
   unconditionally - a click is a click, it does not get buffered. The key path and the mouse path
   share no state at all, so neither can clear the other's latch. */

const KEY_EDGE_TTL = 260;          // ms an unread key edge is kept for
const keyAt = Object.create(null);   // code -> performance.now() when the edge was set
const keyPoll = Object.create(null); // code -> the frame tick of the last time a consumer polled it
let tick = 0;                       // advanced once per endFrame(), so a poll is only valid for
                                    // the frame it happened in (a stale `true` cannot spend an edge)
let kept = 0;                       // edges retained because nothing polled them
let dropped = 0;                    // edges that expired without ever being read
let polls = 0;                      // total polls since boot, a diagnostic only

const nowMs = (typeof performance !== 'undefined' && performance.now)
  ? () => performance.now()
  : () => Date.now();

/**
 * The click edges (round 4, DESIGN 22.6.2). Set on mousedown, taken by `consumeLeftEdge()` /
 * `consumeRightEdge()`, and dropped by `endFrame()` when nobody took them - so a click always
 * reaches exactly one consumer and never two frames in a row.
 */
const edge = { left: false, right: false };

export const Input = {
  /** raw mouse state; farmer reads and clears it */
  mouse: { dx: 0, dy: 0, left: false, right: false, leftEdge: false, rightEdge: false },
  locked: false,
  enabled: true,
  /** the element that asked for pointer lock (the canvas) */
  dom: null,
  // the same API as the module exports, so `Input.isDown('KeyW')` and
  // `import { isDown } from './input.js'` both work (DESIGN 4.6)
  isDown,
  pressed,
  anyPressed,
  consumeMouse,
  consumeLeftEdge,
  consumeRightEdge,
  peekLeftEdge,
  peekRightEdge,
  endFrame,
  lock,
  unlock,
  init,
  destroy,
  /** ROUND 14 (C2b): the latch's own counters, so a probe can tell "no key arrived" from
      "the key arrived and nothing read it". A plain object built on demand - never read per frame. */
  latchStats() {
    let live = 0;
    for (const k in pressedSet) if (pressedSet[k]) live++;
    return { polls, kept, dropped, live, ttl: KEY_EDGE_TTL };
  },
  /** ROUND 17 (T1a): what the wheel handler would do with an event whose target is `el`.
      'scroll' = the element (or an ancestor) keeps its own scroll, 'block' = the page is stopped,
      'none'   = an overlay is up over something that cannot scroll, so the event is untouched. */
  wheelRoute(el) {
    const sc = scrollableAncestor(el);
    if (sc) return 'scroll';
    return screenOpen() ? 'none' : 'block';
  },
};

let listeners = [];

/**
 * Attach to the document. Call once from main.js.
 * @param {HTMLElement} dom the canvas (clicking it asks for pointer lock)
 */
export function init(dom) {
  if (dom) Input.dom = dom;
  const target = (Input.dom && Input.dom.ownerDocument) || document;
  const win = target.defaultView || window;

  const add = (t, type, fn, opts) => { t.addEventListener(type, fn, opts); listeners.push([t, type, fn]); };

  add(win, 'keydown', onKeyDown, { passive: false });
  add(win, 'keyup', onKeyUp);
  add(win, 'blur', clearAll);

  // buttons are tracked on the window, so a drag that starts over the HUD still
  // reaches farmer as a look delta (headless screenshots never lock the pointer)
  add(win, 'mousedown', onMouseDown);
  add(win, 'mouseup', onMouseUp);
  if (Input.dom) {
    add(Input.dom, 'contextmenu', (e) => e.preventDefault());
    add(Input.dom, 'pointerdown', (e) => { if (e.button === 0 && !Input.locked) tryLock(); });
  }
  add(win, 'mousemove', onMouseMove);
  add(target, 'pointerlockchange', onLockChange);
  add(target, 'pointerlockerror', () => { Input.locked = false; });

  /* ROUND 17 (T1a) - the owner's second complaint: "the store is not scrollable".
     Cause: this used to be `if (e.cancelable) e.preventDefault()` on EVERY wheel event. Scrolling
     IS the default action of a wheel event, so cancelling it at the window killed the scroll of
     every overlay at once: `.shop-body` (723 px of cards in a 544 px box, `overflow-y: auto`), the
     skill tree card and the journal card all overflowed and none of them could move. Measured at
     `#all` before the fix: a cancelable `WheelEvent` dispatched at `.shop-body` came back with
     `defaultPrevented === true` and `scrollTop` still 0.

     The rule now (DESIGN 35.3 #4): cancel the default ONLY when no screen overlay is open AND the
     event target is not inside a scrollable element. Everything else is left alone, so the browser's
     own scrolling does the work. No other input behaviour changes. */
  add(win, 'wheel', onWheel, { passive: false });
}

/** The nearest ancestor of `t` that can actually scroll (and is on screen). Null when there is none. */
function scrollableAncestor(t) {
  let n = t && t.nodeType === 1 ? t : null;
  while (n && n.nodeType === 1) {
    if (n.classList && n.classList.contains('screen') && !n.classList.contains('on')) return null;
    let st = null;
    try { st = window.getComputedStyle(n); } catch (e) { st = null; }
    if (st) {
      const oy = st.overflowY, ox = st.overflowX;
      const canY = oy === 'auto' || oy === 'scroll';
      const canX = ox === 'auto' || ox === 'scroll';
      const tall = n.scrollHeight - n.clientHeight > 2;
      const wide = n.scrollWidth - n.clientWidth > 2;
      if ((canY && tall) || (canX && wide)) return n;
    }
    n = n.parentElement;
  }
  return null;
}

/** True while a screen overlay (shop, skills, journal, pause, ...) is the visible thing. */
function screenOpen() {
  try { return !!document.querySelector('.screen.on'); } catch (e) { return false; }
}

function onWheel(e) {
  const sc = scrollableAncestor(e.target);
  if (sc) {
    /* Never cancel here. A TRUSTED wheel is scrolled by the browser's own default action, so the
       handler stays out of the way and the scroll runs at its normal speed - doing it ourselves as
       well would double every notch. A SYNTHETIC one (`isTrusted === false`, i.e. a probe or a test
       harness dispatching a WheelEvent) gets no default action at all, so the handler applies the
       delta itself; that is what lets a probe prove the content moves. */
    if (!e.isTrusted) sc.scrollTop += e.deltaY || 0;
    return;
  }
  // an overlay is up but the wheel is over something that cannot scroll: leave the whole event alone
  if (screenOpen()) return;
  // the live scene: the game does not use the wheel, so the page must not scroll under it
  if (e.cancelable) e.preventDefault();
}

/** Remove every listener (tests, hot reset). */
export function destroy() {
  for (const [t, type, fn] of listeners) t.removeEventListener(type, fn);
  listeners = [];
  clearAll();
}

function onKeyDown(e) {
  const code = e.code;
  if (!code) return;
  // Tab and Space would move focus / scroll the page
  if (code === 'Tab' || code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown') {
    if (e.cancelable) e.preventDefault();
  }
  if (e.repeat) { down[code] = true; return; }
  down[code] = true;
  if (!pressedSet[code]) {
    pressedSet[code] = true;
    pressedList.push(code);
    keyAt[code] = nowMs();          // ROUND 14 (C2b): when this edge was born, for the TTL
  }
  if (GLOBAL_KEYS[code]) emit('key:' + code, { code, shift: e.shiftKey, alt: e.altKey });
}

function onKeyUp(e) {
  if (!e.code) return;
  down[e.code] = false;
}

/** True when the event landed on a real UI control, which must keep its own drag. */
function onUiControl(e) {
  const t = e.target;
  if (!t || !t.closest) return false;
  return !!t.closest('button,input,select,textarea,a,[data-ui],.af-screen,.af-panel');
}

function onMouseDown(e) {
  // a drag that starts on a control belongs to that control, not to the camera
  uiDrag = onUiControl(e);
  // a click on a real UI control is that control's, never the scythe's (round 4)
  const forGame = !uiDrag;
  if (e.button === 0) {
    Input.mouse.left = true; Input.mouse.leftEdge = true;
    if (forGame) edge.left = true;
  } else if (e.button === 2) {
    Input.mouse.right = true; Input.mouse.rightEdge = true;
    if (forGame) edge.right = true;
  }
}

function onMouseUp(e) {
  if (e.button === 0) Input.mouse.left = false;
  else if (e.button === 2) Input.mouse.right = false;
}

let lastX = 0, lastY = 0, haveLast = false, uiDrag = false;
function onMouseMove(e) {
  const x = e.clientX, y = e.clientY;
  if (Input.locked) {
    // movementX/Y are the real look deltas when the pointer is locked
    Input.mouse.dx += e.movementX || 0;
    Input.mouse.dy += e.movementY || 0;
  } else if (haveLast && !uiDrag && (Input.mouse.left || Input.mouse.right)) {
    // no pointer lock (headless screenshots, touchpads): drag to look
    Input.mouse.dx += x - lastX;
    Input.mouse.dy += y - lastY;
  }
  lastX = x; lastY = y; haveLast = true;
}

function onLockChange() {
  const el = Input.dom;
  const doc = (el && el.ownerDocument) || document;
  Input.locked = !!(doc.pointerLockElement && doc.pointerLockElement === el);
  if (!Input.locked) { Input.mouse.dx = 0; Input.mouse.dy = 0; }
}

export function tryLock() {
  const el = Input.dom;
  if (!el || Input.locked || typeof el.requestPointerLock !== 'function') return;
  try {
    const r = el.requestPointerLock();
    if (r && typeof r.catch === 'function') r.catch(() => { /* denied: drag-to-look still works */ });
  } catch (e) { /* not allowed: drag to look */ }
}

export function lock() { tryLock(); }

export function unlock() {
  const doc = (Input.dom && Input.dom.ownerDocument) || document;
  try { if (doc.exitPointerLock && doc.pointerLockElement) doc.exitPointerLock(); } catch (e) { /* ignore */ }
  Input.locked = false;
}

export function isDown(code) { return !!down[code]; }

/**
 * True only on the frame the key went down.
 * ROUND 14 (C2b): every call counts as a poll, which is what tells `endFrame()` whether a consumer
 * was alive this frame. An edge that nothing polled is retained for `KEY_EDGE_TTL` ms instead of
 * being wiped - see the block comment at the top of the file.
 */
export function pressed(code) { polls++; keyPoll[code] = tick; return !!pressedSet[code]; }

/** Any of the listed codes went down this frame. */
export function anyPressed(codes) {
  polls++;
  for (let i = 0; i < codes.length; i++) {
    keyPoll[codes[i]] = tick;
    if (pressedSet[codes[i]]) return true;
  }
  return false;
}

/** Take the accumulated mouse look. Zeroes dx, dy and the click edges. */
export function consumeMouse() {
  const m = Input.mouse;
  const out = { dx: m.dx, dy: m.dy, leftEdge: m.leftEdge, rightEdge: m.rightEdge };
  m.dx = 0; m.dy = 0; m.leftEdge = false; m.rightEdge = false;
  return out;
}

/**
 * The left button went down since the last call - **once per click**, even when the whole click
 * happened between two frames (round 4, DESIGN 22.6.2). farmer: use this to *start* a swing or a
 * gather, and keep `Input.mouse.left` for holds. Returns false when there is nothing to take.
 * @returns {boolean}
 */
export function consumeLeftEdge() {
  if (!edge.left) return false;
  edge.left = false;
  Input.mouse.leftEdge = false;
  return true;
}

/** The right button, the same rule. @returns {boolean} */
export function consumeRightEdge() {
  if (!edge.right) return false;
  edge.right = false;
  Input.mouse.rightEdge = false;
  return true;
}

/** True when a click edge is waiting (a diagnostic, it does not consume). */
export function peekLeftEdge() { return edge.left; }

/** The right button, same rule. @returns {boolean} */
export function peekRightEdge() { return edge.right; }

/**
 * Call once per frame, AFTER every module has read `pressed()` and `consumeMouse()`.
 *
 * ROUND 14 (C2b). The MOUSE edges are spent here unconditionally, exactly as they have been since
 * round 4: one click, one action, never a queued one. A click is a moment in time and a click that
 * lands while nothing is reading should not fire later.
 *
 * The KEY edges are different. They are spent only when a consumer polled this frame; otherwise they
 * are kept for up to `KEY_EDGE_TTL` ms and then dropped. That closes the hole where `main.js` skips
 * the module updates while `S.paused` (a screen open, the title, the pause menu, or a module that
 * failed to boot) and `endFrame()` still ran - every key pressed in that window was set by the DOM
 * handler and wiped before anything could read it, which is the `edges 0` farmer measured.
 */
export function endFrame() {
  const t = nowMs();
  let w = 0;
  for (let i = 0; i < pressedList.length; i++) {
    const code = pressedList[i];
    // a consumer polled THIS key THIS frame -> spend it, exactly as round 13 did
    if (keyPoll[code] === tick) { pressedSet[code] = false; continue; }
    // nothing polled it: keep it while it is still fresh, so a paused frame cannot eat a press
    if (t - keyAt[code] <= KEY_EDGE_TTL) { pressedList[w++] = code; kept++; continue; }
    pressedSet[code] = false;                                       // expired unread: drop it
    dropped++;
  }
  pressedList.length = w;
  tick++;
  // an edge nobody consumed is spent: one click, one action, never a queued one
  if (edge.left) { edge.left = false; Input.mouse.leftEdge = false; }
  if (edge.right) { edge.right = false; Input.mouse.rightEdge = false; }
}

function clearAll() {
  for (const k in down) down[k] = false;
  Input.mouse.left = false;
  Input.mouse.right = false;
  edge.left = false;
  edge.right = false;
  // a blur means the key is not held any more, so its edge goes with it. This also fixes a latent
  // round-13 bug: `clearAll` used to leave `pressedSet` dirty, so a key pressed immediately before
  // the window lost focus still reported `pressed()` on the next frame.
  for (let i = 0; i < pressedList.length; i++) pressedSet[pressedList[i]] = false;
  pressedList.length = 0;
}

export default Input;
