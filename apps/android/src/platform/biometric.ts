import { Capacitor, registerPlugin } from '@capacitor/core'

/*
 * Fingerprint or face for quick unlock (android/…/ShopBiometricPlugin.kt,
 * androidx.biometric). It only answers yes or no; the PIN stays the real
 * check and must always be offered beside it.
 */
export type BiometricReason = 'ok' | 'none_enrolled' | 'no_hardware' | 'update_required' | 'unavailable'

interface ShopBiometricPlugin {
  available(): Promise<{ available: boolean; reason: BiometricReason }>
  confirm(options: { title: string; subtitle?: string; cancel: string }): Promise<{ ok: boolean }>
}

const plugin = registerPlugin<ShopBiometricPlugin>('ShopBiometric')

/** Whether a fingerprint can be asked for now; `reason` says why not ('none_enrolled': none saved in Android's settings). */
export function biometricAvailable(): Promise<{ available: boolean; reason: BiometricReason }> {
  return Capacitor.isNativePlatform() ? plugin.available() : Promise.resolve({ available: false, reason: 'no_hardware' })
}

/** Thrown by confirmBiometric when Android has locked the sensor after too many wrong tries: use the PIN. */
export class BiometricLocked extends Error {
  constructor() {
    super('locked')
  }
}

/**
 * Shows Android's fingerprint prompt. `cancel` is the label of its cancel button.
 * true: recognised. false: the user cancelled. Throws BiometricLocked after
 * too many wrong tries, or an Error with Android's own sentence otherwise.
 */
export async function confirmBiometric(title: string, subtitle: string, cancel: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    return (await plugin.confirm({ title, subtitle, cancel })).ok
  } catch (error) {
    const message = String((error as { message?: unknown } | null)?.message ?? error)
    if (message === 'cancelled') return false
    if (message === 'locked') throw new BiometricLocked()
    throw new Error(message)
  }
}
