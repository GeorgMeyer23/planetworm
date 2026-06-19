// Entry point: scene bootstrap, input capture, network wiring, render loop.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { createPlanet } from './Planet'
import { WormView } from './Worm'
import { FoodField } from './Food'
import { BushField } from './Bush'
import { NetworkClient } from './NetworkClient'
import { UI } from './UI'
import { GameAudio } from './Audio'
import { TICK_MS, type JoinMode, type StateMsg, type WormState } from '../shared/protocol'
import { WORLDS, DEFAULT_WORLD, makeWorld, worldById } from '../shared/planet'

// --- renderer / scene --------------------------------------------------

const container = document.getElementById('app')!
const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
container.appendChild(renderer.domElement)

const scene = new THREE.Scene()
scene.background = new THREE.Color('#03040a')

const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.1,
  1500,
)
camera.position.set(0, 0, 120)

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

// Three-point lighting for the Lambert/Phong props (terrain has its own
// shader with matching uniforms): warm sun, cool blue space-rim, soft fill.
const sun = new THREE.DirectionalLight('#FFE3B8', 3.0)
sun.position.set(100, 80, 60)
scene.add(sun)
const rim = new THREE.DirectionalLight('#4D7BFF', 1.35)
rim.position.set(-90, -30, -90)
scene.add(rim)
scene.add(new THREE.AmbientLight('#535E7E', 1.05))

// Three-layer starfield: faint distant dust, brighter near stars with color
// tints, and a tilted Milky Way band.
function starLayer(
  count: number,
  size: number,
  opacity: number,
  place: (out: THREE.Vector3) => void,
  tints?: THREE.Color[],
): THREE.Points {
  const positions = new Float32Array(count * 3)
  const colors = tints ? new Float32Array(count * 3) : null
  const v = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    place(v)
    positions.set([v.x, v.y, v.z], i * 3)
    if (colors && tints) {
      const c = tints[Math.floor(Math.random() * tints.length)]
      colors.set([c.r, c.g, c.b], i * 3)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mat = new THREE.PointsMaterial({
    size,
    sizeAttenuation: false,
    transparent: true,
    opacity,
    depthWrite: false,
    vertexColors: !!colors,
    color: colors ? 0xffffff : 0xdde4ff,
  })
  return new THREE.Points(geo, mat)
}

{
  const shell = (min: number, max: number) => (out: THREE.Vector3) =>
    out.randomDirection().multiplyScalar(min + Math.random() * (max - min))
  // Layer 1: distant dust.
  scene.add(starLayer(7000, 0.6, 0.55, shell(350, 700)))
  // Layer 2: brighter foreground stars with subtle tints.
  scene.add(
    starLayer(1600, 1.6, 0.9, shell(250, 600), [
      new THREE.Color('#FFFFFF'),
      new THREE.Color('#CFE0FF'),
      new THREE.Color('#FFE7C4'),
    ]),
  )
  // Layer 3: Milky Way — directions squashed toward a tilted plane.
  const bandNormal = new THREE.Vector3(0.35, 1, 0.25).normalize()
  scene.add(
    starLayer(
      6000,
      0.9,
      0.5,
      (out) => {
        out.randomDirection()
        out.addScaledVector(bandNormal, -out.dot(bandNormal) * (1 - Math.random() * 0.25))
        out.normalize().multiplyScalar(380 + Math.random() * 250)
      },
      [
        new THREE.Color('#E8EDFF'),
        new THREE.Color('#C9D4FF'),
        new THREE.Color('#E5D5F5'),
        new THREE.Color('#FFF2DC'),
      ],
    ),
  )
}

// Atmospheric edge glow: a camera-facing ring hugging the planet silhouette.
const atmosphere = new THREE.Mesh(
  new THREE.RingGeometry(46, 100, 96),
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { glowColor: { value: new THREE.Color('#3D7BFF') } },
    vertexShader: `varying vec2 vPos;
      void main() {
        vPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `uniform vec3 glowColor;
      varying vec2 vPos;
      void main() {
        float r = length(vPos);
        float a = smoothstep(48.0, 54.0, r) * (1.0 - smoothstep(54.5, 98.0, r));
        gl_FragColor = vec4(glowColor, a * 0.28);
      }`,
  }),
)
scene.add(atmosphere)

// Orbital rocks for depth and scale: displaced icosahedra slowly circling
// the planet on individual tilted orbits, each tumbling on its own axis.
interface OrbitalRock {
  mesh: THREE.Mesh
  e1: THREE.Vector3 // orbit plane basis
  e2: THREE.Vector3
  radius: number
  speed: number // rad/s around the planet
  phase: number
  spin: THREE.Vector3 // self-rotation rad/s per axis
}

function makeRockGeometry(size: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(size, 1)
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    // Deterministic per-position jitter so duplicated face vertices stay welded.
    const n = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719) * 43758.5453
    v.multiplyScalar(0.78 + (n - Math.floor(n)) * 0.45)
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()
  return geo
}

/** Low-poly mini planet: flat-shaded sphere with per-face palette jitter. */
function makeMiniPlanetMesh(radius: number, palette: [string, string]): THREE.Mesh {
  const geo = new THREE.IcosahedronGeometry(radius, 2)
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const colors = new Float32Array(pos.count * 3)
  const base = new THREE.Color(palette[0])
  const accent = new THREE.Color(palette[1])
  const c = new THREE.Color()
  for (let f = 0; f < pos.count; f += 3) {
    c.copy(base).lerp(accent, Math.random()).multiplyScalar(0.92 + Math.random() * 0.16)
    for (let v = 0; v < 3; v++) colors.set([c.r, c.g, c.b], (f + v) * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return new THREE.Mesh(
    geo,
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  )
}

const ROCK_SHADES = ['#8B9184', '#7E8276', '#99948B', '#6F7568']
const MINI_PLANET_PALETTES: [string, string][] = [
  ['#D98E4A', '#A35B2E'], // desert
  ['#BFE3EE', '#7FB8D4'], // ice
  ['#9B7FD4', '#6A4FA8'], // violet gas
  ['#73B95A', '#3F7A4E'], // mossy
]

function randomOrbit(mesh: THREE.Mesh, radius: number, speedScale: number, spin: number): OrbitalRock {
  // Random tilted orbit plane through the planet center.
  const normal = new THREE.Vector3().randomDirection()
  const e1 = new THREE.Vector3()
    .crossVectors(normal, Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0))
    .normalize()
  const e2 = new THREE.Vector3().crossVectors(normal, e1)
  scene.add(mesh)
  return {
    mesh,
    e1,
    e2,
    radius,
    // Farther bodies drift slower, with a touch of variance.
    speed: speedScale * (0.9 + Math.random() * 0.6) * (4 / radius),
    phase: Math.random() * Math.PI * 2,
    spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
      .multiplyScalar(spin),
  }
}

const orbitalBodies: OrbitalRock[] = []

// Rocks: a loose two-shell belt.
for (let i = 0; i < 22; i++) {
  const size = 1.2 + Math.random() * 5
  const mesh = new THREE.Mesh(
    makeRockGeometry(size),
    new THREE.MeshLambertMaterial({
      color: ROCK_SHADES[i % ROCK_SHADES.length],
      flatShading: true,
    }),
  )
  const radius = i % 2 === 0 ? 105 + Math.random() * 90 : 200 + Math.random() * 110
  orbitalBodies.push(randomOrbit(mesh, radius, 1, 0.6))
}

// Small planets: bigger, farther out, statelier.
MINI_PLANET_PALETTES.forEach((palette, i) => {
  const radius = 9 + Math.random() * 7
  const mesh = makeMiniPlanetMesh(radius, palette)
  if (i === 0) {
    // One gets a thin tilted ring.
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 1.5, radius * 2.1, 40),
      new THREE.MeshBasicMaterial({
        color: '#D9C9A0',
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      }),
    )
    ring.rotation.x = Math.PI / 2.6
    mesh.add(ring)
  }
  orbitalBodies.push(randomOrbit(mesh, 320 + i * 80 + Math.random() * 40, 0.5, 0.12))
})

// Incoming meteors: a molten rock streaks down onto a pulsing target ring,
// then explodes; the scorched ground itself comes from server state.
interface ActiveMeteor {
  rock: THREE.Object3D
  ring: THREE.Mesh
  ringMat: THREE.MeshBasicMaterial
  from: THREE.Vector3
  target: THREE.Vector3
  start: number
  duration: number
  kind: 'meteor' | 'bird'
  /** Bird wing meshes, flapped each frame on the descent. */
  wings?: [THREE.Object3D, THREE.Object3D]
}
const activeMeteors: ActiveMeteor[] = []

// A small low-poly bird: a diamond body with two flat triangular wings that
// flap on the way down. Returned as a group plus its two wings for animation.
function makeBird(): { group: THREE.Group; wings: [THREE.Object3D, THREE.Object3D] } {
  const group = new THREE.Group()
  const bodyMat = new THREE.MeshLambertMaterial({ color: '#3A4250', flatShading: true })
  const body = new THREE.Mesh(new THREE.OctahedronGeometry(1.5, 0), bodyMat)
  body.scale.set(0.7, 0.7, 1.6)
  group.add(body)

  const wingMat = new THREE.MeshLambertMaterial({
    color: '#5C6470',
    flatShading: true,
    side: THREE.DoubleSide,
  })
  const wingGeo = new THREE.BufferGeometry()
  wingGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0, 0, 0, 4.5, 0, -1, 4.5, 0, 1.6], 3),
  )
  wingGeo.computeVertexNormals()
  const wingL = new THREE.Mesh(wingGeo, wingMat)
  const wingR = new THREE.Mesh(wingGeo, wingMat)
  wingR.scale.x = -1
  group.add(wingL, wingR)
  return { group, wings: [wingL, wingR] }
}

function spawnMeteor(
  x: number,
  y: number,
  z: number,
  radius: number,
  impactInMs: number,
  kind: 'meteor' | 'bird' = 'meteor',
): void {
  const target = new THREE.Vector3(x, y, z)
  const normal = target.clone().normalize()
  // Streak in diagonally: start far out, tilted off the impact normal.
  const ref = Math.abs(normal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
  const tilt = new THREE.Vector3().crossVectors(normal, ref).normalize()
  const from = normal
    .clone()
    .applyAxisAngle(tilt, 0.55)
    .multiplyScalar(240)

  let rock: THREE.Object3D
  let wings: [THREE.Object3D, THREE.Object3D] | undefined
  if (kind === 'bird') {
    const bird = makeBird()
    rock = bird.group
    wings = bird.wings
  } else {
    rock = new THREE.Mesh(
      makeRockGeometry(2.6),
      new THREE.MeshLambertMaterial({
        color: '#4A3A30',
        flatShading: true,
        emissive: new THREE.Color('#FF6A00'),
        emissiveIntensity: 0.9,
      }),
    )
  }
  rock.position.copy(from)
  const ringMat = new THREE.MeshBasicMaterial({
    color: kind === 'bird' ? '#9FD8FF' : '#FF4530',
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.82, radius, 48), ringMat)
  ring.position.copy(target).addScaledVector(normal, 0.4)
  ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal)
  worldGroup.add(rock, ring)
  activeMeteors.push({
    rock,
    ring,
    ringMat,
    from,
    target,
    start: performance.now(),
    duration: impactInMs,
    kind,
    wings,
  })
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.geometry) mesh.geometry.dispose()
    if (mesh.material) {
      const m = mesh.material as THREE.Material | THREE.Material[]
      if (Array.isArray(m)) m.forEach((mm) => mm.dispose())
      else m.dispose()
    }
  })
}

function updateMeteors(time: number): void {
  for (let i = activeMeteors.length - 1; i >= 0; i--) {
    const m = activeMeteors[i]
    const t = (performance.now() - m.start) / m.duration
    if (t >= 1) {
      // Impact: birds scatter feathers, meteors explode (scorch via server state).
      worldGroup.remove(m.rock, m.ring)
      disposeObject(m.rock)
      m.ring.geometry.dispose()
      m.ringMat.dispose()
      if (m.kind === 'bird') {
        foodField.spawnBurst(m.target, new THREE.Color('#FFFFFF'), 16, 1.6)
        audio.playBirdImpact()
      } else {
        foodField.spawnBurst(m.target, new THREE.Color('#FF7A30'), 30, 2.4)
        audio.playImpact()
      }
      activeMeteors.splice(i, 1)
      continue
    }
    // Accelerating fall toward the target.
    const e = t * t
    m.rock.position.lerpVectors(m.from, m.target, e)
    if (m.kind === 'bird') {
      // Point the body along its dive and flap the wings.
      m.rock.lookAt(m.target)
      if (m.wings) {
        const flap = Math.sin(time * 18) * 0.7
        m.wings[0].rotation.z = flap
        m.wings[1].rotation.z = -flap
      }
    } else {
      m.rock.rotation.x += 0.08
      m.rock.rotation.y += 0.05
    }
    m.ringMat.opacity = 0.35 + 0.35 * Math.sin(time * 9)
  }
}

function updateOrbitalRocks(time: number, dt: number): void {
  for (const rock of orbitalBodies) {
    const a = rock.phase + time * rock.speed
    rock.mesh.position
      .copy(rock.e1)
      .multiplyScalar(Math.cos(a) * rock.radius)
      .addScaledVector(rock.e2, Math.sin(a) * rock.radius)
    rock.mesh.rotation.x += rock.spin.x * dt
    rock.mesh.rotation.y += rock.spin.y * dt
    rock.mesh.rotation.z += rock.spin.z * dt
  }
}

// Everything in server coordinates lives inside worldGroup; the group slowly
// spins for atmosphere, so planet + worms + food all stay consistent.
const worldGroup = new THREE.Group()
scene.add(worldGroup)
const foodField = new FoodField(worldGroup)

// The rendered world is rebuildable (menu carousel / room world on join).
let currentWorldId = DEFAULT_WORLD
let planet = createPlanet(makeWorld(currentWorldId))
let bushField = new BushField(worldGroup, makeWorld(currentWorldId))
worldGroup.add(planet.group)

function setWorld(id: string): void {
  if (id === currentWorldId) return
  currentWorldId = id
  const world = makeWorld(id)
  worldGroup.remove(planet.group)
  planet.group.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.geometry) mesh.geometry.dispose()
  })
  bushField.dispose()
  planet = createPlanet(world)
  worldGroup.add(planet.group)
  bushField = new BushField(worldGroup, world)
  ui.setAccent(world.def.accent) // re-theme the UI highlight to this world
}

// Rustle only for bushes eaten near the local worm's head (not far-off ones).
const _bushHead = new THREE.Vector3()
bushField.onEaten = (position) => {
  const head = wormViews.get(net.playerId)?.headLocalPosition()
  if (head && head.distanceTo(_bushHead.copy(position)) < 12) audio.playRustle()
}

// Floating score popup: project a planet-local position to screen space and
// let CSS animate the rise-and-fade.
const _popupPos = new THREE.Vector3()
function spawnPopup(localPos: THREE.Vector3, html: string, color: string): void {
  _popupPos.copy(localPos)
  worldGroup.localToWorld(_popupPos)
  _popupPos.project(camera)
  if (_popupPos.z > 1) return // behind the camera
  const div = document.createElement('div')
  div.className = 'pw-popup'
  div.innerHTML = html
  div.style.color = color
  div.style.left = `${((_popupPos.x + 1) / 2) * 100}%`
  div.style.top = `${((1 - _popupPos.y) / 2) * 100}%`
  div.addEventListener('animationend', () => div.remove())
  document.body.appendChild(div)
}

// Client-side mirror of the server's combo rule (4s window) for popup text.
let myLastEatAt = -Infinity
let myCombo = 0

// A food item vanished from state: if a worm head is close it was eaten —
// play the crunch (burst + swallow bulge) and report true. Otherwise it
// expired and FoodField plays the quiet shrink-out instead.
foodField.onEaten = (position, color, kind) => {
  let nearest: WormView | null = null
  let nearestD = 8 // a bit over the server's eat radius (4) + one tick of drift
  for (const view of wormViews.values()) {
    const head = view.headLocalPosition()
    if (!head) continue
    const d = head.distanceTo(position)
    if (d < nearestD) {
      nearestD = d
      nearest = view
    }
  }
  if (nearest) {
    foodField.spawnBurst(position, color)
    nearest.triggerEat()
    const mine = nearest === wormViews.get(net.playerId)
    audio.playEat(mine)
    if (mine) {
      const now = performance.now()
      myCombo = now - myLastEatAt <= 2000 ? myCombo + 1 : 1
      myLastEatAt = now
      const text = kind === 'gold' ? '+50' : kind === 'boost' ? 'BOOST!' : '+25'
      const comboLine = myCombo >= 2 ? `<small>COMBO x${myCombo}</small>` : ''
      const popColor = kind === 'gold' ? '#FFC400' : kind === 'boost' ? '#3DD9FF' : '#9CFF8A'
      spawnPopup(position, text + comboLine, popColor)
    }
    return true
  }
  return false
}

// --- camera controls ---------------------------------------------------

const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.08
controls.enablePan = false
controls.minDistance = 55
controls.maxDistance = 200
controls.autoRotate = true // slow 360° tour while on the join screen
controls.autoRotateSpeed = 0.6

let lastUserOrbit = -Infinity
controls.addEventListener('start', () => (lastUserOrbit = Infinity))
controls.addEventListener('end', () => (lastUserOrbit = performance.now()))

// --- input --------------------------------------------------------------

const keys = new Set<string>()
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return
  // Single player: Escape bails out to the main menu at any point.
  if (e.code === 'Escape' && joined && myMode === 'solo') {
    location.reload()
    return
  }
  keys.add(e.code)
})
window.addEventListener('keyup', (e) => keys.delete(e.code))
window.addEventListener('blur', () => keys.clear())

function currentInput(): { dx: number; dy: number } {
  const right = keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0
  const left = keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0
  const fwd = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0
  const back = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0
  return { dx: right - left, dy: fwd - back }
}

// --- network + game state ------------------------------------------------

const ui = new UI()
const net = new NetworkClient()
const wormViews = new Map<string, WormView>()

// Audio unlocks on the first user gesture (browser autoplay policy); the
// menu click that starts the game doubles as that gesture.
const audio = new GameAudio()
ui.setSoundIcon(audio.enabled)
ui.onToggleSound = () => audio.toggle()
ui.onCountdownStep = (value) => (value === 'go' ? audio.playGo() : audio.playCountTick())
const unlockAudio = () => audio.unlock()
window.addEventListener('pointerdown', unlockAudio)
window.addEventListener('keydown', unlockAudio)

let latestState: StateMsg | null = null
let joined = false
let myAlive = true
let countingDown = false
let myMode: JoinMode = 'solo'
let inputTimer: number | null = null

// World carousel: the menu background planet IS the preview; arrows cycle it.
let menuWorldIndex = WORLDS.findIndex((w) => w.id === DEFAULT_WORLD)
ui.setWorldName(WORLDS[menuWorldIndex].name, WORLDS[menuWorldIndex].blurb)
ui.setAccent(WORLDS[menuWorldIndex].accent)
ui.onWorldChange = (delta) => {
  menuWorldIndex = (menuWorldIndex + delta + WORLDS.length) % WORLDS.length
  const w = WORLDS[menuWorldIndex]
  setWorld(w.id)
  ui.setWorldName(w.name, w.blurb)
}

ui.onPlay = async (mode, name, roomCode, bots) => {
  myMode = mode
  ui.setJoinStatus('connecting…')
  try {
    await net.connect()
  } catch (err) {
    ui.setJoinStatus(err instanceof Error ? err.message : 'connection failed', true)
    return
  }
  // Solo/create play the selected world; code-joiners get the room's world.
  net.join(name, mode, roomCode, bots, WORLDS[menuWorldIndex].id)
}

ui.onPlayAgain = () => {
  if (myMode === 'solo') {
    ui.hideEndScreens()
    net.ready()
    return
  }
  // Multiplayer host: start the next round directly (server queues it through
  // the post-game reset). Keep the card up showing "starting…" until the
  // countdown clears it, so the lobby doesn't flash in between.
  startingNextRound = true
  net.startGame()
  ui.gameOverStarting()
}

ui.onStartGame = () => net.startGame()

net.onJoined = (msg) => {
  joined = true
  myAlive = true
  controls.autoRotate = false
  // Render the room's world (code-joiners inherit it; may differ from the menu).
  setWorld(msg.world)
  ui.showHUD(net.roomId)
  if (myMode === 'solo') net.ready() // instant countdown; no lobby
  inputTimer = window.setInterval(() => {
    if (myAlive) {
      const { dx, dy } = currentInput()
      net.sendInput(dx, dy)
    }
  }, TICK_MS)
}

net.onState = (state) => {
  latestState = state
  const mine = state.worms.find((w) => w.id === net.playerId)
  if (mine) {
    ui.updateEnergy(mine.alive ? mine.energy : 0)
    // Round reset: the server respawned us after a game over. Track it, but
    // leave any end screen up — dismissing it is the player's button click.
    if (mine.alive && !myAlive) myAlive = true
  }
  ui.updatePlayers(state.worms, net.playerId)

  // Multiplayer pre-round: show the lobby card until the host starts.
  const inLobby =
    joined && !state.started && !countingDown && myMode !== 'solo' && !ui.endScreenVisible
  if (inLobby) {
    const sorted = [...state.worms].sort((a, b) => a.slot - b.slot)
    ui.updateLobby({
      roomId: net.roomId,
      players: sorted.map((w) => ({
        name: w.name,
        slot: w.slot,
        isHost: w.id === state.hostId,
        isMe: w.id === net.playerId,
      })),
      isHost: state.hostId === net.playerId,
      showShareHint: state.worms.length < 2,
    })
    ui.setBanner(null)
  } else {
    ui.updateLobby(null)
  }
}

net.onMeteor = (msg) => {
  spawnMeteor(msg.x, msg.y, msg.z, msg.radius, msg.impactInMs, msg.kind ?? 'meteor')
  if (msg.kind === 'bird') audio.playBirdCall()
  else audio.playMeteorWarning()
}

net.onCountdown = (seconds) => {
  countingDown = true
  highscoreRank = null
  lastEndScreen = null
  startingNextRound = false
  if (gameOverTimer !== null) {
    window.clearTimeout(gameOverTimer)
    gameOverTimer = null
  }
  ui.setBanner(null)
  ui.hideEndScreens()
  ui.updateLobby(null)
  ui.showCountdown(seconds)
}

net.onStart = () => {
  countingDown = false
  ui.setBanner(null)
  ui.hideEndScreens()
}

let myDeathCause: 'starved' | 'crashed' = 'starved'
let gameOverTimer: number | null = null
let highscoreRank: number | null = null
let lastEndScreen: { text: string; score: string } | null = null
// Whether the local player held the rematch controls (host, or solo) the last
// time the game-over card was rendered — for host-migration re-render.
let endScreenIsHost = false
let startingNextRound = false

function endScreenScoreLine(): string {
  if (!lastEndScreen) return ''
  return highscoreRank !== null
    ? `${lastEndScreen.score} — 🏆 TOP 10, rank #${highscoreRank}!`
    : lastEndScreen.score
}

/** (Re)render the game-over card for the local player's current host status. */
function renderEndScreen(): void {
  if (!lastEndScreen) return
  if (startingNextRound) {
    ui.gameOverStarting()
    return
  }
  ui.showGameOver(lastEndScreen.text, endScreenScoreLine(), {
    showPlayAgain: endScreenIsHost,
    showWait: !endScreenIsHost,
  })
}

net.onDied = (playerId, cause) => {
  // Kill-feed toast for any worm death (players and bots, single + multiplayer).
  const dead = latestState?.worms.find((w) => w.id === playerId)
  if (dead) ui.showDeathToast(dead.name, dead.slot, cause)

  if (playerId === net.playerId) {
    myAlive = false
    myDeathCause = cause
    audio.playDeath()
    // Solo is a survival run: the player's death ends the round, so skip the
    // spectator death card and let the delayed game-over screen follow.
    if (myMode === 'solo') return
    const mine = latestState?.worms.find((w) => w.id === playerId)
    ui.showDeath(mine?.score ?? 0, cause)
  }
}

net.onGameOver = (winnerId) => {
  const worms = latestState?.worms ?? []
  const winner = worms.find((w) => w.id === winnerId)
  const mine = worms.find((w) => w.id === net.playerId)
  const scoreLine = mine ? `score: ${mine.score} segments` : ''
  let text: string
  if (myMode === 'solo') {
    // Survival run: it ends when you die, so report the run, not a winner.
    text = myDeathCause === 'crashed' ? 'You crashed! 💥' : 'You starved! 💀'
  } else if (winnerId === net.playerId) {
    text = '🏆 You win!'
  } else {
    text = winner ? `🏆 ${winner.name} wins!` : 'Round over!'
  }
  const won = myMode !== 'solo' && winnerId === net.playerId
  lastEndScreen = { text, score: scoreLine }
  startingNextRound = false
  // Only the host (or a solo player) controls the rematch; others wait.
  endScreenIsHost = myMode === 'solo' || (latestState?.hostId ?? '') === net.playerId
  // Solo: hold the screen back until the death animation has played out.
  if (gameOverTimer !== null) window.clearTimeout(gameOverTimer)
  const show = () => {
    renderEndScreen()
    if (won) audio.playWin()
    else audio.playLose()
  }
  if (myMode === 'solo') {
    gameOverTimer = window.setTimeout(show, 1600)
  } else {
    show()
  }
}

// The top-10 notice can land right after gameOver; re-render the end screen
// with the rank when it does.
net.onHighscoreNotice = (rank) => {
  highscoreRank = rank
  if (lastEndScreen && ui.endScreenVisible) renderEndScreen()
}

ui.onMainMenu = () => location.reload()

// The host left, so the room is gone — return to the main menu.
net.onRoomClosed = () => location.reload()

// Menu highscores: open (or reuse) the connection just for the table. The screen
// opens on the menu-selected world and ◂ ▸ traverse the rest without touching the
// menu's own selection.
let hsWorldIndex = menuWorldIndex
ui.onShowHighscores = async () => {
  ui.setJoinStatus('loading highscores…')
  try {
    await net.connect()
  } catch (err) {
    ui.setJoinStatus(err instanceof Error ? err.message : 'connection failed', true)
    return
  }
  hsWorldIndex = menuWorldIndex
  net.requestHighscores(WORLDS[hsWorldIndex].id)
}
ui.onHsWorldChange = (delta) => {
  hsWorldIndex = (hsWorldIndex + delta + WORLDS.length) % WORLDS.length
  net.requestHighscores(WORLDS[hsWorldIndex].id)
}

net.onHighscores = (entries, world) => ui.showHighscores(entries, worldById(world).name)

net.onFull = () => ui.setJoinStatus('all rooms are full, try again', true)

net.onJoinError = (reason) => {
  const text =
    reason === 'not_found'
      ? 'no room with that code'
      : reason === 'started'
        ? 'that round already started'
        : 'that room is full'
  ui.setJoinStatus(text, true)
}

net.onDisconnect = () => {
  if (!joined) return
  joined = false
  myAlive = false
  if (inputTimer !== null) window.clearInterval(inputTimer)
  ui.setBanner('disconnected from server — reload to rejoin')
}

// --- per-frame sync -------------------------------------------------------

function syncWorms(state: StateMsg): void {
  const seen = new Set<string>()
  for (const worm of state.worms) {
    seen.add(worm.id)
    let view = wormViews.get(worm.id)
    if (!view && worm.alive) {
      view = new WormView(worldGroup, worm.slot, worm.id === net.playerId)
      wormViews.set(worm.id, view)
    }
    view?.update(worm)
  }
  for (const [id, view] of wormViews) {
    if (!seen.has(id)) {
      view.dispose()
      wormViews.delete(id)
    }
  }
}

const _headWorld = new THREE.Vector3()
const _camTarget = new THREE.Vector3()

function followCamera(): void {
  if (!joined || !myAlive) return
  // Let manual orbiting win for a couple of seconds after the user lets go.
  if (performance.now() - lastUserOrbit < 2000) return
  const view = wormViews.get(net.playerId)
  if (!view || !view.headWorldPosition(_headWorld)) return
  const dist = _headWorld.length()
  _camTarget.copy(_headWorld).normalize().multiplyScalar(dist + 70)
  camera.position.lerp(_camTarget, 0.04)
}

// --- render loop -----------------------------------------------------------

const clock = new THREE.Clock()
let lastTime = 0

function animate(): void {
  requestAnimationFrame(animate)
  const time = clock.getElapsedTime()
  const dt = Math.min(time - lastTime, 0.1)
  lastTime = time

  // Cosmetic planet spin (the whole server-coordinate group rotates together).
  worldGroup.rotation.y += 0.001
  updateOrbitalRocks(time, dt)
  atmosphere.quaternion.copy(camera.quaternion) // billboard toward camera

  if (latestState) {
    syncWorms(latestState)
    foodField.sync(latestState.food)
    bushField.sync(latestState.eatenBushes ?? [])
    planet.scorch.apply(latestState.burns ?? [])
  }
  foodField.animate(time)
  bushField.animate(time)
  planet.scorch.animate(time)
  updateMeteors(time)

  followCamera()
  controls.update()
  renderer.render(scene, camera)
}

animate()
