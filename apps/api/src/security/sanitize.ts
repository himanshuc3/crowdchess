// Control characters, zero-width characters and bidirectional overrides (which can make text read
// backwards or hide what follows). None has a place in a display name.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

/** Cleans text that came from outside (a viewer's display name) before it is stored or shown. */
export function sanitizeDisplayName(value: string, maxLength = 64): string {
  return value.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().slice(0, maxLength)
}
