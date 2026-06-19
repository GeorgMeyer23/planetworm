// Verifies the Meadow bird hazard: a direct strike drains a big chunk of
// energy, leaves NO scorch, and birds schedule sooner than meteors.
// Run: npx tsx scripts/bird-check.ts
import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { GameState } from '../server/GameState'

await RAPIER.init()

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const game = new GameState('meadow')
game.addWorm('p1', 0, 'Tester')
const worm = game.worms.get('p1')!
const startEnergy = worm.energy
const head = worm.bodies[0].translation()

// Direct hit on the worm's head.
game.strikeWorms(new THREE.Vector3(head.x, head.y, head.z), 2.6)
const dropped = startEnergy - worm.energy
check('direct bird hit drains ~40 energy', Math.abs(dropped - 40) < 0.001, `${dropped}`)
check('bird strike leaves NO scorch', game.burns.size === 0)

// A miss (far from the head) does nothing.
const before = worm.energy
game.strikeWorms(new THREE.Vector3(head.x + 100, head.y, head.z), 2.6)
check('a miss costs no energy', worm.energy === before)

// --- Flocks & swarms: step a worm-free Meadow and watch birds in flight. ---
// (No worm so nothing dies and waves keep coming.) `pendingImpacts` is private;
// index access reads it without tripping the accessibility check.
function pendingCount(g: GameState): number {
  return (g as unknown as { pendingImpacts: unknown[] })['pendingImpacts'].length
}
{
  const g = new GameState('meadow')
  let maxInFlight = 0
  let maxWave = 0
  let prev = 0
  for (let tick = 1; tick <= 1500; tick++) {
    g.step(1 / 20, true, tick)
    const now = pendingCount(g)
    if (now > prev) maxWave = Math.max(maxWave, now - prev) // a wave just announced
    maxInFlight = Math.max(maxInFlight, now)
    prev = now
  }
  check('multiple birds in flight at once', maxInFlight > 1, `max ${maxInFlight}`)
  check('big swarms occur (wave > 4)', maxWave >= 5, `largest wave ${maxWave}`)
}

// --- Meteors stay single-file (a non-bird world keeps ≤1 pending). ---
{
  const g = new GameState('ashlands') // grass world, frequent meteors
  let maxInFlight = 0
  for (let tick = 1; tick <= 1500; tick++) {
    g.step(1 / 20, true, tick)
    maxInFlight = Math.max(maxInFlight, pendingCount(g))
  }
  check('meteors keep ≤1 strike in flight', maxInFlight <= 1, `max ${maxInFlight}`)
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
