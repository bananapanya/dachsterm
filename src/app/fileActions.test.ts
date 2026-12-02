import { describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import type { ActionContext } from './actionCatalog';
import { folderEntries, searchEntries } from './fileActions';

const [terminalHere, insertPath] = folderEntries;
const [searchEntry, contentEntry] = searchEntries;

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

describe("the palette's file name search", () => {
  const withSearch = (selected?: Partial<TerminalSession>) => {
    const search = vi.fn();
    return { search, c: { selected, search } as unknown as ActionContext };
  };

  it('needs a tab whose files can be searched, on a folder', () => {
    expect(searchEntry.blocked(withSearch().c)).toBe('터미널 탭을 선택하세요.');
    const ftp = withSearch(tab({ kind: 'ftp', connectionId: 'f1' }, '/pub')).c;
    expect(searchEntry.blocked(ftp)).toMatch(/찾을 수 없습니다/);
    const pod = withSearch(tab({ kind: 'pod' }, '/app')).c;
    expect(searchEntry.blocked(pod)).toMatch(/찾을 수 없습니다/);
    const unlisted = withSearch(tab({ connectionId: 'c1' })).c;
    expect(searchEntry.blocked(unlisted)).toMatch(/파일 보기/);
    expect(searchEntry.blocked(withSearch(tab({ connectionId: 'c1' }, '/srv')).c)).toBeNull();
  });

  it("opens the search tab on the selected tab's folder, by name", () => {
    const { c, search } = withSearch(tab({ connectionId: 'c1' }, '/srv/my dir'));
    searchEntry.run(c);
    expect(search).toHaveBeenCalledWith({
      kind: 'fileSearch',
      source: { kind: 'ssh', connectionId: 'c1' },
      root: '/srv/my dir',
      mode: 'name',
    });
  });

  it('opens it by content too, on the same terms', () => {
    expect(contentEntry.title).toBe('파일 내용 찾기…');
    const ftp = withSearch(tab({ kind: 'ftp', connectionId: 'f1' }, '/pub')).c;
    expect(contentEntry.blocked(ftp)).toMatch(/찾을 수 없습니다/);
    const { c, search } = withSearch(tab({ connectionId: 'c1' }, '/srv'));
    expect(contentEntry.blocked(c)).toBeNull();
    contentEntry.run(c);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ root: '/srv', mode: 'content' }));
  });
});
