// Authoritative game state: one Rapier world per room. Worms are chains of
// dynamic ball colliders linked by rope joints; gravity is centripetal so
// everything sticks to the planet surface.
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import alea from 'alea'
import {
  generateBushes,
  generatePlanetData,
  generateRocks,
  makeWorld,
  spawnDirs,
  surfacePoint,
  DEFAULT_WORLD,
  SEA_LEVEL,
  type World,
  type WorldMods,
} from '../shared/planet'
import type {
  BurnState,
  DeathCause,
  FoodState,
  PlayerSlot,
  SegmentState,
  WormState,
} from '../shared/protocol'
import type { BotType, ServerBot, ServerBurn, ServerBush, ServerFood, ServerWorm } from './types'

const SEGMENT_RADIUS = 1.4
const SEGMENT_SPACING = 3.2
const START_SEGMENTS = 8
// Gameplay gravity is stronger than 9.8 so worms hug bumpy terrain instead of
// hopping off hills at speed. Applied as acceleration toward planet center.
const GRAVITY_ACCEL = 34
// Lower damping so the worm coasts with momentum (racing-car feel) instead of
// stopping dead; the trailing body slides, reading as drift. (Too low and it
// gets floaty / hops off bumps, since Rapier damping is also vertical.)
const LINEAR_DAMPING = 1.9
// Sized for the bigger worm: same body-lengths-per-second feel as before.
// MAX_SPEED is governed (thrust fades near the cap), so cruise lands at
// ~0.85x of it. Real grass speed is mostly terrain/drag-limited, so the
// thrust value is the lever that actually moves cruise speed.
const THRUST_ACCEL = 85
const TURN_RATE = 4.6 // rad/s
const MAX_SPEED = 30
// Car-with-drift handling: lateral (sideways) velocity is bled off toward the
// heading at this per-second rate — lower drifts more, higher grips like a
// kart. Steering authority scales with speed (can't spin on the spot).
const LATERAL_GRIP = 3.0
const TURN_REF_SPEED = 16
const TURN_FLOOR = 0.5

const FOOD_COUNT = 24
const EAT_DISTANCE_SQ = 4.0 * 4.0
const FOOD_RESPAWN_TICKS = 60 // 3s at 20Hz
// Food gets scarcer as the round drags on: the target count drops by one
// every interval (eaten items simply stop respawning), forcing rounds to end.
const FOOD_DECAY_INTERVAL_TICKS = 600 // -1 food every 30s
const FOOD_MIN = 8
// Uneaten food despawns after a randomized lifetime (in running ticks) and
// reappears elsewhere via the normal respawn rules above.
const FOOD_LIFETIME_MIN_TICKS = 400 // 20s
const FOOD_LIFETIME_VAR_TICKS = 300 // +0..15s so items don't expire in waves

const ENERGY_START = 100
const ENERGY_MAX = 100
const ENERGY_DRAIN_PER_S = 1.5
const FOOD_ENERGY = 25
// Food variants: golden food is a jackpot with a short fuse; boost food
// grants a temporary speed burst instead of growth.
const GOLD_CHANCE = 0.12
const BOOST_CHANCE = 0.1
const GOLD_ENERGY = 50
const GOLD_GROWTH = 2
const BOOST_ENERGY = 10
const BOOST_DURATION_TICKS = 120 // 6s
const BOOST_THRUST_MULT = 1.5
const BOOST_SPEED_MULT = 1.4
// Chained bites within the window stack +5 energy each (capped).
const COMBO_WINDOW_TICKS = 40 // 2s
const COMBO_BONUS = 5
const COMBO_BONUS_MAX = 25
// Hungry growth: every segment beyond the starting 8 raises metabolism.
const ENERGY_DRAIN_PER_SEGMENT = 0.1
// Hazardous rivers: crossing water drains 2.5x and bogs the worm down to ~40%
// speed — real grass cruise is terrain-limited (~9 u/s), so the water cap
// must sit well below that to be felt.
const WATER_DRAIN_MULT = 2.5
// Meteor strikes: telegraphed impacts that scorch a patch of ground. Burned
// ground out-drains water; the impact itself does no damage.
const METEOR_WARNING_TICKS = 60 // 3s between the alert and the impact
const METEOR_MIN_INTERVAL_TICKS = 500 // next strike 25-45s after the last
const METEOR_MAX_INTERVAL_TICKS = 900
const METEOR_FIRST_TICK = 400 // first strike ~20s into the round
const BURN_DURATION_TICKS = 500 // scorch heals after 25s
const BURN_MIN_RADIUS = 7
const BURN_MAX_RADIUS = 12
const BURN_DRAIN_MULT = 4
// Diving birds (Meadow): the same telegraph→fall→impact pipeline as meteors,
// but they dive faster, strike far more often, hit a single tile, and do NOT
// scorch the ground — a direct hit instantly drains a big chunk of energy.
const BIRD_WARNING_TICKS = 18 // ~0.9s warn→hit (vs 3s meteor)
const BIRD_MIN_INTERVAL_TICKS = 10 // next wave ~0.5-1.5s after the last
const BIRD_MAX_INTERVAL_TICKS = 30
const BIRD_FIRST_TICK = 30 // first bird ~1.5s in
const BIRD_RADIUS = 3.6 // slightly larger than one tile
const BIRD_HIT_ENERGY = 40 // a direct hit drains this much energy
// Each wave drops a flock; rarely a big swarm. Members land at staggered times.
const BIRD_FLOCK_MIN = 3
const BIRD_FLOCK_MAX = 6
const BIRD_SWARM_MIN = 7
const BIRD_SWARM_MAX = 12
const BIRD_SWARM_CHANCE = 0.3 // big swarm
const BIRD_IMPACT_JITTER_TICKS = 14 // spread a flock's landings so they rain in
const WATER_THRUST_MULT = 0.4
const WATER_SPEED_MULT = 0.4
// Lethal contact: ramming a head into another worm's body is fatal. The
// approach-speed gate distinguishes a deliberate ram from side-by-side
// grazing (resting physical contact keeps bodies ~2.8 apart).
const RAM_DISTANCE_SQ = 3.1 * 3.1
const RAM_APPROACH_SPEED = 1.5

// Bot AI: each bot steers by scoring a fan of candidate headings (per-type
// weights below) and turning toward the best one.
const BOT_LOOKAHEAD = 6 // units ahead used for hazard sampling
const BOT_WORM_AVOID_RANGE = 9 // segments nearer than this are dodged
const BOT_REWANDER_TICKS = 40 // re-roll the wander bias every ~2s
const BOT_RESPAWN_TICKS = 80 // a dead bot reappears ~4s later (single player)
const SPAWN_GRACE_TICKS = 36 // ~1.8s idle, non-interacting materialize on respawn
const BOT_NO_LOOT_TICKS = 70 // ~3.5s after respawn a killed bot drops no food
const BOT_TURN_GAIN = 2.2
const BOT_CANDIDATE_ANGLES = [-1.05, -0.6, -0.28, 0, 0.28, 0.6, 1.05] // radians
interface BotWeights {
  food: number
  hazard: number
  worm: number
  wander: number
  intercept: number
  thrust: number
}
const BOT_WEIGHTS: Record<BotType, BotWeights> = {
  wander: { food: 0.3, hazard: 0, worm: 0, wander: 1.0, intercept: 0, thrust: 0.55 },
  forage: { food: 1.0, hazard: 1.2, worm: 1.0, wander: 0.1, intercept: 0, thrust: 1.0 },
  hunt: { food: 0.9, hazard: 1.0, worm: 0.4, wander: 0.1, intercept: 0.6, thrust: 1.0 },
}

// Collision groups: (membership << 16) | filter.
// Planet is group 1; each player slot gets its own group (2-5). A worm
// collides with the planet and with OTHER worms, but not with itself —
// adjacent/freshly-grown segments overlap by design and self-collision
// would tear the rope chain apart.
const PLANET_COLLISION_GROUPS = 0x0001_ffff
const WORM_GROUP_BITS = 0x001e // groups 2-5, one per player slot

function wormCollisionGroups(slot: PlayerSlot): number {
  const membership = 0x0002 << slot
  const filter = 0x0001 | (WORM_GROUP_BITS & ~membership)
  return (membership << 16) | filter
}

// Respawn grace: collide with the planet only (group 1), never other worms.
function spawnCollisionGroups(slot: PlayerSlot): number {
  return ((0x0002 << slot) << 16) | 0x0001
}


const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _v3 = new THREE.Vector3()
// Dedicated scratch for bot steering (runs before the applyForces loop reuses _v*).
const _b1 = new THREE.Vector3()
const _b2 = new THREE.Vector3()
const _b3 = new THREE.Vector3()
const _b4 = new THREE.Vector3()
const _bHead = new THREE.Vector3()
const _bNormal = new THREE.Vector3()
const _bCand = new THREE.Vector3()
const _bLook = new THREE.Vector3()
const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _zero = new THREE.Vector3()

const round2 = (n: number) => Math.round(n * 100) / 100
const round3 = (n: number) => Math.round(n * 1000) / 1000

export class GameState {
  readonly world: RAPIER.World
  readonly worms = new Map<string, ServerWorm>()
  readonly food = new Map<string, ServerFood>()
  readonly burns = new Map<string, ServerBurn>()
  readonly bushes = new Map<string, ServerBush>()
  readonly bots = new Map<string, ServerBot>()
  /** Ids of globs eaten this round (broadcast; client knows positions). */
  private eatenBushIds: string[] = []
  onDied: (playerId: string, cause: DeathCause) => void = () => {}
  onMeteor: (
    x: number,
    y: number,
    z: number,
    radius: number,
    impactInMs: number,
    kind: 'meteor' | 'bird',
  ) => void = () => {}

  /** The procedural world (terrain height + decoration) this room plays on. */
  readonly planet: World
  /** Signature gameplay modifier for this world (empty on the baseline). */
  private readonly mods: WorldMods
  private rng: ReturnType<typeof alea>
  private foodCounter = 0
  private runningTicks = 0
  private burnCounter = 0
  private nextMeteorTick = METEOR_FIRST_TICK
  // Sky hazards awaiting impact. Meteors keep at most one in flight; birds let a
  // whole flock overlap.
  private pendingImpacts: { pos: THREE.Vector3; radius: number; impactTick: number }[] = []
  /** Which sky hazard this world uses (meteors scorch, birds strike one tile). */
  private readonly hazardKind: 'meteor' | 'bird'

  constructor(worldId: string = DEFAULT_WORLD) {
    this.planet = makeWorld(worldId)
    this.mods = this.planet.def.mods ?? {}
    this.hazardKind = this.mods.hazard ?? 'meteor'
    // First strike: birds arrive sooner; meteors scale with eruption frequency.
    this.nextMeteorTick =
      this.hazardKind === 'bird' ? BIRD_FIRST_TICK : METEOR_FIRST_TICK * (this.mods.meteorMult ?? 1)
    this.rng = alea(`${this.planet.def.seed}-${Date.now()}-${Math.random()}`)
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 })
    this.world.timestep = 0.05
    // Stiffer contacts: at 20Hz a thrusting chain can otherwise squeeze
    // segments visibly into static colliders (rocks especially).
    this.world.numSolverIterations = 12

    const data = generatePlanetData(this.planet)
    const planetBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    this.world.createCollider(
      RAPIER.ColliderDesc.trimesh(data.positions, data.indices)
        .setFriction(0.5)
        .setCollisionGroups(PLANET_COLLISION_GROUPS),
      planetBody,
    )
    // Boulders are part of the static world: worms crawl around, not through.
    // Collider is slightly larger than the visual rock, plus a contact skin
    // that engages contacts before surfaces touch — the penetration a
    // thrusting chain can force happens entirely in invisible margin.
    for (const rock of generateRocks(this.planet)) {
      this.world.createCollider(
        RAPIER.ColliderDesc.ball(rock.radius * 1.08)
          .setTranslation(rock.x, rock.y, rock.z)
          .setContactSkin(0.2)
          .setFriction(0)
          .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setCollisionGroups(PLANET_COLLISION_GROUPS),
        planetBody,
      )
    }

    // Bushes: a fresh full set each round (a new GameState per round, so
    // eaten bushes are simply gone until the next one).
    for (const b of generateBushes(this.planet)) {
      this.bushes.set(b.id, { id: b.id, pos: new THREE.Vector3(b.x, b.y, b.z), radius: b.radius })
    }

    for (let i = 0; i < FOOD_COUNT; i++) this.spawnFood()
  }

  free(): void {
    this.world.free()
  }

  // --- worms -----------------------------------------------------------

  addWorm(id: string, slot: PlayerSlot, name: string): void {
    const spawnDir = spawnDirs(this.planet)[slot]
    const normal = _v1.copy(spawnDir)
    // Arbitrary tangent at the spawn point; the worm trails backwards along it.
    const ref = Math.abs(normal.y) < 0.9 ? _v2.set(0, 1, 0) : _v2.set(1, 0, 0)
    const tangent = new THREE.Vector3().crossVectors(normal, ref).normalize()

    const worm: ServerWorm = {
      id,
      slot,
      name,
      bodies: [],
      joints: [],
      heading: tangent.clone(),
      input: { dx: 0, dy: 0 },
      energy: ENERGY_START,
      alive: true,
      inWater: false,
      inBurn: false,
      boostUntilTick: 0,
      spawnProtectedUntil: 0,
      noLootUntilTick: 0,
      lastEatTick: -1000,
      combo: 0,
      pendingGrowth: 0,
      finalScore: 0,
    }

    for (let i = 0; i < START_SEGMENTS; i++) {
      // Walk backwards from the head along the tangent, re-projected onto the
      // terrain so every segment starts just above the ground.
      const approx = _v3
        .copy(spawnDir)
        .multiplyScalar(50)
        .addScaledVector(tangent, -i * SEGMENT_SPACING)
      const pos = surfacePoint(this.planet, approx)
      pos.addScaledVector(_v1.copy(pos).normalize(), SEGMENT_RADIUS + 0.6)
      worm.bodies.push(this.createSegmentBody(pos, slot))
    }
    for (let i = 0; i < worm.bodies.length - 1; i++) {
      worm.joints.push(this.linkSegments(worm.bodies[i], worm.bodies[i + 1]))
    }
    this.worms.set(id, worm)
  }

  /** Add an AI-controlled worm. It's an ordinary worm plus a steering profile. */
  addBot(id: string, slot: PlayerSlot, name: string, type: BotType): void {
    this.addWorm(id, slot, name)
    const worm = this.worms.get(id)!
    this.bots.set(id, {
      id,
      type,
      slot,
      name,
      wander: worm.heading.clone(),
      rewanderTick: 0,
      respawnAtTick: 0,
    })
  }

  /** Point every segment collider of a worm at the given interaction groups. */
  private setWormCollisionGroups(worm: ServerWorm, groups: number): void {
    for (const body of worm.bodies) {
      const collider = body.collider(0)
      if (collider) collider.setCollisionGroups(groups)
    }
  }

  /** Re-create any dead bots whose respawn timer has elapsed (single player). */
  private respawnBots(): void {
    let due: ServerBot[] | null = null
    for (const bot of this.bots.values()) {
      if (bot.respawnAtTick <= 0 || this.runningTicks < bot.respawnAtTick) continue
      const worm = this.worms.get(bot.id)
      if (worm?.alive) {
        bot.respawnAtTick = 0
        continue
      }
      ;(due ??= []).push(bot)
    }
    if (!due) return
    for (const bot of due) {
      this.addBot(bot.id, bot.slot, bot.name, bot.type)
      // Materialize idle + non-interacting for a grace period, and drop no
      // corpse food if killed in the slightly-longer no-loot window.
      const worm = this.worms.get(bot.id)!
      worm.spawnProtectedUntil = this.runningTicks + SPAWN_GRACE_TICKS
      worm.noLootUntilTick = this.runningTicks + BOT_NO_LOOT_TICKS
      this.setWormCollisionGroups(worm, spawnCollisionGroups(bot.slot))
    }
  }

  /** Restore normal worm collisions once a respawn grace period elapses. */
  private expireSpawnProtection(): void {
    for (const worm of this.worms.values()) {
      if (worm.spawnProtectedUntil > 0 && this.runningTicks >= worm.spawnProtectedUntil) {
        worm.spawnProtectedUntil = 0
        if (worm.alive) this.setWormCollisionGroups(worm, wormCollisionGroups(worm.slot))
      }
    }
  }

  /** Pick a random bot personality from the seeded room rng. */
  randomBotType(): BotType {
    const r = this.rng()
    return r < 0.34 ? 'forage' : r < 0.67 ? 'hunt' : 'wander'
  }

  private createSegmentBody(pos: THREE.Vector3, slot: PlayerSlot): RAPIER.RigidBody {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setLinearDamping(LINEAR_DAMPING)
        .lockRotations()
        .setCcdEnabled(true),
    )
    // Frictionless against the ground (combine rule Min) — otherwise dragging
    // the whole chain under strong gravity grinds the worm to a halt. Linear
    // damping does the stopping instead.
    this.world.createCollider(
      RAPIER.ColliderDesc.ball(SEGMENT_RADIUS)
        .setContactSkin(0.05)
        .setFriction(0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0)
        .setCollisionGroups(wormCollisionGroups(slot)),
      body,
    )
    return body
  }

  private linkSegments(a: RAPIER.RigidBody, b: RAPIER.RigidBody): RAPIER.ImpulseJoint {
    return this.world.createImpulseJoint(
      RAPIER.JointData.rope(SEGMENT_SPACING, _zero, _zero),
      a,
      b,
      true,
    )
  }

  setInput(id: string, dx: number, dy: number): void {
    const worm = this.worms.get(id)
    if (!worm || !worm.alive) return
    worm.input.dx = Math.max(-1, Math.min(1, dx))
    worm.input.dy = Math.max(-1, Math.min(1, dy))
  }

  /** Remove a worm's physics objects. Used for both death and disconnect. */
  killWorm(id: string, notify: boolean, cause: DeathCause = 'starved'): void {
    const worm = this.worms.get(id)
    if (!worm || !worm.alive) return
    worm.alive = false
    worm.energy = 0
    worm.finalScore = worm.bodies.length
    // Crash sites become feeding grounds — except a just-respawned bot (so it
    // can't be farmed by repeated kills).
    if (notify && this.runningTicks >= worm.noLootUntilTick) this.dropCorpseFood(worm)
    for (const joint of worm.joints) this.world.removeImpulseJoint(joint, true)
    for (const body of worm.bodies) this.world.removeRigidBody(body)
    worm.joints = []
    worm.bodies = []
    // Single-player bots come back after a timeout so there's always opposition.
    const bot = this.bots.get(id)
    if (bot) bot.respawnAtTick = this.runningTicks + BOT_RESPAWN_TICKS
    if (notify) this.onDied(id, cause)
  }

  removeWorm(id: string): void {
    this.killWorm(id, false)
    this.worms.delete(id)
  }

  aliveCount(): number {
    let n = 0
    for (const w of this.worms.values()) if (w.alive) n++
    return n
  }

  // --- food ------------------------------------------------------------

  private randomDir(): THREE.Vector3 {
    // Rejection-sample a uniform direction from the seeded PRNG.
    for (;;) {
      const v = new THREE.Vector3(this.rng() * 2 - 1, this.rng() * 2 - 1, this.rng() * 2 - 1)
      const len = v.length()
      if (len > 0.05 && len <= 1) return v.divideScalar(len)
    }
  }

  /** Random surface food spot that isn't buried in a boulder. */
  private randomFoodSpot(): THREE.Vector3 {
    for (let tries = 0; tries < 30; tries++) {
      const dir = this.randomDir()
      const pos = surfacePoint(this.planet, dir).addScaledVector(dir, 1.6)
      const blocked = generateRocks(this.planet).some(
        (r) => pos.distanceTo(_v3.set(r.x, r.y, r.z)) < r.radius + 2,
      )
      if (!blocked) return pos
    }
    const dir = this.randomDir()
    return surfacePoint(this.planet, dir).addScaledVector(dir, 1.6)
  }

  private foodLifetime(): number {
    return FOOD_LIFETIME_MIN_TICKS + Math.floor(this.rng() * FOOD_LIFETIME_VAR_TICKS)
  }

  private rollFoodKind(): ServerFood['kind'] {
    const r = this.rng()
    if (r < GOLD_CHANCE) return 'gold'
    if (r < GOLD_CHANCE + BOOST_CHANCE) return 'boost'
    return 'normal'
  }

  private foodExpiry(kind: ServerFood['kind']): number {
    // Golden food is a jackpot on a short fuse.
    const life = this.foodLifetime()
    return this.runningTicks + (kind === 'gold' ? Math.floor(life / 2) : life)
  }

  private spawnFood(): void {
    const pos = this.randomFoodSpot()
    const id = `f${this.foodCounter++}`
    const kind = this.rollFoodKind()
    this.food.set(id, {
      id,
      pos,
      kind,
      active: true,
      respawnAtTick: 0,
      expiresAtTick: this.foodExpiry(kind),
    })
  }

  private relocateFood(item: ServerFood): void {
    item.pos = this.randomFoodSpot()
    item.kind = this.rollFoodKind()
    item.active = true
    item.expiresAtTick = this.foodExpiry(item.kind)
  }

  /** A dying worm leaves a trail of food along its body. */
  private dropCorpseFood(worm: ServerWorm): void {
    for (let i = 0; i < worm.bodies.length; i += 2) {
      const p = worm.bodies[i].translation()
      const id = `f${this.foodCounter++}`
      this.food.set(id, {
        id,
        pos: new THREE.Vector3(p.x, p.y, p.z),
        kind: 'normal',
        active: true,
        respawnAtTick: 0,
        expiresAtTick: this.foodExpiry('normal'),
      })
    }
  }

  // --- meteors -----------------------------------------------------------

  /** Random land point for an impact (burned water would look odd). */
  private meteorTarget(): THREE.Vector3 {
    for (let tries = 0; tries < 40; tries++) {
      const dir = this.randomDir()
      if (this.planet.height(dir.x, dir.y, dir.z) >= SEA_LEVEL) {
        return surfacePoint(this.planet, dir)
      }
    }
    return surfacePoint(this.planet, this.randomDir())
  }

  /** Create a scorch zone (also the test hook for the drain checks). */
  spawnBurn(pos: THREE.Vector3, radius: number): ServerBurn {
    const burn: ServerBurn = {
      id: `b${this.burnCounter++}`,
      pos: pos.clone(),
      radius,
      expiresAtTick: this.runningTicks + BURN_DURATION_TICKS,
    }
    this.burns.set(burn.id, burn)
    return burn
  }

  private stepMeteors(): void {
    if (this.hazardKind === 'bird') this.stepBirds()
    else this.stepMeteorStrikes()

    // Impact: birds strike a worm directly; meteors leave a scorch zone.
    if (this.pendingImpacts.length > 0) {
      const due = this.pendingImpacts.filter((p) => this.runningTicks >= p.impactTick)
      if (due.length > 0) {
        for (const p of due) {
          if (this.hazardKind === 'bird') this.strikeWorms(p.pos, p.radius)
          else this.spawnBurn(p.pos, p.radius)
        }
        this.pendingImpacts = this.pendingImpacts.filter((p) => this.runningTicks < p.impactTick)
        // Meteors schedule the next strike off the one that just landed.
        if (this.hazardKind !== 'bird') {
          const interval =
            (METEOR_MIN_INTERVAL_TICKS +
              Math.floor(this.rng() * (METEOR_MAX_INTERVAL_TICKS - METEOR_MIN_INTERVAL_TICKS))) *
            (this.mods.meteorMult ?? 1)
          this.nextMeteorTick = this.runningTicks + interval
        }
      }
    }
    // Heal expired scorches.
    for (const burn of this.burns.values()) {
      if (this.runningTicks >= burn.expiresAtTick) this.burns.delete(burn.id)
    }
  }

  /** Birds: each wave drops a flock (rarely a big swarm), and waves overlap. */
  private stepBirds(): void {
    if (this.runningTicks < this.nextMeteorTick) return
    const swarm = this.rng() < BIRD_SWARM_CHANCE
    const [lo, hi] = swarm ? [BIRD_SWARM_MIN, BIRD_SWARM_MAX] : [BIRD_FLOCK_MIN, BIRD_FLOCK_MAX]
    const count = lo + Math.floor(this.rng() * (hi - lo + 1))
    for (let i = 0; i < count; i++) {
      const pos = this.meteorTarget()
      const jitter = Math.floor(this.rng() * BIRD_IMPACT_JITTER_TICKS)
      const warning = BIRD_WARNING_TICKS + jitter
      this.pendingImpacts.push({ pos, radius: BIRD_RADIUS, impactTick: this.runningTicks + warning })
      this.onMeteor(pos.x, pos.y, pos.z, BIRD_RADIUS, warning * 50, 'bird')
    }
    // Schedule the next wave now (announce time) so flocks can overlap.
    this.nextMeteorTick =
      this.runningTicks +
      BIRD_MIN_INTERVAL_TICKS +
      Math.floor(this.rng() * (BIRD_MAX_INTERVAL_TICKS - BIRD_MIN_INTERVAL_TICKS))
  }

  /** Meteors: at most one telegraphed strike in flight at a time. */
  private stepMeteorStrikes(): void {
    if (this.pendingImpacts.length > 0 || this.runningTicks < this.nextMeteorTick) return
    const pos = this.meteorTarget()
    const radius = BURN_MIN_RADIUS + this.rng() * (BURN_MAX_RADIUS - BURN_MIN_RADIUS)
    this.pendingImpacts.push({
      pos,
      radius,
      impactTick: this.runningTicks + METEOR_WARNING_TICKS,
    })
    this.onMeteor(pos.x, pos.y, pos.z, radius, METEOR_WARNING_TICKS * 50, 'meteor')
  }

  /** A bird hits home: any worm whose head sits within `radius` of the impact
   * loses a big chunk of energy (and starves out if that empties the bar). */
  strikeWorms(pos: THREE.Vector3, radius: number): void {
    const r2 = radius * radius
    for (const worm of this.worms.values()) {
      if (!worm.alive || worm.bodies.length === 0) continue
      const head = worm.bodies[0].translation()
      const dx = pos.x - head.x
      const dy = pos.y - head.y
      const dz = pos.z - head.z
      if (dx * dx + dy * dy + dz * dz >= r2) continue
      worm.energy -= BIRD_HIT_ENERGY
      if (worm.energy <= 0) this.killWorm(worm.id, true, 'starved')
    }
  }

  private headInBurn(worm: ServerWorm): boolean {
    if (this.burns.size === 0 || worm.bodies.length === 0) return false
    const head = worm.bodies[0].translation()
    for (const burn of this.burns.values()) {
      const dx = burn.pos.x - head.x
      const dy = burn.pos.y - head.y
      const dz = burn.pos.z - head.z
      if (dx * dx + dy * dy + dz * dz < burn.radius * burn.radius) return true
    }
    return false
  }

  // --- tick ------------------------------------------------------------

  step(dt: number, running: boolean, tick: number): void {
    if (running) {
      this.runningTicks++
      this.stepMeteors()
      this.updateBots() // set bot inputs before forces consume them
    }

    for (const worm of this.worms.values()) {
      if (!worm.alive) continue
      this.applyForces(worm, dt, running)
    }

    // Ram check runs BEFORE integration: a head-on collision response would
    // zero the approach velocity within the step, hiding the ram intent.
    if (running) this.checkRamDeaths()

    this.world.step()

    if (running) {
      for (const worm of this.worms.values()) {
        if (!worm.alive) continue
        this.checkEating(worm, tick)
        this.checkBushes(worm)
        this.applyGrowth(worm)
        // Hungry growth: longer worms burn energy faster. Hazard multiplier:
        // scorched ground beats water; only the strongest applies.
        worm.inBurn = this.headInBurn(worm)
        let drain =
          ENERGY_DRAIN_PER_S +
          Math.max(0, worm.bodies.length - START_SEGMENTS) * ENERGY_DRAIN_PER_SEGMENT
        if (worm.inBurn) drain *= BURN_DRAIN_MULT
        else if (worm.inWater) drain *= WATER_DRAIN_MULT
        // World modifier: scorching worlds (Dunes) sap energy faster.
        drain *= this.mods.drainMult ?? 1
        worm.energy -= drain * dt
        if (worm.energy <= 0) this.killWorm(worm.id, true, 'starved')
      }
      this.expireSpawnProtection()
      this.respawnBots()
    }

    // Expire uneaten food once its lifetime runs out (only while running).
    if (running) {
      for (const item of this.food.values()) {
        if (item.active && this.runningTicks >= item.expiresAtTick) {
          item.active = false
          item.respawnAtTick = tick + FOOD_RESPAWN_TICKS
        }
      }
    }

    const target = Math.max(
      FOOD_MIN,
      FOOD_COUNT - Math.floor(this.runningTicks / FOOD_DECAY_INTERVAL_TICKS),
    )
    let active = 0
    for (const item of this.food.values()) if (item.active) active++
    for (const item of this.food.values()) {
      if (item.active || tick < item.respawnAtTick) continue
      if (active >= target) {
        this.food.delete(item.id) // retired: scarcity ramps up over the round
      } else {
        this.relocateFood(item)
        active++
      }
    }
  }

  /** Drive each bot's input by scoring a fan of candidate headings. */
  private updateBots(): void {
    if (this.bots.size === 0) return

    // Project (to - head) onto the tangent plane at the head; null if degenerate.
    const tangentTo = (out: THREE.Vector3, tx: number, ty: number, tz: number) => {
      out.set(tx - _bHead.x, ty - _bHead.y, tz - _bHead.z)
      out.addScaledVector(_bNormal, -out.dot(_bNormal))
      return out.lengthSq() > 1e-6 ? out.normalize() : null
    }

    for (const bot of this.bots.values()) {
      const worm = this.worms.get(bot.id)
      if (!worm || !worm.alive || worm.bodies.length === 0) continue
      // Idle during the respawn grace period (input left at 0).
      if (this.runningTicks < worm.spawnProtectedUntil) {
        worm.input.dx = 0
        worm.input.dy = 0
        continue
      }
      const w = BOT_WEIGHTS[bot.type]
      const ht = worm.bodies[0].translation()
      _bHead.set(ht.x, ht.y, ht.z)
      _bNormal.copy(_bHead).normalize()

      // Re-roll the wander bias periodically; keep it tangent.
      if (this.runningTicks >= bot.rewanderTick) {
        _b1.set(this.rng() * 2 - 1, this.rng() * 2 - 1, this.rng() * 2 - 1)
        _b1.addScaledVector(_bNormal, -_b1.dot(_bNormal))
        if (_b1.lengthSq() > 1e-6) bot.wander.copy(_b1).normalize()
        bot.rewanderTick = this.runningTicks + BOT_REWANDER_TICKS
      }
      bot.wander.addScaledVector(_bNormal, -bot.wander.dot(_bNormal))
      if (bot.wander.lengthSq() > 1e-6) bot.wander.normalize()

      // Nearest food (hunters value gold/boost more).
      let bestFood: ServerFood | null = null
      let bestFoodScore = Infinity
      for (const item of this.food.values()) {
        if (!item.active) continue
        const dx = item.pos.x - _bHead.x
        const dy = item.pos.y - _bHead.y
        const dz = item.pos.z - _bHead.z
        let d2 = dx * dx + dy * dy + dz * dz
        if (bot.type === 'hunt' && item.kind !== 'normal') d2 /= 2.25
        if (d2 < bestFoodScore) {
          bestFoodScore = d2
          bestFood = item
        }
      }
      const foodDir = bestFood ? tangentTo(_b2, bestFood.pos.x, bestFood.pos.y, bestFood.pos.z) : null
      const foodVec = foodDir ? _b2.clone() : null

      // Intercept: lead ahead of the human player (hunters only).
      let interceptVec: THREE.Vector3 | null = null
      if (w.intercept > 0) {
        for (const other of this.worms.values()) {
          if (!other.alive || this.bots.has(other.id) || other.bodies.length === 0) continue
          const ph = other.bodies[0].translation()
          const lead = _b3
            .set(ph.x, ph.y, ph.z)
            .addScaledVector(other.heading, 8)
          const d = tangentTo(_b3, lead.x, lead.y, lead.z)
          if (d) interceptVec = _b3.clone()
          break
        }
      }

      // Nearest threatening segment of another worm.
      let threatVec: THREE.Vector3 | null = null
      let threatProx = 0
      if (w.worm > 0) {
        let minD2 = BOT_WORM_AVOID_RANGE * BOT_WORM_AVOID_RANGE
        let tx = 0
        let ty = 0
        let tz = 0
        let found = false
        for (const other of this.worms.values()) {
          if (other.id === bot.id || !other.alive) continue
          for (const body of other.bodies) {
            const p = body.translation()
            const dx = p.x - _bHead.x
            const dy = p.y - _bHead.y
            const dz = p.z - _bHead.z
            const d2 = dx * dx + dy * dy + dz * dz
            if (d2 < minD2) {
              minD2 = d2
              tx = p.x
              ty = p.y
              tz = p.z
              found = true
            }
          }
        }
        if (found) {
          const d = tangentTo(_b4, tx, ty, tz)
          if (d) {
            threatVec = _b4.clone()
            threatProx = 1 - Math.sqrt(minD2) / BOT_WORM_AVOID_RANGE
          }
        }
      }

      // Score the candidate headings; steer toward the best.
      let bestAngle = 0
      let bestScore = -Infinity
      for (const a of BOT_CANDIDATE_ANGLES) {
        _bCand.copy(worm.heading).applyAxisAngle(_bNormal, a)
        if (_bCand.lengthSq() < 1e-6) continue
        _bCand.normalize()
        let s = w.wander * _bCand.dot(bot.wander)
        if (foodVec) s += w.food * _bCand.dot(foodVec)
        if (interceptVec) s += w.intercept * _bCand.dot(interceptVec)
        if (threatVec) s -= w.worm * Math.max(0, _bCand.dot(threatVec)) * threatProx
        if (w.hazard > 0) {
          _bLook.copy(_bHead).addScaledVector(_bCand, BOT_LOOKAHEAD)
          const ln = _b1.copy(_bLook).normalize()
          let hazard = this.planet.height(ln.x, ln.y, ln.z) < SEA_LEVEL
          if (!hazard) {
            for (const burn of this.burns.values()) {
              const dx = burn.pos.x - _bLook.x
              const dy = burn.pos.y - _bLook.y
              const dz = burn.pos.z - _bLook.z
              if (dx * dx + dy * dy + dz * dz < burn.radius * burn.radius) {
                hazard = true
                break
              }
            }
          }
          if (hazard) s -= w.hazard
        }
        if (s > bestScore) {
          bestScore = s
          bestAngle = a
        }
      }

      worm.input.dx = Math.max(-1, Math.min(1, -bestAngle * BOT_TURN_GAIN))
      worm.input.dy = w.thrust * (1 - 0.4 * (Math.abs(bestAngle) / 1.05))
    }
  }

  private applyForces(worm: ServerWorm, dt: number, running: boolean): void {
    for (const body of worm.bodies) {
      const p = body.translation()
      const inv = 1 / Math.hypot(p.x, p.y, p.z)
      const m = body.mass()
      body.resetForces(true)
      body.addForce(
        {
          x: -p.x * inv * GRAVITY_ACCEL * m,
          y: -p.y * inv * GRAVITY_ACCEL * m,
          z: -p.z * inv * GRAVITY_ACCEL * m,
        },
        true,
      )
    }

    if (!running) return

    const head = worm.bodies[0]
    const hp = head.translation()
    const normal = _v1.set(hp.x, hp.y, hp.z).normalize()

    // Hazardous rivers: the terrain height function returns 0 on water tiles.
    worm.inWater = this.planet.height(normal.x, normal.y, normal.z) < SEA_LEVEL

    // Keep the heading tangent to the surface.
    worm.heading.addScaledVector(normal, -worm.heading.dot(normal))
    if (worm.heading.lengthSq() < 1e-6) worm.heading.crossVectors(normal, _v2.set(0, 1, 0))
    worm.heading.normalize()

    // Decompose the head's velocity vs the heading: tangential speed, forward
    // component, and the sideways (drift) component we'll grip back.
    const lv0 = head.linvel()
    const radial = lv0.x * normal.x + lv0.y * normal.y + lv0.z * normal.z
    const tx = lv0.x - normal.x * radial
    const ty = lv0.y - normal.y * radial
    const tz = lv0.z - normal.z * radial
    const tangentialSpeed = Math.hypot(tx, ty, tz)
    const fwd = tx * worm.heading.x + ty * worm.heading.y + tz * worm.heading.z

    // Speed-scaled steering: carve at speed, only weak authority when slow.
    if (worm.input.dx !== 0) {
      const turnAuth = Math.min(1, TURN_FLOOR + (1 - TURN_FLOOR) * (tangentialSpeed / TURN_REF_SPEED))
      worm.heading.applyAxisAngle(normal, -worm.input.dx * TURN_RATE * turnAuth * dt).normalize()
    }

    // Drift: bleed the lateral velocity (perpendicular to the new heading)
    // back toward the heading so hard turns slide wide, then regrip.
    const latx = tx - worm.heading.x * fwd
    const laty = ty - worm.heading.y * fwd
    const latz = tz - worm.heading.z * fwd
    // World modifier: icy worlds (Tundra) cut grip so turns slide much wider.
    const gm = head.mass() * LATERAL_GRIP * (this.mods.gripMult ?? 1)
    head.addForce({ x: -latx * gm, y: -laty * gm, z: -latz * gm }, true)

    const boosted = this.runningTicks < worm.boostUntilTick
    let maxSpeed = worm.inWater ? MAX_SPEED * WATER_SPEED_MULT : MAX_SPEED
    if (boosted) maxSpeed *= BOOST_SPEED_MULT

    if (worm.input.dy !== 0) {
      // Thrust scales with total chain mass so top speed stays constant as
      // the worm grows (the head drags every segment behind it).
      let totalMass = 0
      for (const body of worm.bodies) totalMass += body.mass()
      let f = THRUST_ACCEL * totalMass * worm.input.dy
      if (worm.inWater) f *= WATER_THRUST_MULT
      if (boosted) f *= BOOST_THRUST_MULT
      // Governor: fade thrust as the head approaches the cap. Without this
      // the per-tick force impulse integrates well past any velocity clamp.
      // (fwd is the head's forward speed computed above.)
      const along = fwd * Math.sign(worm.input.dy)
      f *= Math.min(1, Math.max(0, 1 - Math.max(0, along) / maxSpeed))
      head.addForce(
        { x: worm.heading.x * f, y: worm.heading.y * f, z: worm.heading.z * f },
        true,
      )
    }
    const lv = head.linvel()
    const speed = Math.hypot(lv.x, lv.y, lv.z)
    if (speed > maxSpeed) {
      const s = maxSpeed / speed
      head.setLinvel({ x: lv.x * s, y: lv.y * s, z: lv.z * s }, true)
    }
  }

  /**
   * Lethal contact: a head driven into another worm's body kills its owner.
   * Requires both proximity and a real approach velocity toward the touched
   * segment, so passive side-by-side contact stays safe. Head-vs-head rams
   * kill both. Deaths are collected first so mutual kills resolve fairly.
   */
  private checkRamDeaths(): void {
    const alive = [...this.worms.values()].filter((w) => w.alive)
    if (alive.length < 2) return
    const doomed: string[] = []

    for (const attacker of alive) {
      // Respawn-protected worms neither ram nor get rammed.
      if (this.runningTicks < attacker.spawnProtectedUntil) continue
      const head = attacker.bodies[0]
      const hp = head.translation()
      const hv = head.linvel()
      let dead = false
      for (const other of alive) {
        if (dead || other.id === attacker.id) continue
        if (this.runningTicks < other.spawnProtectedUntil) continue
        for (const body of other.bodies) {
          const p = body.translation()
          const dx = p.x - hp.x
          const dy = p.y - hp.y
          const dz = p.z - hp.z
          const distSq = dx * dx + dy * dy + dz * dz
          if (distSq > RAM_DISTANCE_SQ || distSq < 1e-9) continue
          const dist = Math.sqrt(distSq)
          const approach = (hv.x * dx + hv.y * dy + hv.z * dz) / dist
          if (approach > RAM_APPROACH_SPEED) {
            doomed.push(attacker.id)
            dead = true
            break
          }
        }
      }
    }

    for (const id of doomed) this.killWorm(id, true, 'crashed')
  }

  private checkEating(worm: ServerWorm, tick: number): void {
    const head = worm.bodies[0].translation()
    for (const item of this.food.values()) {
      if (!item.active) continue
      const dx = item.pos.x - head.x
      const dy = item.pos.y - head.y
      const dz = item.pos.z - head.z
      if (dx * dx + dy * dy + dz * dz < EAT_DISTANCE_SQ) {
        item.active = false
        item.respawnAtTick = tick + FOOD_RESPAWN_TICKS

        // Chained bites within the window build a combo bonus.
        worm.combo =
          this.runningTicks - worm.lastEatTick <= COMBO_WINDOW_TICKS ? worm.combo + 1 : 1
        worm.lastEatTick = this.runningTicks
        const comboBonus = Math.min((worm.combo - 1) * COMBO_BONUS, COMBO_BONUS_MAX)

        let energy = FOOD_ENERGY
        if (item.kind === 'gold') {
          energy = GOLD_ENERGY
          worm.pendingGrowth += GOLD_GROWTH
        } else if (item.kind === 'boost') {
          energy = BOOST_ENERGY
          worm.boostUntilTick = this.runningTicks + BOOST_DURATION_TICKS
        } else {
          worm.pendingGrowth++
        }
        worm.energy = Math.min(ENERGY_MAX, worm.energy + energy + comboBonus)
      }
    }
  }

  /** Head pushing into a bush eats it away — no energy, no growth. */
  private checkBushes(worm: ServerWorm): void {
    if (this.bushes.size === 0) return
    const head = worm.bodies[0].translation()
    for (const bush of this.bushes.values()) {
      const dx = bush.pos.x - head.x
      const dy = bush.pos.y - head.y
      const dz = bush.pos.z - head.z
      if (dx * dx + dy * dy + dz * dz < bush.radius * bush.radius) {
        this.bushes.delete(bush.id)
        this.eatenBushIds.push(bush.id) // poofs client-side; reveals hidden food
      }
    }
  }

  private applyGrowth(worm: ServerWorm): void {
    while (worm.pendingGrowth > 0) {
      worm.pendingGrowth--
      const tail = worm.bodies[worm.bodies.length - 1]
      const prev = worm.bodies[worm.bodies.length - 2] ?? tail
      const tp = tail.translation()
      const pp = prev.translation()
      // Drop the new segment just behind the tail; rope joint reels it in.
      const dir = _v1.set(tp.x - pp.x, tp.y - pp.y, tp.z - pp.z)
      if (dir.lengthSq() < 1e-6) dir.copy(worm.heading).negate()
      dir.normalize()
      const pos = _v2.set(tp.x, tp.y, tp.z).addScaledVector(dir, SEGMENT_SPACING * 0.5)
      const body = this.createSegmentBody(pos, worm.slot)
      worm.bodies.push(body)
      worm.joints.push(this.linkSegments(tail, body))
    }
  }

  // --- snapshots ---------------------------------------------------------

  buildWormStates(): WormState[] {
    const out: WormState[] = []
    for (const worm of this.worms.values()) {
      const segments: SegmentState[] = []
      const n = worm.bodies.length
      for (let i = 0; i < n; i++) {
        const p = worm.bodies[i].translation()
        // Orient each segment along the chain (head uses its heading), with
        // "up" being the surface normal. Convention: -Z faces forward.
        if (i === 0) {
          _v1.copy(worm.heading)
        } else {
          const prev = worm.bodies[i - 1].translation()
          _v1.set(prev.x - p.x, prev.y - p.y, prev.z - p.z)
          if (_v1.lengthSq() < 1e-6) _v1.copy(worm.heading)
        }
        _v2.set(p.x, p.y, p.z).normalize() // up
        _m.lookAt(_zero, _v1, _v2)
        _q.setFromRotationMatrix(_m)
        segments.push({
          x: round2(p.x),
          y: round2(p.y),
          z: round2(p.z),
          qx: round3(_q.x),
          qy: round3(_q.y),
          qz: round3(_q.z),
          qw: round3(_q.w),
        })
      }
      out.push({
        id: worm.id,
        slot: worm.slot,
        name: worm.name,
        segments,
        energy: Math.max(0, Math.round(worm.energy * 10) / 10),
        alive: worm.alive,
        boosted: worm.alive && this.runningTicks < worm.boostUntilTick,
        spawning: worm.alive && this.runningTicks < worm.spawnProtectedUntil,
        score: worm.alive ? n : worm.finalScore,
      })
    }
    return out
  }

  buildEatenBushes(): string[] {
    return this.eatenBushIds
  }

  buildBurnStates(): BurnState[] {
    const out: BurnState[] = []
    for (const burn of this.burns.values()) {
      out.push({
        id: burn.id,
        x: round2(burn.pos.x),
        y: round2(burn.pos.y),
        z: round2(burn.pos.z),
        radius: round2(burn.radius),
      })
    }
    return out
  }

  buildFoodStates(): FoodState[] {
    const out: FoodState[] = []
    for (const item of this.food.values()) {
      if (!item.active) continue
      out.push({
        id: item.id,
        x: round2(item.pos.x),
        y: round2(item.pos.y),
        z: round2(item.pos.z),
        kind: item.kind,
      })
    }
    return out
  }
}
