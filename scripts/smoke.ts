// Headless integration smoke test: spins up two WS clients against a running
// server, readies up, drives input, and asserts core behaviors.
// Run: npx tsx scripts/smoke.ts   (server must be running on :3001)
import WebSocket from 'ws'
import { SERVER_PORT, type ServerMsg, type StateMsg } from '../shared/protocol'

const url = `ws://localhost:${SERVER_PORT}`

interface TestClient {
  ws: WebSocket
  id: string
  roomId: string
  states: StateMsg[]
  events: ServerMsg[]
}

function connect(name: string, mode = 'create', roomCode?: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const client: TestClient = { ws, id: '', roomId: '', states: [], events: [] }
    ws.on('open', () => ws.send(JSON.stringify({ type: 'join', name, mode, roomCode })))
    ws.on('error', reject)
    ws.on('message', (raw) => {
      const msg: ServerMsg = JSON.parse(raw.toString())
      if (msg.type === 'state') {
        client.states.push(msg)
        if (client.states.length > 100) client.states.shift()
      } else {
        client.events.push(msg)
      }
      if (msg.type === 'joined') {
        client.id = msg.playerId
        client.roomId = msg.roomId
        resolve(client)
      }
    })
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const a = await connect('Alice', 'create')
const b = await connect('Bob', 'code', a.roomId)
console.log(`joined: a=${a.id} b=${b.id}`)

// Alice joined first -> she is the host and starts the round.
a.ws.send(JSON.stringify({ type: 'startGame' }))
await sleep(800)
check('countdown broadcast when host starts', a.events.some((e) => e.type === 'countdown'))
await sleep(3500) // countdown runs 3s before the round starts

const started = a.events.some((e) => e.type === 'start')
check('game starts after countdown', started)

let s0 = a.states.at(-1)!
check('state has 2 worms', s0.worms.length === 2, `got ${s0.worms.length}`)
check('state has 24 food items', s0.food.length === 24, `got ${s0.food.length}`)
check(
  'worms start with 8 segments',
  s0.worms.every((w) => w.segments.length === 8),
  s0.worms.map((w) => w.segments.length).join(','),
)

// Drive Alice forward for 3 seconds.
const driver = setInterval(() => {
  a.ws.send(JSON.stringify({ type: 'input', dx: 0.3, dy: 1 }))
}, 50)
const headBefore = s0.worms.find((w) => w.id === a.id)!.segments[0]
await sleep(3000)
clearInterval(driver)
a.ws.send(JSON.stringify({ type: 'input', dx: 0, dy: 0 }))

const s1 = a.states.at(-1)!
const wormA = s1.worms.find((w) => w.id === a.id)!
const headAfter = wormA.segments[0]
const moved = Math.hypot(
  headAfter.x - headBefore.x,
  headAfter.y - headBefore.y,
  headAfter.z - headBefore.z,
)
check('worm moves under input', moved > 5, `moved ${moved.toFixed(1)} units`)

// All segments near the surface (radius 50 ± terrain ±4.2 + clearance).
const radii = s1.worms.flatMap((w) => w.segments.map((s) => Math.hypot(s.x, s.y, s.z)))
const minR = Math.min(...radii)
const maxR = Math.max(...radii)
check('segments stay on surface', minR > 47 && maxR < 60, `r in [${minR.toFixed(1)}, ${maxR.toFixed(1)}]`)
check('no NaN in positions', radii.every((r) => Number.isFinite(r)))

// Segment spacing sane (rope joints holding, < 2x target spacing).
const segs = wormA.segments
let maxGap = 0
for (let i = 1; i < segs.length; i++) {
  maxGap = Math.max(
    maxGap,
    Math.hypot(segs[i].x - segs[i - 1].x, segs[i].y - segs[i - 1].y, segs[i].z - segs[i - 1].z),
  )
}
// Threshold ~2x the server's SEGMENT_SPACING (3.2).
check('rope joints hold the chain together', maxGap < 6.4, `max gap ${maxGap.toFixed(2)}`)

// Energy drains at ~2/s while idle.
const e1 = s1.worms.find((w) => w.id === b.id)!.energy
await sleep(2000)
const s2 = a.states.at(-1)!
const e2 = s2.worms.find((w) => w.id === b.id)!.energy
check('energy drains over time', e2 < e1, `${e1} -> ${e2}`)
check('drain rate ≈ 1.5/s', Math.abs(e1 - e2 - 3) < 0.8, `${(e1 - e2).toFixed(1)} over 2s`)

// Steer Alice toward the nearest food and try to eat it.
console.log('steering toward food…')
const segsBefore = s2.worms.find((w) => w.id === a.id)!.segments.length
let ate = false
const chase = setInterval(() => {
  const st = a.states.at(-1)
  if (!st) return
  const me = st.worms.find((w) => w.id === a.id)
  if (!me || !me.alive) return
  if (me.segments.length > segsBefore) {
    ate = true
    return
  }
  const head = me.segments[0]
  // naive steering: pick nearest food, project direction onto tangent, derive dx from heading drift
  let best = st.food[0]
  let bestD = Infinity
  for (const f of st.food) {
    const d = Math.hypot(f.x - head.x, f.y - head.y, f.z - head.z)
    if (d < bestD) {
      bestD = d
      best = f
    }
  }
  // current forward from head quaternion: -Z axis rotated
  const { qx, qy, qz, qw } = head
  const fwd = {
    x: -(2 * (qx * qz + qw * qy)),
    y: -(2 * (qy * qz - qw * qx)),
    z: -(1 - 2 * (qx * qx + qy * qy)),
  }
  const to = { x: best.x - head.x, y: best.y - head.y, z: best.z - head.z }
  const tl = Math.hypot(to.x, to.y, to.z) || 1
  to.x /= tl; to.y /= tl; to.z /= tl
  // normal at head
  const hl = Math.hypot(head.x, head.y, head.z)
  const n = { x: head.x / hl, y: head.y / hl, z: head.z / hl }
  // signed turn = dot(cross(fwd, to), n)
  const cx = fwd.y * to.z - fwd.z * to.y
  const cy = fwd.z * to.x - fwd.x * to.z
  const cz = fwd.x * to.y - fwd.y * to.x
  const turn = cx * n.x + cy * n.y + cz * n.z
  a.ws.send(JSON.stringify({ type: 'input', dx: Math.max(-1, Math.min(1, -turn * 3)), dy: 1 }))
}, 50)

const chaseStart = Date.now()
while (!ate && Date.now() - chaseStart < 25000) await sleep(250)
clearInterval(chase)
const wormAfterChase = a.states.at(-1)!.worms.find((w) => w.id === a.id)!
check('worm grows after eating food', wormAfterChase.segments.length > segsBefore,
  `${segsBefore} -> ${wormAfterChase.segments.length} segments`)

// Bob disconnects -> his worm dies, Alice is last alive -> gameOver.
b.ws.close()
await sleep(800)
const leftEvent = a.events.some((e) => e.type === 'playerLeft')
const overEvent = a.events.find((e) => e.type === 'gameOver')
check('playerLeft broadcast on disconnect', leftEvent)
check('gameOver when one worm remains', !!overEvent && overEvent.type === 'gameOver' && overEvent.winnerId === a.id)

a.ws.close()
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
