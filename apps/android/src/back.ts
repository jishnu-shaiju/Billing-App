import { useEffect, useRef } from 'react'

/*
 * The phone's back button and back gesture. Whatever is on top answers it:
 * the camera, then a sheet, then a page with a way back, then the tabs.
 * When nothing answers, the app goes to the background, as any app does.
 */

export const BACK_LEVEL = { tabs: 1, screen: 2, sheet: 3, camera: 4 } as const

interface Waiting { level: number; order: number; run: () => void }
const waiting: Waiting[] = []
let counter = 0

/** Answers "back" once. False when nothing on screen has a way back. */
export function pressBack(): boolean {
  let top: Waiting | undefined
  for (const each of waiting) if (!top || each.level > top.level || (each.level === top.level && each.order > top.order)) top = each
  if (!top) return false
  top.run()
  return true
}

/** While this is on screen, the phone's back does this. Leave the handler out for a page with no way back. */
export function useBack(handler: (() => void) | undefined, level: number = BACK_LEVEL.screen): void {
  const latest = useRef(handler)
  latest.current = handler
  const has = Boolean(handler)
  useEffect(() => {
    if (!has) return
    const entry: Waiting = { level, order: (counter += 1), run: () => latest.current?.() }
    waiting.push(entry)
    return () => { waiting.splice(waiting.indexOf(entry), 1) }
  }, [has, level])
}
