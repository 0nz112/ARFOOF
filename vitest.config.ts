import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['packages/*/test/**/*.test.ts', 'apps/*/test/unit/**/*.test.ts'] } },
      // Integration tests share one database server, so files run one after another.
      { test: { name: 'integration', include: ['tests/{security,integration,api}/**/*.test.ts'], globalSetup: ['tests/setup.ts'], fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 } },
      // Drives the production builds in a real browser. Run `pnpm build` first.
      { test: { name: 'e2e', include: ['tests/e2e/**/*.test.ts'], globalSetup: ['tests/setup.ts'], fileParallelism: false, testTimeout: 90_000, hookTimeout: 90_000 } },
    ],
  },
})
