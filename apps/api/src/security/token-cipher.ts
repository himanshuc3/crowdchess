import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

const VERSION = 'v1'

/**
 * Encrypts secrets at rest (OAuth refresh tokens) with AES-256-GCM.
 *
 * The key is derived from `ENCRYPTION_KEY` with HKDF, so any string of 32+ characters works.
 * Each value gets a fresh random IV, and GCM's tag makes tampering detectable. The stored form is
 * `v1.<iv>.<tag>.<ciphertext>` (base64url); the version prefix leaves room to rotate keys later.
 */
export class TokenCipher {
  private readonly key: Buffer

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('ENCRYPTION_KEY must be at least 32 characters')
    this.key = Buffer.from(hkdfSync('sha256', secret, 'crowdchess', 'token-encryption-v1', 32))
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    return [VERSION, iv, cipher.getAuthTag(), ciphertext].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.')
  }

  /** Throws if the value is malformed, was tampered with, or was encrypted with another key. */
  decrypt(stored: string): string {
    const [version, iv, tag, ciphertext, ...extra] = stored.split('.')
    if (version !== VERSION || !iv || !tag || ciphertext === undefined || extra.length > 0) {
      throw new Error('Unrecognised encrypted value')
    }
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'))
      decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8')
    } catch {
      throw new Error('Could not decrypt the stored value')
    }
  }
}
