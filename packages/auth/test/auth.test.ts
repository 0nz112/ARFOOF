import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { base32Encode, decrypt, encrypt, hashPassword, temporaryPassword, totpCode, verifyPassword, verifyTotp } from '../src/index.ts'

describe('passwords', () => {
  it('hashes with Argon2id and verifies', async () => {
    const h = await hashPassword('correct horse')
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/)
    expect(await verifyPassword(h, 'correct horse')).toBe(true); expect(await verifyPassword(h, 'wrong')).toBe(false); expect(await verifyPassword(undefined, 'x')).toBe(false)
  })
  it('makes temporary passwords without look-alike characters', () => {
    for (let i = 0; i < 200; i++) expect(temporaryPassword()).toMatch(/^(?=.*[a-z])(?=.*\d)[a-hj-km-np-z2-9]{14}$/)
  })
})
describe('authenticator codes', () => {
  // RFC 6238 appendix B, SHA-1, last six digits
  const secret = base32Encode(Buffer.from('12345678901234567890'))
  it.each([[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037']])('matches the RFC at %i s', (t, code) => expect(totpCode(secret, Math.floor(t / 30))).toBe(code))
  it('allows one step of clock drift and refuses reuse', () => {
    const now = 1_234_567_890_000, step = Math.floor(now / 30_000)
    expect(verifyTotp(secret, totpCode(secret, step - 1), null, now)).toBe(step - 1)
    expect(verifyTotp(secret, totpCode(secret, step - 2), null, now)).toBeNull()
    expect(verifyTotp(secret, totpCode(secret, step), step, now)).toBeNull()
  })
})
it('encrypts per account and detects changes', () => {
  const key = randomBytes(32).toString('base64'), c = encrypt('secret', key, 'user-1')
  expect(decrypt(c, key, 'user-1')).toBe('secret')
  expect(() => decrypt(c, key, 'user-2')).toThrow(); expect(() => decrypt(`${c.slice(0, -2)}AA`, key, 'user-1')).toThrow()
})
