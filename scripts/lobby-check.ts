// Verifies host-controlled rematch on the multiplayer game-over flow, driving
// a Room directly with stub sockets. Run: npx tsx scripts/lobby-check.ts
import RAPIER from '@dimforge/rapier3d-compat'
import { Room } from '../server/Room'
import type { ServerMsg } from '../shared/protocol'

await RAPIER.init()

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const captured: ServerMsg[] = []
// Only the host socket records, so each broadcast is counted once (broadcast
// sends an identical message to every player).
const recordingWs = () =>
  ({ readyState: 1, OPEN: 1, send: (s: string) => captured.push(JSON.parse(s)) }) as never
const silentWs = () => ({ readyState: 1, OPEN: 1, send: () => {} }) as never

const room = new Room('TEST', { hostStarts: true })
room.addPlayer(recordingWs(), 'host', 'Host')
room.addPlayer(silentWs(), 'friend', 'Friend')

const countdowns = () => captured.filter((m) => m.type === 'countdown').length

// Non-host cannot start the round.
room.requestStart('friend')
room.step()
check('non-host start is ignored', countdowns() === 0)

// Host starts → countdown → round begins.
room.requestStart('host')
room.step()
check('host start triggers a countdown', countdowns() === 1, `countdowns=${countdowns()}`)
for (let i = 0; i < 65; i++) room.step()
check('round starts after the countdown', captured.some((m) => m.type === 'start') && room.started)

// One worm dies → game over (started with 2 worms).
room.game.killWorm('friend', true)
room.step()
check('gameOver broadcast when one worm remains', captured.some((m) => m.type === 'gameOver') && room.finished)

// Host hits Play Again during the finished window → queued, not immediate.
const before = countdowns()
room.requestStart('host')
room.step()
check('host restart is queued during the finished window', countdowns() === before)

// Past the reset delay, the queued restart fires a fresh countdown.
for (let i = 0; i < 110; i++) room.step()
check('queued restart fires a countdown after reset', countdowns() > before)
check('room is back in a fresh round', !room.finished)

room.destroy()

// Host leaving closes the room: remaining players get roomClosed.
{
  const friendMsgs: ServerMsg[] = []
  const r = new Room('CLOSE1', { hostStarts: true })
  r.addPlayer(silentWs(), 'host', 'Host')
  r.addPlayer(
    { readyState: 1, OPEN: 1, send: (s: string) => friendMsgs.push(JSON.parse(s)) } as never,
    'friend',
    'Friend',
  )
  r.removePlayer('host')
  check('host leaving broadcasts roomClosed to others', friendMsgs.some((m) => m.type === 'roomClosed'))
  r.destroy()
}

// A non-host leaving does NOT close the room.
{
  const hostMsgs: ServerMsg[] = []
  const r = new Room('CLOSE2', { hostStarts: true })
  r.addPlayer(
    { readyState: 1, OPEN: 1, send: (s: string) => hostMsgs.push(JSON.parse(s)) } as never,
    'host',
    'Host',
  )
  r.addPlayer(silentWs(), 'friend', 'Friend')
  r.removePlayer('friend')
  check('non-host leaving does not close the room', !hostMsgs.some((m) => m.type === 'roomClosed'))
  r.destroy()
}

// Single-player survival: bots respawn, the round ends only when the player dies.
{
  const captured2: ServerMsg[] = []
  const r = new Room('SOLO', { hostStarts: false, singlePlayer: true })
  r.addPlayer(
    { readyState: 1, OPEN: 1, send: (s: string) => captured2.push(JSON.parse(s)) } as never,
    'solo',
    'Solo',
  )
  r.setBots(2)
  check('bots join the solo game (player + 2 bots)', r.game.worms.size === 3, `${r.game.worms.size} worms`)
  r.setReady('solo') // hostStarts:false → ready begins the countdown
  for (let i = 0; i < 70; i++) r.step()
  check('solo-with-bots round starts', captured2.some((m) => m.type === 'start') && r.started)

  // Killing the bots must NOT end the round...
  r.game.killWorm('bot1', true)
  r.game.killWorm('bot2', true)
  for (let i = 0; i < 5; i++) r.step()
  check('killing bots does not end the round', !captured2.some((m) => m.type === 'gameOver'))

  // ...and they come back after the respawn timeout.
  for (let i = 0; i < 90; i++) r.step()
  check(
    'dead bots respawn',
    r.game.worms.get('bot1')?.alive === true && r.game.worms.get('bot2')?.alive === true,
  )

  // The round ends when the human player dies.
  r.game.killWorm('solo', true)
  r.step()
  const over = captured2.find((m) => m.type === 'gameOver')
  check(
    'round ends when the player dies',
    !!over && over.type === 'gameOver' && over.winnerId === 'solo',
    over && over.type === 'gameOver' ? `winner ${over.winnerId}` : 'no gameOver',
  )
  r.destroy()
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
