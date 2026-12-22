import { test, expect } from '@playwright/test';
import { themes } from '../../src/themes/registry';
import { openPreview, openThemes } from './helpers';

const rgb = (hex: string) =>
  `rgb(${hex
    .match(/[a-f\d]{2}/gi)!
    .map((v) => parseInt(v, 16))
    .join(', ')})`;

test('every theme applies to the existing terminal and persists across reload', async ({
  page,
}) => {
  // Every theme is checked in turn with a screenshot each: past the default 30 seconds on a slow
  // runner as themes are added.
  test.setTimeout(120_000);
  await page.goto('/');
  await openPreview(page);
  await expect(page.locator('.xterm-screen')).toBeVisible();
  await page
    .locator('.xterm-screen')
    .evaluate((element) => element.setAttribute('data-lifetime', 'original'));
  await openThemes(page);
  await page.getByRole('radio', { name: 'Terminal Amber', exact: true }).check();
  await page.getByRole('button', { name: '대화상자 닫기', exact: true }).click();
  for (const theme of themes) {
    await openThemes(page);
    await page.getByRole('radio', { name: theme.name, exact: true }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.id);
    await expect(page.locator('html')).toHaveCSS('color-scheme', theme.colorScheme);
    expect(await page.evaluate(() => localStorage.getItem('dachsterm.theme'))).toBe(theme.id);
    const { app, panel, subtle } = theme.color.surface;
    const thumbnail = page.locator('.theme-card[data-selected="true"] .theme-thumbnail');
    await expect(thumbnail.locator('.theme-mini-toolbar')).toHaveCSS('background-color', rgb(app));
    await expect(thumbnail.locator('.theme-mini-sidebar')).toHaveCSS(
      'background-color',
      rgb(subtle),
    );
    await expect(thumbnail.locator('.theme-mini-terminal')).toHaveCSS(
      'background-color',
      rgb(panel),
    );
    await page.getByRole('button', { name: '대화상자 닫기', exact: true }).click();
    await expect(page.locator('.toolbar')).toHaveCSS('background-color', rgb(app));
    await expect(page.locator('.status-bar')).toHaveCSS('background-color', rgb(app));
    // The lines that part the frame from the content: a band of its own color in a theme that has one.
    const { frameTop, frameBottom } = theme.color.border;
    const band = theme.foundations.borderWidth;
    await expect(page.locator('.toolbar')).toHaveCSS('border-bottom-width', band.frameTop);
    await expect(page.locator('.toolbar')).toHaveCSS('border-bottom-color', rgb(frameTop));
    await expect(page.locator('.status-bar')).toHaveCSS('border-top-width', band.frameBottom);
    await expect(page.locator('.status-bar')).toHaveCSS('border-top-color', rgb(frameBottom));
    await expect(page.locator('.workspace-sidebar')).toHaveCSS('background-color', rgb(subtle));
    await expect(page.locator('.tab-strip')).toHaveCSS('background-color', rgb(subtle));
    await expect(page.locator('.session-tab.selected')).toHaveCSS('background-color', rgb(panel));
    await expect(page.locator('.xterm-scrollable-element')).toHaveCSS(
      'background-color',
      rgb(panel),
    );
    const selectedView = page.locator('.sidebar-tabs [aria-selected="true"]');
    await selectedView.hover();
    await expect(selectedView).toHaveCSS('background-color', rgb(theme.color.action.selected));
    await expect(selectedView).toHaveCSS('color', rgb(theme.color.text.primary));
    await expect(page.locator('.xterm-screen')).toHaveAttribute('data-lifetime', 'original');
    await page.screenshot({ path: `test-results/theme-${theme.id}.png` });
  }
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio-silver');
  await openThemes(page);
  await expect(page.getByRole('radio', { name: 'Studio Silver', exact: true })).toBeChecked();
});

test('theme synchronizes across open windows, new windows and storage removal', async ({
  page,
  context,
}) => {
  await page.goto('/');
  const other = await context.newPage();
  await other.goto('/');
  await openPreview(other);
  await openThemes(page);
  await page.getByRole('radio', { name: 'Dracula', exact: true }).check();
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'dracula');
  await expect(other.locator('.xterm-scrollable-element')).toHaveCSS(
    'background-color',
    'rgb(40, 42, 54)',
  );
  const fresh = await context.newPage();
  await fresh.goto('/');
  await expect(fresh.locator('html')).toHaveAttribute('data-theme', 'dracula');
  await other.evaluate(() => localStorage.setItem('dachsterm.theme', 'removed-theme'));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pms-retro-light');
  await page.getByRole('radio', { name: 'Nord', exact: true }).check();
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'nord');
  await other.evaluate(() => localStorage.clear());
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pms-retro-light');
  await other.close();
  await fresh.close();
});

test('the theme changes with the system appearance, with a pick for each', async ({ page }) => {
  const html = page.locator('html');
  const follow = page.getByRole('checkbox', { name: '시스템 밝기에 맞춰 바꾸기' });
  const radio = (name: string) => page.getByRole('radio', { name, exact: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await openThemes(page);
  await radio('Retro Light').check();
  await follow.check();
  // The theme in use stays for the appearance it has, and its family fills in the other one.
  await expect(html).toHaveAttribute('data-theme', 'retro-light');
  await expect(radio('Retro Light')).toBeChecked();
  await expect(radio('Retro Dark')).toBeChecked();
  await expect(page.locator('.theme-card', { hasText: 'Retro Light' })).toContainText('밝을 때');
  await expect(page.locator('.theme-card', { hasText: 'Retro Dark' })).toContainText('어두울 때');

  // A pick for the appearance the system does not have now is kept for later.
  await radio('Nord').check();
  await expect(radio('Retro Dark')).not.toBeChecked();
  await expect(html).toHaveAttribute('data-theme', 'retro-light');
  await expect(page.locator('.theme-current')).toHaveText(
    '밝을 때 Retro Light, 어두울 때 Nord · 지금은 Retro Light · 자동 저장',
  );
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'nord');
  await expect(html).toHaveCSS('color-scheme', 'dark');
  await radio('Dracula').check();
  await expect(html).toHaveAttribute('data-theme', 'dracula');

  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dracula');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'retro-light');

  // Turning it off keeps what is on screen, whatever the system does next.
  await openThemes(page);
  await follow.uncheck();
  await expect(html).toHaveAttribute('data-theme', 'retro-light');
  await expect(radio('Dracula')).not.toBeChecked();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'retro-light');
  expect(await page.evaluate(() => localStorage.getItem('dachsterm.theme'))).toBe('retro-light');
});

test('opening the theme settings focuses the theme in use, not a switch that is on', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('dachsterm.settings.section', 'appearance');
    localStorage.setItem('dachsterm.appearance.glass', 'true');
    localStorage.setItem('dachsterm.theme.followSystem', 'true');
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'DachsTerm Classic', exact: true })).toBeFocused();
});

for (const width of [1280, 560, 360]) {
  test(`theme picker keyboard navigation and layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // The theme category was open last, and opening Settings puts the focus on the theme in use.
    await page.addInitScript(() =>
      localStorage.setItem('dachsterm.settings.section', 'appearance'),
    );
    await page.goto('/');
    await page.getByRole('button', { name: '설정', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '설정', exact: true });
    await expect(page.getByRole('radio', { name: 'DachsTerm Classic', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'GitHub White', exact: true })).toBeChecked();
    expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await page.screenshot({ path: `test-results/theme-picker-${width}.png` });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '설정', exact: true })).toBeFocused();
  });
}

test('storage write failure applies the theme and reports that it is not saved', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Unavailable', 'QuotaExceededError');
    };
  });
  await openThemes(page);
  await page.getByRole('radio', { name: 'Dracula', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dracula');
  await expect(page.getByRole('alert')).toContainText('테마를 저장하지 못했습니다');
});
