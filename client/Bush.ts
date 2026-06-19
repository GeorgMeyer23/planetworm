// Ground vegetation: light-green low-poly globs that conceal food and can be
// eaten by worms. Positions are deterministic (generateBushes, shared with
// the server), so the server only broadcasts the ids that have been eaten;
// the client hides those instances and plays a leaf "poof". One InstancedMesh
// keeps ~250 globs to a single draw call.
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { generateBushes, type World } from '../shared/planet'

const UP = new THREE.Vector3(0, 1, 0)

const POOF_DURATION = 0.5 // s
const LEAVES_PER_POOF = 8
const LEAF_GEO = new THREE.TetrahedronGeometry(0.5)
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0)

/** One shared bush blob: 3-4 noised globs merged into a rounded, squashed clump. */
function makeGlobGeometry(): THREE.BufferGeometry {
  let s = 1337
  const rand = () => (s = (s * 16807) % 2147483647) / 2147483647
  const globs: THREE.BufferGeometry[] = []
  for (let i = 0; i < 4; i++) {
    const g = new THREE.IcosahedronGeometry(0.55 + rand() * 0.3, 1)
    const pos = g.getAttribute('position') as THREE.BufferAttribute
    const v = new THREE.Vector3()
    for (let j = 0; j < pos.count; j++) {
      v.fromBufferAttribute(pos, j)
      const n = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + i) * 43758.5453
      v.multiplyScalar(0.85 + (n - Math.floor(n)) * 0.3)
      pos.setXYZ(j, v.x, v.y, v.z)
    }
    g.translate((rand() - 0.5) * 0.8, rand() * 0.4, (rand() - 0.5) * 0.8)
    globs.push(g)
  }
  const merged = mergeGeometries(globs)!
  globs.forEach((g) => g.dispose())
  merged.scale(1, 0.8, 1)
  merged.computeVertexNormals()
  return merged
}

interface Leaf {
  mesh: THREE.Mesh
  velocity: THREE.Vector3
  material: THREE.MeshLambertMaterial
}
interface Poof {
  leaves: Leaf[]
  age: number
}

export class BushField {
  readonly group = new THREE.Group()
  /** Fired when a glob near the local worm head is eaten — drives the rustle SFX. */
  onEaten: (position: THREE.Vector3) => void = () => {}

  private readonly mesh: THREE.InstancedMesh
  private readonly index = new Map<string, number>()
  private readonly matrices: THREE.Matrix4[] = []
  private readonly positions = new Map<string, THREE.Vector3>()
  private hidden = new Set<string>()
  private poofs: Poof[] = []
  private lastTime = 0
  private readonly globShades: THREE.Color[]
  private readonly leafShades: THREE.Color[]

  constructor(parent: THREE.Object3D, world: World) {
    this.globShades = world.def.bushColors.map((c) => new THREE.Color(c))
    this.leafShades = this.globShades.slice(0, 3)
    const placements = generateBushes(world)
    const geo = makeGlobGeometry()
    const mat = new THREE.MeshLambertMaterial({ flatShading: true })
    this.mesh = new THREE.InstancedMesh(geo, mat, placements.length)
    this.mesh.frustumCulled = false

    const m = new THREE.Matrix4()
    const pos = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const spin = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    placements.forEach((b, i) => {
      pos.set(b.x, b.y, b.z)
      const normal = pos.clone().normalize()
      q.setFromUnitVectors(UP, normal)
      // Hash the id for a stable per-glob spin so layouts are deterministic.
      let h = 0
      for (let k = 0; k < b.id.length; k++) h = (h * 31 + b.id.charCodeAt(k)) | 0
      q.multiply(spin.setFromAxisAngle(UP, (Math.abs(h) % 1000) / 1000 * Math.PI * 2))
      scl.setScalar(b.radius)
      m.compose(pos, q, scl)
      this.mesh.setMatrixAt(i, m)
      this.mesh.setColorAt(i, this.globShades[Math.abs(h) % this.globShades.length])
      this.index.set(b.id, i)
      this.matrices.push(m.clone())
      this.positions.set(b.id, pos.clone())
    })
    this.mesh.instanceMatrix.needsUpdate = true
    this.group.add(this.mesh)
    parent.add(this.group)
  }

  /** Tear down (used when switching worlds). */
  dispose(): void {
    this.group.removeFromParent()
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
  }

  /** Reconcile against the server's eaten-id set (hide newly eaten, restore on reset). */
  sync(eatenIds: string[]): void {
    const eaten = new Set(eatenIds)
    let changed = false
    for (const id of eaten) {
      if (this.hidden.has(id)) continue
      const i = this.index.get(id)
      if (i === undefined) continue
      this.mesh.setMatrixAt(i, HIDDEN)
      this.hidden.add(id)
      changed = true
      const p = this.positions.get(id)!
      this.spawnPoof(p, this.matrices[i].getMaxScaleOnAxis())
      this.onEaten(p.clone())
    }
    // Round reset: server cleared the eaten set — restore every glob.
    if (this.hidden.size > 0 && eaten.size === 0) {
      for (const [id, i] of this.index) this.mesh.setMatrixAt(i, this.matrices[i])
      this.hidden.clear()
      changed = true
    }
    if (changed) this.mesh.instanceMatrix.needsUpdate = true
  }

  private spawnPoof(position: THREE.Vector3, scale: number): void {
    const normal = position.clone().normalize()
    const leaves: Leaf[] = []
    for (let i = 0; i < LEAVES_PER_POOF; i++) {
      const material = new THREE.MeshLambertMaterial({
        color: this.leafShades[i % this.leafShades.length],
        flatShading: true,
        transparent: true,
      })
      const mesh = new THREE.Mesh(LEAF_GEO, material)
      mesh.position.copy(position).addScaledVector(normal, scale * 0.5)
      mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3)
      const velocity = new THREE.Vector3()
        .randomDirection()
        .multiplyScalar(0.7)
        .add(normal)
        .normalize()
        .multiplyScalar(3 + Math.random() * 4)
      leaves.push({ mesh, velocity, material })
      this.group.add(mesh)
    }
    this.poofs.push({ leaves, age: 0 })
  }

  animate(time: number): void {
    const dt = Math.min(this.lastTime === 0 ? 0 : time - this.lastTime, 0.1)
    this.lastTime = time
    for (const poof of this.poofs) {
      poof.age += dt
      const p = Math.min(poof.age / POOF_DURATION, 1)
      for (const leaf of poof.leaves) {
        leaf.mesh.position.addScaledVector(leaf.velocity, dt)
        leaf.velocity.multiplyScalar(0.88)
        leaf.mesh.scale.setScalar(Math.max(1 - p, 0.01))
        leaf.material.opacity = 1 - p * p
        leaf.mesh.rotateZ(0.2)
      }
      if (p >= 1) {
        for (const leaf of poof.leaves) {
          this.group.remove(leaf.mesh)
          leaf.material.dispose()
        }
      }
    }
    this.poofs = this.poofs.filter((p) => p.age < POOF_DURATION)
  }
}
