import { COLORS, MAX_PLAYERS, CHAT_HISTORY, EMOTES } from '/shared/constants.js';
import { Renderer, drawTank } from './renderer.js';
import { Particles } from './particles.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { Hud } from './hud.js';
import { Net } from './net.js';
import { Game } from './game.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const renderer = new Renderer(canvas);
const particles = new Particles();
const input = new Input(canvas);
const sound = new Sound();
const hud = new Hud(renderer, input);
let game = null;
let net = null;

// ---------------------------------------------------------------- menu setup
const nameInput = $('name');
nameInput.value = localStorage.getItem('tf_name') || '';
let colorIdx = Number(localStorage.getItem('tf_color'));
if (!(colorIdx >= 0 && colorIdx < COLORS.length)) colorIdx = Math.floor(Math.random() * 6);

const colorsEl = $('colors');
COLORS.forEach((c, i) => {
  const b = document.createElement('div');
  b.className = 'swatch' + (i === colorIdx ? ' sel' : '');
  b.style.background = c;
  b.onclick = () => {
    colorIdx = i;
    localStorage.setItem('tf_color', i);
    colorsEl.querySelectorAll('.swatch').forEach((s, j) => s.classList.toggle('sel', j === i));
  };
  colorsEl.appendChild(b);
});

const params = new URLSearchParams(location.search);
if (params.get('room')) $('code').value = params.get('room').toUpperCase().slice(0, 4);

// Preview tank on the menu
const pv = $('preview');
const pctx = pv.getContext('2d');
let pvT = 0;
function drawPreview() {
  if ($('menu').classList.contains('hidden')) return;
  pvT += 1 / 60;
  const d = Math.min(window.devicePixelRatio || 1, 2);
  const w = pv.clientWidth, h = pv.clientHeight;
  if (pv.width !== Math.round(w * d)) { pv.width = Math.round(w * d); pv.height = Math.round(h * d); }
  pctx.setTransform(d, 0, 0, d, 0, 0);
  pctx.clearRect(0, 0, w, h);
  const sc = h / 124;
  pctx.translate(w / 2, h / 2);
  pctx.scale(sc, sc);
  drawTank(pctx, 0, 0, { hull: -0.35, turret: -0.35 + Math.sin(pvT * 1.3) * 0.9, color: COLORS[colorIdx], tread: pvT * 20 });
  requestAnimationFrame(drawPreview);
}
requestAnimationFrame(drawPreview);

function showError(msg) { $('error').textContent = msg || ''; }

function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

function showConnecting(text) {
  $('connectingmsg').textContent = text;
  $('connecting').classList.remove('hidden');
}
function hideConnecting() { $('connecting').classList.add('hidden'); }

async function enterFullscreen() {
  const el = document.documentElement;
  try {
    // Desktop too: in a window, the aim cursor can wander onto the dock or
    // other apps and a fire click switches to them.
    if (el.requestFullscreen && !document.fullscreenElement) {
      await el.requestFullscreen({ navigationUI: 'hide' });
    }
    await screen.orientation?.lock?.('landscape');
  } catch { /* not supported (e.g. iOS Safari) */ }
}

// ---------------------------------------------------------------- join flow
let session = null; // { myId, room, name, isPublic }
let lobby = null;   // { state, host, fillBots, roster }

// Stable per-tab identity so the server can match a reconnecting socket back
// to the same tank. sessionStorage survives reloads in this tab while other
// tabs stay separate players.
function storageGet(key) { try { return sessionStorage.getItem(key); } catch { return null; } }
function storageSet(key, v) { try { sessionStorage.setItem(key, v); } catch { /* unavailable */ } }
function storageDel(key) { try { sessionStorage.removeItem(key); } catch { /* unavailable */ } }
let TOKEN = (() => {
  let t = storageGet('tf_token');
  if (!t) {
    t = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    storageSet('tf_token', t);
  }
  return t;
})();
const SESSION_KEY = 'tf_session'; // which room this tab is in, so a reload can rejoin

// Closing a tab wipes its sessionStorage, so the browser also remembers (in
// localStorage) the seat it last had in each room. A new tab opening that
// room's link offers to take it over; the server only allows that while the
// seat is offline, so two open tabs still play as two separate players.
const SEATS_KEY = 'tf_seats';
const SEAT_MAX_AGE = 10 * 60_000;
function loadSeats() {
  let seats = {};
  try { seats = JSON.parse(localStorage.getItem(SEATS_KEY)) || {}; } catch { /* bad data */ }
  for (const [room, s] of Object.entries(seats)) if (!(Date.now() - s.ts < SEAT_MAX_AGE)) delete seats[room];
  return seats;
}
function saveSeats(seats) { try { localStorage.setItem(SEATS_KEY, JSON.stringify(seats)); } catch { /* unavailable */ } }
function rememberSeat(room) { const seats = loadSeats(); seats[room] = { token: TOKEN, ts: Date.now() }; saveSeats(seats); }
function forgetSeat(room) { const seats = loadSeats(); delete seats[room]; saveSeats(seats); }
function seatToken(room) {
  const t = room && loadSeats()[String(room).toUpperCase()]?.token;
  return t && t !== TOKEN ? t : undefined;
}

function wireNet() {
  net.on('error', (m) => {
    if (m.code === 'resume') {
      // Empty msg: a closed tab's seat that another tab is using. Keep it
      // remembered for that tab and just show the menu with the code filled in.
      if (m.msg && session?.room) forgetSeat(session.room);
      leave(false);
      showError(m.msg);
      return;
    }
    hideConnecting();
    showError(m.msg);
    net.close();
    net = null;
    refreshRooms(); // the room may have just filled up
  });
  net.on('replaced', () => {
    // This seat was picked up by another tab of this browser.
    leave(false);
    showError('You rejoined this battle in another tab');
  });
  net.on('drop', () => {
    if (session) { startReconnect(); return; }
    // Dropped before we ever got into a room
    hideConnecting();
    showError('Disconnected from server');
    net.close();
    net = null;
  });
  net.on('welcome', (m) => {
    stopReconnect();
    hideConnecting();
    $('menu').classList.add('hidden');
    if (game) exitGame(); // resuming: rebuild the game from the fresh welcome
    session = { myId: m.id, room: m.room, name: m.name, isPublic: m.isPublic };
    lobby = { state: m.state, host: m.host, fillBots: m.fillBots, botLevel: m.botLevel, roster: m.roster };
    setChat(m.chat || []);
    if (m.token && m.token !== TOKEN) { TOKEN = m.token; storageSet('tf_token', TOKEN); } // adopted seat
    storageSet(SESSION_KEY, JSON.stringify({ room: m.room }));
    rememberSeat(m.room);
    const url = new URL(location.href);
    url.search = `?room=${m.room}`;
    history.replaceState(null, '', url);
    if (m.state === 'lobby') showLobby();
    else enterGame(m);
  });
  net.on('lobby', (m) => {
    lobby = m;
    if (m.state === 'lobby') {
      if (game) exitGame();
      showLobby();
    } else if (!$('lobby').classList.contains('hidden')) {
      renderLobby();
    }
  });
  net.on('host', (m) => toast(m.msg, 4000));
  net.on('chat', (m) => addChat(m.m));
  listenForRound();
}

async function join(opts) {
  showError('');
  sound.unlock();
  const name = nameInput.value.trim();
  localStorage.setItem('tf_name', name);
  enterFullscreen();
  showConnecting('Rolling out...');

  net = new Net();
  wireNet();
  try {
    await net.connect();
  } catch (e) {
    hideConnecting();
    showError(e.message);
    net.close();
    net = null;
    return;
  }
  net.send({ t: 'join', name, color: colorIdx, token: TOKEN, adopt: seatToken(opts.room), ...opts });
}

// ---------------------------------------------------------------- reconnecting
// Phones suspend the page (and kill its socket) when you switch apps. The
// server holds our seat for a while; we reconnect and resume into it.
const GIVE_UP_MS = 90_000;
const BACKOFF = [500, 1000, 2000];
let reconnecting = null; // { since, attempt, timer, busy }

function startReconnect() {
  if (!session || !net) return;
  if (!reconnecting) {
    reconnecting = { since: Date.now(), attempt: 0, timer: 0, busy: false };
    showConnecting('Reconnecting...');
  }
  tryReconnect();
}

function stopReconnect() {
  if (reconnecting) clearTimeout(reconnecting.timer);
  reconnecting = null;
}

async function tryReconnect() {
  const r = reconnecting;
  if (!r || r.busy) return;
  clearTimeout(r.timer);
  r.busy = true;
  try {
    await net.connect();
    if (reconnecting !== r) return;
    net.send({ t: 'resume', room: session.room, token: TOKEN, adopt: seatToken(session.room), rejoin: session.myId !== null || session.saved, name: nameInput.value.trim(), color: colorIdx });
    // The welcome normally arrives right away; if it doesn't, try again.
    r.timer = setTimeout(tryReconnect, 5000);
  } catch {
    if (reconnecting !== r) return;
    if (Date.now() - r.since > GIVE_UP_MS) {
      leave();
      showError('Lost connection to the battle');
      return;
    }
    r.timer = setTimeout(tryReconnect, BACKOFF[r.attempt++] ?? 3000);
  } finally {
    r.busy = false;
  }
}

// Coming back to the page: reconnect right away instead of waiting on a timer.
async function checkConnection() {
  if (!session || !net || document.hidden) return;
  if (reconnecting) {
    // Time spent suspended in the background doesn't count toward giving up.
    reconnecting.since = Date.now();
    reconnecting.attempt = 0;
    tryReconnect();
    return;
  }
  if (!net.isOpen) { startReconnect(); return; }
  const ok = await net.probe();
  if (!ok && session && net && !reconnecting) {
    net.dropSocket();
    startReconnect();
  }
}
document.addEventListener('visibilitychange', checkConnection);
window.addEventListener('pageshow', checkConnection);
window.addEventListener('online', checkConnection);

// The OS may have thrown the whole page away while we were in another app,
// or the tab was closed and the link reopened: if this tab (or a closed tab
// of this browser) had a seat in the linked room, rejoin it.
function resumeSaved() {
  const room = params.get('room')?.toUpperCase();
  let saved = null;
  try { saved = JSON.parse(storageGet(SESSION_KEY)); } catch { /* bad data */ }
  if (!room || (saved?.room !== room && !seatToken(room))) return;
  net = new Net();
  wireNet();
  // `saved`: this tab itself was in the room, so it may rejoin it as a new
  // player if its seat expired. A seat from a closed tab is only taken over.
  session = { myId: null, room, isPublic: false, saved: saved?.room === room };
  startReconnect();
}

// While in the lobby, the server's 'round' broadcast means the host started.
// Game.start replaces this handler with its own once the game is running.
function listenForRound() {
  net.on('round', (m) => {
    if (game || !session) return;
    enterGame({
      id: session.myId, room: session.room, isPublic: session.isPublic,
      map: m.map, crates: m.crates, roster: lobby?.roster || [], state: 'play',
    });
  });
}

// The lobby may be used in portrait (full-screen chat), so release the
// landscape lock there and put it back when a battle starts. Locking only
// works in fullscreen (Android); iOS has neither and just shows #rotate.
function lockLandscape(on) {
  try {
    if (on) { if (document.fullscreenElement) screen.orientation?.lock?.('landscape')?.catch?.(() => {}); }
    else screen.orientation?.unlock?.();
  } catch { /* not supported */ }
}

function enterGame(w) {
  // A focused chat box would swallow WASD (input.js ignores keys in inputs)
  // and keep the phone keyboard open.
  document.activeElement?.blur?.();
  lockLandscape(true);
  $('lobby').classList.add('hidden');
  $('topbar').classList.remove('hidden');
  document.body.classList.add('playing');
  $('roomlabel').textContent = session.name ? '' : 'ROOM ';
  $('roomcode').textContent = session.name || w.room;
  game = new Game({ renderer, input, particles, sound, hud });
  game.start(net, w);
  window.tf = game; // handy for debugging in the console
}

function exitGame() {
  if (game) game.stop();
  game = null;
  $('topbar').classList.add('hidden');
  document.body.classList.remove('playing');
  // clear the game canvas
  renderer.ctx.setTransform(1, 0, 0, 1, 0, 0);
  renderer.ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (net) listenForRound();
}

function showLobby() {
  const wasHidden = $('lobby').classList.contains('hidden');
  $('lobby').classList.remove('hidden');
  renderLobby();
  lockLandscape(false);
  if (wasHidden) {
    scrollChatToEnd();
    // Drop desktop players straight into the chat box. On phones that would
    // pop the keyboard over the lobby, so they tap it when they want it.
    if (!matchMedia('(pointer: coarse)').matches) $('chatinput').focus({ preventScroll: true });
  }
}

// ---------------------------------------------------------------- lobby chat
const chatlogEl = $('chatlog');

function chatLine(m) {
  const li = document.createElement('li');
  if (m.sys) {
    li.className = 'sys';
    li.textContent = m.sys;
    return li;
  }
  if (m.from === session?.myId) li.classList.add('mine');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = m.color;
  const nm = document.createElement('b');
  nm.textContent = m.name;
  const tx = document.createElement('span');
  tx.className = 'msg';
  if (m.e !== undefined) {
    li.classList.add('big');
    tx.textContent = EMOTES[m.e] ?? '';
  } else {
    tx.textContent = m.text;
  }
  li.append(dot, nm, tx);
  return li;
}

function scrollChatToEnd() { chatlogEl.scrollTop = chatlogEl.scrollHeight; }

// Rotating to portrait switches the lobby to full-screen chat (pure CSS);
// keep the newest messages in view across the switch.
matchMedia('(orientation: portrait)').addEventListener('change', () => requestAnimationFrame(scrollChatToEnd));

// Track the visible height so the portrait chat input stays above the
// on-screen keyboard (iOS doesn't shrink 100dvh for it).
function trackViewport() {
  const h = window.visualViewport?.height || innerHeight;
  document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
  if (document.activeElement === $('chatinput')) scrollChatToEnd();
}
window.visualViewport?.addEventListener('resize', trackViewport);
window.addEventListener('resize', trackViewport);
trackViewport();

function setChat(list) {
  chatlogEl.replaceChildren(...list.map(chatLine));
  scrollChatToEnd();
}

function addChat(m) {
  if (!m) return;
  const atEnd = chatlogEl.scrollHeight - chatlogEl.scrollTop - chatlogEl.clientHeight < 40;
  chatlogEl.append(chatLine(m));
  while (chatlogEl.children.length > CHAT_HISTORY) chatlogEl.firstChild.remove();
  if (atEnd || m.from === session?.myId) scrollChatToEnd();
  if (m.e !== undefined && !$('lobby').classList.contains('hidden')) floatEmote(EMOTES[m.e], m.color);
}

function floatEmote(text, color) {
  const fx = $('emotefx');
  if (fx.childElementCount > 12) return; // don't pile up during a spam burst
  const el = document.createElement('span');
  el.textContent = text;
  el.style.left = `${15 + Math.random() * 70}%`;
  el.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 60)}px`);
  if (text === 'GG') el.style.color = color;
  el.addEventListener('animationend', () => el.remove());
  fx.append(el);
}

const emotesEl = $('emotes');
EMOTES.forEach((e, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = e;
  b.setAttribute('aria-label', `Send ${e}`);
  b.onclick = () => net?.send({ t: 'emote', e: i });
  emotesEl.append(b);
});

$('chatform').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('chatinput');
  const text = input.value.trim();
  if (!text || !net) return;
  net.send({ t: 'chat', text });
  input.value = '';
});

function renderLobby() {
  if (!session || !lobby) return;
  const isHost = lobby.host === session.myId;
  $('lobbycode').textContent = session.room;
  const humans = lobby.roster.filter((p) => !p[3]);
  $('lobbycount').textContent = `${humans.length} / ${MAX_PLAYERS}`;
  $('chatcode').textContent = session.room;
  $('chatcount').textContent = `${humans.length} ${humans.length === 1 ? 'player' : 'players'}`;
  const list = $('lobbyplayers');
  list.replaceChildren(...humans.map((p) => {
    const [id, name, color] = p;
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = color;
    const nm = document.createElement('span');
    nm.textContent = name;
    li.append(dot, nm);
    if (p[6]) {
      const off = document.createElement('span');
      off.className = 'you';
      off.textContent = '(reconnecting\u2026)';
      li.append(off);
    }
    if (id === session.myId) {
      const you = document.createElement('span');
      you.className = 'you';
      you.textContent = '(you)';
      li.append(you);
    }
    if (id === lobby.host) {
      const crown = document.createElement('span');
      crown.className = 'crown';
      crown.textContent = '\u2605 HOST';
      li.append(crown);
    }
    return li;
  }));
  const bots = $('lobbybots');
  bots.checked = !!lobby.fillBots;
  bots.disabled = !isHost;
  const level = $('lobbylevel');
  level.classList.toggle('hidden', !lobby.fillBots);
  for (const b of level.querySelectorAll('button')) {
    const on = b.dataset.level === (lobby.botLevel || 'normal');
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.disabled = !isHost;
  }
  $('lobbystart').classList.toggle('hidden', !isHost);
  $('lobbywait').classList.toggle('hidden', isHost);
}

function leave(intentional = true) {
  stopReconnect();
  hideConnecting();
  exitGame();
  if (intentional && session?.room) forgetSeat(session.room);
  session = null;
  lobby = null;
  chatlogEl.replaceChildren();
  $('emotefx').replaceChildren();
  storageDel(SESSION_KEY);
  if (net) {
    if (intentional) net.send({ t: 'leave' });
    net.close();
  }
  net = null;
  $('lobby').classList.add('hidden');
  $('menu').classList.remove('hidden');
  history.replaceState(null, '', location.pathname);
  requestAnimationFrame(drawPreview);
  setTimeout(refreshRooms, 250); // once the server has seen us leave
}

// ---------------------------------------------------------------- public rooms
const ROOMS_POLL_MS = 4000;
const roomRows = new Map(); // code -> { li, btn, name, humans, bots, badge }

function roomRow(code) {
  let row = roomRows.get(code);
  if (row) return row;
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.onclick = () => join({ room: code });
  const part = (cls) => {
    const el = document.createElement('span');
    el.className = cls;
    btn.append(el);
    return el;
  };
  row = { li, btn, name: part('name'), humans: part('count'), bots: part('count'), badge: part('badge') };
  li.append(btn);
  roomRows.set(code, row);
  return row;
}

function renderRooms(list) {
  const focused = document.activeElement;
  const rows = list.map((r) => {
    const row = roomRow(r.code);
    row.name.textContent = r.name;
    row.humans.textContent = `\u{1F464} ${r.humans}/${MAX_PLAYERS}`;
    row.bots.textContent = `\u{1F916} ${r.bots}`;
    row.badge.textContent = r.full ? 'FULL' : (r.level || '').toUpperCase();
    row.badge.className = `badge ${r.full ? 'full' : r.level || 'none'}`;
    row.btn.disabled = r.full;
    row.btn.setAttribute('aria-label', `${r.name}: ${r.humans} of ${MAX_PLAYERS} players, ${r.bots} bots${r.level ? `, ${r.level}` : ''}${r.full ? ', full' : ''}`);
    return row.li;
  });
  const codes = new Set(list.map((r) => r.code));
  for (const code of roomRows.keys()) if (!codes.has(code)) roomRows.delete(code);
  // Only touch the DOM order when it changed: moving a row drops its focus.
  const ul = $('publicrooms');
  if (rows.length !== ul.children.length || rows.some((li, i) => ul.children[i] !== li)) {
    ul.replaceChildren(...rows);
    if (focused !== document.activeElement && ul.contains(focused)) focused.focus({ preventScroll: true });
  }
}

async function refreshRooms() {
  if (document.hidden || $('menu').classList.contains('hidden')) return;
  try {
    const res = await fetch('/api/rooms');
    if (res.ok) renderRooms((await res.json()).rooms);
  } catch { /* offline: keep the last list */ }
}
refreshRooms();
setInterval(refreshRooms, ROOMS_POLL_MS);
document.addEventListener('visibilitychange', refreshRooms);

$('quick').onclick = () => join({});
$('create').onclick = () => join({ create: true });
$('join').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) { showError('Enter a 4-letter room code'); return; }
  join({ room: code });
};
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('join').click(); });
nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('quick').click(); });

$('leave').onclick = () => leave();
$('mute').onclick = () => {
  sound.setMuted(!sound.muted);
  $('mute').innerHTML = sound.muted ? '&#x1F507;' : '&#x1F50A;';
};
$('mute').innerHTML = sound.muted ? '&#x1F507;' : '&#x1F50A;';
async function shareInvite() {
  if (!session) return;
  const { room: code, name } = session;
  const url = `${location.origin}/?room=${code}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'TankFight', text: `Join my tank battle! ${name || `Room ${code}`}`, url });
      return;
    }
  } catch { /* cancelled */ }
  try {
    await navigator.clipboard.writeText(url);
    toast('Invite link copied!');
  } catch {
    toast(url);
  }
}
$('invite').onclick = () => shareInvite();
$('lobbyinvite').onclick = () => shareInvite();
$('lobbystart').onclick = () => net?.send({ t: 'start' });
$('lobbybots').onchange = (e) => net?.send({ t: 'bots', on: e.target.checked });
$('lobbyleave').onclick = () => leave();
for (const b of $('lobbylevel').querySelectorAll('button')) {
  b.onclick = () => net?.send({ t: 'botlevel', level: b.dataset.level });
}

resumeSaved();

// Keep audio alive after the first gesture (iOS)
window.addEventListener('pointerdown', () => sound.unlock(), { passive: true });
// Block pinch zoom / double-tap zoom on iOS
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

// Make sure the display font is ready for canvas text
document.fonts?.load("20px 'Black Ops One'").catch(() => {});

// ---------------------------------------------------------------- install as an app
const isStandalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installPrompt = null;
const installBtn = $('install');

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
window.addEventListener('beforeinstallprompt', (e) => {
  // Chrome/Edge/Samsung: keep the prompt and offer it from our own button
  e.preventDefault();
  installPrompt = e;
  installBtn.classList.remove('hidden');
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  installBtn.classList.add('hidden');
  toast('Installed! Launch TankFight from your home screen.');
});
// iOS has no install prompt: show instructions instead
if (isIOS && !isStandalone) installBtn.classList.remove('hidden');

installBtn.onclick = async () => {
  if (installPrompt) {
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    installPrompt = null;
    if (outcome === 'accepted') installBtn.classList.add('hidden');
  } else if (isIOS) {
    $('iosinstall').classList.remove('hidden');
  }
};
$('iosclose').onclick = () => $('iosinstall').classList.add('hidden');
$('iosinstall').onclick = (e) => { if (e.target.id === 'iosinstall') $('iosinstall').classList.add('hidden'); };
