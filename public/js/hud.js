// Screen-space HUD: health, power-ups, leaderboard, minimap, kill feed,
// callouts, death screen, off-screen indicators and the end-of-round podium.
import { POWER_INFO, F_ALIVE, TANK_HP } from '/shared/constants.js';
import { drawTank, drawPowerIcon, THEMES, shade } from './renderer.js';

const FONT = "'Black Ops One', Impact, 'Arial Black', sans-serif";

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function outlined(ctx, text, x, y, fill, stroke = 'rgba(0,0,0,0.85)', lw = 4) {
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw;
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

export class Hud {
  constructor(renderer, input) {
    this.r = renderer;
    this.input = input;
    this.safe = { l: 0, r: 0, t: 0, b: 0 };
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(probe);
    const read = () => {
      const cs = getComputedStyle(probe);
      this.safe = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
    };
    read();
    window.addEventListener('resize', () => setTimeout(read, 100));
    this.minimapCache = null;
  }

  draw(game, now) {
    const ctx = this.r.ctx;
    const W = this.r.w, H = this.r.h;
    const small = H < 500;
    const L = Math.max(10, this.safe.l + 6), R = W - Math.max(10, this.safe.r + 6), T = Math.max(8, this.safe.t + 4);
    ctx.setTransform(this.r.dpr, 0, 0, this.r.dpr, 0, 0);
    ctx.textBaseline = 'alphabetic';

    // Damage / low-health vignette
    const me = game.me;
    const low = me.alive && me.hp < 35 ? 0.25 + 0.2 * Math.sin(game.time * 6) : 0;
    const vig = Math.max(game.damageFlash * 0.7, low);
    if (vig > 0.01) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(220,20,10,${vig})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    if (game.state === 1 && game.standings) {
      this.drawPodium(ctx, game, W, H, now);
      return;
    }

    this.drawOffscreen(ctx, game, W, H);
    this.drawHealth(ctx, game, L, T + 2, small);
    this.drawLeaderboard(ctx, game, L, T + (small ? 58 : 66), small);
    const mm = this.drawMinimap(ctx, game, R, T, small);
    this.drawTimer(ctx, game, R - mm.w / 2, T + mm.h + (small ? 18 : 22));
    this.drawKillfeed(ctx, game, R, T + mm.h + (small ? 30 : 38), small);
    this.drawCallouts(ctx, game, W, H);
    if (!me.alive && game.deathInfo) this.drawDeath(ctx, game, W, H);

    if (now < game.hintUntil && !this.input.left && !this.input.right) this.input.drawHints(ctx, W, H, game.time);
    this.input.drawSticks(ctx);
  }

  drawHealth(ctx, game, x, y, small) {
    const me = game.me;
    const w = small ? 150 : 190, h = small ? 14 : 18;
    const frac = Math.max(0, me.hp / TANK_HP);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    rr(ctx, x, y, w + 6, h + 6, 8); ctx.fill();
    const col = frac > 0.5 ? '#66e04a' : frac > 0.25 ? '#ffc93c' : '#ff4b3a';
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = col;
    rr(ctx, x + 3, y + 3, Math.max(0.1, w * frac), h, 6); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    rr(ctx, x + 3, y + 3, Math.max(0.1, w * frac), h * 0.4, 4); ctx.fill();
    ctx.font = `${small ? 11 : 13}px ${FONT}`;
    ctx.textAlign = 'left';
    outlined(ctx, `${Math.max(0, Math.ceil(me.hp))} HP`, x + 9, y + h - (small ? 1 : 2), '#fff', 'rgba(0,0,0,0.7)', 3);

    // Power-up badge
    if (me.power && me.powerLeft > 0 && POWER_INFO[me.power]) {
      const info = POWER_INFO[me.power];
      const bx = x + w + 6 + (small ? 18 : 22), by = y + (h + 6) / 2, br = small ? 14 : 17;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.beginPath(); ctx.arc(bx, by, br + 3, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = info.color;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(bx, by, br, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, me.powerLeft / 10)); ctx.stroke();
      ctx.save(); ctx.translate(bx, by); drawPowerIcon(ctx, me.power, br * 0.6); ctx.restore();
    }
  }

  drawLeaderboard(ctx, game, x, y, small) {
    const list = [...game.roster.values()].sort((a, b) => b.k - a.k || a.d - b.d);
    const rows = small ? 4 : 5;
    const lh = small ? 15 : 18;
    const w = small ? 150 : 180;
    let show = list.slice(0, rows);
    const myIdx = list.findIndex((p) => p.id === game.myId);
    if (myIdx >= rows) show = [...list.slice(0, rows - 1), list[myIdx]];
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    rr(ctx, x, y, w, show.length * lh + 8, 8); ctx.fill();
    ctx.font = `700 ${small ? 11 : 13}px system-ui, sans-serif`;
    show.forEach((p, i) => {
      const rank = list.indexOf(p) + 1;
      const ry = y + 4 + i * lh + lh * 0.75;
      if (p.id === game.myId) {
        ctx.fillStyle = 'rgba(247,208,70,0.25)';
        rr(ctx, x + 2, y + 4 + i * lh, w - 4, lh, 4); ctx.fill();
      }
      ctx.textAlign = 'left';
      ctx.fillStyle = rank === 1 ? '#f7d046' : 'rgba(255,255,255,0.7)';
      ctx.fillText(`${rank}`, x + 6, ry);
      ctx.fillStyle = p.color;
      ctx.fillRect(x + 22, ry - (small ? 8 : 10), 4, small ? 9 : 11);
      ctx.fillStyle = '#fff';
      const nm = p.name.length > 12 ? p.name.slice(0, 11) + '…' : p.name;
      ctx.fillText(nm, x + 31, ry);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f7d046';
      ctx.fillText(`${p.k}`, x + w - 8, ry);
    });
  }

  drawMinimap(ctx, game, right, top, small) {
    const map = game.map;
    const w = small ? 120 : 160;
    const sc = w / map.w;
    const h = map.h * sc;
    const x = right - w, y = top + (small ? 30 : 34);
    // Static layer cached per map
    if (!this.minimapCache || this.minimapCache.map !== map || this.minimapCache.w !== w || this.minimapCache.dirty !== game.solids) {
      const c = document.createElement('canvas');
      const d = this.r.dpr;
      c.width = Math.ceil(w * d); c.height = Math.ceil(h * d);
      const g = c.getContext('2d');
      g.scale(d * sc, d * sc);
      const T = THEMES[map.theme] || THEMES.desert;
      g.fillStyle = T.base; g.fillRect(0, 0, map.w, map.h);
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, map.w, map.h);
      g.fillStyle = '#d9d6cc';
      for (const wl of map.walls) g.fillRect(wl[0], wl[1], wl[2], wl[3]);
      g.fillStyle = '#c08040';
      map.crates.forEach((c2, i) => { if (game.crateAlive[i]) g.fillRect(c2[0], c2[1], c2[2], c2[3]); });
      this.minimapCache = { map, w, canvas: c, dirty: game.solids };
    }
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    rr(ctx, x - 3, y - 3, w + 6, h + 6, 6); ctx.fill();
    ctx.drawImage(this.minimapCache.canvas, x, y, w, h);
    ctx.globalAlpha = 1;
    // View rectangle
    const vw = this.r.w / this.r.scale, vh = this.r.h / this.r.scale;
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + (this.r.cam.x - vw / 2) * sc, y + (this.r.cam.y - vh / 2) * sc, vw * sc, vh * sc);
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    for (const p of game.world.powerups) {
      ctx.fillStyle = POWER_INFO[p[1]].color;
      ctx.beginPath(); ctx.arc(x + p[2] * sc, y + p[3] * sc, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    for (const t of game.world.tanks) {
      if (!(t.flags & F_ALIVE)) continue;
      if (t.isMe) continue;
      ctx.fillStyle = t.color;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x + t.x * sc, y + t.y * sc, 3.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    if (game.myPos) {
      const mx = x + game.myPos.x * sc, my = y + game.myPos.y * sc;
      const a = game.input.aim;
      ctx.fillStyle = '#fff';
      ctx.strokeStyle = '#000';
      ctx.beginPath();
      ctx.moveTo(mx + Math.cos(a) * 6, my + Math.sin(a) * 6);
      ctx.lineTo(mx + Math.cos(a + 2.5) * 4.5, my + Math.sin(a + 2.5) * 4.5);
      ctx.lineTo(mx + Math.cos(a - 2.5) * 4.5, my + Math.sin(a - 2.5) * 4.5);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    return { w, h: h + (y - top) };
  }

  drawTimer(ctx, game, cx, y) {
    const t = Math.max(0, Math.ceil(game.roundTime));
    const m = Math.floor(t / 60), s = t % 60;
    ctx.font = `18px ${FONT}`;
    ctx.textAlign = 'center';
    outlined(ctx, `${m}:${String(s).padStart(2, '0')}`, cx, y, t <= 30 ? (t % 2 ? '#ff6b4a' : '#fff') : '#fff', 'rgba(0,0,0,0.8)', 4);
  }

  drawKillfeed(ctx, game, right, y, small) {
    ctx.font = `700 ${small ? 11 : 12}px system-ui, sans-serif`;
    ctx.textAlign = 'right';
    let row = 0;
    for (let i = game.killfeed.length - 1; i >= 0; i--) {
      const k = game.killfeed[i];
      const age = game.time - k.t;
      if (age > 6) continue;
      ctx.globalAlpha = Math.min(1, (6 - age) * 2);
      const ry = y + row * (small ? 17 : 20);
      const vn = k.vn, kn = k.killer && k.killer !== k.victim ? k.kn : null;
      const vw = ctx.measureText(vn).width;
      const sep = '  \u2716  ';
      const sw = ctx.measureText(sep).width;
      const kw = kn ? ctx.measureText(kn).width : 0;
      const total = vw + (kn ? sw + kw : 0) + 14;
      ctx.fillStyle = (k.victim === game.myId || k.killer === game.myId) ? 'rgba(120,20,10,0.7)' : 'rgba(0,0,0,0.6)';
      rr(ctx, right - total, ry - 12, total, small ? 16 : 18, 5); ctx.fill();
      outlined(ctx, vn, right - 7, ry + 1, shade(k.vc, 0.35), 'rgba(0,0,0,0.9)', 3);
      if (kn) {
        outlined(ctx, sep, right - 7 - vw, ry + 1, '#ff8a65', 'rgba(0,0,0,0.9)', 3);
        outlined(ctx, kn, right - 7 - vw - sw, ry + 1, shade(k.kc, 0.35), 'rgba(0,0,0,0.9)', 3);
      }
      row++;
      if (row >= 4) break;
    }
    ctx.globalAlpha = 1;
  }

  drawCallouts(ctx, game, W, H) {
    ctx.textAlign = 'center';
    let yy = H * 0.3;
    for (const c of game.callouts) {
      const age = game.time - c.t;
      if (age > c.dur) continue;
      const pop = age < 0.15 ? 1.6 - (age / 0.15) * 0.6 : 1;
      const fade = Math.min(1, (c.dur - age) * 3);
      ctx.globalAlpha = fade;
      const size = Math.round(c.size * pop * (H < 500 ? 0.8 : 1));
      ctx.font = `${size}px ${FONT}`;
      outlined(ctx, c.text, W / 2, yy, c.color, 'rgba(0,0,0,0.85)', Math.max(4, size / 6));
      yy += size * 0.95;
    }
    ctx.globalAlpha = 1;
  }

  drawDeath(ctx, game, W, H) {
    const d = game.deathInfo;
    const age = game.time - d.t;
    ctx.fillStyle = `rgba(20,0,0,${Math.min(0.45, age)})`;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    const s = H < 500 ? 0.8 : 1;
    ctx.font = `${Math.round(48 * s)}px ${FONT}`;
    outlined(ctx, 'DESTROYED', W / 2, H * 0.45, '#ff4b3a', 'rgba(0,0,0,0.9)', 6);
    if (d.killer) {
      ctx.font = `700 ${Math.round(18 * s)}px system-ui, sans-serif`;
      outlined(ctx, `by ${d.killer}`, W / 2, H * 0.45 + 32 * s, d.killerColor, 'rgba(0,0,0,0.9)', 4);
    }
    ctx.font = `${Math.round(20 * s)}px ${FONT}`;
    const n = game.me.respawnIn;
    outlined(ctx, n > 0 ? `Respawning in ${n}` : 'Respawning...', W / 2, H * 0.45 + 66 * s, '#fff', 'rgba(0,0,0,0.9)', 4);
  }

  drawOffscreen(ctx, game, W, H) {
    if (!game.myPos) return;
    const m = 26;
    for (const t of game.world.tanks) {
      if (t.isMe || !(t.flags & F_ALIVE)) continue;
      const p = this.r.worldToScreen(t.x, t.y);
      if (p.x > -10 && p.x < W + 10 && p.y > -10 && p.y < H + 10) continue;
      const dist = Math.hypot(t.x - game.myPos.x, t.y - game.myPos.y);
      if (dist > 1500) continue;
      const cx = W / 2, cy = H / 2;
      const a = Math.atan2(p.y - cy, p.x - cx);
      // Clamp to the screen edge
      const dx = Math.cos(a), dy = Math.sin(a);
      const k = Math.min((W / 2 - m) / Math.abs(dx || 1e-6), (H / 2 - m) / Math.abs(dy || 1e-6));
      const ex = cx + dx * k, ey = cy + dy * k;
      const size = 9 + 7 * (1 - dist / 1500);
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(a);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = t.color;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(size, 0); ctx.lineTo(-size * 0.7, -size * 0.75); ctx.lineTo(-size * 0.35, 0); ctx.lineTo(-size * 0.7, size * 0.75);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  drawPodium(ctx, game, W, H, now) {
    ctx.fillStyle = 'rgba(8,10,5,0.72)';
    ctx.fillRect(0, 0, W, H);
    const s = Math.min(1, H / 520, W / 760);
    ctx.textAlign = 'center';
    ctx.font = `${Math.round(40 * s)}px ${FONT}`;
    outlined(ctx, 'ROUND OVER', W / 2, H * 0.14, '#f7d046', 'rgba(0,0,0,0.9)', 6);

    const st = game.standings;
    const top = st.slice(0, 3).map(([id, k, d], i) => ({ id, k, d, rank: i + 1, p: game.roster.get(id) })).filter((e) => e.p);
    const order = [1, 0, 2];
    const heights = [150, 110, 80];
    const colors = ['#f7d046', '#cfd8dc', '#d08a4a'];
    const bw = 150 * s, gap = 16 * s;
    const baseY = H * 0.86;
    order.forEach((idx, col) => {
      const e = top[idx];
      if (!e) return;
      const x = W / 2 + (col - 1) * (bw + gap);
      const hgt = heights[idx] * s;
      const rise = Math.min(1, (now - (game.endAt - 9000)) / 600);
      const hh = hgt * Math.max(0.05, rise);
      const g = ctx.createLinearGradient(0, baseY - hh, 0, baseY);
      g.addColorStop(0, colors[idx]);
      g.addColorStop(1, 'rgba(0,0,0,0.4)');
      ctx.fillStyle = g;
      rr(ctx, x - bw / 2, baseY - hh, bw, hh, 8 * s); ctx.fill();
      ctx.font = `${Math.round(34 * s)}px ${FONT}`;
      outlined(ctx, String(e.rank), x, baseY - hh + 40 * s, '#fff', 'rgba(0,0,0,0.6)', 4);
      ctx.save();
      ctx.translate(x, baseY - hh - 40 * s);
      ctx.scale(1.15 * s, 1.15 * s);
      drawTank(ctx, 0, 0, { hull: -Math.PI / 2, turret: -Math.PI / 2 + Math.sin(now / 400 + idx) * 0.4, color: e.p.color, tread: 0 });
      ctx.restore();
      ctx.font = `800 ${Math.round(16 * s)}px system-ui, sans-serif`;
      outlined(ctx, e.p.name, x, baseY - hh - 106 * s, e.id === game.myId ? '#f7d046' : '#fff', 'rgba(0,0,0,0.9)', 4);
      ctx.font = `700 ${Math.round(13 * s)}px system-ui, sans-serif`;
      outlined(ctx, `${e.k} kills · ${e.d} deaths`, x, baseY - hh + 62 * s, '#fff', 'rgba(0,0,0,0.7)', 3);
    });

    const myRank = st.findIndex((e) => e[0] === game.myId);
    ctx.font = `700 ${Math.round(15 * s)}px system-ui, sans-serif`;
    if (myRank >= 0) {
      const [, k, d] = st[myRank];
      outlined(ctx, `You placed #${myRank + 1}  ·  ${k} kills / ${d} deaths`, W / 2, H * 0.22 + 8 * s, '#fff', 'rgba(0,0,0,0.8)', 3);
    }
    const left = Math.max(0, Math.ceil((game.endAt - now) / 1000));
    ctx.font = `${Math.round(16 * s)}px ${FONT}`;
    outlined(ctx, `${game.isPublic ? 'Next battle' : 'Back to lobby'} in ${left}`, W / 2, H * 0.95, '#cfe8a0', 'rgba(0,0,0,0.8)', 3);
  }
}
