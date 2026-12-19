# TankFight

TankFight is a multiplayer tank battle game for phones (landscape), played in the browser. There are no accounts and no downloads: open the link and fight.

## Run it

```bash
npm install
npm start          # or: npm run dev   (restarts on server changes)
```

The server prints a **Local** URL and a **Network** URL. Open the Network URL on your phone. Your phone must be on the same Wi-Fi.

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP and WebSocket port |
| `ROUND_SECONDS` | `180` | Round length (set it low to test the end-of-round podium) |
| `RECONNECT_MS` | `90000` | How long a dropped player's seat is held so they can reconnect (e.g. after switching apps on a phone) |
| `HOST_GRACE_MS` | `20000` | How long a dropped host keeps host before it passes to a connected player |
| `EMPTY_ROOM_MS` | `300000` | How long an empty private room stays open; the first person in becomes host |
| `PUBLIC_URL` | *(from request)* | Canonical origin for link previews, e.g. `https://tankfight.example.com`. If unset, it's taken from the request (proxy headers are honored). |

## How to play

- **Left thumb:** drive. The tank turns toward the stick and can back up.
- **Right thumb:** aim. The tank fires automatically while you hold it.
- **Desktop:** WASD or the arrow keys to drive, the mouse to aim, click or Space to fire.
- Rounds are 3-minute free-for-all deathmatches. When the timer runs out, the podium shows the top three. Each new round gets a new map and a new theme (desert, grassland or snow).
- Shoot **crates** to break them. They often drop power-ups:
  Triple Shot, Rapid Fire, Shield, Speed Boost, Repair and Homing Missiles.
- **Quick Play** puts you straight into a battle in a public room. Pick the bot difficulty (Easy, Normal or Hard) above the button first; you're matched only into public rooms at that difficulty, and your choice is remembered.
- **Create Room** opens a lobby with a 4-letter code. Tap **INVITE FRIENDS** to share the link `/?room=CODE`. The players who join are listed as they arrive. The host (★) chooses whether bots fill the empty slots and how tough they are (Easy, Normal or Hard), then presses **START BATTLE** when ready. If the host leaves, the next player becomes host. After each round's podium, everyone goes back to the lobby. A friend who opens the link mid-round joins the battle in progress.
- **Bots** fill each room up to 6 tanks (in created rooms, only if the host leaves bots on) and step aside as humans join. They play like people: they react a beat late, settle their aim, fire paced shots, retreat when hurt, prefer fighting each other and don't gang up on one human. A room holds up to 16 human players. Quick Play starts a new public room once one has 10 players.

## Link previews, icons, installing

- **Link cards:** `index.html` is a template. The server fills in Open Graph and Twitter tags with absolute URLs. Shared room links (`/?room=ABCD`) get their own "Join my TankFight battle!" title. The card image is `public/og-image.jpg` (1200×630).
- **Installable app:** `manifest.webmanifest` sets fullscreen and landscape, and `sw.js` is a network-first service worker. On Android/Chrome, an **INSTALL APP** button on the menu triggers the browser's install prompt. On iPhone/iPad it shows Add-to-Home-Screen steps instead. Installing needs HTTPS (or `localhost`).
- **Regenerating art:** the favicon, app icons and card image are drawn with the game's own renderer. To rebuild them, run `npm run assets`. It uses a local Chrome; set `CHROME_PATH` if Chrome isn't found, and `CARD_SEED` to try a different card scene. The art code is in `tools/assets.html`.

Note: link unfurlers (iMessage, Slack, Discord...) can only fetch public URLs, so cards only appear once the game is deployed.

## How it works

```
server/index.js    Express static server + WebSocket (/ws), room routing
server/Room.js     Authoritative 30 Hz simulation, rounds, power-ups, snapshots (15 Hz)
server/Bot.js      AI: difficulty profiles, delayed perception, targeting, power-up hunting, unsticking
shared/            Code used by both server and browser (constants, physics, map generator)
public/js/         Browser client: no build step, plain ES modules + Canvas 2D
  game.js          Client game loop, event handling, world assembly
  net.js           WebSocket, snapshot interpolation, own-tank prediction
  renderer.js      Terrain generation, tanks, obstacles, projectiles
  particles.js     Pooled particle effects (explosions, smoke, sparks, debris)
  hud.js           Health, minimap, leaderboard, kill feed, callouts, podium
  input.js         Twin-stick touch controls + keyboard/mouse
  audio.js         WebAudio-synthesized sound effects (no audio files)
```

Netcode:

- **The server is authoritative.** The client sends inputs at 30 Hz.
- **Your own tank is predicted** by running the same `shared/physics.js` locally. The client then reconciles with the server's acknowledged input number, so driving feels instant.
- **Other tanks are drawn about 110 ms in the past**, interpolated between snapshots. Events are applied on the same delayed timeline, so effects line up with what you see.
- **Shells travel as events** (fire and hit) and the client simulates them between those events, which keeps snapshots small. Homing missiles are sent in each snapshot.

## Deploying

Any Node host that supports WebSockets works: Render, Fly.io, Railway, or a VPS behind nginx. The start command is `npm start`, and the host's `PORT` variable is used automatically. Over HTTPS the client switches to `wss://` on its own.

Rooms live in memory, so run a **single instance**. Scaling out later would need sticky sessions or a room-to-instance router.

## Ideas for next iterations

- Team modes (Team Deathmatch, Capture the Flag)
- A binary snapshot format to support more players per room
- More weapons (mines, a flamethrower, artillery) and destructible walls
- Persistent stats or cosmetic unlocks stored in localStorage
- Spectator mode and a public room browser
