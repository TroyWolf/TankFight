// Shared game constants: imported by both the Node server and the browser.

export const TICK_RATE = 30;               // simulation steps per second
export const DT = 1 / TICK_RATE;
export const SNAP_EVERY = 2;               // send a snapshot every N ticks (15 Hz)

export const MAX_PLAYERS = 16;             // humans per room
export const MIN_TANKS = 6;                // bots fill the room up to this many tanks

// Lobby chat (private rooms only)
export const CHAT_MAX_LEN = 120;           // characters per message
export const CHAT_HISTORY = 40;            // messages kept and sent to joiners
// Quick-send emoji; clients send an index so only these are ever relayed.
export const EMOTES = ['👍', '😂', '🔥', '💀', 'GG', '😡', '🎯', '👋'];

export const ROUND_TIME = 180;             // seconds
export const ROUND_END_TIME = 9;           // seconds of podium between rounds
export const RESPAWN_TIME = 3;             // seconds
export const SPAWN_SHIELD = 2;             // seconds

export const TANK_RADIUS = 26;
export const BARREL_LENGTH = 52;           // muzzle tip distance from tank center (shells spawn here)
export const TANK_SPEED = 230;             // px/s
export const TANK_TURN = 7.5;              // hull rad/s
export const TANK_HP = 100;

export const SHELL_SPEED = 760;
export const SHELL_LIFE = 1.3;             // seconds
export const SHELL_DAMAGE = 25;
export const SHELL_RADIUS = 5;
export const FIRE_COOLDOWN = 14;           // ticks (~0.47 s)
export const RAPID_COOLDOWN = 5;           // ticks
export const TRIPLE_SPREAD = 0.2;          // radians

export const MISSILE_SPEED = 480;
export const MISSILE_TURN = 3.4;           // rad/s
export const MISSILE_LIFE = 2.6;
export const MISSILE_DAMAGE = 40;
export const MISSILE_COOLDOWN = 22;        // ticks
export const MISSILE_SPLASH = 70;

export const CRATE_HP = 50;
export const CRATE_DROP_CHANCE = 0.6;
export const POWERUP_DURATION = 10;        // seconds
export const POWERUP_RADIUS = 22;
export const MAX_FIELD_POWERUPS = 5;

export const POWER = {
  NONE: 0,
  TRIPLE: 1,
  RAPID: 2,
  SHIELD: 3,
  SPEED: 4,
  REPAIR: 5,
  MISSILE: 6,
};
export const POWER_INFO = {
  1: { name: 'TRIPLE SHOT', color: '#ffb020' },
  2: { name: 'RAPID FIRE', color: '#ff4d4d' },
  3: { name: 'SHIELD', color: '#40c4ff' },
  4: { name: 'SPEED BOOST', color: '#69f0ae' },
  5: { name: 'REPAIR', color: '#ff80ab' },
  6: { name: 'HOMING MISSILES', color: '#e040fb' },
};
export const SPEED_MULT = 1.5;
export const REPAIR_AMOUNT = 60;

// Tank flag bits in snapshots
export const F_ALIVE = 1;
export const F_SHIELD = 2;
export const F_SPAWN = 4;

export const COLORS = [
  '#e53935', // red
  '#1e88e5', // blue
  '#43a047', // green
  '#fdd835', // yellow
  '#8e24aa', // purple
  '#fb8c00', // orange
  '#00acc1', // teal
  '#ff5fa2', // pink
  '#eceff1', // white
  '#6d7f3a', // olive
  '#5d4037', // brown
  '#263238', // black
];

export const BOT_NAMES = [
  'Sgt. Rusty', 'Cpt. Boom', 'Pvt. Pickles', 'Maj. Mayhem', 'Gen. Grumble',
  'Lt. Sprocket', 'Cpl. Crunch', 'Col. Kaboom', 'Pvt. Tread', 'Sgt. Shrapnel',
  'Cpt. Clank', 'Maj. Rumble', 'Lt. Dent', 'Gen. Gears',
];
