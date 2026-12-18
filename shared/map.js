// Seeded arena generator. Arenas are mirrored on both axes so no spawn
// corner has an advantage.
import { rng } from './physics.js';

export const THEMES = ['desert', 'grass', 'snow'];

function overlaps(a, b, pad) {
  return a[0] - pad < b[0] + b[2] && a[0] + a[2] + pad > b[0] &&
         a[1] - pad < b[1] + b[3] && a[1] + a[3] + pad > b[1];
}

export function generateMap(seed, playerCount = 8) {
  const R = rng(seed);
  const big = playerCount > 9;
  const W = big ? 3200 : 2600;
  const H = big ? 2000 : 1640;
  const HW = W / 2, HH = H / 2;
  const PAD = 72; // free corridor between obstacles (tank is 52 wide)

  const quadWalls = [];
  const quadCrates = [];
  const all = [];
  const fits = (r, pad = PAD) => {
    if (r[0] < 110 || r[1] < 110 || r[0] + r[2] > HW - 50 || r[1] + r[3] > HH - 50) return false;
    for (const o of all) if (overlaps(r, o, pad)) return false;
    return true;
  };

  // Center feature (spans the mirror lines, so placed directly in full coordinates)
  const centerWalls = [];
  const centerStyle = Math.floor(R() * 3);
  if (centerStyle === 0) {
    const s = 90, g = 70;
    centerWalls.push([HW - g - s, HH - g - s, s, s, 1], [HW + g, HH - g - s, s, s, 1],
                     [HW - g - s, HH + g, s, s, 1], [HW + g, HH + g, s, s, 1]);
  } else if (centerStyle === 1) {
    centerWalls.push([HW - 18, HH - 150, 36, 300, 0], [HW - 230, HH - 18, 140, 36, 0], [HW + 90, HH - 18, 140, 36, 0]);
  } else {
    centerWalls.push([HW - 60, HH - 60, 120, 120, 1]);
  }
  // Reserve central area in quadrant space
  all.push([HW - 300, HH - 220, 300, 220]);

  const tries = big ? 260 : 200;
  for (let i = 0; i < tries; i++) {
    const roll = R();
    let r;
    if (roll < 0.35) {
      const len = 160 + Math.floor(R() * 5) * 50;
      r = R() < 0.5
        ? [110 + R() * (HW - 300), 110 + R() * (HH - 200), len, 36, 0]
        : [110 + R() * (HW - 200), 110 + R() * (HH - 300), 36, len, 0];
      if (quadWalls.length < (big ? 9 : 7) && fits(r)) { quadWalls.push(r); all.push(r); }
    } else if (roll < 0.55) {
      const s = R() < 0.6 ? 80 : 110;
      r = [110 + R() * (HW - 220), 110 + R() * (HH - 220), s, s, 1];
      if (quadWalls.length < (big ? 13 : 10) && fits(r)) { quadWalls.push(r); all.push(r); }
    } else {
      // Crate cluster
      const cs = 54;
      const n = 1 + Math.floor(R() * 3);
      const horiz = R() < 0.5;
      const x = 110 + R() * (HW - 280), y = 110 + R() * (HH - 280);
      const bound = horiz ? [x, y, cs * n, cs] : [x, y, cs, cs * n];
      if (quadCrates.length < (big ? 12 : 9) && fits(bound)) {
        for (let k = 0; k < n; k++) {
          quadCrates.push(horiz ? [x + k * cs, y, cs, cs] : [x, y + k * cs, cs, cs]);
        }
        all.push(bound);
      }
    }
  }

  // Spawns in the quadrant
  const quadSpawns = [];
  for (let i = 0; i < 400 && quadSpawns.length < 4; i++) {
    const x = 90 + R() * (HW - 180), y = 90 + R() * (HH - 180);
    const probe = [x - 45, y - 45, 90, 90];
    let ok = true;
    for (const o of all) if (overlaps(probe, o, 20)) { ok = false; break; }
    for (const s of quadSpawns) if (Math.hypot(s[0] - x, s[1] - y) < 260) { ok = false; break; }
    if (ok) quadSpawns.push([Math.round(x), Math.round(y)]);
  }
  if (quadSpawns.length === 0) quadSpawns.push([80, 80]);

  const mirror = (r, mx, my) => [
    mx ? W - r[0] - r[2] : r[0],
    my ? H - r[1] - r[3] : r[1],
    r[2], r[3], r[4],
  ];
  const walls = [...centerWalls];
  const crates = [];
  const spawns = [];
  for (const [mx, my] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    for (const r of quadWalls) walls.push(mirror(r, mx, my).map(Math.round));
    for (const r of quadCrates) crates.push(mirror(r, mx, my).slice(0, 4).map(Math.round));
    for (const s of quadSpawns) spawns.push([mx ? W - s[0] : s[0], my ? H - s[1] : s[1]]);
  }

  return {
    seed,
    w: W,
    h: H,
    theme: THEMES[Math.floor(R() * THEMES.length)],
    walls,
    crates,
    spawns,
  };
}
