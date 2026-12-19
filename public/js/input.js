// Twin-stick touch controls plus keyboard and mouse.

const STICK_R = 60; // css px

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.left = null;   // { id, ox, oy, x, y }
    this.right = null;
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, down: false, active: false };
    this.aim = 0;
    this.touchMode = matchMedia('(pointer: coarse)').matches;
    this.getAnchor = () => ({ x: innerWidth / 2, y: innerHeight / 2 });
    this.enabled = false;

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.move(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.mouse.down = false; this.left = this.right = null; });
  }

  down(e) {
    if (e.pointerType === 'mouse') {
      this.touchMode = false;
      this.mouse.down = true;
      this.mouse.active = true;
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      // Back to fullscreen after Esc, so the cursor can't reach other windows.
      if (this.enabled && !document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      }
      return;
    }
    this.touchMode = true;
    e.preventDefault();
    const side = e.clientX < innerWidth / 2 ? 'left' : 'right';
    if (this[side]) return;
    this[side] = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY, t: performance.now() };
  }

  move(e) {
    if (e.pointerType === 'mouse') {
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      this.mouse.active = true;
      return;
    }
    for (const side of ['left', 'right']) {
      const s = this[side];
      if (!s || s.id !== e.pointerId) continue;
      s.x = e.clientX; s.y = e.clientY;
      // Floating stick: drag the origin along if the thumb goes past the rim.
      const dx = s.x - s.ox, dy = s.y - s.oy;
      const d = Math.hypot(dx, dy);
      if (d > STICK_R * 1.3) {
        const k = (d - STICK_R * 1.3) / d;
        s.ox += dx * k; s.oy += dy * k;
      }
    }
  }

  up(e) {
    if (e.pointerType === 'mouse') { this.mouse.down = false; return; }
    for (const side of ['left', 'right']) {
      if (this[side] && this[side].id === e.pointerId) this[side] = null;
    }
  }

  stickVec(s) {
    if (!s) return { x: 0, y: 0, mag: 0 };
    let x = (s.x - s.ox) / STICK_R, y = (s.y - s.oy) / STICK_R;
    let mag = Math.hypot(x, y);
    if (mag > 1) { x /= mag; y /= mag; mag = 1; }
    return { x, y, mag };
  }

  /** Returns { mx, my, aim, fire } for one simulation step. */
  sample() {
    let mx = 0, my = 0, fire = false;
    const l = this.stickVec(this.left);
    if (l.mag > 0.15) { mx = l.x; my = l.y; }

    const r = this.stickVec(this.right);
    if (this.right) {
      if (r.mag > 0.2) { this.aim = Math.atan2(r.y, r.x); fire = true; }
      else if (performance.now() - this.right.t > 120) fire = true; // tap and hold fires straight ahead
    }

    // Keyboard
    const k = this.keys;
    const kx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const ky = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0);
    if (kx || ky) { const m = Math.hypot(kx, ky); mx = kx / m; my = ky / m; }
    if (k.has('Space')) fire = true;

    // Mouse aim
    if (!this.touchMode && this.mouse.active) {
      const a = this.getAnchor();
      this.aim = Math.atan2(this.mouse.y - a.y, this.mouse.x - a.x);
      if (this.mouse.down) fire = true;
    }
    if (!this.enabled) return { mx: 0, my: 0, aim: this.aim, fire: false };
    return { mx, my, aim: this.aim, fire };
  }

  drawSticks(ctx) {
    if (!this.touchMode) return;
    const draw = (s, color, label) => {
      if (!s) return;
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.arc(s.ox, s.oy, STICK_R, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = color; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(s.ox, s.oy, STICK_R, 0, Math.PI * 2); ctx.stroke();
      const v = this.stickVec(s);
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(s.ox + v.x * STICK_R, s.oy + v.y * STICK_R, 26, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
    };
    draw(this.left, '#ffffff');
    draw(this.right, '#ff6b4a');
  }

  /** Hints shown where the sticks go, before the player has touched them. */
  drawHints(ctx, w, h, t) {
    if (!this.touchMode) return;
    ctx.globalAlpha = 0.18 + 0.08 * Math.sin(t * 3);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 8]);
    if (!this.left) { ctx.beginPath(); ctx.arc(w * 0.16, h * 0.72, STICK_R, 0, Math.PI * 2); ctx.stroke(); }
    if (!this.right) { ctx.beginPath(); ctx.arc(w * 0.84, h * 0.72, STICK_R, 0, Math.PI * 2); ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#fff';
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    if (!this.left) ctx.fillText('DRIVE', w * 0.16, h * 0.72 + 4);
    if (!this.right) ctx.fillText('AIM + FIRE', w * 0.84, h * 0.72 + 4);
    ctx.globalAlpha = 1;
  }
}
