// W.2: SSH sessions saved without a user name, in the real app against the connect fixture
// (`npm run connect:fixture -- up`). Each connection must ask for the user on the login card, in
// the clear, before it connects a hop (a ProxyCommand's `%r` needs it), use it for that connection
// only, and leave the saved session without one. Run by test-connect-native.mjs.
// The fixture's throwaway secrets are typed into the app's own prompts and never printed.
import { expect } from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Answers what one connection asks, in the order it asks, until it is connected. Returns the steps
 * seen: `dialog` (the app's password window), `user` and `jump-user` (the user name card of the
 * session and of a jump host), `secret` (a hidden card), `trust <host:port>` and `connected`.
 */
async function signIn({ page, pane, name, password, passphrase = '', wait }) {
  const seen = [];
  const dialog = page.getByRole('dialog', { name: `${name} 인증` });
  const card = page.getByRole('form', { name: '서버 추가 인증' });
  const trust = page.getByRole('alert', { name: '최초 호스트키 확인' });
  const state = pane().locator('.connection-message');
  const deadline = Date.now() + wait;
  while (Date.now() < deadline) {
    if (await dialog.isVisible()) {
      seen.push('dialog');
      await dialog.locator('input[type="password"]').fill(password);
      await dialog.getByRole('button', { name: '연결', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      continue;
    }
    if (await card.isVisible()) {
      const text = await card.innerText();
      const input = card.locator('input').first();
      if ((await input.getAttribute('type')) === 'text') {
        assert.ok(text.includes('사용자명'), 'the clear card asks for the user name');
        seen.push(text.includes('경유지 로그인') ? 'jump-user' : 'user');
        await input.fill('probe');
      } else {
        // The card's own prompt text (an input's value is not in innerText).
        console.log(`W.2 ${name}: hidden card: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
        seen.push('secret');
        await input.fill(passphrase);
      }
      await card.getByRole('button', { name: '인증 응답', exact: true }).click();
      // The next card of the same connection may replace this one at once. While the answer is
      // checked the same card says so ("응답 확인 중"); that is not a new question.
      const prompt = (t) => t.replace('응답 확인 중', '인증 응답');
      await expect
        .poll(
          async () => {
            const now = (await card.isVisible()) ? await card.innerText() : '';
            return now.includes('응답 확인 중') ? text : prompt(now);
          },
          { timeout: 30_000 },
        )
        .not.toBe(prompt(text));
      continue;
    }
    if (await trust.isVisible()) {
      const endpoint = (await trust.innerText()).match(/(\S+:\d+) ·/)?.[1] ?? '?';
      seen.push(`trust ${endpoint}`);
      await trust.getByRole('button', { name: '지문 확인 · 신뢰하고 연결', exact: true }).click();
      await expect(trust).toHaveCount(0, { timeout: 15_000 });
      continue;
    }
    const message = (await state.count()) ? await state.first().innerText() : '';
    if (message.includes('연결됨')) {
      seen.push('connected');
      return seen;
    }
    if (await pane().locator('.ended-card').count()) {
      // Step names only: the answers typed are never printed.
      console.error(`W.2 ${name}: the connection ended after ${seen.join(', ') || 'nothing'}`);
      throw new Error(`${name}: the connection ended`);
    }
    await sleep(200);
  }
  console.error(`W.2 ${name}: not connected after ${seen.join(', ') || 'nothing'}`);
  throw new Error(`${name}: not connected`);
}

export async function verifyAskUsername({
  page,
  pane,
  invoke,
  base,
  secrets,
  secret,
  sshClient,
  open,
  type,
  seen,
  close,
  setStage,
  wait,
}) {
  const jump = { ...base, host: '127.0.0.1', port: 42222, username: '', protocol: 'ssh' };
  const target = { ...base, host: 'target', port: 22, username: '', protocol: 'ssh' };
  const sessions = {
    password: { ...jump, name: 'W2 암호', auth: 'password' },
    key: { ...jump, name: 'W2 키', auth: 'key', keyPath: path.join(secrets, 'plain') },
    jumped: { ...target, name: 'W2 경유지', auth: 'password' },
    command: {
      ...target,
      name: 'W2 명령 프록시',
      auth: 'password',
      proxy: {
        kind: 'command',
        // `%r` is the user asked for on the card: the jump host accepts only `probe`.
        command: `"${sshClient}" -i "${path.join(secrets, 'plain')}" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile="${path.join(secrets, 'proxy_known_hosts')}" -o LogLevel=ERROR -p 42222 -W %h:%p %r@127.0.0.1`,
      },
    },
  };
  setStage('W.2 save sessions without a user');
  for (const key of ['password', 'key'])
    await invoke('save_session', { profile: sessions[key], secretAction: 'keep', secret: null });
  const saved = async () => (await invoke('sessions')).profiles;
  const keyId = (await saved()).find((p) => p.name === sessions.key.name).id;
  sessions.jumped.jumpIds = [keyId];
  for (const key of ['jumped', 'command'])
    await invoke('save_session', { profile: sessions[key], secretAction: 'keep', secret: null });
  await page.reload();
  await expect(page.getByRole('heading', { name: '서버 작업의 편안한 시작' })).toBeVisible();

  const user = secret('user.password');
  const connectAs = async (key, expected, host) => {
    const { name } = sessions[key];
    await open(name);
    setStage(`W.2 ${name}: sign in`);
    // The password window asks a key session for its Passphrase; the fixture's key has none.
    const password = sessions[key].auth === 'key' ? '' : user;
    const steps = await signIn({ page, pane, name, password, wait });
    if (steps.join() !== expected.join())
      console.error(`W.2 ${name}: asked ${steps.join(', ')}; expected ${expected.join(', ')}`);
    assert.deepEqual(steps, expected);
    setStage(`W.2 ${name}: logged in as the user typed`);
    await type(`printf 'W2_%s_%s_END\\n' "$(id -un)" "$(hostname)"`);
    await seen(`W2_probe_${host}_END`);
    assert(!(await pane().locator('.xterm-rows').innerText()).includes(user));
    setStage(`W.2 ${name}: the user is not saved`);
    const profile = (await saved()).find((p) => p.name === name);
    assert.equal(profile.username, '');
    await close(name);
    console.log(`PASS W.2 ${name}: ${steps.join(' → ')}; the session still has no user`);
  };
  // The password window comes first (before the route starts); the user card comes before the
  // connection that needs it, so before that server's host key.
  await connectAs('password', ['dialog', 'user', 'trust 127.0.0.1:42222', 'connected'], 'jump');
  await connectAs('key', ['dialog', 'user', 'connected'], 'jump');
  // target:22 was trusted by the CG.1 check before this one, so only the user is asked there.
  await connectAs('jumped', ['dialog', 'jump-user', 'secret', 'user', 'connected'], 'target');
  await connectAs('command', ['dialog', 'user', 'connected'], 'target');
}
