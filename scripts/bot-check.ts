// Verifies bot worms: they're added as real worms, get driven each tick, a
// forager navigates to food, and a wanderer roams. Run: npx tsx scripts/bot-check.ts
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { GameState } from '../server/GameState'

await RAPIER.init()

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const g = new GameState()
g.addWorm('p', 0, 'Player') // human worm, left idle (no input)
g.addBot('b1', 1, 'Forager', 'forage')
g.addBot('b2', 2, 'Wander', 'wander')

const head = (id: string) => {
  const t = g.worms.get(id)!.bodies[0].translation()
  return new THREE.Vector3(t.x, t.y, t.z)
}
const nearestFoodDist = (id: string) => {
  const h = head(id)
  let min = Infinity
  for (const f of g.food.values()) {
    if (!f.active) continue
    min = Math.min(min, h.distanceTo(f.pos))
  }
  return min
}

const b1Start = head('b1')
const b2Start = head('b2')
let foragerThrusted = false
let foragerMinFood = Infinity

let tick = 0
for (let i = 0; i < 220; i++) {
  g.step(0.05, true, ++tick)
  const b1 = g.worms.get('b1')!
  if (b1.alive && b1.input.dy > 0) foragerThrusted = true
  if (b1.alive) foragerMinFood = Math.min(foragerMinFood, nearestFoodDist('b1'))
}

const states = g.buildWormStates()
const s1 = states.find((s) => s.id === 'b1')
const s2 = states.find((s) => s.id === 'b2')
check('bots appear as worms with names/slots', s1?.name === 'Forager' && s1?.slot === 1 && s2?.name === 'Wander' && s2?.slot === 2)
check('forager thrusts under AI control', foragerThrusted)
check(
  'forager navigates to food',
  foragerMinFood < 6 || (g.worms.get('b1')?.bodies.length ?? 0) > 8,
  `closest approach ${foragerMinFood.toFixed(1)}, segments ${g.worms.get('b1')?.bodies.length}`,
)
const b1Moved = g.worms.get('b1')!.alive ? head('b1').distanceTo(b1Start) : 999
const b2Moved = g.worms.get('b2')!.alive ? head('b2').distanceTo(b2Start) : 999
check('forager roams', b1Moved > 10, `moved ${b1Moved.toFixed(1)}`)
check('wanderer moves', b2Moved > 4, `moved ${b2Moved.toFixed(1)}`)

// Bots respawn after a timeout.
g.killWorm('b2', true)
check('killed bot is dead', !g.worms.get('b2')!.alive)
for (let i = 0; i < 90; i++) g.step(0.05, true, ++tick) // past BOT_RESPAWN_TICKS (80)
const revived = g.worms.get('b2')
check('dead bot respawns after the timeout', !!revived && revived.alive && revived.bodies.length > 0)

// Just-respawned: in a grace period — flagged spawning and held idle.
const stateNow = g.buildWormStates().find((s) => s.id === 'b2')
check('respawned bot is in spawn grace', stateNow?.spawning === true)
let idleHeld = true
for (let i = 0; i < 6; i++) {
  g.step(0.05, true, ++tick)
  const b2 = g.worms.get('b2')!
  if (b2.input.dx !== 0 || b2.input.dy !== 0) idleHeld = false
}
check('protected bot stays idle (no AI input)', idleHeld)

// Ram death kills the attacker (the worm whose head hits a body). Drive the
// bot's head into the player's body: while protected the bot should survive.
const ram = (attacker: string, target: string) => {
  const t = g.worms.get(target)!.bodies[3].translation()
  const n = new THREE.Vector3(t.x, t.y, t.z).normalize()
  const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
  const dir = new THREE.Vector3().crossVectors(n, ref).normalize()
  const ah = g.worms.get(attacker)!.bodies[0]
  ah.setTranslation({ x: t.x + dir.x * 2.6, y: t.y + dir.y * 2.6, z: t.z + dir.z * 2.6 }, true)
  ah.setLinvel({ x: -dir.x * 6, y: -dir.y * 6, z: -dir.z * 6 }, true)
}
ram('b2', 'p')
for (let i = 0; i < 4; i++) g.step(0.05, true, ++tick)
check('protected bot survives ramming a worm', g.worms.get('b2')!.alive)

// Once grace ends, the same ram is lethal to the attacker bot.
for (let i = 0; i < 40; i++) g.step(0.05, true, ++tick) // past SPAWN_GRACE_TICKS (36)
check('grace ends (no longer spawning)', g.buildWormStates().find((s) => s.id === 'b2')?.spawning === false)
ram('b2', 'p')
for (let i = 0; i < 4; i++) g.step(0.05, true, ++tick)
check('unprotected bot dies to a ram', !g.worms.get('b2')!.alive)

// Anti-farm: a bot killed within the no-loot window after respawn drops no food.
for (let i = 0; i < 90; i++) g.step(0.05, true, ++tick) // let b2 respawn fresh
check('bot respawned for no-loot test', g.worms.get('b2')!.alive)
for (let i = 0; i < 3; i++) g.step(0.05, true, ++tick) // still inside no-loot window
const foodBeforeEarly = g.food.size
g.killWorm('b2', true)
check('fresh-respawn kill drops no corpse food', g.food.size === foodBeforeEarly, `Δfood ${g.food.size - foodBeforeEarly}`)

for (let i = 0; i < 90; i++) g.step(0.05, true, ++tick) // respawn again, past no-loot window
check('bot respawned again', g.worms.get('b2')!.alive)
for (let i = 0; i < 80; i++) g.step(0.05, true, ++tick) // past BOT_NO_LOOT_TICKS (70)
const foodBeforeLate = g.food.size
g.killWorm('b2', true)
check('settled bot drops corpse food', g.food.size > foodBeforeLate, `Δfood ${g.food.size - foodBeforeLate}`)

g.free()
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
