import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: 'http://localhost:5173',
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node --env-file=.env --import tsx apps/commerce-api/src/server.ts',
      url: 'http://localhost:4000/health',
      reuseExistingServer: true,
      timeout: 30_000,
    },
    {
      command: 'node --env-file=.env --import tsx apps/mcp-server/src/server.ts',
      url: 'http://localhost:4100/health',
      reuseExistingServer: true,
      timeout: 30_000,
    },
    {
      command: 'node --env-file=.env --import tsx apps/agent/src/server.ts',
      url: 'http://localhost:4200/health',
      reuseExistingServer: true,
      timeout: 30_000,
    },
    {
      command: 'npm run dev --workspace=@twiggy/web -- --port 5173 --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: true,
      timeout: 30_000,
    },
  ],
});
