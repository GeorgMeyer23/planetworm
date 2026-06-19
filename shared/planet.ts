// Deterministic procedural planet, shared by client (visuals) and server
// (trimesh collider + food raycasts). Both sides generate from the same seed
// so the physics surface matches what the player sees.
import * as THREE from 'three'
import { createNoise3D, type NoiseFunction3D } from 'simplex-noise'
import alea from 'alea'

export const PLANET_RADIUS = 50
export const PLANET_SEED = 'planetworm-001'

// Biome height thresholds (displacement above base radius)
export const SEA_LEVEL = 0.5
export const STONE_LEVEL = 2.0
export const SNOW_LEVEL = 3.5

export type Biome = 'wasser' | 'erde' | 'stein' | 'schnee'

export interface PlanetData {
  /** Non-indexed triangle soup (3 verts per face), displaced. */
  positions: Float32Array
  /** Sequential indices (0..n-1) for trimesh consumption. */
  indices: Uint32Array
  /** Displacement above base radius, per vertex. */
  heights: Float32Array
  vertexCount: number
}

export function biomeForHeight(h: number): Biome {
  if (h < SEA_LEVEL) return 'wasser'
  if (h < STONE_LEVEL) return 'erde'
  if (h < SNOW_LEVEL) return 'stein'
  return 'schnee'
}

function makeNoise(seed: string): NoiseFunction3D {
  return createNoise3D(alea(seed))
}

// --- worlds ----------------------------------------------------------------

export type WorldKind = 'grass' | 'desert' | 'meadow'
export interface WorldColors {
  water: string
  low: string // land at sea level
  mid: string // land near the stone threshold
  high: string // above the stone threshold
}
/**
 * Signature gameplay modifier for a world — data-only knobs the server applies
 * to existing mechanics so each world plays differently. Omitted = baseline.
 */
export interface WorldMods {
  /** Passive + hazard energy drain multiplier (>1 = harsher hunger). */
  drainMult?: number
  /** Meteor interval multiplier (<1 = strikes more often, sooner). */
  meteorMult?: number
  /** Lateral grip multiplier (<1 = slippery, more drift). */
  gripMult?: number
  /** Sky hazard kind: meteors scorch the ground, birds dive and strike one
   * tile for instant energy damage. Omitted = 'meteor' (baseline). */
  hazard?: 'meteor' | 'bird'
}
export interface WorldDef {
  id: string
  name: string
  kind: WorldKind
  seed: string
  rockCount: number
  bushCount: number
  colors: WorldColors
  bushColors: string[]
  /** Boulder palette (defaults to grey-brown when omitted). */
  rockColors?: string[]
  /** Menu/UI highlight color (focus rings, primary buttons) for this world. */
  accent: string
  /** Short menu tagline describing this world's gameplay twist. */
  blurb: string
  /** Vertical relief multiplier for land above sea level (<1 = flatter; the
   * water line and biome boundaries are unchanged). Defaults to 1. */
  heightScale?: number
  /** Signature gameplay modifier (omitted on the balanced baseline world). */
  mods?: WorldMods
}

export const WORLDS: WorldDef[] = [
  {
    id: 'verdant',
    name: 'Verdant',
    kind: 'grass',
    seed: PLANET_SEED,
    rockCount: 32,
    bushCount: 250,
    colors: { water: '#29C4E0', low: '#4FA12C', mid: '#37761D', high: '#71543C' },
    bushColors: ['#7BD64A', '#8FE05C', '#6BBF3A', '#A6E86E'],
    accent: '#44FF88',
    blurb: 'Lush & balanced',
    heightScale: 0.45, // strongly flattened relief
  },
  {
    id: 'dunes',
    name: 'Dunes',
    kind: 'desert',
    seed: 'planetworm-dunes',
    rockCount: 0,
    bushCount: 250,
    colors: { water: '#2BB0D8', low: '#E3C27A', mid: '#C99A4E', high: '#A9762F' },
    bushColors: ['#B9A85E', '#A8924E', '#C8B56A', '#94823C'],
    accent: '#FFC24B',
    blurb: 'Scorching — hunger drains faster',
    mods: { drainMult: 1.5 },
  },
  {
    id: 'ashlands',
    name: 'Ashlands',
    kind: 'grass', // reuses the river shape — channels read as lava
    seed: 'planetworm-ash',
    rockCount: 32,
    bushCount: 0, // bare ash — no bush globs
    colors: { water: '#FF5A1E', low: '#3A2E2A', mid: '#241B19', high: '#4C3A34' },
    bushColors: ['#8A3A2A', '#A0482E', '#6E2E22', '#B5573A'],
    rockColors: ['#3A302C', '#4A3A30', '#2E2622', '#574036'],
    accent: '#FF6A2A',
    blurb: 'Eruptions — frequent meteor strikes',
    heightScale: 0.55, // flatter ash fields
    mods: { meteorMult: 0.45 },
  },
  {
    id: 'tundra',
    name: 'Tundra',
    kind: 'grass',
    seed: 'planetworm-ice',
    rockCount: 32,
    bushCount: 250,
    colors: { water: '#A9E0F0', low: '#EAF1F6', mid: '#C9D6DE', high: '#7E8896' },
    bushColors: ['#4F7A5E', '#5E8C6C', '#3E6A4E', '#6E9C7C'],
    rockColors: ['#BFE8F2', '#8FCDE6', '#DDF3FA', '#6FB3D4'],
    accent: '#7FD4FF',
    blurb: 'Black ice — slippery handling',
    heightScale: 0.55, // flatter ice plains
    mods: { gripMult: 0.18 },
  },
  {
    id: 'meadow',
    name: 'Meadow',
    kind: 'meadow',
    seed: 'planetworm-meadow',
    rockCount: 0, // no rocks — diving birds are the only obstacle
    bushCount: 250,
    colors: { water: '#4FA12C', low: '#5BB534', mid: '#4FA12C', high: '#3E8C26' },
    bushColors: ['#7BD64A', '#8FE05C', '#6BBF3A', '#A6E86E'],
    accent: '#7CFF5A',
    blurb: 'Open meadow — diving birds strike fast',
    mods: { hazard: 'bird' },
  },
]
export const DEFAULT_WORLD = 'verdant'
export function worldById(id: string): WorldDef {
  return WORLDS.find((w) => w.id === id) ?? WORLDS[0]
}

/** A prepared world: its noise + the height function for its kind. */
export interface World {
  def: WorldDef
  noise: NoiseFunction3D
  height(nx: number, ny: number, nz: number): number
}
const worldCache = new Map<string, World>()
export function makeWorld(id: string = DEFAULT_WORLD): World {
  const existing = worldCache.get(id)
  if (existing) return existing
  const def = worldById(id)
  const noise = makeNoise(def.seed)
  const base =
    def.kind === 'desert'
      ? (x: number, y: number, z: number) => desertHeight(noise, x, y, z)
      : def.kind === 'meadow'
        ? (x: number, y: number, z: number) => meadowHeight(noise, x, y, z)
        : (x: number, y: number, z: number) => grassHeight(noise, x, y, z)
  // Optional relief flattening: compress only the land above sea level so the
  // water line and biome boundaries stay put (collider + mesh share this fn).
  const scale = def.heightScale ?? 1
  const height =
    scale === 1
      ? base
      : (x: number, y: number, z: number) => {
          const h = base(x, y, z)
          return h <= SEA_LEVEL ? h : SEA_LEVEL + (h - SEA_LEVEL) * scale
        }
  const world: World = { def, noise, height }
  worldCache.set(def.id, world)
  return world
}

// Grass world — rivers carved along the zero-contours of two noise channels.
const RIVER_FREQ = 2.6
const RIVER_WIDTH = 0.16
const RIVER2_FREQ = 4.4
const RIVER2_WIDTH = 0.08
const RIVER_DEPTH = SEA_LEVEL - 0.4

function grassHeight(noise: NoiseFunction3D, nx: number, ny: number, nz: number): number {
  let h = 0
  h += noise(nx * 1.6, ny * 1.6, nz * 1.6) * 3.0 // continents
  h += noise(nx * 6.0 + 17.3, ny * 6.0 + 17.3, nz * 6.0 + 17.3) * 1.0 // hills
  h += noise(nx * 16.0 + 53.7, ny * 16.0 + 53.7, nz * 16.0 + 53.7) * 0.2 // roughness

  const floor = SEA_LEVEL + 0.3
  if (h < floor) h = floor + (floor - h) * 0.25

  const r1 = noise(nx * RIVER_FREQ + 91.7, ny * RIVER_FREQ + 91.7, nz * RIVER_FREQ + 91.7)
  const r2 = noise(nx * RIVER2_FREQ - 47.3, ny * RIVER2_FREQ - 47.3, nz * RIVER2_FREQ - 47.3)
  let carve = 0
  const band1 = Math.abs(r1)
  if (band1 < RIVER_WIDTH) {
    carve = THREE.MathUtils.smoothstep(1 - band1 / RIVER_WIDTH, 0.05, 0.35)
  }
  const band2 = Math.abs(r2)
  if (band2 < RIVER2_WIDTH) {
    carve = Math.max(carve, THREE.MathUtils.smoothstep(1 - band2 / RIVER2_WIDTH, 0.05, 0.35))
  }
  if (carve > 0) h += (RIVER_DEPTH - h) * carve

  if (h < SEA_LEVEL) h = 0
  return h
}

// Desert world — mostly flat sand (kept well under STONE_LEVEL so it never
// reads as stone) with broad shallow water basins, no rivers. ~10% water.
const DESERT_WATER_THRESH = -0.55

function desertHeight(noise: NoiseFunction3D, nx: number, ny: number, nz: number): number {
  let h = SEA_LEVEL + 0.45
  h += noise(nx * 1.3 + 11.1, ny * 1.3 + 11.1, nz * 1.3 + 11.1) * 0.45 // gentle dunes
  h += noise(nx * 5.0 + 31.7, ny * 5.0 + 31.7, nz * 5.0 + 31.7) * 0.12 // ripples
  const w = noise(nx * 0.85 - 5.3, ny * 0.85 - 5.3, nz * 0.85 - 5.3)
  if (w < DESERT_WATER_THRESH) h -= (DESERT_WATER_THRESH - w) * 7 // sink into basins
  if (h < SEA_LEVEL) h = 0
  return h
}

// Meadow world — gentle rolling grassland with NO water and NO rocks. Heights
// stay above SEA_LEVEL (so the worm never reads as in-water) and well below
// STONE_LEVEL (so every face reads as grass). Diving birds are the only hazard.
function meadowHeight(noise: NoiseFunction3D, nx: number, ny: number, nz: number): number {
  let h = SEA_LEVEL + 0.6
  h += noise(nx * 1.5 + 21.7, ny * 1.5 + 21.7, nz * 1.5 + 21.7) * 0.55 // broad swells
  h += noise(nx * 4.5 + 63.1, ny * 4.5 + 63.1, nz * 4.5 + 63.1) * 0.18 // soft bumps
  const floor = SEA_LEVEL + 0.3
  if (h < floor) h = floor // never dips to water
  return h
}

const planetDataCache = new Map<string, PlanetData>()
export function generatePlanetData(world: World): PlanetData {
  const cached = planetDataCache.get(world.def.id)
  if (cached) return cached
  // IcosahedronGeometry is a non-indexed triangle soup — ideal for flat
  // shading and per-face biome colors. Detail 4 = 5120 chunky faces.
  const geo = new THREE.IcosahedronGeometry(PLANET_RADIUS, 4)
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const count = pos.count

  const positions = new Float32Array(count * 3)
  const heights = new Float32Array(count)
  const v = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(pos, i).normalize()
    const h = world.height(v.x, v.y, v.z)
    heights[i] = h
    const r = PLANET_RADIUS + h
    positions[i * 3] = v.x * r
    positions[i * 3 + 1] = v.y * r
    positions[i * 3 + 2] = v.z * r
  }

  const indices = new Uint32Array(count)
  for (let i = 0; i < count; i++) indices[i] = i

  geo.dispose()
  const data: PlanetData = { positions, indices, heights, vertexCount: count }
  planetDataCache.set(world.def.id, data)
  return data
}

/** Surface point in a given direction (unit vector not required). */
export function surfacePoint(
  world: World,
  dir: THREE.Vector3,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const n = out.copy(dir).normalize()
  const h = Math.max(world.height(n.x, n.y, n.z), 0)
  return n.multiplyScalar(PLANET_RADIUS + h)
}

// Worm spawn directions per player slot (shared so rocks can avoid them).
// Raw dirs are nudged onto grass — with hazardous rivers, nobody should
// spawn in the water.
const RAW_SPAWN_DIRS = [
  new THREE.Vector3(1, 0.35, 0.25),
  new THREE.Vector3(-1, 0.35, -0.25),
  new THREE.Vector3(0.25, -0.35, 1),
  new THREE.Vector3(-0.25, -0.35, -1),
].map((v) => v.normalize())

const spawnDirsCache = new Map<string, THREE.Vector3[]>()

/** Land-safe spawn directions for a world, deterministic per world. */
export function spawnDirs(world: World): THREE.Vector3[] {
  const cached = spawnDirsCache.get(world.def.id)
  if (cached) return cached
  const isLand = (d: THREE.Vector3) => world.height(d.x, d.y, d.z) >= SEA_LEVEL + 0.25
  const dirs = RAW_SPAWN_DIRS.map((raw) => {
    if (isLand(raw)) return raw.clone()
    // Walk outward in small rotation steps along two axes until on land.
    const ref = Math.abs(raw.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
    const a1 = new THREE.Vector3().crossVectors(raw, ref).normalize()
    const a2 = new THREE.Vector3().crossVectors(raw, a1)
    for (let step = 1; step <= 80; step++) {
      for (const axis of [a1, a2]) {
        for (const sign of [1, -1]) {
          const cand = raw.clone().applyAxisAngle(axis, step * 0.05 * sign).normalize()
          if (isLand(cand)) return cand
        }
      }
    }
    return raw.clone() // pathological seed: spawn stays wet but playable
  })
  spawnDirsCache.set(world.def.id, dirs)
  return dirs
}

// Boulders on the grass: solid obstacles worms must crawl around. Server
// builds ball colliders from these, the client renders matching meshes.
export interface RockPlacement {
  x: number
  y: number
  z: number
  radius: number
}

const ROCK_MIN_RADIUS = 4.5
const ROCK_MAX_RADIUS = 8.0
// Rocks are bigger than the grass cells between rivers, so we only require
// their footing (centre + this core radius) to be on grass; the wide base may
// overhang a nearby river edge.
const ROCK_CORE_RADIUS = 2.5
const ROCK_SPAWN_CLEARANCE = 24 // keep big boulders out of worm start lanes
const ROCK_SINK = 0.35 // fraction of radius buried in the ground

const rocksCache = new Map<string, RockPlacement[]>()
export function generateRocks(world: World): RockPlacement[] {
  const cached = rocksCache.get(world.def.id)
  if (cached) return cached
  const count = world.def.rockCount
  const rng = alea(`${world.def.seed}-boulders`)
  const rocks: RockPlacement[] = []
  if (count === 0) {
    rocksCache.set(world.def.id, rocks)
    return rocks
  }
  const dir = new THREE.Vector3()
  const pos = new THREE.Vector3()
  const spawnPoints = spawnDirs(world).map((d) => surfacePoint(world, d))

  const probe = new THREE.Vector3()
  const t1 = new THREE.Vector3()
  const t2 = new THREE.Vector3()
  // Land only — not in water, not on the bare high ground.
  const isGrass = (h: number) => h >= SEA_LEVEL + 0.25 && h < STONE_LEVEL

  let attempts = 0
  while (rocks.length < count && attempts++ < count * 400) {
    dir.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1)
    if (dir.lengthSq() > 1 || dir.lengthSq() < 0.01) continue
    dir.normalize()
    const h = world.height(dir.x, dir.y, dir.z)
    if (!isGrass(h)) continue

    const ref = Math.abs(dir.y) < 0.9 ? t2.set(0, 1, 0) : t2.set(1, 0, 0)
    t1.crossVectors(dir, ref).normalize()
    t2.crossVectors(dir, t1)

    // The footing must be on grass: probe concentric rings out to the core
    // radius (0.5-unit point spacing so no narrow river slips through). This
    // keeps a rock's centre out of the water without demanding its whole
    // (much larger) base fit in a grass cell.
    let coreOk = true
    for (let rad = 1; rad <= ROCK_CORE_RADIUS && coreOk; rad += 0.75) {
      const rr = rad / PLANET_RADIUS
      const n = Math.max(8, Math.ceil((2 * Math.PI * rad) / 0.5))
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2
        probe
          .copy(dir)
          .addScaledVector(t1, Math.cos(a) * rr)
          .addScaledVector(t2, Math.sin(a) * rr)
          .normalize()
        if (!isGrass(world.height(probe.x, probe.y, probe.z))) {
          coreOk = false
          break
        }
      }
    }
    if (!coreOk) continue
    const radius = ROCK_MIN_RADIUS + rng() * (ROCK_MAX_RADIUS - ROCK_MIN_RADIUS)

    // Center sits below the surface so ~65% of the boulder pokes out.
    pos.copy(dir).multiplyScalar(PLANET_RADIUS + h - radius * ROCK_SINK)
    if (spawnPoints.some((sp) => sp.distanceTo(pos) < ROCK_SPAWN_CLEARANCE)) continue
    if (rocks.some((r) => pos.distanceTo(_rv.set(r.x, r.y, r.z)) < r.radius + radius + 2)) continue
    rocks.push({ x: pos.x, y: pos.y, z: pos.z, radius })
  }
  rocksCache.set(world.def.id, rocks)
  return rocks
}
const _rv = new THREE.Vector3()

// Bushes on the grass: chunky blobs that hide food and can be eaten away.
// No collider — they're consumed on head contact, not crawled around.
export interface BushPlacement {
  id: string
  x: number
  y: number
  z: number
  radius: number
}

const BUSH_MIN_RADIUS = 1.0
const BUSH_MAX_RADIUS = 3.4

const bushesCache = new Map<string, BushPlacement[]>()
export function generateBushes(world: World): BushPlacement[] {
  const cached = bushesCache.get(world.def.id)
  if (cached) return cached
  const count = world.def.bushCount
  const rng = alea(`${world.def.seed}-bushes`)
  const rocks = generateRocks(world)
  const bushes: BushPlacement[] = []
  const dir = new THREE.Vector3()
  const pos = new THREE.Vector3()
  const isGrass = (h: number) => h >= SEA_LEVEL + 0.25 && h < STONE_LEVEL

  let attempts = 0
  while (bushes.length < count && attempts++ < count * 400) {
    dir.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1)
    if (dir.lengthSq() > 1 || dir.lengthSq() < 0.01) continue
    dir.normalize()
    const h = world.height(dir.x, dir.y, dir.z)
    if (!isGrass(h)) continue
    // Skewed small: lots of grass-clump globs, a few big food-hiders.
    const t = rng() * rng()
    const radius = BUSH_MIN_RADIUS + t * (BUSH_MAX_RADIUS - BUSH_MIN_RADIUS)
    // Seat the blob so it rests on the ground with most of it above.
    pos.copy(dir).multiplyScalar(PLANET_RADIUS + h - radius * 0.3)
    // Don't grow a glob out of a boulder, and keep globs from fully overlapping.
    if (rocks.some((r) => pos.distanceTo(_rv.set(r.x, r.y, r.z)) < r.radius + radius)) continue
    if (bushes.some((b) => pos.distanceTo(_rv.set(b.x, b.y, b.z)) < Math.max(b.radius, radius))) continue
    bushes.push({ id: `bush${bushes.length}`, x: pos.x, y: pos.y, z: pos.z, radius })
  }
  bushesCache.set(world.def.id, bushes)
  return bushes
}

export { makeNoise }
