import { expect, test, type Page } from '@playwright/test';

async function enterApi(page: Page) {
  await page.goto('/');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
}

test('request tabs identify the endpoint and close the other edited requests in one decision', async ({
  page,
}) => {
  await enterApi(page);
  for (const name of ['orders', 'customers', 'invoices']) {
    if (name !== 'orders')
      await page.getByRole('button', { name: '새 API 요청', exact: true }).click();
    const url = page.getByTestId('api-url').filter({ visible: true }).getByRole('textbox');
    await url.focus();
    await page.keyboard.insertText('https://api.example.test/' + name + '?access_token=private');
    await expect(
      page.getByRole('tab', { name: new RegExp('GET api.example.test/' + name) }),
    ).toBeVisible();
  }
  const target = page.getByRole('tab', { name: /GET api.example.test\/customers/ });
  expect(await target.getAttribute('aria-label')).not.toContain('access_token');
  const others = async () => {
    await target.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '다른 탭 닫기' }).click();
    return page.getByRole('dialog', { name: '변경된 탭 2개를 닫을까요?' });
  };
  let dialog = await others();
  await expect(dialog.getByRole('listitem')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
  await expect(dialog).toContainText('api.example.test/orders');
  await expect(dialog).toContainText('api.example.test/invoices');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(page.getByRole('tab', { name: /GET api.example.test/ })).toHaveCount(3);
  dialog = await others();
  await dialog.getByRole('button', { name: '변경 내용 버리기' }).click();
  await expect(page.getByRole('tab', { name: /GET api.example.test/ })).toHaveCount(1);
  await expect(target).toHaveAttribute('aria-selected', 'true');
});

test('settings switches keep the thumb inside the track and the description opens ready to write', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html');
  await page.getByRole('tab', { name: '설정', exact: true }).click();
  const toggle = page.getByLabel('리다이렉트 따라가기', { exact: true });
  await expect(toggle).toBeVisible();
  for (const checked of [false, true]) {
    await toggle.setChecked(checked);
    await expect(toggle).toBeChecked({ checked });
    await expect
      .poll(() =>
        toggle.evaluate((el) => {
          const track = el.getBoundingClientRect(),
            thumb = getComputedStyle(el, '::after');
          const transform = new DOMMatrixReadOnly(
            thumb.transform === 'none' ? undefined : thumb.transform,
          );
          const x = parseFloat(thumb.left) + transform.m41,
            y = parseFloat(thumb.top) + transform.m42;
          const w = parseFloat(thumb.width),
            h = parseFloat(thumb.height);
          return (
            x >= 1 &&
            y >= 1 &&
            x + w <= track.width - 1 &&
            y + h <= track.height - 1 &&
            Math.abs(y + h / 2 - track.height / 2) < 0.6
          );
        }),
      )
      .toBe(true);
  }
  await page.getByRole('tab', { name: '요청 설명' }).click();
  const notes = page.getByRole('textbox', { name: '요청 설명' });
  if (!(await notes.isVisible()))
    await page.getByRole('button', { name: '작성', exact: true }).click();
  await notes.fill('## 주문 조회');
  await page.getByRole('button', { name: '미리보기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '주문 조회' })).toBeVisible();
  await page.getByRole('button', { name: '작성', exact: true }).click();
  await expect(notes).toHaveValue('## 주문 조회');
  await page.getByRole('button', { name: '보내기 옵션' }).click();
  await expect(page.locator('.context-menu').getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('timing phases share an axis and a saved example opens under the request description', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const reply = page.getByRole('region', { name: '응답', exact: true });
  await reply.getByRole('button', { name: '타임라인' }).click();
  const segments = reply.locator('.api-timing-stage');
  await expect(segments).toHaveCount(6);
  const starts = await segments.evaluateAll((rows) =>
    rows.map((row) => parseFloat(getComputedStyle(row).getPropertyValue('--timing-start'))),
  );
  expect(starts).toEqual([...starts].sort((a, b) => a - b));
  await reply.getByRole('button', { name: '응답 작업' }).click();
  await page.getByRole('menuitem', { name: '받은 본문을 파일로 저장…' }).click();
  // The body that arrived is written as it is; the request is not sent a second time.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const calls = (
          window as unknown as {
            requestFixture: { calls: { command: string; args: Record<string, unknown> }[] };
          }
        ).requestFixture.calls;
        const saved = calls.find((c) => c.command === 'api_response_save')?.args;
        return [
          calls.filter((c) => c.command === 'api_send').length,
          saved?.name,
          !!saved?.bodyBase64,
        ];
      }),
    )
    .toEqual([1, 'orders.json', true]);
  await reply.getByRole('button', { name: '응답 작업' }).click();
  await page.getByRole('menuitem', { name: '예제로 저장' }).click();
  const form = page.getByRole('dialog', { name: '응답 예제 추가' });
  await expect(form).toBeVisible();
  const editor = form.getByRole('textbox');
  expect((await editor.boundingBox())!.height).toBeGreaterThan(160);
  await editor.fill('{"orders":[]}');
  await form.getByRole('button', { name: '추가', exact: true }).click();
  await expect(page.getByRole('tab', { name: '요청 설명' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.locator('.api-description-examples summary').click();
  await expect(page.locator('.api-description-examples pre')).toContainText('orders');
});
