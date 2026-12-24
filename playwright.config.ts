import { defineConfig, devices } from '@playwright/test';
const port = process.env.E2E_PORT ?? '3100';
export default defineConfig({
  testDir: 'e2e', timeout: 90_000, workers: 1, fullyParallel: false, retries: 0, reporter: [['list'], ['json', { outputFile: 'test-results/e2e.json' }]],
  use: { baseURL: `http://localhost:${port}`, locale: 'ar-IQ', timezoneId: 'Asia/Baghdad', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'bash scripts/e2e-server.sh', url: `http://localhost:${port}/api/health`, timeout: 120_000, reuseExistingServer: false, stdout: 'ignore', stderr: 'pipe' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 820 } } }],
});
