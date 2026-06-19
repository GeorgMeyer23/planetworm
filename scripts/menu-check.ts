// Verifies the join-mode matchmaking flows against a running server:
// solo instant start, create room + join by code, bad code rejection.
// Run: npx tsx scripts/menu-check.ts   (server must be running on :3001)
import WebSocket from 'ws'
import { SERVER_PORT, type ServerMsg } from '../shared/protocol'

const url = `ws://localhost:${SERVER_PORT}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

interface TestClient {
  ws: WebSocket
  events: ServerMsg[]
  roomId: string
}

function connect(joinPayload: Record<string, unknown>): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const client: TestClient = { ws, events: [], roomId: '' }
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'join', ...joinPayload }))
      // Resolve shortly after; some flows expect an error, not a 'joined'.
      setTimeout(() => resolve(client), 400)
    })
    ws.on('error', reject)
    ws.on('message', (raw) => {
      const msg: ServerMsg = JSON.parse(raw.toString())
      if (msg.type !== 'state') client.events.push(msg)
      if (msg.type === 'joined') client.roomId = msg.roomId
    })
  })
}

// --- solo: countdown should begin right after ready, no second player ---
const solo = await connect({ name: 'Loner', mode: 'solo' })
check('solo join creates a room', solo.events.some((e) => e.type === 'joined'))
solo.ws.send(JSON.stringify({ type: 'ready' }))
await sleep(600)
check('solo readying starts the countdown alone', solo.events.some((e) => e.type === 'countdown'))
await sleep(3200)
check('solo round starts', solo.events.some((e) => e.type === 'start'))

// --- create + join by code ---
const host = await connect({ name: 'Host', mode: 'create' })
check('create returns a private room', host.roomId.length === 4, host.roomId)
host.ws.send(JSON.stringify({ type: 'ready' }))
await sleep(400)
check('created room never auto-starts', !host.events.some((e) => e.type === 'countdown'))

// A second create gets its own room, never someone else's.
const stranger = await connect({ name: 'Stranger', mode: 'create' })
check('each created room is separate', stranger.roomId !== host.roomId, `${stranger.roomId} vs ${host.roomId}`)

const friend = await connect({ name: 'Friend', mode: 'code', roomCode: host.roomId.toLowerCase() })
check('join by code lands in the host room (case-insensitive)', friend.roomId === host.roomId)

// Only the host can start the round.
friend.ws.send(JSON.stringify({ type: 'startGame' }))
await sleep(400)
check('non-host cannot start the round', !host.events.some((e) => e.type === 'countdown'))
host.ws.send(JSON.stringify({ type: 'startGame' }))
await sleep(400)
check('host START begins the countdown', host.events.some((e) => e.type === 'countdown'))

// --- highscores: per-world, available pre-join ---
await new Promise<void>((resolve, reject) => {
  const ws = new WebSocket(url)
  ws.on('open', () => ws.send(JSON.stringify({ type: 'getHighscores', world: 'tundra' })))
  ws.on('error', reject)
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString())
    if (msg.type === 'highscores') {
      check(
        'per-world highscores served without joining',
        msg.world === 'tundra' && Array.isArray(msg.entries),
        `world=${msg.world} ${msg.entries?.length ?? '?'} entries`,
      )
      ws.close()
      resolve()
    }
  })
  setTimeout(() => reject(new Error('no highscores response')), 3000)
})

// --- bad code ---
const lost = await connect({ name: 'Lost', mode: 'code', roomCode: 'ZZZZ' })
check(
  'unknown code is rejected',
  lost.events.some((e) => e.type === 'joinError' && e.reason === 'not_found'),
)

// --- world selection propagates to clients ---
const dunesHost = await connect({ name: 'DuneHost', mode: 'create', world: 'dunes' })
const hostJoined = dunesHost.events.find((e) => e.type === 'joined')
check(
  'created room reports the chosen world',
  !!hostJoined && hostJoined.type === 'joined' && hostJoined.world === 'dunes',
  hostJoined && hostJoined.type === 'joined' ? hostJoined.world : 'none',
)
const dunesFriend = await connect({
  name: 'DuneFriend',
  mode: 'code',
  roomCode: dunesHost.roomId.toLowerCase(),
  world: 'verdant', // should be ignored — room's world wins
})
const friendJoined = dunesFriend.events.find((e) => e.type === 'joined')
check(
  'code-joiner inherits the room world (ignores its own)',
  !!friendJoined && friendJoined.type === 'joined' && friendJoined.world === 'dunes',
  friendJoined && friendJoined.type === 'joined' ? friendJoined.world : 'none',
)

for (const c of [solo, host, stranger, friend, lost, dunesHost, dunesFriend]) c.ws.close()
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
