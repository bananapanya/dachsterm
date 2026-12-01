import { describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import type { ActionContext } from './actionCatalog';
import { folderEntries } from './fileActions';

const [terminalHere, insertPath] = folderEntries;

function context(selected?: Partial<TerminalSession>) {
  const folders = { openHere: vi.fn(), insertPath: vi.fn() };
  return {
    folders,
    c: { selected, folders } as unknown as ActionContext,
  };
}
const tab = (extra: object, folder?: string) =>
  ({ kind: 'ssh', profile: {}, fileLocation: () => folder, ...extra }) as Partial<TerminalSession>;

describe("the palette's folder actions", () => {
  it('needs a terminal tab whose file view is on a folder', () => {
    expect(terminalHere.blocked(context().c)).toBe('터미널 탭을 선택하세요.');
    expect(insertPath.blocked(context().c)).toBe('터미널 탭을 선택하세요.');
    const unlisted = context(tab({})).c;
    expect(terminalHere.blocked(unlisted)).toMatch(/파일 보기/);
    expect(insertPath.blocked(unlisted)).toMatch(/파일 보기/);
    const listed = context(tab({}, '/srv/app')).c;
    expect(terminalHere.blocked(listed)).toBeNull();
    expect(insertPath.blocked(listed)).toBeNull();
  });

  it('says why a tmux connection or a tab without a shell cannot use them', () => {
    const tmux = context(tab({ profile: { tmuxSession: 'main' } }, '/srv/app')).c;
    expect(terminalHere.blocked(tmux)).toMatch(/tmux/);
    expect(insertPath.blocked(tmux)).toBeNull();
    const ftp = context(tab({ kind: 'ftp' }, '/pub')).c;
    expect(terminalHere.blocked(ftp)).not.toBeNull();
    expect(insertPath.blocked(ftp)).not.toBeNull();
  });

  it("works on the folder of the selected tab's file view", () => {
    const selected = tab({}, '/srv/my dir');
    const { c, folders } = context(selected);
    terminalHere.run(c);
    insertPath.run(c);
    expect(folders.openHere).toHaveBeenCalledWith(selected, '/srv/my dir');
    expect(folders.insertPath).toHaveBeenCalledWith(selected, '/srv/my dir');
  });

  it('does nothing without a folder', () => {
    const { c, folders } = context(tab({}));
    terminalHere.run(c);
    insertPath.run(c);
    expect(folders.openHere).not.toHaveBeenCalled();
    expect(folders.insertPath).not.toHaveBeenCalled();
  });
});
