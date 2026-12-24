// Everything Railway needs to run Sanad. Guide in Arabic: docs/railway.ar.md
// `railway config plan` shows what would change; `railway config apply` does it.
import { database, defineRailway, github, project, redis, service, volume } from 'railway/iac'

// ١) اكتب هنا: اسم حسابك / اسم المستودع في GitHub
const REPOSITORY = 'hoomamm94-crypto/sanad'
// ٢) اتركه فارغاً لاستخدام عناوين Railway المجانية. لاستخدام دومينك اكتبه هنا، مثل 'sanad.iq'
const DOMAIN: string = ''

const docker = (file: string) => ({ source: github(REPOSITORY, { branch: 'main' }), build: { builder: 'DOCKERFILE' as const, dockerfilePath: `infrastructure/docker/${file}.Dockerfile` } })
// Made once by Railway, never written in this file. 43 letters and digits decode to the 32 bytes the API asks for.
const generated = (length: number) => ({ generator: `\${{secret(${length}, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")}}` })
// The address of a service: its Railway domain, or a name under your own domain.
const address = (name: string, sub: string) => (DOMAIN ? `https://${sub}.${DOMAIN}` : `https://\${{${name}.RAILWAY_PUBLIC_DOMAIN}}`)

export default defineRailway(() => {
  // Version 16, the one Sanad is tested on. The backup service must have the same version.
  const db = database('postgres', 'postgres', { image: 'ghcr.io/railwayapp-templates/postgres-ssl:16', output: 'DATABASE_URL', defaultMountPath: '/var/lib/postgresql/data' })
  const cache = redis('redis')
  const login = (role: string, password: string, owner = 'migrate.') => `postgres://${role}:\${{${owner}${password}}}@\${{postgres.PGHOST}}:\${{postgres.PGPORT}}/\${{postgres.PGDATABASE}}`
  const tenant = login('app_tenant', 'TENANT_DB_PASSWORD'), platform = login('app_platform', 'PLATFORM_DB_PASSWORD')

  // Runs once per release and stops. The only service besides backup that gets the owner's connection.
  const migrate = service('migrate', {
    ...docker('migrate'), deploy: { restartPolicyType: 'NEVER' },
    env: { TENANT_DB_PASSWORD: generated(40), PLATFORM_DB_PASSWORD: generated(40), DATABASE_ADMIN_URL: db.env.DATABASE_URL, DATABASE_URL: login('app_tenant', 'TENANT_DB_PASSWORD', ''), DATABASE_PLATFORM_URL: login('app_platform', 'PLATFORM_DB_PASSWORD', '') },
  })
  // No public address. It waits for migrate before it reports healthy.
  const photos = volume('photos')
  const api = service('api', {
    ...docker('api'), healthcheck: '/health/ready', healthcheckTimeout: 900, deploy: { restartPolicyType: 'ON_FAILURE', restartPolicyMaxRetries: 10 },
    volumeMounts: { '/data': photos },
    env: {
      NODE_ENV: 'production', PORT: '4000', API_PORT: '4000', PLATFORM_NAME: 'Sanad', TRUST_PROXY_HOPS: '1',
      // Railway mounts volumes for root only, and photos are kept on one.
      RAILWAY_RUN_UID: '0',
      DATABASE_URL: tenant, DATABASE_PLATFORM_URL: platform, REDIS_URL: `${cache.env.REDIS_URL}?family=0`,
      APP_SECRET: generated(43), MFA_ENCRYPTION_KEY: generated(43),
      ADMIN_ORIGINS: address('admin', 'admin'), DASHBOARD_ORIGINS: `${address('dashboard', 'app')},${address('pos', 'pos')}`,
      POS_URL: address('pos', 'pos'), STOREFRONT_URL: address('storefront', 'shop'), PLATFORM_BASE_DOMAIN: DOMAIN || 'shops.sanad.internal',
    },
  })
  const web = (name: string, sub: string, healthcheck: string) => service(name, {
    ...docker('web'), healthcheck, healthcheckTimeout: 300, deploy: { restartPolicyType: 'ON_FAILURE', restartPolicyMaxRetries: 10 },
    ...(DOMAIN && { domains: [{ domain: `${sub}.${DOMAIN}`, port: 3000 }] }),
    env: { APP: name, PORT: '3000', API_INTERNAL_URL: `http://${api.env.RAILWAY_PRIVATE_DOMAIN}:4000`, CLIENT_IP_HEADER: 'x-real-ip', PLATFORM_BASE_DOMAIN: DOMAIN || 'shops.sanad.internal' },
  })
  // Encrypted database backup every night. Copy BACKUP_PASSPHRASE somewhere outside Railway: without it no backup opens.
  const copies = volume('backups')
  const backup = service('backup', { ...docker('backup'), volumeMounts: { '/backups': copies }, env: { BACKUP_DATABASE_URL: db.env.DATABASE_URL, BACKUP_PASSPHRASE: generated(48), BACKUP_DIR: '/backups' } })

  return project('sanad', { resources: [db, cache, migrate, photos, api, web('admin', 'admin', '/login'), web('dashboard', 'app', '/login'), web('pos', 'pos', '/login'), web('storefront', 'shop', '/preview/simple-shop'), copies, backup] })
})
