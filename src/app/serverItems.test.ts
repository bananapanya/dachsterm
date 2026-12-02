import { describe, expect, it } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import type { Handoff } from '../lib/handoff';
import type { Profile } from '../lib/ipc';
import { serverItems, type ServerLinks } from './serverItems';
import type { ServerScope } from './serverScope';

const profile = { id: 'web', name: 'web-01', host: '10.0.0.5' } as Profile;

function terminal({
  status = 'connected',
  directory = '/srv/app' as string | null,
  location = '/srv' as string | null,
  kube = false,
  workspace = 'terminal' as 'terminal' | 'kubernetes',
} = {}) {
  const view = { kube, kubeTerminal: false };
  const set: Partial<typeof view>[] = [];
  const session = {
    kind: 'ssh',
    connectionId: 'c1',
    profile: { ...profile, workspace },
    snapshot: () => ({ status, message: '', directory }),
    fileLocation: () => location ?? undefined,
    view: { snapshot: () => view, set: (next: Partial<typeof view>) => set.push(next) },
  } as unknown as TerminalSession;
  return { session, set };
}

function setup(scope: Partial<ServerScope> = {}, focused = true) {
  const calls: unknown[][] = [];
  const sent: Handoff[] = [];
  const log =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args]);
  const links: ServerLinks = {
    focused: () => focused,
    showTab: log('showTab'),
    showFiles: log('showFiles'),
    search: (place) => void sent.push(place),
    chat: log('chat'),
    review: log('review'),
    forwardPort: log('forwardPort'),
    portOpen: log('portOpen'),
  };
  const items = serverItems({ profile, followed: true, ...scope }, links);
  const item = (name: string) => items.find((i) => i.id === `server:${name}`)!;
  return { items, item, calls, sent };
}

describe('server items', () => {
  it('lists seven items under the server heading, in a fixed order', () => {
    const { items } = setup({ terminal: terminal().session });
    expect(items.map((i) => [i.id, i.title])).toEqual([
      ['server:files', '파일 보기'],
      ['server:search', '파일 이름으로 찾기…'],
      ['server:chat', '채팅으로 열기…'],
      ['server:review', '변경 검토'],
      ['server:forwardPort', '서버 포트 열기…'],
      ['server:portOpen', '포트 개통 확인…'],
      ['server:kube', '쿠버네티스 화면 열기'],
    ]);
    expect(new Set(items.map((i) => i.group))).toEqual(new Set(['server']));
    expect(items[0].heading).toBe('이 서버 · web-01');
    expect(items.every((i) => i.blocked === null && !i.keys)).toBe(true);
  });

  it('opens screens only: the port check from this PC, the search on the file view folder', () => {
    const { session } = terminal();
    const { item, calls, sent } = setup({ terminal: session });
    for (const name of ['files', 'search', 'chat', 'review', 'forwardPort', 'portOpen'])
      item(name).run();
    expect(calls).toEqual([
      ['showFiles'],
      ['chat', profile, '/srv/app'],
      ['review', session],
      ['forwardPort', session],
      ['portOpen', '10.0.0.5'],
    ]);
    expect(sent).toEqual([
      {
        kind: 'fileSearch',
        source: { kind: 'ssh', connectionId: 'c1' },
        root: '/srv',
        mode: 'name',
      },
    ]);
  });

  it("brings a chat's terminal to the front before its files, and shows the Kubernetes screen", () => {
    const { session, set } = terminal();
    const { item, calls } = setup({ terminal: session, followed: false }, false);
    item('files').run();
    item('kube').run();
    expect(calls).toEqual([['showTab', session], ['showFiles'], ['showTab', session]]);
    expect(set).toEqual([{ kube: true, kubeTerminal: false }]);
  });

  it('says why an item needs a terminal of this server', () => {
    const { item } = setup({ terminal: undefined });
    const none = '이 서버에 연결한 터미널 탭이 없습니다.';
    for (const name of ['files', 'search', 'review', 'forwardPort', 'kube'])
      expect(item(name).blocked).toBe(none);
    expect(item('chat').blocked).toBeNull();
    expect(item('portOpen').blocked).toBeNull();
  });

  it('waits for a dropped connection, the shell folder and a file view folder', () => {
    const dropped = setup({ terminal: terminal({ status: 'closed' }).session });
    const again = '연결이 끊겼습니다. 다시 연결한 뒤 실행하세요.';
    for (const name of ['review', 'forwardPort', 'kube'])
      expect(dropped.item(name).blocked).toBe(again);
    expect(dropped.item('files').blocked).toBeNull();
    const fresh = setup({ terminal: terminal({ directory: null, location: null }).session });
    expect(fresh.item('review').blocked).toBe(
      '셸의 현재 폴더를 아직 모릅니다. 프롬프트가 나온 뒤 다시 실행하세요.',
    );
    expect(fresh.item('search').blocked).toBe('파일 보기에서 폴더를 연 뒤 다시 실행하세요.');
  });

  it('does not offer the Kubernetes screen the focused tab already shows', () => {
    const shown = '이미 쿠버네티스 화면을 보고 있습니다.';
    expect(setup({ terminal: terminal({ kube: true }).session }).item('kube').blocked).toBe(shown);
    const fixed = terminal({ workspace: 'kubernetes' }).session;
    expect(setup({ terminal: fixed }).item('kube').blocked).toBe(shown);
    // Seen from another tab, the item brings that screen forward.
    expect(setup({ terminal: fixed }, false).item('kube').blocked).toBeNull();
  });
});
