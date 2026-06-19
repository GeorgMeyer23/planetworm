// HUD + screens, raw DOM only. Dark translucent panels, Space Mono, accents
// matching the player slot colors.
import { CRITICAL_ENERGY, WORM_COLORS } from './palette'
import type { DeathCause, HighscoreEntry, JoinMode, WormState } from '../shared/protocol'

const CSS = `
:root { --pw-accent: #44ff88; --pw-accent-ink: #08120a; }
.pw-overlay {
  position: fixed; inset: 0; display: flex;
  align-items: center; justify-content: center;
  pointer-events: none; z-index: 10;
}
.pw-card {
  pointer-events: auto;
  background: rgba(0, 0, 0, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 10px;
  padding: 28px 36px;
  text-align: center;
  backdrop-filter: blur(4px);
  max-width: 320px;
}
.pw-card h1 { margin: 0 0 6px; font-size: 26px; letter-spacing: 2px; }
.pw-card .pw-sub { margin: 0 0 18px; font-size: 12px; opacity: 0.65; }
.pw-card input {
  width: 100%; box-sizing: border-box;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 6px; color: #fff;
  font-family: inherit; font-size: 14px;
  padding: 10px 12px; margin-bottom: 14px;
  outline: none; text-align: center;
}
.pw-card input:focus { border-color: var(--pw-accent); }
.pw-btn {
  background: var(--pw-accent); color: var(--pw-accent-ink); border: none;
  border-radius: 6px; font-family: inherit; font-weight: 700;
  font-size: 14px; padding: 10px 26px; cursor: pointer;
  letter-spacing: 1px;
}
.pw-btn:hover { filter: brightness(1.12); }
/* Visible keyboard focus across menu/dialog controls (follows the world accent). */
.pw-card input:focus-visible,
.pw-btn:focus-visible,
.pw-bots-row button:focus-visible {
  outline: 2px solid var(--pw-accent);
  outline-offset: 2px;
}
.pw-btn:disabled { opacity: 0.45; cursor: default; }
.pw-menu-btn {
  display: block; width: 100%; box-sizing: border-box;
  margin-bottom: 10px; padding: 11px 0;
}
.pw-menu-btn.pw-secondary {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.3);
}
.pw-menu-btn.pw-secondary:hover { background: rgba(255, 255, 255, 0.18); }
.pw-code-row { display: flex; gap: 8px; margin-bottom: 10px; }
.pw-code-row input {
  flex: 1; margin-bottom: 0; text-transform: uppercase; letter-spacing: 3px;
}
.pw-code-row .pw-btn { padding: 10px 18px; }
.pw-hs-btn { margin-top: 0; }
.pw-bots-row {
  display: flex; align-items: center; justify-content: center; gap: 12px;
  margin: 0 0 10px; font-size: 13px; opacity: 0.85;
}
.pw-bots-row button {
  width: 28px; height: 28px; border-radius: 6px; cursor: pointer;
  background: rgba(255, 255, 255, 0.1); color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.3); font-family: inherit; font-size: 16px;
}
.pw-bots-row button:hover { background: rgba(255, 255, 255, 0.2); }
.pw-bots-row .pw-bots-val { min-width: 64px; text-align: center; }
.pw-world-row { margin: 0 0 4px; }
.pw-world-row .pw-world-name {
  min-width: 130px; text-align: center; font-size: 16px; font-weight: 700;
  letter-spacing: 1px; opacity: 1;
}
.pw-world-blurb {
  text-align: center; font-size: 11px; letter-spacing: 0.5px;
  opacity: 0.7; margin: 0 0 14px; min-height: 14px;
  color: var(--pw-accent, #fff);
}
.pw-world-label { font-size: 10px; letter-spacing: 2px; opacity: 0.5; margin-bottom: 4px; }
.pw-menu-divider {
  margin: 10px 0; font-size: 10px; letter-spacing: 2px; opacity: 0.5;
}
/* Three menu groups (single player / multiplayer / highscores) with a wide
   gap between them; tight 10px rhythm stays inside each group. */
.pw-menu-group { margin-bottom: 30px; }
.pw-menu-group:last-of-type { margin-bottom: 0; }
.pw-menu-group > :last-child { margin-bottom: 0; }

.pw-lobby-code { font-size: 30px; letter-spacing: 6px; margin: 4px 0 2px; font-weight: 700; }
.pw-lobby-hint { font-size: 11px; opacity: 0.65; margin: 0 0 16px; }
.pw-lobby-list { margin: 0 0 18px; text-align: left; }
.pw-lobby-list .pw-lobby-row {
  display: flex; justify-content: space-between; gap: 16px;
  padding: 6px 10px; border-radius: 6px; font-size: 14px;
  background: rgba(255, 255, 255, 0.06); margin-bottom: 6px;
}
.pw-lobby-wait { font-size: 12px; opacity: 0.7; }
.pw-go-wait { margin: 6px 0 16px; }

.pw-hs-list { margin: 6px 0 18px; text-align: left; min-width: 240px; }
.pw-hs-row {
  display: flex; gap: 12px; padding: 5px 10px; border-radius: 6px;
  font-size: 14px; background: rgba(255, 255, 255, 0.06); margin-bottom: 5px;
}
.pw-hs-row .pw-hs-rank { width: 26px; opacity: 0.6; }
.pw-hs-row .pw-hs-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pw-hs-empty { font-size: 12px; opacity: 0.6; margin: 8px 0 18px; }

.pw-popup {
  position: fixed; z-index: 7; pointer-events: none;
  font-weight: 700; font-size: 22px; text-align: center;
  text-shadow: 0 0 10px rgba(0, 0, 0, 0.85);
  animation: pw-popup-rise 1.1s ease-out forwards;
}
.pw-popup small { display: block; font-size: 12px; opacity: 0.9; }
@keyframes pw-popup-rise {
  0% { opacity: 0; transform: translate(-50%, -50%); }
  15% { opacity: 1; }
  100% { opacity: 0; transform: translate(-50%, calc(-50% - 70px)); }
}

.pw-mute {
  position: fixed; bottom: 18px; right: 18px; z-index: 6;
  background: rgba(0, 0, 0, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 10px; backdrop-filter: blur(4px);
  color: #fff; font-size: 18px; padding: 8px 12px; cursor: pointer;
}
.pw-mute:hover { background: rgba(255, 255, 255, 0.12); }
.pw-status { margin-top: 14px; font-size: 11px; opacity: 0.7; min-height: 14px; }
.pw-big { font-size: 22px; margin: 0 0 8px; }
.pw-score { font-size: 13px; opacity: 0.8; margin: 0 0 18px; }

/* HUD panels share the join-card look: dark translucent, hairline border, blur. */
.pw-roomcode, .pw-players, .pw-banner, .pw-energy-wrap {
  background: rgba(0, 0, 0, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 10px;
  backdrop-filter: blur(4px);
}
.pw-roomcode {
  position: fixed; top: 18px; left: 18px; z-index: 5;
  padding: 12px 20px; font-size: 17px; font-weight: 700; letter-spacing: 3px;
}
.pw-players {
  position: fixed; top: 18px; right: 18px; z-index: 5;
  padding: 14px 18px; font-size: 16px; min-width: 230px;
}
.pw-players .pw-row { padding: 5px 0; }
.pw-players .pw-row.dead { opacity: 0.4; text-decoration: line-through; }
.pw-players .pw-row-top { display: flex; justify-content: space-between; gap: 18px; }
.pw-players .pw-mini-track {
  height: 7px; margin-top: 5px; border-radius: 4px;
  background: rgba(255, 255, 255, 0.12); overflow: hidden;
}
.pw-players .pw-mini-bar { height: 100%; border-radius: 4px; }
.pw-banner {
  position: fixed; top: 18px; left: 50%; transform: translateX(-50%); z-index: 5;
  padding: 12px 24px; font-size: 16px; opacity: 0.95;
}
.pw-energy-wrap {
  position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); z-index: 5;
  width: min(560px, 75vw); height: 20px;
  padding: 3px; box-sizing: border-box;
}
.pw-energy-bar { height: 100%; width: 100%; transition: width 0.15s linear; border-radius: 7px; }
.pw-energy-wrap.pw-critical {
  border-color: rgba(255, 80, 80, 0.9);
  animation: pw-critical-glow 0.7s ease-in-out infinite;
}
.pw-energy-wrap.pw-critical .pw-energy-bar {
  animation: pw-critical-blink 0.7s ease-in-out infinite;
}
@keyframes pw-critical-blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.25; }
}
@keyframes pw-critical-glow {
  0%, 100% { box-shadow: 0 0 0 rgba(255, 60, 60, 0); }
  50% { box-shadow: 0 0 18px rgba(255, 60, 60, 0.75); }
}
.pw-hidden { display: none !important; }

.pw-toasts {
  position: fixed; top: 64px; left: 50%; transform: translateX(-50%); z-index: 7;
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  pointer-events: none;
}
.pw-toast {
  background: rgba(0, 0, 0, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 9px; backdrop-filter: blur(4px);
  padding: 10px 20px; font-size: 17px; white-space: nowrap;
  animation: pw-toast-rise 2.6s ease-out forwards;
}
.pw-toast b { font-weight: 700; }
@keyframes pw-toast-rise {
  0% { opacity: 0; transform: translateY(8px); }
  10% { opacity: 1; transform: translateY(0); }
  80% { opacity: 1; transform: translateY(0); }
  100% { opacity: 0; transform: translateY(-6px); }
}

.pw-countdown {
  position: fixed; inset: 0; z-index: 8;
  display: flex; align-items: center; justify-content: center;
  pointer-events: none;
}
.pw-countdown span {
  font-size: clamp(96px, 22vw, 200px);
  font-weight: 700;
  color: #fff;
  text-shadow: 0 0 28px var(--pw-accent), 0 0 90px var(--pw-accent);
  animation: pw-count-pop 1s ease-out forwards;
}
.pw-countdown span.pw-go {
  color: var(--pw-accent);
  text-shadow: 0 0 32px currentColor, 0 0 110px currentColor;
}
@keyframes pw-count-pop {
  0%   { transform: scale(2.4); opacity: 0; }
  22%  { transform: scale(1);   opacity: 1; }
  78%  { transform: scale(0.96); opacity: 1; }
  100% { transform: scale(0.7); opacity: 0; }
}
`

export interface LobbyView {
  roomId: string
  players: { name: string; slot: number; isHost: boolean; isMe: boolean }[]
  isHost: boolean
  showShareHint: boolean
}

export class UI {
  onPlay: (mode: JoinMode, name: string, roomCode?: string, bots?: number) => void = () => {}
  onStartGame: () => void = () => {}
  onPlayAgain: () => void = () => {}
  onMainMenu: () => void = () => {}
  /** Fired for each countdown step; value is 3..1 or 'go'. */
  onCountdownStep: (value: number | 'go') => void = () => {}
  /** Toggle sound; must return the new enabled state for the icon. */
  onToggleSound: () => boolean = () => true
  /** Menu HIGHSCORES button; main fetches and calls showHighscores. */
  onShowHighscores: () => void = () => {}
  /** World carousel arrows; main swaps the preview planet and calls setWorldName. */
  onWorldChange: (delta: number) => void = () => {}
  /** Highscores screen world arrows; main re-fetches that world's table. */
  onHsWorldChange: (delta: number) => void = () => {}

  private joinOverlay: HTMLDivElement
  private joinStatus: HTMLDivElement
  private menuButtons: HTMLButtonElement[] = []
  private nameInput: HTMLInputElement
  private codeInput: HTMLInputElement
  private worldNameEl!: HTMLSpanElement
  private worldBlurbEl!: HTMLDivElement
  private botCount = Math.max(0, Math.min(3, Number(localStorage.getItem('pw-bots') ?? 2)))
  private deathOverlay: HTMLDivElement
  private deathTitle: HTMLParagraphElement
  private deathScore: HTMLParagraphElement
  private gameOverOverlay: HTMLDivElement
  private gameOverTitle: HTMLParagraphElement
  private gameOverScore: HTMLParagraphElement
  private gameOverWait: HTMLDivElement
  private gameOverPlayBtn: HTMLButtonElement
  private roomCodeEl: HTMLDivElement
  private playersEl: HTMLDivElement
  private bannerEl: HTMLDivElement
  private energyWrap: HTMLDivElement
  private energyBar: HTMLDivElement
  private countdownEl: HTMLDivElement | null = null
  private countdownTimer: number | null = null
  private muteBtn!: HTMLButtonElement
  private hsOverlay!: HTMLDivElement
  private hsTitle!: HTMLParagraphElement
  private hsList!: HTMLDivElement
  private toastsEl!: HTMLDivElement
  private lobbyOverlay: HTMLDivElement
  private lobbyCode: HTMLParagraphElement
  private lobbyHint: HTMLParagraphElement
  private lobbyList: HTMLDivElement
  private lobbyStartBtn: HTMLButtonElement
  private lobbyWait: HTMLDivElement

  constructor() {
    const style = document.createElement('style')
    style.textContent = CSS
    document.head.appendChild(style)

    // --- join screen / main menu ---
    this.joinOverlay = el('div', 'pw-overlay')
    const joinCard = el('div', 'pw-card')
    joinCard.innerHTML = `<h1>🪱 PLANETWORM</h1>
      <p class="pw-sub">crawl &middot; eat &middot; outlive the others</p>`
    this.nameInput = document.createElement('input')
    this.nameInput.placeholder = 'worm name'
    this.nameInput.maxLength = 16
    this.nameInput.required = true
    this.nameInput.value = localStorage.getItem('pw-name') ?? ''

    const playerName = () => this.nameInput.value.trim()
    const menuButton = (label: string, secondary: boolean, onClick: () => void) => {
      const btn = document.createElement('button')
      btn.className = `pw-btn pw-menu-btn${secondary ? ' pw-secondary' : ''}`
      btn.textContent = label
      btn.addEventListener('click', onClick)
      this.menuButtons.push(btn)
      return btn
    }

    // World carousel: ◂ name ▸ cycles the preview planet (applies to solo + create).
    const worldLabel = el('div', 'pw-world-label')
    worldLabel.textContent = 'WORLD'
    const worldRow = el('div', 'pw-bots-row pw-world-row')
    const worldPrev = document.createElement('button')
    worldPrev.textContent = '◂'
    this.worldNameEl = el('span', 'pw-bots-val pw-world-name')
    const worldNext = document.createElement('button')
    worldNext.textContent = '▸'
    worldPrev.addEventListener('click', () => this.onWorldChange(-1))
    worldNext.addEventListener('click', () => this.onWorldChange(1))
    worldRow.append(worldPrev, this.worldNameEl, worldNext)
    this.worldBlurbEl = el('div', 'pw-world-blurb')

    const soloBtn = menuButton('SINGLE PLAYER', false, () =>
      this.submit('solo', playerName()),
    )

    // Bot-count stepper (single player opponents, 0–3).
    const botsRow = el('div', 'pw-bots-row')
    const botsDec = document.createElement('button')
    botsDec.textContent = '−'
    const botsVal = el('span', 'pw-bots-val')
    const botsInc = document.createElement('button')
    botsInc.textContent = '+'
    const renderBots = () => {
      botsVal.textContent = this.botCount === 0 ? 'no bots' : `vs ${this.botCount} bot${this.botCount > 1 ? 's' : ''}`
    }
    const setBots = (n: number) => {
      this.botCount = Math.max(0, Math.min(3, n))
      localStorage.setItem('pw-bots', String(this.botCount))
      renderBots()
    }
    botsDec.addEventListener('click', () => setBots(this.botCount - 1))
    botsInc.addEventListener('click', () => setBots(this.botCount + 1))
    renderBots()
    botsRow.append(botsDec, botsVal, botsInc)

    const createBtn = menuButton('MULTIPLAYER · CREATE ROOM', true, () =>
      this.submit('create', playerName()),
    )

    // Join-by-code row: code field + button.
    const codeRow = el('div', 'pw-code-row')
    this.codeInput = document.createElement('input')
    this.codeInput.placeholder = 'CODE'
    this.codeInput.maxLength = 4
    const codeBtn = document.createElement('button')
    codeBtn.className = 'pw-btn pw-secondary'
    codeBtn.textContent = 'JOIN'
    this.menuButtons.push(codeBtn)
    const submitCode = () => {
      const code = this.codeInput.value.trim().toUpperCase()
      if (code.length < 4) {
        this.setJoinStatus('enter a 4-letter room code', true)
        return
      }
      this.submit('code', playerName(), code)
    }
    codeBtn.addEventListener('click', submitCode)
    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitCode()
    })
    codeRow.append(this.codeInput, codeBtn)

    const divider = el('div', 'pw-menu-divider')
    divider.textContent = '— or join a friend —'

    // Highscores works without a name; bypass the name-required submit path.
    const hsBtn = document.createElement('button')
    hsBtn.className = 'pw-btn pw-menu-btn pw-secondary pw-hs-btn'
    hsBtn.textContent = '🏆 HIGHSCORES'
    hsBtn.addEventListener('click', () => this.onShowHighscores())
    this.menuButtons.push(hsBtn)

    // Three groups with a wider gap between them: single player, multiplayer,
    // highscores. Name input stays shared at the top.
    const soloGroup = el('div', 'pw-menu-group')
    soloGroup.append(soloBtn, botsRow)
    const mpGroup = el('div', 'pw-menu-group')
    mpGroup.append(createBtn, divider, codeRow)
    const hsGroup = el('div', 'pw-menu-group')
    hsGroup.append(hsBtn)

    this.joinStatus = el('div', 'pw-status')
    joinCard.append(this.nameInput, worldLabel, worldRow, this.worldBlurbEl, soloGroup, mpGroup, hsGroup, this.joinStatus)
    this.joinOverlay.appendChild(joinCard)

    // --- highscores screen ---
    this.hsOverlay = el('div', 'pw-overlay pw-hidden')
    const hsCard = el('div', 'pw-card')
    // Title flanked by ◂ ▸ arrows that traverse each world's table (same carousel
    // pattern as the menu's world picker).
    const hsNav = el('div', 'pw-bots-row pw-world-row')
    const hsPrev = document.createElement('button')
    hsPrev.textContent = '◂'
    this.hsTitle = el('p', 'pw-big')
    this.hsTitle.textContent = '🏆 TOP 10'
    const hsNext = document.createElement('button')
    hsNext.textContent = '▸'
    hsPrev.addEventListener('click', () => this.onHsWorldChange(-1))
    hsNext.addEventListener('click', () => this.onHsWorldChange(1))
    hsNav.append(hsPrev, this.hsTitle, hsNext)
    this.hsList = el('div', 'pw-hs-list')
    const hsBack = document.createElement('button')
    hsBack.className = 'pw-btn pw-menu-btn'
    hsBack.textContent = 'MAIN MENU'
    hsBack.addEventListener('click', () => {
      this.hsOverlay.classList.add('pw-hidden')
      this.joinOverlay.classList.remove('pw-hidden')
      this.focusIn(this.joinOverlay, this.nameInput)
    })
    hsCard.append(hsNav, this.hsList, hsBack)
    this.hsOverlay.appendChild(hsCard)

    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.submit('solo', playerName())
    })

    // --- multiplayer lobby ---
    this.lobbyOverlay = el('div', 'pw-overlay pw-hidden')
    const lobbyCard = el('div', 'pw-card')
    const lobbyTitle = el('p', 'pw-sub')
    lobbyTitle.textContent = 'ROOM'
    this.lobbyCode = el('p', 'pw-lobby-code')
    this.lobbyHint = el('p', 'pw-lobby-hint')
    this.lobbyList = el('div', 'pw-lobby-list')
    this.lobbyStartBtn = document.createElement('button')
    this.lobbyStartBtn.className = 'pw-btn'
    this.lobbyStartBtn.textContent = 'START GAME'
    this.lobbyStartBtn.addEventListener('click', () => {
      this.lobbyStartBtn.disabled = true
      this.onStartGame()
    })
    this.lobbyWait = el('div', 'pw-lobby-wait')
    this.lobbyWait.textContent = 'waiting for the host to start…'
    lobbyCard.append(
      lobbyTitle,
      this.lobbyCode,
      this.lobbyHint,
      this.lobbyList,
      this.lobbyStartBtn,
      this.lobbyWait,
    )
    this.lobbyOverlay.appendChild(lobbyCard)

    // --- death screen ---
    this.deathOverlay = el('div', 'pw-overlay pw-hidden')
    const deathCard = el('div', 'pw-card')
    this.deathTitle = el('p', 'pw-big')
    this.deathTitle.textContent = 'You starved! 💀'
    this.deathScore = el('p', 'pw-score')
    const deathHint = el('div', 'pw-status')
    deathHint.textContent = 'spectating until the round ends…'
    deathCard.append(this.deathTitle, this.deathScore, deathHint)
    this.deathOverlay.appendChild(deathCard)

    // --- game over screen ---
    this.gameOverOverlay = el('div', 'pw-overlay pw-hidden')
    const goCard = el('div', 'pw-card')
    this.gameOverTitle = el('p', 'pw-big')
    this.gameOverScore = el('p', 'pw-score')
    this.gameOverWait = el('div', 'pw-lobby-wait pw-go-wait')
    this.gameOverPlayBtn = document.createElement('button')
    this.gameOverPlayBtn.className = 'pw-btn pw-menu-btn'
    this.gameOverPlayBtn.textContent = 'PLAY AGAIN'
    this.gameOverPlayBtn.addEventListener('click', () => this.onPlayAgain())
    const menuBtn = document.createElement('button')
    menuBtn.className = 'pw-btn pw-menu-btn pw-secondary'
    menuBtn.textContent = 'MAIN MENU'
    menuBtn.addEventListener('click', () => this.onMainMenu())
    goCard.append(this.gameOverTitle, this.gameOverScore, this.gameOverWait, this.gameOverPlayBtn, menuBtn)
    this.gameOverOverlay.appendChild(goCard)

    // --- HUD ---
    this.roomCodeEl = el('div', 'pw-roomcode pw-hidden')
    this.playersEl = el('div', 'pw-players pw-hidden')
    this.bannerEl = el('div', 'pw-banner pw-hidden')
    this.energyWrap = el('div', 'pw-energy-wrap pw-hidden')
    this.energyBar = el('div', 'pw-energy-bar')
    this.energyWrap.appendChild(this.energyBar)

    // --- sound toggle ---
    this.muteBtn = document.createElement('button')
    this.muteBtn.className = 'pw-mute'
    this.muteBtn.title = 'toggle sound'
    this.muteBtn.addEventListener('click', () => {
      this.setSoundIcon(this.onToggleSound())
    })

    document.body.append(
      this.joinOverlay,
      this.hsOverlay,
      this.lobbyOverlay,
      this.deathOverlay,
      this.gameOverOverlay,
      this.roomCodeEl,
      this.playersEl,
      this.bannerEl,
      this.energyWrap,
      this.muteBtn,
    )

    this.toastsEl = el('div', 'pw-toasts')
    document.body.appendChild(this.toastsEl)

    // Keyboard navigation for the active menu/dialog: Arrow Up/Down move the
    // focus highlight; Enter/Space activate via native button/input behavior.
    window.addEventListener('keydown', (e) => this.handleNavKey(e))
    // Focus the first menu control on load.
    setTimeout(() => this.nameInput.focus(), 0)
  }

  // --- keyboard navigation -------------------------------------------------

  /** The visible overlay whose controls are keyboard-navigable (one at a time). */
  private activeNav(): HTMLElement | null {
    for (const ov of [this.gameOverOverlay, this.lobbyOverlay, this.hsOverlay, this.joinOverlay]) {
      if (!ov.classList.contains('pw-hidden')) return ov
    }
    return null
  }

  private focusables(overlay: HTMLElement): HTMLElement[] {
    return [...overlay.querySelectorAll<HTMLElement>('input, button')].filter(
      (e) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled,
    )
  }

  private handleNavKey(e: KeyboardEvent): void {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const overlay = this.activeNav()
    if (!overlay) return // in-game: let the worm controls handle arrows
    const items = this.focusables(overlay)
    if (items.length === 0) return
    e.preventDefault()
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const next =
      e.key === 'ArrowDown'
        ? idx < 0
          ? 0
          : (idx + 1) % items.length
        : idx < 0
          ? items.length - 1
          : (idx - 1 + items.length) % items.length
    items[next].focus()
  }

  /** Focus the first visible control in an overlay (or a preferred one). */
  private focusIn(overlay: HTMLElement, preferred?: HTMLElement | null): void {
    setTimeout(() => {
      if (preferred && preferred.offsetParent !== null && !(preferred as HTMLButtonElement).disabled) {
        preferred.focus()
        return
      }
      this.focusables(overlay)[0]?.focus()
    }, 0)
  }

  /** Transient kill-feed toast when a worm dies (any player or bot). */
  showDeathToast(name: string, slot: number, cause: DeathCause): void {
    const color = WORM_COLORS[slot] ?? '#fff'
    const verb = cause === 'crashed' ? 'crashed' : 'starved'
    const toast = el('div', 'pw-toast')
    toast.innerHTML = `<b style="color:${color}">${escapeHtml(name)}</b> ${verb}!`
    toast.addEventListener('animationend', () => toast.remove())
    this.toastsEl.appendChild(toast)
    // Newest on top; cap the stack so a pileup doesn't flood the screen.
    while (this.toastsEl.childElementCount > 4) this.toastsEl.firstElementChild?.remove()
  }

  setSoundIcon(enabled: boolean): void {
    this.muteBtn.textContent = enabled ? '🔊' : '🔇'
  }

  setWorldName(name: string, blurb = ''): void {
    this.worldNameEl.textContent = name
    this.worldBlurbEl.textContent = blurb
  }

  /** Re-theme the menu/UI highlight to the current world's accent color. */
  setAccent(color: string): void {
    document.documentElement.style.setProperty('--pw-accent', color)
  }

  /** Show a world's top-10 table over the (hidden) main menu. */
  showHighscores(entries: HighscoreEntry[], worldName = ''): void {
    this.hsTitle.textContent = worldName ? `🏆 TOP 10 — ${worldName}` : '🏆 TOP 10'
    this.hsList.innerHTML =
      entries.length === 0
        ? '<div class="pw-hs-empty">no scores yet — go eat something!</div>'
        : entries
            .map(
              (e, i) => `<div class="pw-hs-row">
                <span class="pw-hs-rank">${i + 1}.</span>
                <span class="pw-hs-name">${escapeHtml(e.name)}</span>
                <span>${e.score}</span>
              </div>`,
            )
            .join('')
    this.joinOverlay.classList.add('pw-hidden')
    this.hsOverlay.classList.remove('pw-hidden')
    this.setJoinStatus('', true)
    this.focusIn(this.hsOverlay)
  }

  /** Render or refresh the multiplayer lobby card. */
  updateLobby(view: LobbyView | null): void {
    if (!view) {
      this.lobbyOverlay.classList.add('pw-hidden')
      return
    }
    this.lobbyOverlay.classList.remove('pw-hidden')
    this.lobbyCode.textContent = view.roomId
    this.lobbyHint.textContent = view.showShareHint
      ? 'share this code so friends can join'
      : `${view.players.length}/4 players`
    this.lobbyList.innerHTML = view.players
      .map(
        (p) => `<div class="pw-lobby-row">
          <span style="color:${WORM_COLORS[p.slot] ?? '#fff'}">${escapeHtml(p.name)}${p.isMe ? ' ◂' : ''}</span>
          <span>${p.isHost ? 'HOST' : ''}</span>
        </div>`,
      )
      .join('')
    this.lobbyStartBtn.classList.toggle('pw-hidden', !view.isHost)
    if (view.isHost) this.lobbyStartBtn.disabled = false
    this.lobbyWait.classList.toggle('pw-hidden', view.isHost)
    // Host: focus START when the lobby first appears (don't steal focus each tick).
    if (view.isHost && !this.lobbyOverlay.contains(document.activeElement)) {
      this.focusIn(this.lobbyOverlay, this.lobbyStartBtn)
    }
  }

  get endScreenVisible(): boolean {
    return (
      !this.deathOverlay.classList.contains('pw-hidden') ||
      !this.gameOverOverlay.classList.contains('pw-hidden')
    )
  }

  private submit(mode: JoinMode, name: string, roomCode?: string): void {
    if (!name) {
      this.setJoinStatus('enter a worm name first', true)
      this.nameInput.focus()
      return
    }
    localStorage.setItem('pw-name', name)
    for (const btn of this.menuButtons) btn.disabled = true
    this.onPlay(mode, name, roomCode, this.botCount)
  }

  setJoinStatus(text: string, reenable = false): void {
    this.joinStatus.textContent = text
    if (reenable) for (const btn of this.menuButtons) btn.disabled = false
  }

  showHUD(roomCode: string): void {
    this.joinOverlay.classList.add('pw-hidden')
    this.roomCodeEl.textContent = `ROOM ${roomCode}`
    this.roomCodeEl.classList.remove('pw-hidden')
    this.playersEl.classList.remove('pw-hidden')
    this.energyWrap.classList.remove('pw-hidden')
  }

  setBanner(text: string | null): void {
    if (text === null) {
      this.bannerEl.classList.add('pw-hidden')
    } else {
      this.bannerEl.textContent = text
      this.bannerEl.classList.remove('pw-hidden')
    }
  }

  updateEnergy(energy: number): void {
    const pct = Math.max(0, Math.min(100, energy))
    this.energyBar.style.width = `${pct}%`
    // green -> yellow -> red as energy drops
    this.energyBar.style.background = `hsl(${(pct / 100) * 115}, 85%, 52%)`
    // Critical: blink the bar and pulse a red glow on the frame.
    this.energyWrap.classList.toggle('pw-critical', pct > 0 && pct < CRITICAL_ENERGY)
  }

  updatePlayers(worms: WormState[], myId: string): void {
    const rows = [...worms]
      .sort((a, b) => a.slot - b.slot)
      .map((w) => {
        const color = WORM_COLORS[w.slot]
        const me = w.id === myId ? ' ◂' : ''
        const energy = w.alive ? Math.max(0, Math.min(100, w.energy)) : 0
        return `<div class="pw-row${w.alive ? '' : ' dead'}">
          <div class="pw-row-top">
            <span style="color:${color}">${escapeHtml(w.name)}${me}</span>
            <span>${w.score}</span>
          </div>
          <div class="pw-mini-track">
            <div class="pw-mini-bar" style="width:${energy}%;background:hsl(${(energy / 100) * 115}, 85%, 52%)"></div>
          </div>
        </div>`
      })
    this.playersEl.innerHTML = rows.join('') || '<div class="pw-row">waiting…</div>'
  }

  /** 3… 2… 1… GO! — each step is a fresh element so the pop animation restarts. */
  showCountdown(seconds: number): void {
    this.clearCountdown()
    this.countdownEl = el('div', 'pw-countdown')
    document.body.appendChild(this.countdownEl)
    let value = seconds
    const showStep = () => {
      if (!this.countdownEl) return
      this.countdownEl.innerHTML = ''
      const span = document.createElement('span')
      if (value > 0) {
        span.textContent = String(value)
        this.onCountdownStep(value)
      } else {
        span.textContent = 'GO!'
        span.classList.add('pw-go')
        this.onCountdownStep('go')
        this.countdownTimer = window.setTimeout(() => this.clearCountdown(), 900)
        return void this.countdownEl.appendChild(span)
      }
      this.countdownEl.appendChild(span)
      value--
      this.countdownTimer = window.setTimeout(showStep, 1000)
    }
    showStep()
  }

  private clearCountdown(): void {
    if (this.countdownTimer !== null) {
      window.clearTimeout(this.countdownTimer)
      this.countdownTimer = null
    }
    this.countdownEl?.remove()
    this.countdownEl = null
  }

  showDeath(score: number, cause: DeathCause = 'starved'): void {
    this.deathTitle.textContent = cause === 'crashed' ? 'You crashed! 💥' : 'You starved! 💀'
    this.deathScore.textContent = `score: ${score} segments`
    this.deathOverlay.classList.remove('pw-hidden')
  }

  showGameOver(
    text: string,
    scoreLine = '',
    opts: { showPlayAgain?: boolean; showWait?: boolean } = {},
  ): void {
    const { showPlayAgain = true, showWait = false } = opts
    this.deathOverlay.classList.add('pw-hidden')
    this.gameOverTitle.textContent = text
    this.gameOverScore.textContent = scoreLine
    this.gameOverScore.classList.toggle('pw-hidden', scoreLine === '')
    this.gameOverPlayBtn.disabled = false
    this.gameOverPlayBtn.classList.toggle('pw-hidden', !showPlayAgain)
    this.gameOverWait.textContent = 'waiting for the host to start the game…'
    this.gameOverWait.classList.toggle('pw-hidden', !showWait)
    this.gameOverOverlay.classList.remove('pw-hidden')
    // Focus the primary action (Play Again, else Main Menu) on first show.
    if (!this.gameOverOverlay.contains(document.activeElement)) {
      this.focusIn(this.gameOverOverlay, showPlayAgain ? this.gameOverPlayBtn : null)
    }
  }

  /** Host clicked Play Again: keep the card up showing progress until start. */
  gameOverStarting(): void {
    this.gameOverPlayBtn.classList.add('pw-hidden')
    this.gameOverWait.textContent = 'starting next round…'
    this.gameOverWait.classList.remove('pw-hidden')
  }

  hideEndScreens(): void {
    this.deathOverlay.classList.add('pw-hidden')
    this.gameOverOverlay.classList.add('pw-hidden')
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  return node
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}
