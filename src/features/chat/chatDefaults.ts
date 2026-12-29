import type { Profile } from '../../lib/ipc';
import { storedValue } from '../../lib/storedValue';
import { chatPrograms, type ChatProgram } from './chatPlaces';
import { modesOf } from './chatText';
import type { ChatChoice } from './chatTypes';

/**
 * The app-wide chat settings (AC.6, design §3): what a double-click on a saved session opens, and
 * what a new chat of each agent starts with. The agent a new chat runs stays the launcher's choice
 * (`dachsterm.chatLaunch`), which the settings screen shows too.
 */
export type ChatOpenAs = 'terminal' | 'chat';
/** Empty leaves the agent's own setting: its default mode, model or effort. */
export type ChatStart = {
  mode: string;
  model: string;
  effort: string;
  /** `claude`'s output style (AC.14). */
  style?: string;
};
export type ChatDefaults = { openAs: ChatOpenAs; start: Record<ChatProgram, ChatStart> };

export const chatDefaultsKey = 'dachsterm.chatDefaults';
export const plainStart: ChatStart = { mode: '', model: '', effort: '' };
export const defaultChatDefaults: ChatDefaults = {
  openAs: 'terminal',
  start: { claude: plainStart, codex: plainStart },
};

/** The names the backend takes (`chat/claude.rs`, `chat/codex.rs`); `claude` also has `[1m]`. */
const modelNames: Record<ChatProgram, RegExp> = {
  claude: /^[A-Za-z0-9._\-[\]]{1,64}$/,
  codex: /^[A-Za-z0-9._-]{1,64}$/,
};
const effortName = /^[a-z]{1,16}$/;
/** An output style's name as the backend takes it: the agent's own, or a file's in any script. */
const styleName = (style: string) =>
  !!style.trim() && style.length <= 100 && !/\p{Cc}/u.test(style);

function startOf(program: ChatProgram, value: unknown): ChatStart {
  if (!value || typeof value !== 'object') return plainStart;
  const { mode, model, effort, style } = value as Record<string, unknown>;
  const text = (v: unknown, fine: (s: string) => boolean) =>
    typeof v === 'string' && fine(v) ? v : '';
  return {
    mode: text(mode, (m) => modesOf(program).some((o) => o.value === m)),
    model: text(model, (m) => modelNames[program].test(m)),
    effort: text(effort, (e) => effortName.test(e)),
    ...(program === 'claude' && text(style, styleName) ? { style: style as string } : {}),
  };
}

/** Reads what was saved, dropping whatever does not check out. */
export function readChatDefaults(): ChatDefaults {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(chatDefaultsKey) ?? 'null');
    if (!saved || typeof saved !== 'object') return defaultChatDefaults;
    const { openAs, start } = saved as Record<string, unknown>;
    const byProgram = (start && typeof start === 'object' ? start : {}) as Record<string, unknown>;
    return {
      openAs: openAs === 'chat' ? 'chat' : 'terminal',
      start: Object.fromEntries(chatPrograms.map((p) => [p, startOf(p, byProgram[p])])) as Record<
        ChatProgram,
        ChatStart
      >,
    };
  } catch {
    // Blocked storage or a damaged value: sessions open as terminals and agents as they are.
    return defaultChatDefaults;
  }
}

const defaults = storedValue(chatDefaultsKey, readChatDefaults);
export const chatDefaults = defaults.get;
export const saveChatDefaults = defaults.set;
export const useChatDefaults = defaults.use;

/** What a new chat of `program` starts with, with the mode the start screen chose, if any. */
export const startOfChat = (program: ChatProgram, mode?: string): ChatStart => {
  const start = chatDefaults().start[program];
  return mode ? { ...start, mode } : start;
};

/** Whether a double-click opens the session as a chat. Only an SSH session can be one. */
export const opensAsChat = (
  profile: Pick<Profile, 'protocol' | 'openAs'>,
  saved: ChatDefaults = chatDefaults(),
) => (profile.protocol ?? 'ssh') === 'ssh' && (profile.openAs ?? saved.openAs) === 'chat';

/**
 * The models `codex` listed in its last chat (`model/list`), for the settings' model list. Codex
 * has no fixed names to offer before a chat has run; `claude`'s come from its `--help` instead.
 */
export type KnownModel = { value: string; label: string; levels: string[] };
export const chatModelsKey = 'dachsterm.chatModels';
const maxModels = 50;

function known(value: unknown): KnownModel | null {
  if (!value || typeof value !== 'object') return null;
  const { value: name, label, levels } = value as Record<string, unknown>;
  if (typeof name !== 'string' || !modelNames.codex.test(name)) return null;
  return {
    value: name,
    label: typeof label === 'string' && label.length <= 100 ? label : name,
    levels: Array.isArray(levels)
      ? levels.filter((l): l is string => typeof l === 'string' && effortName.test(l))
      : [],
  };
}

export function readKnownModels(): KnownModel[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(chatModelsKey) ?? '[]');
    return Array.isArray(saved) ? saved.flatMap((m) => known(m) ?? []).slice(0, maxModels) : [];
  } catch {
    // Not remembered: the settings offer the agent's default only.
    return [];
  }
}

const models = storedValue(chatModelsKey, readKnownModels);
export const useKnownModels = models.use;

/** Keeps what a `codex` chat offered. Same list, no write. */
export function rememberModels(offered: ChatChoice[]) {
  const next = offered.flatMap((m) => known(m) ?? []).slice(0, maxModels);
  if (next.length && JSON.stringify(next) !== JSON.stringify(models.get())) models.set(next);
}

/** The output styles `claude` listed in its last chat, for the settings' list (AC.14). */
export const chatStylesKey = 'dachsterm.chatStyles';
const maxStyles = 50;
const styleNames = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((s): s is string => typeof s === 'string' && styleName(s)).slice(0, maxStyles)
    : [];

export function readKnownStyles(): string[] {
  try {
    return styleNames(JSON.parse(localStorage.getItem(chatStylesKey) ?? '[]'));
  } catch {
    // Not remembered: the settings offer the agent's default only.
    return [];
  }
}

const styles = storedValue(chatStylesKey, readKnownStyles);
export const useKnownStyles = styles.use;

/** Keeps what a `claude` chat offered. Same list, no write. */
export function rememberStyles(offered: string[] = []) {
  const next = styleNames(offered);
  if (next.length && JSON.stringify(next) !== JSON.stringify(styles.get())) styles.set(next);
}
