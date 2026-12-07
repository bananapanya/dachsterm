import { expect, test, type Page } from '@playwright/test';

/** The shortcut list in reading order, under its headings, written for Windows. */
const rows: [title: string, keys: string, macOnly?: boolean][] = [
  ['통합 검색', 'Ctrl+Shift+P'],
  ['새 연결', 'Ctrl+Shift+N'],
  ['로컬 터미널 열기', 'Ctrl+Shift+L'],
  ['연결 검색', 'Ctrl+Shift+O'],
  ['에이전트 채팅', 'Ctrl+Shift+A'],
  ['새 API 요청', 'Ctrl+Alt+N'],
  ['터미널 검색', 'Ctrl+Shift+F'],
  ['같은 경로로 오른쪽에 분할', 'Ctrl+Shift+\\'],
  ['동시 입력 중지 / 입력 받을 창 선택', 'Ctrl+Shift+M'],
  ['다음 입력 대기 탭으로 이동', 'Ctrl+Shift+.'],
  ['터미널 복사 / 붙여넣기', 'Ctrl+Shift+C / V · Shift+Insert'],
  ['터미널 글꼴 크기', 'Ctrl + 스크롤'],
  ['터미널 이전 / 다음 프롬프트로 이동', 'Ctrl+Shift+↑ / ↓'],
  ['TUI 마우스 모드에서 선택 / 붙여넣기', 'Shift + 드래그 / 우클릭'],
  ['사이드바 접기 / 펼치기', 'Ctrl+Shift+B'],
  ['파일 보기', 'Ctrl+Shift+E'],
  ['전체 화면 켜기 / 끄기', 'F11'],
  ['선택 터미널 확대 / 분할 복원', 'Ctrl+Shift+Enter'],
  ['칸 사이 포커스 이동', 'Ctrl+Alt + 방향키'],
  ['탭 이동 (탭에 포커스)', '← / → · Home / End'],
  ['탭 메뉴 (탭에 포커스)', 'Shift+F10 · 메뉴 키 · 우클릭'],
  ['메뉴 / 대화상자 닫기', 'Esc'],
  ['탭 닫기 · 탭이 없으면 창 닫기', '⌘W', true],
  ['스니펫·기본 명령', 'Ctrl+Shift+S'],
  ['터널', 'Ctrl+Shift+U'],
  ['서버 관리', 'Ctrl+Shift+J'],
  ['변경 검토', 'Ctrl+Shift+G'],
  ['파일 저장 / 다른 이름으로 저장 (파일 탭)', 'Ctrl+S / Ctrl+Shift+S'],
  ['네트워크 도구 결과 행 메뉴 (행에 포커스)', 'Shift+F10 · 메뉴 키 · 우클릭'],
  ['설정', 'Ctrl+,'],
  ['키보드 단축키', 'Ctrl+Shift+/'],
];

/** The same text as a Mac shows it: Command for Ctrl, and symbols for Shift, Alt and Enter. */
const forMac = (text: string) =>
  text.replace(/Ctrl(\+[^ ]*)?/g, (whole, rest?: string) =>
    rest === undefined
      ? '⌘'
      : '⌘' +
        rest
          .slice(1)
          .split('+')
          .map((key) => ({ Shift: '⇧', Alt: '⌥', Enter: '↩' })[key] ?? key)
          .join(''),
  );

const onMac = (page: Page) => page.evaluate(() => /Macintosh|Mac OS X/.test(navigator.userAgent));

test('the shortcut list and the buttons show the same keys', async ({ page }) => {
  await page.goto('/');
  const mac = await onMac(page);
  const shown = (text: string) => (mac ? forMac(text) : text);
  await page.getByRole('button', { name: '키보드 단축키', exact: true }).click();
  const list = page.getByRole('dialog', { name: '키보드 단축키' });
  const expected = rows.filter(([, , macOnly]) => mac || !macOnly);
  await expect(list.getByRole('heading', { level: 3 })).toHaveText([
    '시작',
    '터미널',
    '보기와 배치',
    '도구',
    '설정',
  ]);
  await expect(list.locator('dt')).toHaveText(expected.map(([title]) => title));
  await expect(list.locator('dd')).toHaveText(expected.map(([, keys]) => shown(keys)));
  await page.keyboard.press('Escape');

  for (const [name, keys] of [
    ['사이드바', 'Ctrl+Shift+B'],
    ['명령', 'Ctrl+Shift+S'],
    ['터널', 'Ctrl+Shift+U'],
    ['키보드 단축키', 'Ctrl+Shift+/'],
    ['설정', 'Ctrl+,'],
    ['에이전트 채팅', 'Ctrl+Shift+A'],
  ])
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute(
      'title',
      `${name} · ${shown(keys)}`,
    );
  const sidebar = page.getByRole('button', { name: '사이드바', exact: true });
  if ((await sidebar.getAttribute('aria-expanded')) !== 'true') await sidebar.click();
  await expect(page.getByRole('tab', { name: '파일' })).toHaveAttribute(
    'title',
    `파일 · ${shown('Ctrl+Shift+E')}`,
  );
  await expect(page.getByRole('searchbox', { name: '세션 검색' })).toHaveAttribute(
    'placeholder',
    `연결 검색 · ${shown('Ctrl+Shift+O')}`,
  );
  await page.getByRole('button', { name: '연결 작업', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /^새 연결…/ })).toContainText(
    shown('Ctrl+Shift+N'),
  );
});

test('each app key still opens its panel', async ({ page }) => {
  await page.goto('/');
  const mod = (await onMac(page)) ? 'Meta' : 'Control';
  for (const [key, dialog] of [
    ['Shift+KeyN', '새 연결'],
    ['Shift+KeyL', '로컬 터미널 열기'],
    ['Shift+KeyS', '명령'],
    ['Shift+KeyU', 'SSH 터널'],
    ['Shift+Slash', '키보드 단축키'],
    ['Comma', '설정'],
    ['Shift+KeyP', '통합 검색'],
  ]) {
    await page.keyboard.press(`${mod}+${key}`);
    await expect(page.getByRole('dialog', { name: dialog, exact: true })).toBeVisible();
    // A dialog keeps the keys: a second shortcut under it opens nothing more.
    await page.keyboard.press(`${mod}+Shift+KeyL`);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.keyboard.press(`${mod}+Shift+KeyA`);
  await expect(page.getByRole('region', { name: '에이전트 채팅', exact: true })).toBeVisible();
  await page.keyboard.press(`${mod}+Shift+KeyA`);
  await expect(page.getByRole('region', { name: '에이전트 채팅', exact: true })).toBeHidden();
  const sidebar = page.getByRole('tabpanel', { name: '연결', exact: true });
  const toggle = page.getByRole('button', { name: '사이드바', exact: true });
  const open = (await toggle.getAttribute('aria-expanded')) === 'true';
  await page.keyboard.press(`${mod}+Shift+KeyB`);
  await expect(toggle).toHaveAttribute('aria-expanded', String(!open));
  await page.keyboard.press(`${mod}+Shift+KeyO`);
  await expect(sidebar).toBeVisible();
  await expect(page.getByRole('searchbox', { name: '세션 검색' })).toBeFocused();
  await page.keyboard.press(`${mod}+Shift+KeyE`);
  await expect(page.getByRole('tab', { name: '파일' })).toHaveAttribute('aria-selected', 'true');
});
