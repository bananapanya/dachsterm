import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/key-install';

const fixture = '/tests/ui/fixtures/key-install.html';
const state = (page: Page) => page.evaluate(() => window.__keyInstall);
const callsOf = async (page: Page, command: string) =>
  (await state(page)).calls.filter((call) => call.command === command);

async function makeKey(page: Page, query = '') {
  await page.goto(`${fixture}${query}`);
  const dialog = page.getByRole('dialog', { name: 'SSH 키 만들기', exact: true });
  await expect(dialog.getByLabel('저장 폴더', { exact: true })).toHaveValue('/Users/me/.ssh');
  await dialog.getByRole('button', { name: '만들기', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: '공개키', exact: true })).toBeVisible();
  return dialog;
}

async function openInstall(page: Page, query = '') {
  const made = await makeKey(page, query);
  await made.getByRole('button', { name: '세션에 등록…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'SSH 키를 세션에 등록', exact: true });
  await expect(dialog).toBeVisible();
  await expect(made).toBeHidden();
  return dialog;
}

test('nothing touches a server before the user confirms what will be added where', async ({
  page,
}) => {
  const dialog = await openInstall(page);
  expect((await state(page)).sent).toEqual([
    { kind: 'installKey', keyPath: '/Users/me/.ssh/id_new' },
  ]);
  await expect(dialog).toContainText('/Users/me/.ssh/id_new');
  await expect(dialog).toContainText('SHA256:abc');
  const register = dialog.getByRole('button', { name: '등록', exact: true });
  await expect(register).toBeDisabled();
  const session = dialog.getByRole('combobox', { name: '세션', exact: true });
  // Only SSH sessions have an authorized_keys file.
  await expect(session.locator('option')).toHaveText(['세션을 고르세요', '웹 서버', '경유 서버']);
  await session.selectOption('web');
  await expect(dialog).toContainText('web.example:2222');
  await expect(dialog).toContainText('경유 서버');
  await expect(dialog).toContainText('deploy');
  await expect(dialog).toContainText('~/.ssh/authorized_keys');
  // An unencrypted key needs no Passphrase for the trial login.
  await expect(dialog.getByLabel(/Passphrase/)).toHaveCount(0);
  expect(await callsOf(page, 'ssh_key_install')).toEqual([]);

  await register.click();
  const [install] = await callsOf(page, 'ssh_key_install');
  expect(install.args).toEqual({
    id: expect.any(String),
    profileId: 'web',
    keyPath: '/Users/me/.ssh/id_new',
    passphrase: null,
  });
  await expect(dialog.getByRole('status')).toHaveText('서버에 연결하는 중…');
  await page.evaluate(() =>
    window.__keyInstall.emit({
      type: 'authPrompt',
      challenge: 'a1',
      name: '1홉 웹 서버 · 세션 인증',
      instructions: '이번 연결에만 사용합니다.',
      prompts: [{ prompt: '비밀번호', echo: false }],
    }),
  );
  const card = dialog.getByRole('form', { name: '서버 추가 인증' });
  await card.getByLabel('비밀번호', { exact: true }).fill('fixture-only');
  // The card's buttons stay in the card, not pinned as the dialog's footer.
  expect(await card.evaluate((form) => form.scrollWidth <= form.clientWidth)).toBe(true);
  await expect(card.locator('.form-actions')).toHaveCSS('position', 'static');
  await card.getByRole('button', { name: '인증 응답', exact: true }).click();
  // The card blanks the answers it sent once the reply is done, so only their count is left.
  expect((await callsOf(page, 'auth_reply'))[0].args).toEqual({
    id: install.args.id,
    challenge: 'a1',
    responses: [expect.any(String)],
  });
  await page.evaluate(() =>
    window.__keyInstall.emit({
      type: 'hostKey',
      challenge: 'c1',
      host: 'web.example',
      port: 2222,
      algorithm: 'ssh-ed25519',
      fingerprint: 'SHA256:host',
    }),
  );
  await dialog.getByRole('button', { name: '지문 확인 · 신뢰하고 연결' }).click();
  expect((await callsOf(page, 'trust_host'))[0].args).toEqual({
    id: install.args.id,
    accept: true,
    challenge: 'c1',
  });
  await page.evaluate(() =>
    window.__keyInstall.emit({
      type: 'state',
      status: 'installing',
      message: '공개키를 추가하고 있습니다.',
    }),
  );
  await expect(dialog.getByRole('status')).toHaveText('공개키를 추가하고 있습니다.');
  await expect(dialog.getByRole('alert', { name: '최초 호스트키 확인' })).toBeHidden();

  await page.evaluate(() =>
    window.__keyInstall.finish({
      outcome: 'added',
      warnings: ['sshDirWritable'],
      test: { kind: 'passed' },
    }),
  );
  const result = dialog.getByRole('status');
  await expect(result).toContainText('공개키를 추가했습니다');
  await expect(result).toContainText('chmod go-w ~ ~/.ssh');
  await expect(result).toContainText('시험 접속에 성공했습니다');
  // Keeping the session's login as it is stays the default.
  await expect(dialog.getByRole('button', { name: '닫기', exact: true })).toBeFocused();
  await expect(dialog).toContainText('지금 인증 방식은 비밀번호입니다');
  await dialog.getByRole('button', { name: '이 세션의 인증을 이 키로 바꾸기' }).click();
  await expect(result).toContainText('이 세션의 인증을 이 키로 바꿨습니다.');
  const [save] = await callsOf(page, 'save_session');
  expect(save.args).toMatchObject({
    profile: { id: 'web', auth: 'key', keyPath: '/Users/me/.ssh/id_new', certPath: '' },
    secretAction: 'forget',
    secret: null,
  });
  expect((await state(page)).refreshes).toBe(1);
  await expect(dialog.getByRole('button', { name: '이 세션의 인증을 이 키로 바꾸기' })).toHaveCount(
    0,
  );
});

test('a cancelled run goes back to the form with the reason', async ({ page }) => {
  const dialog = await openInstall(page, '?encrypted');
  await dialog.getByRole('combobox', { name: '세션', exact: true }).selectOption('web');
  const secret = dialog.getByLabel('개인키 Passphrase (시험 접속용, 선택)');
  await secret.fill('phrase');
  await dialog.getByRole('button', { name: '등록', exact: true }).click();
  const [install] = await callsOf(page, 'ssh_key_install');
  expect(install.args.passphrase).toBe('phrase');
  await dialog.getByRole('button', { name: '취소', exact: true }).click();
  expect((await callsOf(page, 'disconnect'))[0].args).toEqual({ id: install.args.id });
  await expect(dialog.getByRole('alert')).toHaveText('SSH 키 등록을 취소했습니다.');
  await expect(dialog.getByRole('button', { name: '등록', exact: true })).toBeEnabled();
  // The Passphrase is not left in the field.
  await expect(secret).toHaveValue('');
});

test('no switch is offered when the trial login did not happen', async ({ page }) => {
  const dialog = await openInstall(page);
  await dialog.getByRole('combobox', { name: '세션', exact: true }).selectOption('web');
  await dialog.getByRole('button', { name: '등록', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('서버에 연결하는 중…');
  await page.evaluate(() =>
    window.__keyInstall.finish({
      outcome: 'presentWithOptions',
      warnings: [],
      test: { kind: 'notTried' },
    }),
  );
  await expect(dialog.getByRole('status')).toContainText('제한 옵션과 함께 이미 등록돼');
  await expect(dialog.getByRole('button', { name: '이 세션의 인증을 이 키로 바꾸기' })).toHaveCount(
    0,
  );
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('a key made from the session form is not offered for registration', async ({ page }) => {
  const made = await makeKey(page, '?form');
  await expect(made.getByRole('button', { name: '공개키 복사', exact: true })).toBeVisible();
  await expect(made.getByRole('button', { name: '세션에 등록…', exact: true })).toHaveCount(0);
});
