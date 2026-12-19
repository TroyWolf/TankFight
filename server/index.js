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
    if (msg.t === 'join' && !player) {
      const color = Math.max(0, Math.min(COLORS.length - 1, msg.color | 0));
      if (msg.create) {
        room = createRoom(false);
      } else if (msg.room) {
        room = rooms.get(String(msg.room).toUpperCase());
        if (!room) { ws.send(JSON.stringify({ t: 'error', msg: `Room ${String(msg.room).toUpperCase().slice(0, 6)} not found` })); return; }
        if (room.isFull) { ws.send(JSON.stringify({ t: 'error', msg: 'That room is full' })); room = null; return; }
      } else {
        room = quickPlayRoom(BOT_LEVELS.includes(msg.level) ? msg.level : 'normal');
      }
      player = room.addHuman(ws, cleanName(msg.name), color);
    } else if (msg.t === 'start' && player) {
      room.startGame(player);
    } else if (msg.t === 'bots' && player) {
      room.setFillBots(player, !!msg.on);
    } else if (msg.t === 'botlevel' && player) {
      room.setBotLevel(player, String(msg.level));
    } else if (msg.t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', c: msg.c }));
    }
  });

  ws.on('close', () => {
    if (room && player) room.removePlayer(player);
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
