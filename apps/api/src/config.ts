import { z } from '@platform/validation'

const key = z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 random bytes, base64 encoded')
const origins = z.string().transform((v, ctx) => v.split(',').map((o) => {
  if (URL.canParse(o.trim())) return new URL(o.trim()).origin
  ctx.addIssue({ code: 'custom', message: `"${o.trim()}" is not a web address. On Railway, generate the domain of that service first, then redeploy the api` }); return z.NEVER
}))
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  DATABASE_URL: z.string().min(1), DATABASE_PLATFORM_URL: z.string().min(1), REDIS_URL: z.string().min(1),
  APP_SECRET: key, MFA_ENCRYPTION_KEY: key,
  API_PORT: z.coerce.number().int().default(4000),
  ADMIN_ORIGINS: origins, DASHBOARD_ORIGINS: origins,
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  PLATFORM_BASE_DOMAIN: z.string().regex(/^[a-z0-9.-]+$/),
  // Without a domain of your own, stores open at <STOREFRONT_URL>/s/<code> instead of <code>.<domain>.
  STOREFRONT_URL: z.string().optional().transform((v) => v?.trim().replace(/\/$/, '') || null), POS_URL: z.string().optional().transform((v) => v?.trim().replace(/\/$/, '') || null),
  STORAGE_DIR: z.string().default('./storage'), S3_ENDPOINT: z.string().optional(), S3_BUCKET: z.string().optional(), S3_ACCESS_KEY: z.string().optional(), S3_SECRET_KEY: z.string().optional(), S3_REGION: z.string().default('auto'),
  PLATFORM_NAME: z.string().default('Sanad'),
})
export type Config = z.infer<typeof schema>
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) throw new Error(`Invalid configuration:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`)
  return parsed.data
}
export const secureCookies = (c: Config): boolean => c.NODE_ENV === 'staging' || c.NODE_ENV === 'production'
export const storeUrl = (c: Config, slug: string, hostname?: string): string => (c.STOREFRONT_URL ? `${c.STOREFRONT_URL}/s/${slug}` : `https://${hostname ?? `${slug}.${c.PLATFORM_BASE_DOMAIN}`}`)
export const posUrl = (c: Config, slug: string, hostname?: string): string => c.POS_URL ?? `https://${hostname ?? `pos-${slug}.${c.PLATFORM_BASE_DOMAIN}`}`
