import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { loadConfig, type Config } from '@crowdchess/config'
import { createApp } from '../create-app.js'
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
  options: { config?: Config; eventChannel?: string; orchestrator?: OrchestratorOptions } = {},
): Promise<TestApp> {
  const app = await createApp({
    config: options.config ?? testConfig(),
    eventChannel: options.eventChannel ?? `test:events:${randomUUID()}`,
    orchestrator: options.orchestrator,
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
