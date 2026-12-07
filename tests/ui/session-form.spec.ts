import { test, expect, type Locator, type Page } from '@playwright/test';
import { openNewConnection } from './helpers';

async function openForm(page: Page) {
  await page.goto('/');
  await openNewConnection(page);
  return page.getByRole('dialog', { name: '새 연결' });
}

/** 한 칸짜리 항목이 혼자 남으면 행의 오른쪽이 비어 보인다. */
async function expectFullRows(grid: Locator) {
  const rows = await grid.evaluate((element) => {
    const widths = new Map<number, number>();
    for (const child of element.children) {
      const box = child.getBoundingClientRect();
      if (box.width === 0) continue;
      const top = Math.round(box.top);
      widths.set(top, (widths.get(top) ?? 0) + box.width);
    }
    const gap = parseFloat(getComputedStyle(element).columnGap);
    const total = element.getBoundingClientRect().width;
    return [...widths.values()].map((used) => total - used <= gap + 1);
  });
  expect(rows.length).toBeGreaterThan(0);
  expect(rows).not.toContain(false);
}

test('new connection shows the essentials and folds the rest', async ({ page }) => {
  const dialog = await openForm(page);
  for (const label of ['호스트', '포트', '사용자', '인증 방식', '비밀번호', '이름', '그룹'])
    await expect(dialog.getByLabel(label, { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('프로토콜')).toBeVisible();
  await expect(dialog.getByLabel('인증정보 보관', { exact: true })).toBeVisible();
  for (const label of [
    '접속 후 화면',
    '정렬 순서',
    '즐겨찾기',
    '접속 타임아웃 (초)',
    'KeepAlive (초)',
  ])
    await expect(dialog.getByLabel(label, { exact: true })).toBeHidden();
  await expect(dialog.getByLabel('터미널 인코딩')).toBeHidden();
  // 템플릿이 하나도 없으면 빈 선택 칸을 보여 주지 않는다.
  await expect(dialog.getByLabel('공통 설정 템플릿')).toHaveCount(0);

  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  await expect(dialog.getByLabel('KeepAlive (초)', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('경유 프로필 추가')).toBeVisible();
});

test('related sign-in and tab choices share rows when the dialog has room', async ({ page }) => {
  for (const width of [1280, 560, 360]) {
    await page.setViewportSize({ width, height: 720 });
    const dialog = await openForm(page);
    await dialog.locator('summary', { hasText: '고급 옵션' }).click();
    for (const [first, second] of [
      ['비밀번호', '인증정보 보관'],
      ['접속 후 화면', '더블클릭하면 열기'],
    ]) {
      const a = (await dialog.getByLabel(first, { exact: true }).boundingBox())!;
      const b = (await dialog.getByLabel(second, { exact: true }).boundingBox())!;
      if (width === 360) expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
      else {
        expect(Math.abs(b.y - a.y)).toBeLessThan(1);
        expect(b.x).toBeGreaterThan(a.x + a.width);
      }
    }
  }
});

test('connection settings leave room for the host and keep keyboard focus clear of Save', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 510 });
  const dialog = await openForm(page);
  const host = (await dialog.getByLabel('호스트', { exact: true }).boundingBox())!;
  const port = (await dialog.getByLabel('포트', { exact: true }).boundingBox())!;
  expect(host.width).toBeGreaterThan(port.width * 2);
  expect(host.y).toBe(port.y);
  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  await dialog.getByLabel('프록시 종류').selectOption('socks5');
  await dialog.getByLabel('호스트', { exact: true }).focus();
  const controls = dialog.locator('input, select, summary, button');
  const limit = await controls.count();
  const covered: string[] = [];
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    const focus = await dialog.evaluate((node) => {
      const el = document.activeElement as HTMLElement;
      if (!node.contains(el)) return null;
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return {
        name: el.getAttribute('aria-label') || el.closest('label')?.innerText || el.innerText,
        visible: el.contains(hit),
        submitter: el instanceof HTMLButtonElement && el.value === 'connect',
      };
    });
    expect(focus).not.toBeNull();
    if (!focus!.visible) covered.push(focus!.name);
    if (focus!.submitter) {
      expect(covered).toEqual([]);
      return;
    }
  }
  throw new Error('Tab did not reach the connection action');
});

test('session form leaves no half-empty rows in any mode', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  const dialog = await openForm(page);
  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  const basic = dialog.locator('form > .form-grid');
  const advanced = dialog.locator('.session-advanced > .form-grid');
  const auth = dialog.getByLabel('인증 방식', { exact: true });
  for (const mode of ['password', 'key', 'agent', 'interactive']) {
    await auth.selectOption(mode);
    await expectFullRows(basic);
    await expectFullRows(advanced);
  }
  await auth.selectOption('password');
  for (const protocol of ['ftps', 'ftp', 'ssh']) {
    await dialog.getByLabel('프로토콜').selectOption(protocol);
    await expectFullRows(basic);
    await expectFullRows(advanced);
  }
});

test('an address fills the fields it names, and a blank name becomes the address', async ({
  page,
}) => {
  const dialog = await openForm(page);
  const field = (label: string) => dialog.getByLabel(label, { exact: true });
  await expect(field('호스트')).toBeFocused();
  await field('호스트').pressSequentially('ssh -p 2222 deploy@10.0.0.5');
  await page.keyboard.press('Tab');
  await expect(field('호스트')).toHaveValue('10.0.0.5');
  await expect(field('포트')).toHaveValue('2222');
  await expect(field('사용자')).toHaveValue('deploy');
  await expect(field('이름')).toHaveAttribute('placeholder', '10.0.0.5');
  // Enter saves without leaving the field, so the address is read then too.
  await field('호스트').fill('root@10.0.0.9');
  await field('호스트').press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('데스크톱 앱');
  await expect(field('호스트')).toHaveValue('10.0.0.9');
  await expect(field('사용자')).toHaveValue('root');
  await expect(field('포트')).toHaveValue('2222');
});

test('secret retention is not offered when nothing is typed into the form', async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.getByLabel('인증 방식', { exact: true }).selectOption('agent');
  await expect(dialog.getByLabel('인증정보 보관', { exact: true })).toHaveCount(0);
});

test('an invalid value inside the folded section opens it instead of blocking silently', async ({
  page,
}) => {
  const dialog = await openForm(page);
  const summary = dialog.locator('summary', { hasText: '고급 옵션' });
  await summary.click();
  const keepalive = dialog.getByLabel('KeepAlive (초)', { exact: true });
  await keepalive.fill('1');
  await summary.click();
  await expect(keepalive).toBeHidden();
  await dialog.getByLabel('이름', { exact: true }).fill('테스트');
  await dialog.getByLabel('호스트', { exact: true }).fill('localhost');
  await dialog.getByLabel('사용자', { exact: true }).fill('test');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(keepalive).toBeVisible();
  await expect(keepalive).toBeFocused();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('key forwarding starts off, folded, and only for SSH', async ({ page }) => {
  const dialog = await openForm(page);
  const forward = dialog.getByLabel('SSH 키 전달 (agent forwarding)', { exact: true });
  await expect(forward).toBeHidden();
  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  await expect(forward).not.toBeChecked();
  await forward.check();
  await dialog.getByLabel('프로토콜').selectOption('ftps');
  await expect(forward).toHaveCount(0);
  await dialog.getByLabel('프로토콜').selectOption('ssh');
  await expect(forward).not.toBeChecked();
});

test('forwarded keys sit under key forwarding and leave no half-empty rows', async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  const keys = dialog.getByRole('group', { name: '전달할 키', exact: true });
  await expect(keys).toHaveCount(0);
  await dialog.getByLabel('SSH 키 전달 (agent forwarding)', { exact: true }).check();
  await expect(keys).toBeVisible();
  const login = keys.getByLabel('로그인 키 (위의 개인키 파일)', { exact: true });
  await expect(login).toHaveCount(0);
  await dialog.getByLabel('인증 방식').selectOption('key');
  await expect(login).toBeChecked();
  await expect(keys.getByLabel('이 PC의 SSH agent 키도 사용', { exact: true })).toBeChecked();
  const add = keys.getByRole('button', { name: '추가', exact: true });
  await expect(add).toBeDisabled();
  const path = keys.getByLabel('추가할 키 파일 경로', { exact: true });
  await path.fill('C:\\keys\\id_git');
  // Enter adds here and never submits the session form. Without the desktop app it cannot read.
  await path.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(keys.getByRole('alert')).toContainText('데스크톱 앱');
  await expect(keys.getByRole('list', { name: '추가 키' }).getByRole('listitem')).toHaveCount(0);
  await expectFullRows(dialog.locator('.session-advanced .form-grid').first());
});

test('a proxy asks for its address, and its password only for a named account', async ({
  page,
}) => {
  const dialog = await openForm(page);
  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  const kind = dialog.getByLabel('프록시 종류');
  await expect(kind).toHaveValue('');
  await expect(dialog.getByLabel('프록시 호스트')).toHaveCount(0);
  await kind.selectOption('socks5');
  await expect(dialog.getByLabel('프록시 포트')).toHaveValue('1080');
  await kind.selectOption('http');
  await expect(dialog.getByLabel('프록시 포트')).toHaveValue('3128');
  await expect(dialog.getByLabel('프록시 암호', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('프록시 사용자 (선택)').fill('alice');
  const keep = dialog.getByLabel('프록시 암호 보관');
  await expect(keep).toHaveValue('keep');
  await dialog.getByLabel('프록시 암호', { exact: true }).fill('pw');
  await expect(keep).toHaveValue('replace');
  await expectFullRows(dialog.locator('.session-advanced fieldset .form-grid'));
  await kind.selectOption('command');
  await expect(dialog.getByLabel('프록시 호스트')).toHaveCount(0);
  await dialog.getByLabel('프록시 명령').fill('ssh -W %h:%p jump');
  await expect(dialog.getByLabel('프록시 명령')).toHaveValue('ssh -W %h:%p jump');
  await kind.selectOption('http');
  // FTP cannot use a proxy, and coming back to SSH does not bring it back silently.
  await dialog.getByLabel('프로토콜').selectOption('ftp');
  await expect(kind).toHaveCount(0);
  await dialog.getByLabel('프로토콜').selectOption('ssh');
  await expect(dialog.getByLabel('프록시 종류')).toHaveValue('');
});

test('a key login offers a certificate and an agent login offers Pageant', async ({ page }) => {
  const dialog = await openForm(page);
  const auth = dialog.getByLabel('인증 방식', { exact: true });
  await expect(dialog.getByLabel('인증서 파일 경로 (선택)')).toHaveCount(0);
  await auth.selectOption('key');
  await expect(dialog.getByLabel('인증서 파일 경로 (선택)')).toBeVisible();
  await expect(dialog.getByLabel('인증 에이전트')).toHaveCount(0);
  await auth.selectOption('agent');
  const source = dialog.getByLabel('인증 에이전트');
  await expect(source).toHaveValue('system');
  await source.selectOption('pageant');
  await expect(source).toHaveValue('pageant');
  await auth.selectOption('interactive');
  await expect(dialog.getByLabel('인증 에이전트')).toHaveCount(0);
});

test('an SSH session may be saved without a user, an FTP session may not', async ({ page }) => {
  const dialog = await openForm(page);
  const user = dialog.getByLabel('사용자', { exact: true });
  await expect(user).not.toHaveAttribute('required');
  await expect(user).toHaveAttribute('placeholder', '비우면 연결할 때 묻습니다');
  await dialog.getByLabel('프로토콜').selectOption('ftp');
  await expect(user).toHaveAttribute('required');
  await expect(user).toHaveAttribute('placeholder', '');
});

test('Telnet warns that it is not encrypted and asks for no password', async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.getByLabel('프로토콜').selectOption('telnet');
  await expect(dialog.getByRole('note')).toContainText('암호화하지 않고');
  await expect(dialog.getByLabel('포트', { exact: true })).toHaveValue('23');
  await expect(dialog.getByLabel('인증 방식')).toHaveCount(0);
  await expect(dialog.getByLabel('비밀번호', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('사용자', { exact: true })).not.toHaveAttribute('required');
  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  await expect(dialog.getByLabel('터미널 인코딩')).toBeVisible();
  await expect(dialog.getByLabel('경유 프로필 추가')).toHaveCount(0);
  await expectFullRows(dialog.locator('.form-grid').first());
});

test('a serial console asks for a device and line settings, not a host or a login', async ({
  page,
}) => {
  const dialog = await openForm(page);
  await dialog.getByLabel('프로토콜').selectOption('serial');
  for (const label of ['호스트', '포트', '사용자', '인증 방식'])
    await expect(dialog.getByLabel(label, { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('장치')).toHaveValue('');
  await expect(dialog.getByLabel('통신 속도')).toHaveValue('115200');
  await expect(dialog.getByLabel('데이터 비트')).toHaveValue('8');
  await expect(dialog.getByLabel('패리티')).toHaveValue('none');
  await expect(dialog.getByLabel('정지 비트')).toHaveValue('1');
  await expect(dialog.getByLabel('흐름 제어')).toHaveValue('none');
  await expectFullRows(dialog.locator('.form-grid').first());
  await dialog.getByLabel('프로토콜').selectOption('ssh');
  await expect(dialog.getByLabel('포트', { exact: true })).toHaveValue('22');
});

test('X11 forwarding starts off and asks for a display only when on', async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.locator('summary', { hasText: '고급 옵션' }).click();
  const x11 = dialog.getByLabel('X11 포워딩 (외부 X 서버 필요)');
  await expect(x11).not.toBeChecked();
  await expect(dialog.getByLabel('X 디스플레이 (선택)')).toHaveCount(0);
  await x11.check();
  await dialog.getByLabel('X 디스플레이 (선택)').fill('localhost:10.0');
  await dialog.getByLabel('프로토콜').selectOption('ftp');
  await expect(dialog.getByLabel('X11 포워딩 (외부 X 서버 필요)')).toHaveCount(0);
  await dialog.getByLabel('프로토콜').selectOption('ssh');
  await expect(dialog.getByLabel('X11 포워딩 (외부 X 서버 필요)')).not.toBeChecked();
});

test('Escape closes the suggestions of a field before the dialog around it', async ({ page }) => {
  const dialog = await openForm(page);
  await dialog.getByLabel('프로토콜').selectOption('serial');
  const speed = dialog.getByRole('combobox', { name: '통신 속도' });
  await speed.click();
  const options = page.getByRole('option', { name: '115200' });
  await expect(options).toBeVisible();
  await speed.press('Escape');
  await expect(options).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await speed.click();
  await options.click();
  await expect(speed).toHaveValue('115200');
  await expect(dialog).toBeVisible();
});
