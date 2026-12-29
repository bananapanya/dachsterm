import { expect, test, type Page } from '@playwright/test';
import type { ChatEvent } from '../../src/features/chat/chatState';
import type {} from './fixtures/chat';

// AC.13: the files, branches and folder a chat works with, and what its steps unfold to.

const emit = (page: Page, events: ChatEvent[]) =>
  page.evaluate((list) => window.__chatEmit(list), events);
const calls = (page: Page, command: string) =>
  page.evaluate((name) => window.__chat.calls.filter((c) => c.command === name), command);
const choice = (value: string, detail = '') => ({
  value,
  label: value,
  detail,
  hint: '',
  levels: [],
});

async function open(page: Page, query = '') {
  await page.goto(`/tests/ui/fixtures/chat.html${query}`);
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  await emit(page, [
    { kind: 'started', session: 's', model: 'claude-opus-5-5', cwd: '/Users/me/work/app' },
  ]);
}

test('a file is named with @ and a command found by part of its name', async ({ page }) => {
  await open(page);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  await prompt.fill('fix @ma');
  const files = page.getByRole('listbox', { name: '파일' });
  await expect(files.getByRole('option')).toHaveText(['main.tssrc/']);
  await prompt.press('Enter');
  await expect(prompt).toHaveValue('fix @src/main.ts ');
  await expect(files).toHaveCount(0);
  // Nothing was sent: Enter chose the file.
  expect(await calls(page, 'chat_send')).toHaveLength(0);

  // The list names its chosen row to the prompt, which keeps the focus.
  await prompt.fill('fix @src/main.ts @R');
  await expect(prompt).toHaveAttribute(
    'aria-activedescendant',
    (await files.getByRole('option', { selected: true }).getAttribute('id'))!,
  );
  // The whole name the caret stands in is replaced, not only what is before it.
  await prompt.fill('see @src/main and more');
  for (let i = 0; i < ' and more'.length + 'ain'.length; i++) await prompt.press('ArrowLeft');
  await prompt.press('Enter');
  await expect(prompt).toHaveValue('see @src/main.ts and more');
  await prompt.fill('fix @src/main.ts ');

  // The button begins a name where the caret is, and a path with a space is quoted.
  await page.getByRole('button', { name: '파일 지정' }).click();
  await expect(prompt).toHaveValue('fix @src/main.ts @');
  await expect(files.getByRole('option')).toHaveCount(4);
  await prompt.pressSequentially('note');
  await prompt.press('Tab');
  await expect(prompt).toHaveValue('fix @src/main.ts @"docs/my notes.md" ');
  // The list was asked for once.
  expect(await calls(page, 'chat_files')).toHaveLength(1);

  await emit(page, [
    {
      kind: 'capabilities',
      models: [],
      commands: [
        ...Array.from({ length: 12 }, (_, i) => choice(`skill-${i}`)),
        choice('review'),
        choice('code-review'),
        choice('compact', 'Shrink the context'),
      ],
      agents: [],
      permissionMode: 'default',
      account: { plan: 'Claude Max', email: '' },
    },
  ]);
  // A command is the whole message, so its button does not begin one over words already typed.
  const command = page.getByRole('button', { name: '명령', exact: true });
  await expect(command).toBeDisabled();
  await prompt.fill('');
  await expect(command).toBeEnabled();
  await prompt.fill('/');
  const commands = page.getByRole('listbox', { name: '명령' });
  // The chat's own commands come first, then every one of the agent's; the list scrolls to the
  // one chosen.
  await expect(commands.getByRole('option', { name: /skill-/ })).toHaveCount(12);
  await expect(commands.getByRole('option').first()).toContainText('/new');
  await prompt.press('ArrowUp');
  await expect(commands.getByRole('option', { name: '/compact' })).toBeInViewport();
  await prompt.fill('/re');
  await expect(commands.getByRole('option')).toHaveText(['/review', '/code-review']);
  // The chat has no context to show yet, so only the agent's command answers.
  await prompt.fill('/context');
  await expect(commands.getByRole('option')).toHaveText(['/compactShrink the context']);
});

test('the branch is switched, made and refused from its chip', async ({ page }) => {
  await open(page);
  const chip = page.getByRole('button', { name: '브랜치: dev' });
  await expect(chip).toHaveText('dev');
  await chip.click();
  const panel = page.getByRole('dialog', { name: '브랜치' });
  const find = panel.getByRole('combobox', { name: '브랜치 찾기 또는 새 이름' });
  await expect(find).toBeFocused();
  await expect(panel.getByRole('option')).toHaveText([
    'dev현재',
    'fix다른 워크트리에서 사용 중',
    'main',
    'origin/feat/x원격에서 가져오기',
  ]);
  await expect(panel.getByRole('option', { name: /^fix/ })).toBeDisabled();

  // A refusal is said where it was asked, and nothing changes.
  await page.evaluate(() => (window.__checkoutProblem = '커밋하지 않은 변경이 있습니다.'));
  await panel.getByRole('option', { name: 'main' }).click();
  await expect(panel.getByRole('alert')).toHaveText('커밋하지 않은 변경이 있습니다.');
  await expect(chip).toBeVisible();

  await page.evaluate(() => (window.__checkoutProblem = ''));
  await panel.getByRole('option', { name: 'main' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('button', { name: '브랜치: main' })).toBeVisible();

  // A name that is free offers to make the branch; one only a remote has is taken from it.
  await page.getByRole('button', { name: '브랜치: main' }).click();
  await find.fill('feat/new');
  await expect(panel.getByRole('option')).toHaveText(['feat/new새 브랜치 만들기']);
  await find.press('Enter');
  await expect(page.getByRole('button', { name: '브랜치: feat/new' })).toBeVisible();
  await page.getByRole('button', { name: '브랜치: feat/new' }).click();
  await find.fill('feat/x');
  await find.press('Enter');
  await expect(page.getByRole('button', { name: '브랜치: feat/x' })).toBeVisible();
  expect((await calls(page, 'chat_checkout')).map((c) => c.args)).toMatchObject([
    { root: '/Users/me/work/app', branch: 'main', create: false },
    { branch: 'main', create: false },
    { branch: 'feat/new', create: true, from: null },
    // The remote it was listed under is named, so Git does not guess between two that have it.
    { branch: 'feat/x', create: false, from: 'origin/feat/x' },
  ]);
});

test('Enter takes the branch that was typed, and the keys are told to a screen reader', async ({
  page,
}) => {
  await page.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      const git = window.__git!;
      window.__git = { ...git, refs: [...git.refs, 'refs/heads/dev-2'] };
    });
  });
  await open(page);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  await page.getByRole('button', { name: '브랜치: dev' }).click();
  const panel = page.getByRole('dialog', { name: '브랜치' });
  const find = panel.getByRole('combobox', { name: '브랜치 찾기 또는 새 이름' });
  const chosen = panel.getByRole('option', { selected: true });
  const pointsAtChosen = async () =>
    expect(find).toHaveAttribute('aria-activedescendant', (await chosen.getAttribute('id'))!);

  // Nothing typed: the current branch, which Enter leaves alone. The keys pass over it and over
  // the branch another worktree holds.
  await expect(chosen).toHaveText('dev현재');
  await pointsAtChosen();
  await find.press('Enter');
  await expect(panel).toBeVisible();
  expect(await calls(page, 'chat_checkout')).toHaveLength(0);
  await find.press('ArrowDown');
  await expect(chosen).toHaveText('main');
  await pointsAtChosen();
  await find.press('ArrowUp');
  await expect(chosen).toHaveText('origin/feat/x원격에서 가져오기');

  // The current branch is listed first and has the letters typed, yet Enter switches.
  await find.fill('dev');
  await expect(panel.getByRole('option')).toHaveText(['dev현재', 'dev-2']);
  await expect(chosen).toHaveText('dev-2');
  await pointsAtChosen();
  await find.press('Enter');
  await expect(page.getByRole('button', { name: '브랜치: dev-2' })).toBeVisible();
  await expect(panel).toHaveCount(0);
  // The list took the focus and gives it to the prompt when it goes.
  await expect(prompt).toBeFocused();

  await page.getByRole('button', { name: '브랜치: dev-2' }).click();
  await expect(find).toBeFocused();
  await find.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(prompt).toBeFocused();
});

test('a switch that fails after its list was closed says so in the conversation', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    window.__checkoutDelay = 300;
    window.__checkoutProblem = '커밋하지 않은 변경이 있습니다.';
  });
  await page.getByRole('button', { name: '브랜치: dev' }).click();
  const panel = page.getByRole('dialog', { name: '브랜치' });
  await panel.getByRole('option', { name: 'main' }).click();
  // The pressed row is disabled while the switch runs. Escape has to reach the list all the same.
  await expect(panel.getByRole('option', { name: 'main' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('list', { name: '대화' })).toContainText(
    '커밋하지 않은 변경이 있습니다.',
  );
  await expect(page.getByRole('button', { name: '브랜치: dev' })).toBeVisible();
});

test('a turn the agent begins by itself can be stopped like any other', async ({ page }) => {
  await open(page);
  const stop = page.getByRole('button', { name: '작업 중지' });
  await expect(stop).toHaveCount(0);
  // A background task reports back, or a message was handed over as the last turn ended.
  await emit(page, [{ kind: 'textDelta', text: '이어서 ' }]);
  await expect(stop).toBeVisible();
  // Not moved to another folder under the agent.
  await page.getByRole('button', { name: /^작업 폴더:/ }).click();
  const folders = page.getByRole('dialog', { name: '작업 폴더' });
  await expect(folders.getByRole('button', { name: '이동' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await emit(page, [
    { kind: 'text', text: '이어서 했습니다.' },
    { kind: 'turnFinished', ok: true, detail: null },
  ]);
  await expect(stop).toHaveCount(0);
  await expect(page.getByRole('button', { name: '보내기' })).toBeVisible();
});

test('a folder that is no repository has no branch chip', async ({ page }) => {
  await page.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => (window.__git = null));
  });
  await open(page);
  await expect(page.getByRole('button', { name: /^작업 폴더:/ })).toHaveText('…/work/app');
  await expect.poll(async () => (await calls(page, 'chat_git_refs')).length).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: /^브랜치:/ })).toHaveCount(0);
});

test('the chat moves to another folder and continues there', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '작업 폴더: /Users/me/work/app' }).click();
  const panel = page.getByRole('dialog', { name: '작업 폴더' });
  // The repository's other worktree is one press away.
  await panel.getByRole('button', { name: /app-fix/ }).click();
  await expect(page.getByRole('list', { name: '대화' })).toContainText(
    '작업 폴더를 /Users/me/work/app-fix(으)로 옮겼습니다. 대화는 이어집니다.',
  );
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(2);
  expect((await calls(page, 'chat_start_local'))[1].args).toMatchObject({
    folder: '/Users/me/work/app-fix',
    start: { resume: 's', at: '' },
  });
  await emit(page, [
    { kind: 'started', session: 's', model: 'claude-opus-5-5', cwd: '/Users/me/work/app-fix' },
  ]);
  const chip = page.getByRole('button', { name: '작업 폴더: /Users/me/work/app-fix' });
  await expect(chip).toHaveText('…/work/app-fix');

  // A folder the agent cannot start in is left again for the one it was in.
  // Enter in the folder's box moves the chat; it does not send what waits in the prompt box.
  await page.getByRole('textbox', { name: '프롬프트' }).fill('아직 보내지 않은 말');
  await chip.click();
  await panel.getByRole('textbox', { name: '다른 폴더 경로' }).fill('/nowhere');
  await panel.getByRole('textbox', { name: '다른 폴더 경로' }).press('Enter');
  const conversation = page.getByRole('list', { name: '대화' });
  await expect(conversation).toContainText('폴더를 찾을 수 없습니다.');
  await expect(conversation).toContainText(
    '그 폴더에서 시작하지 못해 /Users/me/work/app-fix(으)로 돌아왔습니다.',
  );
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toBeEnabled();
  await expect(page.getByRole('textbox', { name: '프롬프트' })).toHaveValue('아직 보내지 않은 말');
  expect(await calls(page, 'chat_send')).toHaveLength(0);
  expect((await calls(page, 'chat_start_local')).map((c) => c.args.folder)).toEqual([
    '/Users/me/work/app',
    '/Users/me/work/app-fix',
    '/nowhere',
    '/Users/me/work/app-fix',
  ]);
  await expect(chip).toBeVisible();

  // The OS dialog's folder is moved to as it is.
  await chip.click();
  await panel.getByRole('button', { name: '찾아보기' }).click();
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(5);
  expect((await calls(page, 'chat_start_local'))[4].args).toMatchObject({
    folder: '/Users/me/work/picked',
    start: { resume: 's' },
  });
});

test('an agent that cannot continue in the new folder takes the chat back', async ({ page }) => {
  await open(page);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  const conversation = page.getByRole('list', { name: '대화' });
  await page.getByRole('button', { name: /^작업 폴더:/ }).click();
  await page
    .getByRole('dialog', { name: '작업 폴더' })
    .getByRole('button', { name: /app-fix/ })
    .click();
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(2);
  // An older agent program ends at the first message: it finds the conversation only where it began.
  await expect(prompt).toBeEnabled();
  await prompt.fill('이어서 해 줘');
  await prompt.press('Enter');
  await emit(page, [
    { kind: 'turnFinished', ok: false, detail: 'No conversation found' },
    { kind: 'ended', reason: 'exited', detail: null },
  ]);
  await expect(conversation).toContainText(
    '옮긴 폴더에서 에이전트가 대화를 이어 가지 못해 /Users/me/work/app(으)로 돌아왔습니다.',
  );
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(3);
  expect((await calls(page, 'chat_start_local'))[2].args).toMatchObject({
    folder: '/Users/me/work/app',
    start: { resume: 's' },
  });
  // The message waits to be sent again, and an agent that ends later is not moved anywhere.
  await expect(prompt).toHaveValue('이어서 해 줘');
  await emit(page, [{ kind: 'ended', reason: 'exited', detail: null }]);
  await expect(conversation).toContainText('에이전트가 종료되었습니다.');
  expect(await calls(page, 'chat_start_local')).toHaveLength(3);
});

test('a codex chat starts anew in the folder it moves to', async ({ page }) => {
  await open(page, '?codex');
  await page.getByRole('button', { name: /^작업 폴더:/ }).click();
  const panel = page.getByRole('dialog', { name: '작업 폴더' });
  await expect(panel).toContainText('옮긴 폴더에서 새 대화로 시작합니다.');
  await panel.getByRole('button', { name: /app-fix/ }).click();
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(2);
  expect((await calls(page, 'chat_start_local'))[1].args).toMatchObject({
    folder: '/Users/me/work/app-fix',
    start: { resume: '' },
  });
});

test('a codex chat that cannot start elsewhere keeps its conversation', async ({ page }) => {
  await open(page, '?codex');
  await page.getByRole('button', { name: /^작업 폴더:/ }).click();
  const box = page.getByRole('dialog', { name: '작업 폴더' }).getByRole('textbox');
  await box.fill('/nowhere');
  await box.press('Enter');
  await expect(page.getByRole('list', { name: '대화' })).toContainText(
    '그 폴더에서 시작하지 못해 /Users/me/work/app(으)로 돌아왔습니다.',
  );
  // Back in its folder it continues the thread it had, not a new one.
  expect((await calls(page, 'chat_start_local')).map((c) => c.args)).toMatchObject([
    {},
    { folder: '/nowhere', start: { resume: '' } },
    { folder: '/Users/me/work/app', start: { resume: 's' } },
  ]);
});

test('the context is drawn as a bar and the to-do list follows the agent', async ({ page }) => {
  await open(page);
  await emit(page, [
    {
      kind: 'context',
      model: 'claude-opus-5-5',
      percentage: 15,
      used: 30000,
      max: 200000,
      parts: [
        { name: 'System prompt', tokens: 10000, free: false },
        { name: 'Messages', tokens: 20000, free: false },
        { name: 'Free space', tokens: 170000, free: true },
      ],
    },
    {
      kind: 'todos',
      items: [
        { text: '코드 읽기', status: 'done' },
        { text: '테스트 쓰기', status: 'running' },
        { text: '문서 고치기', status: 'pending' },
      ],
    },
  ]);
  await page.getByRole('button', { name: '컨텍스트 15% 사용' }).click();
  const panel = page.getByRole('dialog', { name: '컨텍스트' });
  const bar = panel.locator('.chat-context-bar > span');
  await expect(bar).toHaveCount(2);
  const widths = await bar.evaluateAll((spans) =>
    spans.map((s) => s.getBoundingClientRect().width),
  );
  // Twice the tokens, twice the width; what is free is the bar's empty end.
  expect(widths[1] / widths[0]).toBeCloseTo(2, 1);
  const whole = (await panel.locator('.chat-context-bar').boundingBox())!.width;
  expect((widths[0] + widths[1]) / whole).toBeCloseTo(0.15, 1);
  await expect(panel.locator('.chat-context-parts li')).toHaveText([
    'System prompt10k · 5.0%',
    'Messages20k · 10.0%',
    'Free space170k · 85.0%',
  ]);
  await page.keyboard.press('Escape');

  const todos = page.getByRole('button', { name: /할 일 1\/3/ });
  await expect(todos).toContainText('테스트 쓰기');
  await todos.click();
  await expect(page.getByRole('list', { name: '할 일 목록' }).getByRole('listitem')).toHaveText([
    /완료\s*코드 읽기/,
    /진행 중\s*테스트 쓰기/,
    /대기\s*문서 고치기/,
  ]);
  // A list all done has nothing left to say once its turn is over.
  await emit(page, [{ kind: 'todos', items: [{ text: '코드 읽기', status: 'done' }] }]);
  await expect(page.getByRole('button', { name: /할 일/ })).toHaveCount(0);
});

test('a step shows its kind, its diff, its task and the thinking', async ({ page }) => {
  await open(page);
  await emit(page, [
    { kind: 'thinking', done: false },
    { kind: 'thinkingDelta', text: '먼저 파일을 읽는다' },
    { kind: 'thinking', done: true },
    {
      kind: 'toolStarted',
      id: 't1',
      name: 'MultiEdit',
      summary: 'a.txt',
      edit: { path: 'a.txt', before: 'one\ntwo\nthree', after: 'one\n2\nthree\nfour' },
      body: '',
    },
    { kind: 'toolFinished', id: 't1', ok: true, output: '' },
    {
      kind: 'toolStarted',
      id: 't2',
      name: 'Agent',
      summary: 'Explore',
      edit: null,
      body: '## 조사\n\n결제 모듈을 찾아라',
    },
    {
      kind: 'toolStarted',
      id: 't3',
      name: 'mcp__github__create_issue',
      summary: '',
      edit: null,
      body: '',
    },
  ]);
  const conversation = page.getByRole('list', { name: '대화' });
  const edit = conversation.getByRole('button', { name: /MultiEdit/ });
  await expect(edit).toContainText('+2');
  await expect(edit).toContainText('−1');
  await edit.click();
  await expect(conversation.locator('.chat-diff > span')).toHaveText([
    '  one',
    '- two',
    '+ 2',
    '  three',
    '+ four',
  ]);
  await conversation.getByRole('button', { name: /^Agent/ }).click();
  await expect(conversation.getByRole('heading', { name: '조사' })).toBeVisible();
  await expect(conversation.getByRole('button', { name: /github · create_issue/ })).toBeDisabled();
  const thought = conversation.getByRole('button', { name: /생각/ });
  await thought.click();
  await expect(conversation.locator('.chat-thought')).toHaveText('먼저 파일을 읽는다');
});

test('a plan is read before it is approved, and a refusal says what to do instead', async ({
  page,
}) => {
  await open(page);
  const ask = (request: string, more: Partial<Extract<ChatEvent, { kind: 'approvalAsked' }>>) =>
    emit(page, [
      {
        kind: 'approvalAsked',
        request,
        call: '',
        tool: 'Bash',
        summary: 'rm -rf build',
        detail: '',
        edit: null,
        plan: '',
        questions: [],
        ...more,
      },
    ]);
  await ask('r1', { tool: 'ExitPlanMode', summary: '', plan: '## 계획\n\n1. 테스트를 쓴다' });
  const card = page.getByRole('group', { name: /승인 요청/ });
  await expect(card).toContainText('이 계획대로 진행할까요?');
  await expect(card.getByRole('heading', { name: '계획' })).toBeVisible();
  // Each plan is read before it is approved: none is approved for the plans to come.
  await expect(card.getByRole('button', { name: /묻지 않기/ })).toHaveCount(0);
  await expect(card.getByRole('button', { name: '계속 계획' })).toBeVisible();
  await card.getByRole('textbox', { name: '계획에서 바꿀 점 (선택)' }).fill('문서부터 고쳐');
  await card.getByRole('button', { name: '거부하고 전달' }).click();
  await expect(page.getByRole('list', { name: '대화' })).toContainText('문서부터 고쳐');

  await ask('r2', {});
  await card.getByRole('button', { name: '거부', exact: true }).click();
  await ask('r3', { tool: 'ExitPlanMode', summary: '', plan: '끝' });
  await card.getByRole('button', { name: '계획 승인' }).click();

  // A question takes words of the user's own instead of an option.
  await ask('r4', {
    tool: 'AskUserQuestion',
    summary: '',
    questions: [
      {
        question: 'Which colour?',
        header: 'Colour',
        multi: false,
        options: [{ label: 'Blue', detail: '' }],
      },
    ],
  });
  await card.getByRole('button', { name: 'Blue' }).click();
  await card.getByRole('textbox', { name: '직접 입력: Which colour?' }).fill('Teal');
  // Typing takes the place of the option picked.
  await expect(card.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'false');
  await card.getByRole('button', { name: '답하기' }).click();
  await expect(page.getByText('답함: Teal')).toBeVisible();

  expect((await calls(page, 'chat_answer')).map((c) => c.args)).toMatchObject([
    { request: 'r1', allow: false, note: '문서부터 고쳐' },
    { request: 'r2', allow: false, note: null },
    { request: 'r3', allow: true, note: null },
    { request: 'r4', allow: true, answers: { 'Which colour?': 'Teal' } },
  ]);
});

test('a codex approval has no box for words, which it would not read', async ({ page }) => {
  await open(page, '?codex');
  await emit(page, [
    {
      kind: 'approvalAsked',
      request: 'r1',
      call: '',
      tool: 'Bash',
      summary: 'ls',
      detail: '',
      edit: null,
      plan: '',
      questions: [],
    },
  ]);
  const card = page.getByRole('group', { name: /승인 요청/ });
  await expect(card.getByRole('button', { name: '거부', exact: true })).toBeVisible();
  await expect(card.getByRole('textbox')).toHaveCount(0);
});

test('a pasted picture is drawn small with its message', async ({ page }) => {
  await open(page);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  await prompt.evaluate((box) => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'shot.png', { type: 'image/png' }));
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  });
  const waiting = page.getByRole('list', { name: '첨부' });
  await expect(waiting.locator('img')).toHaveAttribute('src', /^data:image\/jpeg/);
  await prompt.fill('이 화면을 봐');
  await prompt.press('Enter');
  const sent = page.getByRole('list', { name: '대화' }).locator('.chat-you');
  await expect(sent.getByRole('img', { name: '첨부한 그림' })).toHaveAttribute(
    'src',
    /^data:image\/jpeg/,
  );
  // A file that is no picture goes by its name alone.
  await page.getByRole('button', { name: '파일 첨부' }).click();
  await expect(waiting).toContainText('notes.txt');
  await expect(waiting.locator('img')).toHaveCount(0);
});

test('the conversation goes back to before a message, whose words return to the box', async ({
  page,
}) => {
  await open(page);
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  const conversation = page.getByRole('list', { name: '대화' });
  const turn = async (text: string, mark: string) => {
    await prompt.fill(text);
    await prompt.press('Enter');
    await emit(page, [
      { kind: 'text', text: `${text}의 답` },
      { kind: 'mark', id: mark },
      { kind: 'turnFinished', ok: true, detail: null },
    ]);
  };
  await turn('첫 질문', 'm1');
  await turn('둘째 질문', 'm2');
  await turn('셋째 질문', 'm3');

  const second = conversation.locator('.chat-you', { hasText: '둘째 질문' });
  await second.hover();
  await second.getByRole('button', { name: '이 메시지 전으로 되돌리기' }).click();
  // Asked once more, and cancelling leaves everything. The focus goes to the answer that
  // changes nothing, and Escape is that answer too.
  await expect(second).toContainText('여기부터의 대화를 지웁니다.');
  await expect(second.getByRole('button', { name: '취소' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(second).not.toContainText('여기부터의 대화를 지웁니다.');
  await expect(second.getByRole('button', { name: '이 메시지 전으로 되돌리기' })).toBeFocused();
  await second.getByRole('button', { name: '이 메시지 전으로 되돌리기' }).click();
  await second.getByRole('button', { name: '취소' }).click();
  await expect(conversation).toContainText('셋째 질문의 답');

  await second.getByRole('button', { name: '이 메시지 전으로 되돌리기' }).click();
  await second.getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect(conversation).toContainText('첫 질문의 답');
  await expect(conversation).not.toContainText('둘째 질문');
  await expect(prompt).toHaveValue('둘째 질문');
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(2);
  expect((await calls(page, 'chat_start_local'))[1].args).toMatchObject({
    start: { resume: 's', at: 'm1' },
  });

  // Moving before the agent replied from there still starts at that place: a start that goes
  // on from the end would bring back what was forgotten.
  await expect(prompt).toBeEnabled();
  await page.getByRole('button', { name: /^작업 폴더:/ }).click();
  const folders = page.getByRole('dialog', { name: '작업 폴더' });
  await folders.getByRole('button', { name: /app-fix/ }).click();
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(3);
  expect((await calls(page, 'chat_start_local'))[2].args).toMatchObject({
    folder: '/Users/me/work/app-fix',
    start: { resume: 's', at: 'm1' },
  });
  // Once it has replied, a start goes on from the end again.
  await expect(prompt).toBeEnabled();
  await turn('다시 둘째', 'm4');
  await page.getByRole('button', { name: /^작업 폴더:/ }).click();
  await folders.getByRole('button', { name: '찾아보기' }).click();
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(4);
  expect((await calls(page, 'chat_start_local'))[3].args).toMatchObject({
    start: { resume: 's', at: '' },
  });

  // Back to the first message of a chat that began the conversation: a new conversation.
  await expect(prompt).toBeEnabled();
  const first = conversation.locator('.chat-you', { hasText: '첫 질문' });
  await first.hover();
  await first.getByRole('button', { name: '이 메시지 전으로 되돌리기' }).click();
  await first.getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect(conversation.locator('.chat-you')).toHaveCount(0);
  await expect.poll(async () => (await calls(page, 'chat_start_local')).length).toBe(5);
  expect((await calls(page, 'chat_start_local'))[4].args).toMatchObject({
    start: { resume: '', at: '' },
  });
});

test('codex, which cannot go back, offers no such button', async ({ page }) => {
  await open(page, '?codex');
  const prompt = page.getByRole('textbox', { name: '프롬프트' });
  await prompt.fill('질문');
  await prompt.press('Enter');
  await emit(page, [
    { kind: 'text', text: '답' },
    { kind: 'turnFinished', ok: true, detail: null },
  ]);
  const sent = page.getByRole('list', { name: '대화' }).locator('.chat-you');
  await sent.hover();
  await expect(sent.getByRole('button', { name: '복사' })).toBeVisible();
  await expect(sent.getByRole('button', { name: '이 메시지 전으로 되돌리기' })).toHaveCount(0);
});
