import { defineConfig } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';

const testDir = defineBddConfig({
  features: 'features/**/*.feature',
  steps: ['steps/**/*.ts', 'support/fixtures.ts'],
  outputDir: '.features-gen',
  featuresRoot: 'features',
  missingSteps: 'fail-on-gen',
});

/**
 * Every scenario drives one real AugDeck and, unless tagged `@no-agent`, real Claude Code turns.
 * One worker: sessions share the operator's login and its rate limits, and timings stay honest.
 */
export default defineConfig({
  testDir,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 15 * 60_000,
  expect: { timeout: 30_000 },
  globalSetup: './support/global-setup.ts',
  globalTeardown: './support/global-teardown.ts',
  outputDir: 'test-results',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  use: {
    viewport: { width: 1600, height: 1000 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 30_000,
    launchOptions: {
      // xterm falls back to its DOM renderer, which is the one whose text a test can read.
      args: ['--disable-gpu', '--disable-3d-apis', '--disable-webgl'],
    },
  },
  projects: [
    { name: 'browser', grepInvert: /@desktop/ },
    { name: 'desktop', grep: /@desktop/ },
  ],
});
