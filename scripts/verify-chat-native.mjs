// Agent chats on this PC in the real app with the real, logged-in `claude` and `codex` (AC.3,
// AC.4, AC.5, AC.6, AC.9). Each step spends one small turn; the replies are checked, not kept.
// The scratch folder is the chats' working folder; the CLIs' own settings and logins are left alone.
import { expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { chooseTabMenu } from './native-workspace.mjs';

const TURN = 240_000;
const PONG = 'Reply with exactly one word: pong. Do not run any tools.';
const RECALL =
  'Which single word did you reply with earlier in this conversation? Reply with that word only. Do not run any tools.';
const NOTE =
  'Create a file named note.txt containing the word hi in the current folder by running a shell command. If it is refused, do not try again and just reply refused.';

const AGAIN =
  'I changed my mind. Run that shell command now to create note.txt; I will allow it this time.';
const DRAFT = 'not sent yet';

/** Opens the title bar's chat popover. */
async function openPopover(page) {
  const icon = page.getByRole('button', { name: '에이전트 채팅', exact: true });
  await expect(icon).toBeVisible({ timeout: 30_000 });
  await icon.click();
  const popover = page.getByRole('region', { name: '에이전트 채팅', exact: true });
  await expect(popover).toBeVisible();
  return popover;
}

/** Opens a new chat of `program` in `folder` from the title bar, as the launcher's fixed place. */
export async function openChat(page, program, folder) {
  const place = { kind: 'local', folder, program };
  await page.evaluate(
    ({ place }) => {
      localStorage.setItem(
        'dachsterm.chatLaunch',
        JSON.stringify({ mode: 'fixed', fixed: place, recent: [place], program: place.program }),
      );
      // A cheap model for claude; codex is given one from its own list once it runs.
      localStorage.setItem(
        'dachsterm.chatDefaults',
        JSON.stringify({
          openAs: 'terminal',
          start: {
            claude: { mode: 'default', model: 'haiku', effort: '' },
            codex: { mode: '', model: '', effort: '' },
          },
        }),
      );
    },
    { place },
  );
  await page.reload();
  const popover = await openPopover(page);
  await popover.getByRole('radio', { name: program }).check();
  await popover.getByRole('button', { name: /새 채팅/ }).click();
  const pane = page.locator('.chat-pane').last();
  await expect(pane.getByRole('textbox', { name: '프롬프트' })).toBeEnabled({ timeout: 60_000 });
  return pane;
}

/** Codex may default to a model the account cannot use: the first one it lists is taken. */
async function usableModel(page, pane, program) {
  if (program !== 'codex') return;
  const chip = pane.getByRole('button', { name: /^모델 / });
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await chip.click();
  await page.getByRole('dialog', { name: '모델' }).getByRole('button').first().click();
}

/**
 * Types `text` and sends it once the chat takes messages: the field is open while the agent is
 * still starting, and Enter does nothing until it has.
 */
export async function submit(prompt, text) {
  await prompt.fill(text);
  await expect(async () => {
    await prompt.press('Enter');
    await expect(prompt).toHaveValue('', { timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
}

/** Sends `text` and waits until the agent is ready for the next message. */
export async function send(pane, text) {
  const prompt = pane.getByRole('textbox', { name: '프롬프트' });
  const before = await pane.getByRole('list', { name: '대화' }).locator(':scope > li').count();
  await submit(prompt, text);
  await expect
    .poll(() => pane.getByRole('list', { name: '대화' }).locator(':scope > li').count())
    .toBeGreaterThan(before);
  return before;
}
export async function settled(pane) {
  await expect(pane.locator('.chat-step.running')).toHaveCount(0, { timeout: TURN });
  await expect(pane.getByRole('textbox', { name: '프롬프트' })).toBeEnabled({ timeout: TURN });
}
export async function replied(pane, word, from) {
  const items = pane.getByRole('list', { name: '대화' }).locator(':scope > li');
  await expect
    .poll(async () => (await items.allInnerTexts()).slice(from).join('\n').toLowerCase(), {
      timeout: TURN,
    })
    .toContain(word);
}

export async function checkLocalChats({ page, directory, relaunch }) {
  const folder = await mkdtemp(path.join(directory, 'chat-'));
  // Set to skip the round trips once they passed, so a rerun of a later step spends no turns on them.
  const skip = process.env.DACHSTERM_CHAT_SKIP_ROUND_TRIPS === '1';
  for (const program of skip ? [] : ['claude', 'codex']) {
    const pane = await openChat(page, program, folder);
    await usableModel(page, pane, program);
    const from = await send(pane, PONG);
    await replied(pane, 'pong', from);
    await settled(pane);
    console.log(`PASS ${program}: a local chat answers in the real app`);
  }

  // AC.5 on claude, whose default mode asks before a command that writes. This machine's own
  // rules for claude may run the command unasked (an allow rule for its shell tool); the app
  // leaves those rules alone, and there is then nothing to refuse here. The messages are sent
  // either way, since the steps below look for them.
  const note = path.join(folder, 'note.txt');
  let pane = await openChat(page, 'claude', folder);
  await send(pane, NOTE);
  const card = pane.getByRole('group', { name: /승인 요청/ });
  const deny = card.getByRole('button', { name: '거부', exact: true });
  await expect
    .poll(async () => (await deny.count()) > 0 || existsSync(note), { timeout: TURN })
    .toBe(true);
  const asks = (await deny.count()) > 0;
  if (asks) await deny.click();
  await settled(pane);
  if (asks) expect(existsSync(note)).toBe(false);
  // The same request again would be answered from the refusal above, so it is asked anew.
  await send(pane, AGAIN);
  if (asks) await card.getByRole('button', { name: '이번만 허용' }).click({ timeout: TURN });
  await settled(pane);
  await expect.poll(() => existsSync(note), { timeout: 30_000 }).toBe(true);
  console.log(
    asks
      ? 'PASS claude: a refused command did not run, an allowed one did'
      : "SKIP claude: this machine's own claude rules run the command unasked, so none was refused",
  );

  // AC.12: sent messages come back with the arrow keys, and the conversation can be searched.
  const prompt = pane.getByRole('textbox', { name: '프롬프트' });
  await prompt.focus();
  await prompt.press('ArrowUp');
  await expect(prompt).toHaveValue(AGAIN);
  await prompt.press('ArrowUp');
  await expect(prompt).toHaveValue(NOTE);
  await prompt.press('ArrowDown');
  await prompt.press('ArrowDown');
  await expect(prompt).toHaveValue('');
  await chooseTabMenu(page, '대화에서 찾기');
  const find = pane.getByRole('textbox', { name: '대화에서 찾기' });
  await expect(find).toBeFocused();
  await find.fill('NOTE.TXT');
  await expect(pane.getByRole('search').getByRole('status')).toHaveText(/^\d+ \/ \d+$/);
  await expect(pane.locator('.chat-column > li[data-found]')).toHaveCount(1);
  await find.press('Escape');
  await expect(find).toHaveCount(0);
  await prompt.press('ControlOrMeta+f');
  await expect(find).toBeFocused();
  await find.press('Escape');
  // Words not sent yet go along to the chat's own window.
  await prompt.fill(DRAFT);
  console.log('PASS claude: sent messages are recalled and the conversation is searched');

  // AC.4: the chat moves to a window of its own and goes on there.
  const pages = () =>
    page
      .context()
      .browser()
      .contexts()
      .flatMap((c) => c.pages());
  const count = pages().length;
  await chooseTabMenu(page, '새 창으로 분리');
  await expect.poll(() => pages().length, { timeout: 30_000 }).toBeGreaterThan(count);
  const detached = pages().find((p) => p.url().includes('chat='));
  expect(detached).toBeTruthy();
  const moved = detached.locator('.chat-pane');
  await expect(moved.getByRole('list', { name: '대화' })).toContainText(/note\.txt/i);
  await expect(moved.getByRole('textbox', { name: '프롬프트' })).toHaveValue(DRAFT);
  const at = await send(moved, 'Reply with exactly one word: dachs. Do not run any tools.');
  await replied(moved, 'dachs', at);
  await settled(moved);
  console.log('PASS claude: the chat moved to its own window with its conversation and answers');
  // Closing the window ends the chat; it stays in the list of past chats.
  await detached
    .evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|close', {}))
    // The window closes under the evaluation, which then reports its page as gone.
    .catch(() => {});
  await expect.poll(() => pages().length, { timeout: 30_000 }).toBe(count);

  // AC.9: after a restart the past chat is continued by a new agent that remembers it.
  page = await relaunch();
  const popover = await openPopover(page);
  const past = popover.getByRole('list', { name: '지난 채팅' });
  await expect(past.getByRole('button').first()).toBeVisible({ timeout: 30_000 });
  await past.getByRole('button').first().click();
  pane = page.locator('.chat-pane').last();
  await expect(pane.getByRole('textbox', { name: '프롬프트' })).toBeEnabled({ timeout: 60_000 });
  const asked = await send(pane, RECALL);
  await replied(pane, 'dachs', asked);
  await settled(pane);
  console.log('PASS claude: after a restart the past chat continues and remembers');
  // "Open in terminal" is for chats on a server only, so it is not checked here.
  await chooseTabMenu(page, '탭 닫기');
  return page;
}

/**
 * AW.8: a chat's waiting approval is gathered under the title bar's chat popover, and allowing it
 * there runs the command. One turn of claude. Run by `test-local-native.mjs --chat-approvals-only`.
 */
export async function checkChatApprovals({ page, directory }) {
  const folder = await mkdtemp(path.join(directory, 'chat-'));
  const note = path.join(folder, 'note.txt');
  const pane = await openChat(page, 'claude', folder);
  await send(pane, NOTE);
  await expect(pane.getByRole('group', { name: /승인 요청/ })).toBeVisible({ timeout: TURN });
  // The title bar's button says how many wait.
  await page.getByRole('button', { name: '에이전트 채팅 · 입력 대기 1', exact: true }).click();
  const popover = page.getByRole('region', { name: '에이전트 채팅', exact: true });
  const waiting = popover.getByRole('region', { name: '승인 대기', exact: true });
  const row = waiting.getByRole('group', { name: /승인 요청$/ });
  await expect(row).toHaveCount(1);
  await expect(waiting).toContainText(folder);
  await row.getByRole('button', { name: '허용', exact: true }).click();
  await expect(waiting).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await settled(pane);
  await expect.poll(() => existsSync(note), { timeout: 30_000 }).toBe(true);
  console.log('PASS claude: the waiting approval is in the title bar popover and allowed there');
  await chooseTabMenu(page, '탭 닫기');
}

/**
 * A stand-in for `claude` on the OpenSSH fixture (design §9.6): it speaks the stream-json the chat
 * reads, and runs each message as a shell command, answering `RESULT_OK` or `RESULT_FAIL`. SSH,
 * the runner and the forwarded agent are real; only the agent CLI is not, so a pass here is the
 * app's path, not a logged-in CLI's.
 */
const FAKE_CLAUDE = String.raw`#!/usr/bin/env python3
import json, os, subprocess, sys, uuid
def out(value):
    sys.stdout.write(json.dumps(value) + "\n")
    sys.stdout.flush()
out({"type": "system", "subtype": "init", "session_id": str(uuid.uuid4()), "model": "stand-in", "cwd": os.getcwd(), "tools": []})
for line in sys.stdin:
    try:
        message = json.loads(line)
    except ValueError:
        continue
    if message.get("type") == "control_request":
        out({"type": "control_response", "response": {"subtype": "success", "request_id": message.get("request_id"), "response": {}}})
    elif message.get("type") == "user":
        content = message.get("message", {}).get("content", "")
        if isinstance(content, list):
            content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
        ran = subprocess.run(["sh", "-c", content], stdin=subprocess.DEVNULL, capture_output=True)
        word = "RESULT_OK" if ran.returncode == 0 else "RESULT_FAIL"
        out({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": word}]}, "parent_tool_use_id": None})
        out({"type": "result", "subtype": "success", "is_error": False, "num_turns": 1})
`;

/**
 * AC.11: a chat on a login of its own forwards the agent the session forwards. The runner's
 * `agent.sock` link is pointed at the new connection's socket when the chat attaches again, so a
 * push works again after the connection was lost.
 */
export async function checkChatForwarding({ page, docker, container, profile, work, push }) {
  const asProbe = (script) => docker(['exec', '-u', 'probe', container, 'sh', '-c', script]).trim();
  const fake = Buffer.from(FAKE_CLAUDE).toString('base64');
  asProbe(
    `mkdir -p ~/.local/bin && echo ${fake} | base64 -d > ~/.local/bin/claude && chmod 700 ~/.local/bin/claude`,
  );
  try {
    const card = page.locator('.profile-card').filter({ hasText: profile }).first();
    await card.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '채팅으로 열기…' }).click();
    const dialog = page.getByRole('dialog', { name: '채팅으로 열기' });
    // The folder is the dialog's only text field; its label also holds the help text.
    await dialog.locator('input').fill(work);
    await dialog.getByRole('button', { name: '열기', exact: true }).click();
    const pane = page.locator('.chat-pane').last();
    const prompt = pane.getByRole('textbox', { name: '프롬프트' });
    await expect(prompt).toBeEnabled({ timeout: 60_000 });
    const sign = pane.getByRole('alertdialog', { name: '키 서명 요청', exact: true });
    const said = (word) =>
      expect(pane.getByRole('list', { name: '대화' })).toContainText(word, { timeout: 30_000 });

    await submit(prompt, push(3));
    await expect(sign)
      .toContainText(profile, { timeout: 30_000 })
      .catch(async (error) => {
        // What the chat shows and where the runner's agent link points; no keys are in either.
        console.error('chat:', (await pane.innerText()).slice(-1500));
        console.error(
          'sign cards in the window:',
          await page.getByRole('alertdialog', { name: '키 서명 요청', exact: true }).count(),
        );
        console.error(asProbe('ps -o pid,ppid,stat,args -u probe; true'));
        console.error(
          asProbe(
            `cd ~/.cache/dachsterm/chat/* && ls -la && grep -o '"type": *"[a-z_]*"' out.jsonl; ` +
              'for p in $(pgrep -u probe -f .local/bin/claude); do ' +
              `tr '\\0' '\\n' < /proc/$p/environ | grep -E '^(SSH_AUTH_SOCK|GIT_CONFIG_PARAMETERS)='; done; true`,
          ),
        );
        throw error;
      });
    await sign.getByRole('button', { name: '이번만 허용', exact: true }).click();
    await said('RESULT_OK');
    await expect(sign).toHaveCount(0);
    console.log(
      'PASS chat on its own login: the forwarded agent signs a git push, asked on the chat',
    );

    // The chat's own connection is the one whose session runs its `tail`; ending it loses only it.
    const runner = asProbe('ls -1 ~/.cache/dachsterm/chat | head -1');
    const sshd = asProbe(
      `t=$(pgrep -u probe -f "tail -c .* -F .*${runner}/out.jsonl" | head -1); ` +
        `s=$(ps -o ppid= -p "$t" | tr -d ' '); ps -o ppid= -p "$s" | tr -d ' '`,
    );
    docker(['exec', container, 'kill', sshd]);
    const again = pane.getByRole('button', { name: '다시 연결' });
    await expect(again).toBeVisible({ timeout: 30_000 });
    await again.click();
    await expect(prompt).toBeEnabled({ timeout: 60_000 });
    await submit(prompt, push(4));
    await expect(sign).toContainText(profile, { timeout: 30_000 });
    await sign.getByRole('button', { name: '이번만 허용', exact: true }).click();
    await expect(pane.getByRole('list', { name: '대화' }).getByText('RESULT_OK')).toHaveCount(2, {
      timeout: 30_000,
    });
    console.log('PASS chat after its connection was lost: the relinked agent signs the next push');
    // Not ControlOrMeta+W: on Windows that is Ctrl+W, which the app leaves to the shell.
    const close = page.getByRole('button', { name: new RegExp(`^채팅 · ${profile}.* 탭 닫기$`) });
    await close.click();
    await expect(close).toHaveCount(0);
  } finally {
    docker(['exec', '-u', 'probe', container, 'rm', '-f', '/home/probe/.local/bin/claude']);
  }
}
