import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { hash, verify } from '@node-rs/argon2'

// OWASP's Argon2id baseline: 19 MiB, 2 passes, 1 lane. algorithm 2 = Argon2id.
const ARGON = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const
export const hashPassword = (password: string): Promise<string> => hash(password, ARGON)

let decoy: Promise<string> | undefined
/** Checks a password. With no stored hash it still does the same work, so timing does not reveal which usernames exist. */
export async function verifyPassword(stored: string | undefined, password: string): Promise<boolean> {
  decoy ??= hashPassword(randomBytes(16).toString('hex'))
  const ok = await verify(stored ?? (await decoy), password)
  return stored !== undefined && ok
}

export const newToken = (): string => randomBytes(32).toString('base64url')
export const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest()

/** CSRF token bound to one session. Knowing it without the HttpOnly cookie is useless, and the reverse. */
export const csrfToken = (secret: string, sessionId: string): string => createHmac('sha256', secret).update(`csrf:${sessionId}`).digest('base64url')
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
}

/** Easy to read out over the phone: no 0/O, 1/l/I. About 69 bits. */
export function temporaryPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const pick = () => Array.from({ length: 14 }, () => alphabet[randomInt(alphabet.length)]).join('')
  let value = pick()
  while (!/[a-z]/.test(value) || !/\d/.test(value)) value = pick()
  return value
}

const key32 = (base64: string): Buffer => {
  const key = Buffer.from(base64, 'base64')
  if (key.length !== 32) throw new Error('encryption key must be 32 bytes of base64')
  return key
}
/** AES-256-GCM. `context` ties the ciphertext to its owner, so it cannot be copied onto another account. */
export function encrypt(plain: string, key: string, context: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key32(key), iv).setAAD(Buffer.from(context))
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.')
}
export function decrypt(value: string, key: string, context: string): string {
  const [version, iv, tag, body] = value.split('.')
  if (version !== 'v1' || !iv || !tag || !body) throw new Error('unreadable ciphertext')
  const decipher = createDecipheriv('aes-256-gcm', key32(key), Buffer.from(iv, 'base64url'), { authTagLength: 16 }).setAAD(Buffer.from(context))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32Encode(bytes: Buffer): string {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => BASE32[Number.parseInt(chunk.padEnd(5, '0'), 2)]).join('')
}
function base32Decode(text: string): Buffer {
  const bits = [...text.toUpperCase()].map((c) => {
    const i = BASE32.indexOf(c)
    if (i < 0) throw new Error('invalid base32')
    return i.toString(2).padStart(5, '0')
  }).join('')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)))
}
const STEP = 30
export const newTotpSecret = (): string => base32Encode(randomBytes(20))
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest()
  const offset = mac[19]! & 0xf
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export const totpStep = (now = Date.now()): number => Math.floor(now / 1000 / STEP)
/** Returns the time step that matched, or null. Steps up to `lastUsed` are refused so a code works only once. */
export function verifyTotp(secret: string, code: string, lastUsed: number | null, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null
  const current = totpStep(now)
  for (const step of [current, current - 1, current + 1]) {
    if ((lastUsed === null || step > lastUsed) && safeEqual(totpCode(secret, step), code)) return step
  }
  return null
}
export const totpUri = (secret: string, account: string, issuer: string): string =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP}`
export const newRecoveryCodes = (): string[] => Array.from({ length: 10 }, () => base32Encode(randomBytes(10)).toLowerCase().match(/.{4}/g)!.join('-'))
