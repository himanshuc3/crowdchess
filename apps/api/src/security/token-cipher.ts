import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Encrypts secrets at rest (OAuth refresh tokens) with envelope encryption.
 *
 * Every value gets its own random 256-bit data key and encrypts the value with AES-256-GCM. The
 * data key is then itself encrypted ("wrapped") with the master key, derived with HKDF from
 * `ENCRYPTION_KEY`, so any string of 32+ characters works. Only the master key has to be protected
 * and rotated; a leaked ciphertext reveals nothing without it, and GCM's tags make tampering with
 * either layer detectable.
 *
 * Stored form: `v2.<wrapIv>.<wrapTag>.<wrappedKey>.<iv>.<tag>.<ciphertext>` (base64url). The older
 * `v1.<iv>.<tag>.<ciphertext>` (encrypted directly with the master key) is still readable, and
 * `isCurrent` lets callers upgrade such rows when they next write them.
 */
export class TokenCipher {
  private readonly key: Buffer

  constructor(secret: string) {
    if (secret.length < 32) throw new Error('ENCRYPTION_KEY must be at least 32 characters')
    this.key = Buffer.from(hkdfSync('sha256', secret, 'crowdchess', 'token-encryption-v1', 32))
  }

  encrypt(plaintext: string): string {
    const dataKey = randomBytes(32)
    const [wrapIv, wrapTag, wrappedKey] = seal(this.key, dataKey)
    const [iv, tag, ciphertext] = seal(dataKey, Buffer.from(plaintext, 'utf8'))
    return ['v2', wrapIv, wrapTag, wrappedKey, iv, tag, ciphertext].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.')
  }

  isCurrent(stored: string): boolean {
    return stored.startsWith('v2.')
  }

  /** Throws if the value is malformed, was tampered with, or was encrypted with another key. */
  decrypt(stored: string): string {
    const parts = stored.split('.')
    try {
      if (parts[0] === 'v1' && parts.length === 4) {
        return open(this.key, parts[1], parts[2], parts[3]).toString('utf8')
      }
      if (parts[0] === 'v2' && parts.length === 7) {
        const dataKey = open(this.key, parts[1], parts[2], parts[3])
        return open(dataKey, parts[4], parts[5], parts[6]).toString('utf8')
      }
    } catch {
      throw new Error('Could not decrypt the stored value')
    }
    throw new Error('Unrecognised encrypted value')
  }
}

function seal(key: Buffer, data: Buffer): [Buffer, Buffer, Buffer] {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()])
  return [iv, cipher.getAuthTag(), ciphertext]
}

function open(key: Buffer, iv: string, tag: string, ciphertext: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()])
}
