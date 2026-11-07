import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto'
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
    expect(a.startsWith('v2.')).toBe(true)
    expect(cipher.isCurrent(a)).toBe(true)
  })

  it('refuses to decrypt with a different key', () => {
    const stored = cipher.encrypt('secret')
    expect(() => new TokenCipher('z'.repeat(40)).decrypt(stored)).toThrow(/decrypt/)
  })

  it('uses a fresh data key per value: the wrapped key and the ciphertext both differ each time', () => {
    const a = cipher.encrypt('same').split('.')
    const b = cipher.encrypt('same').split('.')
    expect(a[3]).not.toBe(b[3]) // wrapped data key
    expect(a[6]).not.toBe(b[6]) // ciphertext
  })

  it('detects tampering with any of the six parts', () => {
    const parts = cipher.encrypt('secret value').split('.')
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1)
    for (let i = 1; i < parts.length; i++) {
      const bad = parts.map((p, j) => (j === i ? flip(p) : p)).join('.')
      expect(() => cipher.decrypt(bad)).toThrow(/decrypt/)
    }
  })

  it('still reads the older v1 form (encrypted directly with the master key)', () => {
    const key = Buffer.from(hkdfSync('sha256', KEY, 'crowdchess', 'token-encryption-v1', 32))
    const iv = randomBytes(12)
    const c = createCipheriv('aes-256-gcm', key, iv)
    const ct = Buffer.concat([c.update('old token', 'utf8'), c.final()])
    const v1 = ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.')
    expect(cipher.decrypt(v1)).toBe('old token')
    expect(cipher.isCurrent(v1)).toBe(false)
  })

  it('rejects malformed values and unknown versions', () => {
    for (const bad of ['', 'plain text', 'v3.a.b.c', 'v2.a.b.c', 'v1.a.b', 'v1.a.b.c.d']) {
      expect(() => cipher.decrypt(bad)).toThrow()
    }
  })

  it('requires a long enough key', () => {
    expect(() => new TokenCipher('short')).toThrow(/at least 32/)
  })
})
