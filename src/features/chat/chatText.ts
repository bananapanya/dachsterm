import { tr } from '../../lib/i18n';
import type { ChatProgram } from './chatPlaces';
import type { ChatState } from './chatState';

/** How a chat's values read on screen and on the clipboard. Kept apart from the event reducer. */

/** The model's name for the composer: what the user just picked, else what the agent runs. */
export function modelLabel(state: ChatState) {
  const { models } = state.offers;
  if (state.chosen) return models.find((m) => m.value === state.chosen)?.label ?? state.chosen;
  // A model choice's hint is the full name it stands for. `default` stands for one of the others.
  const named =
    models.find((m) => m.hint === state.model && m.value !== 'default') ??
    models.find((m) => m.hint === state.model);
  return named?.label ?? state.model;
}

/**
 * The commands that answer what follows `/`, while the draft is only a command: those whose name
 * starts with it first, then those with it inside the name, then those that say it in their
 * description. All of them: the list scrolls.
 */
export function commandMatches(state: ChatState, draft: string) {
  const typed = /^\/(\S*)$/.exec(draft);
  if (!typed) return [];
  const word = typed[1].toLowerCase();
  const rank = (c: { value: string; detail: string }) => {
    const name = c.value.toLowerCase();
    if (name.startsWith(word)) return 0;
    if (name.includes(word)) return 1;
    return c.detail.toLowerCase().includes(word) ? 2 : 3;
  };
  return state.offers.commands
    .map((command, at) => ({ command, at, rank: rank(command) }))
    .filter((c) => c.rank < 3)
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((c) => c.command);
}

/** Tokens as people read them: 980, 25.2k, 1.2M. */
export function tokenText(tokens: number) {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}M`;
}

/** The permission modes offered, in the agent's names, with what each means for this chat. */
export const permissionModes: { value: string; label: string; detail: string; risky?: true }[] = [
  {
    value: 'default',
    get label() {
      return tr('chat.chatText.default');
    },
    get detail() {
      return tr('chat.chatText.actionsRequiringApprovalSuchAs');
    },
  },
  {
    value: 'acceptEdits',
    get label() {
      return tr('chat.chatText.editAutoApprove');
    },
    get detail() {
      return tr('chat.chatText.fileEditingWillProceedWithout');
    },
  },
  {
    value: 'plan',
    get label() {
      return tr('chat.chatText.plan');
    },
    get detail() {
      return tr('chat.chatText.onlyReadsAndSuggestsPlans');
    },
  },
  {
    value: 'auto',
    get label() {
      return tr('chat.chatText.auto');
    },
    get detail() {
      return tr('chat.chatText.safeActionsAreHandledAutomatically');
    },
  },
  {
    value: 'bypassPermissions',
    get label() {
      return tr('chat.chatText.skipPermissionChecks');
    },
    get detail() {
      return tr('chat.chatText.modifyAndExecuteFilesWithout');
    },
    risky: true,
  },
];

/** Codex's modes: its sandbox and who answers approvals (design §3). */
const codexModes: typeof permissionModes = [
  {
    value: 'default',
    get label() {
      return tr('chat.chatText.default');
    },
    get detail() {
      return tr('chat.chatText.modifyFilesDirectlyInThe');
    },
  },
  {
    value: 'readOnly',
    get label() {
      return tr('chat.chatText.readOnly');
    },
    get detail() {
      return tr('chat.chatText.doNotModifyFilesPrompt');
    },
  },
  {
    value: 'auto',
    get label() {
      return tr('chat.chatText.auto');
    },
    get detail() {
      return tr('chat.chatText.actionsRequiringApprovalAreDetermined');
    },
  },
  {
    value: 'bypassPermissions',
    get label() {
      return tr('chat.chatText.skipPermissionChecks');
    },
    get detail() {
      return tr('chat.chatText.modifyAndExecuteFilesWithoutPrompting');
    },
    risky: true,
  },
];

/** The permission modes the chat's agent offers. */
export const modesOf = (program: ChatProgram) =>
  program === 'codex' ? codexModes : permissionModes;

/** A mode by its value. The two agents give a shared value the same meaning and label. */
export const modeOf = (mode: string) =>
  permissionModes.find((m) => m.value === mode) ?? codexModes.find((m) => m.value === mode);

export const modeLabel = (mode: string) => modeOf(mode)?.label ?? mode;

const effortNames: Record<string, string> = {
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
  ultra: 'Ultra',
};
export const effortLabel = (level: string) => effortNames[level] ?? level;

/** What a level means for the turn, in a few words. Empty for one the chat has no words for. */
export function effortDetail(level: string) {
  switch (level) {
    case 'none':
      return tr('chat.chatText.effortNone');
    case 'minimal':
      return tr('chat.chatText.effortMinimal');
    case 'low':
      return tr('chat.chatText.effortLow');
    case 'medium':
      return tr('chat.chatText.effortMedium');
    case 'high':
      return tr('chat.chatText.effortHigh');
    case 'xhigh':
      return tr('chat.chatText.effortXhigh');
    case 'max':
    case 'ultra':
      return tr('chat.chatText.effortMax');
    default:
      return '';
  }
}

/** The effort levels the model in use takes. */
export function effortLevels(state: ChatState) {
  const { models } = state.offers;
  const current =
    models.find((m) => m.value === state.chosen) ??
    models.find((m) => m.hint === state.model && m.value !== 'default') ??
    models.find((m) => m.hint === state.model);
  return current?.levels ?? [];
}

export const limitLabel = (name: string) =>
  name === 'five_hour'
    ? tr('chat.chatText.5Hours')
    : name === 'seven_day'
      ? tr('chat.chatText.7Days')
      : name;

const two = (n: number) => String(n).padStart(2, '0');

/** When a usage window starts over, as a short phrase. */
export function resetText(resetsAt: string, now = Date.now()) {
  const at = /^\d+$/.test(resetsAt) ? Number(resetsAt) * 1000 : Date.parse(resetsAt);
  if (!Number.isFinite(at)) return '';
  const minutes = Math.max(0, Math.round((at - now) / 60000));
  if (minutes < 60) return tr('chat.chatText.minutesUntilReset', { minutes });
  if (minutes < 24 * 60)
    return tr('chat.chatText.hoursMinutesUntilReset', {
      value1: Math.floor(minutes / 60),
      value2: minutes % 60,
    });
  const date = new Date(at);
  return tr('chat.chatText.untilReset', {
    value1: date.getMonth() + 1,
    value2: date.getDate(),
    value3: two(date.getHours()),
    value4: two(date.getMinutes()),
  });
}

/** A length of time as people say it: seconds, then minutes and seconds. */
export function durationText(seconds: number) {
  if (seconds < 60) return tr('chat.runGraph.seconds', { seconds });
  return tr('chat.runGraph.minutesSeconds', {
    minutes: Math.floor(seconds / 60),
    seconds: seconds % 60,
  });
}

export const costText = (usd: number) => `$${usd < 1 ? usd.toFixed(3) : usd.toFixed(2)}`;

/** The conversation as Markdown, for the clipboard. Tool output is left out; its line stays. */
export function chatTranscript(state: ChatState) {
  return state.items
    .flatMap((item) => {
      switch (item.kind) {
        case 'user':
          return [
            tr('chat.chatText.me', {
              text: item.text,
              value2: item.files.length
                ? tr('chat.chatText.attachment', { value1: item.files.join(', ') })
                : '',
            }),
          ];
        case 'agent':
          return [item.text];
        case 'tool':
          return [`- \`${item.name}\` ${item.summary}`.trimEnd()];
        case 'notice':
          return [`> ${item.text.replace(/\n/g, '\n> ')}`];
        case 'thinking':
          return [];
      }
    })
    .join('\n\n');
}

const editTools = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * What "allow for this chat" covers: every file edit, the same command again, or the same tool.
 * The agent's own way of widening a permission did not hold in this mode (AC.5 measurement), so
 * the app remembers it for the chat instead. A command summary ending in `…` left lines or a long
 * tail out, and a later command with the same start could differ there: it is never remembered.
 */
export function approvalScope(tool: string, summary: string): string | null {
  if (editTools.has(tool)) return 'edit';
  if (tool === 'Bash') return summary.endsWith('…') ? null : `Bash ${summary}`;
  return tool;
}

/** How a card names what "allow for this chat" will cover. */
export function scopeText(tool: string) {
  if (editTools.has(tool)) return tr('chat.chatText.fileEditingIsDisabledIn');
  if (tool === 'Bash') return tr('chat.chatText.commandExecutionIsDisabledIn');
  return tr('chat.chatText.isDisabledForPromptingIn', { tool });
}
