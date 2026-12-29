import { describe, expect, it } from 'vitest'
import { canWorkTill, cleanOtherJobs, doesJob } from '../src/employeeJobs'
import { filterStaff } from '../src/employeeView'

describe('other jobs of an employee', () => {
  it('keeps known jobs once, in the usual order, without the main job or Other', () => {
    expect(cleanOtherJobs(['delivery', 'packer', 'delivery', 'boss', 'other', 'cashier'], 'cashier')).toEqual(['packer', 'delivery'])
    expect(cleanOtherJobs('delivery,helper', 'packer')).toEqual(['delivery', 'helper'])
    expect(cleanOtherJobs(null, 'cashier')).toEqual([])
    expect(cleanOtherJobs('', 'cashier')).toEqual([])
  })

  it('counts the main and the other jobs', () => {
    const anu = { job: 'packer', otherJobs: ['cashier', 'delivery'] }
    expect(doesJob(anu, 'packer')).toBe(true)
    expect(doesJob(anu, 'delivery')).toBe(true)
    expect(doesJob(anu, 'manager')).toBe(false)
    expect(canWorkTill(anu)).toBe(true)
    expect(canWorkTill({ job: 'packer', otherJobs: ['delivery'] })).toBe(false)
    expect(canWorkTill({ job: 'manager' })).toBe(true)
  })

  it('finds a person under every job they do', () => {
    const person = (id: number, job: string, otherJobs: string[]) => ({ id, name: `P${id}`, phone: '', username: null, job, otherJobs, active: true, clockedInAt: null, advanceDue: 0, hasPin: true })
    const list = [person(1, 'cashier', ['delivery']), person(2, 'delivery', []), person(3, 'packer', [])] as never[]
    expect(filterStaff(list, { job: 'delivery' }).map((row: { id: number }) => row.id)).toEqual([1, 2])
    expect(filterStaff(list, { job: 'cashier' }).map((row: { id: number }) => row.id)).toEqual([1])
  })
})
