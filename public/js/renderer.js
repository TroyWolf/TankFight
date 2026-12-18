// Canvas renderer: terrain, obstacles, tanks, projectiles and effects.
import { rng } from '/shared/physics.js';
import { POWER_INFO, F_SHIELD, F_SPAWN, F_ALIVE, TANK_HP } from '/shared/constants.js';
import { SPRITES, tintedGlow } from './particles.js';

export const THEMES = {
  desert: {
    base: '#cfae74', patches: ['#c29f63', '#dcbd86', '#b8945a', '#d7b47a'], speck: ['#9e7d4a', '#e8d09e', '#a98552'],
    track: 'rgba(90,62,30,0.2)', dust: 'rgba(214,186,136,0.85)', void: '#5c4a2c',
    wall: '#a09b8c', wallTop: '#bcb8aa', wallDark: '#77736a', block: '#948e7e', blockTop: '#aba595',
  },
  grass: {
    base: '#64903b', patches: ['#5a8434', '#75a248', '#4e7a2c', '#6c9840'], speck: ['#3f6322', '#8fbe5c', '#557f2f'],
    track: 'rgba(55,42,20,0.22)', dust: 'rgba(150,128,86,0.75)', void: '#2c3f1a',
    wall: '#929590', wallTop: '#adb0aa', wallDark: '#6a6d68', block: '#878a84', blockTop: '#a2a59f',
  },
  snow: {
    base: '#e7eef4', patches: ['#d9e3ec', '#f6fafd', '#ccd8e3', '#e1e9f0'], speck: ['#b6c4d0', '#ffffff', '#c3d0db'],
    track: 'rgba(100,122,145,0.22)', dust: 'rgba(255,255,255,0.95)', void: '#5d6f80',
    wall: '#8d949b', wallTop: '#a5acb3', wallDark: '#666d74', block: '#838a91', blockTop: '#9ba2a9', snow: true,
  },
};

// ------------------------------------------------------------ color helpers
const shadeCache = new Map();
export function shade(hex, amt) {
  const key = hex + amt;
  let v = shadeCache.get(key);
  if (v) return v;
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) { r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt; }
  else { r *= 1 + amt; g *= 1 + amt; b *= 1 + amt; }
  v = `rgb(${r | 0},${g | 0},${b | 0})`;
  shadeCache.set(key, v);
  return v;
}
function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ------------------------------------------------------------ tank drawing
/**
 * Draw a tank centered at (x, y). o: { hull, turret, color, tread, recoil, flash, dead }
 */
export function drawTank(ctx, x, y, o) {
  const color = o.dead ? '#3b342e' : o.color;
  const hull = o.hull;
  const tread = o.tread || 0;
  const recoil = o.recoil || 0;

  // Shadow
  ctx.save();
  ctx.translate(x + 5, y + 7);
  ctx.rotate(hull);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  rr(ctx, -32, -25, 64, 50, 9);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(hull);

  // Treads
  const treadCol = o.dead ? '#1c1a18' : '#262626';
  const linkCol = o.dead ? '#2b2826' : '#505050';
  for (const ty of [-25, 12]) {
    ctx.fillStyle = treadCol;
    rr(ctx, -31, ty, 62, 13, 4);
    ctx.fill();
    ctx.fillStyle = linkCol;
    const ph = ((tread % 7) + 7) % 7;
    for (let lx = -30 + ph; lx < 29; lx += 7) ctx.fillRect(lx, ty + 1.5, 2.6, 10);
  }

  // Hull
  ctx.fillStyle = shade(color, -0.3);
  rr(ctx, -27, -16, 54, 32, 6);
  ctx.fill();
  ctx.fillStyle = color;
  rr(ctx, -25, -13, 50, 26, 5);
  ctx.fill();
  // Top light
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  rr(ctx, -23, -12, 46, 10, 4);
  ctx.fill();
  // Front glacis & rear deck detail
  ctx.fillStyle = shade(color, 0.22);
  ctx.fillRect(18, -12, 5, 24);
  ctx.fillStyle = shade(color, -0.4);
  ctx.fillRect(-25, -9, 3, 5);
  ctx.fillRect(-25, 4, 3, 5);
  ctx.fillStyle = shade(color, -0.18);
  ctx.fillRect(-18, -10, 2, 20);
  ctx.fillRect(-13, -10, 2, 20);

  // Turret
  ctx.rotate(o.turret - hull + (o.dead ? 0.6 : 0));
  ctx.fillStyle = shade(color, -0.45);
  ctx.fillRect(4 - recoil, -4, 31, 8);
  ctx.fillStyle = shade(color, -0.15);
  ctx.fillRect(4 - recoil, -4, 31, 2.5);
  ctx.fillStyle = shade(color, -0.55);
  ctx.fillRect(32 - recoil, -5.5, 7, 11);
  ctx.fillStyle = shade(color, -0.35);
  ctx.beginPath(); ctx.arc(0, 0, 14.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = shade(color, 0.05);
  ctx.beginPath(); ctx.arc(-1, -1, 12.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath(); ctx.arc(-4, -4, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = shade(color, -0.4);
  ctx.beginPath(); ctx.arc(-5, 2, 4, 0, Math.PI * 2); ctx.fill();

  if (o.flash > 0) {
    ctx.globalAlpha = Math.min(1, o.flash) * 0.75;
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill();
    ctx.rotate(-(o.turret - hull));
    rr(ctx, -27, -16, 54, 32, 6); ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// ------------------------------------------------------------ power-up icons
export function drawPowerIcon(ctx, type, s = 10) {
  ctx.save();
  ctx.scale(s / 10, s / 10);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  switch (type) {
    case 1: // triple
      for (const dx of [-6, 0, 6]) { rr(ctx, dx - 1.8, -6 + Math.abs(dx) * 0.4, 3.6, 11, 1.8); ctx.fill(); }
      break;
    case 2: // rapid: bolt
      ctx.beginPath();
      ctx.moveTo(2, -9); ctx.lineTo(-5, 1); ctx.lineTo(0, 1); ctx.lineTo(-2, 9); ctx.lineTo(5, -2); ctx.lineTo(0, -2); ctx.closePath();
      ctx.fill();
      break;
    case 3: // shield
      ctx.beginPath();
      ctx.moveTo(0, -8); ctx.lineTo(7, -5); ctx.quadraticCurveTo(7, 5, 0, 9); ctx.quadraticCurveTo(-7, 5, -7, -5); ctx.closePath();
      ctx.fill();
      break;
    case 4: // speed chevrons
      ctx.beginPath();
      ctx.moveTo(-7, -6); ctx.lineTo(-1, 0); ctx.lineTo(-7, 6);
      ctx.moveTo(0, -6); ctx.lineTo(6, 0); ctx.lineTo(0, 6);
      ctx.stroke();
      break;
    case 5: // repair cross
      ctx.fillRect(-2.5, -8, 5, 16);
      ctx.fillRect(-8, -2.5, 16, 5);
      break;
    case 6: // missile
      ctx.rotate(-Math.PI / 4);
      rr(ctx, -2.5, -6, 5, 12, 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-2.5, -6); ctx.lineTo(0, -10); ctx.lineTo(2.5, -6); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-2.5, 3); ctx.lineTo(-5.5, 8); ctx.lineTo(-2.5, 6); ctx.moveTo(2.5, 3); ctx.lineTo(5.5, 8); ctx.lineTo(2.5, 6); ctx.fill();
      break;
  }
  ctx.restore();
}

// ------------------------------------------------------------ renderer
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { x: 0, y: 0 };
    this.scale = 1;
    this.shakeAmt = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.map = null;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    // World units visible: about 620 tall on a phone in landscape.
    this.scale = Math.min(1.6, Math.min(this.h / 620, this.w / 1050));
  }

  setMap(map) {
    this.map = map;
    this.theme = THEMES[map.theme] || THEMES.desert;
    this.buildGround();
    this.tracks = document.createElement('canvas');
    this.tracks.width = Math.ceil(map.w / 2);
    this.tracks.height = Math.ceil(map.h / 2);
    this.tctx = this.tracks.getContext('2d');
    this.tctx.scale(0.5, 0.5);
    this.lastFade = performance.now();
  }

  buildGround() {
    const map = this.map, T = this.theme;
    const R = rng(map.seed ^ 0x5bd1e995);
    const c = document.createElement('canvas');
    c.width = map.w; c.height = map.h;
    const g = c.getContext('2d');
    g.fillStyle = T.base;
    g.fillRect(0, 0, map.w, map.h);
    const area = map.w * map.h;

    // Soft color patches
    for (let i = 0; i < area / 26000; i++) {
      const x = R() * map.w, y = R() * map.h, r = 60 + R() * 240;
      const col = T.patches[Math.floor(R() * T.patches.length)];
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, rgba(col, 0.55));
      grad.addColorStop(1, rgba(col, 0));
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Specks and grit
    for (let i = 0; i < area / 220; i++) {
      g.globalAlpha = 0.12 + R() * 0.3;
      g.fillStyle = T.speck[Math.floor(R() * T.speck.length)];
      const s = 1 + R() * 2.5;
      g.fillRect(R() * map.w, R() * map.h, s, s);
    }
    g.globalAlpha = 1;

    // Grass blades
    if (map.theme === 'grass') {
      g.lineWidth = 1.5;
      for (let i = 0; i < area / 900; i++) {
        const x = R() * map.w, y = R() * map.h;
        g.strokeStyle = R() < 0.5 ? 'rgba(40,70,20,0.35)' : 'rgba(150,200,90,0.3)';
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (R() - 0.5) * 6, y - 4 - R() * 5); g.stroke();
      }
    }
    // Snow drifts
    if (map.theme === 'snow') {
      for (let i = 0; i < area / 40000; i++) {
        const x = R() * map.w, y = R() * map.h;
        g.fillStyle = 'rgba(255,255,255,0.55)';
        g.beginPath(); g.ellipse(x, y, 40 + R() * 80, 12 + R() * 20, R() * 3, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(150,170,195,0.18)';
        g.beginPath(); g.ellipse(x + 6, y + 8, 40 + R() * 60, 6 + R() * 8, 0, 0, Math.PI * 2); g.fill();
      }
    }

    // Decorations
    const n = area / 32000;
    for (let i = 0; i < n; i++) {
      const x = R() * map.w, y = R() * map.h;
      const kind = R();
      if (kind < 0.18) this.decorCrater(g, x, y, 14 + R() * 22, R);
      else if (kind < 0.5) this.decorRock(g, x, y, 6 + R() * 12, R);
      else this.decorPlant(g, x, y, R);
    }

    // Map edge: darker rim to frame the arena
    const edge = 40;
    for (const [x, y, w, h, x0, y0, x1, y1] of [
      [0, 0, map.w, edge, 0, 0, 0, edge], [0, map.h - edge, map.w, edge, 0, map.h, 0, map.h - edge],
      [0, 0, edge, map.h, 0, 0, edge, 0], [map.w - edge, 0, edge, map.h, map.w, 0, map.w - edge, 0],
    ]) {
      const grad = g.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, 'rgba(0,0,0,0.25)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(x, y, w, h);
    }
    this.ground = c;
    this.gctx = g;
  }

  decorCrater(g, x, y, r, R) {
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.beginPath(); g.arc(x, y, r * 1.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.beginPath(); g.arc(x + 2, y + 2, r * 0.8, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.15)';
    g.lineWidth = 3;
    g.beginPath(); g.arc(x, y, r, Math.PI * 0.9, Math.PI * 1.7); g.stroke();
  }

  decorRock(g, x, y, r, R) {
    const snow = this.theme.snow;
    const base = this.map.theme === 'desert' ? '#a8895e' : '#8a8a86';
    const pts = [];
    const k = 6 + Math.floor(R() * 3);
    for (let i = 0; i < k; i++) {
      const a = (i / k) * Math.PI * 2, rr2 = r * (0.7 + R() * 0.4);
      pts.push([Math.cos(a) * rr2, Math.sin(a) * rr2]);
    }
    const poly = (ox, oy, s) => {
      g.beginPath();
      pts.forEach(([px, py], i) => (i ? g.lineTo(x + ox + px * s, y + oy + py * s) : g.moveTo(x + ox + px * s, y + oy + py * s)));
      g.closePath();
    };
    g.fillStyle = 'rgba(0,0,0,0.25)'; poly(3, 4, 1); g.fill();
    g.fillStyle = shade(base, -0.2); poly(0, 0, 1); g.fill();
    g.fillStyle = snow ? '#f4f8fb' : shade(base, 0.15); poly(-r * 0.15, -r * 0.15, 0.65); g.fill();
  }

  decorPlant(g, x, y, R) {
    const theme = this.map.theme;
    if (theme === 'snow') {
      // Little pine seen from above
      const r = 12 + R() * 10;
      g.fillStyle = 'rgba(0,0,0,0.2)';
      g.beginPath(); g.arc(x + 5, y + 6, r, 0, Math.PI * 2); g.fill();
      for (let l = 0; l < 3; l++) {
        const rl = r * (1 - l * 0.3);
        g.fillStyle = shade('#2f5d3a', l * 0.12);
        g.beginPath();
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2 + l * 0.3, d = i % 2 ? rl * 0.6 : rl;
          i ? g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d) : g.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
        }
        g.fill();
      }
      g.fillStyle = 'rgba(255,255,255,0.8)';
      for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(x + (R() - 0.5) * r, y + (R() - 0.5) * r, 2 + R() * 2, 0, Math.PI * 2); g.fill(); }
      return;
    }
    const greens = theme === 'desert' ? ['#7d8a3e', '#93a04a', '#6a7535'] : ['#3f7a2a', '#4f9234', '#356a22'];
    const r = 6 + R() * 8;
    const blobs = 3 + Math.floor(R() * 4);
    g.fillStyle = 'rgba(0,0,0,0.2)';
    g.beginPath(); g.arc(x + 4, y + 5, r * 1.4, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < blobs; i++) {
      const a = R() * 6.28, d = R() * r * 0.8;
      g.fillStyle = greens[i % greens.length];
      g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, r * (0.6 + R() * 0.5), 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.15)';
    g.beginPath(); g.arc(x - r * 0.3, y - r * 0.3, r * 0.4, 0, Math.PI * 2); g.fill();
    if (theme === 'grass' && R() < 0.4) {
      const fc = ['#ffeb3b', '#ff80ab', '#ffffff', '#b388ff'][Math.floor(R() * 4)];
      g.fillStyle = fc;
      for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(x + (R() - 0.5) * r * 3, y + (R() - 0.5) * r * 3, 1.8, 0, Math.PI * 2); g.fill(); }
    }
  }

  // ------------------------------------------------------------ decals
  stampTrack(x, y, hull) {
    if (!this.tctx) return;
    const g = this.tctx;
    g.save();
    g.translate(x, y);
    g.rotate(hull);
    g.fillStyle = this.theme.track;
    g.fillRect(-3, -24, 6, 11);
    g.fillRect(-3, 13, 6, 11);
    g.restore();
  }

  scorch(x, y, r = 50) {
    if (!this.gctx) return;
    const g = this.gctx;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(20,15,10,0.6)');
    grad.addColorStop(0.6, 'rgba(30,22,15,0.35)');
    grad.addColorStop(1, 'rgba(30,22,15,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(15,10,5,0.3)';
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * 6.28, d = r * (0.4 + Math.random() * 0.5);
      g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 4 + Math.random() * 8, 0, Math.PI * 2); g.fill();
    }
  }

  fadeTracks(now) {
    if (!this.tctx || now - this.lastFade < 1200) return;
    this.lastFade = now;
    const g = this.tctx;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,0.07)';
    g.fillRect(0, 0, this.tracks.width, this.tracks.height);
    g.restore();
  }

  // ------------------------------------------------------------ camera
  follow(x, y, dt, snap = false) {
    const k = snap ? 1 : 1 - Math.exp(-8 * dt);
    this.cam.x += (x - this.cam.x) * k;
    this.cam.y += (y - this.cam.y) * k;
    if (this.map) {
      const vw = this.w / this.scale, vh = this.h / this.scale;
      const m = 140;
      if (vw < this.map.w + m * 2) this.cam.x = Math.max(vw / 2 - m, Math.min(this.map.w - vw / 2 + m, this.cam.x));
      else this.cam.x = this.map.w / 2;
      if (vh < this.map.h + m * 2) this.cam.y = Math.max(vh / 2 - m, Math.min(this.map.h - vh / 2 + m, this.cam.y));
      else this.cam.y = this.map.h / 2;
    }
  }

  shake(amount) {
    this.shakeAmt = Math.min(22, Math.max(this.shakeAmt, amount));
  }

  worldToScreen(x, y) {
    return { x: (x - this.cam.x) * this.scale + this.w / 2, y: (y - this.cam.y) * this.scale + this.h / 2 };
  }

  // ------------------------------------------------------------ frame
  draw(world, particles, dt, time) {
    const ctx = this.ctx, map = this.map;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme ? this.theme.void : '#1b2414';
    ctx.fillRect(0, 0, this.w, this.h);
    if (!map) return;
    this.fadeTracks(performance.now());

    this.shakeAmt *= Math.exp(-7 * dt);
    if (this.shakeAmt < 0.3) this.shakeAmt = 0;
    this.shakeX = (Math.random() - 0.5) * this.shakeAmt;
    this.shakeY = (Math.random() - 0.5) * this.shakeAmt;

    const s = this.scale;
    ctx.save();
    ctx.translate(this.w / 2 + this.shakeX, this.h / 2 + this.shakeY);
    ctx.scale(s, s);
    ctx.translate(-this.cam.x, -this.cam.y);

    const vw = this.w / s, vh = this.h / s;
    const vx0 = this.cam.x - vw / 2 - 30, vy0 = this.cam.y - vh / 2 - 30;
    const vx1 = vx0 + vw + 60, vy1 = vy0 + vh + 60;
    const inView = (x, y, pad = 60) => x > vx0 - pad && x < vx1 + pad && y > vy0 - pad && y < vy1 + pad;

    // Ground (only the visible part)
    const gx = Math.max(0, Math.floor(vx0)), gy = Math.max(0, Math.floor(vy0));
    const gw = Math.min(map.w, Math.ceil(vx1)) - gx, gh = Math.min(map.h, Math.ceil(vy1)) - gy;
    if (gw > 0 && gh > 0) {
      ctx.drawImage(this.ground, gx, gy, gw, gh, gx, gy, gw, gh);
      ctx.drawImage(this.tracks, gx / 2, gy / 2, gw / 2, gh / 2, gx, gy, gw, gh);
    }
    this.drawBorder(ctx, map);

    // Power-ups
    for (const p of world.powerups) {
      if (inView(p[2], p[3])) this.drawPowerup(ctx, p, time);
    }

    // Wrecks under live tanks
    for (const t of world.tanks) {
      if (!(t.flags & F_ALIVE) && inView(t.x, t.y)) drawTank(ctx, t.x, t.y, { hull: t.hull, turret: t.turret, color: t.color, dead: true });
    }
    for (const t of world.tanks) {
      if ((t.flags & F_ALIVE) && inView(t.x, t.y)) {
        drawTank(ctx, t.x, t.y, { hull: t.hull, turret: t.turret, color: t.color, tread: t.fx.tread, recoil: t.fx.recoil, flash: t.fx.flash });
      }
    }

    // Obstacles (drawn after tanks so their shadows fall on them)
    const T = this.theme;
    for (const wl of map.walls) {
      if (wl[0] + wl[2] < vx0 - 20 || wl[0] > vx1 || wl[1] + wl[3] < vy0 - 20 || wl[1] > vy1) continue;
      this.drawObstacleShadow(ctx, wl);
    }
    for (let i = 0; i < map.crates.length; i++) {
      if (!world.crateAlive[i]) continue;
      const c = map.crates[i];
      if (c[0] + c[2] < vx0 - 20 || c[0] > vx1 || c[1] + c[3] < vy0 - 20 || c[1] > vy1) continue;
      this.drawObstacleShadow(ctx, c);
    }
    for (const wl of map.walls) {
      if (wl[0] + wl[2] < vx0 || wl[0] > vx1 || wl[1] + wl[3] < vy0 || wl[1] > vy1) continue;
      if (wl[4] === 1) this.drawBlock(ctx, wl, T); else this.drawWall(ctx, wl, T);
    }
    for (let i = 0; i < map.crates.length; i++) {
      if (!world.crateAlive[i]) continue;
      const c = map.crates[i];
      if (c[0] + c[2] < vx0 || c[0] > vx1 || c[1] + c[3] < vy0 || c[1] > vy1) continue;
      this.drawCrate(ctx, c, T);
    }

    // Shells
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const b of world.bullets) {
      if (!inView(b.x, b.y)) continue;
      const tx = b.x - b.vx * 0.045, ty = b.y - b.vy * 0.045;
      ctx.strokeStyle = 'rgba(255,150,40,0.45)';
      ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,240,190,0.95)';
      ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.drawImage(SPRITES.glow, b.x - 12, b.y - 12, 24, 24);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'butt';

    // Missiles
    for (const m of world.missiles) {
      if (inView(m.x, m.y)) this.drawMissile(ctx, m.x, m.y, m.angle);
    }

    particles.draw(ctx);

    // Shields and spawn protection
    for (const t of world.tanks) {
      if (!(t.flags & F_ALIVE) || !inView(t.x, t.y)) continue;
      if (t.flags & F_SHIELD) this.drawShield(ctx, t.x, t.y, time, '#40c4ff');
      else if (t.flags & F_SPAWN) {
        ctx.globalAlpha = 0.4 + 0.4 * Math.abs(Math.sin(time * 12));
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.beginPath(); ctx.arc(t.x, t.y, 40, time * 2, time * 2 + Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      if (t.power === 4) {
        // speed lines
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = '#b9f6ca';
        ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) {
          const a = t.hull + Math.PI + (i - 1) * 0.5;
          const r0 = 34 + ((time * 120 + i * 13) % 20);
          ctx.beginPath();
          ctx.moveTo(t.x + Math.cos(a) * r0, t.y + Math.sin(a) * r0);
          ctx.lineTo(t.x + Math.cos(a) * (r0 + 14), t.y + Math.sin(a) * (r0 + 14));
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    // Name tags + health bars (constant on-screen size)
    const fs = 12 / s;
    ctx.font = `800 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const t of world.tanks) {
      if (!(t.flags & F_ALIVE) || !inView(t.x, t.y)) continue;
      const bw = 46, bh = 6 / s * 0.9;
      const by = t.y - 44;
      if (!t.isMe) {
        ctx.lineWidth = 3 / s;
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.strokeText(t.name, t.x, by - 3 / s);
        ctx.fillStyle = '#fff';
        ctx.fillText(t.name, t.x, by - 3 / s);
      }
      const hpFrac = Math.max(0, t.hp / TANK_HP);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(t.x - bw / 2 - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = hpFrac > 0.5 ? '#66e04a' : hpFrac > 0.25 ? '#ffc93c' : '#ff4b3a';
      ctx.fillRect(t.x - bw / 2, by, bw * hpFrac, bh);
      if (t.isMe) {
        ctx.fillStyle = t.color;
        ctx.beginPath();
        ctx.moveTo(t.x, by - 3 / s); ctx.lineTo(t.x - 6 / s, by - 11 / s); ctx.lineTo(t.x + 6 / s, by - 11 / s);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawBorder(ctx, map) {
    const t = 18;
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(-t, -t, map.w + t * 2, t);
    ctx.fillRect(-t, map.h, map.w + t * 2, t);
    ctx.fillRect(-t, 0, t, map.h);
    ctx.fillRect(map.w, 0, t, map.h);
    // hazard stripes
    ctx.save();
    ctx.beginPath();
    ctx.rect(-t, -t, map.w + t * 2, map.h + t * 2);
    ctx.rect(0, 0, map.w, map.h);
    ctx.clip('evenodd');
    ctx.strokeStyle = '#f2c230';
    ctx.lineWidth = 9;
    ctx.beginPath();
    const vx0 = this.cam.x - this.w / this.scale, vx1 = this.cam.x + this.w / this.scale;
    const vy0 = this.cam.y - this.h / this.scale, vy1 = this.cam.y + this.h / this.scale;
    for (let d = Math.floor((vx0 + vy0) / 30) * 30 - 60; d < vx1 + vy1 + 60; d += 30) {
      ctx.moveTo(d - vy0 + 100, vy0 - 100);
      ctx.lineTo(d - vy1 - 100, vy1 + 100);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawObstacleShadow(ctx, r) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    const [x, y, w, h] = r;
    const ox = 10, oy = 13;
    ctx.moveTo(x + w, y);
    ctx.lineTo(x + w + ox, y + oy);
    ctx.lineTo(x + w + ox, y + h + oy);
    ctx.lineTo(x + ox, y + h + oy);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fill();
  }

  drawWall(ctx, r, T) {
    const [x, y, w, h] = r;
    const horiz = w >= h;
    ctx.fillStyle = T.wallDark;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = T.wall;
    ctx.fillRect(x + 2, y + 2, w - 4, h - 4);
    ctx.fillStyle = T.wallTop;
    if (horiz) ctx.fillRect(x + 3, y + 3, w - 6, h * 0.45);
    else ctx.fillRect(x + 3, y + 3, w * 0.45, h - 6);
    // segment joints
    ctx.fillStyle = T.wallDark;
    const len = horiz ? w : h;
    const segs = Math.max(1, Math.round(len / 60));
    for (let i = 1; i < segs; i++) {
      const p = (len / segs) * i;
      if (horiz) ctx.fillRect(x + p - 1.5, y + 2, 3, h - 4); else ctx.fillRect(x + 2, y + p - 1.5, w - 4, 3);
    }
    // hazard end caps
    ctx.save();
    ctx.beginPath();
    const cap = 14;
    if (horiz) { ctx.rect(x, y, cap, h); ctx.rect(x + w - cap, y, cap, h); }
    else { ctx.rect(x, y, w, cap); ctx.rect(x, y + h - cap, w, cap); }
    ctx.clip();
    ctx.fillStyle = '#f2c230';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let d = -h - w; d < w + h; d += 12) { ctx.moveTo(x + d, y); ctx.lineTo(x + d + Math.max(w, h), y + Math.max(w, h)); }
    ctx.stroke();
    ctx.restore();
    if (T.snow) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      if (horiz) rr(ctx, x + 16, y + 3, w - 32, h * 0.35, 5); else rr(ctx, x + 3, y + 16, w * 0.4, h - 32, 5);
      ctx.fill();
    }
  }

  drawBlock(ctx, r, T) {
    const [x, y, w, h] = r;
    const b = Math.min(12, w * 0.14);
    ctx.fillStyle = T.wallDark;
    ctx.fillRect(x, y, w, h);
    // bevels
    ctx.fillStyle = T.blockTop;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w - b, y + b); ctx.lineTo(x + b, y + b); ctx.lineTo(x + b, y + h - b); ctx.lineTo(x, y + h); ctx.fill();
    ctx.fillStyle = T.block;
    ctx.fillRect(x + b, y + b, w - b * 2, h - b * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(x + b, y + b, w - b * 2, (h - b * 2) * 0.4);
    // rivets
    ctx.fillStyle = T.wallDark;
    for (const [px, py] of [[x + b + 6, y + b + 6], [x + w - b - 6, y + b + 6], [x + b + 6, y + h - b - 6], [x + w - b - 6, y + h - b - 6]]) {
      ctx.beginPath(); ctx.arc(px, py, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    // crack
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.3, y + b); ctx.lineTo(x + w * 0.4, y + h * 0.35); ctx.lineTo(x + w * 0.33, y + h * 0.55);
    ctx.stroke();
    if (T.snow) {
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      rr(ctx, x + b * 0.5, y + b * 0.5, w - b, h * 0.42, 8);
      ctx.fill();
    }
  }

  drawCrate(ctx, r, T) {
    const [x, y, w, h] = r;
    ctx.fillStyle = '#6e4520';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#b07a42';
    ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
    ctx.fillStyle = '#9c6a36';
    for (let i = 1; i < 4; i++) ctx.fillRect(x + 4, y + 4 + ((h - 8) / 4) * i - 1, w - 8, 2);
    ctx.strokeStyle = '#7a4e26';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(x + 6, y + 6); ctx.lineTo(x + w - 6, y + h - 6);
    ctx.moveTo(x + w - 6, y + 6); ctx.lineTo(x + 6, y + h - 6);
    ctx.stroke();
    ctx.strokeStyle = '#d6a064';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
    ctx.fillStyle = '#3a3a3a';
    for (const [px, py] of [[x + 6, y + 6], [x + w - 6, y + 6], [x + 6, y + h - 6], [x + w - 6, y + h - 6]]) ctx.fillRect(px - 2, py - 2, 4, 4);
    if (T.snow) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      rr(ctx, x + 2, y + 2, w - 4, h * 0.3, 6);
      ctx.fill();
    }
  }

  drawPowerup(ctx, p, time) {
    const [id, type, x, y0] = p;
    const info = POWER_INFO[type];
    const y = y0 + Math.sin(time * 3 + id) * 3;
    const pulse = 1 + Math.sin(time * 5 + id) * 0.08;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.6;
    const g = tintedGlow(info.color);
    ctx.drawImage(g, x - 40 * pulse, y - 40 * pulse, 80 * pulse, 80 * pulse);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath(); ctx.ellipse(x + 4, y0 + 10, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(20,24,16,0.9)';
    ctx.beginPath(); ctx.arc(x, y, 18 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = info.color;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 24, time * 2, time * 2 + Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.save();
    ctx.translate(x, y);
    drawPowerIcon(ctx, type, 11);
    ctx.restore();
  }

  drawMissile(ctx, x, y, a) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(SPRITES.glow, -26, -10, 20, 20);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#444';
    ctx.beginPath(); ctx.moveTo(-10, -3); ctx.lineTo(-15, -8); ctx.lineTo(-6, -3); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-10, 3); ctx.lineTo(-15, 8); ctx.lineTo(-6, 3); ctx.fill();
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(-11, -3.5, 18, 7);
    ctx.fillStyle = '#e53935';
    ctx.beginPath(); ctx.moveTo(7, -3.5); ctx.lineTo(13, 0); ctx.lineTo(7, 3.5); ctx.fill();
    ctx.restore();
  }

  drawShield(ctx, x, y, time, color) {
    const grad = ctx.createRadialGradient(x, y, 20, x, y, 44);
    grad.addColorStop(0, rgba(color, 0));
    grad.addColorStop(0.8, rgba(color, 0.18));
    grad.addColorStop(1, rgba(color, 0.5));
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(x, y, 44, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(160,230,255,0.9)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const a = time * 2.5 + (i * Math.PI * 2) / 3;
      ctx.beginPath(); ctx.arc(x, y, 44, a, a + 1.2); ctx.stroke();
    }
  }
}
