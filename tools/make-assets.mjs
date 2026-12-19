// Regenerates the favicon, app icons and social card image.
//   npm run assets
// Uses playwright-core with a local Chrome (set CHROME_PATH to override).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

// Minimal static server mapping URLs the same way the game server does
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file;
  if (url.startsWith('/shared/')) file = path.join(root, url);
  else if (url.startsWith('/tools/')) file = path.join(root, url);
  else file = path.join(pub, url);
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;

const chromePath = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: chromePath });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(`${base}/tools/assets.html`);
await page.waitForFunction(() => window.ready);

const save = (rel, dataUrl, dir = pub) => {
  const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
  const out = path.join(dir, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  console.log(`  ${rel}  (${(buf.length / 1024).toFixed(1)} KB)`);
  return buf;
};

const icons = [
  ['icons/favicon-16.png', 16, { tiny: true }],
  ['icons/favicon-32.png', 32, { tiny: true }],
  ['icons/favicon-48.png', 48, { tiny: true }],
  ['icons/apple-touch-icon.png', 180, { maskable: true }], // iOS rounds the corners itself
  ['icons/icon-192.png', 192, {}],
  ['icons/icon-512.png', 512, {}],
  ['icons/icon-maskable-512.png', 512, { maskable: true }],
];
const pngs = {};
for (const [rel, size, opts] of icons) {
  pngs[size] = save(rel, await page.evaluate(([s, o]) => window.makeIcon(s, o), [size, opts]));
}

// favicon.ico holding PNG-encoded 16/32/48 images
const entries = [16, 32, 48].map((s) => pngs[s]);
const header = Buffer.alloc(6 + 16 * entries.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(entries.length, 4);
let offset = header.length;
entries.forEach((buf, i) => {
  const s = [16, 32, 48][i];
  const o = 6 + i * 16;
  header.writeUInt8(s, o); header.writeUInt8(s, o + 1);
  header.writeUInt8(0, o + 2); header.writeUInt8(0, o + 3);
  header.writeUInt16LE(1, o + 4); header.writeUInt16LE(32, o + 6);
  header.writeUInt32LE(buf.length, o + 8); header.writeUInt32LE(offset, o + 12);
  offset += buf.length;
});
fs.writeFileSync(path.join(pub, 'favicon.ico'), Buffer.concat([header, ...entries]));
console.log('  favicon.ico');
fs.unlinkSync(path.join(pub, 'icons/favicon-48.png'));

const seed = Number(process.env.CARD_SEED) || 1234;
save('og-image.jpg', await page.evaluate((s) => window.makeCard(s), seed));
// README banner: the same scene without the "PLAY NOW" pill
save('docs/banner.jpg', await page.evaluate((s) => window.makeCard(s, { banner: true }), seed), root);

await browser.close();
server.close();
