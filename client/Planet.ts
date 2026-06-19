// Procedural planet visuals: vertex-colored low-poly terrain (grass + soil +
// water) plus instanced boulders. Ground vegetation (the eatable light-green
// globs) is server-synced and lives in client/Bush.ts. Geometry comes from
// the shared generator so it matches the server's collision mesh exactly.
import * as THREE from 'three'
import alea from 'alea'
import {
  generatePlanetData,
  generateRocks,
  SEA_LEVEL,
  STONE_LEVEL,
  type World,
} from '../shared/planet'
import terrainSource from './shaders/terrain.glsl?raw'

// Fire palette for meteor-burned ground: deep red through orange, flickering
// toward yellow.
const COLOR_FIRE_LOW = new THREE.Color('#C2330A')
const COLOR_FIRE_HIGH = new THREE.Color('#FF8C1A')
const COLOR_FIRE_FLICKER = new THREE.Color('#FFD54F')

export interface BurnZone {
  x: number
  y: number
  z: number
  radius: number
}

interface BurningFace {
  face: number
  base: THREE.Color
  phase: number
  speed: number
}

/**
 * Burning-ground painter: terrain faces inside meteor burn zones turn into
 * flickering fire colors and are restored from a pristine copy when zones
 * expire. Terrain-conforming by construction — it's the terrain itself.
 */
export class Scorch {
  private readonly colorAttr: THREE.BufferAttribute
  private readonly pristine: Float32Array
  private readonly centroids: Float32Array // xyz per face
  private readonly faceCount: number
  private burning: BurningFace[] = []
  private lastKey = ''

  constructor(geometry: THREE.BufferGeometry) {
    this.colorAttr = geometry.getAttribute('color') as THREE.BufferAttribute
    this.pristine = new Float32Array(this.colorAttr.array as Float32Array)
    const pos = geometry.getAttribute('position') as THREE.BufferAttribute
    this.faceCount = pos.count / 3
    this.centroids = new Float32Array(this.faceCount * 3)
    for (let f = 0; f < this.faceCount; f++) {
      const i = f * 3
      this.centroids[f * 3] = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3
      this.centroids[f * 3 + 1] = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3
      this.centroids[f * 3 + 2] = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3
    }
  }

  apply(zones: BurnZone[]): void {
    // Zones are static between changes; skip repainting identical sets.
    const key = zones.map((z) => z.radius + ':' + z.x + ',' + z.y + ',' + z.z).join('|')
    if (key === this.lastKey) return
    this.lastKey = key

    const colors = this.colorAttr.array as Float32Array
    colors.set(this.pristine)
    this.burning = []
    for (let f = 0; f < this.faceCount; f++) {
      const cx = this.centroids[f * 3]
      const cy = this.centroids[f * 3 + 1]
      const cz = this.centroids[f * 3 + 2]
      for (const zone of zones) {
        const dx = zone.x - cx
        const dy = zone.y - cy
        const dz = zone.z - cz
        if (dx * dx + dy * dy + dz * dz < zone.radius * zone.radius) {
          // Deterministic per-face fire tone; animate() does the flickering.
          const h = Math.abs(Math.sin(f * 12.9898) * 43758.5453) % 1
          this.burning.push({
            face: f,
            base: COLOR_FIRE_LOW.clone().lerp(COLOR_FIRE_HIGH, h),
            phase: h * Math.PI * 2,
            speed: 5 + h * 6,
          })
          break
        }
      }
    }
    this.colorAttr.needsUpdate = true
  }

  /** Per-frame fire flicker on all burning faces. */
  animate(time: number): void {
    if (this.burning.length === 0) return
    const colors = this.colorAttr.array as Float32Array
    for (const b of this.burning) {
      const flicker =
        0.5 + 0.5 * Math.sin(time * b.speed + b.phase) * Math.sin(time * 2.3 + b.phase * 3)
      _fire.copy(b.base).lerp(COLOR_FIRE_FLICKER, flicker * 0.55)
      for (let v = 0; v < 3; v++) {
        colors[(b.face * 3 + v) * 3] = _fire.r
        colors[(b.face * 3 + v) * 3 + 1] = _fire.g
        colors[(b.face * 3 + v) * 3 + 2] = _fire.b
      }
    }
    this.colorAttr.needsUpdate = true
  }
}

const _fire = new THREE.Color()

export interface PlanetView {
  group: THREE.Group
  scorch: Scorch
}

export function createPlanet(world: World): PlanetView {
  const group = new THREE.Group()
  const data = generatePlanetData(world)
  const rng = alea(`${world.def.seed}-decor`)
  const colWater = new THREE.Color(world.def.colors.water)
  const colLow = new THREE.Color(world.def.colors.low)
  const colMid = new THREE.Color(world.def.colors.mid)
  const colHigh = new THREE.Color(world.def.colors.high)

  // --- terrain mesh ---
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3))

  const colors = new Float32Array(data.vertexCount * 3)
  const faceColor = new THREE.Color()

  for (let f = 0; f < data.vertexCount; f += 3) {
    const h = (data.heights[f] + data.heights[f + 1] + data.heights[f + 2]) / 3

    if (h < SEA_LEVEL) {
      faceColor.copy(colWater)
    } else if (h < STONE_LEVEL) {
      const t = (h - SEA_LEVEL) / (STONE_LEVEL - SEA_LEVEL)
      faceColor.copy(colLow).lerp(colMid, t)
    } else {
      faceColor.copy(colHigh)
    }
    // Tiny per-face brightness jitter sells the low-poly look.
    faceColor.multiplyScalar(0.94 + rng() * 0.11)

    for (let v = 0; v < 3; v++) {
      colors[(f + v) * 3] = faceColor.r
      colors[(f + v) * 3 + 1] = faceColor.g
      colors[(f + v) * 3 + 2] = faceColor.b
    }
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))

  const [vertexShader, fragmentShader] = terrainSource.split('// __FRAGMENT__')
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    vertexColors: true,
    uniforms: {
      // Warm key light + cool blue rim, matching the scene lights in main.ts.
      lightDir: { value: new THREE.Vector3(1, 0.8, 0.6).normalize() },
      lightColor: { value: new THREE.Color(1.2, 1.09, 0.92) },
      rimDir: { value: new THREE.Vector3(-0.9, -0.3, -0.9).normalize() },
      rimColor: { value: new THREE.Color(0.24, 0.38, 0.68) },
      ambientColor: { value: new THREE.Color(0.38, 0.42, 0.5) },
    },
  })
  group.add(new THREE.Mesh(geometry, material))

  const boulders = createBoulders(world, rng)
  if (boulders) group.add(boulders)
  return { group, scorch: new Scorch(geometry) }
}

/** Visuals for the shared boulder placements (the server colliders). */
function createBoulders(world: World, rng: () => number): THREE.InstancedMesh | null {
  const rocks = generateRocks(world)
  if (rocks.length === 0) return null
  // Lumpy unit sphere; jitter is keyed off vertex position so duplicated
  // face vertices stay welded.
  const geo = new THREE.IcosahedronGeometry(1, 1)
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    const n = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719) * 43758.5453
    // Lumps stay at or below 1.0x so the whole visual fits inside the
    // (6% larger) server collider — contact happens before the surface.
    v.multiplyScalar(0.84 + (n - Math.floor(n)) * 0.16)
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()

  const mat = new THREE.MeshLambertMaterial({ flatShading: true })
  const boulders = new THREE.InstancedMesh(geo, mat, rocks.length)
  const shades = (world.def.rockColors ?? ['#8F8A82', '#7D7A70', '#9A948A', '#6E6A60']).map(
    (c) => new THREE.Color(c),
  )
  const m = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const q = new THREE.Quaternion()
  const s = new THREE.Vector3()

  rocks.forEach((rock, i) => {
    p.set(rock.x, rock.y, rock.z)
    q.setFromAxisAngle(p.clone().normalize(), rng() * Math.PI * 2)
    // Uniform scale ≈ collider radius (lumps stay within ~±12%).
    s.setScalar(rock.radius)
    boulders.setMatrixAt(i, m.compose(p, q, s))
    boulders.setColorAt(i, shades[Math.floor(rng() * shades.length)])
  })
  return boulders
}

