// Worm rendering: server segment positions become control points of a
// CatmullRomCurve3, skinned with a TubeGeometry rebuilt each frame — one
// smooth continuous body with ring grooves, a tapered tail and a bulbous
// head with eye bumps. Control points lerp toward the latest server
// snapshot for smooth 20Hz -> 60fps interpolation.
import * as THREE from 'three'
import { CRITICAL_ENERGY, WORM_COLORS } from './palette'
import type { PlayerSlot, WormState } from '../shared/protocol'

const LERP = 0.3
// Matches the server's SEGMENT_RADIUS (1.4) with a hair of visual overlap.
const BASE_RADIUS = 1.45
const HEAD_SCALE = 3.4
const RADIAL_SEGMENTS = 10
const TUBULAR_PER_SEGMENT = 6
// Visual path smoothing: pull interior control points toward their neighbors'
// midpoint to straighten the body's side-to-side wiggle (purely cosmetic).
const SMOOTH = 0.32
const SMOOTH_ITERS = 2

const EYE_GEO = new THREE.SphereGeometry(0.11, 8, 6)
const PUPIL_GEO = new THREE.SphereGeometry(0.05, 6, 5)
const BUMP_GEO = new THREE.SphereGeometry(0.17, 8, 6)
const EYE_MAT = new THREE.MeshLambertMaterial({ color: 0xfff6ee })
const PUPIL_MAT = new THREE.MeshLambertMaterial({ color: 0x1a120e })

const _target = new THREE.Vector3()
const _quat = new THREE.Quaternion()
const _center = new THREE.Vector3()
const _v = new THREE.Vector3()
const _mid = new THREE.Vector3()

const SWALLOW_DURATION = 1100 // ms for the bulge to travel head -> tail
const DEATH_DURATION = 900 // ms: flash, deflate, sink, fade
// Matches the HUD energy bar's pw-critical CSS animation cadence.
const CRITICAL_BLINK_MS = 700
const CRITICAL_COLOR = new THREE.Color('#FF3B30')
// One-shot damage flash when a bird strikes (a sudden big energy drop).
const HIT_FLASH_MS = 280
const HIT_ENERGY_DROP = 20 // a one-tick drop this big = a bird hit (hit is -40)
const BOOST_COLOR = new THREE.Color('#7FE8FF')
const SPAWN_COLOR = new THREE.Color('#CFFBFF')

/**
 * Radius multiplier along the body: slight bulge behind the head, ring
 * grooves over the trunk, tail rounding off in a dome — plus a traveling
 * "swallow" bulge for each recently eaten food (positions in 0..1).
 */
function radiusProfile(t: number, grooves: number, swallows: number[]): number {
  const bulge = 0.32 * Math.exp(-(((t - 0.07) / 0.09) ** 2))
  // Körper bleibt lang dick; nur das letzte Stück rundet sich als Kuppel ab.
  const tailStart = 0.82
  const u = THREE.MathUtils.clamp((t - tailStart) / (1 - tailStart), 0, 1)
  const taper = Math.sqrt(1 - u * u) // Viertelkreis → rundes Schwanzende
  const grooveFade =
    THREE.MathUtils.smoothstep(t, 0.04, 0.14) * (1 - THREE.MathUtils.smoothstep(t, 0.7, 0.95))
  const groove = 0.07 * Math.sin(t * grooves * Math.PI * 2) * grooveFade
  let swallow = 0
  for (const s of swallows) {
    swallow += 0.45 * Math.exp(-(((t - s) / 0.06) ** 2))
  }
  return (1 + bulge + groove + swallow) * taper
}

export class WormView {
  readonly group = new THREE.Group()
  private points: THREE.Vector3[] = []
  /** Smoothed copy of `points` used only for the rendered curve. */
  private smooth: THREE.Vector3[] = []
  private readonly tube: THREE.Mesh
  private readonly head: THREE.Group
  private readonly skin: THREE.MeshPhongMaterial
  private readonly baseEmissive: THREE.Color
  /** Start timestamps (ms) of in-flight swallow animations. */
  private eatTimes: number[] = []
  /** Death animation state: set on the alive -> dead transition. */
  private wasAlive = false
  private deathStart: number | null = null
  private deathPoints: THREE.Vector3[] = []
  /** Energy last seen + start of the current hit-flash (sudden drop = bird hit). */
  private lastEnergy = Number.NaN
  private hitFlashStart: number | null = null

  constructor(parent: THREE.Object3D, slot: PlayerSlot, isMine: boolean) {
    const color = new THREE.Color(WORM_COLORS[slot])
    this.skin = new THREE.MeshPhongMaterial({
      color,
      shininess: 26,
      specular: new THREE.Color('#5a3325'),
    })
    // The local player's worm is highlighted with a subtle glow.
    if (isMine) this.skin.emissive = color.clone().multiplyScalar(0.18)
    this.baseEmissive = this.skin.emissive.clone()

    this.tube = new THREE.Mesh(new THREE.BufferGeometry(), this.skin)
    this.tube.frustumCulled = false // geometry changes every frame
    this.group.add(this.tube)

    this.head = this.buildHead()
    this.head.scale.setScalar(HEAD_SCALE)
    this.group.add(this.head)
    parent.add(this.group)
  }

  /** Bulbous head cap: skin sphere + eye bumps with eyes. -Z faces forward. */
  private buildHead(): THREE.Group {
    const head = new THREE.Group()
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.56, 12, 10), this.skin)
    skull.scale.set(1, 0.95, 1.1)
    head.add(skull)
    for (const side of [-1, 1]) {
      const bump = new THREE.Mesh(BUMP_GEO, this.skin)
      bump.position.set(side * 0.24, 0.34, -0.3)
      const eye = new THREE.Mesh(EYE_GEO, EYE_MAT)
      eye.position.set(side * 0.02, 0.06, -0.12)
      const pupil = new THREE.Mesh(PUPIL_GEO, PUPIL_MAT)
      pupil.position.set(0, 0.01, -0.08)
      eye.add(pupil)
      bump.add(eye)
      head.add(bump)
    }
    return head
  }

  /** Worm head position in world space (for camera follow). */
  headWorldPosition(out: THREE.Vector3): THREE.Vector3 | null {
    if (this.points.length === 0) return null
    return this.head.getWorldPosition(out)
  }

  /** Head position in planet-local coordinates (for eat attribution). */
  headLocalPosition(): THREE.Vector3 | null {
    return this.points[0] ?? null
  }

  /** Kick off the crunch: head pulse + bulge traveling down the body. */
  triggerEat(): void {
    this.eatTimes.push(performance.now())
    if (this.eatTimes.length > 4) this.eatTimes.shift()
  }

  update(state: WormState): void {
    // A sudden big energy drop means a bird struck this worm — flash it red.
    // (Tracked before the dead-worm return so it survives death/respawn.)
    if (!Number.isNaN(this.lastEnergy) && state.energy <= this.lastEnergy - HIT_ENERGY_DROP) {
      this.hitFlashStart = performance.now()
    }
    this.lastEnergy = state.energy

    if (!state.alive || state.segments.length === 0) {
      this.updateDeath()
      return
    }
    this.group.visible = true
    this.wasAlive = true
    if (this.deathStart !== null) this.resetDeath() // revived (round reset)

    // Sync control point count; new points appear at the tail.
    const segs = state.segments
    while (this.points.length < segs.length) {
      const seg = segs[this.points.length]
      this.points.push(new THREE.Vector3(seg.x, seg.y, seg.z))
    }
    this.points.length = segs.length

    for (let i = 0; i < segs.length; i++) {
      this.points[i].lerp(_target.set(segs[i].x, segs[i].y, segs[i].z), LERP)
    }

    // Progress of each swallow bulge along the body (drop finished ones).
    const now = performance.now()
    this.eatTimes = this.eatTimes.filter((t0) => now - t0 < SWALLOW_DURATION)
    const swallows = this.eatTimes.map((t0) => (now - t0) / SWALLOW_DURATION)

    this.rebuildTube(swallows, 1, this.buildSmoothed())

    const head = segs[0]
    this.head.position.copy(this.points[0])
    this.head.quaternion.slerp(_quat.set(head.qx, head.qy, head.qz, head.qw), LERP)
    // Quick chomp: the head pops while the bulge is still right behind it.
    let headPulse = 0
    for (const s of swallows) headPulse = Math.max(headPulse, Math.exp(-((s / 0.18) ** 2)))
    this.head.scale.setScalar(HEAD_SCALE * (1 + 0.22 * headPulse))

    // Respawn grace: materialize translucent with a cyan-white shimmer.
    if (state.spawning) {
      this.skin.transparent = true
      const pulse = 0.5 + 0.5 * Math.sin(now / 120)
      this.skin.opacity = 0.3 + 0.4 * pulse
      this.skin.emissive.copy(this.baseEmissive).lerp(SPAWN_COLOR, 0.4 + 0.3 * pulse)
      return
    }
    if (this.skin.transparent) {
      this.skin.transparent = false
      this.skin.opacity = 1
    }

    // A fresh bird hit blinks red briefly (same red as the low-energy warning),
    // taking priority; then the critical pulse / boost shimmer / normal look.
    const hitAge = this.hitFlashStart === null ? Infinity : now - this.hitFlashStart
    if (hitAge < HIT_FLASH_MS) {
      const p = hitAge / HIT_FLASH_MS // 0..1
      const pulse = (0.5 + 0.5 * Math.sin(p * Math.PI * 4)) * (1 - p) // 2 quick blinks, fading
      this.skin.emissive.copy(this.baseEmissive).lerp(CRITICAL_COLOR, 0.25 + 0.75 * pulse)
    } else if (state.energy < CRITICAL_ENERGY) {
      const pulse = 0.5 + 0.5 * Math.sin((now / CRITICAL_BLINK_MS) * Math.PI * 2)
      this.skin.emissive.copy(this.baseEmissive).lerp(CRITICAL_COLOR, pulse * 0.55)
    } else if (state.boosted) {
      const shimmer = 0.35 + 0.2 * Math.sin(now / 90)
      this.skin.emissive.copy(this.baseEmissive).lerp(BOOST_COLOR, shimmer)
    } else {
      this.skin.emissive.copy(this.baseEmissive)
    }
  }

  /** Flash, then deflate + sink + fade over DEATH_DURATION, then hide. */
  private updateDeath(): void {
    if (this.wasAlive && this.points.length >= 2 && this.deathStart === null) {
      this.wasAlive = false
      this.deathStart = performance.now()
      this.deathPoints = this.points.map((p) => p.clone())
      this.skin.transparent = true
    }
    if (this.deathStart === null) {
      this.group.visible = false
      return
    }
    const p = (performance.now() - this.deathStart) / DEATH_DURATION
    if (p >= 1) {
      this.group.visible = false
      return
    }
    this.group.visible = true

    // Body sinks into the ground while the tube deflates.
    for (let i = 0; i < this.points.length && i < this.deathPoints.length; i++) {
      const base = this.deathPoints[i]
      this.points[i].copy(base).addScaledVector(_target.copy(base).normalize(), -p * 1.2)
    }
    this.rebuildTube([], 1 - p)
    this.head.scale.setScalar(HEAD_SCALE * Math.max(1 - p, 0.01))
    this.head.position.copy(this.points[0])

    // Brief white flash at the moment of death, then fade out.
    const flash = Math.max(0, 1 - p * 4)
    this.skin.emissive.copy(this.baseEmissive).addScalar(flash * 0.7)
    this.skin.opacity = 1 - p * p
  }

  private resetDeath(): void {
    this.deathStart = null
    this.deathPoints = []
    this.skin.transparent = false
    this.skin.opacity = 1
    this.skin.emissive.copy(this.baseEmissive)
    this.head.scale.setScalar(HEAD_SCALE)
  }

  /** Laplacian-smoothed copy of the control points (interior only; ends fixed). */
  private buildSmoothed(): THREE.Vector3[] {
    const n = this.points.length
    while (this.smooth.length < n) this.smooth.push(new THREE.Vector3())
    this.smooth.length = n
    for (let i = 0; i < n; i++) this.smooth[i].copy(this.points[i])
    for (let it = 0; it < SMOOTH_ITERS; it++) {
      for (let i = 1; i < n - 1; i++) {
        _mid.copy(this.smooth[i - 1]).add(this.smooth[i + 1]).multiplyScalar(0.5)
        this.smooth[i].lerp(_mid, SMOOTH)
      }
    }
    return this.smooth
  }

  private rebuildTube(swallows: number[], deathScale = 1, pts: THREE.Vector3[] = this.points): void {
    if (pts.length < 2) return
    // Centripetal Catmull-Rom avoids the cusps/overshoot that exaggerate wiggle.
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal')
    const tubular = Math.max(this.points.length * TUBULAR_PER_SEGMENT, 32)
    const geo = new THREE.TubeGeometry(curve, tubular, BASE_RADIUS, RADIAL_SEGMENTS, false)

    // Re-scale every cross-section ring around its curve point to apply the
    // bulge/groove/taper profile (TubeGeometry itself is constant-radius).
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const ringVerts = RADIAL_SEGMENTS + 1
    const grooves = this.points.length * 1.2
    for (let r = 0; r <= tubular; r++) {
      const t = r / tubular
      curve.getPointAt(t, _center)
      const factor = radiusProfile(t, grooves, swallows) * deathScale
      for (let k = 0; k < ringVerts; k++) {
        const i = r * ringVerts + k
        _v.fromBufferAttribute(pos, i).sub(_center).multiplyScalar(factor).add(_center)
        pos.setXYZ(i, _v.x, _v.y, _v.z)
      }
    }
    geo.computeVertexNormals()

    this.tube.geometry.dispose()
    this.tube.geometry = geo
  }

  dispose(): void {
    this.group.removeFromParent()
    this.tube.geometry.dispose()
    this.skin.dispose()
    this.points = []
  }
}
