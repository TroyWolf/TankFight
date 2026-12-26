import { MAX_PLAYERS, MIN_TANKS } from '../shared/constants.js';

const LEVELS = ['easy', 'normal', 'hard'];

// Kept to 16 characters so they fit the in-game pill on small phones.
const NAMES = [
  'Biscuit Canyon', 'Rusty Gulch', 'Pickle Ridge', 'Thunder Mesa', 'Waffle Valley', 'Turbo Tundra',
  'Noodle Pass', 'Boomerang Bay', 'Clanky Creek', 'Pancake Plains', 'Wobbly Woods', 'Gizmo Gorge',
  'Marmalade Marsh', 'Sprocket Springs', 'Bumble Bluff', 'Cactus Corner', 'Dusty Dunes', 'Muffin Mountain',
  'Tumbleweed Run', 'Snowball Summit', 'Pretzel Point', 'Jellybean Jct', 'Rumble Ranch', 'Copper Cove',
];

/**
 * The public rooms on offer. An entry only describes a room; the running Room
 * exists (in `rooms`, under the same code) only while humans are in it. One
 * entry per bot level is permanent, and extras come and go so that every level
 * always has a room with space.
 */
export class PublicRooms {
  /**
   * @param {Map<string, import('./Room.js').Room>} rooms running rooms by code
   * @param {() => string} newCode
   */
  constructor(rooms, newCode) {
    this.rooms = rooms;
    this.newCode = newCode;
    /** @type {Map<string, { code: string, name: string, level: string, permanent: boolean }>} */
    this.entries = new Map();
    for (const level of LEVELS) this.add(level, true);
  }

  has(code) { return this.entries.has(code); }
  get(code) { return this.entries.get(code); }

  add(level, permanent) {
    const code = this.newCode();
    this.entries.set(code, { code, name: this.newName(), level, permanent });
  }

  newName() {
    const used = new Set([...this.entries.values()].map((e) => e.name));
    for (let n = 1; ; n++) {
      const free = NAMES.map((name) => (n === 1 ? name : `${name} ${n}`)).filter((name) => !used.has(name));
      if (free.length) return free[Math.floor(Math.random() * free.length)];
    }
  }

  humans(e) { return this.rooms.get(e.code)?.humanCount ?? 0; }

  /** Open a room at any level that is all full; drop empty extras nobody needs. */
  rebalance() {
    for (const level of LEVELS) {
      const open = [...this.entries.values()].filter((e) => e.level === level && this.humans(e) < MAX_PLAYERS);
      if (!open.length) { this.add(level, false); continue; }
      let spare = open.length - 1;
      for (const e of open) {
        if (spare > 0 && !e.permanent && this.humans(e) === 0) { this.entries.delete(e.code); spare--; }
      }
    }
  }

  /** What the menu shows: joinable rooms first, busiest on top, full ones last. */
  list() {
    this.rebalance();
    return [...this.entries.values()]
      .map((e) => ({ e, humans: this.humans(e) }))
      .sort((a, b) => (a.humans >= MAX_PLAYERS) - (b.humans >= MAX_PLAYERS)
        || b.humans - a.humans
        || LEVELS.indexOf(a.e.level) - LEVELS.indexOf(b.e.level))
      .map(({ e, humans }) => {
        const bots = Math.max(0, MIN_TANKS - humans);
        return { code: e.code, name: e.name, humans, bots, level: bots ? e.level : null, full: humans >= MAX_PLAYERS };
      });
  }

  /** Quick Play: the busiest room with space, or the Normal one if all are empty. */
  pick() {
    this.rebalance();
    let best = null;
    for (const e of this.entries.values()) {
      const n = this.humans(e);
      if (n >= MAX_PLAYERS) continue;
      const score = n * 2 + (e.level === 'normal' ? 1 : 0);
      if (!best || score > best.score) best = { e, score };
    }
    return best.e;
  }
}
