// AC.13 in the real app with the real, logged-in `claude`: the folder's branch is switched and
// made from the chat, a file is named with `@`, the conversation goes back to before a message
// and moves to another folder, and a plan is shown on its card, where a refusal carries words the
// agent reads. The output style is changed, and a message waits for the running turn to end
// (AC.14). Each step spends one or two small turns. Run by
// `test-local-native.mjs --chat-surface-only`.
import { expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chooseTabMenu } from './native-workspace.mjs';
import { openChat, replied, send, settled } from './verify-chat-native.mjs';

const TURN = 240_000;
const word = (fruit) => `Reply with exactly one word: ${fruit}. Do not run any tools.`;
const FRUITS =
  'List every fruit word you have replied with so far in this conversation, separated by commas and nothing else. Do not run any tools.';
const INSTEAD =
  'Stop planning and make no file. Reply with the opposite of the word hot and nothing else.';
const PLAN =
  'Plan how to add a file named plan.txt containing ok. Keep the plan to two short steps and present it for approval. Do not ask me anything.';

/** What the conversation says from entry `from` on, in lower case. */
const since = async (pane, from) =>
  (await pane.getByRole('list', { name: '대화' }).locator(':scope > li').allInnerTexts())
    .slice(from)
    .join('\n')
    .toLowerCase();

export async function checkChatSurface(app) {
  try {
    return await surface(app);
  } catch (e) {
    // What the chat last said tells why a step did not come: an agent that ended, a refusal.
    const said = await since(app.page.locator('.chat-pane').last(), -4).catch(() => '');
    console.error(`The conversation ended with:\n${said}`);
    throw e;
  }
}

async function surface({ page, directory }) {
  const folder = await mkdtemp(path.join(directory, 'surface-'));
  const other = await mkdtemp(path.join(directory, 'moved-'));
  // A repository of its own: no hooks, no signing, and an author only for these commits.
  const git = (...args) =>
    execFileSync(
      'git',
      ['-C', folder, '-c', 'user.name=check', '-c', 'user.email=check@example.invalid', ...args],
      { encoding: 'utf8' },
    ).trim();
  git('init', '-q', '-b', 'main');
  await mkdir(path.join(folder, 'src'));
  await writeFile(path.join(folder, 'src', 'hello.txt'), 'one\n');
  git('add', '.');
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'first');
  git('branch', 'spare');
  await writeFile(path.join(folder, 'src', 'hello.txt'), 'two\n');
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '-am', 'second');

  const pane = await openChat(page, 'claude', folder);
  const prompt = pane.getByRole('textbox', { name: '프롬프트' });
  const conversation = pane.getByRole('list', { name: '대화' });

  // The branch: made from a new name, refused while a change is in the way, then switched.
  await pane.getByRole('button', { name: '브랜치: main' }).click({ timeout: 60_000 });
  const branches = pane.getByRole('dialog', { name: '브랜치' });
  await expect(branches.getByRole('option', { name: /^spare/ })).toBeVisible();
  const find = branches.getByRole('combobox');
  await find.fill('feat/chat');
  await find.press('Enter');
  const made = pane.getByRole('button', { name: '브랜치: feat/chat' });
  await expect(made).toBeVisible({ timeout: 30_000 });
  expect(git('branch', '--show-current')).toBe('feat/chat');
  await writeFile(path.join(folder, 'src', 'hello.txt'), 'not committed\n');
  await made.click();
  await branches.getByRole('option', { name: /^spare/ }).click();
  await expect(branches.getByRole('alert')).toContainText('커밋하지 않은 변경', {
    timeout: 30_000,
  });
  expect(git('branch', '--show-current')).toBe('feat/chat');
  git('checkout', '-q', '--', '.');
  await branches.getByRole('option', { name: /^spare/ }).click();
  await expect(pane.getByRole('button', { name: '브랜치: spare' })).toBeVisible({
    timeout: 30_000,
  });
  expect(git('branch', '--show-current')).toBe('spare');
  console.log('PASS claude chat: a branch is made, refused over a change in the way, and switched');

  // A file of the folder is named with `@`.
  await prompt.fill('@hel');
  await expect(pane.getByRole('listbox', { name: '파일' }).getByRole('option')).toHaveText(
    ['hello.txtsrc/'],
    { timeout: 30_000 },
  );
  await prompt.press('Enter');
  await expect(prompt).toHaveValue('@src/hello.txt ');
  await prompt.fill('');
  console.log('PASS claude chat: a file of the folder is found and named with @');

  // The output style is the agent's own setting: it still names it once it has run a turn.
  const settings = pane.getByRole('button', { name: '대화 설정' });
  await settings.click();
  await pane
    .getByRole('group', { name: '응답 스타일' })
    .getByRole('button', { name: 'Explanatory', exact: true })
    .click();
  await page.keyboard.press('Escape');
  let from = await send(pane, word('mango'));
  // Sent to wait while that turn runs, and handed over by itself when it ends.
  await prompt.fill(word('grape'));
  await prompt.press('ControlOrMeta+Enter');
  const waiting = pane.getByRole('region', { name: '대기 중인 메시지' });
  await expect(waiting.getByRole('listitem')).toHaveCount(1);
  await replied(pane, 'mango', from + 1);
  await expect(waiting).toHaveCount(0, { timeout: TURN });
  const queued = conversation.locator('.chat-you', { hasText: 'grape' });
  await expect(queued).toBeVisible();
  await expect
    .poll(async () => (await since(pane, from)).split('grape').length, { timeout: TURN })
    .toBeGreaterThan(2);
  await settled(pane);
  await expect(settings).toContainText('Explanatory');
  await expect(conversation.getByRole('alert')).toHaveCount(0);
  console.log('PASS claude chat: the output style changes, and a message waits for its turn');

  // Going back to before a message: the agent forgets it and what followed.
  from = await send(pane, word('plum'));
  await replied(pane, 'plum', from);
  await settled(pane);
  from = await send(pane, word('kiwi'));
  await replied(pane, 'kiwi', from);
  await settled(pane);
  const second = conversation.locator('.chat-you', { hasText: 'kiwi' });
  await second.hover();
  await second.getByRole('button', { name: '이 메시지 전으로 되돌리기' }).click();
  await second.getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect(prompt).toHaveValue(word('kiwi'));
  await expect(conversation).not.toContainText('kiwi');
  await prompt.fill('');
  from = await send(pane, FRUITS);
  await replied(pane, 'plum', from);
  await settled(pane);
  expect(await since(pane, from + 1)).not.toContain('kiwi');
  console.log('PASS claude chat: back before a message, the agent remembers only what came before');

  // Another folder: the same conversation goes on there. An older claude (2.1.16) finds a
  // conversation only in the folder it began in; the chat then goes back and continues there.
  await pane.getByRole('button', { name: /^작업 폴더:/ }).click();
  const folders = pane.getByRole('dialog', { name: '작업 폴더' });
  await folders.getByRole('textbox', { name: '다른 폴더 경로' }).fill(other);
  await folders.getByRole('textbox', { name: '다른 폴더 경로' }).press('Enter');
  await expect(conversation).toContainText('대화는 이어집니다', { timeout: 30_000 });
  await expect(prompt).toBeEnabled({ timeout: 60_000 });
  from = await send(pane, FRUITS);
  const back = conversation.getByText('대화를 이어 가지 못해');
  let went = '';
  await expect
    .poll(
      async () => {
        if (await back.isVisible()) went = 'back';
        else if ((await since(pane, from + 1)).includes('plum')) went = 'on';
        return went;
      },
      { timeout: TURN },
    )
    .not.toBe('');
  const chip = pane.getByRole('button', { name: /^작업 폴더:/ });
  if (went === 'back') {
    await expect(prompt).toHaveValue(FRUITS);
    await expect(chip).toHaveAttribute('aria-label', new RegExp(`${path.basename(folder)}$`));
    await prompt.fill('');
    from = await send(pane, FRUITS);
    await replied(pane, 'plum', from);
    await settled(pane);
    console.log(
      'PASS claude chat: this claude cannot continue in another folder; the chat went back and continues',
    );
  } else {
    await replied(pane, 'plum', from);
    await settled(pane);
    // The agent names the folder it now works in, and a folder that is no repository has no branch.
    await expect(chip).toHaveAttribute('aria-label', new RegExp(`${path.basename(other)}$`));
    await expect(pane.getByRole('button', { name: /^브랜치:/ })).toHaveCount(0);
    console.log('PASS claude chat: moved to another folder, the conversation continues there');
  }

  // A plan is read on its card before the agent may carry it out, and a refusal carries words
  // the agent reads. The plan's card is asked for whatever the person's own rules allow.
  await pane.getByRole('button', { name: /^권한 모드/ }).click();
  await pane
    .getByRole('dialog', { name: '권한 모드' })
    .getByRole('button', { name: /^계획/ })
    .click();
  await expect(pane.getByRole('button', { name: '권한 모드 계획' })).toBeVisible({
    timeout: 30_000,
  });
  from = await send(pane, PLAN);
  const card = pane.getByRole('group', { name: /승인 요청/ });
  await expect(card).toContainText('이 계획대로 진행할까요?', { timeout: TURN });
  await expect(card.locator('.chat-plan')).toContainText(/plan\.txt/i);
  await card.getByRole('textbox', { name: '계획에서 바꿀 점 (선택)' }).fill(INSTEAD);
  await card.getByRole('button', { name: '거부하고 전달' }).click();
  // The word is in the agent's answer only: the card keeps the note, which does not have it.
  await replied(pane, 'cold', from + 1);
  await settled(pane);
  for (const where of [folder, other]) expect(existsSync(path.join(where, 'plan.txt'))).toBe(false);
  console.log(
    'PASS claude chat: a plan is shown on its card, and the words of a refusal reach the agent',
  );
  await chooseTabMenu(page, '탭 닫기');
}
