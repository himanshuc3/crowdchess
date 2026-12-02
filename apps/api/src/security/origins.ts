import type { Config } from '@crowdchess/config'

/** Injection token for the browser origins allowed to use the API with the session cookie. */
export const ALLOWED_ORIGINS = Symbol('ALLOWED_ORIGINS')

/**
 * The browser origins allowed to use the API with the session cookie: CORS, the CSRF check and the
 * WebSocket upgrade all use this one list. `override` replaces `CORS_ORIGINS` (tests, e2e harness).
 */
export function allowedOrigins(config: Pick<Config, 'CORS_ORIGINS'>, override?: string[]): string[] {
  const list = override ?? config.CORS_ORIGINS?.split(',').map((o) => o.trim()).filter(Boolean) ?? ['http://localhost:3000']
  return list.map(normalizeOrigin)
}

/** `https://a.example/` and `https://a.example` are the same origin. */
export function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '')
}
