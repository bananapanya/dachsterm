import { expect, test } from '@playwright/test';
import type { AgentSignRequest } from '../../src/lib/signRequests';
import type {} from './fixtures/chat';

const sign: AgentSignRequest = {
  type: 'agentSign',
  request: 's1',
  session: 'web01',
  key: 'me@pc',
  fingerprint: 'SHA256:abc',
  loginUser: 'git',
  namespace: null,
  hostKey: null,
  source: 'system',
  local: false,
  passphrase: false,
  seconds: 60,
};

test("a chat's own login asks for a key signature on the chat and answers on its connection", async ({
  page,
}) => {
  // No terminal to share: the chat logs in on its own, which forwards the agent (AC.11).
  await page.goto('/tests/ui/fixtures/chat.html?ssh&own');
  await page.evaluate(() => window.__linkEmit('connected', '연결됨'));
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  const login = await page.evaluate(() =>
    window.__chat.calls.find((c) => c.command === 'chat_open'),
  );

  await page.evaluate((event) => window.__linkSend(event), sign);
  const card = page.getByRole('alertdialog', { name: '키 서명 요청' });
  await expect(card).toContainText('SHA256:abc');
  // The login stays connected behind the card.
  await expect(page.getByRole('button', { name: '다시 연결' })).toHaveCount(0);
  await card.getByRole('button', { name: '이번만 허용' }).click();
  await expect(card).toHaveCount(0);
  const reply = await page.evaluate(() => window.__chat.calls.at(-1));
  expect(reply).toEqual({
    command: 'agent_sign_reply',
    args: { id: login?.args.id, request: 's1', decision: 'once' },
  });

  await page.evaluate(() =>
    window.__linkSend({ type: 'agentNotice', message: '서버가 agent 전달을 거부했습니다.' }),
  );
  await expect(page.getByText('서버가 agent 전달을 거부했습니다.')).toBeVisible();
});
