// Per-world top-10 highscore tables, persisted to a single JSON file next to
// package.json. Deliberately simple: load once at boot, rewrite the whole file
// on change. The file is an object keyed by world id; a legacy flat array (the
// pre-per-world format) is migrated under the default world on load.
import { readFileSync, writeFile } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_WORLD } from '../shared/planet'
import type { HighscoreEntry } from '../shared/protocol'

// Defaults next to package.json; override with HIGHSCORES_FILE to point at a
// mounted volume so the table survives container recreation.
const FILE = process.env.HIGHSCORES_FILE ?? join(process.cwd(), 'highscores.json')
const MAX_ENTRIES = 10
// A worm spawns with 8 segments; only scores that actually ate something count.
const MIN_QUALIFYING_SCORE = 9

interface StoredEntry extends HighscoreEntry {
  date: string
}

function sanitize(raw: unknown): StoredEntry[] {
  return Array.isArray(raw)
    ? raw
        .filter((e) => typeof e?.name === 'string' && typeof e?.score === 'number')
        .slice(0, MAX_ENTRIES)
    : []
}

// world id -> that world's top-10
let tables: Record<string, StoredEntry[]> = {}
try {
  const raw = JSON.parse(readFileSync(FILE, 'utf8'))
  if (Array.isArray(raw)) {
    // Legacy flat array: untagged scores belong to the default world.
    tables = { [DEFAULT_WORLD]: sanitize(raw) }
  } else if (raw && typeof raw === 'object') {
    for (const [world, list] of Object.entries(raw)) tables[world] = sanitize(list)
  }
} catch {
  // no file yet — empty tables
}

function save(): void {
  writeFile(FILE, JSON.stringify(tables, null, 2), (err) => {
    if (err) console.error('highscores: failed to save:', err.message)
  })
}

/**
 * Submit a round score for a world. Returns the 1-based rank if it entered that
 * world's top 10, otherwise null. Ties rank below existing equal scores (first
 * come, first ranked).
 */
export function submitHighscore(name: string, score: number, worldId: string): number | null {
  if (score < MIN_QUALIFYING_SCORE) return null
  const entries = (tables[worldId] ??= [])
  const index = entries.findIndex((e) => score > e.score)
  const at = index === -1 ? entries.length : index
  if (at >= MAX_ENTRIES) return null
  entries.splice(at, 0, { name, score, date: new Date().toISOString() })
  tables[worldId] = entries.slice(0, MAX_ENTRIES)
  save()
  return at + 1
}

export function topHighscores(worldId: string): HighscoreEntry[] {
  return (tables[worldId] ?? []).map(({ name, score }) => ({ name, score }))
}
