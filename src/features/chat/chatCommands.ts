import { tr } from '../../lib/i18n';
import type { ChatProgram } from './chatPlaces';
import type { ChatState } from './chatState';
import { commandMatches, effortLevels } from './chatText';
import type { ChatChoice } from './chatTypes';

/** What the chat itself does for a `/` command, besides the agent's own commands (AC.14). */
export type AppCommandId =
  | 'new'
  | 'clear'
  | 'model'
  | 'effort'
  | 'permissions'
  | 'view'
  | 'folder'
  | 'branch'
  | 'context'
  | 'usage'
  | 'agents'
  | 'find'
  | 'copy'
  | 'settings';

/** What decides which commands there are. */
export type CommandSource = {
  chat: ChatState;
  program: ChatProgram;
  /** The chat's folder is in a repository. */
  git: boolean;
  /** The chat is a tab of the main window, which has other tabs and the app's settings. */
  tab: boolean;
};

type AppCommand = {
  id: AppCommandId;
  title: () => string;
  /** The agent's own command for the same thing, which its own screen would answer. */
  instead?: string;
  can: (source: CommandSource) => boolean;
};

const idle = ({ chat }: CommandSource) => chat.phase === 'ready' || chat.phase === 'ended';
const reached = ({ chat }: CommandSource) => chat.phase === 'ready' || chat.phase === 'working';

const appCommands: AppCommand[] = [
  { id: 'new', title: () => tr('chat.chatCommands.new'), can: (s) => s.tab },
  { id: 'clear', title: () => tr('chat.chatCommands.clear'), can: (s) => s.tab && idle(s) },
  {
    id: 'model',
    title: () => tr('chat.chatCommands.model'),
    can: (s) => reached(s) && s.chat.offers.models.length > 0,
  },
  {
    id: 'effort',
    title: () => tr('chat.chatCommands.effort'),
    can: (s) =>
      reached(s) &&
      (effortLevels(s.chat).length > 0 || (s.program === 'claude' && !!s.chat.account)),
  },
  {
    id: 'permissions',
    title: () => tr('chat.chatCommands.permissions'),
    can: (s) => reached(s) && !!s.chat.permissionMode,
  },
  {
    id: 'view',
    title: () => tr('chat.chatCommands.view'),
    instead: 'output-style',
    can: () => true,
  },
  { id: 'folder', title: () => tr('chat.chatCommands.folder'), can: reached },
  { id: 'branch', title: () => tr('chat.chatCommands.branch'), can: (s) => reached(s) && s.git },
  {
    id: 'context',
    title: () => tr('chat.chatCommands.context'),
    can: (s) => reached(s) && !!s.chat.context,
  },
  {
    id: 'usage',
    title: () => tr('chat.chatCommands.usage'),
    can: (s) => reached(s) && s.chat.limits.length > 0,
  },
  {
    id: 'agents',
    title: () => tr('chat.chatCommands.agents'),
    can: (s) => reached(s) && !!s.chat.account,
  },
  {
    id: 'find',
    title: () => tr('chat.chatCommands.find'),
    can: (s) => s.chat.items.length > 0,
  },
  {
    id: 'copy',
    title: () => tr('chat.chatCommands.copy'),
    can: (s) => s.chat.items.length > 0,
  },
  {
    id: 'settings',
    title: () => tr('chat.chatCommands.settings'),
    instead: 'config',
    can: (s) => s.tab,
  },
];

/** A row of the `/` list: the app's command, run at once, or the agent's, put in the prompt box. */
export type CommandRow =
  { by: 'app'; id: AppCommandId; title: string } | { by: 'agent'; command: ChatChoice };

/** How well a command answers `word`: by the start of its name, inside it, or by its words. */
function rankOf(word: string, names: string[], words: string) {
  if (names.some((name) => name.startsWith(word))) return 0;
  if (names.some((name) => name.includes(word))) return 1;
  return words.toLowerCase().includes(word) ? 2 : 3;
}

/**
 * The commands for a draft that is only `/…`: the app's together and the agent's together, first
 * the ones with the better answer, and the app's when both are as good. The app's own command
 * stands for the agent's of the same name, which in a chat has no screen to show.
 */
export function commandRows(source: CommandSource, draft: string, max = 50): CommandRow[] {
  const typed = /^\/(\S*)$/.exec(draft);
  if (!typed) return [];
  const word = typed[1].toLowerCase();
  const can = appCommands.filter((c) => c.can(source));
  const app = can
    .map((c) => {
      const title = c.title();
      return { c, title, rank: rankOf(word, [c.id, ...(c.instead ? [c.instead] : [])], title) };
    })
    .filter((c) => c.rank < 3)
    .sort((a, b) => a.rank - b.rank);
  const covered = new Set<string>(can.flatMap((c) => [c.id, c.instead ?? c.id]));
  const agent = commandMatches(source.chat, draft)
    .filter((c) => !covered.has(c.value))
    .slice(0, max);
  const best = agent.length ? rankOf(word, [agent[0].value.toLowerCase()], agent[0].detail) : 3;
  const ours = app.map(({ c, title }): CommandRow => ({ by: 'app', id: c.id, title }));
  const theirs = agent.map((command): CommandRow => ({ by: 'agent', command }));
  return app.length && app[0].rank <= best ? [...ours, ...theirs] : [...theirs, ...ours];
}
