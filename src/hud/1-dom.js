// Small DOM + canvas-2D helpers. No three.js in here, no images, no emoji fonts:
// every icon is drawn with paths so the UI never depends on a font.

export function el(tag, cls, text){
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function frag(html){
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function clamp(v, a, b){ return v < a ? a : v > b ? b : v; }
export function lerp(a, b, t){ return a + (b - a) * t; }

// A thin space groups thousands: "$1 240". Written as an escape so the file stays
// pure ASCII - the dev server sends no charset and a raw UTF-8 space would mojibake.
const SPACE = ' ';
// (the old literal-space constant lives on this line and is unused)' ';

// (the old literal-space constant lives on this line and is unused)' ';
export function money(n){
  const v = Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, SPACE);
  return (n < 0 ? '-$' : '$') + v;
}
// "30000" -> "30 000" with the same thin space money() uses (headless Chrome has no ICU
// grouping, so toLocaleString cannot be trusted here).
export function grp(n){
  const v = Math.round(Math.abs(n || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, SPACE);
  return (n < 0 ? '-' : '') + v;
}
export function shortMoney(n){
  if (n >= 1000000) return '$' + (n / 1000000).toFixed(n % 1000000 ? 1 : 0) + 'M';
  if (n >= 10000) return '$' + Math.round(n / 1000) + 'k';
  return money(n);
}
export function clockOf(t){
  const h = Math.floor(((t % 1) + 1) % 1 * 24);
  const m = Math.floor((((t % 1) + 1) % 1 * 24 % 1) * 60);
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}
export function phaseOf(t){
  const x = ((t % 1) + 1) % 1;
  if (x >= 0.20 && x < 0.28) return 'dawn';
  if (x >= 0.28 && x < 0.42) return 'morning';
  if (x >= 0.42 && x < 0.58) return 'noon';
  if (x >= 0.58 && x < 0.72) return 'golden hour';
  if (x >= 0.72 && x < 0.80) return 'sunset';
  return 'night';
}
export function titleCase(s){ return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
export const PHASE_KO = { dawn:'새벽', morning:'아침', noon:'정오', 'golden hour':'황금 시간대', golden:'황금 시간대', sunset:'노을', night:'밤' };
export function phaseKo(ph){ return PHASE_KO[ph] || titleCase(ph); }

export function canvas(w, h){
  const c = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  c.style.width = w + 'px'; c.style.height = h + 'px';
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  return c;
}

/* ---------------------------------------------------------------- icons */
const GOLD = '#e8c15a', GOLD2 = '#f6dc95', DEEP = '#b98c25', CREAM = '#f6ecd8';
const WOOD = '#7a5a3a', RED = '#c8452f', GREEN = '#8fbb52', BLUE = '#6aa9cf', STONE = '#9a958a';

function round(g, x, y, w, h, r){
  g.beginPath();
  const rr = Math.min(r, w / 2, h / 2);
  g.moveTo(x + rr, y); g.arcTo(x + w, y, x + w, y + h, rr); g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr); g.arcTo(x, y, x + w, y, rr); g.closePath();
}

// Every icon is drawn inside a 0..s box. Chunky, warm, readable at 16 px.
export function drawIcon(g, name, s){
  g.save();
  g.lineJoin = 'round'; g.lineCap = 'round';
  const u = s / 24;                              // unit
  const P = (x, y) => [x * u, y * u];
  switch (name){
    case 'sack': case 'sack2': {
      g.fillStyle = name === 'sack2' ? '#d9b070' : '#c8a86a';
      g.beginPath(); g.moveTo(...P(8, 6)); g.lineTo(...P(16, 6)); g.lineTo(...P(20, 19));
      g.lineTo(...P(4, 19)); g.closePath(); g.fill();
      g.strokeStyle = DEEP; g.lineWidth = 1.4 * u;
      g.beginPath(); g.moveTo(...P(7, 7)); g.quadraticCurveTo(...P(12, 3), ...P(17, 7)); g.stroke();
      g.fillStyle = GOLD; round(g, ...P(8.5, 6.4), 7 * u, 2 * u, u); g.fill();
      break;
    }
    case 'cart': {
      g.fillStyle = WOOD; round(g, ...P(3, 8), 16 * u, 7 * u, 1.5 * u); g.fill();
      g.fillStyle = GOLD; round(g, ...P(4.5, 6), 13 * u, 3 * u, 1 * u); g.fill();
      g.strokeStyle = CREAM; g.lineWidth = 1.6 * u;
      g.beginPath(); g.moveTo(...P(19, 11)); g.lineTo(...P(22, 11)); g.stroke();
      g.fillStyle = '#3a2b1c';
      g.beginPath(); g.arc(...P(8, 18), 2.6 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(16, 18), 2.6 * u, 0, 7); g.fill();
      break;
    }
    case 'tractor': {
      g.fillStyle = RED; round(g, ...P(3, 9), 13 * u, 7 * u, 1.5 * u); g.fill();
      g.fillStyle = '#8f2a20'; round(g, ...P(9, 4), 7 * u, 6 * u, 1.2 * u); g.fill();
      g.fillStyle = BLUE; round(g, ...P(10.5, 5.5), 4 * u, 3.4 * u, .8 * u); g.fill();
      g.fillStyle = '#2f2a24';
      g.beginPath(); g.arc(...P(7, 18), 4.2 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(18, 18), 2.8 * u, 0, 7); g.fill();
      g.fillStyle = GOLD;
      g.beginPath(); g.arc(...P(7, 18), 1.6 * u, 0, 7); g.fill();
      g.fillStyle = '#5a5a5a'; round(g, ...P(14, 2.5), 1.8 * u, 4 * u, .6 * u); g.fill();
      break;
    }
    case 'combine': {
      g.fillStyle = '#2f7d4f'; round(g, ...P(4, 8), 14 * u, 8 * u, 1.5 * u); g.fill();
      g.fillStyle = '#8f2a20'; round(g, ...P(11, 3.5), 6 * u, 5 * u, 1.2 * u); g.fill();
      g.fillStyle = GOLD; round(g, ...P(1, 13), 5 * u, 2.4 * u, .8 * u); g.fill();
      g.strokeStyle = GOLD2; g.lineWidth = 1.2 * u;
      for (let i = 0; i < 4; i++){ g.beginPath(); g.moveTo(...P(1.6 + i, 13)); g.lineTo(...P(1.6 + i, 17)); g.stroke(); }
      g.fillStyle = '#2f2a24';
      g.beginPath(); g.arc(...P(9, 18.5), 3.6 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(17, 19), 2.4 * u, 0, 7); g.fill();
      break;
    }
    case 'rod': {
      g.strokeStyle = WOOD; g.lineWidth = 1.8 * u;
      g.beginPath(); g.moveTo(...P(3, 20)); g.lineTo(...P(19, 4)); g.stroke();
      g.strokeStyle = 'rgba(246,236,216,.75)'; g.lineWidth = 1 * u;
      g.beginPath(); g.moveTo(...P(19, 4)); g.quadraticCurveTo(...P(21, 12), ...P(17, 18)); g.stroke();
      g.fillStyle = RED; g.beginPath(); g.arc(...P(17, 19), 1.8 * u, 0, 7); g.fill();
      break;
    }
    case 'scarecrow': {
      g.strokeStyle = WOOD; g.lineWidth = 2 * u;
      g.beginPath(); g.moveTo(...P(12, 8)); g.lineTo(...P(12, 21)); g.stroke();
      g.beginPath(); g.moveTo(...P(4, 11)); g.lineTo(...P(20, 11)); g.stroke();
      g.fillStyle = GOLD; g.beginPath(); g.arc(...P(12, 6), 3.2 * u, 0, 7); g.fill();
      g.fillStyle = RED; round(g, ...P(7, 10), 10 * u, 6 * u, 1.2 * u); g.fill();
      break;
    }
    case 'hives': case 'honey': {
      g.fillStyle = WOOD; round(g, ...P(5, 6), 14 * u, 4 * u, 1 * u); g.fill();
      g.fillStyle = GOLD; round(g, ...P(5, 10), 14 * u, 4 * u, 1 * u); g.fill();
      g.fillStyle = DEEP; round(g, ...P(5, 14), 14 * u, 4 * u, 1 * u); g.fill();
      g.fillStyle = CREAM; g.beginPath(); g.arc(...P(19, 18), 2.2 * u, 0, 7); g.fill();
      break;
    }
    case 'fert': {
      g.fillStyle = '#6b8f3a'; round(g, ...P(6, 5), 12 * u, 15 * u, 2 * u); g.fill();
      g.fillStyle = CREAM; round(g, ...P(8, 9), 8 * u, 7 * u, 1 * u); g.fill();
      g.fillStyle = GREEN;
      g.beginPath(); g.ellipse(...P(12, 12.5), 3 * u, 1.6 * u, -.6, 0, 7); g.fill();
      break;
    }
    case 'bell': {
      g.fillStyle = GOLD;
      g.beginPath(); g.moveTo(...P(5, 17)); g.quadraticCurveTo(...P(6, 6), ...P(12, 5));
      g.quadraticCurveTo(...P(18, 6), ...P(19, 17)); g.closePath(); g.fill();
      g.fillStyle = DEEP; round(g, ...P(4, 17), 16 * u, 2.4 * u, 1 * u); g.fill();
      g.fillStyle = CREAM; g.beginPath(); g.arc(...P(12, 21), 1.8 * u, 0, 7); g.fill();
      break;
    }
    case 'crown': {
      g.fillStyle = GOLD;
      g.beginPath(); g.moveTo(...P(3, 18)); g.lineTo(...P(4.5, 7)); g.lineTo(...P(9, 12));
      g.lineTo(...P(12, 5)); g.lineTo(...P(15, 12)); g.lineTo(...P(19.5, 7)); g.lineTo(...P(21, 18));
      g.closePath(); g.fill();
      g.fillStyle = DEEP; round(g, ...P(3, 18), 18 * u, 3 * u, 1 * u); g.fill();
      g.fillStyle = RED; g.beginPath(); g.arc(...P(12, 15.5), 1.6 * u, 0, 7); g.fill();
      break;
    }
    case 'scythe': case 'goldenscythe': {
      g.strokeStyle = name === 'goldenscythe' ? GOLD : WOOD; g.lineWidth = 2.2 * u;
      g.beginPath(); g.moveTo(...P(6, 21)); g.lineTo(...P(15, 5)); g.stroke();
      g.strokeStyle = name === 'goldenscythe' ? GOLD2 : '#c8ccd2'; g.lineWidth = 2.6 * u;
      g.beginPath(); g.moveTo(...P(15, 5)); g.quadraticCurveTo(...P(21, 7), ...P(19, 14)); g.stroke();
      break;
    }
    case 'engine': {
      g.fillStyle = STONE; round(g, ...P(5, 8), 13 * u, 9 * u, 1.5 * u); g.fill();
      g.fillStyle = '#5a5a5a'; round(g, ...P(9, 3), 3 * u, 6 * u, 1 * u); g.fill();
      g.fillStyle = RED; round(g, ...P(18, 10), 3 * u, 5 * u, 1 * u); g.fill();
      break;
    }
    case 'trailer': {
      g.fillStyle = WOOD; round(g, ...P(3, 8), 16 * u, 7 * u, 1.2 * u); g.fill();
      g.fillStyle = GOLD; round(g, ...P(4.5, 5.5), 13 * u, 3.5 * u, 1 * u); g.fill();
      g.fillStyle = '#3a2b1c'; g.beginPath(); g.arc(...P(11, 18), 3 * u, 0, 7); g.fill();
      break;
    }
    case 'blade': case 'header': {
      g.strokeStyle = '#c8ccd2'; g.lineWidth = 3 * u;
      g.beginPath(); g.moveTo(...P(3, 16)); g.quadraticCurveTo(...P(12, 6), ...P(21, 15)); g.stroke();
      g.strokeStyle = GOLD; g.lineWidth = 1.2 * u;
      for (let i = 0; i < 6; i++){ g.beginPath(); g.moveTo(...P(4 + i * 3.2, 16)); g.lineTo(...P(4 + i * 3.2, 20)); g.stroke(); }
      break;
    }
    case 'tank': {
      g.strokeStyle = CREAM; g.lineWidth = 1.6 * u;
      round(g, ...P(5, 5), 14 * u, 15 * u, 3 * u); g.stroke();
      g.fillStyle = GOLD; round(g, ...P(6.5, 11), 11 * u, 7.5 * u, 2 * u); g.fill();
      break;
    }
    case 'field': {
      g.fillStyle = '#6f8f3a'; round(g, ...P(2, 5), 20 * u, 15 * u, 2 * u); g.fill();
      g.strokeStyle = GOLD; g.lineWidth = 1.1 * u;
      for (let i = 0; i < 5; i++){ g.beginPath(); g.moveTo(...P(4 + i * 4, 7)); g.lineTo(...P(4 + i * 4, 18)); g.stroke(); }
      g.strokeStyle = CREAM; g.lineWidth = 1.2 * u; round(g, ...P(2, 5), 20 * u, 15 * u, 2 * u); g.stroke();
      break;
    }
    case 'egg': {
      g.fillStyle = '#f7efdd'; g.beginPath(); g.ellipse(...P(12, 13), 6 * u, 7.6 * u, 0, 0, 7); g.fill();
      g.fillStyle = 'rgba(0,0,0,.12)'; g.beginPath(); g.ellipse(...P(14, 15), 3 * u, 4 * u, 0, 0, 7); g.fill();
      break;
    }
    case 'milk': {
      g.fillStyle = CREAM; round(g, ...P(7, 8), 10 * u, 12 * u, 1.6 * u); g.fill();
      g.fillStyle = BLUE; round(g, ...P(8.5, 4), 7 * u, 4 * u, 1 * u); g.fill();
      g.fillStyle = 'rgba(0,0,0,.14)'; round(g, ...P(7, 14), 10 * u, 6 * u, 1.2 * u); g.fill();
      break;
    }
    case 'pumpkin': {
      g.fillStyle = '#e07a1e'; g.beginPath(); g.ellipse(...P(12, 14), 8 * u, 6.6 * u, 0, 0, 7); g.fill();
      g.strokeStyle = 'rgba(120,50,10,.5)'; g.lineWidth = 1 * u;
      g.beginPath(); g.moveTo(...P(12, 8)); g.lineTo(...P(12, 20)); g.stroke();
      g.fillStyle = GREEN; round(g, ...P(11, 5), 2 * u, 3.5 * u, .8 * u); g.fill();
      break;
    }
    case 'seed': {
      g.fillStyle = DEEP;
      for (const [x, y] of [[8, 14], [13, 10], [16, 16], [10, 19]]){
        g.beginPath(); g.ellipse(...P(x, y), 2.4 * u, 1.5 * u, .7, 0, 7); g.fill();
      }
      break;
    }
    case 'fish': {
      g.fillStyle = BLUE;
      g.beginPath(); g.ellipse(...P(11, 13), 7 * u, 4.4 * u, 0, 0, 7); g.fill();
      g.beginPath(); g.moveTo(...P(18, 13)); g.lineTo(...P(22, 8)); g.lineTo(...P(22, 18)); g.closePath(); g.fill();
      g.fillStyle = CREAM; g.beginPath(); g.arc(...P(7, 12), 1.1 * u, 0, 7); g.fill();
      break;
    }
    case 'coin': {
      g.fillStyle = DEEP; g.beginPath(); g.arc(...P(12, 12.6), 8.4 * u, 0, 7); g.fill();
      g.fillStyle = GOLD; g.beginPath(); g.arc(...P(12, 12), 8.4 * u, 0, 7); g.fill();
      g.fillStyle = GOLD2; g.beginPath(); g.arc(...P(12, 12), 6.1 * u, 0, 7); g.fill();
      g.strokeStyle = DEEP; g.lineWidth = 1.5 * u;
      g.beginPath(); g.moveTo(...P(12, 8.4)); g.lineTo(...P(12, 15.6)); g.stroke();
      g.beginPath(); g.moveTo(...P(9.6, 10.2)); g.quadraticCurveTo(...P(12, 8.6), ...P(14.4, 10.2)); g.stroke();
      break;
    }
    case 'wheat': {
      g.strokeStyle = GOLD; g.lineWidth = 1.5 * u;
      for (let i = -2; i <= 2; i++){
        const x = 12 + i * 3.4;
        g.beginPath(); g.moveTo(...P(x, 21)); g.quadraticCurveTo(...P(x + i * .6, 12), ...P(x + i * 1.6, 5)); g.stroke();
        g.fillStyle = GOLD2;
        for (let k = 0; k < 4; k++){
          g.beginPath(); g.ellipse(...P(x + i * (1 + k * .2), 6 + k * 2.2), 1.5 * u, .9 * u, i * .2, 0, 7); g.fill();
        }
      }
      break;
    }
    // --- the five other crops (round 4, brief 5): each one reads at 20 px ---
    case 'barley': {
      const pale = '#e6d79a';
      g.strokeStyle = pale; g.lineWidth = 1.4 * u;
      for (let i = -2; i <= 2; i++){
        const x = 12 + i * 3.4;
        g.beginPath(); g.moveTo(...P(x, 21)); g.quadraticCurveTo(...P(x + i * .6, 12), ...P(x + i * 1.6, 6)); g.stroke();
        // the whiskers: two long thin lines off the top of each head
        g.strokeStyle = 'rgba(246,236,216,.8)'; g.lineWidth = .8 * u;
        g.beginPath(); g.moveTo(...P(x + i * 1.6, 6)); g.lineTo(...P(x + i * 2.6, 1.5)); g.stroke();
        g.beginPath(); g.moveTo(...P(x + i * 1.6, 6)); g.lineTo(...P(x + i * .6, 1.5)); g.stroke();
        g.strokeStyle = pale; g.lineWidth = 1.4 * u;
        g.fillStyle = '#f2e8c0';
        for (let k = 0; k < 3; k++){
          g.beginPath(); g.ellipse(...P(x + i * (1 + k * .2), 7 + k * 2.4), 1.5 * u, .9 * u, i * .2, 0, 7); g.fill();
        }
      }
      break;
    }
    case 'sunflower': {
      g.strokeStyle = GREEN; g.lineWidth = 1.8 * u;
      g.beginPath(); g.moveTo(...P(12, 22)); g.lineTo(...P(12, 12)); g.stroke();
      g.fillStyle = '#6f8f3a';
      g.beginPath(); g.ellipse(...P(8.5, 17), 3 * u, 1.5 * u, -.5, 0, 7); g.fill();
      g.fillStyle = '#f2c022';
      for (let i = 0; i < 10; i++){
        const a = i * Math.PI / 5;
        g.beginPath();
        g.ellipse(...P(12 + Math.cos(a) * 6.4, 9 + Math.sin(a) * 6.4), 2.6 * u, 1.4 * u, a, 0, 7);
        g.fill();
      }
      g.fillStyle = '#6b431f'; g.beginPath(); g.arc(...P(12, 9), 3.6 * u, 0, 7); g.fill();
      g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.arc(...P(12.8, 9.8), 1.6 * u, 0, 7); g.fill();
      break;
    }
    case 'corn': {
      // round 9 (b146): the cob was a pale blob. It is now a fat tilted ear with
      // kernel rows, a husk leaf at its base and a tassel on top, on the stalk.
      g.strokeStyle = '#5d8a34'; g.lineWidth = 1.6 * u;
      g.beginPath(); g.moveTo(...P(10, 22)); g.lineTo(...P(10, 5)); g.stroke();
      g.fillStyle = '#6f8f3a';
      g.beginPath(); g.moveTo(...P(10, 15)); g.quadraticCurveTo(...P(3, 13), ...P(2, 8));
      g.quadraticCurveTo(...P(6, 10), ...P(10, 12)); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(...P(10, 19)); g.quadraticCurveTo(...P(18, 17), ...P(20, 12));
      g.quadraticCurveTo(...P(15, 14), ...P(10, 16)); g.closePath(); g.fill();
      // the tassel
      g.strokeStyle = '#d8c07a'; g.lineWidth = .9 * u;
      for (let i = -1; i <= 1; i++){
        g.beginPath(); g.moveTo(...P(10, 6)); g.lineTo(...P(10 + i * 2.4, 1.6)); g.stroke();
      }
      // the ear: husk first, then the kernels on top of it
      g.fillStyle = '#7ba23f';
      g.beginPath(); g.ellipse(...P(14.2, 12.6), 3.6 * u, 6.4 * u, .22, 0, 7); g.fill();
      g.fillStyle = '#e8b83e';
      g.beginPath(); g.ellipse(...P(14.8, 10.6), 3.1 * u, 5.6 * u, .22, 0, 7); g.fill();
      g.fillStyle = 'rgba(122,82,18,.55)';
      for (let r2 = 0; r2 < 4; r2++){
        for (let c2 = -1; c2 <= 1; c2++){
          g.beginPath();
          g.arc(...P(14.8 + c2 * 1.7 + r2 * .12, 6.6 + r2 * 2.6), .62 * u, 0, 7);
          g.fill();
        }
      }
      g.fillStyle = 'rgba(246,226,160,.75)';
      g.beginPath(); g.ellipse(...P(13.6, 8.4), .9 * u, 2.6 * u, .22, 0, 7); g.fill();
      break;
    }
    case 'lavender': {
      g.strokeStyle = '#8a9a7a'; g.lineWidth = 1.2 * u;
      for (let i = -2; i <= 2; i++){
        const x = 12 + i * 3.2, top = 5 + Math.abs(i) * 1.6;
        g.beginPath(); g.moveTo(...P(x, 22)); g.quadraticCurveTo(...P(x + i * .4, 14), ...P(x + i * .8, top)); g.stroke();
        g.fillStyle = i % 2 ? '#9a6fc8' : '#b18ad8';
        for (let k = 0; k < 5; k++){
          g.beginPath(); g.ellipse(...P(x + i * (.5 + k * .1), top + k * 2.1), 1.5 * u, 1.1 * u, 0, 0, 7); g.fill();
        }
      }
      break;
    }
    case 'sun': {
      g.fillStyle = GOLD; g.beginPath(); g.arc(...P(12, 12), 5 * u, 0, 7); g.fill();
      g.strokeStyle = GOLD2; g.lineWidth = 1.6 * u;
      for (let i = 0; i < 8; i++){
        const a = i * Math.PI / 4;
        g.beginPath(); g.moveTo(...P(12 + Math.cos(a) * 7.4, 12 + Math.sin(a) * 7.4));
        g.lineTo(...P(12 + Math.cos(a) * 10, 12 + Math.sin(a) * 10)); g.stroke();
      }
      break;
    }
    case 'moon': {
      g.fillStyle = '#e7edf7';
      g.beginPath(); g.arc(...P(12, 12), 6.4 * u, 0, 7); g.fill();
      g.fillStyle = 'rgba(120,140,180,.45)';
      g.beginPath(); g.arc(...P(14.4, 10.2), 1.5 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(10.4, 14.6), 1.1 * u, 0, 7); g.fill();
      g.strokeStyle = 'rgba(246,236,216,.55)'; g.lineWidth = 1.2 * u;
      for (let i = 0; i < 4; i++){
        const a = i * Math.PI / 2 + 0.4;
        g.beginPath();
        g.moveTo(...P(12 + Math.cos(a) * 8.4, 12 + Math.sin(a) * 8.4));
        g.lineTo(...P(12 + Math.cos(a) * 10.6, 12 + Math.sin(a) * 10.6));
        g.stroke();
      }
      break;
    }
    case 'mooncloud': {
      g.fillStyle = '#e7edf7';
      g.beginPath(); g.arc(...P(9, 9), 4 * u, 0, 7); g.fill();
      g.fillStyle = '#cfd6e2';
      g.beginPath(); g.arc(...P(14.5, 13), 5 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(18.5, 15.5), 3.4 * u, 0, 7); g.fill();
      round(g, ...P(7, 14), 14 * u, 4.4 * u, 2 * u); g.fill();
      break;
    }
    case 'cloud': {
      g.fillStyle = '#d9d3c4';
      g.beginPath(); g.arc(...P(9, 13), 4.4 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(14.5, 12), 5.4 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(18, 15), 3.4 * u, 0, 7); g.fill();
      round(g, ...P(6, 14), 14 * u, 4.4 * u, 2 * u); g.fill();
      break;
    }
    case 'rain': {
      g.fillStyle = '#b9b3a6';
      g.beginPath(); g.arc(...P(9, 9), 4 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(14, 8.5), 5 * u, 0, 7); g.fill();
      round(g, ...P(6, 9.5), 13 * u, 4 * u, 2 * u); g.fill();
      g.strokeStyle = BLUE; g.lineWidth = 1.6 * u;
      for (let i = 0; i < 3; i++){ g.beginPath(); g.moveTo(...P(8 + i * 4, 15)); g.lineTo(...P(6.5 + i * 4, 21)); g.stroke(); }
      break;
    }
    case 'storm': {
      g.fillStyle = '#8d8878';
      g.beginPath(); g.arc(...P(9, 8.5), 4 * u, 0, 7); g.fill();
      g.beginPath(); g.arc(...P(14.5, 8), 5 * u, 0, 7); g.fill();
      round(g, ...P(6, 9), 13.5 * u, 4 * u, 2 * u); g.fill();
      g.fillStyle = GOLD;
      g.beginPath(); g.moveTo(...P(13, 13)); g.lineTo(...P(9, 19)); g.lineTo(...P(12, 19));
      g.lineTo(...P(10.5, 23)); g.lineTo(...P(16, 16.5)); g.lineTo(...P(12.6, 16.5)); g.closePath(); g.fill();
      break;
    }
    // round 7 (b125): three arcs over a low sun - the rainbow the clock chip names
    case 'rainbow': {
      g.lineWidth = 2.1 * u;
      const bands = ['#d2604a', GOLD, '#7fb4d8'];
      for (let i = 0; i < 3; i++){
        g.strokeStyle = bands[i];
        g.beginPath(); g.arc(...P(12, 17), (9 - i * 2.6) * u, Math.PI, 0); g.stroke();
      }
      g.fillStyle = '#f0d089';
      g.beginPath(); g.arc(...P(12, 17), 1.7 * u, 0, 7); g.fill();
      break;
    }
    // --- round 8 (b133): three icons the skill tree needed ---
    case 'hand': {                       // an open palm, fingers up: gathering
      g.fillStyle = '#e8c9a0';
      round(g, ...P(7, 10), 10 * u, 10 * u, 3 * u); g.fill();
      g.strokeStyle = '#e8c9a0'; g.lineWidth = 2.2 * u;
      for (let i = 0; i < 4; i++){
        g.beginPath(); g.moveTo(...P(8.4 + i * 2.5, 11)); g.lineTo(...P(8.4 + i * 2.5, 5.5 + Math.abs(i - 1.5)));
        g.stroke();
      }
      g.beginPath(); g.moveTo(...P(7, 14)); g.quadraticCurveTo(...P(3.5, 13), ...P(4.5, 17)); g.stroke();
      g.fillStyle = 'rgba(120,80,40,.35)'; round(g, ...P(7.5, 16), 9 * u, 3.4 * u, 1.6 * u); g.fill();
      break;
    }
    case 'magnet': {                     // a horseshoe magnet, poles down: pull
      g.strokeStyle = RED; g.lineWidth = 4 * u;
      g.beginPath(); g.arc(...P(12, 12), 6.4 * u, Math.PI, 0); g.stroke();
      g.beginPath(); g.moveTo(...P(5.6, 12)); g.lineTo(...P(5.6, 18)); g.stroke();
      g.beginPath(); g.moveTo(...P(18.4, 12)); g.lineTo(...P(18.4, 18)); g.stroke();
      g.strokeStyle = CREAM; g.lineWidth = 4 * u;
      g.beginPath(); g.moveTo(...P(5.6, 16.5)); g.lineTo(...P(5.6, 19)); g.stroke();
      g.beginPath(); g.moveTo(...P(18.4, 16.5)); g.lineTo(...P(18.4, 19)); g.stroke();
      break;
    }
    case 'spark': {                      // a four-point star: a combo skill
      g.fillStyle = GOLD2;
      g.beginPath();
      g.moveTo(...P(12, 2)); g.quadraticCurveTo(...P(13.4, 10.6), ...P(22, 12));
      g.quadraticCurveTo(...P(13.4, 13.4), ...P(12, 22));
      g.quadraticCurveTo(...P(10.6, 13.4), ...P(2, 12));
      g.quadraticCurveTo(...P(10.6, 10.6), ...P(12, 2));
      g.closePath(); g.fill();
      g.fillStyle = '#fff6dd'; g.beginPath(); g.arc(...P(12, 12), 2.2 * u, 0, 7); g.fill();
      break;
    }
    default: {
      g.fillStyle = GOLD;
      g.beginPath(); g.arc(...P(12, 12), 7 * u, 0, 7); g.fill();
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.beginPath(); g.arc(...P(12, 12), 3 * u, 0, 7); g.fill();
    }
  }
  g.restore();
}

// The wheat sheaf: the loading logo and the title mark. Nine stalks fanned out of a
// twine tie, each with a few grain heads at the top.
export function drawSheaf(g, s){
  g.save();
  const u = s / 100;
  g.lineCap = 'round';
  for (let i = -4; i <= 4; i++){
    const a = i * 0.17;
    const x = 50 + i * 1.5;
    const topX = 50 + Math.sin(a) * 44, topY = 10 + Math.abs(i) * 4.5;
    g.strokeStyle = i % 2 ? '#d3a63c' : GOLD;
    g.lineWidth = 2.4 * u;
    g.beginPath();
    g.moveTo(x, 94);
    g.quadraticCurveTo(x + (topX - x) * 0.25, 60, topX, topY);
    g.stroke();
    // grain heads along the top third
    g.fillStyle = i % 2 ? GOLD2 : '#fbeec9';
    for (let k = 0; k < 4; k++){
      const t = 0.74 + k * 0.085;
      const px = x + (topX - x) * t, py = 94 + (topY - 94) * t;
      g.beginPath();
      g.ellipse(px, py, 3.4 * u, 1.7 * u, a + (k % 2 ? 0.5 : -0.5), 0, 7);
      g.fill();
    }
  }
  // the twine
  g.strokeStyle = '#8a5a2a'; g.lineWidth = 5.5 * u;
  g.beginPath(); g.moveTo(37, 76); g.quadraticCurveTo(50, 82, 63, 76); g.stroke();
  g.fillStyle = '#6b431f';
  g.beginPath(); g.arc(50, 79, 3.4 * u, 0, 7); g.fill();
  g.restore();
}

// A key badge: gold for one letter, dark brown for a word (LMB, WASD, Space).
export function keySpan(label){
  const t = String(label == null ? 'E' : label);
  return el('span', 'key' + (t.length > 2 ? ' dark' : ''), t);
}

export function iconCanvas(name, size){
  const c = canvas(size, size);
  drawIcon(c.getContext('2d'), name, size);
  return c;
}
