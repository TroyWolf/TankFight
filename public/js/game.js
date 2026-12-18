// Client game: glues networking, prediction, effects, rendering and HUD.
import {
  DT, F_ALIVE, POWER, POWER_INFO, SPEED_MULT, SHELL_SPEED, SHELL_LIFE, ROUND_END_TIME, TANK_HP,
} from '/shared/constants.js';
import { solidsFor, pointInRect, angleDiff } from '/shared/physics.js';
import { SnapshotBuffer, Predictor, lerpTank } from './net.js';

const STREAKS = { 2: 'DOUBLE KILL!', 3: 'TRIPLE KILL!', 4: 'RAMPAGE!', 5: 'UNSTOPPABLE!', 6: 'TANKTASTIC!' };

export class Game {
  constructor({ renderer, input, particles, sound, hud }) {
    this.renderer = renderer;
    this.input = input;
    this.particles = particles;
    this.sound = sound;
    this.hud = hud;
    this.running = false;
    input.getAnchor = () => (this.myPos ? renderer.worldToScreen(this.myPos.x, this.myPos.y) : { x: innerWidth / 2, y: innerHeight / 2 });
  }

  start(net, welcome) {
    this.net = net;
    this.myId = welcome.id;
    this.roomCode = welcome.room;
    this.isPublic = welcome.isPublic !== false;
    this.roster = new Map();
    this.setRoster(welcome.roster);
    this.buffer = new SnapshotBuffer();
    this.pred = new Predictor();
    this.seq = 0;
    this.acc = 0;
    this.time = 0;
    this.bullets = new Map();
    this.myBullets = new Set();
    this.fx = new Map();
    this.evQueue = [];
    this.killfeed = [];
    this.callouts = [];
    this.damageFlash = 0;
    this.me = { alive: false, hp: TANK_HP, power: 0, powerLeft: 0, respawnIn: 0, flags: 0, kills: 0 };
    this.deathInfo = null;
    this.state = welcome.state === 'end' ? 1 : 0;
    this.standings = welcome.standings;
    this.endAt = this.state ? performance.now() + ROUND_END_TIME * 1000 : 0;
    this.roundTime = 0;
    this.world = { tanks: [], bullets: [], missiles: [], powerups: [], crateAlive: [] };
    this.loadMap(welcome.map, welcome.crates);
    this.hintUntil = performance.now() + 12000;
    this.firstSnap = true;

    net.on('s', (m) => this.onSnapshot(m));
    net.on('roster', (m) => this.setRoster(m.roster));
    net.on('round', (m) => {
      this.loadMap(m.map, m.crates);
      this.state = 0;
      this.standings = null;
      this.evQueue = [];
      this.bullets.clear();
      this.callout('FIGHT!', '#f7d046', 1.4);
      this.sound.play('fanfare', 0.8);
    });
    net.on('end', (m) => {
      this.state = 1;
      this.standings = m.standings;
      this.endAt = performance.now() + ROUND_END_TIME * 1000;
      if (m.standings[0]?.[0] === this.myId) this.sound.play('fanfare', 1);
      this.callouts = [];
    });

    this.running = true;
    this.last = performance.now();
    const loop = (now) => {
      if (!this.running) return;
      this.frame(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }

  setRoster(list) {
    this.roster.clear();
    for (const [id, name, color, bot, k, d] of list) this.roster.set(id, { id, name, color, bot, k, d });
  }

  loadMap(map, crates) {
    this.map = map;
    this.crateAlive = crates.map((c) => !!c);
    this.solids = solidsFor(map, this.crateAlive);
    this.renderer.setMap(map);
    this.world.crateAlive = this.crateAlive;
    this.fx.clear();
    this.snapCamera = true;
  }

  // ------------------------------------------------------------ network
  onSnapshot(s) {
    this.buffer.push(s);
    this.roundTime = s.rt;
    if (s.st !== this.state && s.st === 0) this.state = 0;
    const mine = s.tanks.get(this.myId);
    if (mine) {
      const wasAlive = this.me.alive;
      this.me.alive = !!(mine[6] & F_ALIVE);
      this.me.hp = mine[5];
      this.me.power = mine[7];
      this.me.flags = mine[6];
      this.me.powerLeft = s.a[4];
      this.me.respawnIn = s.a[5];
      if (this.firstSnap || (!wasAlive && this.me.alive)) {
        this.pred.reset(s.a[1], s.a[2], s.a[3]);
        this.pred.pending = [];
        this.snapCamera = true;
        this.firstSnap = false;
        if (this.me.alive) this.deathInfo = null;
      } else {
        this.pred.reconcile(s.a, this.solids, this.map, this.speedMul(), this.me.alive);
      }
    }
    for (const ev of s.ev) {
      if (this.isImmediate(ev)) this.applyEvent(ev, false);
      else this.evQueue.push({ ts: s.ts, ev });
    }
  }

  isImmediate(ev) {
    const me = this.myId;
    switch (ev[0]) {
      case 'f': return ev[1] === me;
      case 'h': return this.myBullets.delete(ev[1]);
      case 'p': case 'r': return ev[1] === me;
      default: return false;
    }
  }

  speedMul() {
    return this.me.power === POWER.SPEED ? SPEED_MULT : 1;
  }

  // ------------------------------------------------------------ events
  sndVol(x, y) {
    const d = Math.hypot(x - this.renderer.cam.x, y - this.renderer.cam.y);
    return Math.max(0, 1 - d / 1100);
  }

  tankPos(id) {
    if (id === this.myId && this.myPos) return this.myPos;
    const t = this.world.tanks.find((t) => t.id === id);
    if (t) return t;
    const e = this.buffer.latest?.tanks.get(id);
    return e ? { x: e[1], y: e[2] } : null;
  }

  name(id) { return this.roster.get(id)?.name ?? '???'; }
  color(id) { return this.roster.get(id)?.color ?? '#fff'; }

  applyEvent(ev, quiet) {
    const P = this.particles;
    const me = this.myId;
    switch (ev[0]) {
      case 'f': {
        const [, owner, bid, x, y, angle, kind] = ev;
        if (owner === me) {
          this.myBullets.add(bid);
          if (this.myBullets.size > 200) this.myBullets.clear();
        }
        if (kind === 0) {
          this.bullets.set(bid, { x, y, vx: Math.cos(angle) * SHELL_SPEED, vy: Math.sin(angle) * SHELL_SPEED, life: SHELL_LIFE, owner });
        }
        if (quiet) return;
        P.muzzle(x, y, angle, kind === 1);
        const f = this.fx.get(owner);
        if (f) f.recoil = 8;
        if (owner === me) this.renderer.shake(kind === 1 ? 4 : 2.5);
        this.sound.play(kind === 1 ? 'missile' : 'shoot', owner === me ? 0.8 : this.sndVol(x, y) * 0.7);
        break;
      }
      case 'h': {
        const [, bid, x, y, what, kind] = ev;
        this.bullets.delete(bid);
        if (quiet) return;
        if (kind === 1) {
          P.explosion(x, y, 0.8);
          this.renderer.scorch(x, y, 40);
          this.sound.play('boom', this.sndVol(x, y) * 0.8);
          this.shakeNear(x, y, 10);
        } else if (what !== 3) {
          P.impact(x, y, what, this.renderer.theme.dust);
          if (what === 1) this.sound.play('hit', this.sndVol(x, y));
          else this.sound.play('thud', this.sndVol(x, y) * 0.8);
        }
        break;
      }
      case 'd': {
        const [, id, amt] = ev;
        const f = this.fx.get(id);
        if (quiet) return;
        const pos = this.tankPos(id);
        if (amt === 0) {
          if (pos) P.shieldPing(pos.x, pos.y);
          this.sound.play('shield', pos ? this.sndVol(pos.x, pos.y) : 0.5);
          return;
        }
        if (f) f.flash = 1;
        if (id === me) {
          this.damageFlash = Math.min(1, this.damageFlash + 0.5 + amt / 60);
          this.renderer.shake(7 + amt / 5);
          this.sound.play('hurt', 0.7);
          if (navigator.vibrate) try { navigator.vibrate(30); } catch {}
        }
        break;
      }
      case 'k': {
        const [, killer, victim, x, y, streak] = ev;
        const vf = this.fx.get(victim);
        if (vf) vf.deadAt = this.time;
        this.killfeed.push({ killer, victim, t: this.time, kn: this.name(killer), vn: this.name(victim), kc: this.color(killer), vc: this.color(victim) });
        if (this.killfeed.length > 5) this.killfeed.shift();
        if (quiet) return;
        P.explosion(x, y, 1.4);
        P.tankDebris(x, y, this.color(victim));
        this.renderer.scorch(x, y, 60);
        this.sound.play('boom', victim === me ? 1 : this.sndVol(x, y));
        this.shakeNear(x, y, 16);
        if (victim === me) {
          this.deathInfo = { killer: killer && killer !== me ? this.name(killer) : null, killerColor: this.color(killer), t: this.time };
          this.renderer.shake(20);
          if (navigator.vibrate) try { navigator.vibrate([60, 40, 120]); } catch {}
        }
        if (killer === me && victim !== me) {
          this.callout(`DESTROYED ${this.name(victim)}`, '#ffffff', 1.4, 20);
          if (STREAKS[Math.min(streak, 6)]) {
            this.callout(STREAKS[Math.min(streak, 6)], '#f7d046', 1.8, 38);
            this.sound.play('fanfare', 0.7);
          }
        }
        break;
      }
      case 'c': {
        const i = ev[1];
        this.crateAlive[i] = false;
        this.solids = solidsFor(this.map, this.crateAlive);
        if (quiet) return;
        const c = this.map.crates[i];
        if (c) {
          P.crateBurst(c[0] + c[2] / 2, c[1] + c[3] / 2);
          this.sound.play('crate', this.sndVol(c[0], c[1]));
        }
        break;
      }
      case 'p': {
        const [, id, type] = ev;
        if (quiet) return;
        const pos = this.tankPos(id);
        if (pos) P.burst(pos.x, pos.y, POWER_INFO[type].color);
        if (id === me) {
          this.callout(POWER_INFO[type].name, POWER_INFO[type].color, 1.5, 30);
          this.sound.play('pickup', 0.8);
        } else if (pos) this.sound.play('pickup', this.sndVol(pos.x, pos.y) * 0.4);
        break;
      }
      case 'r': {
        const id = ev[1];
        if (quiet) return;
        const e = this.buffer.latest?.tanks.get(id);
        if (e) P.spawnRing(e[1], e[2]);
        if (id === me) this.sound.play('spawn', 0.7);
        break;
      }
    }
  }

  shakeNear(x, y, amt) {
    const pos = this.myPos;
    if (!pos) return;
    const d = Math.hypot(pos.x - x, pos.y - y);
    if (d < 650) this.renderer.shake(amt * (1 - d / 650));
  }

  callout(text, color, dur = 1.5, size = 34) {
    this.callouts.push({ text, color, t: this.time, dur, size });
    if (this.callouts.length > 3) this.callouts.shift();
  }

  // ------------------------------------------------------------ frame
  inputStep() {
    const raw = this.input.sample();
    const mx = Math.round(raw.mx * 100) / 100;
    const my = Math.round(raw.my * 100) / 100;
    const aim = Math.round(raw.aim * 1000) / 1000;
    this.seq++;
    this.net.send(['i', this.seq, Math.round(mx * 100), Math.round(my * 100), Math.round(aim * 1000), raw.fire ? 1 : 0]);
    if (this.me.alive && this.state === 0 && !this.firstSnap) {
      this.pred.step({ seq: this.seq, mx, my }, this.solids, this.map, this.speedMul());
    }
  }

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    this.input.enabled = this.state === 0;

    // Fixed-rate input/prediction
    this.acc += dt;
    let steps = 0;
    while (this.acc >= DT && steps < 4) { this.inputStep(); this.acc -= DT; steps++; }
    if (this.acc > DT) this.acc = DT;
    const alpha = this.acc / DT;
    this.pred.decay(dt);

    // Delayed (interpolated-time) events
    const rt = this.buffer.renderTime();
    while (this.evQueue.length && this.evQueue[0].ts <= rt) {
      const { ts, ev } = this.evQueue.shift();
      this.applyEvent(ev, ts < rt - 500);
    }

    this.buildWorld(rt, alpha, dt);
    this.updateBullets(dt);
    this.particles.update(dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.2);

    // Camera: lead slightly toward the aim direction
    if (this.myPos) {
      const lead = this.me.alive ? 70 : 0;
      this.renderer.follow(this.myPos.x + Math.cos(this.input.aim) * lead, this.myPos.y + Math.sin(this.input.aim) * lead, dt, this.snapCamera);
      this.snapCamera = false;
    }

    this.renderer.draw(this.world, this.particles, dt, this.time);
    this.hud.draw(this, now);
  }

  buildWorld(rt, alpha, dt) {
    const br = this.buffer.bracket(rt);
    if (!br) return;
    const [a, b, k] = br;
    const tanks = [];
    for (const [id, eb] of b.tanks) {
      const r = this.roster.get(id);
      if (!r) continue;
      let t;
      if (id === this.myId) {
        const latest = this.buffer.latest.tanks.get(id) || eb;
        const p = this.pred.render(alpha);
        t = {
          id, x: p.x, y: p.y, hull: p.hull,
          turret: this.me.alive ? this.input.aim : latest[4] / 100,
          hp: latest[5], flags: latest[6], power: latest[7],
        };
        if (!this.me.alive) { t.x = latest[1]; t.y = latest[2]; t.hull = latest[3] / 100; }
        t.isMe = true;
        this.myPos = { x: t.x, y: t.y };
      } else {
        t = lerpTank(a.tanks.get(id), eb, k);
      }
      t.name = r.name;
      t.color = r.color;
      t.fx = this.updateFx(t, dt);
      tanks.push(t);
    }
    // Draw my tank last so it's on top
    tanks.sort((p, q) => (p.isMe ? 1 : 0) - (q.isMe ? 1 : 0));
    this.world.tanks = tanks;

    const missiles = [];
    for (const [id, mb] of b.missiles) {
      const ma = a.missiles.get(id) || mb;
      const m = {
        id,
        x: ma[1] + (mb[1] - ma[1]) * k,
        y: ma[2] + (mb[2] - ma[2]) * k,
        angle: ma[3] / 100 + angleDiff(mb[3] / 100, ma[3] / 100) * k,
      };
      missiles.push(m);
      if (Math.random() < 0.9) this.particles.missileTrail(m.x - Math.cos(m.angle) * 12, m.y - Math.sin(m.angle) * 12);
    }
    this.world.missiles = missiles;
    this.world.powerups = this.buffer.latest.pu;
    this.world.bullets = [...this.bullets.values()];
  }

  updateFx(t, dt) {
    let f = this.fx.get(t.id);
    if (!f) {
      f = { tread: 0, recoil: 0, flash: 0, lastX: t.x, lastY: t.y, trackAcc: 0, dustAcc: 0, smokeAcc: 0 };
      this.fx.set(t.id, f);
    }
    const dx = t.x - f.lastX, dy = t.y - f.lastY;
    const dist = Math.hypot(dx, dy);
    if (dist < 60 && t.flags & F_ALIVE) {
      const fwd = dx * Math.cos(t.hull) + dy * Math.sin(t.hull);
      f.tread += fwd * 0.5;
      f.trackAcc += dist;
      f.dustAcc += dist;
      if (f.trackAcc > 7) {
        this.renderer.stampTrack(t.x, t.y, t.hull);
        f.trackAcc = 0;
      }
      if (f.dustAcc > 26) {
        f.dustAcc = 0;
        const back = fwd >= 0 ? Math.PI : 0;
        for (const side of [-1, 1]) {
          const a = t.hull + back;
          const px = t.x + Math.cos(a) * 28 + Math.cos(t.hull + Math.PI / 2) * 18 * side;
          const py = t.y + Math.sin(a) * 28 + Math.sin(t.hull + Math.PI / 2) * 18 * side;
          this.particles.dust(px, py, this.renderer.theme.dust);
        }
      }
    }
    f.lastX = t.x; f.lastY = t.y;
    f.recoil = Math.max(0, f.recoil - dt * 45);
    f.flash = Math.max(0, f.flash - dt * 6);
    if (!(t.flags & F_ALIVE)) {
      f.smokeAcc += dt;
      if (f.smokeAcc > 0.09) { f.smokeAcc = 0; this.particles.wreckSmoke(t.x, t.y); }
    } else if (t.hp < 35) {
      // damaged tanks trail smoke
      f.smokeAcc += dt;
      if (f.smokeAcc > 0.15) {
        f.smokeAcc = 0;
        this.particles.spawn(0, t.x, t.y, (Math.random() - 0.5) * 20, -15, 1, 7, { grow: 16, alpha: 0.7, drag: 1 });
      }
    }
    return f;
  }

  updateBullets(dt) {
    for (const [id, b] of this.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.x < 0 || b.y < 0 || b.x > this.map.w || b.y > this.map.h) { this.bullets.delete(id); continue; }
      for (const s of this.solids) {
        if (pointInRect(b.x, b.y, s, 3)) { this.bullets.delete(id); break; }
      }
    }
  }
}
