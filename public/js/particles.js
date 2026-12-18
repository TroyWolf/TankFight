// Pooled particle system with pre-rendered sprites (cheap on phones).

const POOL = 900;

function makeSprite(size, stops) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export const SPRITES = {
  glow: makeSprite(64, [[0, 'rgba(255,255,240,1)'], [0.25, 'rgba(255,220,120,0.9)'], [0.6, 'rgba(255,120,30,0.35)'], [1, 'rgba(255,60,0,0)']]),
  smoke: makeSprite(64, [[0, 'rgba(70,70,70,0.75)'], [0.55, 'rgba(60,60,60,0.35)'], [1, 'rgba(50,50,50,0)']]),
  lightSmoke: makeSprite(64, [[0, 'rgba(220,220,215,0.6)'], [0.55, 'rgba(200,200,195,0.25)'], [1, 'rgba(200,200,195,0)']]),
  white: makeSprite(64, [[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]),
};

const tintCache = new Map();
export function tintedGlow(color) {
  let s = tintCache.get(color);
  if (!s) {
    s = makeSprite(64, [[0, 'rgba(255,255,255,1)'], [0.3, color], [1, 'rgba(0,0,0,0)']]);
    tintCache.set(color, s);
  }
  return s;
}

const dustCache = new Map();
function dustSprite(color) {
  let s = dustCache.get(color);
  if (!s) {
    s = makeSprite(48, [[0, color], [1, 'rgba(0,0,0,0)']]);
    dustCache.set(color, s);
  }
  return s;
}

// kinds
const SMOKE = 0, FIRE = 1, SPARK = 2, DEBRIS = 3, RING = 4, FLASH = 5, DUST = 6, GLOW = 7;

export class Particles {
  constructor() {
    this.pool = [];
    for (let i = 0; i < POOL; i++) this.pool.push({ life: 0 });
    this.cursor = 0;
    this.budget = 1; // scaled down if frame rate drops
  }

  spawn(kind, x, y, vx, vy, life, size, opts = {}) {
    const p = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % POOL;
    p.kind = kind; p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.life = life; p.max = life; p.size = size;
    p.grow = opts.grow ?? 0;
    p.drag = opts.drag ?? 2;
    p.color = opts.color ?? '#fff';
    p.sprite = opts.sprite ?? null;
    p.rot = opts.rot ?? Math.random() * 6.28;
    p.spin = opts.spin ?? 0;
    p.alpha = opts.alpha ?? 1;
    p.len = opts.len ?? 1;
    return p;
  }

  update(dt) {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vy *= d;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.size += p.grow * dt;
      p.rot += p.spin * dt;
    }
  }

  draw(ctx) {
    // Normal-blend pass
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      const t = p.life / p.max;
      if (p.kind === SMOKE || p.kind === DUST) {
        ctx.globalAlpha = Math.min(1, t * 1.5) * p.alpha;
        const s = p.size;
        ctx.drawImage(p.sprite || SPRITES.smoke, p.x - s, p.y - s, s * 2, s * 2);
      } else if (p.kind === DEBRIS) {
        ctx.globalAlpha = Math.min(1, t * 3);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
        ctx.restore();
      }
    }
    // Additive pass
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      const t = p.life / p.max;
      if (p.kind === FIRE || p.kind === FLASH || p.kind === GLOW) {
        ctx.globalAlpha = (p.kind === FIRE ? t * t : t) * p.alpha;
        const s = p.size;
        ctx.drawImage(p.sprite || SPRITES.glow, p.x - s, p.y - s, s * 2, s * 2);
      } else if (p.kind === SPARK) {
        ctx.globalAlpha = t;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.035 * p.len, p.y - p.vy * 0.035 * p.len);
        ctx.stroke();
      } else if (p.kind === RING) {
        ctx.globalAlpha = t * p.alpha;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2 + 6 * t;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  // ------------------------------------------------------------ effects

  muzzle(x, y, angle, big = false) {
    const c = Math.cos(angle), s = Math.sin(angle);
    this.spawn(FLASH, x + c * 6, y + s * 6, 0, 0, 0.08, big ? 30 : 22);
    for (let i = 0; i < 4; i++) {
      const sp = 40 + Math.random() * 80;
      const a = angle + (Math.random() - 0.5) * 0.8;
      this.spawn(SMOKE, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.6 + Math.random() * 0.4, 6 + Math.random() * 5,
        { grow: 22, drag: 3, sprite: SPRITES.lightSmoke, alpha: 0.7 });
    }
    for (let i = 0; i < 3; i++) {
      const a = angle + (Math.random() - 0.5) * 0.5;
      const sp = 300 + Math.random() * 200;
      this.spawn(SPARK, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.12, 2, { color: '#ffe08a', drag: 6 });
    }
  }

  explosion(x, y, scale = 1) {
    this.spawn(FLASH, x, y, 0, 0, 0.18, 90 * scale);
    this.spawn(RING, x, y, 0, 0, 0.45, 10, { grow: 260 * scale, drag: 0, color: '#fff3c4', alpha: 0.8 });
    const n = Math.round(14 * scale * this.budget);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, sp = Math.random() * 160 * scale;
      this.spawn(FIRE, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.4 + Math.random() * 0.4, (18 + Math.random() * 22) * scale, { grow: 20, drag: 3 });
    }
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, sp = 30 + Math.random() * 110 * scale;
      this.spawn(SMOKE, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 1.2 + Math.random() * 1.2, (14 + Math.random() * 16) * scale, { grow: 30, drag: 1.8 });
    }
    for (let i = 0; i < n * 1.4; i++) {
      const a = Math.random() * 6.28, sp = 250 + Math.random() * 500 * scale;
      this.spawn(SPARK, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.3 + Math.random() * 0.4, 2.5, { color: Math.random() < 0.5 ? '#ffd54f' : '#ff8a3d', drag: 3, len: 1.5 });
    }
  }

  tankDebris(x, y, color) {
    for (let i = 0; i < 14 * this.budget; i++) {
      const a = Math.random() * 6.28, sp = 150 + Math.random() * 350;
      this.spawn(DEBRIS, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.8 + Math.random() * 0.8, 5 + Math.random() * 8,
        { color: Math.random() < 0.5 ? color : '#333', drag: 3, spin: (Math.random() - 0.5) * 20 });
    }
  }

  impact(x, y, what, dustColor) {
    if (what === 1) {
      // metal hit
      this.spawn(FLASH, x, y, 0, 0, 0.1, 26);
      for (let i = 0; i < 8; i++) {
        const a = Math.random() * 6.28, sp = 150 + Math.random() * 300;
        this.spawn(SPARK, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.25, 2, { color: '#fff0b0', drag: 5 });
      }
      this.spawn(SMOKE, x, y, 0, 0, 0.7, 10, { grow: 25 });
    } else if (what === 2) {
      // wood
      for (let i = 0; i < 7; i++) {
        const a = Math.random() * 6.28, sp = 80 + Math.random() * 200;
        this.spawn(DEBRIS, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.5 + Math.random() * 0.4, 4 + Math.random() * 4,
          { color: Math.random() < 0.5 ? '#b07a42' : '#7a5228', drag: 4, spin: 14 });
      }
      this.spawn(FLASH, x, y, 0, 0, 0.07, 16);
    } else if (what === 0) {
      // concrete / ground
      this.spawn(FLASH, x, y, 0, 0, 0.07, 18);
      for (let i = 0; i < 5; i++) {
        const a = Math.random() * 6.28, sp = 60 + Math.random() * 160;
        this.spawn(DUST, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.5 + Math.random() * 0.4, 8 + Math.random() * 6,
          { grow: 18, drag: 4, sprite: dustSprite(dustColor), alpha: 0.9 });
      }
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * 6.28, sp = 150 + Math.random() * 200;
        this.spawn(SPARK, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.18, 1.6, { color: '#ffe9a8', drag: 5 });
      }
    }
  }

  crateBurst(x, y) {
    this.spawn(FLASH, x, y, 0, 0, 0.12, 40);
    for (let i = 0; i < 18 * this.budget; i++) {
      const a = Math.random() * 6.28, sp = 100 + Math.random() * 320;
      this.spawn(DEBRIS, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.7 + Math.random() * 0.6, 6 + Math.random() * 9,
        { color: ['#b07a42', '#8a5a2b', '#d19a5c'][i % 3], drag: 3.5, spin: (Math.random() - 0.5) * 24 });
    }
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * 6.28, sp = 40 + Math.random() * 60;
      this.spawn(SMOKE, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.9, 14, { grow: 26, sprite: SPRITES.lightSmoke, alpha: 0.8 });
    }
  }

  dust(x, y, color) {
    this.spawn(DUST, x + (Math.random() - 0.5) * 20, y + (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30,
      0.7 + Math.random() * 0.5, 6 + Math.random() * 5, { grow: 16, drag: 2, sprite: dustSprite(color), alpha: 0.55 });
  }

  wreckSmoke(x, y) {
    this.spawn(SMOKE, x + (Math.random() - 0.5) * 20, y + (Math.random() - 0.5) * 20, 10 + Math.random() * 20, -10 - Math.random() * 25,
      1.6 + Math.random(), 10 + Math.random() * 8, { grow: 22, drag: 0.6, alpha: 0.85 });
    if (Math.random() < 0.5) {
      this.spawn(FIRE, x + (Math.random() - 0.5) * 18, y + (Math.random() - 0.5) * 18, 0, -20, 0.35, 10 + Math.random() * 8, { grow: 6 });
    }
  }

  missileTrail(x, y) {
    this.spawn(SMOKE, x, y, (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20, 0.7, 5, { grow: 18, drag: 1, sprite: SPRITES.lightSmoke, alpha: 0.8 });
    this.spawn(FIRE, x, y, 0, 0, 0.12, 9);
  }

  burst(x, y, color, n = 16) {
    const sprite = tintedGlow(color);
    this.spawn(RING, x, y, 0, 0, 0.5, 14, { grow: 120, drag: 0, color, alpha: 1 });
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28, sp = 120 + Math.random() * 120;
      this.spawn(GLOW, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 0.5 + Math.random() * 0.3, 8, { drag: 3, sprite });
    }
  }

  spawnRing(x, y) {
    this.spawn(RING, x, y, 0, 0, 0.6, 70, { grow: -100, drag: 0, color: '#9ff3ff', alpha: 1 });
    this.spawn(RING, x, y, 0, 0, 0.8, 90, { grow: -110, drag: 0, color: '#ffffff', alpha: 0.6 });
    this.spawn(FLASH, x, y, 0, 0, 0.3, 60, { sprite: tintedGlow('#40c4ff') });
  }

  shieldPing(x, y) {
    this.spawn(RING, x, y, 0, 0, 0.3, 36, { grow: 40, drag: 0, color: '#80deff', alpha: 1 });
  }
}
