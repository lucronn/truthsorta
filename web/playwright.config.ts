import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.TRUTHSORTA_TEST_PORT || 4173);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests', timeout: 30_000, fullyParallel: false, workers: 1,
  outputDir: process.env.PW_TEST_OUTPUT_DIR || 'test-results',
  reporter: 'list', use: { baseURL, trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } },
  webServer: { command: `bun run dev --port ${port} --strictPort`, url: baseURL, reuseExistingServer: false },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1080 } } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
});
