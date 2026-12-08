// The system clipboard in a native check, put back afterwards.
import { execFileSync } from 'node:child_process';

/**
 * `read`, `write` and `restore`, or null where the check must leave the clipboard alone. On a Mac
 * someone may be copying and pasting while the invisible test app runs, so the check takes the
 * clipboard only when `DACHSTERM_TEST_CLIPBOARD=1` says that nobody is.
 */
export async function systemClipboard(page) {
  if (process.platform === 'darwin') {
    if (process.env.DACHSTERM_TEST_CLIPBOARD !== '1') return null;
    const env = { ...process.env, LC_ALL: 'en_US.UTF-8' };
    const read = async () => execFileSync('/usr/bin/pbpaste', { encoding: 'utf8', env });
    const write = async (text) => void execFileSync('/usr/bin/pbcopy', { input: text, env });
    const previous = await read();
    return { read, write, restore: () => write(previous) };
  }
  // The clipboard API answers only a focused page.
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  const write = (text) => page.evaluate((value) => navigator.clipboard.writeText(value), text);
  const previous = await read();
  return {
    read,
    write,
    restore: async () => {
      await write(previous);
      await session.detach();
    },
  };
}
