// Food rendering: pulsing low-poly octahedra. Normal food in candy colors;
// golden jackpots glow bright; cyan boost crystals are stretched and spin.
import * as THREE from 'three'
import type { FoodKind, FoodState } from '../shared/protocol'

const FOOD_GEO = new THREE.OctahedronGeometry(1.25)
const FOOD_COLORS = ['#FFD54F', '#FF8A30', '#FF4D9D']
const FOOD_MATS = FOOD_COLORS.map(
  (c) =>
    new THREE.MeshLambertMaterial({
      color: c,
      emissive: new THREE.Color(c).multiplyScalar(0.35),
      flatShading: true,
    }),
)
const GOLD_MAT = new THREE.MeshLambertMaterial({
  color: '#FFC400',
  emissive: new THREE.Color('#FFB300').multiplyScalar(0.7),
  flatShading: true,
})
const BOOST_MAT = new THREE.MeshLambertMaterial({
  color: '#3DD9FF',
  emissive: new THREE.Color('#27B8E8').multiplyScalar(0.6),
  flatShading: true,
})

function hashId(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return Math.abs(h)
}

interface Shard {
  mesh: THREE.Mesh
  velocity: THREE.Vector3
  material: THREE.MeshBasicMaterial
  size: number
}

interface Burst {
  shards: Shard[]
  age: number
}

const SHARD_GEO = new THREE.TetrahedronGeometry(0.45)
const BURST_LIFE = 0.6 // seconds
const SHARDS_PER_BURST = 12

const APPEAR_DURATION = 0.45
const DESPAWN_DURATION = 0.4

/** Overshooting ease for the spawn pop. */
function easeOutBack(x: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2
}

interface Despawn {
  mesh: THREE.Mesh
  age: number
}

export class FoodField {
  readonly group = new THREE.Group()
  /**
   * Fired when an active food item vanishes from server state. Return true if
   * it was eaten (a crunch burst replaces it); false plays the quiet
   * shrink-out despawn animation instead.
   */
  onEaten: (position: THREE.Vector3, color: THREE.Color, kind: FoodKind) => boolean = () =>
    false

  private meshes = new Map<string, THREE.Mesh>()
  private bursts: Burst[] = []
  private despawning: Despawn[] = []
  private time = 0
  private lastTime = 0

  constructor(parent: THREE.Object3D) {
    parent.add(this.group)
  }

  sync(food: FoodState[]): void {
    const seen = new Set<string>()
    for (const item of food) {
      seen.add(item.id)
      let mesh = this.meshes.get(item.id)
      // A relocated item can change kind; rebuild its mesh when that happens.
      if (mesh && mesh.userData.kind !== item.kind) {
        this.group.remove(mesh)
        this.meshes.delete(item.id)
        mesh = undefined
      }
      if (!mesh) {
        const h = hashId(item.id)
        const mat =
          item.kind === 'gold'
            ? GOLD_MAT
            : item.kind === 'boost'
              ? BOOST_MAT
              : FOOD_MATS[h % FOOD_MATS.length]
        mesh = new THREE.Mesh(FOOD_GEO, mat)
        mesh.userData.phase = (h % 100) / 100 * Math.PI * 2
        mesh.userData.bornAt = this.time
        mesh.userData.kind = item.kind
        mesh.scale.setScalar(0.01) // pops in via the appear animation
        this.meshes.set(item.id, mesh)
        this.group.add(mesh)
      }
      mesh.position.set(item.x, item.y, item.z)
      // Stand the octahedron up along the surface normal.
      mesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        mesh.position.clone().normalize(),
      )
    }
    for (const [id, mesh] of this.meshes) {
      if (!seen.has(id)) {
        this.meshes.delete(id)
        const mat = mesh.material as THREE.MeshLambertMaterial
        const eaten = this.onEaten(
          mesh.position.clone(),
          mat.color.clone(),
          (mesh.userData.kind as FoodKind) ?? 'normal',
        )
        if (eaten) {
          this.group.remove(mesh) // the crunch burst takes over visually
        } else {
          this.despawning.push({ mesh, age: 0 }) // expired: quiet shrink-out
        }
      }
    }
  }

  /**
   * Shard burst: food crunch by default; meteor impacts pass a higher count
   * and scale for a bigger, faster explosion.
   */
  spawnBurst(position: THREE.Vector3, color: THREE.Color, count = SHARDS_PER_BURST, scale = 1): void {
    const normal = position.clone().normalize()
    const shards: Shard[] = []
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshBasicMaterial({ color, transparent: true })
      const mesh = new THREE.Mesh(SHARD_GEO, material)
      mesh.position.copy(position)
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3)
      const velocity = new THREE.Vector3()
        .randomDirection()
        .multiplyScalar(0.8)
        .add(normal) // biased away from the ground
        .normalize()
        .multiplyScalar((7 + Math.random() * 6) * scale)
      const size = scale * (0.7 + Math.random() * 0.6)
      mesh.scale.setScalar(size)
      shards.push({ mesh, velocity, material, size })
      this.group.add(mesh)
    }
    this.bursts.push({ shards, age: 0 })
  }

  animate(time: number): void {
    const dt = Math.min(this.lastTime === 0 ? 0 : time - this.lastTime, 0.1)
    this.lastTime = time
    this.time = time

    for (const mesh of this.meshes.values()) {
      const phase = mesh.userData.phase as number
      const age = time - (mesh.userData.bornAt as number)
      const appear = age < APPEAR_DURATION ? easeOutBack(Math.max(age, 0) / APPEAR_DURATION) : 1
      const kind = mesh.userData.kind as FoodKind
      if (kind === 'gold') {
        // Bigger and urgently pulsing — it won't be around long.
        const s = (1.25 + 0.3 * Math.sin(time * 7 + phase)) * appear
        mesh.scale.setScalar(s)
        mesh.rotateY(0.04)
      } else if (kind === 'boost') {
        // Stretched cyan crystal spinning fast.
        const s = (1 + 0.18 * Math.sin(time * 5 + phase)) * appear
        mesh.scale.set(s * 0.75, s * 1.6, s * 0.75)
        mesh.rotateY(0.09)
      } else {
        mesh.scale.setScalar((1 + 0.22 * Math.sin(time * 4 + phase)) * appear)
        mesh.rotateY(0.02)
      }
    }

    // Expired food shrinks away, lifting and spinning slightly.
    for (const d of this.despawning) {
      d.age += dt
      const p = Math.min(d.age / DESPAWN_DURATION, 1)
      d.mesh.scale.setScalar(Math.max((1 - p) ** 1.4, 0.01))
      d.mesh.position.addScaledVector(d.mesh.position.clone().normalize(), dt * 1.2)
      d.mesh.rotateY(0.12)
      if (p >= 1) this.group.remove(d.mesh)
    }
    this.despawning = this.despawning.filter((d) => d.age < DESPAWN_DURATION)

    for (const burst of this.bursts) {
      burst.age += dt
      const p = Math.min(burst.age / BURST_LIFE, 1)
      for (const shard of burst.shards) {
        shard.mesh.position.addScaledVector(shard.velocity, dt)
        shard.velocity.multiplyScalar(0.9)
        shard.mesh.scale.setScalar(Math.max(shard.size * (1 - p), 0.01))
        shard.material.opacity = 1 - p * p
        shard.mesh.rotateZ(0.15)
      }
      if (p >= 1) {
        for (const shard of burst.shards) {
          this.group.remove(shard.mesh)
          shard.material.dispose()
        }
      }
    }
    this.bursts = this.bursts.filter((b) => b.age < BURST_LIFE)
  }
}
