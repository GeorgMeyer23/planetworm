// Server-internal types (wire types live in shared/protocol.ts).
import type RAPIER from '@dimforge/rapier3d-compat'
import type * as THREE from 'three'
import type { WebSocket } from 'ws'
import type { FoodKind, PlayerSlot } from '../shared/protocol'

export interface ServerWorm {
  id: string
  slot: PlayerSlot
  name: string
  bodies: RAPIER.RigidBody[]
  joints: RAPIER.ImpulseJoint[]
  /** Unit vector tangent to the planet surface at the head. */
  heading: THREE.Vector3
  input: { dx: number; dy: number }
  energy: number
  alive: boolean
  /** Head is currently over a water tile (drains faster, moves slower). */
  inWater: boolean
  /** Head is currently inside a meteor burn zone (drains fastest). */
  inBurn: boolean
  /** Speed boost active until this running tick (0 = none). */
  boostUntilTick: number
  /** Respawn grace until this running tick (0 = none): idle + no worm interaction. */
  spawnProtectedUntil: number
  /** Killed before this running tick drops no corpse food (anti-farm; bots). */
  noLootUntilTick: number
  /** Running tick of the last bite + current combo chain length. */
  lastEatTick: number
  combo: number
  /** Segments queued to be appended at the tail (1 per food eaten). */
  pendingGrowth: number
  /** Score frozen at death so the HUD can keep showing it. */
  finalScore: number
}

export interface ServerFood {
  id: string
  pos: THREE.Vector3
  kind: FoodKind
  active: boolean
  respawnAtTick: number
  /** Running-tick deadline after which an uneaten item despawns. */
  expiresAtTick: number
}

export interface ServerBurn {
  id: string
  pos: THREE.Vector3
  radius: number
  /** Running tick at which the scorch heals. */
  expiresAtTick: number
}

export interface ServerBush {
  id: string
  pos: THREE.Vector3
  radius: number
}

export type BotType = 'wander' | 'forage' | 'hunt'
export interface ServerBot {
  id: string
  type: BotType
  slot: PlayerSlot
  name: string
  /** Slowly drifting wander bias direction (tangent), re-rolled periodically. */
  wander: THREE.Vector3
  /** Running tick at which to pick a new wander bias. */
  rewanderTick: number
  /** Running tick at which a dead bot respawns (0 = not scheduled). */
  respawnAtTick: number
}

export interface RoomPlayer {
  id: string
  ws: WebSocket
  name: string
  slot: PlayerSlot
  ready: boolean
}
