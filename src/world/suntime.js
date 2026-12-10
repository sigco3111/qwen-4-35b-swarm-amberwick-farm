// suntime.js - owner: land
// t (0 midnight, .25 sunrise, .5 noon, .635 golden hour, .92 night) -> sun elevation and
// direction. Shared by light.js and sky.js so the sun disc and the light can never disagree.
// +X east, -Z north, so the sun rises at +X, crosses the south (+Z) and sets at -X.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// elevation of the sun in degrees at fractions of the day
const KEYS = [
  [0.00, -42], [0.16, -22], [0.21, -6], [0.25, 3.5], [0.30, 16], [0.40, 47],
  [0.50, 63], [0.58, 26], [0.635, 11], [0.68, 3], [0.735, -3], [0.80, -11],
  [0.88, -26], [1.00, -42],
];

const DEG = Math.PI / 180;

/** Sun elevation in degrees for a time of day. */
export function sunElevation(t) {
  t = t - Math.floor(t);
  for (let i = 1; i < KEYS.length; i++) {
    if (t <= KEYS[i][0]) {
      const a = KEYS[i - 1], b = KEYS[i];
      const k = (t - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * k;
    }
  }
  return KEYS[KEYS.length - 1][1];
}

/** 0 at night, 1 with the sun well up. Used for light colour, fog and sky. */
export function daylight(t) {
  const e = sunElevation(t);
  return clamp((e + 5) / 13, 0, 1);
}

/** How dark it is: 0 day, 1 full night. */
export function nightness(t) {
  const e = sunElevation(t);
  return clamp((-e - 1) / 12, 0, 1);
}

const _d = { x: 0, y: 1, z: 0 };
/** Unit vector pointing from the ground towards the sun (or the moon, at night). */
export function sunDirection(t, out) {
  const o = out || _d;
  const e = sunElevation(t) * DEG;
  const u = clamp((t - Math.floor(t) - 0.25) / 0.51, -0.4, 1.4);
  const az = Math.PI * u;                       // 0 = east, PI = west, PI/2 = south
  const ce = Math.cos(e);
  o.x = Math.cos(az) * ce;
  o.y = Math.sin(e);
  o.z = Math.sin(az) * ce;
  return o;
}

/** Phase name, matching DESIGN section 12. */
export function phaseName(t) {
  if (t < 0.20 || t >= 0.80) return 'night';
  if (t < 0.28) return 'dawn';
  if (t < 0.42) return 'morning';
  if (t < 0.58) return 'noon';
  if (t < 0.72) return 'golden';
  return 'sunset';
}