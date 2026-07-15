import QuickCrypto, { Buffer } from 'react-native-quick-crypto'

const PBKDF2_ITERATIONS = 100_000
const PBKDF2_KEYLEN = 32 // 32 bytes = AES-256
const PBKDF2_DIGEST = 'sha256'
const IV_BYTES = 12
const SALT_BYTES = 16

/**
 * Provider-agnostic payload-crypto interface. Implementation does not
 * leak the underlying library (today: react-native-quick-crypto).
 * Other implementations (libsodium, platform AES-GCM) plug in via the
 * same shape.
 */
export interface PayloadCrypto {
  /** Derive a 32-byte key from the user's secret + a per-user salt. */
  deriveKey(passphrase: string, saltB64: string): Promise<string>
  /** AES-256-GCM encrypt. Returns 'iv.ciphertext.tag' (base64 parts). */
  encrypt(keyB64: string, plaintext: string): Promise<string>
  /** AES-256-GCM decrypt. Inverse of `encrypt`. */
  decrypt(keyB64: string, envelope: string): Promise<string>
}

function randomBytes(n: number): Uint8Array {
  const arr = new Uint8Array(n)
  QuickCrypto.getRandomValues(arr)
  return arr
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function fromB64(b64: string): Buffer {
  return Buffer.from(b64, 'base64')
}

function deriveKeyImpl(passphrase: string, saltB64: string): string {
  const salt = fromB64(saltB64)
  const key = QuickCrypto.pbkdf2Sync(
    Buffer.from(passphrase, 'utf-8'),
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST,
  )
  return toB64(new Uint8Array(key))
}

function encryptImpl(keyB64: string, plaintext: string): string {
  const iv = randomBytes(IV_BYTES)
  const key = fromB64(keyB64)
  const cipher = QuickCrypto.createCipheriv('aes-256-gcm', key as any, Buffer.from(iv) as any)
  const ct = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf-8')), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${toB64(iv)}.${toB64(new Uint8Array(ct))}.${toB64(new Uint8Array(tag))}`
}

function decryptImpl(keyB64: string, envelope: string): string {
  const [ivB64, ctB64, tagB64] = envelope.split('.')
  if (!ivB64 || !ctB64 || !tagB64) {
    throw new Error('crypto: malformed envelope')
  }
  const iv = fromB64(ivB64)
  const ct = fromB64(ctB64)
  const tag = fromB64(tagB64)
  const key = fromB64(keyB64)
  const decipher = QuickCrypto.createDecipheriv('aes-256-gcm', key as any, iv as any)
  decipher.setAuthTag(tag as any)
  const pt = Buffer.concat([decipher.update(ct as any), decipher.final()])
  return pt.toString('utf-8')
}

export const payloadCrypto: PayloadCrypto = {
  deriveKey: (passphrase, saltB64) => Promise.resolve(deriveKeyImpl(passphrase, saltB64)),
  encrypt: (keyB64, plaintext) => Promise.resolve(encryptImpl(keyB64, plaintext)),
  decrypt: (keyB64, envelope) => {
    try {
      return Promise.resolve(decryptImpl(keyB64, envelope))
    } catch (e) {
      return Promise.reject(e)
    }
  },
}

/** Generate a fresh per-user salt (base64-encoded). Called once on sign-up. */
export function generateSaltB64(): string {
  return toB64(randomBytes(SALT_BYTES))
}
