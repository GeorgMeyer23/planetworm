// Thin WS wrapper: typed send/receive + callbacks per server message.
import {
  SERVER_PORT,
  type ClientMsg,
  type DeathCause,
  type HighscoreEntry,
  type JoinedMsg,
  type JoinErrorMsg,
  type JoinMode,
  type MeteorMsg,
  type PlayerSlot,
  type ServerMsg,
  type StateMsg,
} from '../shared/protocol'

export class NetworkClient {
  playerId = ''
  roomId = ''
  slot: PlayerSlot = 0

  onJoined: (msg: JoinedMsg) => void = () => {}
  onState: (msg: StateMsg) => void = () => {}
  onMeteor: (msg: MeteorMsg) => void = () => {}
  onCountdown: (seconds: number) => void = () => {}
  onStart: () => void = () => {}
  onDied: (playerId: string, cause: DeathCause) => void = () => {}
  onPlayerLeft: (playerId: string) => void = () => {}
  onRoomClosed: () => void = () => {}
  onGameOver: (winnerId: string) => void = () => {}
  onFull: () => void = () => {}
  onJoinError: (reason: JoinErrorMsg['reason']) => void = () => {}
  onHighscores: (entries: HighscoreEntry[], world: string) => void = () => {}
  onHighscoreNotice: (rank: number, score: number) => void = () => {}
  onDisconnect: () => void = () => {}

  private ws: WebSocket | null = null

  connect(): Promise<void> {
    // Idempotent: a socket opened for the menu highscore fetch is reused
    // when the player then joins a game.
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve()
    // Page served over HTTPS (e.g. an ngrok tunnel) must use wss:// on the same
    // origin/port; plain HTTP dev has Vite on :5173 and the WS server on :3001.
    const url =
      location.protocol === 'https:'
        ? `wss://${location.host}`
        : `ws://${location.hostname}:${SERVER_PORT}`
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      this.ws = ws
      ws.onopen = () => resolve()
      ws.onerror = () => reject(new Error(`Could not reach server at ${url}`))
      ws.onclose = () => this.onDisconnect()
      ws.onmessage = (ev) => this.handleMessage(ev.data)
    })
  }

  private handleMessage(data: unknown): void {
    let msg: ServerMsg
    try {
      msg = JSON.parse(String(data))
    } catch {
      return
    }
    switch (msg.type) {
      case 'joined':
        this.playerId = msg.playerId
        this.roomId = msg.roomId
        this.slot = msg.playerSlot
        this.onJoined(msg)
        break
      case 'state':
        this.onState(msg)
        break
      case 'meteor':
        this.onMeteor(msg)
        break
      case 'countdown':
        this.onCountdown(msg.seconds)
        break
      case 'start':
        this.onStart()
        break
      case 'died':
        this.onDied(msg.playerId, msg.cause ?? 'starved')
        break
      case 'playerLeft':
        this.onPlayerLeft(msg.playerId)
        break
      case 'roomClosed':
        this.onRoomClosed()
        break
      case 'gameOver':
        this.onGameOver(msg.winnerId)
        break
      case 'full':
        this.onFull()
        break
      case 'joinError':
        this.onJoinError(msg.reason)
        break
      case 'highscores':
        this.onHighscores(msg.entries, msg.world)
        break
      case 'highscore':
        this.onHighscoreNotice(msg.rank, msg.score)
        break
    }
  }

  join(name: string, mode: JoinMode, roomCode?: string, bots?: number, world?: string): void {
    this.send({ type: 'join', name, mode, roomCode, bots, world })
  }

  ready(): void {
    this.send({ type: 'ready' })
  }

  startGame(): void {
    this.send({ type: 'startGame' })
  }

  requestHighscores(world: string): void {
    this.send({ type: 'getHighscores', world })
  }

  sendInput(dx: number, dy: number): void {
    this.send({ type: 'input', dx, dy })
  }

  private send(msg: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }
}
