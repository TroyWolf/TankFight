// Shared movement and collision code. The server runs it authoritatively and
// the client runs the exact same code to predict its own tank.
import { TANK_RADIUS, TANK_SPEED, TANK_TURN } from './constants.js';

export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function lerpAngle(a, b, t) {
  return a + angleDiff(b, a) * t;
}

/** Push a circle out of an axis-aligned rect [x, y, w, h]. Returns true on contact. */
export function resolveCircleRect(p, r, rect) {
  const [rx, ry, rw, rh] = rect;
  const cx = Math.max(rx, Math.min(p.x, rx + rw));
  const cy = Math.max(ry, Math.min(p.y, ry + rh));
  let dx = p.x - cx;
  let dy = p.y - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return false;
  if (d2 > 1e-6) {
    const d = Math.sqrt(d2);
    p.x = cx + (dx / d) * r;
    p.y = cy + (dy / d) * r;
  } else {
    // Center is inside the rect: push out along the shallowest axis.
    const left = p.x - rx, right = rx + rw - p.x, top = p.y - ry, bottom = ry + rh - p.y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) p.x = rx - r;
    else if (m === right) p.x = rx + rw + r;
    else if (m === top) p.y = ry - r;
    else p.y = ry + rh + r;
  }
  return true;
}

export function pointInRect(x, y, rect, pad = 0) {
  return x >= rect[0] - pad && x <= rect[0] + rect[2] + pad &&
         y >= rect[1] - pad && y <= rect[1] + rect[3] + pad;
}

/**
 * Collect solid rects for collision: walls plus crates that are still alive.
 */
export function solidsFor(map, crateAlive) {
  const out = map.walls.slice();
  for (let i = 0; i < map.crates.length; i++) {
    if (crateAlive[i]) out.push(map.crates[i]);
  }
  return out;
}

/**
 * Advance one tank by one input step.
 * t: { x, y, hull }   inp: { mx, my } in [-1, 1]
 * The hull turns toward the stick direction (or its reverse, whichever is
 * closer, so the tank can back up), and the tank drives along its hull.
 */
export function moveTank(t, inp, dt, solids, mapW, mapH, speedMul = 1) {
  let mx = inp.mx, my = inp.my;
  let mag = Math.hypot(mx, my);
  if (mag < 0.12) return;
  if (mag > 1) { mx /= mag; my /= mag; mag = 1; }
  const desired = Math.atan2(my, mx);
  let diff = angleDiff(desired, t.hull);
  let dir = 1;
  if (Math.abs(diff) > Math.PI / 2 + 0.15) {
    diff = angleDiff(desired + Math.PI, t.hull);
    dir = -1;
  }
  const maxTurn = TANK_TURN * dt;
  const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
  t.hull = angleDiff(t.hull + turn, 0);
  const remaining = Math.abs(diff - turn);
  const align = Math.max(0, Math.cos(Math.min(remaining, Math.PI / 2)));
  const speed = TANK_SPEED * speedMul * mag * (0.25 + 0.75 * align) * dir;
  const vx = Math.cos(t.hull) * speed * dt;
  const vy = Math.sin(t.hull) * speed * dt;

  const r = TANK_RADIUS;
  t.x += vx;
  for (const s of solids) resolveCircleRect(t, r, s);
  t.y += vy;
  for (const s of solids) resolveCircleRect(t, r, s);
  t.x = Math.max(r, Math.min(mapW - r, t.x));
  t.y = Math.max(r, Math.min(mapH - r, t.y));
}

/** Does the segment from (x1,y1) to (x2,y2) cross any rect? */
export function segmentBlocked(x1, y1, x2, y2, solids) {
  for (const s of solids) {
    if (segmentHitsRect(x1, y1, x2, y2, s)) return true;
  }
  return false;
}

export function segmentHitsRect(x1, y1, x2, y2, rect) {
  // Liang-Barsky clipping
  const [rx, ry, rw, rh] = rect;
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - rx, rx + rw - x1, y1 - ry, ry + rh - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
    }
  }
  return true;
}

/** Small seeded RNG (mulberry32), used for maps so client and server agree. */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
