import { defineConfig } from '@playwright/test';

// `*.webkit.spec.ts` checks the engine of the macOS app's view, so it runs on macOS only, where
// macos.yml installs WebKit. Everything else runs in Chromium, the Windows view's engine.
const webkit = /\.webkit\.spec\.ts$/;
// A server already on the port is reused, so two work trees on one port would test each other's
// code. vite.config.ts reads the same variable.
const baseURL = `http://127.0.0.1:${Number(process.env.DACHSTERM_UI_PORT) || 1420}`;
export default defineConfig({
  testDir: './tests/ui',
  use: { baseURL },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' }, testIgnore: webkit },
    ...(process.platform === 'darwin'
      ? [
          {
            name: 'webkit',
            use: { browserName: 'webkit' as const },
            testMatch: [webkit, /window-appearance\.spec\.ts$/],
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
