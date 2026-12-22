import { describe, expect, it } from 'vitest';
import { editLines, linesOf } from './chatDiff';
import {
  branchChoices,
  branchNameFits,
  choiceKey,
  chosenIndex,
  folderLabel,
  gitOf,
  samePath,
  steppedIndex,
  type GitRefs,
} from './chatGit';
import { mentionAt, mentionMatches, mentionText, withMention } from './chatMention';
import {
  applyChatEvent,
  initialChat,
  rewindable,
  withRewound,
  withSent,
  type ChatState,
} from './chatState';
import { commandMatches, effortDetail } from './chatText';
import { bodyIsProse, toolIcon, toolKind, toolLabel } from './chatTools';

const ready: ChatState = { ...initialChat, phase: 'ready' };

describe('an edit as lines', () => {
  it('keeps what stays and marks only what changes', () => {
    const diff = editLines('a\nb\nc', 'a\nB\nc');
    expect(diff.lines).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'same', text: 'c' },
    ]);
    expect([diff.added, diff.removed]).toEqual([1, 1]);
  });

  it('shows a new file as lines that come, and an emptied one as lines that go', () => {
    expect(editLines('', 'x\ny').lines.map((l) => l.kind)).toEqual(['add', 'add']);
    expect(editLines('x', '')).toMatchObject({ added: 0, removed: 1 });
  });

  it('folds a long run that stays into one gap, and drops gaps at the ends', () => {
    const same = Array.from({ length: 9 }, (_, i) => `s${i}`);
    const before = ['x', ...same, 'y'].join('\n');
    const after = ['X', ...same, 'Y'].join('\n');
    const kinds = editLines(before, after).lines.map((l) => l.kind);
    expect(kinds).toEqual(['del', 'add', 'same', 'same', 'gap', 'same', 'same', 'del', 'add']);
    const ends = editLines([...same, 'y'].join('\n'), [...same, 'Y'].join('\n')).lines;
    expect(ends.map((l) => l.kind)).toEqual(['same', 'same', 'del', 'add']);
  });

  it('shows the mark between the places one call edits as a gap', () => {
    const lines = editLines('a\n⋯\nb', 'A\n⋯\nB').lines;
    expect(lines.map((l) => l.kind)).toEqual(['del', 'add', 'gap', 'del', 'add']);
  });

  it('counts a last line once, whether or not a line break ends it', () => {
    // Nearly every file written ends in a line break, which begins no further line.
    expect(editLines('', 'a\nb\n')).toMatchObject({ added: 2, removed: 0 });
    expect(editLines('x\n', '')).toMatchObject({ added: 0, removed: 1 });
    expect(editLines('a\nb\n', 'a\nc\n').lines).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'c' },
    ]);
    // An empty line inside the text is one.
    expect(editLines('', 'a\n\nb')).toMatchObject({ added: 3 });
  });

  it('works an edit out once for every place that shows it', () => {
    const edit = { path: 'a.ts', before: 'a', after: 'b' };
    expect(linesOf(edit)).toBe(linesOf(edit));
    expect(linesOf(edit)).toEqual(editLines('a', 'b'));
  });

  it('does not compare two sides too large to', () => {
    const many = (prefix: string) => Array.from({ length: 700 }, (_, i) => prefix + i).join('\n');
    expect(editLines(many('a'), many('b'))).toMatchObject({ added: 700, removed: 700 });
  });
});

describe('naming a file with @', () => {
  it('finds the name being typed at the caret', () => {
    expect(mentionAt('fix @src/ma', 11)).toEqual({ from: 4, word: 'src/ma' });
    expect(mentionAt('@', 1)).toEqual({ from: 0, word: '' });
    expect(mentionAt('see @"my fi', 11)).toEqual({ from: 4, word: 'my fi' });
    // An address, a finished name, and a caret before the sign are not names being typed.
    expect(mentionAt('me@example.com', 14)).toBeNull();
    expect(mentionAt('@a.ts and', 9)).toBeNull();
    expect(mentionAt('x @a', 2)).toBeNull();
  });

  it('ranks a file name over a folder, and the letters in order last', () => {
    const files = ['src/chat/ChatPane.tsx', 'src/pane/index.ts', 'docs/panel.md', 'README.md'];
    expect(mentionMatches(files, 'pane')).toEqual([
      'docs/panel.md',
      'src/chat/ChatPane.tsx',
      'src/pane/index.ts',
    ]);
    expect(mentionMatches(files, 'chpn')).toEqual(['src/chat/ChatPane.tsx']);
    expect(mentionMatches(files, '')).toHaveLength(4);
    expect(mentionMatches(files, 'zzz')).toEqual([]);
    expect(mentionMatches(files, '', 2)).toHaveLength(2);
  });

  it('finds a Korean name however its letters are composed', () => {
    const files = ['문서/계획.md'.normalize('NFD')];
    expect(mentionMatches(files, '계획')).toHaveLength(1);
  });

  it('puts the path where the name was typed, quoted when it has a space', () => {
    expect(withMention('fix @ma now', 4, 7, 'src/main.ts')).toEqual({
      text: 'fix @src/main.ts now',
      caret: 17,
    });
    expect(mentionText('my docs/a b.md')).toBe('@"my docs/a b.md"');
  });

  it('replaces the whole name the caret stands in, not only what is before it', () => {
    // The caret after `@src/ma`, with `in.ts` still behind it.
    expect(withMention('see @src/main.ts now', 4, 11, 'src/main.tsx').text).toBe(
      'see @src/main.tsx now',
    );
    // A quoted name goes up to the quote that closes it; one not closed keeps what follows.
    expect(withMention('see @"my no" now', 4, 9, 'docs/my notes.md').text).toBe(
      'see @"docs/my notes.md" now',
    );
    expect(withMention('see @"my and more', 4, 9, 'docs/my notes.md').text).toBe(
      'see @"docs/my notes.md" and more',
    );
  });
});

describe('a chat folder and its branches', () => {
  const refs: GitRefs = {
    root: '/w/app',
    worktrees: [
      { path: '/w/app/', branch: 'refs/heads/dev' },
      { path: '/w/app-fix', branch: 'refs/heads/fix' },
    ],
    refs: [
      'refs/heads/dev',
      'refs/heads/fix',
      'refs/heads/main',
      'refs/remotes/origin/HEAD',
      'refs/remotes/origin/main',
      'refs/remotes/origin/feat/x',
      'refs/tags/v1',
    ],
    truncated: false,
  };
  const git = gitOf(refs);

  it('reads the branch here, the others, and those only a remote has', () => {
    expect(git.branch).toBe('dev');
    expect(git.locals).toEqual(['dev', 'fix', 'main']);
    expect(git.remotes).toEqual(['origin/feat/x']);
    expect(git.worktrees).toEqual([{ path: '/w/app-fix', branch: 'fix' }]);
    expect(gitOf({ ...refs, worktrees: [{ path: '/w/app', branch: null }] }).branch).toBeNull();
  });

  it('lists the current branch first and what another worktree holds as taken', () => {
    expect(branchChoices(git, '')).toEqual([
      { kind: 'local', name: 'dev', current: true, elsewhere: false },
      { kind: 'local', name: 'fix', current: false, elsewhere: true },
      { kind: 'local', name: 'main', current: false, elsewhere: false },
      { kind: 'remote', name: 'origin/feat/x', branch: 'feat/x' },
    ]);
  });

  it('offers a new branch only for a name that is free and fits', () => {
    expect(branchChoices(git, 'feat/y')).toEqual([{ kind: 'create', name: 'feat/y' }]);
    expect(branchChoices(git, 'main').some((c) => c.kind === 'create')).toBe(false);
    expect(branchChoices(git, 'feat/x').map((c) => c.kind)).toEqual(['remote']);
    expect(branchChoices(git, 'a b')).toEqual([]);
    for (const bad of ['-x', 'a..b', 'a/', 'a.lock', 'a~1', 'a:b', 'a b'])
      expect(branchNameFits(bad), bad).toBe(false);
    expect(branchNameFits('기능/새-브랜치')).toBe(true);
  });

  it('takes on Enter the branch that was named, never silently the current one', () => {
    const typed = (word: string, picked: string | null = null) => {
      const choices = branchChoices(git, word);
      return choices[chosenIndex(choices, picked, word)];
    };
    // Nothing typed: the current branch, which Enter leaves alone.
    expect(typed('')).toMatchObject({ name: 'dev', current: true });
    // `d` is in the current `dev`, which is listed first; the first branch to switch to is taken.
    const here = gitOf({ ...refs, refs: [...refs.refs, 'refs/heads/dev-2'] });
    const choices = branchChoices(here, 'dev');
    expect(choices.map((c) => c.name)).toEqual(['dev', 'dev-2']);
    expect(choices[chosenIndex(choices, null, 'dev')].name).toBe('dev-2');
    // A name typed in full wins over one it is only part of.
    const more = gitOf({ ...refs, refs: ['refs/heads/a-main', ...refs.refs] });
    const named = branchChoices(more, 'main');
    expect(named.map((c) => c.name)).toEqual(['a-main', 'main']);
    expect(named[chosenIndex(named, null, 'main')].name).toBe('main');
    expect(typed('feat/x')).toMatchObject({ kind: 'remote', branch: 'feat/x' });
    // A row the arrow keys chose stays chosen while it is listed, wherever it moved to.
    expect(typed('', 'local:main')).toMatchObject({ name: 'main' });
    expect(typed('ma', 'local:fix')).toMatchObject({ name: 'main' });
  });

  it('walks with the arrow keys past the branches that cannot be switched to', () => {
    const choices = branchChoices(git, '');
    const names = (at: number, down: boolean) => choices[steppedIndex(choices, at, down)].name;
    // dev (current) and fix (another worktree) are passed over.
    expect(names(0, true)).toBe('main');
    expect(names(2, true)).toBe('origin/feat/x');
    expect(names(3, true)).toBe('main');
    expect(names(0, false)).toBe('origin/feat/x');
    expect(choiceKey(choices[3])).toBe('remote:origin/feat/x');
    // Nothing to go to: it stays.
    const fixed = branchChoices(git, 'fix');
    expect(steppedIndex(fixed, 0, true)).toBe(0);
    expect(steppedIndex([], 0, true)).toBe(0);
  });

  it('knows a Windows folder however its parts are divided', () => {
    expect(samePath('C:/Users/me/app', 'C:\\Users\\me\\app\\')).toBe(true);
    expect(samePath('/w/app/', '/w/app')).toBe(true);
    expect(samePath('/w/app', '/w/app-fix')).toBe(false);
    // On a server a backslash is a letter of the name like any other.
    expect(samePath('/w/a\\b', '/w/a/b')).toBe(false);
  });

  it('shows a long folder by its last two parts', () => {
    expect(folderLabel('/Users/me/Work/app')).toBe('…/Work/app');
    expect(folderLabel('/srv/app')).toBe('/srv/app');
    expect(folderLabel('C:\\Users\\me\\Work\\app')).toBe('…/Work/app');
  });
});

describe('a step by its tool', () => {
  it('knows the kind of the tools of both agents and of extensions', () => {
    expect(toolKind('Bash')).toBe('command');
    expect(toolKind('MultiEdit')).toBe('edit');
    expect(toolKind('TaskUpdate')).toBe('todo');
    expect(toolKind('mcp__github__create_issue')).toBe('extension');
    expect(toolKind('Unknown')).toBe('other');
    expect(toolIcon('Read')).toBe('file');
    expect(toolLabel('mcp__github__create_issue')).toBe('github · create_issue');
    expect(toolLabel('Bash')).toBe('Bash');
    expect(bodyIsProse('ExitPlanMode')).toBe(true);
    expect(bodyIsProse('Bash')).toBe(false);
  });
});

describe('what the agent shows of itself', () => {
  it('gathers what it thinks into the thinking it belongs to', () => {
    let state = applyChatEvent(ready, { kind: 'thinking', done: false }, 1000);
    state = applyChatEvent(state, { kind: 'thinkingDelta', text: '먼저 ' });
    state = applyChatEvent(state, { kind: 'thinkingDelta', text: '파일을 본다' });
    state = applyChatEvent(state, { kind: 'thinking', done: true }, 3000);
    expect(state.items).toEqual([
      { kind: 'thinking', id: 1, started: 1000, seconds: 2, text: '먼저 파일을 본다' },
    ]);
    // Thinking that is over takes no more.
    expect(applyChatEvent(state, { kind: 'thinkingDelta', text: 'x' })).toBe(state);
  });

  it('keeps its to-do list as last given, and the folder it names', () => {
    const items = [{ text: 'a', status: 'running' as const }];
    let state = applyChatEvent(ready, { kind: 'todos', items });
    expect(state.todos).toBe(items);
    state = applyChatEvent(state, { kind: 'started', session: 's', model: 'm', cwd: '/w/app' });
    expect(state.cwd).toBe('/w/app');
    // An agent that names no folder leaves the one known.
    state = applyChatEvent(state, { kind: 'started', session: 's', model: 'm', cwd: '' });
    expect(state.cwd).toBe('/w/app');
  });

  it('keeps a step with what it unfolds to, and a plan with its approval', () => {
    let state = applyChatEvent(ready, {
      kind: 'toolStarted',
      id: 't',
      name: 'Agent',
      summary: 's',
      edit: null,
      body: 'do it',
    });
    expect(state.items[0]).toMatchObject({ kind: 'tool', body: 'do it' });
    state = applyChatEvent(state, {
      kind: 'approvalAsked',
      request: 'r',
      call: '',
      tool: 'ExitPlanMode',
      summary: '',
      detail: '',
      edit: null,
      plan: '# Plan',
      questions: [],
    });
    expect(state.items[1]).toMatchObject({ kind: 'approval', plan: '# Plan' });
  });

  it('finds a command by any part of its name, then by its description', () => {
    const command = (value: string, detail = '') => ({
      value,
      label: value,
      detail,
      hint: '',
      levels: [],
    });
    const state: ChatState = {
      ...ready,
      offers: {
        ...ready.offers,
        commands: [
          command('compact', 'Shrink the context'),
          command('review'),
          command('code-review'),
        ],
      },
    };
    expect(commandMatches(state, '/re').map((c) => c.value)).toEqual(['review', 'code-review']);
    expect(commandMatches(state, '/context').map((c) => c.value)).toEqual(['compact']);
    expect(commandMatches(state, '/')).toHaveLength(3);
    expect(effortDetail('high')).not.toBe('');
    expect(effortDetail('unheard')).toBe('');
  });
});

describe('going back to before a message', () => {
  const turn = (state: ChatState, text: string, mark: string) => {
    let next = withSent(state, text);
    next = applyChatEvent(next, { kind: 'text', text: `re: ${text}` });
    next = applyChatEvent(next, { kind: 'mark', id: mark });
    return applyChatEvent(next, { kind: 'turnFinished', ok: true, detail: null });
  };
  const talked = turn(turn({ ...ready, session: 's' }, 'one', 'm1'), 'two', 'm2');

  it('remembers with each message the place the conversation was at', () => {
    const users = talked.items.filter((i) => i.kind === 'user');
    expect(users.map((u) => u.after)).toEqual(['', 'm1']);
    expect(talked.mark).toBe('m2');
    // A message read back from a log is placed the same way.
    const echoed = applyChatEvent(talked, { kind: 'userText', text: 'three' });
    expect(echoed.items.at(-1)).toMatchObject({ kind: 'user', after: 'm2' });
  });

  it('drops the message and what followed, and continues from the place before', () => {
    const second = talked.items.find((i) => i.kind === 'user' && i.text === 'two')!;
    const back = withRewound({ ...talked, todos: [{ text: 't', status: 'pending' }] }, second.id)!;
    expect(back.items.map((i) => i.kind)).toEqual(['user', 'agent']);
    expect([back.session, back.mark, back.rewound]).toEqual(['s', 'm1', true]);
    // Until the agent replies from there the chat stays gone back, whatever else comes.
    const again = applyChatEvent(back, { kind: 'started', session: 's', model: 'm', cwd: '' });
    expect([again.mark, again.rewound]).toEqual(['m1', true]);
    expect(applyChatEvent(again, { kind: 'mark', id: 'm9' })).toMatchObject({
      mark: 'm9',
      rewound: false,
    });
    // Another session has none of this one's places.
    const other = applyChatEvent(back, { kind: 'started', session: 'x', model: 'm', cwd: '' });
    expect([other.session, other.mark, other.rewound]).toEqual(['x', '', false]);
    expect(back.todos).toEqual([]);
    // The ids go on from where they were: an entry is never numbered twice.
    expect(withSent(back, 'again').items.at(-1)!.id).toBeGreaterThan(second.id);
  });

  it('starts anew from the first message, and only in a chat that began the conversation', () => {
    const first = talked.items[0];
    expect(withRewound(talked, first.id)).toMatchObject({ items: [], session: '', mark: '' });
    expect(rewindable(talked, first, true)).toBe(true);
    expect(rewindable(talked, first, false)).toBe(false);
    expect(rewindable(talked, talked.items[2], false)).toBe(true);
    // Not during a turn, and not from anything but a message of the user's.
    expect(rewindable({ ...talked, phase: 'working' }, talked.items[2], true)).toBe(false);
    expect(rewindable(talked, talked.items[1], true)).toBe(false);
    expect(withRewound(talked, talked.items[1].id)).toBeNull();
    expect(withRewound(talked, 999)).toBeNull();
  });
});
