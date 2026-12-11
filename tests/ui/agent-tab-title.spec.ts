import { expect, test } from '@playwright/test';

/** The tab's name and badges, and whether each is cut with an ellipsis. */
async function parts(page: import('@playwright/test').Page) {
  return page.locator('.session-tab [role=tab]').evaluate((tab) =>
    [...tab.querySelectorAll<HTMLElement>('.workspace-tab-title, small')].map((part) => ({
      text: part.textContent,
      cut: part.scrollWidth > part.clientWidth,
    })),
  );
}

// The Mac app draws with WebKit and the Windows app with Chromium: playwright.config.ts runs this in both.
test('a tab started for an agent is named by its folder, which a narrow bar keeps whole', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/agent-tab-title.html?width=600');
  const tab = page.getByRole('tab');
  await expect(tab).toHaveAttribute('title', 'zsh · 기본 셸 · /Users/me/Work/workspace-mobile');
  await expect(tab).toHaveAccessibleName(/^workspace-mobile /);
  const wide = await parts(page);
  expect(wide.map((part) => part.text)).toEqual(['workspace-mobile', '작업 중', '서브 2']);
  expect(wide.every((part) => !part.cut)).toBe(true);

  // A bar as narrow as a split pane's: the badges give up their width before the name.
  await page.goto('/tests/ui/fixtures/agent-tab-title.html?width=170');
  const narrow = await parts(page);
  expect(narrow[0]).toEqual({ text: 'workspace-mobile', cut: false });
  expect(narrow.slice(1).some((part) => part.cut)).toBe(true);
});
