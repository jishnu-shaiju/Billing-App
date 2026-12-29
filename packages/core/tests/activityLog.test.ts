import { describe, expect, it } from 'vitest'
import { activityLabel, activitySummary, isImportantAction } from '../src/activityLog'

describe('activity log words', () => {
  it('names actions in plain words', () => {
    expect(activityLabel('invoices:cancel')).toBe('Bill cancelled')
    expect(activityLabel('products:update')).toBe('Products edited')
    expect(activityLabel('standingOrders:create')).toBe('Standing Orders added')
  })

  it('marks important actions', () => {
    expect(isImportantAction('invoices:cancel')).toBe(true)
    expect(isImportantAction('auth:lockout')).toBe(true)
    expect(isImportantAction('invoices:create')).toBe(false)
  })

  it('sums up details in one line, leaving out long or secret parts', () => {
    expect(activitySummary('{"invoiceNumber":"INV-1","total":120,"actor":"admin","items":[1,2]}')).toBe('invoiceNumber: INV-1 · total: 120')
    expect(activitySummary('{"temporaryPassword":"abc","username":"anu"}')).toBe('username: anu')
    expect(activitySummary(JSON.stringify({ changes: [{ label: 'Round off', from: 'on', to: 'off' }] }))).toBe('Round off: on → off')
    expect(activitySummary('plain text')).toBe('plain text')
    expect(activitySummary('x'.repeat(500)).length).toBeLessThanOrEqual(160)
    expect(activitySummary('')).toBe('')
  })
})

describe('activity rows on screen', () => {
  it('finds the group of an action by exact name or prefix', async () => {
    const { activityGroupOf } = await import('../src/activityLog')
    expect(activityGroupOf('auth:login')).toBe('signin')
    expect(activityGroupOf('invoices:cancel')).toBe('bills')
    expect(activityGroupOf('customers:recordPayment')).toBe('payments')
    expect(activityGroupOf('customers:delete')).toBeNull()
    expect(activityGroupOf('register:open')).toBe('register')
    expect(activityGroupOf('phoneMe:fingerPunch')).toBe('staff')
    expect(activityGroupOf('counters:newCode')).toBe('devices')
    expect(activityGroupOf('phoneStock:purchase')).toBe('products')
    expect(activityGroupOf('reports:gstPack')).toBeNull()
  })

  it('has plain words for phone, counter and staff actions', () => {
    expect(activityLabel('phoneMe:fingerPunch')).toBe('Clocked in or out from phone (fingerprint)')
    expect(activityLabel('counters:newCode')).toBe('New join code made')
    expect(activityLabel('orders:sendOut')).toBe('Delivery orders sent out')
    expect(isImportantAction('attendance:wrongFinger')).toBe(true)
    expect(isImportantAction('phoneMe:punch')).toBe(false)
  })

  it('turns stored details into label and value pairs', async () => {
    const { activityPairs, activityKeyLabel } = await import('../src/activityLog')
    expect(activityKeyLabel('employeeId')).toBe('Employee id')
    expect(activityKeyLabel('invoice_number')).toBe('Invoice number')
    expect(activityPairs('{"invoiceNumber":"INV-1","total":120,"actor":"admin","paid":true,"ids":[1,2],"nested":{"a":1},"note":""}')).toEqual([
      { label: 'Invoice number', value: 'INV-1' },
      { label: 'Total', value: '120' },
      { label: 'Paid', value: 'Yes' },
      { label: 'Ids', value: '1, 2' },
    ])
    expect(activityPairs('{"temporaryPassword":"abc","password":"x","username":"anu"}')).toEqual([{ label: 'Username', value: 'anu' }])
    expect(activityPairs(JSON.stringify({ changes: [{ label: 'Round off', from: 'on', to: 'off' }] }))).toEqual([{ label: 'Round off', value: 'on → off' }])
    expect(activityPairs('plain text')).toEqual([{ label: '', value: 'plain text' }])
    expect(activityPairs('')).toEqual([])
    expect(activityPairs(JSON.stringify({ note: 'x'.repeat(500) }))[0].value.length).toBeLessThanOrEqual(200)
  })

  it('gives the local day of an instant', async () => {
    const { activityDayKey } = await import('../src/activityLog')
    expect(activityDayKey(new Date(2026, 11, 5, 23, 59))).toBe('2026-12-05')
  })
})
