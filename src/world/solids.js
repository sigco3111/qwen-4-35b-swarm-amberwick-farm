// solids.js - owner: land
// The collision world: axis-aligned boxes plus a few circles for tree trunks. farmer calls
// collide() every frame for the player, every animal and every machine, so this is a flat loop
// over preallocated arrays with no allocation at all.
export const solids = [];      // { x, z, hw, hd, kind }
export const circles = [];     // { x, z, r, kind }
export const indoors = [];     // { x, z, hw, hd } rooms you can stand in
export const debugSolids = []; // for the minimap: { x, z, w, d, kind }

export function clearSolids() {
  solids.length = 0; circles.length = 0; indoors.length = 0; debugSolids.length = 0;
}

/** Add a solid box. x,z = centre, w,d = full size. */
export function addSolid(x, z, w, d, kind = 'building') {
  const hw = w / 2, hd = d / 2;
  solids.push({ x, z, hw, hd, kind });
  debugSolids.push({ x, z, w, d, kind });
  return hw;
}

/** Add a solid circle (tree trunks, well, lamp post). */
export function addCircle(x, z, r, kind = 'tree') {
  circles.push({ x, z, r, kind });
  debugSolids.push({ x, z, w: r * 2, d: r * 2, kind });
  return r;
}

/** A room you can walk inside: counted by isIndoor(). */
export function addIndoor(x, z, w, d) {
  indoors.push({ x, z, hw: w / 2, hd: d / 2 });
}

/**
 * Push a position out of every solid, in place. No allocation, cheapest test first.
 * pos = { x, y, z }.
 */
export function collide(pos, radius) {
  const r = radius || 0.4;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    const dx = pos.x - s.x;
    if (dx > s.hw + r || dx < -(s.hw + r)) continue;
    const dz = pos.z - s.z;
    if (dz > s.hd + r || dz < -(s.hd + r)) continue;
    const px = s.hw + r - Math.abs(dx);
    const pz = s.hd + r - Math.abs(dz);
    if (px < pz) pos.x = s.x + (dx >= 0 ? s.hw + r : -(s.hw + r));
    else pos.z = s.z + (dz >= 0 ? s.hd + r : -(s.hd + r));
  }
  for (let i = 0; i < circles.length; i++) {
    const c = circles[i];
    const dx = pos.x - c.x, dz = pos.z - c.z;
    const rr = c.r + r;
    const d2 = dx * dx + dz * dz;
    if (d2 >= rr * rr || d2 < 1e-9) continue;
    const d = Math.sqrt(d2);
    pos.x = c.x + (dx / d) * rr;
    pos.z = c.z + (dz / d) * rr;
  }
  return pos;
}

/** True inside the farmhouse or the barn (farmer, audio and weather ask this). */
export function isIndoor(pos) {
  for (let i = 0; i < indoors.length; i++) {
    const b = indoors[i];
    if (pos.x > b.x - b.hw && pos.x < b.x + b.hw && pos.z > b.z - b.hd && pos.z < b.z + b.hd) return true;
  }
  return false;
}