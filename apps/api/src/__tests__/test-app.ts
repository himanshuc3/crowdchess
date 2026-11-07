import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { loadConfig, type Config } from '@crowdchess/config'
import { createApp, type CreateAppOptions } from '../create-app.js'
import type { OrchestratorOptions } from '../orchestrator/orchestrator.service.js'
import { TEST_DATABASE_URL } from './test-db.js'

export const TEST_JWT_SECRET = 'test-secret-test-secret-test-secret-123'

export function testConfig(overrides: Record<string, string | undefined> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    JWT_SECRET: TEST_JWT_SECRET,
    ...overrides,
  })
}

export interface TestApp {
  app: NestExpressApplication
  /** `http://127.0.0.1:<port>` */
  url: string
  wsUrl: string
  close(): Promise<void>
}

/**
 * Starts the full application on a random port against the real test database and Redis.
 * Pass a shared `eventChannel` to simulate several workers on one pub/sub channel.
 */
export async function startTestApp(
  options: { config?: Config; eventChannel?: string; orchestrator?: OrchestratorOptions; rateLimits?: CreateAppOptions['rateLimits']; rateLimitPrefix?: string; logLevel?: string; logStream?: NodeJS.WritableStream } = {},
): Promise<TestApp> {
  const app = await createApp({
    config: options.config ?? testConfig(),
    eventChannel: options.eventChannel ?? `test:events:${randomUUID()}`,
    orchestrator: options.orchestrator,
    logLevel: options.logLevel,
    logStream: options.logStream,
    rateLimits: options.rateLimits,
    // Each app counts requests on its own, so tests running side by side never use up each other's allowance.
    rateLimitPrefix: options.rateLimitPrefix ?? `test:rl:${randomUUID()}:`,
  })
  await app.listen(0, '127.0.0.1')
  const { port } = app.getHttpServer().address() as AddressInfo
  return {
    app,
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    close: () => app.close(),
  }
}
