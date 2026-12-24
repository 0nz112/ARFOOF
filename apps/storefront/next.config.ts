import { join } from 'node:path'
import type { NextConfig } from 'next'

const config: NextConfig = {
  output: 'standalone', outputFileTracingRoot: join(import.meta.dirname, '../..'), poweredByHeader: false, reactStrictMode: true,
  transpilePackages: ['@platform/commerce', '@platform/themes', '@platform/ui', '@platform/localization', '@platform/permissions', '@platform/validation'],
}
export default config
