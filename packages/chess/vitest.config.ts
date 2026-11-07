import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Property tests run hundreds of cases, and the whole workspace's tests often run at once.
    testTimeout: 30_000,
  },
})
