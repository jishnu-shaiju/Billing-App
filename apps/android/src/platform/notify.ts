import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import type { Notifier } from './types'

/*
 * Reminders shown by the phone itself (@capacitor/local-notifications):
 * they are kept by Android on this phone and need no internet. Times are not
 * exact to the minute on purpose (no exact-alarm permission is asked for);
 * Android may show one some minutes late to save battery.
 * In a desktop browser nothing is shown.
 */
export const phoneNotifier: Notifier = {
  async allowed() {
    if (!Capacitor.isNativePlatform()) return false
    return (await LocalNotifications.checkPermissions()).display === 'granted'
  },
  async ask() {
    if (!Capacitor.isNativePlatform()) return false
    if ((await LocalNotifications.checkPermissions()).display === 'granted') return true
    return (await LocalNotifications.requestPermissions()).display === 'granted'
  },
  async schedule(list) {
    if (!Capacitor.isNativePlatform() || list.length === 0) return
    await LocalNotifications.schedule({
      notifications: list.map((notice) => ({ id: notice.id, title: notice.title, body: notice.body, ...(notice.at ? { schedule: { at: notice.at, allowWhileIdle: false } } : {}) })),
    })
  },
  async clear() {
    if (!Capacitor.isNativePlatform()) return
    const waiting = (await LocalNotifications.getPending()).notifications
    if (waiting.length > 0) await LocalNotifications.cancel({ notifications: waiting.map((notice) => ({ id: notice.id })) })
  },
}
