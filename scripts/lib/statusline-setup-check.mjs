// The session monitor's usage-limit status line setup, carried out from a session's menu and undone
// again on one machine. The machine's settings.json starts with a status line command of its own;
// setting up must keep it running behind the new script, and undoing must put it back. Between the
// two, the command written to settings.json is run the way Claude Code runs it there (`run`) with a
// status line JSON: the JSON must land in `agent-monitor/` and the earlier command's output must
// come back unchanged, non-ASCII included.
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

/** Prints the model name the earlier command was handed, so its output proves the JSON reached it. */
export const previousCommand = `sed -n 's/.*"display_name" *: *"\\([^"]*\\)".*/prev:\\1/p'`;

/** The settings.json a machine starts with: a status line of its own and a setting to keep. */
export const startingSettings = `${JSON.stringify(
  { statusLine: { type: 'command', command: previousCommand, padding: 1 }, theme: 'dark' },
  null,
  2,
)}\n`;

const RECORD = 'agent-monitor-statusline.previous.json';
const BACKUP = 'settings.json.dachsterm-backup';

/**
 * `openMenu()` opens the session menu of a session on the machine and returns it. `read(name)`
 * returns a file of the machine's Claude Code folder (`agent-monitor/<id>.json` included) or null.
 * `runners` run a command line with an input and return what it prints, one per way Claude Code
 * may run the status line there. `script` is the script name the machine gets.
 */
export async function checkStatusLineSetup({ page, label, openMenu, read, runners, script }) {
  const dialog = page.getByRole('dialog');
  const act = async (item, title, action, done) => {
    await (await openMenu()).getByRole('menuitem', { name: item }).click();
    await expect(dialog.getByRole('heading', { name: title })).toBeVisible();
    await expect(dialog.getByRole('button', { name: action, exact: true })).toBeEnabled({
      timeout: 15_000,
    });
    return {
      text: await dialog.innerText(),
      confirm: async () => {
        await dialog.getByRole('button', { name: action, exact: true }).click();
        await expect(dialog.getByRole('status')).toHaveText(done, { timeout: 15_000 });
        await dialog.getByRole('button', { name: '닫기', exact: true }).click();
        await expect(dialog).toBeHidden();
      },
    };
  };

  const install = await act(
    '이 기계에 사용 한도 표시 설정…',
    '사용 한도 표시 설정',
    '설정',
    '설정했습니다.',
  );
  // The confirmation names the command it keeps running.
  expect(install.text).toContain(previousCommand);
  await install.confirm();
  const settings = JSON.parse(read('settings.json'));
  expect(settings.theme).toBe('dark');
  expect(settings.statusLine.padding).toBe(1);
  expect(settings.statusLine.command).toContain(script);
  expect(read(script)).not.toBeNull();
  expect(read(RECORD)).not.toBeNull();
  expect(read(BACKUP)).toBe(startingSettings);
  console.log(`PASS ${label}: setting up the usage status line keeps the earlier command`);

  for (const [how, run] of Object.entries(runners)) {
    const session = randomUUID();
    const input = JSON.stringify({ session_id: session, model: { display_name: '모델 한글 1' } });
    expect(run(settings.statusLine.command, input).trim()).toBe('prev:모델 한글 1');
    expect(JSON.parse(read(`agent-monitor/${session}.json`))).toEqual(JSON.parse(input));
    console.log(
      `PASS ${label}: the status line run by ${how} saves the JSON and runs the earlier command`,
    );
  }

  const uninstall = await act(
    '사용 한도 표시 설정 해제…',
    '사용 한도 표시 설정 해제',
    '해제',
    '해제했습니다.',
  );
  expect(uninstall.text).toContain(previousCommand);
  await uninstall.confirm();
  const restored = JSON.parse(read('settings.json'));
  expect(restored).toEqual(JSON.parse(startingSettings));
  expect(read(script)).toBeNull();
  expect(read(RECORD)).toBeNull();
  console.log(`PASS ${label}: undoing it puts the earlier status line back and removes the script`);
}
