/** What a chat is made of: the backend's events and the conversation's items. */
/** A file edit the agent asked for, cut short by the backend. `before` is empty for a new file. */
export type ChatEdit = { path: string; before: string; after: string };

/**
 * A model, command or agent the agent offers. `hint` is a command's arguments, or the full model
 * name a model choice stands for.
 */
export type ChatChoice = {
  value: string;
  label: string;
  detail: string;
  hint: string;
  /** A model's effort levels. */
  levels: string[];
};
/** A usage window: `five_hour` or `seven_day`. `resetsAt` is RFC 3339 or Unix seconds. */
export type ChatLimit = { name: string; percent: number; resetsAt: string };
export type ChatTurnUsage = {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  cost: number;
};
export type ChatContext = {
  percentage: number;
  used: number;
  max: number;
  parts: { name: string; tokens: number; free: boolean }[];
};
/** A subagent's tool call: a step of its run (AC.7). */
export type ChatAgentStep = {
  call: string;
  name: string;
  summary: string;
  status: 'running' | 'done' | 'failed';
};
export type ChatAgent = {
  id: string;
  /** The tool call that started it. */
  call: string;
  role: string;
  task: string;
  status: 'running' | 'done' | 'failed';
  summary: string;
  /** The subagent that started this one; null when the conversation's agent did. */
  parent: string | null;
  /** Its latest steps, oldest first. */
  steps: ChatAgentStep[];
  /** Where its start and end fall among the chat's subagent events, for the run graph. */
  opened: number;
  closed: number | null;
  /** When the tab saw it start and end, for how long it ran. */
  since: number;
  until: number | null;
};

/** One question of the agent's question tool. `multi` allows more than one option. */
export type ChatQuestion = {
  question: string;
  header: string;
  multi: boolean;
  options: { label: string; detail: string }[];
};

/** One entry of the agent's own to-do list. */
export type ChatTodo = { text: string; status: 'pending' | 'running' | 'done' };

/** What the backend sends a chat tab (src-tauri/src/chat/event.rs). */
export type ChatEvent =
  /** `cwd` is the folder the agent works in, as it names it; empty when it does not say. */
  | { kind: 'started'; session: string; model: string; cwd: string }
  | { kind: 'textDelta'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; done: boolean }
  /** What the agent thinks, when it shows it. */
  | { kind: 'thinkingDelta'; text: string }
  | {
      kind: 'toolStarted';
      id: string;
      name: string;
      summary: string;
      edit: ChatEdit | null;
      /** What the step unfolds to besides its output: a plan, a subagent's task, a long command. */
      body: string;
    }
  | { kind: 'toolFinished'; id: string; ok: boolean; output: string }
  | {
      kind: 'capabilities';
      models: ChatChoice[];
      commands: ChatChoice[];
      agents: ChatChoice[];
      permissionMode: string;
      /** The output style in use and the ones to pick from (AC.14). Codex has none. */
      outputStyle?: string;
      styles?: string[];
      account: { plan: string; email: string };
    }
  /** The style a turn started with, when it is another than before. */
  | { kind: 'outputStyle'; style: string }
  | { kind: 'effort'; level: string }
  | { kind: 'mode'; mode: string }
  | { kind: 'usage'; cost: number; added: number; removed: number; limits: ChatLimit[] }
  | { kind: 'limits'; limits: ChatLimit[] }
  | ({ kind: 'turnUsage' } & ChatTurnUsage)
  | ({ kind: 'context'; model: string } & ChatContext)
  | {
      kind: 'agentStarted';
      id: string;
      call: string;
      role: string;
      task: string;
      parent: string | null;
    }
  | { kind: 'agentFinished'; id: string; ok: boolean; summary: string }
  | { kind: 'agentStep'; agent: string; id: string; name: string; summary: string }
  | { kind: 'agentStepDone'; agent: string; id: string; ok: boolean }
  | { kind: 'problem'; text: string }
  | {
      kind: 'approvalAsked';
      request: string;
      /** The tool call it is for, whose result settles it. Empty when the agent names none. */
      call: string;
      tool: string;
      summary: string;
      detail: string;
      edit: ChatEdit | null;
      /** The plan the agent asks to carry out, empty for any other tool. */
      plan: string;
      questions: ChatQuestion[];
    }
  | { kind: 'turnFinished'; ok: boolean; detail: string | null }
  | {
      kind: 'ended';
      reason: 'exited' | 'disconnected' | 'unreadable';
      detail: string | null;
    }
  /** A message sent before the app restarted, read back with the rest of the chat (AC.9). */
  | { kind: 'userText'; text: string }
  /** The server's log passed its limit; the chat goes on in a new runner (AC.9). */
  | { kind: 'logFull' }
  | { kind: 'todos'; items: ChatTodo[] }
  /** A place in the conversation the agent can go back to (AC.13). */
  | { kind: 'mark'; id: string };

export type ChatItem =
  /**
   * `files` are the attachments' names, shown under the words, and `pictures` those of them that
   * are pictures, drawn small. `after` is the place the conversation was at before this message,
   * which going back to it needs; empty for the first message and when the agent names no places.
   */
  | { kind: 'user'; id: number; text: string; files: string[]; pictures: string[]; after: string }
  /** `streaming` while the reply is still being written. */
  | { kind: 'agent'; id: number; text: string; streaming: boolean }
  /** `seconds` once the thinking is over. `text` is the thinking itself, when the agent shows it. */
  | { kind: 'thinking'; id: number; started: number; seconds: number | null; text: string }
  | {
      kind: 'tool';
      id: number;
      call: string;
      name: string;
      summary: string;
      edit: ChatEdit | null;
      body: string;
      status: 'running' | 'done' | 'failed';
      output: string;
    }
  | { kind: 'notice'; id: number; tone: 'info' | 'error'; text: string }
  /**
   * The agent waits for the user before a tool call. `auto` marks one allowed by an earlier
   * "for this chat" answer; `answer` is what the user chose for a question. `settled` is one whose
   * tool call failed without an answer from here: read back after a restart, or refused elsewhere.
   */
  | {
      kind: 'approval';
      id: number;
      request: string;
      call: string;
      tool: string;
      summary: string;
      detail: string;
      edit: ChatEdit | null;
      plan: string;
      questions: ChatQuestion[];
      status: 'pending' | 'allowed' | 'denied' | 'expired' | 'settled';
      auto: boolean;
      /** What the user chose for a question, or said with a refusal. */
      answer: string;
    };
