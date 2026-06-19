# 🪱 PlanetWorm

3D multiplayer worm game on a procedurally generated low-poly planet.
Crawl across the surface, eat food to grow and refill energy, outlive up to
3 other players. Three.js + Rapier3D (server-side physics) + WebSockets +
TypeScript + Vite.

## Run

```bash
npm install
npm run dev
```

- Client: http://localhost:5173 (Vite picks the next free port if taken — check the terminal)
- Server: ws://localhost:3001

Open the URL in 2+ browser tabs to play multiplayer. A solo round starts
automatically after 30s of waiting.

## Docker

A single image bundles the built client and the game server — the server serves
the static client and the WebSocket on one port (3001).

```bash
docker build -t planetworm .
docker run --rm -p 3001:3001 planetworm
```

Or with Compose (bind-mounts `highscores.json` so the table persists):

```bash
docker compose up --build
```

Then open http://localhost:3001.

The highscore table lives in `highscores.json`. Compose bind-mounts it into the
container so existing scores load at boot and new ones are written back to the
file. Override the location with `HIGHSCORES_FILE`; for plain `docker run`, mount
the file yourself, e.g. `-v "$PWD/highscores.json:/app/highscores.json"`.

## Controls

- `W`/`↑` forward, `S`/`↓` brake/reverse, `A`/`←` + `D`/`→` steer
- Mouse drag / touch drag: orbit the camera (it re-follows your worm ~2s after you let go)

## Rules

- Energy starts at 100, drains 2/s; food gives +25 and one extra segment
- 0 energy = starvation; disconnecting kills your worm
- Last worm alive wins; the room resets 5s after game over (click PLAY AGAIN to ready up)

## Architecture

- `shared/planet.ts` — seeded procedural planet, generated identically on both
  sides: the client renders it, the server builds a Rapier trimesh collider
  from the same data, so worms hug the real terrain.
- `shared/protocol.ts` — JSON message schemas.
- `server/` — authoritative state. Worms are chains of dynamic ball colliders
  linked with rope joints; gravity is centripetal (toward planet center).
  20Hz tick broadcasts full state.
- `client/` — pure rendering + input. Interpolates toward server snapshots
  (lerp 0.3). Terrain uses a custom flat-shading shader
  (`client/shaders/terrain.glsl`); grass tufts and flowers are instanced
  meshes. Worms are smooth Catmull-Rom tubes rebuilt per frame.

## Tests

```bash
npm run dev:server          # in one terminal
npx tsx scripts/smoke.ts    # headless 2-player integration test
```

`scripts/browser-check.mjs` is an optional Playwright visual check (see its
header for setup).
