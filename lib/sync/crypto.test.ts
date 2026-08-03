import { describe, expect, it } from 'vitest'
import { payloadCrypto, generateSaltB64 } from './crypto'

describe('payloadCrypto', () => {
  it('roundtrips plaintext', async () => {
    const salt = await generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const ct = await payloadCrypto.encrypt(key, 'hello world')
    expect(ct).not.toContain('hello world')
    const pt = await payloadCrypto.decrypt(key, ct)
    expect(pt).toBe('hello world')
  })

  it('rejects tampered ciphertext', async () => {
    const salt = await generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const ct = await payloadCrypto.encrypt(key, 'hello world')
    const [iv, ctb, tag] = ct.split('.')
    // Flip a bit in the ciphertext body.
    const raw = atob(ctb)
    const buf = Uint8Array.from(raw, (c) => c.charCodeAt(0))
    buf[0] = buf[0] ^ 0xff
    let binary = ''
    for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i])
    const tampered = `${iv}.${btoa(binary)}.${tag}`
    await expect(async () => payloadCrypto.decrypt(key, tampered)).rejects.toThrow()
  })

  it('uses a fresh IV per encryption', async () => {
    const salt = await generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const a = await payloadCrypto.encrypt(key, 'same plaintext')
    const b = await payloadCrypto.encrypt(key, 'same plaintext')
    expect(a).not.toBe(b) // different IVs (and ciphertexts)
  })

  it('roundtrips JSON containing explicit nulls (client-layer null preservation)', async () => {
    // Fix 27 §3.1 / Fix 28 §4.1: JSON.stringify → encrypt → decrypt → JSON.parse
    // must preserve `{ field: null }` exactly. The documented residual lives at
    // the server's cleanPayload, NOT in the client crypto layer.
    const salt = await generateSaltB64()
    const key = await payloadCrypto.deriveKey('hunter2', salt)
    const payload = {
      id: 'tx-9',
      loanId: null,
      name: 'Coffee',
      nextReviewDate: null,
      nested: { note: null },
    }
    const ct = await payloadCrypto.encrypt(key, JSON.stringify(payload))
    const pt = await payloadCrypto.decrypt(key, ct)
    expect(JSON.parse(pt)).toEqual(payload)
  })
})
