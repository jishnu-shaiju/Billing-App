import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BACK_LEVEL, pressBack, useBack } from '../src/back'
import { applyTheme, savedTheme, setTheme } from '../src/theme'

function Layer({ name, level, log }: { name: string; level?: number; log: string[] }) {
  useBack(() => log.push(name), level)
  return null
}

afterEach(() => { cleanup(); localStorage.clear() })

describe('the phone’s back button', () => {
  it('does nothing in the app when no page asked for it, so the app can step aside', () => {
    expect(pressBack()).toBe(false)
  })

  it('goes to whatever is on top: a sheet before its page, the page before the tabs', () => {
    const log: string[] = []
    const tabs = render(<Layer name="tabs" level={BACK_LEVEL.tabs} log={log} />)
    const page = render(<Layer name="page" log={log} />)
    const sheet = render(<Layer name="sheet" level={BACK_LEVEL.sheet} log={log} />)
    expect(pressBack()).toBe(true)
    sheet.unmount()
    expect(pressBack()).toBe(true)
    page.unmount()
    expect(pressBack()).toBe(true)
    tabs.unmount()
    expect(pressBack()).toBe(false)
    expect(log).toEqual(['sheet', 'page', 'tabs'])
  })

  it('of two pages at the same level, the one opened last goes back first', () => {
    const log: string[] = []
    render(<Layer name="first" log={log} />)
    const second = render(<Layer name="second" log={log} />)
    pressBack()
    second.unmount()
    pressBack()
    expect(log).toEqual(['second', 'first'])
  })
})

describe('light and dark', () => {
  it('follows the phone until one is chosen, and remembers the choice', () => {
    expect(savedTheme()).toBe('system')
    setTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(savedTheme()).toBe('dark')
    setTheme('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    setTheme('system')
    expect(savedTheme()).toBe('system')
    applyTheme()
    expect(['light', 'dark']).toContain(document.documentElement.dataset.theme)
  })
})
