<p align="center">
  <a href="https://tankfight.app"><img src="docs/banner.jpg" alt="TankFight: multiplayer tank battles in your browser" width="100%"></a>
</p>

<h3 align="center"><a href="https://tankfight.app">▶ Play now at tankfight.app</a></h3>

<p align="center">
  Fast, top-down tank battles for up to 16 players, built for phones in landscape.<br>
  No accounts, no downloads: open the link and fight.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A518-339933.svg" alt="Node 18 or newer">
  <img src="https://img.shields.io/badge/client-no%20build%20step-f4c430.svg" alt="No build step">
</p>

## Features

- **Instant play.** No signup and no install. Quick Play drops you into a battle in seconds.
- **Made for phones.** Twin-stick touch controls in landscape. Desktop works too, with keyboard and mouse.
- **Up to 16 players** per room in 3-minute free-for-all rounds, with a podium at the end.
- **Bots that play like people.** They fill empty slots at Easy, Normal or Hard, react a beat late, retreat when hurt and step aside when humans join.
- **Power-ups** from breakable crates: Triple Shot, Rapid Fire, Shield, Speed Boost, Repair and Homing Missiles.
- **A new map every round**, generated in desert, grassland or snow.
- **Always a battle to join.** Named public rooms are open around the clock, even when you're the first one there.
- **Private rooms** with a 4-letter code and a shareable invite link. Friends can join mid-round.
- **Installable** as a fullscreen app (PWA). Survives app switches by reconnecting you to your seat.
- **No assets to download.** Graphics are drawn with Canvas 2D and every sound is synthesized with WebAudio.

<p align="center">
  <img src="docs/gameplay.jpg" alt="TankFight gameplay: tanks battling on a grassland map with the HUD, leaderboard and minimap" width="100%">
</p>

## How to play

| | Phone | Desktop |
| --- | --- | --- |
| **Drive** | Left thumb. The tank turns toward the stick and can back up. | WASD or arrow keys |
| **Aim and fire** | Right thumb. Fires automatically while held. | Mouse to aim, click or Space to fire |

- **Public battles** are listed on the menu, each with its name, how many humans and bots are in it, and the bot difficulty. There's always at least one room each for Easy, Normal and Hard bots, and another opens when every room at a difficulty is full. Tap one to join.
- **Quick Play** drops you into the busiest public room that has space.
- **Create Private** opens a lobby with a 4-letter code. Tap **INVITE FRIENDS** to share the `/?room=CODE` link. The host (★) chooses whether bots fill the empty slots and how tough they are, then presses **START BATTLE**. If the host leaves, the next player takes over. After each round's podium, everyone returns to the lobby, where you can chat or tap a quick emoji.
- **Shoot crates** to break them. They often drop power-ups.
- **Bots** fill each room up to 6 tanks and make way as humans join (in private rooms, only if the host leaves bots on). They prefer fighting each other and don't gang up on one human.

## Run it locally

Requires Node 18 or newer.

```bash
git clone https://github.com/TroyWolf/TankFight.git
cd TankFight
npm install
npm start          # or: npm run dev   (restarts on server changes)
```

The server prints a **Local** URL and a **Network** URL. To play on your phone, open the Network URL while on the same Wi-Fi.

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP and WebSocket port |
| `ROUND_SECONDS` | `180` | Round length (set it low to test the end-of-round podium) |
| `RECONNECT_MS` | `90000` | How long a dropped player's seat is held so they can reconnect (e.g. after switching apps on a phone) |
| `HOST_GRACE_MS` | `20000` | How long a dropped host keeps host before it passes to a connected player |
| `EMPTY_ROOM_MS` | `300000` | How long an empty private room stays open; the first person in becomes host |
| `PUBLIC_URL` | *(from request)* | Canonical origin for link previews, e.g. `https://tankfight.example.com`. If unset, it's taken from the request (proxy headers are honored). |

## How it works

```
server/index.js    Express static server + WebSocket (/ws), room routing
server/Room.js     Authoritative 30 Hz simulation, rounds, power-ups, snapshots (15 Hz)
server/publicRooms.js  The always-open public rooms: names, listing, Quick Play choice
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
tools/             Generates the icons, social card and README banner
```

Netcode:

- **The server is authoritative.** The client sends inputs at 30 Hz.
- **Your own tank is predicted** by running the same `shared/physics.js` locally. The client then reconciles with the server's acknowledged input number, so driving feels instant.
- **Other tanks are drawn about 110 ms in the past**, interpolated between snapshots. Events are applied on the same delayed timeline, so effects line up with what you see.
- **Shells travel as events** (fire and hit) and the client simulates them between those events, which keeps snapshots small. Homing missiles are sent in each snapshot.

## Link previews, icons, installing

- **Link cards:** `index.html` is a template. The server fills in Open Graph and Twitter tags with absolute URLs. Shared room links (`/?room=ABCD`) get their own "Join my TankFight battle!" title. The card image is `public/og-image.jpg` (1200×630).
- **Installable app:** `manifest.webmanifest` sets fullscreen and landscape, and `sw.js` is a network-first service worker. On Android/Chrome, an **INSTALL APP** button on the menu triggers the browser's install prompt. On iPhone/iPad it shows Add-to-Home-Screen steps instead. Installing needs HTTPS (or `localhost`).
- **Regenerating art:** the favicon, app icons, card image and README banner (`docs/banner.jpg`) are drawn with the game's own renderer. To rebuild them, run `npm run assets`. It uses a local Chrome; set `CHROME_PATH` if Chrome isn't found, and `CARD_SEED` to try a different card scene. The art code is in `tools/assets.html`.

Link unfurlers (iMessage, Slack, Discord...) can only fetch public URLs, so cards only appear once the game is deployed.

## Deploying

Any Node host that supports WebSockets works: Render, Fly.io, Railway, or a VPS behind nginx. The start command is `npm start`, and the host's `PORT` variable is used automatically. Over HTTPS the client switches to `wss://` on its own.

Rooms live in memory, so run a **single instance**. Scaling out later would need sticky sessions or a room-to-instance router.

## Roadmap

- Team modes (Team Deathmatch, Capture the Flag)
- A binary snapshot format to support more players per room
- More weapons (mines, a flamethrower, artillery) and destructible walls
- Persistent stats or cosmetic unlocks stored in localStorage
- Spectator mode

## Contributing

Issues and pull requests are welcome. For anything big, open an issue first so we can talk it through.

## License

[MIT](LICENSE) © Troy Wolf
