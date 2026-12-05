import { describe, expect, it, vi } from 'vitest';
import { endedMenu, sessionMenu, type ReviewedSession, type SessionLinks } from './sessionMenu';
import type { EndedView, SessionView } from './types';

const sessionId = '0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a';
const ended: EndedView = {
  key: `local/${sessionId}`,
  machine: 'local',
  program: 'claude',
  sessionId,
  cwd: 'E:\\Work\\app',
  gitBranch: 'main',
  firstPrompt: 'fix it',
  modified: 0,
  folderExists: true,
};

function links(over: Partial<SessionLinks> = {}) {
  const resumed: string[][] = [];
  const reviewed: ReviewedSession[] = [];
  const made: SessionLinks = {
    tabOf: () => null,
    terminalAt: () => null,
    resumeAt: (machine, folder, line) => async () => void resumed.push([machine, folder, line]),
    reviewAt: (session) => async () => void reviewed.push(session),
    ...over,
  };
  return { made, resumed, reviewed };
}
const menu = (view: EndedView, made: SessionLinks, running?: SessionView, fail = vi.fn()) =>
  endedMenu(view, running, made, () => {}, fail);

describe('the ended session menu', () => {
  it('continues the session in its folder on its machine', () => {
    const { made, resumed } = links();
    const [first, folder, id] = menu(ended, made);
    expect(first.label).toBe('이 세션 이어서');
    first.run();
    expect(resumed).toEqual([['local', 'E:\\Work\\app', `claude --resume ${sessionId}`]]);
    expect([folder.label, id.label]).toEqual(['폴더 경로 복사', '세션 ID 복사']);
  });

  it('does not continue where the folder is gone or no tab can open', () => {
    const gone = menu({ ...ended, folderExists: false }, links().made)[0];
    expect(gone.disabled).toBe(true);
    expect(gone.hint).toContain('E:\\Work\\app');
    const noTab = menu(ended, links({ resumeAt: () => null }).made)[0];
    expect(noTab.disabled).toBe(true);
    // Not a UUID: nothing is typed.
    expect(menu({ ...ended, sessionId: 'x; rm -rf ~' }, links().made)[0].disabled).toBe(true);
  });

  it('goes to the tab of a session running again instead', () => {
    const go = vi.fn();
    const running = { sessionId, machine: 'local' } as SessionView;
    const [first] = menu(ended, links({ tabOf: () => go }).made, running);
    expect(first.label).toBe('같은 기계의 탭으로 이동');
    first.run();
    expect(go).toHaveBeenCalled();
    expect(menu(ended, links().made, running)[0].disabled).toBe(true);
  });

  it('shows why opening failed', async () => {
    const fail = vi.fn();
    const failing = links({
      resumeAt: () => () => Promise.reject(new Error('no shell')),
    });
    menu(ended, failing.made, undefined, fail)[0].run();
    await vi.waitFor(() => expect(fail).toHaveBeenCalled());
  });
});

describe('the running session menu', () => {
  const running = {
    machine: 'ssh:c1',
    program: 'codex',
    sessionId,
    name: 'fix login',
    cwd: '/srv/app',
  } as SessionView;
  const labelled = (items: ReturnType<typeof sessionMenu>, label: string) =>
    items.find((item) => item.label === label)!;

  it("reviews the session's changes in its folder on its machine", () => {
    const { made, reviewed } = links();
    labelled(
      sessionMenu(running, made, () => {}),
      '이 세션의 변경 검토',
    ).run();
    expect(reviewed).toEqual([
      { machine: 'ssh:c1', program: 'codex', sessionId, name: 'fix login', cwd: '/srv/app' },
    ]);
  });

  it('says why a server without a connected tab cannot review', () => {
    const item = labelled(
      sessionMenu(running, links({ reviewAt: () => null }).made, () => {}),
      '이 세션의 변경 검토',
    );
    expect(item.disabled).toBe(true);
    expect(item.hint).toBe('이 서버에 연결된 탭이 없습니다');
    // Without a folder there is nothing to review.
    const labels = sessionMenu({ ...running, cwd: null }, links().made, () => {}).map(
      (i) => i.label,
    );
    expect(labels).not.toContain('이 세션의 변경 검토');
  });

  it('shows why opening the review failed', async () => {
    const fail = vi.fn();
    const failing = links({ reviewAt: () => () => Promise.reject(new Error('no shell')) });
    labelled(
      sessionMenu(running, failing.made, () => {}, fail),
      '이 세션의 변경 검토',
    ).run();
    await vi.waitFor(() => expect(fail).toHaveBeenCalled());
  });
});
