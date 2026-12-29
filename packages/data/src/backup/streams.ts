/*
 * A backup is written and read in pieces, so the phone can pass it over its
 * bridge to a file without ever holding the whole of it.
 */

export interface ByteSink {
  write(chunk: Uint8Array): Promise<void>
}

export interface ByteSource {
  /** The next `length` bytes. Fewer (or none) means the end was reached. */
  read(length: number): Promise<Uint8Array>
}

export interface MemorySink extends ByteSink {
  /** Everything written so far, as one array. */
  bytes(): Uint8Array
  readonly size: number
}

/** Keeps what is written in memory (tests, small files). */
export function memorySink(): MemorySink {
  const parts: Uint8Array[] = []
  let size = 0
  return {
    async write(chunk) {
      parts.push(chunk.slice())
      size += chunk.length
    },
    bytes() {
      const all = new Uint8Array(size)
      let at = 0
      for (const part of parts) {
        all.set(part, at)
        at += part.length
      }
      return all
    },
    get size() {
      return size
    },
  }
}

/** Reads from bytes already in memory (tests, small files). */
export function memorySource(bytes: Uint8Array): ByteSource {
  let at = 0
  return {
    async read(length) {
      const piece = bytes.subarray(at, at + Math.max(0, length))
      at += piece.length
      return piece
    },
  }
}
