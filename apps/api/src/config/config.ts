import type { Config } from '@crowdchess/config'
import { randomBytes } from 'node:crypto'

/** Injection token for the validated environment configuration. */
export const APP_CONFIG = Symbol('APP_CONFIG')

/** Injection token for the Redis pub/sub channel carrying WebSocket events between workers. */
export const EVENT_CHANNEL = Symbol('EVENT_CHANNEL')

export const DEFAULT_EVENT_CHANNEL = 'crowdchess:events'

/**
 * The secret used to sign session tokens. Production must set JWT_SECRET; elsewhere a random
 * per-process secret is used so tokens are valid only for the life of this process.
 */
export function resolveJwtSecret(config: Config): string {
  if (config.JWT_SECRET) {
    if (config.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters')
    return config.JWT_SECRET
  }
  if (config.NODE_ENV === 'production') throw new Error('JWT_SECRET is required in production')
  return randomBytes(32).toString('hex')
}

/** Injection token for tuning the orchestrator (tests use fast backoff). */
export const ORCHESTRATOR_OPTIONS = Symbol('ORCHESTRATOR_OPTIONS')
