// Simple but lively AI: picks a target, leads its shots, strafes, grabs
// nearby power-ups and wanders when nobody is around.
import { TANK_RADIUS, SHELL_SPEED, MISSILE_SPEED, POWER, TICK_RATE } from '../shared/constants.js';
import { angleDiff, segmentBlocked, pointInRect } from '../shared/physics.js';

// Difficulty tuning. Bots only fight what a player could see on a phone
// screen (about 1050 x 620 world units around them), aim slowly and
// imprecisely, and pause between bursts.
const SIGHT_X = 540;            // half-width of the bot's "screen"
const SIGHT_Y = 320;            // half-height of the bot's "screen"
const SKILL_MIN = 0.3, SKILL_RANGE = 0.4;  // 0..1, rolled per bot
const AIM_ERROR = 0.55;         // radians of random spread (scaled by skill)
const TURRET_SPEED = 1.6;       // rad/s base (+2 * skill)
const REACTION = 0.9;           // seconds before firing at a new target (- 0.5 * skill)
const BURST = [1.0, 1.8];       // seconds of firing...
const PAUSE = [0.6, 1.4];       // ...then seconds of not firing

export class Bot {
  constructor() {
    this.targetId = 0;
    this.retargetTick = 0;
    this.aimErr = 0;
    this.strafe = Math.random() < 0.5 ? 1 : -1;
    this.wander = null;
    this.wanderUntil = 0;
    this.stuck = 0;
    this.avoidUntil = 0;
    this.avoidAngle = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.skill = SKILL_MIN + Math.random() * SKILL_RANGE; // 1 = sharpest
    this.wobbleSeed = Math.random() * 100;
    this.burstEnd = 0;
    this.pauseEnd = 0;
    this.reaction = 0;
  }

  think(room, t) {
    const tick = room.tick;
    const tanks = room.players;

    if (tick >= this.retargetTick) {
      this.retargetTick = tick + 8 + Math.floor(Math.random() * 12);
      this.aimErr = (Math.random() - 0.5) * AIM_ERROR * (1.3 - this.skill);
      if (Math.random() < 0.15) this.strafe *= -1;
      let best = null, bestScore = Infinity;
      for (const o of tanks.values()) {
        if (o === t || !o.alive) continue;
        const d = Math.hypot(o.x - t.x, o.y - t.y);
        if (d > 1000) continue;
        const inSight = Math.abs(o.x - t.x) < SIGHT_X && Math.abs(o.y - t.y) < SIGHT_Y;
        const visible = inSight && !segmentBlocked(t.x, t.y, o.x, o.y, room.solids);
        const score = d + (visible ? 0 : 400) + (inSight ? 0 : 300) + (o.id === this.targetId ? -150 : 0);
        if (score < bestScore) { bestScore = score; best = o; }
      }
      const newId = best ? best.id : 0;
      if (newId !== this.targetId) this.reaction = tick + Math.round((REACTION - this.skill * 0.5) * TICK_RATE);
      this.targetId = newId;
    }

    const target = this.targetId ? tanks.get(this.targetId) : null;
    const hasTarget = target && target.alive;

    // Power-up seeking
    let goal = null;
    let bestPu = 480;
    for (const p of room.powerups) {
      const d = Math.hypot(p.x - t.x, p.y - t.y);
      if (p.type === POWER.REPAIR && t.hp > 80) continue;
      if (d < bestPu) { bestPu = d; goal = { x: p.x, y: p.y }; }
    }

    let mx = 0, my = 0;
    let aim = t.turret;
    let fire = false;

    if (hasTarget) {
      const dx = target.x - t.x, dy = target.y - t.y;
      const dist = Math.hypot(dx, dy);
      const inSight = Math.abs(dx) < SIGHT_X && Math.abs(dy) < SIGHT_Y;
      const visible = inSight && !segmentBlocked(t.x, t.y, target.x, target.y, room.solids);
      if (!inSight) this.reaction = Math.max(this.reaction, tick + Math.round(0.4 * TICK_RATE));
      const speed = t.power === POWER.MISSILE ? MISSILE_SPEED : SHELL_SPEED;
      const lead = (dist / speed) * this.skill * 0.7;
      const wobble = Math.sin(tick * 0.13 + this.wobbleSeed) * 0.1 * (1.2 - this.skill);
      const want = Math.atan2(dy + target.vy * lead, dx + target.vx * lead) + this.aimErr + wobble;
      const slew = (TURRET_SPEED + 2 * this.skill) / TICK_RATE;
      const d = angleDiff(want, t.turret);
      aim = t.turret + Math.max(-slew, Math.min(slew, d));
      // Burst / pause rhythm
      if (tick >= this.pauseEnd && tick >= this.burstEnd) {
        this.burstEnd = tick + Math.round((BURST[0] + Math.random() * (BURST[1] - BURST[0])) * TICK_RATE);
        this.pauseEnd = this.burstEnd + Math.round((PAUSE[0] + Math.random() * (PAUSE[1] - PAUSE[0])) * TICK_RATE);
      }
      const triggerOk = tick < this.burstEnd;
      fire = visible && triggerOk && tick >= this.reaction && Math.abs(angleDiff(want, aim)) < 0.1;

      if (!goal) {
        const nx = dx / dist, ny = dy / dist;
        let fwd = 0;
        if (!visible || dist > 420) fwd = 1;
        else if (dist < 230) fwd = -1;
        mx = nx * fwd + -ny * this.strafe * 0.8;
        my = ny * fwd + nx * this.strafe * 0.8;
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
    let mag = Math.hypot(mx, my);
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
      mx = Math.cos(ang); my = Math.sin(ang);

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

  blocked(room, t, ang) {
    const fx = t.x + Math.cos(ang) * 55, fy = t.y + Math.sin(ang) * 55;
    if (fx < TANK_RADIUS || fy < TANK_RADIUS || fx > room.map.w - TANK_RADIUS || fy > room.map.h - TANK_RADIUS) return true;
    for (const s of room.solids) if (pointInRect(fx, fy, s, TANK_RADIUS - 4)) return true;
    return false;
  }
}
