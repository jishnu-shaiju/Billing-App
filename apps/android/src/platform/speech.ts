import { Capacitor, registerPlugin } from '@capacitor/core'

/*
 * Saying a product name instead of typing it (android/…/ShopSpeechPlugin.kt).
 * The phone's own "speak now" window does the listening. It is asked to work
 * without the internet, which it can only do when the phone has the offline
 * speech pack for that language.
 */
interface ShopSpeechPlugin {
  available(): Promise<{ available: boolean }>
  listen(options: { language: 'en-IN' | 'ml-IN'; prompt: string }): Promise<{ text: string }>
}

const plugin = registerPlugin<ShopSpeechPlugin>('ShopSpeech')

/** Whether this phone has an app that can listen. */
export async function speechAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    return (await plugin.available()).available
  } catch {
    return false
  }
}

/** Opens the "speak now" window and gives the words heard; empty when it was closed or nothing was understood. */
export async function listenOnce(lang: 'en' | 'ml', prompt: string): Promise<string> {
  if (!Capacitor.isNativePlatform()) throw new Error('This phone has no app that can listen to speech.')
  try {
    return (await plugin.listen({ language: lang === 'ml' ? 'ml-IN' : 'en-IN', prompt })).text.trim()
  } catch (error) {
    throw new Error(String((error as { message?: unknown } | null)?.message ?? error))
  }
}
