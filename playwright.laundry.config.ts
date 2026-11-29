import type { PlaywrightTestConfig } from '@playwright/test'

/**
 * Runs the checks of the single-file Pass the Laundry page. They open the built file straight
 * from disk, so there is no web server here. Build first: `npm run build:laundry`.
 *
 * Set CHROME_BIN to a Chromium or Chrome executable when Playwright's own download is missing.
 */
const executablePath = process.env.CHROME_BIN

const config: PlaywrightTestConfig = {
  testDir: 'qa-portable',
  timeout: 60_000,
  outputDir: 'test-results/laundry',
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium', launchOptions: executablePath ? { executablePath } : {} },
    },
  ],
}

export default config
