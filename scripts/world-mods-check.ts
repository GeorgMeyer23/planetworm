// Unit-level checks for the per-world gameplay modifiers, driving GameState
// directly: Dunes drains faster, Ashlands erupts sooner, Tundra is slippery.
// Run: npx tsx scripts/world-mods-check.ts
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { GameState } from '../server/GameState'
import { spawnDirs, surfacePoint } from '../shared/planet'
import type { PlayerSlot } from '../shared/protocol'

await RAPIER.init()

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const DT = 0.05

/** Energy a single worm loses over `ticks`, with its head pinned to a fixed
 *  land spot each tick so no water/burn hazard applies — isolates drainMult. */
function idleEnergyDrain(worldId: string, ticks: number): number {
  const gs = new GameState(worldId)
  gs.addWorm('p', 0 as PlayerSlot, 'tester')
  gs.food.clear() // no eating: isolate passive drain
  const worm = gs.worms.get('p')!
  const landDir = spawnDirs(gs.planet)[0] // guaranteed dry land
  const land = surfacePoint(gs.planet, landDir).addScaledVector(landDir, 1.6)
  const head = worm.bodies[0]
  const start = worm.energy
  for (let t = 0; t < ticks; t++) {
    head.setTranslation({ x: land.x, y: land.y, z: land.z }, true)
    head.setLinvel({ x: 0, y: 0, z: 0 }, true)
    gs.step(DT, true, t)
  }
  const drained = start - worm.energy
  gs.free()
  return drained
}

/** Running tick at which the first meteor warning fires (Infinity if none). */
function firstMeteorTick(worldId: string, maxTicks: number): number {
  const gs = new GameState(worldId)
  let fired = Infinity
  let now = 0
  gs.onMeteor = () => {
    if (fired === Infinity) fired = now
  }
  for (now = 0; now < maxTicks; now++) gs.step(DT, true, now)
  gs.free()
  return fired
}

/** Lateral (sideways) speed a worm retains after one step, given an initial
 *  sideways velocity and no steering input — higher = slippier (less grip). */
function lateralRetained(worldId: string): number {
  const gs = new GameState(worldId)
  gs.addWorm('p', 0 as PlayerSlot, 'tester')
  const worm = gs.worms.get('p')!
  const head = worm.bodies[0]
  const tr = head.translation()
  const normal = new THREE.Vector3(tr.x, tr.y, tr.z).normalize()
  const lateral = new THREE.Vector3().crossVectors(normal, worm.heading).normalize()
  head.setLinvel({ x: lateral.x * 12, y: lateral.y * 12, z: lateral.z * 12 }, true)
  gs.step(DT, true, 0)
  const v = head.linvel()
  const retained = Math.abs(v.x * lateral.x + v.y * lateral.y + v.z * lateral.z)
  gs.free()
  return retained
}

// --- Dunes: hunger drains ~1.5x faster than the Verdant baseline ---------
{
  const TICKS = 120
  const base = idleEnergyDrain('verdant', TICKS)
  const dunes = idleEnergyDrain('dunes', TICKS)
  const ratio = dunes / base
  check(
    'Dunes drains ~1.5x the Verdant baseline',
    ratio > 1.4 && ratio < 1.6,
    `${ratio.toFixed(2)}x (verdant ${base.toFixed(1)}, dunes ${dunes.toFixed(1)})`,
  )
}

// --- Ashlands: meteors strike far sooner than Verdant --------------------
{
  const base = firstMeteorTick('verdant', 460)
  const ash = firstMeteorTick('ashlands', 460)
  check('Verdant first meteor ~tick 400', base >= 380 && base <= 420, `tick ${base}`)
  check('Ashlands first meteor < 250 and sooner than Verdant', ash < 250 && ash < base, `tick ${ash}`)
}

// --- Tundra: low grip means more lateral velocity survives a turn --------
{
  const base = lateralRetained('verdant')
  const tundra = lateralRetained('tundra')
  check(
    'Tundra retains more sideways speed than Verdant (slippery)',
    tundra > base * 1.05,
    `tundra ${tundra.toFixed(2)} vs verdant ${base.toFixed(2)}`,
  )
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
