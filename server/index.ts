// WS server: matchmaking + the global 20Hz game loop driving every room.
import RAPIER from '@dimforge/rapier3d-compat'
import { WebSocketServer, type WebSocket } from 'ws'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { join, normalize, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Room } from './Room'
import { topHighscores } from './Highscores'
import { worldById } from '../shared/planet'
import { SERVER_PORT, TICK_MS, type ClientMsg } from '../shared/protocol'

await RAPIER.init()

// In production the built client lives in dist/ at the repo root (one level up
// from this server/ file). When present, this server serves it over HTTP so the
// page and the WebSocket share a single origin/port. In dev the dir is absent —
// Vite serves the client on 5173 and we just answer a health check here.
const DIST_DIR = fileURLToPath(new URL('../dist', import.meta.url))
const distExists = await stat(DIST_DIR).then(
  (s) => s.isDirectory(),
  () => false,
)

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

const rooms = new Map<string, Room>()

function roomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const bytes = randomBytes(4)
  let code = ''
  for (const b of bytes) code += alphabet[b % alphabet.length]
  return rooms.has(code) ? roomCode() : code
}

function createRoom(options: ConstructorParameters<typeof Room>[1]): Room {
  const room = new Room(roomCode(), options)
  rooms.set(room.id, room)
  console.log(`[room ${room.id}] created (${rooms.size} total)`)
  return room
}

function sanitizeName(name: unknown): string {
  const trimmed = String(name ?? '').trim().slice(0, 16)
  return trimmed.length > 0 ? trimmed : 'Worm'
}

async function serveStatic(urlPath: string): Promise<{ body: Buffer; type: string } | null> {
  // Map the request to a file inside dist/, guarding against path traversal.
  const rel = normalize(decodeURIComponent(urlPath.split('?')[0])).replace(/^(\.\.[/\\])+/, '')
  let filePath = join(DIST_DIR, rel === '/' || rel === '' ? 'index.html' : rel)
  if (!filePath.startsWith(DIST_DIR)) return null
  let body = await readFile(filePath).catch(() => null)
  if (!body) {
    // SPA fallback: unknown non-asset routes get index.html.
    if (extname(filePath)) return null
    filePath = join(DIST_DIR, 'index.html')
    body = await readFile(filePath).catch(() => null)
    if (!body) return null
  }
  return { body, type: MIME[extname(filePath)] ?? 'application/octet-stream' }
}

const server = createServer((req, res) => {
  if (!distExists) {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('PlanetWorm server OK (dev mode — client served by Vite on 5173)')
    return
  }
  serveStatic(req.url ?? '/').then((file) => {
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not found')
      return
    }
    res.writeHead(200, { 'content-type': file.type })
    res.end(file.body)
  })
})

const wss = new WebSocketServer({ server })

wss.on('connection', (ws: WebSocket) => {
  let room: Room | null = null
  let playerId: string | null = null

  ws.on('message', (raw) => {
    let msg: ClientMsg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }

    switch (msg.type) {
      case 'join': {
        if (playerId) return // already joined
        const mode = msg.mode
        const worldId = worldById(String(msg.world ?? '')).id // validate / default
        let target: Room
        switch (mode) {
          case 'solo':
            // Survival: counts down on ready; ends only when the player dies.
            target = createRoom({ hostStarts: false, singlePlayer: true, worldId })
            break
          case 'create':
            // Friends room: joinable by code, host starts whenever ready.
            target = createRoom({ hostStarts: true, singlePlayer: false, worldId })
            break
          case 'code': {
            const code = String(msg.roomCode ?? '').trim().toUpperCase()
            const found = rooms.get(code)
            if (!found) {
              ws.send(JSON.stringify({ type: 'joinError', reason: 'not_found' }))
              return
            }
            if (!found.joinable) {
              ws.send(
                JSON.stringify({
                  type: 'joinError',
                  reason: found.started || found.finished ? 'started' : 'full',
                }),
              )
              return
            }
            target = found
            break
          }
          default:
            return // unknown mode: ignore
        }
        playerId = randomBytes(6).toString('hex')
        room = target
        room.addPlayer(ws, playerId, sanitizeName(msg.name))
        // Single player gets AI opponents (default 2).
        if (mode === 'solo') room.setBots(typeof msg.bots === 'number' ? msg.bots : 2)
        console.log(`[room ${room.id}] ${playerId} joined via ${mode} (${room.players.size}/4)`)
        break
      }
      case 'input': {
        if (room && playerId && typeof msg.dx === 'number' && typeof msg.dy === 'number') {
          room.setInput(playerId, msg.dx, msg.dy)
        }
        break
      }
      case 'ready': {
        if (room && playerId) room.setReady(playerId)
        break
      }
      case 'startGame': {
        if (room && playerId) room.requestStart(playerId)
        break
      }
      case 'getHighscores': {
        const world = worldById(String(msg.world ?? '')).id // validate / default
        ws.send(JSON.stringify({ type: 'highscores', world, entries: topHighscores(world) }))
        break
      }
    }
  })

  ws.on('close', () => {
    if (room && playerId) {
      console.log(`[room ${room.id}] ${playerId} left`)
      room.removePlayer(playerId)
    }
    room = null
    playerId = null
  })

  ws.on('error', (err) => console.error('ws error:', err.message))
})

setInterval(() => {
  for (const [id, room] of rooms) {
    if (room.players.size === 0) {
      room.destroy()
      rooms.delete(id)
      console.log(`[room ${id}] removed (empty)`)
      continue
    }
    room.step()
  }
}, TICK_MS)

server.listen(SERVER_PORT, () => {
  console.log(
    distExists
      ? `PlanetWorm serving client + WS on http://localhost:${SERVER_PORT}`
      : `PlanetWorm WS server listening on ws://localhost:${SERVER_PORT} (no dist/ — dev mode)`,
  )
})
