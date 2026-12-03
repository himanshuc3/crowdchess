import { YoutubeAuthError } from './errors.js'

/** The scopes that make Google sign the user in (an ID token naming the account). */
export const GOOGLE_SIGNIN_SCOPES = ['openid', 'email', 'profile'] as const

const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])

export interface GoogleIdentity {
  /** Google's stable account id. Emails can change; this does not. */
  sub: string
  email: string | null
  name: string | null
}

/**
 * Reads the account from an ID token that our server received directly from Google's token
 * endpoint (over TLS, in exchange for a code and our client secret). Google's documentation allows
 * skipping the signature check in exactly that case; the claims are still checked: issued by
 * Google, for our client, not expired. Never use this for a token a browser handed us.
 */
export function parseGoogleIdToken(idToken: string, options: { clientId: string; now?: () => number }): GoogleIdentity {
  const parts = idToken.split('.')
  if (parts.length !== 3) throw new YoutubeAuthError('Google sent a malformed ID token')
  let claims: Record<string, unknown>
  try {
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>
  } catch {
    throw new YoutubeAuthError('Google sent a malformed ID token')
  }
  if (typeof claims !== 'object' || claims === null) throw new YoutubeAuthError('Google sent a malformed ID token')
  if (typeof claims.iss !== 'string' || !GOOGLE_ISSUERS.has(claims.iss)) throw new YoutubeAuthError('The ID token was not issued by Google')
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audience.includes(options.clientId)) throw new YoutubeAuthError('The ID token was issued for another application')
  const now = (options.now ?? Date.now)()
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now) throw new YoutubeAuthError('The ID token has expired')
  if (typeof claims.sub !== 'string' || claims.sub.length === 0) throw new YoutubeAuthError('The ID token names no account')
  return {
    sub: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    name: typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : null,
  }
}
