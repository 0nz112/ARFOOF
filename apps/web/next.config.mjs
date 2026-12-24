import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false, reactStrictMode: true, compress: false, transpilePackages: ['@rufuf/shared'],
  turbopack: { root: join(dirname(fileURLToPath(import.meta.url)), '../..') },
  allowedDevOrigins: ['127.0.0.1'],
  async headers() { return [{ source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }, { key: 'Service-Worker-Allowed', value: '/' }] }]; },
};
