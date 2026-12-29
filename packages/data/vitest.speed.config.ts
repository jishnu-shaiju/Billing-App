import { defineConfig } from 'vitest/config'

// npm run speed: timings on a large sample database. Not part of npm test (it takes a while).
export default defineConfig({
  test: { include: ['speed/**/*.speed.ts'], environment: 'node', setupFiles: ['tests/setup.ts'], testTimeout: 600_000, hookTimeout: 600_000 },
})
