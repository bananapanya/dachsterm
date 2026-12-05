import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/local-agent';
import type { TabAgent } from '../../src/features/terminal/localTabAgents';

async function open(page: Page) {
  await page.goto('/tests/ui/fixtures/local-agent.html');
  await expect(page.locator('.xterm-rows')).toBeVisible();
  // The fixture's tab never connects. Mark it connected as the app's event would.
  await page.evaluate(() => {
    const session = window.__localAgent.session as unknown as {
      update: (s: object) => void;
      snapshot: () => object;
    };
    session.update({ ...session.snapshot(), status: 'connected', message: '연결됨' });
  });
}
/** One reading for the tab, as the backend's answer reaches it. */
const reading = (page: Page, status: TabAgent['status'], waitingFor: string | null = null) =>
  page.evaluate((found) => window.__localAgent.session.localAgent.take(found), {
    id: 'tab',
    program: 'claude',
    sessionId: '0b5c3f0e-1d2a-4c55-9f1e-6a7b8c9d0e1f',
    status,
    waitingFor,
  } satisfies TabAgent);

test('a guessed agent state shows on the badge, the outline and the tab name, marked as a guess (AW.2)', async ({
  page,
}) => {
  await open(page);
  const tab = page.locator('.session-tab');
  const badge = tab.locator('.program-status');
  const outline = page.locator('.pane-attention');

  await reading(page, 'idle');
  await expect(badge).toHaveCount(0);

  await reading(page, 'busy');
  await expect(badge).toHaveText('작업 중');
  await expect(badge).toHaveAttribute('title', '작업 중 · 에이전트 세션 파일로 추정');
  await expect(outline).toHaveCount(0);

  await reading(page, 'waiting', 'permission prompt');
  await expect(badge).toHaveText('입력 대기');
  await expect(badge).toHaveAttribute(
    'title',
    '입력 대기 · permission prompt · 에이전트 세션 파일로 추정',
  );
  await expect(outline).toHaveAttribute('data-state', 'blocked');
  await expect(tab).toHaveClass(/attention-blocked/);

  await reading(page, 'busy');
  await reading(page, 'idle');
  await expect(badge).toHaveText('완료');
  await expect(outline).toHaveAttribute('data-state', 'done');
  await expect(tab).toHaveClass(/attention-done/);
  expect(
    await page.evaluate(() => window.__localAgent.session.programStatus.agentSession()),
  ).toEqual({ program: 'claude', sessionId: '0b5c3f0e-1d2a-4c55-9f1e-6a7b8c9d0e1f' });

  // A program that answers the status query itself takes over from the guess.
  await page.evaluate(() =>
    window.__localAgent.session.programStatus.report('state=working:app=claude-code'),
  );
  await expect(badge).toHaveAttribute('title', '작업 중');
  await expect(outline).toHaveCount(0);
});
