import { describe, it, expect } from 'vitest'
import { TokenCipher } from '../security/token-cipher.js'

const KEY = 'k'.repeat(40)

describe('TokenCipher', () => {
  const cipher = new TokenCipher(KEY)

  it('round-trips, including unicode and long values', () => {
    for (const value of ['1//0gAbC-refresh', 'ключ ♞', 'x'.repeat(5000), '']) {
      expect(cipher.decrypt(cipher.encrypt(value))).toBe(value)
    }
  })

  it('does not contain the plaintext and is different every time', () => {
    const secret = '1//super-secret-refresh-token'
    const a = cipher.encrypt(secret)
    const b = cipher.encrypt(secret)
    expect(a).not.toContain('super-secret')
    expect(a).not.toBe(b)
    expect(a.startsWith('v1.')).toBe(true)
  })

  it('refuses to decrypt with a different key', () => {
    const stored = cipher.encrypt('secret')
    expect(() => new TokenCipher('z'.repeat(40)).decrypt(stored)).toThrow(/decrypt/)
  })

  it('detects tampering with any part', () => {
    const [v, iv, tag, ct] = cipher.encrypt('secret value').split('.')
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1)
    for (const bad of [`${v}.${flip(iv)}.${tag}.${ct}`, `${v}.${iv}.${flip(tag)}.${ct}`, `${v}.${iv}.${tag}.${flip(ct)}`]) {
      expect(() => cipher.decrypt(bad)).toThrow(/decrypt/)
    }
  })

  it('rejects malformed values and unknown versions', () => {
    for (const bad of ['', 'plain text', 'v2.a.b.c', 'v1.a.b', 'v1.a.b.c.d']) {
      expect(() => cipher.decrypt(bad)).toThrow()
    }
  })

  it('requires a long enough key', () => {
    expect(() => new TokenCipher('short')).toThrow(/at least 32/)
  })
})
