import { webcrypto } from 'node:crypto'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// Node 18 has no global Web Crypto; the ids and the backup need it.
if (!globalThis.crypto?.getRandomValues) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })

afterEach(() => {
  cleanup()
  localStorage.clear()
})
