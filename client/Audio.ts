// Procedural audio: ambient space-pad music and synth SFX via Web Audio —
// no assets, no dependencies. Construction is lazy: browsers only allow an
// AudioContext after a user gesture, so call unlock() from a click handler.

const MUSIC_VOLUME = 0.5
const SFX_VOLUME = 0.8
// A-minor pentatonic, mellow register.
const PLUCK_NOTES = [220, 261.63, 293.66, 329.63, 392, 440, 523.25]

export class GameAudio {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private sfx: GainNode | null = null
  private pluckTimer: number | null = null
  enabled = localStorage.getItem('pw-sound') !== 'off'

  /** Create the context and start the ambient music. Safe to call repeatedly. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      return
    }
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.master.gain.value = this.enabled ? 1 : 0
    this.master.connect(this.ctx.destination)
    this.sfx = this.ctx.createGain()
    this.sfx.gain.value = SFX_VOLUME
    this.sfx.connect(this.master)
    this.startMusic()
  }

  toggle(): boolean {
    this.enabled = !this.enabled
    localStorage.setItem('pw-sound', this.enabled ? 'on' : 'off')
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 1 : 0, this.ctx.currentTime, 0.05)
    }
    return this.enabled
  }

  // --- music ---------------------------------------------------------

  private startMusic(): void {
    const ctx = this.ctx!
    const music = ctx.createGain()
    music.gain.value = MUSIC_VOLUME
    music.connect(this.master!)

    // Soft drone: three detuned oscillators through a slowly breathing filter.
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 320
    filter.connect(music)
    const droneGain = ctx.createGain()
    droneGain.gain.value = 0.05
    droneGain.connect(filter)
    for (const [freq, detune] of [
      [55, 0],
      [110, 5],
      [164.81, -4],
    ]) {
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.value = freq
      osc.detune.value = detune
      osc.connect(droneGain)
      osc.start()
    }
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 0.05
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 140
    lfo.connect(lfoGain)
    lfoGain.connect(filter.frequency)
    lfo.start()

    // Echo bus gives the plucks a little space.
    const delay = ctx.createDelay(1)
    delay.delayTime.value = 0.42
    const feedback = ctx.createGain()
    feedback.gain.value = 0.32
    const wet = ctx.createGain()
    wet.gain.value = 0.3
    delay.connect(feedback)
    feedback.connect(delay)
    delay.connect(wet)
    wet.connect(music)
    this.pluckBus = ctx.createGain()
    this.pluckBus.gain.value = 0.055
    this.pluckBus.connect(music)
    this.pluckBus.connect(delay)

    // Sparse generative plucks.
    const schedule = () => {
      this.pluck()
      this.pluckTimer = window.setTimeout(schedule, 2200 + Math.random() * 4500)
    }
    this.pluckTimer = window.setTimeout(schedule, 1500)
  }

  private pluckBus: GainNode | null = null

  private pluck(): void {
    const ctx = this.ctx
    if (!ctx || !this.pluckBus || document.hidden) return
    const note = PLUCK_NOTES[Math.floor(Math.random() * PLUCK_NOTES.length)]
    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.value = note
    const env = ctx.createGain()
    const t = ctx.currentTime
    env.gain.setValueAtTime(0, t)
    env.gain.linearRampToValueAtTime(1, t + 0.02)
    env.gain.exponentialRampToValueAtTime(0.001, t + 1.6)
    osc.connect(env)
    env.connect(this.pluckBus)
    osc.start(t)
    osc.stop(t + 1.7)
  }

  // --- SFX helpers -----------------------------------------------------

  private blip(
    freqFrom: number,
    freqTo: number,
    duration: number,
    volume: number,
    type: OscillatorType = 'triangle',
    when = 0,
  ): void {
    const ctx = this.ctx
    if (!ctx || !this.sfx) return
    const t = ctx.currentTime + when
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(freqFrom, t)
    osc.frequency.exponentialRampToValueAtTime(Math.max(freqTo, 1), t + duration)
    const env = ctx.createGain()
    env.gain.setValueAtTime(volume, t)
    env.gain.exponentialRampToValueAtTime(0.001, t + duration)
    osc.connect(env)
    env.connect(this.sfx)
    osc.start(t)
    osc.stop(t + duration + 0.05)
  }

  private crunchNoise(volume: number): void {
    const ctx = this.ctx
    if (!ctx || !this.sfx) return
    const length = Math.floor(ctx.sampleRate * 0.07)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length)
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = 1900
    band.Q.value = 0.8
    const env = ctx.createGain()
    env.gain.value = volume
    src.connect(band)
    band.connect(env)
    env.connect(this.sfx)
    src.start()
  }

  // --- game events -----------------------------------------------------

  playEat(own: boolean): void {
    const v = own ? 0.16 : 0.05
    this.crunchNoise(v * 1.4)
    this.blip(520, 920, 0.12, v)
  }

  playDeath(): void {
    this.blip(320, 70, 0.7, 0.18, 'sawtooth')
  }

  /** Soft leafy rustle when a bush is eaten — quieter than the food crunch. */
  playRustle(): void {
    const ctx = this.ctx
    if (!ctx || !this.sfx) return
    const length = Math.floor(ctx.sampleRate * 0.18)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) {
      const env = (1 - i / length) ** 1.5
      data[i] = (Math.random() * 2 - 1) * env
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = 3200
    band.Q.value = 0.5
    const env = ctx.createGain()
    env.gain.value = 0.09
    src.connect(band)
    band.connect(env)
    env.connect(this.sfx)
    src.start()
  }

  playCountTick(): void {
    this.blip(880, 860, 0.07, 0.1, 'square')
  }

  playGo(): void {
    this.blip(1240, 1320, 0.2, 0.12, 'square')
  }

  playWin(): void {
    const notes = [392, 523.25, 659.25, 783.99]
    notes.forEach((n, i) => this.blip(n, n, 0.22, 0.12, 'triangle', i * 0.12))
  }

  playLose(): void {
    this.blip(330, 320, 0.25, 0.1)
    this.blip(247, 240, 0.4, 0.1, 'triangle', 0.22)
  }

  /** Rising whoosh while the meteor is inbound. */
  playMeteorWarning(): void {
    this.blip(90, 420, 1.4, 0.09, 'sawtooth')
    this.blip(60, 280, 1.4, 0.07, 'triangle', 0.1)
  }

  /** Deep impact boom: pitch-dropping sine plus a low noise burst. */
  playImpact(): void {
    this.blip(140, 32, 0.9, 0.3, 'sine')
    const ctx = this.ctx
    if (!ctx || !this.sfx) return
    const length = Math.floor(ctx.sampleRate * 0.5)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const low = ctx.createBiquadFilter()
    low.type = 'lowpass'
    low.frequency.value = 420
    const env = ctx.createGain()
    env.gain.value = 0.25
    src.connect(low)
    low.connect(env)
    env.connect(this.sfx)
    src.start()
  }

  /** A light two-note chirp as a bird dives in. Pitch is jittered per call so a
   * whole flock reads as a chorus rather than one tone; kept quiet since many
   * birds call at once. */
  playBirdCall(): void {
    const base = 1700 + Math.random() * 700
    this.blip(base, base * 1.4, 0.07, 0.05, 'sine') // quick rise
    this.blip(base * 1.4, base * 0.95, 0.08, 0.045, 'sine', 0.09) // fall, a beat later
  }

  /** A brief, harsh squawk plus feathery texture when a bird strikes. */
  playBirdImpact(): void {
    const base = 1300 + Math.random() * 500
    this.blip(base, base * 0.45, 0.16, 0.11, 'sawtooth') // descending screech
    this.blip(base * 1.5, base * 0.8, 0.1, 0.05, 'triangle') // harmonic
    this.crunchNoise(0.08) // feather/impact texture
  }
}
