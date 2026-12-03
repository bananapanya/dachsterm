// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { atShellPrompt, HookEchoFilter, ReplayHookScrubber } from './directoryHook';

const marker = '\x1b]1337;DachsTermReady=abc\x07';
const echoStart = 'DachsTermHookabc';
const started = () => {
  const filter = new HookEchoFilter();
  filter.begin(marker, echoStart);
  return filter;
};

describe('atShellPrompt', () => {
  it('accepts common prompts', () => {
    for (const prompt of ['mesim@SNOOPY-PC:/app/mesim$ ', 'root@host:~# ', 'host% ', '❯ ', 'bash$'])
      expect(atShellPrompt(prompt)).toBe(true);
  });
  it('rejects typed input, questions and running output', () => {
    for (const text of ['user@host:~$ ls', 'Password: ', 'Select an option: ', '', 'loading'])
      expect(atShellPrompt(text)).toBe(false);
  });
});

describe('HookEchoFilter', () => {
  it('passes output through until the hook is typed', () => {
    const filter = new HookEchoFilter();
    expect(filter.active).toBe(false);
    expect(filter.push('motd')).toBe('motd');
  });
  it('drops the echo and redraws the prompt in place when the marker arrives', () => {
    const filter = started();
    expect(filter.push(` : ${echoStart}; if [ -n "$BASH_VERSION" ]; then ...\r\n`)).toBe('');
    expect(filter.push(`${marker}\x1b]1337;CurrentDir=/app\x07user$ `)).toBe(
      ' : \r\x1b[2K\x1b]1337;CurrentDir=/app\x07user$ ',
    );
    expect(filter.active).toBe(false);
    expect(filter.push('next')).toBe('next');
  });
  it('finds a marker split across output frames', () => {
    const filter = started();
    expect(filter.push(`${echoStart} echo\x1b]1337;DachsTerm`)).toBe('');
    expect(filter.push('Ready=abc\x07$ ')).toBe('\r\x1b[2K$ ');
  });
  it('does not treat the echoed command text as the marker', () => {
    const filter = started();
    expect(filter.push("printf '\\033]1337;DachsTermReady=abc\\007'")).toBe('');
    expect(filter.active).toBe(true);
  });
  it('keeps output from a command that ran just before the hook', () => {
    const filter = started();
    expect(filter.push('NATIVE_OK\r\nuser$ ')).toBe('');
    expect(filter.push(` : ${echoStart}; hook\r\n${marker}user$ `)).toBe(
      'NATIVE_OK\r\nuser$  : \r\x1b[2Kuser$ ',
    );
  });
  it('shows everything rather than lose output when the echo cannot be located', () => {
    const filter = started();
    expect(filter.push(`styled echo${marker}user$ `)).toBe('styled echouser$ ');
  });
  it('returns held output when the marker never arrives, so nothing is lost', () => {
    const filter = started();
    filter.push('syntax error');
    expect(filter.flush()).toBe('syntax error');
    expect(filter.active).toBe(false);
  });
  it('releases output instead of holding it without limit', () => {
    const filter = started();
    const large = 'x'.repeat(70000);
    expect(filter.push(large)).toBe(large);
    expect(filter.active).toBe(false);
  });
});

describe('ReplayHookScrubber', () => {
  const echo =
    " : DachsTermHook1a2b3c4d; __dachs_hook; printf '\\033]1337;DachsTermReady=1a2b3c4d\\007'\r\n";
  const marker = '\x1b]1337;DachsTermReady=1a2b3c4d\x07';
  const replay = `old output\r\nuser@host:~$${echo}${marker}user@host:~$ `;

  it('drops the hook echo a new window replays, as the live filter did', () => {
    const scrubber = new ReplayHookScrubber();
    const shown = scrubber.push(replay) + scrubber.flush();
    // What was typed before the echo's first word is wiped with the line, as on the live screen.
    expect(shown).toBe('old output\r\nuser@host:~$ : \r\x1b[2Kuser@host:~$ ');
    expect(shown).not.toContain('DachsTerm');
  });

  it('finds an echo cut across replayed frames, wherever the cut falls', () => {
    for (let cut = 1; cut < replay.length; cut++) {
      const scrubber = new ReplayHookScrubber();
      const shown = scrubber.push(replay.slice(0, cut)) + scrubber.push(replay.slice(cut));
      expect(shown + scrubber.flush(), String(cut)).not.toContain('DachsTerm');
    }
  });

  it('keeps output with no hook, and an echo whose marker never came', () => {
    const scrubber = new ReplayHookScrubber();
    expect(scrubber.push('plain text')).toBe('plain text');
    // A tail that may begin an echo waits for the next frame, and comes out at the end.
    expect(scrubber.push(' Dachs')).toBe(' ');
    expect(scrubber.push('hund')).toBe('Dachshund');
    expect(scrubber.push(' DachsTerm')).toBe(' ');
    expect(scrubber.flush()).toBe('DachsTerm');
    const failed = new ReplayHookScrubber();
    const text = `$${echo}error\r\n$ `;
    expect(failed.push(text) + failed.flush()).toBe(text);
  });
});
