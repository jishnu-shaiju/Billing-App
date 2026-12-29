import { describe, expect, it } from 'vitest'
import { callApi, errorText } from '../src/apiResult'

describe('callApi: one result shape for every outcome (L3, L4)', () => {
  it('returns the data on success', async () => {
    expect(await callApi(async () => ({ success: true, data: [1, 2] }), 'fallback')).toEqual({ ok: true, data: [1, 2] })
  })

  it('keeps falsy but valid data such as 0 or an empty list', async () => {
    expect(await callApi(async () => ({ success: true, data: 0 }), 'fallback')).toEqual({ ok: true, data: 0 })
    expect(await callApi(async () => ({ success: true, data: [] }), 'fallback')).toEqual({ ok: true, data: [] })
  })

  it('returns the main-process error message', async () => {
    expect(await callApi(async () => ({ success: false, error: 'Permission denied: Manager role required' }), 'fallback'))
      .toEqual({ ok: false, error: 'Permission denied: Manager role required' })
  })

  it('uses the fallback when the failure has no message', async () => {
    expect(await callApi(async () => ({ success: false, error: '  ' }), 'Unable to load')).toEqual({ ok: false, error: 'Unable to load' })
  })

  it('treats success without data as a failure', async () => {
    expect(await callApi(async () => ({ success: true }), 'Unable to load')).toEqual({ ok: false, error: 'Unable to load' })
  })

  it('turns a thrown error (e.g. IPC failure) into a result instead of an unhandled rejection', async () => {
    expect(await callApi(async () => { throw new Error('IPC channel closed') }, 'fallback')).toEqual({ ok: false, error: 'IPC channel closed' })
  })

  it('handles a call that resolves to nothing', async () => {
    expect(await callApi(async () => undefined as never, 'Unable to load')).toEqual({ ok: false, error: 'Unable to load' })
  })
})

describe('errorText', () => {
  it.each([
    [new Error('boom'), 'boom'],
    ['plain text', 'plain text'],
    [new Error(''), 'fallback'],
    [{ weird: true }, 'fallback'],
    [undefined, 'fallback'],
  ])('%o -> %s', (input, expected) => {
    expect(errorText(input, 'fallback')).toBe(expected)
  })
})
