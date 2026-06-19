// Verifies the world system: Verdant unchanged, Dunes desert (flat sand, no
// rocks, ~10% water). Run: npx tsx scripts/world-check.ts
import * as THREE from 'three'
import {
  makeWorld,
  generateRocks,
  generateBushes,
  spawnDirs,
  WORLDS,
  SEA_LEVEL,
  STONE_LEVEL,
} from '../shared/planet'

let failures = 0
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? '  ✓' : '  ✗ FAIL'} ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

/** Fraction of the sphere below sea level (water), sampled on a Fibonacci grid. */
function waterFraction(world: ReturnType<typeof makeWorld>): { water: number; stone: number } {
  const N = 8000
  let water = 0
  let stone = 0
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * i) / N
    const r = Math.sqrt(Math.max(0, 1 - y * y))
    const a = i * Math.PI * (3 - Math.sqrt(5))
    const h = world.height(Math.cos(a) * r, y, Math.sin(a) * r)
    if (h < SEA_LEVEL) water++
    else if (h >= STONE_LEVEL) stone++
  }
  return { water: water / N, stone: stone / N }
}

console.log('worlds:', WORLDS.map((w) => `${w.id}/${w.name}`).join(', '))

// --- Verdant (unchanged) ---
{
  const w = makeWorld('verdant')
  const cov = waterFraction(w)
  check('verdant rocks present', generateRocks(w).length === 32, `${generateRocks(w).length}`)
  check('verdant globs present', generateBushes(w).length === 250, `${generateBushes(w).length}`)
  check('verdant water ~19%', cov.water > 0.1 && cov.water < 0.3, `${(cov.water * 100).toFixed(1)}%`)
  check('verdant spawns on land', spawnDirs(w).every((d) => w.height(d.x, d.y, d.z) >= SEA_LEVEL))
}

// --- Dunes (desert) ---
{
  const w = makeWorld('dunes')
  const cov = waterFraction(w)
  check('dunes has NO rocks', generateRocks(w).length === 0)
  check('dunes globs present (dry shrubs)', generateBushes(w).length > 100, `${generateBushes(w).length}`)
  check('dunes water ≈10%', cov.water > 0.05 && cov.water < 0.16, `${(cov.water * 100).toFixed(1)}%`)
  check('dunes is all sand (no stone)', cov.stone === 0, `${(cov.stone * 100).toFixed(1)}% stone`)
  check('dunes spawns on land', spawnDirs(w).every((d) => w.height(d.x, d.y, d.z) >= SEA_LEVEL))
}

// --- Ashlands (grass-style, bare ash — no bushes) ---
{
  const w = makeWorld('ashlands')
  const cov = waterFraction(w)
  check('ashlands rocks present', generateRocks(w).length === 32, `${generateRocks(w).length}`)
  check('ashlands has NO globs (bare ash)', generateBushes(w).length === 0, `${generateBushes(w).length}`)
  check('ashlands water ~15-35%', cov.water > 0.1 && cov.water < 0.35, `${(cov.water * 100).toFixed(1)}%`)
  check('ashlands spawns on land', spawnDirs(w).every((d) => w.height(d.x, d.y, d.z) >= SEA_LEVEL))
}

// --- Tundra (grass-style, recolored) ---
{
  const w = makeWorld('tundra')
  const cov = waterFraction(w)
  check('tundra rocks present', generateRocks(w).length === 32, `${generateRocks(w).length}`)
  check('tundra globs present', generateBushes(w).length === 250, `${generateBushes(w).length}`)
  check('tundra water ~15-35%', cov.water > 0.1 && cov.water < 0.35, `${(cov.water * 100).toFixed(1)}%`)
  check('tundra spawns on land', spawnDirs(w).every((d) => w.height(d.x, d.y, d.z) >= SEA_LEVEL))
}

// --- Meadow (all-green, no water, no rocks; birds are the only hazard) ---
{
  const w = makeWorld('meadow')
  const cov = waterFraction(w)
  check('meadow has NO rocks', generateRocks(w).length === 0)
  check('meadow globs present', generateBushes(w).length === 250, `${generateBushes(w).length}`)
  check('meadow has NO water', cov.water === 0, `${(cov.water * 100).toFixed(1)}%`)
  check('meadow is all grass (no stone)', cov.stone === 0, `${(cov.stone * 100).toFixed(1)}% stone`)
  check('meadow spawns on land', spawnDirs(w).every((d) => w.height(d.x, d.y, d.z) >= SEA_LEVEL))
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
