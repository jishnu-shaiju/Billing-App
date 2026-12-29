import { describe, expect, it } from 'vitest'
import { agoText, billAverages, chartHours, deliverySteps, hiddenToday, hideAlert, holdingFill, isSunday, sortAlerts } from '../src/dashboardView'
import type { DashboardAlert } from '../src/types'

const alert = (key: string, level: DashboardAlert['level']): DashboardAlert => ({ key, level, title: key, detail: '' })

describe('dashboardView', () => {
  it('puts urgent alerts first and keeps the order within a level', () => {
    const sorted = sortAlerts([alert('a', 'info'), alert('b', 'high'), alert('c', 'medium'), alert('d', 'high')])
    expect(sorted.map((item) => item.key)).toEqual(['b', 'd', 'c', 'a'])
  })

  it('hides alerts for today only', () => {
    const saved = JSON.stringify(hideAlert(new Set(['x']), 'y', '2026-12-12'))
    expect([...hiddenToday(saved, '2026-12-12')]).toEqual(['x', 'y'])
    expect(hiddenToday(saved, '2026-12-13').size).toBe(0)
    expect(hiddenToday('broken', '2026-12-12').size).toBe(0)
    expect(hiddenToday(null, '2026-12-12').size).toBe(0)
  })

  it('says how long ago', () => {
    const now = new Date('2026-12-12T10:00:00Z')
    expect(agoText('2026-12-12T09:59:40Z', now)).toBe('just now')
    expect(agoText('2026-12-12T09:57:00Z', now)).toBe('3 min ago')
    expect(agoText('2026-12-12T07:30:00Z', now)).toBe('2 h ago')
    expect(agoText(null, now)).toBe('')
  })

  it('splits today’s deliveries into steps', () => {
    const { total, steps } = deliverySteps({ pending: 1, packed: 1, out: 0, delivered: 2 })
    expect(total).toBe(4)
    expect(steps.map((step) => step.percent)).toEqual([25, 25, 0, 50])
    expect(deliverySteps({ pending: 0, packed: 0, out: 0, delivered: 0 }).steps.every((step) => step.percent === 0)).toBe(true)
  })

  it('works out averages, chart hours, holding bars and Sundays', () => {
    expect(billAverages(1000, 4, 10)).toEqual({ average: 250, lines: 2.5 })
    expect(billAverages(0, 0, 0)).toBeNull()
    const today = Array.from({ length: 24 }, () => 0)
    const lastWeek = Array.from({ length: 24 }, () => 0)
    expect(chartHours(today, lastWeek)).toEqual(Array.from({ length: 14 }, (_, i) => 8 + i))
    today[6] = 50
    lastWeek[22] = 10
    expect(chartHours(today, lastWeek)[0]).toBe(6)
    expect(chartHours(today, lastWeek).at(-1)).toBe(22)
    expect(holdingFill(1500, 1000)).toBe(100)
    expect(holdingFill(250, 1000)).toBe(25)
    expect(holdingFill(250, 0)).toBe(0)
    expect(isSunday('2026-12-13')).toBe(true)
    expect(isSunday('2026-12-12')).toBe(false)
  })
})

describe('sales against last week', () => {
  it('gives a percentage while it means something, and steps aside when last week was almost empty', async () => {
    const { salesGap } = await import('../src/dashboardView')
    expect(salesGap(1200, 1000)).toEqual({ percent: 20, up: true, asPercent: true })
    expect(salesGap(800, 1000)).toEqual({ percent: 20, up: false, asPercent: true })
    expect(salesGap(4000, 1000)).toEqual({ percent: 300, up: true, asPercent: true })
    // ₹11,069 against ₹60: "18348%" tells nobody anything.
    expect(salesGap(11069, 60)).toEqual({ percent: 18348, up: true, asPercent: false })
    expect(salesGap(500, 0)).toBeNull()
  })
})
