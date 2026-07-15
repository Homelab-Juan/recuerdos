import { describe, expect, it } from 'vitest'
import { payloadCrypto, generateSaltB64 } from './crypto'

describe('payloadCrypto', () => {
  it('roundtrips plaintext', async () => {
    const salt = generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const ct = await payloadCrypto.encrypt(key, 'hello world')
    expect(ct).not.toContain('hello world')
    const pt = await payloadCrypto.decrypt(key, ct)
    expect(pt).toBe('hello world')
  })

  it('rejects tampered ciphertext', async () => {
    const salt = generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const ct = await payloadCrypto.encrypt(key, 'hello world')
    const [iv, ctb, tag] = ct.split('.')
    // Flip a bit in the ciphertext body.
    const buf = Buffer.from(ctb, 'base64')
    buf[0] = buf[0] ^ 0xff
    const tampered = `${iv}.${buf.toString('base64')}.${tag}`
    await expect(async () => payloadCrypto.decrypt(key, tampered)).rejects.toThrow()
  })

  it('uses a fresh IV per encryption', async () => {
    const salt = generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const a = await payloadCrypto.encrypt(key, 'same plaintext')
    const b = await payloadCrypto.encrypt(key, 'same plaintext')
    expect(a).not.toBe(b) // different IVs (and ciphertexts)
  })
})
