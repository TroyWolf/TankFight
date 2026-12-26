import {
  TICK_RATE, DT, SNAP_EVERY, MAX_PLAYERS, MIN_TANKS, ROUND_TIME, ROUND_END_TIME,
  RESPAWN_TIME, SPAWN_SHIELD, TANK_RADIUS, BARREL_LENGTH, TANK_HP, SHELL_SPEED, SHELL_LIFE,
  SHELL_DAMAGE, SHELL_RADIUS, FIRE_COOLDOWN, RAPID_COOLDOWN, TRIPLE_SPREAD,
  MISSILE_SPEED, MISSILE_TURN, MISSILE_LIFE, MISSILE_DAMAGE, MISSILE_COOLDOWN,
  MISSILE_SPLASH, CRATE_HP, CRATE_DROP_CHANCE, POWERUP_DURATION, POWERUP_RADIUS,
  MAX_FIELD_POWERUPS, POWER, SPEED_MULT, REPAIR_AMOUNT, F_ALIVE, F_SHIELD, F_SPAWN,
  COLORS, BOT_NAMES, CHAT_MAX_LEN, CHAT_HISTORY, EMOTES,
} from '../shared/constants.js';
import { generateMap } from '../shared/map.js';
import { moveTank, solidsFor, angleDiff, pointInRect, resolveCircleRect } from '../shared/physics.js';
import { Bot, BOT_LEVELS, TRAIL_LEN } from './Bot.js';

const ROUND_SECONDS = Number(process.env.ROUND_SECONDS) || ROUND_TIME;
// Lobby chat rate limit: at most CHAT_BURST messages per CHAT_WINDOW_MS.
const CHAT_BURST = 5;
const CHAT_WINDOW_MS = 5000;
// How long a dropped player's seat is held for them to reconnect.
const RECONNECT_MS = Number(process.env.RECONNECT_MS) || 90_000;
// How long a dropped host keeps host before it passes to a connected player.
const HOST_GRACE_MS = Number(process.env.HOST_GRACE_MS) || 20_000;
// How long an empty private room stays open for someone to (re)join.
const EMPTY_ROOM_MS = Number(process.env.EMPTY_ROOM_MS) || 300_000;
const NEW_HOST_MSG = 'The host disconnected. You are now the host.';

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

export class Room {
  /** `pub` is { name, level } for a public room, or null for a private one. */
  constructor(code, pub, onEmpty) {
    const isPublic = !!pub;
    this.code = code;
    this.name = pub?.name ?? null;
    this.isPublic = isPublic;
    this.onEmpty = onEmpty;
    this.players = new Map();
    this.nextId = 1;
    this.bullets = [];
    this.nextBulletId = 1;
    this.powerups = [];
    this.nextPowerId = 1;
    this.events = [];
    this.tick = 0;
    this.rosterDirty = true;
    this.standings = null;
    this.hostId = null;
    this.hadHost = false;
    this.emptyTimer = null;
    this.fillBots = true;
    this.botLevel = pub?.level ?? 'normal';
    this.lobbyDirty = true;
    this.chatLog = [];
    this.newRound(false);
    if (!isPublic) this.state = 'lobby';

    const stepMs = 1000 / TICK_RATE;
    this.lastTime = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      let n = 0;
      while (now - this.lastTime >= stepMs && n < 5) {
        this.step();
        this.lastTime += stepMs;
        n++;
      }
      if (now - this.lastTime > stepMs * 5) this.lastTime = now; // don't spiral after a stall
    }, stepMs / 2);
  }

  get humanCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot) n++;
    return n;
  }

  get isFull() { return this.humanCount >= MAX_PLAYERS; }

  destroy() {
    clearInterval(this.timer);
    clearTimeout(this.emptyTimer);
    for (const p of this.players.values()) this.clearTimers(p);
  }

  // ---------------------------------------------------------------- players

  createTank(name, color, bot) {
    const t = {
      id: this.nextId++,
      name, color, bot, ws: null,
      token: null, offline: false, offlineAt: 0, dropTimer: null, hostTimer: null,
      x: 0, y: 0, hull: 0, turret: 0, vx: 0, vy: 0,
      hp: TANK_HP, alive: false, respawnAt: 0, spawnShieldUntil: 0,
      power: POWER.NONE, powerUntil: 0,
      kills: 0, deaths: 0, streak: 0,
      cooldown: 0,
      lastHitBy: 0, lastHitAt: 0, trail: [],
      inputs: [], lastSeq: 0, chatTimes: [],
      input: { mx: 0, my: 0, aim: 0, fire: false },
    };
    this.players.set(t.id, t);
    this.respawn(t);
    this.rosterDirty = true;
    return t;
  }

  addHuman(ws, name, colorIdx, token = null) {
    clearTimeout(this.emptyTimer);
    this.emptyTimer = null;
    const t = this.createTank(name, COLORS[colorIdx] || COLORS[0], null);
    t.ws = ws;
    t.token = token;
    const takesHost = this.hostId === null || !this.players.has(this.hostId);
    if (takesHost) this.hostId = t.id;
    this.lobbyDirty = true;
    this.balanceBots();
    if (!this.isPublic) this.pushChat({ sys: `${name} joined` });
    this.sendWelcome(t);
    if (takesHost) {
      if (this.hadHost && !this.isPublic) this.send(t, { t: 'host', msg: NEW_HOST_MSG });
      this.hadHost = true;
    } else {
      this.ensureHost(); // the host may be long gone with nobody else connected
    }
    return t;
  }

  sendWelcome(t) {
    this.send(t, {
      t: 'welcome',
      id: t.id,
      token: t.token, // may be an adopted seat's token; the client keeps it
      room: this.code,
      name: this.name, // public rooms only
      isPublic: this.isPublic,
      host: this.hostId,
      fillBots: this.fillBots,
      botLevel: this.botLevel,
      map: this.map,
      crates: this.crateAlive.map((a) => (a ? 1 : 0)),
      roster: this.roster(),
      state: this.state,
      standings: this.state === 'end' ? this.standings : null,
      chat: this.isPublic ? [] : this.chatLog,
    });
  }

  findByToken(token) {
    if (!token) return null;
    for (const p of this.players.values()) if (!p.bot && p.token === token) return p;
    return null;
  }

  clearTimers(t) {
    clearTimeout(t.dropTimer);
    clearTimeout(t.hostTimer);
    t.dropTimer = t.hostTimer = null;
  }

  /** The player's socket closed: hold their seat for a while instead of removing them. */
  disconnect(t, ws) {
    if (t.ws !== ws || !this.players.has(t.id)) return;
    t.ws = null;
    t.offline = true;
    t.offlineAt = Date.now();
    t.inputs.length = 0;
    t.input = { mx: 0, my: 0, aim: t.turret, fire: false };
    this.rosterDirty = true;
    this.lobbyDirty = true;
    this.clearTimers(t);
    t.dropTimer = setTimeout(() => this.removePlayer(t), RECONNECT_MS);
    if (t.id === this.hostId) t.hostTimer = setTimeout(() => this.ensureHost(), HOST_GRACE_MS);
  }

  /** A dropped player came back on a new socket. */
  resume(t, ws) {
    this.clearTimers(t);
    if (t.ws && t.ws !== ws) {
      // Tell the old socket it was taken over so that tab stops reconnecting.
      this.send(t, { t: 'replaced' });
      try { t.ws.close(); } catch { /* already gone */ }
    }
    t.ws = ws;
    t.offline = false;
    t.inputs.length = 0;
    t.lastSeq = 0; // the client restarts its input sequence
    this.rosterDirty = true;
    this.lobbyDirty = true;
    this.sendWelcome(t);
    this.ensureHost();
    return t;
  }

  /** Make sure the host is connected, or only briefly away; otherwise hand host on. */
  ensureHost() {
    const host = this.players.get(this.hostId);
    if (host && (!host.offline || Date.now() - host.offlineAt < HOST_GRACE_MS)) return;
    let next = null;
    for (const p of this.players.values()) if (!p.bot && !p.offline && (!next || p.id < next.id)) next = p;
    if (!next) {
      if (!host) this.hostId = null;
      return;
    }
    this.hostId = next.id;
    this.lobbyDirty = true;
    if (!this.isPublic) this.send(next, { t: 'host', msg: NEW_HOST_MSG });
  }

  removePlayer(t) {
    if (!this.players.has(t.id)) return;
    this.clearTimers(t);
    this.players.delete(t.id);
    this.bullets = this.bullets.filter((b) => b.owner !== t.id);
    this.rosterDirty = true;
    this.lobbyDirty = true;
    if (!this.isPublic && !t.bot) this.pushChat({ sys: `${t.name} left` });
    if (this.humanCount === 0) {
      if (this.isPublic) { this.onEmpty(this); return; }
      // Keep an empty private room open a while so the host (or anyone with
      // the link) can still get in; the first one in becomes host.
      this.hostId = null;
      if (this.state !== 'lobby') this.returnToLobby();
      else this.balanceBots();
      clearTimeout(this.emptyTimer);
      this.emptyTimer = setTimeout(() => this.onEmpty(this), EMPTY_ROOM_MS);
      return;
    }
    if (t.id === this.hostId) this.hostId = null;
    this.ensureHost();
    this.balanceBots();
  }

  startGame(t) {
    if (t.id !== this.hostId || this.state !== 'lobby') return;
    // Each client builds a fresh Game whose input seq restarts at 1, so forget
    // the last round's sequence numbers or every new input would be dropped.
    for (const p of this.players.values()) {
      if (!p.bot) { p.lastSeq = 0; p.inputs.length = 0; }
    }
    this.newRound(true);
    this.balanceBots();
    this.lobbyDirty = true;
  }

  setFillBots(t, on) {
    if (t.id !== this.hostId || this.state !== 'lobby') return;
    this.fillBots = on;
    this.lobbyDirty = true;
  }

  setBotLevel(t, level) {
    if (t.id !== this.hostId || this.state !== 'lobby' || !BOT_LEVELS.includes(level)) return;
    this.botLevel = level;
    // Bots only exist once a game starts, but keep any that do in step.
    for (const p of this.players.values()) if (p.bot) p.bot = new Bot(level);
    this.lobbyDirty = true;
  }

  // ---------------------------------------------------------------- chat

  /** Lobby chat is for private rooms between battles only. */
  canChat(t) {
    if (this.isPublic || this.state !== 'lobby' || t.bot) return false;
    const now = Date.now();
    t.chatTimes = t.chatTimes.filter((ts) => now - ts < CHAT_WINDOW_MS);
    if (t.chatTimes.length >= CHAT_BURST) return false;
    t.chatTimes.push(now);
    return true;
  }

  chat(t, text) {
    // Strip control and bidi-override characters but keep zero-width joiners
    // so multi-part emoji survive; cut by code point so emoji aren't split.
    const flat = String(text ?? '').replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim();
    const clean = Array.from(flat).slice(0, CHAT_MAX_LEN).join('').trim();
    if (!clean || !this.canChat(t)) return;
    this.pushChat({ from: t.id, name: t.name, color: t.color, text: clean });
  }

  emote(t, idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= EMOTES.length || !this.canChat(t)) return;
    this.pushChat({ from: t.id, name: t.name, color: t.color, e: idx });
  }

  pushChat(entry) {
    this.chatLog.push(entry);
    if (this.chatLog.length > CHAT_HISTORY) this.chatLog.splice(0, this.chatLog.length - CHAT_HISTORY);
    this.broadcast({ t: 'chat', m: entry });
  }

  returnToLobby() {
    this.state = 'lobby';
    this.standings = null;
    this.bullets = [];
    this.powerups = [];
    this.balanceBots();
    this.lobbyDirty = true;
  }

  balanceBots() {
    const humans = this.humanCount;
    const bots = [...this.players.values()].filter((p) => p.bot);
    const noBots = humans === 0 || this.state === 'lobby' || (!this.isPublic && !this.fillBots);
    const want = noBots ? 0 : Math.max(0, MIN_TANKS - humans);
    if (bots.length < want) {
      const used = new Set([...this.players.values()].map((p) => p.name));
      for (let i = bots.length; i < want; i++) {
        const free = BOT_NAMES.filter((n) => !used.has(n));
        const name = free[Math.floor(Math.random() * free.length)] || 'Bot';
        used.add(name);
        const taken = new Set([...this.players.values()].map((p) => p.color));
        const freeColors = COLORS.filter((c) => !taken.has(c));
        const pool = freeColors.length ? freeColors : COLORS;
        const color = pool[Math.floor(Math.random() * pool.length)];
        this.createTank(name, color, new Bot(this.botLevel));
      }
    } else if (bots.length > want) {
      bots.sort((a, b) => a.kills - b.kills);
      for (let i = 0; i < bots.length - want; i++) this.players.delete(bots[i].id);
      this.rosterDirty = true;
    }
  }

  roster() {
    return [...this.players.values()].map((p) => [p.id, p.name, p.color, p.bot ? 1 : 0, p.kills, p.deaths, p.offline ? 1 : 0]);
  }

  handleInput(t, msg) {
    // ['i', seq, mx*100, my*100, aim*1000, fire]
    const seq = msg[1] | 0;
    const mx = Math.max(-100, Math.min(100, Number(msg[2]) || 0)) / 100;
    const my = Math.max(-100, Math.min(100, Number(msg[3]) || 0)) / 100;
    const aim = (Number(msg[4]) || 0) / 1000;
    const fire = !!msg[5];
    if (seq <= t.lastSeq && t.lastSeq - seq < 100000) return;
    t.inputs.push({ seq, mx, my, aim, fire });
    if (t.inputs.length > 12) t.inputs.splice(0, t.inputs.length - 6);
  }

  // ---------------------------------------------------------------- rounds

  newRound(announce = true) {
    const seed = (Math.random() * 2 ** 31) | 0;
    this.map = generateMap(seed, Math.max(MIN_TANKS, this.humanCount));
    this.crateHp = this.map.crates.map(() => CRATE_HP);
    this.crateAlive = this.map.crates.map(() => true);
    this.solids = solidsFor(this.map, this.crateAlive);
    this.bullets = [];
    this.powerups = [];
    this.state = 'play';
    this.standings = null;
    this.roundEndTick = this.tick + ROUND_SECONDS * TICK_RATE;
    this.nextPowerupTick = this.tick + 5 * TICK_RATE;
    for (const t of this.players.values()) {
      t.kills = 0; t.deaths = 0; t.streak = 0;
      t.power = POWER.NONE;
      this.respawn(t);
    }
    this.rosterDirty = true;
    if (announce) {
      this.broadcast({
        t: 'round',
        map: this.map,
        crates: this.crateAlive.map(() => 1),
      });
    }
  }

  endRound() {
    this.state = 'end';
    this.nextRoundTick = this.tick + ROUND_END_TIME * TICK_RATE;
    this.bullets = [];
    this.standings = [...this.players.values()]
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
      .map((p) => [p.id, p.kills, p.deaths]);
    this.broadcast({ t: 'end', standings: this.standings });
  }

  respawn(t) {
    // Pick a spawn far from living enemies, with a bit of randomness.
    const others = [...this.players.values()].filter((p) => p.alive && p !== t);
    const scored = this.map.spawns.map((s) => {
      let d = 1e9;
      for (const o of others) d = Math.min(d, Math.hypot(o.x - s[0], o.y - s[1]));
      return { s, d: d + Math.random() * 200 };
    });
    scored.sort((a, b) => b.d - a.d);
    const s = scored[0].s;
    t.x = s[0]; t.y = s[1];
    t.hull = Math.atan2(this.map.h / 2 - t.y, this.map.w / 2 - t.x);
    t.turret = t.hull;
    t.hp = TANK_HP;
    t.alive = true;
    t.cooldown = 0;
    t.spawnShieldUntil = this.tick + SPAWN_SHIELD * TICK_RATE;
    t.inputs.length = 0;
    t.trail.length = 0;
    t.lastHitBy = 0;
    this.events.push(['r', t.id]);
  }

  // ---------------------------------------------------------------- simulation

  step() {
    this.tick++;
    if (this.state === 'end' || this.state === 'lobby') {
      for (const t of this.players.values()) {
        if (t.inputs.length) { t.lastSeq = t.inputs[t.inputs.length - 1].seq; t.inputs.length = 0; }
      }
      if (this.state === 'end' && this.tick >= this.nextRoundTick) {
        if (this.isPublic) this.newRound();
        else this.returnToLobby();
      }
    } else {
      this.simulate();
      if (this.tick >= this.roundEndTick) this.endRound();
    }
    if (this.tick % SNAP_EVERY === 0) this.sendSnapshots();
  }

  simulate() {
    const tick = this.tick;
    for (const t of this.players.values()) {
      if (!t.alive) {
        if (t.inputs.length) { t.lastSeq = t.inputs[t.inputs.length - 1].seq; t.inputs.length = 0; }
        if (tick >= t.respawnAt) this.respawn(t);
        continue;
      }
      if (t.power && tick >= t.powerUntil) t.power = POWER.NONE;
      const px = t.x, py = t.y;
      const speedMul = t.power === POWER.SPEED ? SPEED_MULT : 1;

      if (t.bot) {
        t.input = t.bot.think(this, t);
        moveTank(t, t.input, DT, this.solids, this.map.w, this.map.h, speedMul);
      } else {
        // Usually one input per tick; catch up if the client got ahead.
        const n = t.inputs.length > 3 ? 2 : 1;
        for (let k = 0; k < n && t.inputs.length; k++) {
          const inp = t.inputs.shift();
          t.input = inp;
          t.lastSeq = inp.seq;
          moveTank(t, inp, DT, this.solids, this.map.w, this.map.h, speedMul);
        }
      }
      t.turret = t.input.aim;
      t.vx = (t.x - px) / DT;
      t.vy = (t.y - py) / DT;
      t.trail.push({ x: t.x, y: t.y, vx: t.vx, vy: t.vy });
      if (t.trail.length > TRAIL_LEN) t.trail.shift();

      if (t.cooldown > 0) t.cooldown--;
      if (t.input.fire && t.cooldown <= 0) this.fire(t);
    }

    this.separateTanks();
    this.updateBullets();
    this.updatePowerups();
  }

  separateTanks() {
    const list = [...this.players.values()].filter((t) => t.alive);
    const min = TANK_RADIUS * 2;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d < min && d > 0.01) {
          const push = (min - d) / 2;
          const nx = dx / d, ny = dy / d;
          a.x -= nx * push; a.y -= ny * push;
          b.x += nx * push; b.y += ny * push;
          for (const s of this.solids) { resolveCircleRect(a, TANK_RADIUS, s); resolveCircleRect(b, TANK_RADIUS, s); }
        }
      }
    }
  }

  fire(t) {
    const missile = t.power === POWER.MISSILE;
    const angles = t.power === POWER.TRIPLE ? [-TRIPLE_SPREAD, 0, TRIPLE_SPREAD] : [0];
    t.cooldown = missile ? MISSILE_COOLDOWN : t.power === POWER.RAPID ? RAPID_COOLDOWN : FIRE_COOLDOWN;
    for (const off of angles) {
      const a = t.turret + off;
      const speed = missile ? MISSILE_SPEED : SHELL_SPEED;
      const len = this.muzzleReach(t, a);
      const b = {
        id: this.nextBulletId++,
        owner: t.id,
        kind: missile ? 1 : 0,
        x: t.x + Math.cos(a) * len,
        y: t.y + Math.sin(a) * len,
        angle: a,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: Math.round((missile ? MISSILE_LIFE : SHELL_LIFE) * TICK_RATE),
      };
      this.bullets.push(b);
      this.events.push(['f', t.id, b.id, Math.round(b.x), Math.round(b.y), r3(a), b.kind]);
    }
  }

  // How far along the barrel a shell can spawn: the muzzle tip, or the first
  // point that is inside a wall/crate so a barrel poking into cover can't
  // spawn shells on the far side of it.
  muzzleReach(t, a) {
    const c = Math.cos(a), s = Math.sin(a);
    for (let d = TANK_RADIUS; d < BARREL_LENGTH; d += 6) {
      const x = t.x + c * d, y = t.y + s * d;
      for (const w of this.map.walls) if (pointInRect(x, y, w, SHELL_RADIUS)) return d;
      for (let i = 0; i < this.map.crates.length; i++) {
        if (this.crateAlive[i] && pointInRect(x, y, this.map.crates[i], SHELL_RADIUS)) return d;
      }
    }
    return BARREL_LENGTH;
  }

  updateBullets() {
    const alive = [];
    const tanks = [...this.players.values()].filter((t) => t.alive);
    for (const b of this.bullets) {
      if (b.kind === 1) this.steerMissile(b, tanks);
      let hit = null;
      const sub = 3;
      for (let s = 0; s < sub && !hit; s++) {
        b.x += (b.vx * DT) / sub;
        b.y += (b.vy * DT) / sub;
        if (b.x < 0 || b.y < 0 || b.x > this.map.w || b.y > this.map.h) { hit = { what: 0 }; break; }
        for (const w of this.map.walls) {
          if (pointInRect(b.x, b.y, w, SHELL_RADIUS)) { hit = { what: 0 }; break; }
        }
        if (hit) break;
        for (let i = 0; i < this.map.crates.length; i++) {
          if (this.crateAlive[i] && pointInRect(b.x, b.y, this.map.crates[i], SHELL_RADIUS)) { hit = { what: 2, crate: i }; break; }
        }
        if (hit) break;
        for (const t of tanks) {
          if (t.id === b.owner || !t.alive) continue;
          const dx = t.x - b.x, dy = t.y - b.y;
          if (dx * dx + dy * dy < (TANK_RADIUS + SHELL_RADIUS) ** 2) { hit = { what: 1, tank: t }; break; }
        }
      }
      if (!hit && --b.life <= 0) hit = { what: 3 };
      if (!hit) { alive.push(b); continue; }

      const shooter = this.players.get(b.owner);
      this.events.push(['h', b.id, Math.round(b.x), Math.round(b.y), hit.what, b.kind]);
      if (b.kind === 1) {
        // Missiles explode with splash damage.
        for (const t of tanks) {
          if (!t.alive || t.id === b.owner) continue;
          const d = Math.hypot(t.x - b.x, t.y - b.y);
          if (d < MISSILE_SPLASH + TANK_RADIUS) {
            const fall = t === hit.tank ? 1 : Math.max(0.3, 1 - d / (MISSILE_SPLASH + TANK_RADIUS));
            this.damage(t, Math.round(MISSILE_DAMAGE * fall), shooter);
          }
        }
        for (let i = 0; i < this.map.crates.length; i++) {
          if (!this.crateAlive[i]) continue;
          const c = this.map.crates[i];
          if (Math.hypot(c[0] + c[2] / 2 - b.x, c[1] + c[3] / 2 - b.y) < MISSILE_SPLASH + 30) this.damageCrate(i, MISSILE_DAMAGE);
        }
      } else if (hit.what === 1) {
        this.damage(hit.tank, SHELL_DAMAGE, shooter);
      } else if (hit.what === 2) {
        this.damageCrate(hit.crate, SHELL_DAMAGE);
      }
    }
    this.bullets = alive;
  }

  steerMissile(b, tanks) {
    let best = null, bestD = 950;
    for (const t of tanks) {
      if (t.id === b.owner || !t.alive) continue;
      const d = Math.hypot(t.x - b.x, t.y - b.y);
      const off = Math.abs(angleDiff(Math.atan2(t.y - b.y, t.x - b.x), b.angle));
      if (off < 1.9 && d < bestD) { best = t; bestD = d; }
    }
    if (best) {
      const want = Math.atan2(best.y - b.y, best.x - b.x);
      const d = angleDiff(want, b.angle);
      const m = MISSILE_TURN * DT;
      b.angle += Math.max(-m, Math.min(m, d));
      b.vx = Math.cos(b.angle) * MISSILE_SPEED;
      b.vy = Math.sin(b.angle) * MISSILE_SPEED;
    }
  }

  damage(t, amount, attacker) {
    if (!t.alive) return;
    if (this.tick < t.spawnShieldUntil) { this.events.push(['d', t.id, 0]); return; }
    if (t.power === POWER.SHIELD) { this.events.push(['d', t.id, 0]); return; }
    t.hp -= amount;
    if (attacker && attacker !== t) { t.lastHitBy = attacker.id; t.lastHitAt = this.tick; }
    this.events.push(['d', t.id, amount, attacker ? attacker.id : 0]);
    if (t.hp <= 0) this.kill(t, attacker);
  }

  kill(victim, killer) {
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    victim.streak = 0;
    victim.power = POWER.NONE;
    if (victim.bot) victim.bot.died();
    victim.respawnAt = this.tick + RESPAWN_TIME * TICK_RATE;
    let streak = 0;
    if (killer && killer !== victim && this.players.has(killer.id)) {
      killer.kills++;
      killer.streak++;
      streak = killer.streak;
    }
    this.events.push(['k', killer ? killer.id : 0, victim.id, Math.round(victim.x), Math.round(victim.y), streak]);
    this.rosterDirty = true;
  }

  damageCrate(i, amount) {
    if (!this.crateAlive[i]) return;
    this.crateHp[i] -= amount;
    if (this.crateHp[i] > 0) return;
    this.crateAlive[i] = false;
    this.solids = solidsFor(this.map, this.crateAlive);
    this.events.push(['c', i]);
    if (Math.random() < CRATE_DROP_CHANCE && this.powerups.length < MAX_FIELD_POWERUPS + 3) {
      const c = this.map.crates[i];
      this.spawnPowerup(c[0] + c[2] / 2, c[1] + c[3] / 2);
    }
  }

  spawnPowerup(x, y) {
    const types = [POWER.TRIPLE, POWER.RAPID, POWER.SHIELD, POWER.SPEED, POWER.REPAIR, POWER.MISSILE];
    const type = types[Math.floor(Math.random() * types.length)];
    this.powerups.push({ id: this.nextPowerId++, type, x: Math.round(x), y: Math.round(y) });
  }

  updatePowerups() {
    if (this.tick >= this.nextPowerupTick) {
      this.nextPowerupTick = this.tick + (6 + Math.random() * 6) * TICK_RATE;
      if (this.powerups.length < MAX_FIELD_POWERUPS) {
        for (let tries = 0; tries < 30; tries++) {
          const x = 80 + Math.random() * (this.map.w - 160);
          const y = 80 + Math.random() * (this.map.h - 160);
          if (this.solids.some((s) => pointInRect(x, y, s, 40))) continue;
          this.spawnPowerup(x, y);
          break;
        }
      }
    }
    const reach = (TANK_RADIUS + POWERUP_RADIUS) ** 2;
    this.powerups = this.powerups.filter((p) => {
      for (const t of this.players.values()) {
        if (!t.alive) continue;
        if ((t.x - p.x) ** 2 + (t.y - p.y) ** 2 < reach) {
          if (p.type === POWER.REPAIR) {
            t.hp = Math.min(TANK_HP, t.hp + REPAIR_AMOUNT);
          } else {
            t.power = p.type;
            t.powerUntil = this.tick + POWERUP_DURATION * TICK_RATE;
          }
          this.events.push(['p', t.id, p.type, p.id]);
          return false;
        }
      }
      return true;
    });
  }

  // ---------------------------------------------------------------- network

  send(t, obj) {
    if (t.ws && t.ws.readyState === 1) t.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
  }

  broadcast(obj) {
    const s = JSON.stringify(obj);
    for (const t of this.players.values()) this.send(t, s);
  }

  sendSnapshots() {
    if (this.rosterDirty) {
      this.rosterDirty = false;
      this.broadcast({ t: 'roster', roster: this.roster() });
    }
    if (this.lobbyDirty) {
      this.lobbyDirty = false;
      if (!this.isPublic) {
        this.broadcast({ t: 'lobby', state: this.state, host: this.hostId, fillBots: this.fillBots, botLevel: this.botLevel, roster: this.roster() });
      }
    }
    if (this.state === 'lobby') { this.events = []; return; }
    const tk = [];
    for (const t of this.players.values()) {
      let flags = 0;
      if (t.alive) flags |= F_ALIVE;
      if (t.power === POWER.SHIELD) flags |= F_SHIELD;
      if (this.tick < t.spawnShieldUntil) flags |= F_SPAWN;
      tk.push([t.id, Math.round(t.x), Math.round(t.y), Math.round(t.hull * 100), Math.round(t.turret * 100), Math.max(0, t.hp), flags, t.power]);
    }
    const ms = this.bullets.filter((b) => b.kind === 1).map((b) => [b.id, Math.round(b.x), Math.round(b.y), Math.round(b.angle * 100)]);
    const pu = this.powerups.map((p) => [p.id, p.type, p.x, p.y]);
    const rt = this.state === 'play' ? Math.max(0, Math.round(((this.roundEndTick - this.tick) / TICK_RATE) * 10) / 10) : 0;
    const common = JSON.stringify({ t: 's', ts: Date.now(), st: this.state === 'play' ? 0 : 1, rt, tk, ms, pu, ev: this.events }).slice(1);
    this.events = [];
    for (const t of this.players.values()) {
      if (!t.ws) continue;
      const powerLeft = t.power ? Math.max(0, Math.round((t.powerUntil - this.tick) / TICK_RATE * 10) / 10) : 0;
      const a = [t.lastSeq, r2(t.x), r2(t.y), r3(t.hull), powerLeft, t.alive ? 0 : Math.max(0, Math.ceil((t.respawnAt - this.tick) / TICK_RATE))];
      this.send(t, '{"a":' + JSON.stringify(a) + ',' + common);
    }
  }
}
