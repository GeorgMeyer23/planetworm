// Unit-level checks for the difficulty mechanics, driving GameState directly:
// hungry growth, hazardous rivers, lethal body contact, grass-safe spawns.
// Run: npx tsx scripts/difficulty-check.ts
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { GameState } from '../server/GameState'
import {
  makeWorld,
  spawnDirs,
  surfacePoint,
  SEA_LEVEL,
} from '../shared/planet'
import type { DeathCause } from '../shared/protocol'

await RAPIER.init()

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

const world = makeWorld('verdant')
const DT = 0.05

// --- spawn safety -----------------------------------------------------

const dirs = spawnDirs(world)
const spawnHeights = dirs.map((d) => world.height(d.x, d.y, d.z))
check(
  'all 4 spawn dirs land on grass',
  spawnHeights.every((h) => h >= SEA_LEVEL + 0.25),
  spawnHeights.map((h) => h.toFixed(2)).join(', '),
)

// --- terrain helpers -----------------------------------------------------

/**
 * Deterministic spherical scan for a direction whose surrounding patch
 * (8-point ring at `clearance` units) is entirely water or entirely deep
 * grass — so a worm head parked there can't flicker across the boundary.
 */
function findDeepDir(wantWater: boolean, clearance = 4, scanOffset = 0): THREE.Vector3 {
  const d = new THREE.Vector3()
  const probe = new THREE.Vector3()
  const t1 = new THREE.Vector3()
  const t2 = new THREE.Vector3()
  const matches = (v: THREE.Vector3) => {
    const h = world.height(v.x, v.y, v.z)
    return wantWater ? h < SEA_LEVEL : h >= SEA_LEVEL + 0.25
  }
  for (let j = 0; j < 50000; j++) {
    const i = j + scanOffset
    const a = i * 0.61803 * Math.PI * 2
    const y = 1 - 2 * ((i * 0.7548) % 1)
    const r = Math.sqrt(1 - y * y)
    d.set(Math.cos(a) * r, y, Math.sin(a) * r)
    if (!matches(d)) continue
    const ref = Math.abs(d.y) < 0.9 ? probe.set(0, 1, 0) : probe.set(1, 0, 0)
    t1.crossVectors(d, ref).normalize()
    t2.crossVectors(d, t1)
    const reach = clearance / 50 // angle on the unit sphere (radius 50)
    let ok = true
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2
      probe
        .copy(d)
        .addScaledVector(t1, Math.cos(ang) * reach)
        .addScaledVector(t2, Math.sin(ang) * reach)
        .normalize()
      if (!matches(probe)) {
        ok = false
        break
      }
    }
    if (ok) return d.clone()
  }
  throw new Error(`no deep ${wantWater ? 'water' : 'grass'} found`)
}

/** Park a worm as a loose stack over a surface point; the head stays put. */
function teleportWorm(g: GameState, id: string, dir: THREE.Vector3): void {
  const worm = g.worms.get(id)!
  const p = surfacePoint(world, dir)
  const n = dir.clone().normalize()
  worm.bodies.forEach((body, i) => {
    body.setTranslation(
      { x: p.x + n.x * (2 + i * 0.3), y: p.y + n.y * (2 + i * 0.3), z: p.z + n.z * (2 + i * 0.3) },
      true,
    )
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  })
}

const deepGrass = findDeepDir(false)
const deepGrass2 = findDeepDir(false, 4, 20000)
const deepWater = findDeepDir(true)

// --- hungry growth ------------------------------------------------------

{
  const g = new GameState()
  g.food.clear() // nobody eats during the measurement
  g.addWorm('small', 0, 'Small')
  g.addWorm('big', 1, 'Big')
  g.worms.get('big')!.pendingGrowth = 6
  let tick = 0
  g.step(DT, true, ++tick) // applies queued growth
  // Park both heads on deep grass so river banks can't skew the control.
  teleportWorm(g, 'small', deepGrass)
  teleportWorm(g, 'big', deepGrass2)
  const e0small = g.worms.get('small')!.energy
  const e0big = g.worms.get('big')!.energy
  for (let i = 0; i < 80; i++) g.step(DT, true, ++tick) // 4s of round time
  const small = g.worms.get('small')!
  const big = g.worms.get('big')!
  const smallLoss = e0small - small.energy
  const bigLoss = e0big - big.energy
  check(
    'longer worm drains faster (8 vs 14 segments)',
    Math.abs(smallLoss - 6) < 1 && Math.abs(bigLoss - 8.4) < 1.2,
    `8 segs -${smallLoss.toFixed(1)} (≈6), 14 segs -${bigLoss.toFixed(1)} (≈8.4) over 4s`,
  )
  check('14-seg worm grew as queued', big.bodies.length === 14, `${big.bodies.length} bodies`)
  g.free()
}

// --- hazardous rivers --------------------------------------------------

{
  const g = new GameState()
  g.food.clear()
  g.addWorm('wet', 0, 'Wet')
  g.addWorm('dry', 1, 'Dry')
  teleportWorm(g, 'wet', deepWater)
  teleportWorm(g, 'dry', deepGrass)
  let tick = 0
  for (let i = 0; i < 40; i++) g.step(DT, true, ++tick) // 2s settled + draining
  const wet = g.worms.get('wet')!
  const dry = g.worms.get('dry')!
  const wetLoss = 100 - wet.energy
  const dryLoss = 100 - dry.energy
  check(
    'water multiplies energy drain ~2.5x',
    wetLoss > dryLoss * 2.1 && wetLoss < dryLoss * 2.9,
    `wet -${wetLoss.toFixed(1)} vs dry -${dryLoss.toFixed(1)} over 2s`,
  )

  // Full thrust on both worms; accumulate per-tick displacement classified
  // by each worm's actual inWater state (the wet worm may cross back onto
  // land mid-run), skipping the acceleration phase. Cruise speed in water
  // must clearly trail cruise speed on grass.
  const headPos = (id: string) => {
    const p = g.worms.get(id)!.bodies[0].translation()
    return new THREE.Vector3(p.x, p.y, p.z)
  }
  g.setInput('wet', 0, 1)
  g.setInput('dry', 0, 1)
  let prevWet = headPos('wet')
  let prevDry = headPos('dry')
  let waterDist = 0
  let waterTicks = 0
  let grassDist = 0
  let grassTicks = 0
  for (let i = 0; i < 60; i++) {
    g.step(DT, true, ++tick)
    const nowWet = headPos('wet')
    const nowDry = headPos('dry')
    if (i >= 16) {
      // past the spin-up
      if (wet.inWater) {
        waterDist += nowWet.distanceTo(prevWet)
        waterTicks++
      }
      if (!dry.inWater) {
        grassDist += nowDry.distanceTo(prevDry)
        grassTicks++
      }
    }
    prevWet = nowWet
    prevDry = nowDry
  }
  const waterSpeed = waterTicks > 0 ? waterDist / (waterTicks * DT) : 0
  const grassSpeed = grassTicks > 0 ? grassDist / (grassTicks * DT) : 0
  check(
    'water slows movement',
    waterTicks >= 6 && grassTicks >= 10 && waterSpeed < grassSpeed * 0.8,
    `water ${waterSpeed.toFixed(1)} u/s (${waterTicks}t) vs grass ${grassSpeed.toFixed(1)} u/s (${grassTicks}t)`,
  )
  g.free()
}

// --- lethal body contact -------------------------------------------------

/**
 * Stage both worms on flat water (no tangential gravity, so the scenario is
 * terrain-independent): the wall worm laid out in a line, the rammer's head
 * parked 3.0 units beside its mid-segment, then given a velocity either
 * straight at the wall or parallel to it.
 */
function ramScenario(speed: number, lateral: boolean): { died: boolean; cause: DeathCause | '' } {
  const g = new GameState()
  g.food.clear()
  let diedCause: DeathCause | '' = ''
  let diedId = ''
  g.onDied = (id, cause) => {
    diedId = id
    diedCause = cause
  }
  g.addWorm('rammer', 0, 'Rammer')
  g.addWorm('wall', 1, 'Wall')

  const n = deepWater.clone().normalize()
  const ref = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
  const t1 = new THREE.Vector3().crossVectors(n, ref).normalize()
  const t2 = new THREE.Vector3().crossVectors(n, t1)
  const center = surfacePoint(world, deepWater)

  const wall = g.worms.get('wall')!
  wall.bodies.forEach((body, i) => {
    const p = center.clone().addScaledVector(t2, (i - 4) * 3.2).addScaledVector(n, 1.6)
    body.setTranslation({ x: p.x, y: p.y, z: p.z }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  })
  const rammer = g.worms.get('rammer')!
  rammer.bodies.forEach((body, i) => {
    const p = center.clone().addScaledVector(t1, 3.0 + i * 3.2).addScaledVector(n, 1.6)
    body.setTranslation({ x: p.x, y: p.y, z: p.z }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  })

  const vel = (lateral ? t2.clone() : t1.clone().negate()).multiplyScalar(speed)
  rammer.bodies[0].setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true)
  let tick = 0
  for (let i = 0; i < 8; i++) g.step(DT, true, ++tick)
  const result = { died: diedId === 'rammer' && !rammer.alive, cause: diedCause }
  g.free()
  return result
}

{
  const ram = ramScenario(6, false)
  check('head-ramming a body is fatal', ram.died && ram.cause === 'crashed', `cause: ${ram.cause || 'none'}`)
  // Sliding along the wall at 3 u/s: within ram distance of the nearest
  // segment its approach component stays well under the 1.5 threshold.
  const graze = ramScenario(3, true)
  check('parallel grazing is safe', !graze.died, graze.died ? `unexpectedly died: ${graze.cause}` : 'survived')
}

// --- meteor burn zones -----------------------------------------------------

{
  const g = new GameState()
  g.food.clear()
  g.addWorm('burned', 0, 'Burned')
  g.addWorm('dry', 1, 'Dry')
  teleportWorm(g, 'burned', deepGrass)
  teleportWorm(g, 'dry', deepGrass2)
  const burnCenter = surfacePoint(world, deepGrass)
  const zone = g.spawnBurn(burnCenter, 8)
  let tick = 0
  for (let i = 0; i < 40; i++) g.step(DT, true, ++tick) // 2s
  const burned = g.worms.get('burned')!
  const dry = g.worms.get('dry')!
  const burnedLoss = 100 - burned.energy
  const dryLoss = 100 - dry.energy
  check(
    'burned ground drains ~4x (beats water)',
    burnedLoss > dryLoss * 3.5 && burnedLoss < dryLoss * 4.5,
    `burned -${burnedLoss.toFixed(1)} vs dry -${dryLoss.toFixed(1)} over 2s`,
  )

  // Step past the zone's expiry: scorch heals, drain returns to base.
  zone.expiresAtTick = 41
  g.step(DT, true, ++tick)
  check('burn zone expires', g.burns.size === 0, `${g.burns.size} zones left`)
  const e0 = burned.energy
  for (let i = 0; i < 40; i++) g.step(DT, true, ++tick)
  const postLoss = e0 - burned.energy
  check('drain back to base after expiry', Math.abs(postLoss - 3) < 0.8, `-${postLoss.toFixed(1)} over 2s (≈3)`)
  g.free()
}

// --- food variants, combos, corpse drops -----------------------------------

{
  const g = new GameState()
  g.food.clear()
  g.addWorm('eater', 0, 'Eater')
  g.addWorm('victim', 1, 'Victim')
  teleportWorm(g, 'eater', deepGrass)
  const eater = g.worms.get('eater')!
  let tick = 0
  g.step(DT, true, ++tick) // settle one tick

  const headPos = () => {
    const p = eater.bodies[0].translation()
    return new THREE.Vector3(p.x, p.y, p.z)
  }
  const craftFood = (kind: 'normal' | 'gold' | 'boost') => {
    const id = `test-${kind}-${tick}`
    g.food.set(id, {
      id,
      pos: headPos(),
      kind,
      active: true,
      respawnAtTick: 0,
      expiresAtTick: 999999,
    })
  }

  // Gold: +50 energy and +2 queued segments (first bite, no combo bonus).
  eater.energy = 20
  craftFood('gold')
  g.step(DT, true, ++tick)
  check(
    'gold food gives +50 energy and +2 segments',
    Math.abs(eater.energy - 70) < 1 && eater.bodies.length + eater.pendingGrowth === 10,
    `energy ${eater.energy.toFixed(1)}, segments+queued ${eater.bodies.length + eater.pendingGrowth}`,
  )

  // Combo: second bite inside the 4s window carries a +5 bonus.
  eater.energy = 20
  craftFood('normal')
  g.step(DT, true, ++tick)
  check(
    'combo bite adds +5 bonus',
    Math.abs(eater.energy - (20 + 25 + 5)) < 1,
    `energy ${eater.energy.toFixed(1)} (≈50)`,
  )

  // Boost: no growth, speed flag set and reported.
  const queuedBefore = eater.bodies.length + eater.pendingGrowth
  craftFood('boost')
  g.step(DT, true, ++tick)
  const reported = g.buildWormStates().find((w) => w.id === 'eater')!
  check(
    'boost food sets the boost without growth',
    reported.boosted && eater.bodies.length + eater.pendingGrowth === queuedBefore,
    `boosted=${reported.boosted}, growth ${eater.bodies.length + eater.pendingGrowth - queuedBefore}`,
  )

  // Corpse drops: a dying worm leaves one food per 2 segments.
  const foodBefore = g.food.size
  const victimSegments = g.worms.get('victim')!.bodies.length
  g.killWorm('victim', true)
  const dropped = g.food.size - foodBefore
  check(
    'corpse drops food along the body',
    dropped === Math.ceil(victimSegments / 2),
    `${dropped} drops from ${victimSegments} segments`,
  )
  g.free()
}

// --- meteor scheduling -----------------------------------------------------

{
  const g = new GameState()
  g.food.clear()
  g.addWorm('watcher', 0, 'Watcher')
  let meteorAt: THREE.Vector3 | null = null
  g.onMeteor = (x, y, z) => (meteorAt = new THREE.Vector3(x, y, z))
  let tick = 0
  // First strike is scheduled ~20s in, +3s warning: run 30s of round time.
  for (let i = 0; i < 600 && g.burns.size === 0; i++) g.step(DT, true, ++tick)
  check('meteor strike fires during a round', meteorAt !== null && g.burns.size === 1)
  if (meteorAt !== null) {
    const at = meteorAt as THREE.Vector3
    const dir = at.clone().normalize()
    const h = world.height(dir.x, dir.y, dir.z)
    check('impact lands on land, not water', h >= SEA_LEVEL, `terrain h=${h.toFixed(2)}`)
  }
  g.free()
}

// --- eatable globs (light-green grass + bushes, unified) -------------------

{
  const g = new GameState()
  g.food.clear()
  check('globs populate lushly on construction', g.bushes.size > 100, `${g.bushes.size} globs`)
  const allOnGrass = [...g.bushes.values()].every((b) => {
    const dir = b.pos.clone().normalize()
    return world.height(dir.x, dir.y, dir.z) >= SEA_LEVEL
  })
  check('every glob sits on grass', allOnGrass)

  g.addWorm('muncher', 0, 'Muncher')
  const worm = g.worms.get('muncher')!
  const glob = [...g.bushes.values()][0]
  // Park the whole worm on the glob so the head sits at its center.
  worm.bodies.forEach((body, i) => {
    const n = glob.pos.clone().normalize()
    body.setTranslation(
      { x: glob.pos.x + n.x * (i * 0.2), y: glob.pos.y + n.y * (i * 0.2), z: glob.pos.z + n.z * (i * 0.2) },
      true,
    )
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  })
  const energyBefore = worm.energy
  const segsBefore = worm.bodies.length + worm.pendingGrowth
  let tick = 0
  g.step(DT, true, ++tick)
  check('worm eats the glob it sits on', !g.bushes.has(glob.id))
  check('eaten glob id is broadcast', g.buildEatenBushes().includes(glob.id))
  check(
    'eating a glob gives no energy and no growth',
    Math.abs(worm.energy - energyBefore) < 0.2 && worm.bodies.length + worm.pendingGrowth === segsBefore,
    `Δenergy ${(worm.energy - energyBefore).toFixed(2)}, Δsegs ${worm.bodies.length + worm.pendingGrowth - segsBefore}`,
  )
  g.free()
}

{
  // A fresh round starts with a full glob set and an empty eaten list.
  const g = new GameState()
  check(
    'new round repopulates globs',
    g.bushes.size > 100 && g.buildEatenBushes().length === 0,
    `${g.bushes.size} globs, ${g.buildEatenBushes().length} eaten`,
  )
  g.free()
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
