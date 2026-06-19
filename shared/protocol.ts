// Message schemas shared between client and server. Everything is JSON over WS.

export type PlayerSlot = 0 | 1 | 2 | 3

export interface SegmentState {
  x: number
  y: number
  z: number
  qx: number
  qy: number
  qz: number
  qw: number
}

export interface WormState {
  id: string
  slot: PlayerSlot
  name: string
  segments: SegmentState[]
  energy: number
  alive: boolean
  /** Speed-boost pickup currently active. */
  boosted: boolean
  /** In a respawn grace period: idle, can't interact with other worms. */
  spawning: boolean
  score: number // segments.length
}

export type FoodKind = 'normal' | 'gold' | 'boost'
export interface FoodState {
  id: string
  x: number
  y: number
  z: number
  kind: FoodKind
}

/** A scorched terrain patch left by a meteor; draining faster than water. */
export interface BurnState {
  id: string
  x: number
  y: number
  z: number
  radius: number
}


// Client -> Server
export type JoinMode = 'solo' | 'create' | 'code'
export interface JoinMsg {
  type: 'join'
  name: string
  mode: JoinMode
  /** Required for mode 'code'. */
  roomCode?: string
  /** Number of AI bot opponents (single player only). */
  bots?: number
  /** Chosen world id (solo + create; ignored for 'code' — room's world wins). */
  world?: string
}
export interface InputMsg {
  type: 'input'
  dx: number // -1..1 turn (left/right)
  dy: number // -1..1 thrust (forward/back)
}
export interface ReadyMsg {
  type: 'ready'
}
/** Host-only: begin the round countdown in a multiplayer lobby. */
export interface StartGameMsg {
  type: 'startGame'
}
/** Request the top-10 table (allowed before joining a room). */
export interface GetHighscoresMsg {
  type: 'getHighscores'
  /** Which world's table to fetch (defaults to the baseline world). */
  world?: string
}
export type ClientMsg = JoinMsg | InputMsg | ReadyMsg | StartGameMsg | GetHighscoresMsg

// Server -> Client
export interface JoinedMsg {
  type: 'joined'
  playerId: string
  roomId: string
  playerSlot: PlayerSlot
  /** The world this room plays on (client renders it). */
  world: string
}
export interface FullMsg {
  type: 'full'
}
export interface JoinErrorMsg {
  type: 'joinError'
  reason: 'not_found' | 'full' | 'started'
}
export interface StateMsg {
  type: 'state'
  tick: number
  started: boolean
  /** Player who controls the START button in multiplayer lobbies. */
  hostId: string
  worms: WormState[]
  food: FoodState[]
  burns: BurnState[]
  /** Ids of eatable globs that have been consumed this round (positions are
   * deterministic via generateBushes, so only the eaten set is sent). */
  eatenBushes: string[]
}
/** A sky hazard is inbound: it hits (x,y,z) in impactInMs over `radius`.
 * `kind` distinguishes a scorching meteor from a diving bird (defaults to
 * 'meteor' when absent, for backward compatibility). */
export interface MeteorMsg {
  type: 'meteor'
  x: number
  y: number
  z: number
  radius: number
  impactInMs: number
  kind?: 'meteor' | 'bird'
}
export interface CountdownMsg {
  type: 'countdown'
  seconds: number
}
export interface StartMsg {
  type: 'start'
}
export type DeathCause = 'starved' | 'crashed'
export interface DiedMsg {
  type: 'died'
  playerId: string
  cause: DeathCause
}
export interface PlayerLeftMsg {
  type: 'playerLeft'
  playerId: string
}
/** The host left, so the room is gone — remaining players return to the menu. */
export interface RoomClosedMsg {
  type: 'roomClosed'
}
export interface GameOverMsg {
  type: 'gameOver'
  winnerId: string
}
export interface HighscoreEntry {
  name: string
  score: number
}
/** Sent to a single player whose round score entered the top 10. */
export interface HighscoreNoticeMsg {
  type: 'highscore'
  rank: number // 1-based
  score: number
}
export interface HighscoresMsg {
  type: 'highscores'
  /** The world these entries belong to. */
  world: string
  entries: HighscoreEntry[]
}
export type ServerMsg =
  | JoinedMsg
  | FullMsg
  | JoinErrorMsg
  | StateMsg
  | MeteorMsg
  | CountdownMsg
  | StartMsg
  | DiedMsg
  | PlayerLeftMsg
  | RoomClosedMsg
  | GameOverMsg
  | HighscoreNoticeMsg
  | HighscoresMsg

export const PLAYER_COLORS = ['#FF4444', '#44BBFF', '#44FF88', '#FFD700'] as const

export const TICK_MS = 50 // 20Hz
export const SERVER_PORT = 3001
