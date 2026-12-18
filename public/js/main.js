import { COLORS } from '/shared/constants.js';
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
  const sc = h / 110;
  pctx.translate(w / 2, h / 2);
  pctx.scale(sc, sc);
  drawTank(pctx, 0, 0, { hull: -0.35, turret: -0.35 + Math.sin(pvT * 1.3) * 0.9, color: COLORS[colorIdx], tread: pvT * 20 });
  requestAnimationFrame(drawPreview);
}
requestAnimationFrame(drawPreview);

function showError(msg) { $('error').textContent = msg || ''; }

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

async function enterFullscreen() {
  const el = document.documentElement;
  try {
    if (matchMedia('(pointer: coarse)').matches && el.requestFullscreen && !document.fullscreenElement) {
      await el.requestFullscreen({ navigationUI: 'hide' });
    }
    await screen.orientation?.lock?.('landscape');
  } catch { /* not supported (e.g. iOS Safari) */ }
}

// ---------------------------------------------------------------- join flow
async function join(opts) {
  showError('');
  sound.unlock();
  const name = nameInput.value.trim();
  localStorage.setItem('tf_name', name);
  enterFullscreen();
  $('connecting').classList.remove('hidden');

  net = new Net();
  try {
    await net.connect();
  } catch (e) {
    $('connecting').classList.add('hidden');
    showError(e.message);
    return;
  }
  net.on('error', (m) => {
    $('connecting').classList.add('hidden');
    showError(m.msg);
    net.close();
  });
  net.on('welcome', (m) => {
    $('connecting').classList.add('hidden');
    $('menu').classList.add('hidden');
    $('topbar').classList.remove('hidden');
    document.body.classList.add('playing');
    $('roomcode').textContent = m.room;
    const url = new URL(location.href);
    url.search = `?room=${m.room}`;
    history.replaceState(null, '', url);
    game = new Game({ renderer, input, particles, sound, hud });
    game.start(net, m);
    window.tf = game; // handy for debugging in the console
    net.on('close', () => {
      if (!game) return;
      leave();
      showError('Disconnected from server');
    });
    if (opts.create) setTimeout(() => toast(`Room ${m.room} created. Tap INVITE to share!`), 600);
  });
  net.send({ t: 'join', name, color: colorIdx, ...opts });
}

function leave() {
  if (game) game.stop();
  game = null;
  if (net) net.close();
  net = null;
  $('menu').classList.remove('hidden');
  $('topbar').classList.add('hidden');
  document.body.classList.remove('playing');
  history.replaceState(null, '', location.pathname);
  requestAnimationFrame(drawPreview);
  // clear the game canvas
  renderer.ctx.setTransform(1, 0, 0, 1, 0, 0);
  renderer.ctx.clearRect(0, 0, canvas.width, canvas.height);
}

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
$('invite').onclick = async () => {
  const code = $('roomcode').textContent;
  const url = `${location.origin}/?room=${code}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'TankFight', text: `Join my tank battle! Room ${code}`, url });
      return;
    }
  } catch { /* cancelled */ }
  try {
    await navigator.clipboard.writeText(url);
    toast('Invite link copied!');
  } catch {
    toast(url);
  }
};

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
