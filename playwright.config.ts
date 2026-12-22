import { defineConfig } from '@playwright/test';

// `*.webkit.spec.ts` checks the engine of the macOS app's view, so it runs on macOS only, where
// macos.yml installs WebKit. Everything else runs in Chromium, the Windows view's engine.
const webkit = /\.webkit\.spec\.ts$/;
// A server already on the port is reused, so two work trees on one port would test each other's
// code. vite.config.ts reads the same variable.
const baseURL = `http://127.0.0.1:${Number(process.env.DACHSTERM_UI_PORT) || 1420}`;
// CI runners have two or three cores and the dev server compiles each module on its first
// request, so a lazy screen such as the code editor can take longer than 5s to appear there while
// it takes well under a second here. Only the waiting limits grow; what each test expects does not.
// A test that passes only on its retry is listed as flaky in the summary and as a warning on the
// run, so a retry does not hide it.
const ci = Boolean(process.env.CI);
export default defineConfig({
  testDir: './tests/ui',
  timeout: ci ? 60_000 : 30_000,
  expect: { timeout: ci ? 15_000 : 5_000 },
  // Splits the work by test instead of by file: the longest file takes eight minutes on its own in
  // CI. Every test opens its own page, so none depends on another in its file.
  fullyParallel: true,
  retries: ci ? 1 : 0,
  reporter: ci ? [['dot'], ['github']] : 'list',
  // The workflows upload test-results even when the run passes, so a flaky test's first failure
  // shows what the page looked like.
  use: { baseURL, screenshot: ci ? 'only-on-failure' : 'off' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: webkit },
    ...(process.platform === 'darwin'
      ? [
          {
            name: 'webkit',
            use: { browserName: 'webkit' as const },
            testMatch: [
              webkit,
              /window-appearance\.spec\.ts$/,
              /agent-tab-title\.spec\.ts$/,
              /chat-usability\.spec\.ts$/,
              /pixel-theme\.spec\.ts$/,
            ],
          },
        ]
      : []),
  ],
  webServer: {
    command: 'npm run dev',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
});
