import { defineConfig, devices } from '@playwright/test';

// Shards on one computer: give each its own E2E_PORT (own server and database) and all the same E2E_ADMIN_PASSWORD.
const PORT = Number(process.env.E2E_PORT ?? 4173);

export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: `../playwright-report${PORT === 4173 ? '' : `/${PORT}`}` }]],
  outputDir: `../test-results/${PORT}`,
  use: {
    launchOptions: { channel: process.platform === 'win32' ? 'msedge' : undefined },
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /(responsive|encoding|scroll-replay|why-standard|header-icons|full-audit|faq|support-chat)\.spec\.ts/ },
    { name: 'tablet', use: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true }, testMatch: /responsive\.spec\.ts/ },
  ],
  webServer: {
    command: 'npx tsx e2e/server.ts',
    cwd: '..',
    url: `http://localhost:${PORT}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    stdout: 'pipe',
  },
});
