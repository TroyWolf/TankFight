import express from 'express';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './Room.js';
import { BOT_LEVELS } from './Bot.js';
import { COLORS } from '../shared/constants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.set('trust proxy', true); // honor X-Forwarded-Proto/Host behind Render, Fly, nginx...

// index.html is a template so link previews get absolute URLs, and shared
// room links get their own title.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const indexTemplate = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
app.get(['/', '/index.html'], (req, res) => {
  const origin = PUBLIC_URL || `${req.protocol}://${req.host}`;
  const room = String(req.query.room || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const title = room ? `Join my TankFight battle! (Room ${room})` : 'TankFight: Multiplayer Tank Battles';
  const desc = room
    ? `You've been challenged! Tap to roll into room ${room}. Free multiplayer tank battles in your browser. No signup, no download.`
    : 'Free multiplayer tank battles in your browser. No signup, no download, made for phones. Up to 16 players per arena.';
  const url = origin + '/' + (room ? `?room=${room}` : '');
  const html = indexTemplate
    .replaceAll('%TITLE%', esc(title))
    .replaceAll('%DESC%', esc(desc))
    .replaceAll('%URL%', esc(url))
    .replaceAll('%ORIGIN%', esc(origin));
  res.set('Cache-Control', 'no-cache').type('html').send(html);
});
app.get('/sw.js', (_req, res, next) => { res.set('Cache-Control', 'no-cache'); next(); });
app.use(express.static(path.join(__dirname, '../public'), { index: false }));
app.use('/shared', express.static(path.join(__dirname, '../shared')));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

/** @type {Map<string, Room>} */
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ';

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

function createRoom(isPublic, botLevel = 'normal') {
  const code = newCode();
  const room = new Room(code, isPublic, botLevel, (r) => {
    r.destroy();
    rooms.delete(r.code);
    console.log(`room ${r.code} closed (${rooms.size} open)`);
  });
  rooms.set(code, room);
  console.log(`room ${code} opened (${isPublic ? `public, ${botLevel} bots` : 'private'})`);
  return room;
}

function quickPlayRoom(botLevel) {
  // Prefer the busiest public room at this bot difficulty that still has space.
  let best = null;
  for (const r of rooms.values()) {
    if (!r.isPublic || r.botLevel !== botLevel || r.humanCount >= 10) continue;
    if (!best || r.humanCount > best.humanCount) best = r;
  }
  return best || createRoom(true, botLevel);
}

function cleanName(name) {
  const s = String(name || '').replace(/[^\p{L}\p{N} ._\-!?']/gu, '').trim().slice(0, 14);
  return s || 'Tanker' + Math.floor(Math.random() * 900 + 100);
}

function cleanToken(token) {
  const s = String(token || '');
  return /^[A-Za-z0-9-]{8,64}$/.test(s) ? s : null;
}

const cleanColor = (c) => Math.max(0, Math.min(COLORS.length - 1, c | 0));

/**
 * The seat this client may take back in room r: its own (same tab, after a
 * dropped socket), or one left by a closed tab in the same browser (`adopt`),
 * but only if that seat is offline so two live tabs never fight over it.
 */
function seatFor(r, msg) {
  const own = r.findByToken(cleanToken(msg.token));
  if (own) return own;
  const left = r.findByToken(cleanToken(msg.adopt));
  return left && left.offline ? left : null;
}

wss.on('connection', (ws) => {
  let room = null;
  let player = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (Array.isArray(msg)) {
      if (msg[0] === 'i' && player) room.handleInput(player, msg);
      return;
    }
    if (msg.t === 'resume' && !player) {
      // A client coming back after its socket dropped (app switch, reload...).
      const r = rooms.get(String(msg.room || '').toUpperCase());
      if (!r) { ws.send(JSON.stringify({ t: 'error', code: 'resume', msg: 'That battle has ended' })); return; }
      const token = cleanToken(msg.token);
      const seat = seatFor(r, msg);
      if (seat) {
        room = r;
        player = r.resume(seat, ws);
      } else if (!msg.rejoin && !(msg.adopt && !r.findByToken(cleanToken(msg.adopt)))) {
        // Offered a closed tab's seat that another live tab is using: don't
        // auto-join as a second copy, let them choose from the menu.
        ws.send(JSON.stringify({ t: 'error', code: 'resume', msg: '' }));
      } else if (!r.isFull) {
        // Their seat expired but the room is still open: join it fresh.
        room = r;
        player = r.addHuman(ws, cleanName(msg.name), cleanColor(msg.color), token);
      } else {
        ws.send(JSON.stringify({ t: 'error', code: 'resume', msg: 'That room is full' }));
      }
    } else if (msg.t === 'join' && !player) {
      const color = cleanColor(msg.color);
      if (msg.create) {
        room = createRoom(false);
      } else if (msg.room) {
        room = rooms.get(String(msg.room).toUpperCase());
        if (!room) { ws.send(JSON.stringify({ t: 'error', msg: `Room ${String(msg.room).toUpperCase().slice(0, 6)} not found` })); return; }
        const seat = seatFor(room, msg);
        if (seat) { player = room.resume(seat, ws); return; }
        if (room.isFull) { ws.send(JSON.stringify({ t: 'error', msg: 'That room is full' })); room = null; return; }
      } else {
        room = quickPlayRoom(BOT_LEVELS.includes(msg.level) ? msg.level : 'normal');
      }
      player = room.addHuman(ws, cleanName(msg.name), color, cleanToken(msg.token));
    } else if (msg.t === 'start' && player) {
      room.startGame(player);
    } else if (msg.t === 'chat' && player) {
      room.chat(player, msg.text);
    } else if (msg.t === 'emote' && player) {
      room.emote(player, msg.e);
    } else if (msg.t === 'bots' && player) {
      room.setFillBots(player, !!msg.on);
    } else if (msg.t === 'botlevel' && player) {
      room.setBotLevel(player, String(msg.level));
    } else if (msg.t === 'leave' && player) {
      room.removePlayer(player);
      room = null;
      player = null;
    } else if (msg.t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', c: msg.c }));
    }
  });

  ws.on('close', () => {
    if (room && player) room.disconnect(player, ws);
    room = null;
    player = null;
  });
});

// Drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`\n  TankFight running:`);
  console.log(`    Local:   http://localhost:${PORT}`);
  for (const ifs of Object.values(os.networkInterfaces())) {
    for (const i of ifs || []) {
      if (i.family === 'IPv4' && !i.internal) console.log(`    Network: http://${i.address}:${PORT}   <- open this on your phone`);
    }
  }
  console.log('');
});
