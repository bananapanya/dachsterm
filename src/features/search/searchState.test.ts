import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  compareHits,
  defaultOptions,
  folderOf,
  ignoreNote,
  relativeTo,
  running,
  shownFiles,
  shownParts,
  stopped,
  summaryText,
  type SearchEvent,
  type SearchState,
} from './searchState';

const names = (state: SearchState) =>
  state.status === 'idle' ? [] : state.results.names.map((hit) => hit.path);
const play = (events: SearchEvent[], from: SearchState = running) =>
  events.reduce(applyEvent, from);

describe('search results', () => {
  it('keep names with every word in the file name first, then shallower paths', () => {
    const state = play([
      {
        kind: 'names',
        hits: [
          { path: '/r/launch/index.ts', rank: 1 },
          { path: '/r/a/b/launch.ts', rank: 0 },
        ],
      },
      {
        kind: 'names',
        hits: [
          { path: '/r/launch.ts', rank: 0 },
          { path: '/r/a/launch.ts', rank: 0 },
        ],
      },
    ]);
    expect(names(state)).toEqual([
      '/r/launch.ts',
      '/r/a/launch.ts',
      '/r/a/b/launch.ts',
      '/r/launch/index.ts',
    ]);
    expect(compareHits({ path: 'b', rank: 0 }, { path: 'a', rank: 0 })).toBeGreaterThan(0);
  });

  it('end with the summary or the failure, and later events change nothing', () => {
    const hits: SearchEvent = { kind: 'names', hits: [{ path: '/r/a', rank: 0 }] };
    const done = play([
      hits,
      { kind: 'done', count: 1, lines: 0, limited: false, skipped: 0, gitignore: true },
      hits,
    ]);
    expect(done.status).toBe('done');
    expect(names(done)).toEqual(['/r/a']);
    const failed = play([hits, { kind: 'failed', message: '폴더를 열 수 없습니다.' }]);
    expect(failed).toMatchObject({ status: 'failed', message: '폴더를 열 수 없습니다.' });
    expect(names(failed)).toEqual(['/r/a']);
  });

  it('keep what was found when stopped', () => {
    const state = stopped(play([{ kind: 'names', hits: [{ path: '/r/a', rank: 0 }] }]));
    expect(state.status).toBe('stopped');
    expect(names(state)).toEqual(['/r/a']);
    expect(stopped({ status: 'idle' })).toEqual({ status: 'idle' });
  });

  it('collect the lines a content search sends, file by file in the order of names', () => {
    const line = (n: number) => ({ line: n, text: `line ${n}` });
    const state = play([
      { kind: 'tool', tool: 'grep' },
      {
        kind: 'matches',
        files: [
          { path: '/r/src/deep/a.ts', lines: [line(3)] },
          { path: '/r/b.ts', lines: [line(1), line(9)] },
        ],
      },
      // A file that comes again adds its lines.
      { kind: 'matches', files: [{ path: '/r/src/deep/a.ts', lines: [line(7)] }] },
    ]);
    if (state.status !== 'running') throw new Error(state.status);
    expect(state.results.tool).toBe('grep');
    expect(state.results.files).toEqual([
      { path: '/r/b.ts', lines: [line(1), line(9)] },
      { path: '/r/src/deep/a.ts', lines: [line(3), line(7)] },
    ]);
  });

  it('draw a budget of lines, cutting the file it ends in', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ line: i + 1, text: '' }));
    const files = [
      { path: '/a', lines: lines(3) },
      { path: '/b', lines: lines(4) },
      { path: '/c', lines: lines(2) },
    ];
    const { shown, hidden } = shownFiles(files, 5);
    expect(shown.map((file) => [file.path, file.lines.length])).toEqual([
      ['/a', 3],
      ['/b', 2],
    ]);
    expect(hidden).toBe(4);
    expect(shownFiles(files, 100)).toEqual({ shown: files, hidden: 0 });
  });
});

describe('what the tab shows', () => {
  it('shows a path below the folder searched, composed as typed', () => {
    expect(relativeTo('/srv/app', '/srv/app/src/a.ts')).toBe('src/a.ts');
    expect(relativeTo('/srv/app/', '/srv/app/src/a.ts')).toBe('src/a.ts');
    expect(relativeTo('/', '/etc/hosts')).toBe('etc/hosts');
    expect(relativeTo('/srv/app', '/srv/apple/a.ts')).toBe('/srv/apple/a.ts');
    expect(relativeTo('C:\\Users\\u', 'C:\\Users\\u\\docs\\a.txt')).toBe('docs\\a.txt');
    const nfd = '\u1112\u1161\u11ab\u1100\u1173\u11af';
    expect(shownParts('/r', `/r/문서/${nfd}.txt`)).toEqual({ folder: '문서/', name: '한글.txt' });
    expect(shownParts('/r', '/r/a.txt')).toEqual({ folder: '', name: 'a.txt' });
  });

  it('finds the folder of a file for the file view', () => {
    expect(folderOf('/srv/app/a.ts')).toEqual({ folder: '/srv/app', name: 'a.ts' });
    expect(folderOf('/a.ts')).toEqual({ folder: '/', name: 'a.ts' });
    expect(folderOf('C:\\a.txt')).toEqual({ folder: 'C:\\', name: 'a.txt' });
    expect(folderOf('C:\\Users\\a.txt')).toEqual({ folder: 'C:\\Users', name: 'a.txt' });
  });

  it('says where .gitignore is not applied', () => {
    expect(ignoreNote('local', 'name')).toBeNull();
    expect(ignoreNote('server', 'name')).toMatch(/^서버에서 .*\.gitignore를 적용하지 않고/);
    expect(ignoreNote('wsl', 'name')).toMatch(/^WSL에서/);
    // A content search applies it with rg, which the server names once it has started.
    expect(ignoreNote('local', 'content')).toBeNull();
    expect(ignoreNote('server', 'content')).toBeNull();
    expect(ignoreNote('server', 'content', 'rg')).toBeNull();
    expect(ignoreNote('server', 'content', 'grep')).toBe(
      '이 서버에는 rg가 없어 .gitignore를 적용하지 않습니다.',
    );
    expect(ignoreNote('wsl', 'content', 'busybox')).toBe(
      '이 배포판에는 rg가 없어 .gitignore를 적용하지 않습니다.',
    );
  });

  it('counts, and says when the limit or unreadable folders cut the result short', () => {
    expect(summaryText({ status: 'idle' }, defaultOptions, 'name')).toBe('');
    expect(summaryText(running, defaultOptions, 'name')).toBe('찾는 중… 0개');
    const done = (more: object) =>
      summaryText(
        play([
          {
            kind: 'done',
            count: 5000,
            lines: 0,
            limited: false,
            skipped: 0,
            gitignore: true,
            ...more,
          },
        ]),
        defaultOptions,
        'name',
      );
    expect(done({})).toBe('5,000개');
    expect(done({ limited: true })).toBe('5,000개 · 상한 5,000개에서 멈췄습니다');
    expect(done({ skipped: 2, gitignore: false })).toBe(
      '5,000개 · 읽지 못한 항목 2개 · .gitignore 미적용',
    );
    expect(done({ count: 0 })).toBe('찾은 파일이 없습니다');
    // With ignored files included on purpose there is nothing to point out.
    const all = play([
      { kind: 'done', count: 1, lines: 0, limited: false, skipped: 0, gitignore: false },
    ]);
    expect(summaryText(all, { ...defaultOptions, includeIgnored: true }, 'name')).toBe('1개');
    expect(summaryText(stopped(running), defaultOptions, 'name')).toBe(
      '중지했습니다. 지금까지 0개',
    );
  });

  it('counts files and lines of a content search, and says what its tool leaves in', () => {
    const found: SearchEvent = {
      kind: 'matches',
      files: [{ path: '/r/a', lines: [{ line: 1, text: 'x' }] }],
    };
    expect(summaryText(play([found]), defaultOptions, 'content')).toBe('찾는 중… 파일 1개');
    expect(summaryText(stopped(play([found])), defaultOptions, 'content')).toBe(
      '중지했습니다. 지금까지 파일 1개',
    );
    const done = (events: SearchEvent[], more: object = {}) =>
      summaryText(
        play([
          ...events,
          {
            kind: 'done',
            count: 500,
            lines: 5000,
            limited: true,
            skipped: 2,
            gitignore: true,
            ...more,
          },
        ]),
        defaultOptions,
        'content',
      );
    expect(done([])).toBe(
      '파일 500개 · 줄 5,000개 · 상한(파일 500개·줄 5,000개)에서 멈췄습니다 · 읽지 못했거나 너무 큰 파일 2개',
    );
    const plain = { limited: false, skipped: 0, gitignore: false };
    expect(done([{ kind: 'tool', tool: 'grep' }], plain)).toBe(
      '파일 500개 · 줄 5,000개 · rg가 없어 .gitignore 미적용',
    );
    expect(done([{ kind: 'tool', tool: 'busybox' }], plain)).toBe(
      '파일 500개 · 줄 5,000개 · rg가 없어 .gitignore 미적용 · 이진 파일의 줄이 섞일 수 있음',
    );
    expect(done([], { ...plain, count: 0, lines: 0, gitignore: true })).toBe(
      '찾은 내용이 없습니다',
    );
  });
});
