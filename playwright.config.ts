import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e', testMatch: /.*\.spec\.ts/, timeout: 240_000, workers: 1, retries: 0, reporter: [['list']],
  use: { channel: 'chrome', viewport: { width: 1366, height: 768 }, trace: 'retain-on-failure', actionTimeout: 8000 },
})
