import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // NestJS constructor injection needs decorator metadata, which Vitest's default esbuild
  // transform does not emit.
  plugins: [
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        target: 'es2022',
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    globalSetup: ['./vitest.global-setup.ts'],
    // Test files share one database schema and Redis; run them one at a time.
    fileParallelism: false,
    // End-to-end tests run real rounds (seconds long) against real servers.
    testTimeout: 30_000,
  },
})
