import { expect, test, type Locator } from '@playwright/test';

async function fits(panel: Locator) {
  const widths = await panel.evaluate((el) => [el.clientWidth, el.scrollWidth]);
  expect(widths[1]).toBeLessThanOrEqual(widths[0] + 1);
}

for (const language of ['ko', 'en']) {
  for (const width of [360, 1040]) {
    test(`protocol actions and dashboard details fit at ${width}px in ${language}`, async ({
      page,
    }) => {
      await page.addInitScript(
        (value) => localStorage.setItem('dachsterm.locale', value),
        language,
      );
      await page.setViewportSize({ width, height: 760 });
      const label = (ko: string, en: string) => (language === 'ko' ? ko : en);
      await page.goto('/tests/ui/fixtures/api-request.html?tcp');
      const tcp = page.locator('.tcp-pane');
      const disclosure = tcp
        .locator('summary')
        .filter({ hasText: label('템플릿 저장', 'Save template') });
      await expect(disclosure).toBeVisible();
      expect((await disclosure.boundingBox())!.height).toBe(32);
      await disclosure.press('Enter');
      await expect(tcp.locator('details[open] input')).toBeVisible();
      await disclosure.press('Enter');
      const tab = tcp.getByRole('button', { name: label('TCP Mock', 'TCP mock'), exact: true });
      await tab.click();
      const rule = tcp.locator('.tcp-mock-rule');
      await fits(rule);
      const reply = rule.getByRole('combobox', { name: label('응답 형식', 'Reply format') });
      await expect(reply).toBeVisible();
      await rule.getByRole('textbox', { name: label('조건 값', 'Match value') }).fill('^ping$');
      await expect(tcp.locator('.tcp-mock-rule')).toHaveCount(2);

      await page.goto('/tests/ui/fixtures/api-request.html');
      await page.getByRole('tab', { name: 'Body', exact: true }).click();
      await page.getByRole('radio', { name: 'SOAP', exact: true }).check();
      await page.getByRole('button', { name: 'WS-Security', exact: true }).click();
      await page.getByLabel('UsernameToken').selectOption('digest');
      await fits(page.locator('.api-soap-fields'));
      await page
        .getByRole('tab', { name: label('변수·추출', 'Variables & extraction'), exact: true })
        .click();
      const extractions = page.getByRole('table', {
        name: label('응답 추출', 'Response extraction'),
      });
      const row = extractions.locator('tbody tr').first();
      await fits(extractions);
      await expect(row.getByRole('button')).toHaveCount(0);
      const source = row.getByLabel(label('출처', 'Source'), { exact: true });
      const expression = row.getByLabel(label('추출 식', 'Expression'), { exact: true });
      await source.selectOption('jsonPath');
      await expect(expression).toHaveAttribute('placeholder', '$.order.id');
      await expression.fill('$.receipt');
      await row.getByLabel(label('변수 이름', 'Variable name')).fill('receipt');
      await expect(extractions.locator('tbody tr')).toHaveCount(2);
      await source.selectOption('status');
      await expect(expression).toBeDisabled();
      await expect(expression).toHaveAttribute(
        'placeholder',
        label('경로 불필요', 'No path needed'),
      );
      await source.selectOption('jsonPath');
      await expect(expression).toHaveValue('$.receipt');
      const remove = await row.getByRole('button').boundingBox();
      expect(remove!.width).toBe(24);
      expect(remove!.height).toBe(24);
      const scope = await row.locator('select').last().boundingBox();
      expect(
        Math.abs(remove!.y + remove!.height / 2 - scope!.y - scope!.height / 2),
      ).toBeLessThanOrEqual(1);
      const narrowLabels = row.locator('.api-extraction-label:visible');
      if (width === 360)
        await expect(narrowLabels).toHaveText([
          label('추출 원본', 'Response source'),
          label('경로 또는 표현식', 'Path or expression'),
          label('저장할 변수', 'Save as variable'),
          label('저장 범위', 'Scope'),
        ]);
      else await expect(narrowLabels).toHaveCount(0);
      await row.getByRole('button').press('Enter');
      await expect(extractions.locator('tbody tr')).toHaveCount(1);
      await page
        .getByRole('tab', { name: label('검증', 'Checks'), exact: true })
        .first()
        .click();
      const rules = page.locator('.api-check-rules');
      await fits(rules);
      await rules
        .getByRole('combobox', { name: label('규칙 추가', 'Add rule') })
        .selectOption('header');
      await fits(rules.locator('.api-check-rule'));

      await page.goto('/tests/ui/fixtures/api-performance.html?dashboard');
      const dashboard = page.locator('.api-load-dashboard');
      const navigation = dashboard
        .locator('details')
        .filter({ has: page.getByRole('slider', { includeHidden: true }) });
      await navigation.locator('summary').press('Enter');
      await expect(navigation.getByRole('slider')).toBeVisible();
      const buttons = navigation.getByRole('button');
      await buttons.nth(0).press('Enter');
      await buttons.nth(1).press('Enter');
      await expect(dashboard.locator('.api-load-range button')).toBeVisible();
      const raw = dashboard
        .locator('summary')
        .filter({ hasText: label('실제 시작 기준 응답 시간', 'Latency from actual start') });
      await raw.press('Enter');
      expect((await raw.boundingBox())!.height).toBe(32);
      await fits(dashboard);
      await fits(dashboard.locator('.api-load-range'));
    });
  }
}
