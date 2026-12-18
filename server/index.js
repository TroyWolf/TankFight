import express from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './Room.js';
import { COLORS } from '../shared/constants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.use(express.static(path.join(__dirname, '../public')));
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

function createRoom(isPublic) {
  const code = newCode();
  const room = new Room(code, isPublic, (r) => {
    r.destroy();
    rooms.delete(r.code);
    console.log(`room ${r.code} closed (${rooms.size} open)`);
  });
  rooms.set(code, room);
  console.log(`room ${code} opened (${isPublic ? 'public' : 'private'})`);
  return room;
}

function quickPlayRoom() {
  // Prefer the busiest public room that still has space.
  let best = null;
  for (const r of rooms.values()) {
    if (!r.isPublic || r.humanCount >= 10) continue;
    if (!best || r.humanCount > best.humanCount) best = r;
  }
  return best || createRoom(true);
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
        room = quickPlayRoom();
      }
      player = room.addHuman(ws, cleanName(msg.name), color);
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
