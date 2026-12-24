import { Inject, Injectable } from '@nestjs/common'
import type { Redis } from 'ioredis'
import { AppError } from './errors.ts'

export const REDIS = Symbol('redis')
const COUNT = `local n = redis.call('INCRBY', KEYS[1], ARGV[2])
if n == tonumber(ARGV[2]) then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {n, redis.call('TTL', KEYS[1])}`

/** Fixed-window counters in Redis, shared by every API instance. If Redis is down requests are refused, not waved through. */
@Injectable()
export class RateLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}
  private async count(key: string, window: number, by: number): Promise<[number, number]> {
    try { return (await this.redis.eval(COUNT, 1, `limit:${key}`, window, by)) as [number, number] } catch { throw new AppError('UNAVAILABLE') }
  }
  async hit(key: string, max: number, windowSeconds: number): Promise<void> {
    const [n, ttl] = await this.count(key, windowSeconds, 1)
    if (n > max) throw new AppError('TOO_MANY_ATTEMPTS', undefined, Math.max(1, ttl))
  }
  async clear(key: string): Promise<void> { await this.redis.del(`limit:${key}`).catch(() => undefined) }
}
/**
 * Password guesses: 8 from one address against one account, 100 against one account from anywhere, 60 from one address.
 * The tight limit includes the address so that a stranger cannot lock an owner out of their own shop.
 */
export async function guardPassword(limiter: RateLimiter, account: string, ip: string): Promise<() => Promise<void>> {
  await limiter.hit(`login-ip:${ip}`, 60, 900)
  await limiter.hit(`login-account:${account}`, 100, 900)
  await limiter.hit(`login:${account}:${ip}`, 8, 900)
  return async () => { await limiter.clear(`login:${account}:${ip}`); await limiter.clear(`login-account:${account}`) }
}
