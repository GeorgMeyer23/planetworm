// Verifies the per-slot collision-group math: cross-slot segments collide,
// same-slot (own body) segments pass through, everything hits the planet bit.
// Run: npx tsx scripts/collision-check.ts
import RAPIER from '@dimforge/rapier3d-compat'

await RAPIER.init()

const WORM_GROUP_BITS = 0x001e
function wormCollisionGroups(slot: number): number {
  const membership = 0x0002 << slot
  const filter = 0x0001 | (WORM_GROUP_BITS & ~membership)
  return (membership << 16) | filter
}

function dropTest(groupsA: number, groupsB: number): number {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  // Ball A fixed at origin, ball B dropped from straight above.
  const a = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, 0, 0))
  world.createCollider(RAPIER.ColliderDesc.ball(1).setCollisionGroups(groupsA), a)
  const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 3, 0))
  world.createCollider(RAPIER.ColliderDesc.ball(1).setCollisionGroups(groupsB), b)
  for (let i = 0; i < 200; i++) world.step()
  const y = b.translation().y
  world.free()
  return y // rests near 2 if collided, falls far below if ghosted through
}

let failures = 0
function check(label: string, ok: boolean, detail: string): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label} — ${detail}`)
  if (!ok) failures++
}

const cross = dropTest(wormCollisionGroups(0), wormCollisionGroups(1))
check('different slots collide', cross > 1.5, `rest y=${cross.toFixed(2)}`)

const self = dropTest(wormCollisionGroups(2), wormCollisionGroups(2))
check('same slot passes through', self < -10, `y after fall=${self.toFixed(2)}`)

const planet = dropTest(0x0001_ffff, wormCollisionGroups(3))
check('worm collides with planet group', planet > 1.5, `rest y=${planet.toFixed(2)}`)

console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
