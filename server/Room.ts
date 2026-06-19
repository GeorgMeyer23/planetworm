// One room = up to 4 players sharing a physics world and a 20Hz loop.
import type { WebSocket } from 'ws'
import { GameState } from './GameState'
import { submitHighscore } from './Highscores'
import { TICK_MS, type PlayerSlot, type ServerMsg } from '../shared/protocol'
import type { RoomPlayer } from './types'

const MAX_PLAYERS = 4
const RESET_DELAY_TICKS = (5 * 1000) / TICK_MS // new round 5s after game over
const COUNTDOWN_SECONDS = 3
const COUNTDOWN_TICKS = (COUNTDOWN_SECONDS * 1000) / TICK_MS

export interface RoomOptions {
  /**
   * true: the host (earliest connected player) starts the round explicitly.
   * false: a single 'ready' triggers the countdown (single-player rooms).
   */
  hostStarts: boolean
  /** Single-player survival: round ends only when the human dies; bots respawn. */
  singlePlayer?: boolean
  /** Which procedural world this room plays on (default Verdant). */
  worldId?: string
}

export class Room {
  readonly id: string
  readonly options: RoomOptions
  readonly players = new Map<string, RoomPlayer>()
  game: GameState
  started = false
  finished = false
  tick = 0

  private countdownEndTick: number | null = null
  private resetAtTick: number | null = null
  private startedWormCount = 0
  private lastDiedId = ''
  /** Players who hit "play again" before the post-game-over reset ran. */
  private pendingReady = new Set<string>()
  /** Host pressed START/Play Again during the finished window — fire on reset. */
  private pendingStart = false
  /** AI opponents (single player); re-added each round. */
  private botCount = 0

  constructor(id: string, options: RoomOptions) {
    this.id = id
    this.options = options
    this.game = this.createGame()
  }

  get worldId(): string {
    return this.options.worldId ?? 'verdant'
  }

  private createGame(): GameState {
    const game = new GameState(this.options.worldId)
    game.onDied = (playerId, cause) => {
      this.lastDiedId = playerId
      this.broadcast({ type: 'died', playerId, cause })
    }
    game.onMeteor = (x, y, z, radius, impactInMs, kind) => {
      this.broadcast({ type: 'meteor', x, y, z, radius, impactInMs, kind })
    }
    return game
  }

  get joinable(): boolean {
    return this.players.size < MAX_PLAYERS && !this.started && !this.finished
  }

  /** Earliest connected player (Map preserves insertion order). */
  get hostId(): string {
    return this.players.keys().next().value ?? ''
  }

  addPlayer(ws: WebSocket, id: string, name: string): RoomPlayer {
    const used = new Set([...this.players.values()].map((p) => p.slot))
    let slot: PlayerSlot = 0
    for (const s of [0, 1, 2, 3] as PlayerSlot[]) {
      if (!used.has(s)) {
        slot = s
        break
      }
    }
    const player: RoomPlayer = { id, ws, name, slot, ready: false }
    this.players.set(id, player)
    this.game.addWorm(id, slot, name)
    this.send(ws, { type: 'joined', playerId: id, roomId: this.id, playerSlot: slot, world: this.worldId })
    return player
  }

  /** Configure AI opponents (single player) and add them to the current game. */
  setBots(n: number): void {
    this.botCount = Math.max(0, Math.min(3, Math.floor(n)))
    this.addBots()
  }

  private addBots(): void {
    const used = new Set([...this.players.values()].map((p) => p.slot))
    let added = 0
    for (const s of [0, 1, 2, 3] as PlayerSlot[]) {
      if (added >= this.botCount) break
      if (used.has(s)) continue
      used.add(s)
      added++
      this.game.addBot(`bot${s}`, s, `Bot ${added}`, this.game.randomBotType())
    }
  }

  removePlayer(id: string): void {
    const player = this.players.get(id)
    if (!player) return
    const wasHost = id === this.hostId
    this.players.delete(id)
    this.pendingReady.delete(id)
    // Disconnect kills the worm immediately; game-over check runs next tick.
    this.game.killWorm(id, true)
    this.broadcast({ type: 'playerLeft', playerId: id })
    // Only the host can start/restart rounds, so if the host leaves the room
    // is over — send everyone still here back to the main menu.
    if (wasHost && this.options.hostStarts && this.players.size > 0) {
      this.broadcast({ type: 'roomClosed' })
    }
  }

  setInput(id: string, dx: number, dy: number): void {
    this.game.setInput(id, dx, dy)
  }

  setReady(id: string): void {
    const player = this.players.get(id)
    if (!player) return
    // A ready sent while the round is finishing would be wiped by the reset
    // a few ticks later — queue it and re-apply after the reset instead.
    if (this.finished) {
      this.pendingReady.add(id)
      return
    }
    player.ready = true
    // Ready only auto-starts single-player rooms; lobbies wait for the host.
    if (!this.options.hostStarts) this.beginCountdown()
  }

  /** Host pressed START (lobby) or Play Again (game-over screen). */
  requestStart(id: string): void {
    if (!this.options.hostStarts || id !== this.hostId) return
    if (this.players.size < 1) return
    // Clicked during the post-game-over window: queue it so it fires the
    // instant the room resets (mirrors the pendingReady race fix).
    if (this.finished) {
      this.pendingStart = true
      return
    }
    this.beginCountdown()
  }

  private beginCountdown(): void {
    if (this.countdownEndTick !== null || this.started || this.finished) return
    this.countdownEndTick = this.tick + COUNTDOWN_TICKS
    this.broadcast({ type: 'countdown', seconds: COUNTDOWN_SECONDS })
  }

  private start(): void {
    this.started = true
    this.countdownEndTick = null
    this.startedWormCount = this.game.aliveCount()
    this.broadcast({ type: 'start' })
  }

  step(): void {
    this.tick++

    if (this.countdownEndTick !== null && !this.started && this.tick >= this.countdownEndTick) {
      this.start()
    }

    this.game.step(TICK_MS / 1000, this.started && !this.finished, this.tick)

    if (this.started && !this.finished) {
      const alive = [...this.game.worms.values()].filter((w) => w.alive)
      // Single player is a survival run: it ends only when the human dies
      // (bots respawn). Multiplayer ends at last-worm-standing.
      const playerAlive = [...this.players.keys()].some((id) => this.game.worms.get(id)?.alive)
      const over = this.options.singlePlayer
        ? !playerAlive
        : alive.length === 0 || (this.startedWormCount > 1 && alive.length <= 1)
      if (over) {
        this.finished = true
        const winnerId = this.options.singlePlayer
          ? ([...this.players.keys()][0] ?? this.lastDiedId)
          : (alive[0]?.id ?? this.lastDiedId)
        this.broadcast({ type: 'gameOver', winnerId })
        this.resetAtTick = this.tick + RESET_DELAY_TICKS
        // Round scores go to the persistent top-10; placers get a notice.
        for (const player of this.players.values()) {
          const worm = this.game.worms.get(player.id)
          if (!worm) continue
          const score = worm.alive ? worm.bodies.length : worm.finalScore
          const rank = submitHighscore(player.name, score, this.worldId)
          if (rank !== null) this.send(player.ws, { type: 'highscore', rank, score })
        }
      }
    }

    if (this.finished && this.resetAtTick !== null && this.tick >= this.resetAtTick) {
      this.reset()
    }

    this.broadcast({
      type: 'state',
      tick: this.tick,
      started: this.started && !this.finished,
      hostId: this.hostId,
      worms: this.game.buildWormStates(),
      food: this.game.buildFoodStates(),
      burns: this.game.buildBurnStates(),
      eatenBushes: this.game.buildEatenBushes(),
    })
  }

  /** Fresh round for everyone still connected; players must ready up again. */
  private reset(): void {
    this.game.free()
    this.game = this.createGame()
    this.started = false
    this.finished = false
    this.resetAtTick = null
    this.countdownEndTick = null
    this.lastDiedId = ''
    for (const player of this.players.values()) {
      player.ready = this.pendingReady.has(player.id)
      this.game.addWorm(player.id, player.slot, player.name)
    }
    this.addBots() // bots return each round
    this.pendingReady.clear()
    const startQueued = this.pendingStart
    this.pendingStart = false
    // A queued "play again" (solo ready, or host hit Play Again during the
    // finished window) kicks the next countdown off immediately.
    if (
      startQueued ||
      (!this.options.hostStarts && [...this.players.values()].some((p) => p.ready))
    ) {
      this.beginCountdown()
    }
  }

  destroy(): void {
    this.game.free()
  }

  send(ws: WebSocket, msg: ServerMsg): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
  }

  broadcast(msg: ServerMsg): void {
    const json = JSON.stringify(msg)
    for (const player of this.players.values()) {
      if (player.ws.readyState === player.ws.OPEN) player.ws.send(json)
    }
  }
}
