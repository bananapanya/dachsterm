import { expect, test } from '@playwright/test';
import type { NamedWorkspaceFixture } from './fixtures/named-workspace';

// The app's macOS view is WebKit. playwright.config.ts runs this file in WebKit, on macOS only.

const fixture: NamedWorkspaceFixture = {
  view: 'open',
  name: '운영',
  saved: {
    v: 1,
    root: {
      type: 'group',
      active: 0,
      tabs: [
        { kind: 'saved', profileId: 'p1', label: 'prod-web', folder: '/srv/app' },
        {
          kind: 'chat',
          place: { kind: 'ssh', profileId: 'p1' },
          label: 'prod-web',
          folder: '/srv/app',
          program: 'claude',
        },
      ],
    },
    focused: 0,
    tunnels: ['t1'],
    folders: [],
  },
  profiles: [{ id: 'p1', name: 'prod-web' }],
  locals: [],
  configs: [
    {
      id: 't1',
      profileId: 'p1',
      name: 'db',
      kind: 'local',
      port: 8080,
      host: 'db',
      targetPort: 5432,
      autoStart: false,
    },
  ],
  existing: 2,
};

test('the open window draws its check boxes and buttons inside the window in WebKit', async ({
  page,
}) => {
  await page.addInitScript((value) => {
    window.__namedWorkspace = value;
  }, fixture);
  await page.goto('/tests/ui/fixtures/named-workspace.html');
  const dialog = page.getByRole('dialog', { name: '작업 공간 열기 · 운영' });
  const frame = (await dialog.boundingBox())!;
  for (const box of await dialog.getByRole('checkbox').all()) {
    const size = (await box.boundingBox())!;
    // A check box drawn with no width cannot be seen or clicked (seen in FX.5).
    expect(size.width).toBeGreaterThan(8);
    expect(size.height).toBeGreaterThan(8);
  }
  await expect(dialog.getByRole('checkbox')).toHaveCount(2);
  for (const button of await dialog.locator('.form-actions button').all()) {
    const size = (await button.boundingBox())!;
    expect(size.x + size.width).toBeLessThanOrEqual(frame.x + frame.width + 0.5);
    expect(size.y + size.height).toBeLessThanOrEqual(frame.y + frame.height + 0.5);
  }
  await dialog.getByRole('checkbox', { name: /채팅 1개/ }).check();
  await expect(dialog.getByRole('checkbox', { name: /채팅 1개/ })).toBeChecked();
  await page.screenshot({ path: 'test-results/named-workspace-open-webkit.png' });
});
