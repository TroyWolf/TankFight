// WebSocket client, snapshot interpolation buffer and own-tank prediction.
import { DT } from '/shared/constants.js';
import { moveTank, lerpAngle } from '/shared/physics.js';

export const INTERP_MS = 110;

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = {};
    this.rtt = 0;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${location.host}/ws`);
      this.ws = ws;
      ws.onopen = () => {
        resolve();
        this.pingTimer = setInterval(() => this.send({ t: 'ping', c: performance.now() }), 2000);
      };
      ws.onerror = () => reject(new Error('Could not connect to the server'));
      ws.onclose = () => {
        clearInterval(this.pingTimer);
        this.handlers.close?.();
      };
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.t === 'pong') { this.rtt = this.rtt ? this.rtt * 0.7 + (performance.now() - msg.c) * 0.3 : performance.now() - msg.c; return; }
        this.handlers[msg.t]?.(msg);
      };
    });
  }

  on(type, fn) { this.handlers[type] = fn; }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  close() {
    this.handlers = {};
    if (this.ws) this.ws.close();
    this.ws = null;
  }
}

/** Buffers server snapshots and samples them ~INTERP_MS in the past. */
export class SnapshotBuffer {
  constructor() {
    this.snaps = [];
    this.offset = null;
  }

  push(s) {
    const sample = performance.now() - s.ts;
    if (this.offset === null || sample < this.offset) this.offset = sample;
    else this.offset += (sample - this.offset) * 0.01;
    s.tanks = new Map();
    for (const e of s.tk) s.tanks.set(e[0], e);
    s.missiles = new Map();
    for (const m of s.ms) s.missiles.set(m[0], m);
    this.snaps.push(s);
    const cutoff = s.ts - 2000;
    while (this.snaps.length > 3 && this.snaps[0].ts < cutoff) this.snaps.shift();
  }

  get latest() { return this.snaps[this.snaps.length - 1]; }

  renderTime() {
    return performance.now() - (this.offset ?? 0) - INTERP_MS;
  }

  /** Returns [a, b, alpha] bracketing render time t. */
  bracket(t) {
    const s = this.snaps;
    if (s.length === 0) return null;
    if (s.length === 1 || t <= s[0].ts) return [s[0], s[0], 0];
    for (let i = s.length - 1; i > 0; i--) {
      if (s[i - 1].ts <= t) {
        const a = s[i - 1], b = s[i];
        if (t >= b.ts) return [b, b, 0];
        return [a, b, (t - a.ts) / (b.ts - a.ts)];
      }
    }
    return [s[s.length - 1], s[s.length - 1], 0];
  }

  clear() { this.snaps = []; }
}

export function lerpTank(ea, eb, k) {
  // entries: [id, x, y, hull*100, turret*100, hp, flags, power]
  if (!ea || (ea[6] & 1) !== (eb[6] & 1)) ea = eb;
  return {
    id: eb[0],
    x: ea[1] + (eb[1] - ea[1]) * k,
    y: ea[2] + (eb[2] - ea[2]) * k,
    hull: lerpAngle(ea[3] / 100, eb[3] / 100, k),
    turret: lerpAngle(ea[4] / 100, eb[4] / 100, k),
    hp: eb[5],
    flags: eb[6],
    power: eb[7],
  };
}

/** Client-side prediction of the local tank, reconciled against the server. */
export class Predictor {
  constructor() {
    this.x = 0; this.y = 0; this.hull = 0;
    this.prev = { x: 0, y: 0, hull: 0 };
    this.pending = [];
    this.errX = 0; this.errY = 0;
  }

  reset(x, y, hull) {
    this.x = x; this.y = y; this.hull = hull;
    this.prev = { x, y, hull };
    this.errX = this.errY = 0;
  }

  step(inp, solids, map, speedMul) {
    this.prev.x = this.x; this.prev.y = this.y; this.prev.hull = this.hull;
    moveTank(this, inp, DT, solids, map.w, map.h, speedMul);
    this.pending.push(inp);
    if (this.pending.length > 90) this.pending.shift();
  }

  reconcile(a, solids, map, speedMul, alive) {
    const ack = a[0];
    while (this.pending.length && this.pending[0].seq <= ack) this.pending.shift();
    const oldX = this.x, oldY = this.y;
    this.x = a[1]; this.y = a[2]; this.hull = a[3];
    if (alive) for (const inp of this.pending) moveTank(this, inp, DT, solids, map.w, map.h, speedMul);
    const dx = oldX - this.x, dy = oldY - this.y;
    if (dx * dx + dy * dy > 150 * 150 || !alive) {
      this.errX = this.errY = 0;
      this.prev = { x: this.x, y: this.y, hull: this.hull };
    } else {
      this.errX += dx; this.errY += dy;
      this.prev.x -= dx; this.prev.y -= dy;
    }
  }

  decay(dt) {
    const k = Math.exp(-10 * dt);
    this.errX *= k; this.errY *= k;
  }

  render(alpha) {
    return {
      x: this.prev.x + (this.x - this.prev.x) * alpha + this.errX,
      y: this.prev.y + (this.y - this.prev.y) * alpha + this.errY,
      hull: lerpAngle(this.prev.hull, this.hull, alpha),
    };
  }
}
