// Human-like AI. Bots see the world a beat late (like a person reacting
// through a phone screen and a network), settle their aim over time, fire
// deliberate shots instead of streams, wobble around rather than kiting
// perfectly, get distracted, retreat when hurt, and avoid ganging up on
// humans. Strength comes from a per-room difficulty profile.
import { TANK_RADIUS, SHELL_SPEED, MISSILE_SPEED, POWER, TICK_RATE, FIRE_COOLDOWN } from '../shared/constants.js';
import { angleDiff, segmentBlocked, pointInRect } from '../shared/physics.js';

// Bots only fight what a player could see on a phone screen
// (about 1080 x 640 world units around them).
const SIGHT_X = 540;
const SIGHT_Y = 320;
export const TRAIL_LEN = 16;    // ticks of position history kept per tank

export const PROFILES = {
  easy: {
    skill: [0.15, 0.4],         // 0..1 rolled per bot, 1 = sharpest
    lag: 0.45,                  // seconds of perception delay
    aimError: 0.22,             // radians of per-shot spread once settled
    settle: 2.2,                // seconds for aim to settle on a new target
    turret: 1.3,                // rad/s base turret slew (+1 * skill)
    reaction: 1.1,              // seconds before first shot at a new target
    shotGap: [0.8, 1.4],        // seconds between deliberate shots
    burst: [1, 3],              // shots per burst
    pause: [1.0, 2.0],          // seconds between bursts
    humanBias: 160,             // targeting penalty for humans (prefer bots)
    distract: 0.06,             // chance per decision to zone out briefly
  },
  normal: {
    skill: [0.3, 0.6],
    lag: 0.3,
    aimError: 0.15,
    settle: 1.5,
    turret: 1.8,
    reaction: 0.75,
    shotGap: [0.55, 1.0],
    burst: [2, 4],
    pause: [0.7, 1.5],
    humanBias: 80,
    distract: 0.04,
  },
  hard: {
    skill: [0.55, 0.85],
    lag: 0.12,
    aimError: 0.08,
    settle: 0.8,
    turret: 2.6,
    reaction: 0.45,
    shotGap: [0, 0],            // max rate during bursts
    burst: [3, 5],
    pause: [0.5, 1.1],
    humanBias: 0,
    distract: 0.01,
  },
};
export const BOT_LEVELS = Object.keys(PROFILES);

const rand = (a, b) => a + Math.random() * (b - a);
const secs = (s) => Math.round(s * TICK_RATE);

// Where a bot believes `o` is: its position `lag` ticks ago.
function seen(o, lag) {
  const tr = o.trail;
  if (!tr || !tr.length) return o;
  return tr[Math.max(0, tr.length - 1 - lag)];
}

export class Bot {
  constructor(level = 'normal') {
    this.level = PROFILES[level] ? level : 'normal';
    const P = (this.p = PROFILES[this.level]);
    this.skill = rand(P.skill[0], P.skill[1]);
    this.lag = secs(P.lag * (1.15 - this.skill * 0.3));
    this.targetId = 0;
    this.targetSince = 0;
    this.retargetTick = 0;
    this.aimErr = 0;
    this.strafe = Math.random() < 0.5 ? 1 : -1;
    this.strafeUntil = 0;
    this.moveStyle = 0;           // 0 strafe, 1 push in, 2 hold still
    this.moveStyleUntil = 0;
    this.wander = null;
    this.wanderUntil = 0;
    this.distractedUntil = 0;
    this.stuck = 0;
    this.avoidUntil = 0;
    this.avoidAngle = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.wobbleSeed = Math.random() * 100;
    this.nextShot = 0;
    this.shotsLeft = 0;
    this.reaction = 0;
    this.lastAlive = false;
  }

  pickTarget(room, t) {
    const tick = room.tick;
    // How many other bots are already on each target.
    const hunted = new Map();
    for (const o of room.players.values()) {
      if (o !== t && o.bot && o.alive && o.bot.targetId) hunted.set(o.bot.targetId, (hunted.get(o.bot.targetId) || 0) + 1);
    }
    const revenge = t.lastHitBy && tick - t.lastHitAt < secs(4) ? t.lastHitBy : 0;
    let best = null, bestScore = Infinity;
    for (const o of room.players.values()) {
      if (o === t || !o.alive) continue;
      const s = seen(o, this.lag);
      const dx = s.x - t.x, dy = s.y - t.y;
      const d = Math.hypot(dx, dy);
      if (d > 1000) continue;
      const inSight = Math.abs(dx) < SIGHT_X && Math.abs(dy) < SIGHT_Y;
      const visible = inSight && !segmentBlocked(t.x, t.y, s.x, s.y, room.solids);
      let score = d + (visible ? 0 : 400) + (inSight ? 0 : 300);
      if (o.id === this.targetId) score -= 150;
      if (o.id === revenge) score -= 250;
      if (!o.bot) {
        score += this.p.humanBias;
        score += (hunted.get(o.id) || 0) * 450;     // don't gang up on people
      } else {
        score += (hunted.get(o.id) || 0) * 120;
      }
      if (score < bestScore) { bestScore = score; best = o; }
    }
    const newId = best ? best.id : 0;
    if (newId !== this.targetId) {
      this.targetSince = tick;
      this.reaction = tick + secs(this.p.reaction * (1.2 - this.skill * 0.4) + rand(0, 0.25));
      this.shotsLeft = 0;
    }
    this.targetId = newId;
  }

  rollAimError(tick) {
    // Large while still sizing up a fresh target, narrowing to the
    // profile's settled spread.
    const settle = Math.min(1, (tick - this.targetSince) / Math.max(1, secs(this.p.settle)));
    const spread = this.p.aimError * (1.3 - this.skill * 0.6) * (1 + (1 - settle) * 2.2);
    this.aimErr = (Math.random() * 2 - 1) * spread;
  }

  think(room, t) {
    const tick = room.tick;
    const P = this.p;

    if (!this.lastAlive) {
      // Freshly (re)spawned: take a moment to get bearings.
      this.reaction = Math.max(this.reaction, tick + secs(rand(0.8, 1.3)));
      this.targetId = 0;
    }
    this.lastAlive = true;

    if (tick >= this.retargetTick) {
      this.retargetTick = tick + 8 + Math.floor(Math.random() * 12);
      this.pickTarget(room, t);
      this.rollAimError(tick);
      if (tick >= this.distractedUntil && Math.random() < P.distract) {
        this.distractedUntil = tick + secs(rand(0.5, 1.5));
        this.wander = null;
      }
    }
    if (tick >= this.strafeUntil) {
      this.strafeUntil = tick + secs(rand(1.5, 4));
      if (Math.random() < 0.6) this.strafe *= -1;
    }
    if (tick >= this.moveStyleUntil) {
      const r = Math.random();
      this.moveStyle = r < 0.65 ? 0 : r < 0.85 ? 1 : 2;
      this.moveStyleUntil = tick + secs(this.moveStyle === 0 ? rand(1.5, 3.5) : rand(0.4, 1.2));
    }

    const distracted = tick < this.distractedUntil;
    const target = this.targetId ? room.players.get(this.targetId) : null;
    const hasTarget = !!(target && target.alive) && !distracted;
    const hurt = t.hp <= 30 && t.power !== POWER.SHIELD;

    // Power-up seeking (a hurt bot looks harder for repairs)
    let goal = null;
    let bestPu = 480;
    for (const p of room.powerups) {
      const d = Math.hypot(p.x - t.x, p.y - t.y);
      if (p.type === POWER.REPAIR && t.hp > 80) continue;
      const reach = p.type === POWER.REPAIR && hurt ? d * 0.5 : d;
      if (reach < bestPu) { bestPu = reach; goal = { x: p.x, y: p.y }; }
    }

    let mx = 0, my = 0;
    let aim = t.turret;
    let fire = false;

    if (hasTarget) {
      const s = seen(target, this.lag);
      const dx = s.x - t.x, dy = s.y - t.y;
      const dist = Math.hypot(dx, dy) || 1;
      const inSight = Math.abs(dx) < SIGHT_X && Math.abs(dy) < SIGHT_Y;
      const visible = inSight && !segmentBlocked(t.x, t.y, s.x, s.y, room.solids);
      if (!inSight) this.reaction = Math.max(this.reaction, tick + secs(0.4));

      // Aim at where the target was, led by its (stale) velocity.
      const speed = t.power === POWER.MISSILE ? MISSILE_SPEED : SHELL_SPEED;
      const lead = (dist / speed) * this.skill * 0.8;
      const wobble = Math.sin(tick * 0.13 + this.wobbleSeed) * 0.08 * (1.2 - this.skill);
      const want = Math.atan2(dy + (s.vy || 0) * lead, dx + (s.vx || 0) * lead) + this.aimErr + wobble;
      const slew = (P.turret + this.skill) / TICK_RATE;
      const d = angleDiff(want, t.turret);
      aim = t.turret + Math.max(-slew, Math.min(slew, d));

      // Deliberate shots in short bursts with pauses between.
      if (visible && tick >= this.reaction && tick >= this.nextShot && Math.abs(angleDiff(want, aim)) < 0.08) {
        if (this.shotsLeft <= 0) this.shotsLeft = Math.round(rand(P.burst[0], P.burst[1]));
        fire = true;
        this.shotsLeft--;
        const gap = Math.max(FIRE_COOLDOWN, secs(rand(P.shotGap[0], P.shotGap[1])));
        this.nextShot = tick + (this.shotsLeft > 0 ? gap : gap + secs(rand(P.pause[0], P.pause[1])));
        this.rollAimError(tick);
      }

      if (hurt && !goal) {
        // Back off, still facing the threat.
        const nx = dx / dist, ny = dy / dist;
        mx = -nx + -ny * this.strafe * 0.5;
        my = -ny + nx * this.strafe * 0.5;
      } else if (!goal) {
        const nx = dx / dist, ny = dy / dist;
        let fwd = 0, side = 0.8;
        if (!visible || dist > 460) fwd = 1;
        else if (dist < 200) fwd = -0.7;
        if (this.moveStyle === 1 && visible) { fwd = 1; side = 0.3; }        // push in
        else if (this.moveStyle === 2 && visible) { fwd = 0; side = 0; }     // stop to line up
        mx = nx * fwd + -ny * this.strafe * side;
        my = ny * fwd + nx * this.strafe * side;
      }
    } else if (!goal) {
      if (!this.wander || tick > this.wanderUntil || Math.hypot(this.wander.x - t.x, this.wander.y - t.y) < 60) {
        this.wander = { x: 100 + Math.random() * (room.map.w - 200), y: 100 + Math.random() * (room.map.h - 200) };
        this.wanderUntil = tick + 6 * TICK_RATE;
      }
      goal = this.wander;
    }

    if (goal) {
      const dx = goal.x - t.x, dy = goal.y - t.y;
      const d = Math.hypot(dx, dy) || 1;
      mx = dx / d; my = dy / d;
      if (!hasTarget) aim = t.turret + angleDiff(Math.atan2(my, mx), t.turret) * 0.1;
    }

    // Obstacle avoidance with feelers
    const mag = Math.hypot(mx, my);
    if (mag > 0.1) {
      let ang = Math.atan2(my, mx);
      if (tick < this.avoidUntil) {
        ang = this.avoidAngle;
      } else if (this.blocked(room, t, ang)) {
        for (const off of [0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) {
          const a = ang + off * this.strafe;
          if (!this.blocked(room, t, a)) { ang = a; break; }
        }
      }
      const m = Math.min(1, mag);
      mx = Math.cos(ang) * m; my = Math.sin(ang) * m;

      // Stuck detection
      if (tick % 15 === 0) {
        if (Math.hypot(t.x - this.lastX, t.y - this.lastY) < 8) this.stuck++;
        else this.stuck = 0;
        this.lastX = t.x; this.lastY = t.y;
        if (this.stuck >= 2) {
          this.stuck = 0;
          this.avoidAngle = Math.random() * Math.PI * 2;
          this.avoidUntil = tick + 20;
          this.wander = null;
        }
      }
    }

    return { mx, my, aim, fire };
  }

  died() {
    this.lastAlive = false;
  }

  blocked(room, t, ang) {
    const fx = t.x + Math.cos(ang) * 55, fy = t.y + Math.sin(ang) * 55;
    if (fx < TANK_RADIUS || fy < TANK_RADIUS || fx > room.map.w - TANK_RADIUS || fy > room.map.h - TANK_RADIUS) return true;
    for (const s of room.solids) if (pointInRect(fx, fy, s, TANK_RADIUS - 4)) return true;
    return false;
  }
}
