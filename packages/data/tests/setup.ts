import { webcrypto } from 'node:crypto'

// Node 18 keeps Web Crypto out of the global scope; Android's WebView and Node 20+ have it there.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })
