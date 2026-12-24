import { createHash, createHmac } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import type { Config } from '../config.ts'

export const STORAGE = Symbol('storage')
export interface Storage { put(key: string, body: Buffer, type: string): Promise<void>; get(key: string): Promise<Buffer | null> }

/** Files on a disk or a mounted volume. */
class DiskStorage implements Storage {
  constructor(private readonly root: string) {}
  private path(key: string) { const p = resolve(this.root, key); if (!p.startsWith(resolve(this.root) + sep)) throw new Error('bad key'); return p }
  async put(key: string, body: Buffer) { const p = this.path(key); await mkdir(dirname(p), { recursive: true }); await writeFile(`${p}.tmp`, body); await rename(`${p}.tmp`, p) }
  async get(key: string) { return readFile(this.path(key)).catch(() => null) }
}
/** Any S3-compatible service (Cloudflare R2, MinIO, AWS), signed with AWS Signature Version 4. */
class S3Storage implements Storage {
  constructor(private readonly s: { endpoint: string; bucket: string; key: string; secret: string; region: string }) {}
  private send(method: 'GET' | 'PUT', key: string, body?: Buffer, type?: string) {
    const url = new URL(`/${this.s.bucket}/${key}`, this.s.endpoint), now = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), day = now.slice(0, 8)
    const hash = createHash('sha256').update(body ?? '').digest('hex'), hmac = (k: string | Buffer, v: string) => createHmac('sha256', k).update(v).digest()
    const headers: Record<string, string> = { host: url.host, 'x-amz-content-sha256': hash, 'x-amz-date': now, ...(type && { 'content-type': type }) }, names = Object.keys(headers).sort()
    const canonical = [method, url.pathname, '', ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), hash].join('\n'), scope = `${day}/${this.s.region}/s3/aws4_request`
    const toSign = ['AWS4-HMAC-SHA256', now, scope, createHash('sha256').update(canonical).digest('hex')].join('\n')
    const signature = createHmac('sha256', hmac(hmac(hmac(hmac(`AWS4${this.s.secret}`, day), this.s.region), 's3'), 'aws4_request')).update(toSign).digest('hex')
    delete headers.host
    return fetch(url, { method, body: body && new Uint8Array(body), headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${this.s.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}` }, signal: AbortSignal.timeout(20_000) })
  }
  async put(key: string, body: Buffer, type: string) { const r = await this.send('PUT', key, body, type); if (!r.ok) throw new Error(`storage refused the upload: ${r.status}`) }
  async get(key: string) { const r = await this.send('GET', key); if (r.status === 404) return null; if (!r.ok) throw new Error(`storage read failed: ${r.status}`); return Buffer.from(await r.arrayBuffer()) }
}
export const createStorage = (c: Config): Storage => c.S3_ENDPOINT && c.S3_BUCKET && c.S3_ACCESS_KEY && c.S3_SECRET_KEY
  ? new S3Storage({ endpoint: c.S3_ENDPOINT, bucket: c.S3_BUCKET, key: c.S3_ACCESS_KEY, secret: c.S3_SECRET_KEY, region: c.S3_REGION }) : new DiskStorage(c.STORAGE_DIR)
export const mediaKey = (tenantId: string, file: string) => join('tenants', tenantId, 'products', file)
