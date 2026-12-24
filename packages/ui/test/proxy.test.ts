import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { NextRequest } from 'next/server'
import { afterEach, expect, it, vi } from 'vitest'
import { apiProxy } from '../src/server.ts'

afterEach(() => vi.unstubAllEnvs())
async function through(headers: Record<string, string>, path = ['v1', 'auth', 'me']): Promise<{ status: number; seen: IncomingHttpHeaders | undefined }> {
  let seen: IncomingHttpHeaders | undefined
  const api = createServer((req, res) => { seen = req.headers; res.end('{}') })
  await new Promise<void>((done) => api.listen(0, '127.0.0.1', done))
  vi.stubEnv('API_INTERNAL_URL', `http://127.0.0.1:${(api.address() as AddressInfo).port}`)
  const response = await apiProxy((p) => p.startsWith('v1/'))(new NextRequest('https://app.test/api/x', { headers }), { params: Promise.resolve({ path }) })
  await response.text(); api.close()
  return { status: response.status, seen }
}
const railway = { 'x-forwarded-for': '203.0.113.9, 100.64.0.7', 'x-real-ip': '203.0.113.9' }
it('passes on the address from the header the host is trusted for', async () => {
  vi.stubEnv('CLIENT_IP_HEADER', 'x-real-ip')
  expect((await through(railway)).seen?.['x-forwarded-for']).toBe('203.0.113.9')
})
it('passes X-Forwarded-For unchanged when no such header is named', async () => {
  vi.stubEnv('CLIENT_IP_HEADER', '')
  expect((await through(railway)).seen?.['x-forwarded-for']).toBe('203.0.113.9, 100.64.0.7')
})
it('reaches only the allowed part of the API', async () => {
  for (const path of [['health', 'live'], ['v1', '..', 'health'], ['v1', '']]) expect(await through({}, path)).toEqual({ status: 404, seen: undefined })
})
