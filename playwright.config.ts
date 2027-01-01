import { defineConfig } from '@playwright/test';

import { isHeaded, passHeadedToWorkers } from './tests/e2e/fixtures/headed';

const isCI = !!process.env.CI;

// The fixtures launch Chromium themselves, in the worker processes, which do not see the command line
passHeadedToWorkers(process.argv);

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: isCI ? 60_000 : 60_000,
  expect: {
    timeout: isCI ? 10_000 : 10_000,
    // toPass() has no timeout of its own and expect.timeout does not reach it (docs/testing/e2e.md)
    toPass: { timeout: 10_000 },
  },
  fullyParallel: true,
  retries: isCI ? 1 : 0,
  workers: isCI ? 4 : undefined,
  reporter: isCI ? [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'test-results.json' }]] : [['list']],
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    headless: !isHeaded(),
    screenshot: 'only-on-failure',
    // Locally nothing retries a test, so its first failure keeps its trace (npx playwright trace open)
    trace: isCI ? 'on-first-retry' : 'retain-on-failure',
    video: 'retain-on-failure',
    navigationTimeout: isCI ? 30_000 : 30_000,
    actionTimeout: isCI ? 15_000 : 15_000,
    testIdAttribute: 'data-testid',
  },
  projects: [
    {
      name: 'chromium-extension',
      use: {
        browserName: 'chromium',
        channel: 'chromium',
      },
    },
  ],
  webServer: undefined,
});
