/**
 * A short beep and a buzz when the camera has read a barcode, so nobody has to look at the screen.
 * The beep can be switched off in the camera (kept on this phone); the buzz stays.
 */
const KEY = 'pos.phone.scanBeep'

export function beepWanted(): boolean {
  try { return globalThis.localStorage?.getItem(KEY) !== 'off' } catch { return true }
}

export function saveBeepWanted(on: boolean): void {
  try { globalThis.localStorage?.setItem(KEY, on ? 'on' : 'off') } catch { /* asked again next time */ }
}

type AudioMaker = typeof AudioContext
let audio: AudioContext | null = null

/** Made while the camera opens (just after the tap that opened it), so the phone lets it play later. */
export function readySignal(): void {
  try {
    const Maker = (globalThis as { AudioContext?: AudioMaker; webkitAudioContext?: AudioMaker }).AudioContext ?? (globalThis as { webkitAudioContext?: AudioMaker }).webkitAudioContext
    if (!Maker) return
    audio = audio ?? new Maker()
    if (audio.state === 'suspended') void audio.resume().catch(() => undefined)
  } catch { /* no sound on this phone */ }
}

export function signalRead(): void {
  try { globalThis.navigator?.vibrate?.(60) } catch { /* no buzzer */ }
  if (!beepWanted() || !audio) return
  try {
    const tone = audio.createOscillator()
    const loud = audio.createGain()
    const now = audio.currentTime
    tone.type = 'square'
    tone.frequency.value = 1760
    loud.gain.setValueAtTime(0.0001, now)
    loud.gain.exponentialRampToValueAtTime(0.18, now + 0.01)
    loud.gain.exponentialRampToValueAtTime(0.0001, now + 0.12)
    tone.connect(loud).connect(audio.destination)
    tone.start(now)
    tone.stop(now + 0.13)
  } catch { /* the read itself is what matters */ }
}
