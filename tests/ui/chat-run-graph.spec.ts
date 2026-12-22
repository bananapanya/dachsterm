import { expect, test, type Page } from '@playwright/test';
import type { ChatEvent } from '../../src/features/chat/chatState';
import type {} from './fixtures/chat';

const emit = (page: Page, events: ChatEvent[]) =>
  page.evaluate((list) => window.__chatEmit(list), events);

const capabilities: ChatEvent = {
  kind: 'capabilities',
  models: [],
  commands: [],
  agents: [{ value: 'Explore', label: 'Explore', detail: '', hint: '', levels: [] }],
  permissionMode: 'default',
  account: { plan: '', email: '' },
};

const started = (id: string, role: string, task: string, parent: string | null): ChatEvent => ({
  kind: 'agentStarted',
  id,
  call: `call-${id}`,
  role,
  task,
  parent,
});

test('the run graph draws subagents side by side and one inside another, with their steps', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/chat.html');
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  await emit(page, [
    { kind: 'started', session: 's', model: 'claude-opus-5-5', cwd: '' },
    capabilities,
    started('a', 'Explore', '결제 모듈 탐색', null),
    started('b', 'Plan', '테스트 계획', null),
    { kind: 'agentStep', agent: 'a', id: 'a1', name: 'Bash', summary: 'rg payment' },
    { kind: 'agentStepDone', agent: 'a', id: 'a1', ok: true },
    { kind: 'agentStep', agent: 'a', id: 'a2', name: 'Agent', summary: '환불 경로' },
    started('c', 'Explore', '환불 경로', 'a'),
    { kind: 'agentStep', agent: 'c', id: 'c1', name: 'Read', summary: 'refund.ts' },
    { kind: 'agentFinished', id: 'c', ok: true, summary: '찾음' },
  ]);

  await page.getByRole('button', { name: '에이전트 2개 실행 중' }).click();
  const graph = page.getByRole('list', { name: '실행 그래프' });
  // The conversation, three branches and the one that rejoined.
  await expect(graph.getByRole('listitem')).toHaveCount(5);
  await expect(graph.getByRole('button')).toHaveText([
    /Explore 결제 모듈 탐색/,
    /Plan 테스트 계획/,
    /Explore 환불 경로/,
    /Explore 완료/,
  ]);
  // Side by side: a and b take lanes of their own; c branches off a's lane, further right.
  const lanes = await graph.locator('svg.run-lanes').first().getAttribute('width');
  expect(Number(lanes)).toBe(4 * 14);
  const nodeX = (row: number) =>
    graph.locator('li').nth(row).locator('circle').getAttribute('cx').then(Number);
  expect(await nodeX(2)).toBeGreaterThan(await nodeX(1));
  expect(await nodeX(3)).toBeGreaterThan(await nodeX(2));

  // The latest running one's steps show first; choosing a row shows that one's.
  const steps = page.getByRole('region', { name: /의 단계/ });
  await expect(steps).toContainText('Plan의 단계');
  await expect(steps).toContainText('아직 단계가 없습니다.');
  await graph.getByRole('button', { name: /결제 모듈 탐색/ }).click();
  await expect(steps).toContainText('rg payment');
  await expect(steps).toContainText('환불 경로');
  await graph.getByRole('button', { name: /Explore 완료/ }).click();
  await expect(steps).toContainText('refund.ts');
  // Both of its rows are marked as chosen, and no other.
  await expect(graph.locator('button[aria-pressed="true"]')).toHaveText([
    /Explore 환불 경로/,
    /Explore 완료/,
  ]);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: 'test-results/chat-run-graph.png' });
});

test('without subagents the panel says which agents there are instead of a graph', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/chat.html');
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  await emit(page, [
    { kind: 'started', session: 's', model: 'claude-opus-5-5', cwd: '' },
    capabilities,
  ]);
  await page.getByRole('button', { name: '에이전트 0' }).click();
  await expect(page.getByRole('dialog', { name: '서브에이전트' })).toContainText(
    '아직 서브에이전트가 없습니다.',
  );
  await expect(page.getByRole('list', { name: '실행 그래프' })).toHaveCount(0);
});
