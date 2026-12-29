import { defineConfig, devices } from '@playwright/test';

// Takes the guide's pictures of a FIGHTER's own screens, filled with invented people:
// `pnpm guide:screenshots:invented`. Run by hand, never in CI.
//
// Unlike `playwright.guide.config.ts` it touches no deployed stack and signs nobody in. It runs the
// public app from this working copy, and the spec answers every API call in the browser. So it needs
// no account, writes nothing, and can run as often as needed.
export default defineConfig({
  testDir: './tests/guide/invented',
  workers: 1,
  retries: 0,
  // The dev server compiles a page at its first visit.
  timeout: 120_000,
  expect: { timeout: 60_000 },
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    // Every answer comes from `page.route`, which a service worker's requests never pass through.
    serviceWorkers: 'block',
    locale: 'en-GB',
    timezoneId: 'Europe/Paris',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  },
  webServer: {
    command: 'pnpm --filter @myclash/web-public exec next dev --port 3001',
    url: 'http://localhost:3001',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      // Placeholders, as `scripts/run-e2e.mjs` sets them: nothing connects.
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'guide-placeholder-anon-key',
      API_URL_INTERNAL: 'http://127.0.0.1:9',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
