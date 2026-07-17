const PBKDF2_ITERATIONS = 100_000
const PBKDF2_KEYLEN = 32
const PBKDF2_DIGEST = 'sha256'
const IV_BYTES = 12
const SALT_BYTES = 16

export interface PayloadCrypto {
  deriveKey(passphrase: string, saltB64: string): Promise<string>
  encrypt(keyB64: string, plaintext: string): Promise<string>
  decrypt(keyB64: string, envelope: string): Promise<string>
}

function b64Encode(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function b64Decode(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

async function createNativeCrypto(): Promise<PayloadCrypto> {
  const mod = await import('react-native-quick-crypto')
  const QuickCrypto = mod.default
  const { Buffer } = mod

  function randomBytes(n: number): Uint8Array {
    const arr = new Uint8Array(n)
    QuickCrypto.getRandomValues(arr)
    return arr
  }

  function deriveKeyImpl(passphrase: string, saltB64: string): string {
    const salt = b64Decode(saltB64)
    const key = QuickCrypto.pbkdf2Sync(
      Buffer.from(passphrase, 'utf-8'),
      Buffer.from(salt),
      PBKDF2_ITERATIONS,
      PBKDF2_KEYLEN,
      PBKDF2_DIGEST,
    )
    return b64Encode(new Uint8Array(key))
  }

  function encryptImpl(keyB64: string, plaintext: string): string {
    const iv = randomBytes(IV_BYTES)
    const key = b64Decode(keyB64)
    const cipher = QuickCrypto.createCipheriv('aes-256-gcm', Buffer.from(key) as any, Buffer.from(iv) as any)
    const ct = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf-8')), cipher.final()])
    const tag = cipher.getAuthTag()
    return `${b64Encode(iv)}.${b64Encode(new Uint8Array(ct))}.${b64Encode(new Uint8Array(tag))}`
  }

  function decryptImpl(keyB64: string, envelope: string): string {
    const parts = envelope.split('.')
    if (parts.length !== 3) throw new Error('crypto: malformed envelope')
    const [ivB64, ctB64, tagB64] = parts
    const iv = Buffer.from(b64Decode(ivB64))
    const ct = Buffer.from(b64Decode(ctB64))
    const tag = Buffer.from(b64Decode(tagB64))
    const key = Buffer.from(b64Decode(keyB64))
    const decipher = QuickCrypto.createDecipheriv('aes-256-gcm', key as any, iv as any)
    decipher.setAuthTag(tag as any)
    const pt = Buffer.concat([decipher.update(ct as any), decipher.final()])
    return pt.toString('utf-8')
  }

  return {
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
}

function createWebCrypto(): PayloadCrypto {
  function randomBytes(n: number): Uint8Array {
    const arr = new Uint8Array(n)
    crypto.getRandomValues(arr)
    return arr
  }

  async function deriveKeyImpl(passphrase: string, saltB64: string): Promise<string> {
    const salt = b64Decode(saltB64)
    const enc = new TextEncoder()
    const keyMaterial = await crypto.subtle.importKey(
      'raw', enc.encode(passphrase) as unknown as ArrayBuffer, 'PBKDF2', false, ['deriveKey'],
    )
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt as unknown as ArrayBuffer, iterations: PBKDF2_ITERATIONS, hash: PBKDF2_DIGEST },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt'],
    )
    const raw = await crypto.subtle.exportKey('raw', key)
    return b64Encode(new Uint8Array(raw as ArrayBuffer))
  }

  async function encryptImpl(keyB64: string, plaintext: string): Promise<string> {
    const iv = randomBytes(IV_BYTES)
    const keyBytes = b64Decode(keyB64)
    const key = await crypto.subtle.importKey(
      'raw', keyBytes as unknown as ArrayBuffer, { name: 'AES-GCM' }, false, ['encrypt'],
    )
    const enc = new TextEncoder()
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv as unknown as ArrayBuffer },
      key,
      enc.encode(plaintext) as unknown as ArrayBuffer,
    )
    const full = new Uint8Array(ct as ArrayBuffer)
    const tag = full.slice(full.length - 16)
    const ciphertext = full.slice(0, full.length - 16)
    return `${b64Encode(iv)}.${b64Encode(ciphertext)}.${b64Encode(tag)}`
  }

  async function decryptImpl(keyB64: string, envelope: string): Promise<string> {
    const parts = envelope.split('.')
    if (parts.length !== 3) throw new Error('crypto: malformed envelope')
    const [ivB64, ctB64, tagB64] = parts
    const iv = b64Decode(ivB64)
    const ciphertext = b64Decode(ctB64)
    const tag = b64Decode(tagB64)
    const full = new Uint8Array(ciphertext.length + tag.length)
    full.set(ciphertext, 0)
    full.set(tag, ciphertext.length)
    const keyBytes = b64Decode(keyB64)
    const key = await crypto.subtle.importKey(
      'raw', keyBytes as unknown as ArrayBuffer, { name: 'AES-GCM' }, false, ['decrypt'],
    )
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as ArrayBuffer },
      key,
      full as unknown as ArrayBuffer,
    )
    return new TextDecoder().decode(pt as ArrayBuffer)
  }

  return {
    deriveKey: deriveKeyImpl,
    encrypt: encryptImpl,
    decrypt: decryptImpl,
  }
}

let _impl: PayloadCrypto | null = null

async function getImpl(): Promise<PayloadCrypto> {
  if (_impl) return _impl
  try {
    _impl = await createNativeCrypto()
  } catch {
    if (typeof crypto?.subtle === 'object') {
      _impl = createWebCrypto()
    } else {
      throw new Error('crypto: no implementation available')
    }
  }
  return _impl
}

export const payloadCrypto: PayloadCrypto = {
  deriveKey: (passphrase, saltB64) => getImpl().then((impl) => impl.deriveKey(passphrase, saltB64)),
  encrypt: (keyB64, plaintext) => getImpl().then((impl) => impl.encrypt(keyB64, plaintext)),
  decrypt: (keyB64, envelope) => getImpl().then((impl) => impl.decrypt(keyB64, envelope)),
}

export async function generateSaltB64(): Promise<string> {
  const impl = await getImpl()
  const bytes = new Uint8Array(SALT_BYTES)
  crypto.getRandomValues(bytes)
  return b64Encode(bytes)
}
