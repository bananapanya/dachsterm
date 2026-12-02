import { call } from '../../lib/ipc';
import { chatPrograms, type ChatProgram } from './chatPlaces';
import type { ChatOrigin } from './chatSession';

/**
 * A chat the app ran, as the backend keeps it (AC.9): where it ran, the agent's session, and the
 * runner folder on the server while one may be there. Never what was said.
 */
export type ChatRecord = {
  id: string;
  /** The saved session it ran through, or null for this PC. */
  profileId: string | null;
  program: ChatProgram;
  folder: string;
  session: string | null;
  runner: string | null;
  usedAt: number;
};

const isRecord = (value: unknown): value is ChatRecord => {
  const r = value as Partial<ChatRecord> | null;
  return (
    !!r &&
    typeof r.id === 'string' &&
    (r.profileId === null || typeof r.profileId === 'string') &&
    chatPrograms.includes(r.program as ChatProgram) &&
    typeof r.folder === 'string' &&
    (r.session === null || typeof r.session === 'string') &&
    (r.runner === null || typeof r.runner === 'string')
  );
};

/** The chats the list offers, last used first. A row the app cannot read is left out. */
export async function loadChatHistory(): Promise<ChatRecord[]> {
  const rows = await call<unknown[]>('chat_history');
  return Array.isArray(rows) ? rows.filter(isRecord) : [];
}

export const forgetChat = (id: string) => call('chat_forget', { id });

/**
 * How a past chat opens again: a server's runner is read again from the start of its log; without
 * one, as on this PC, where agents end with the app, the agent's session is continued.
 */
export const originOf = (record: ChatRecord): ChatOrigin => ({
  id: record.id,
  reopen: !!record.runner && !!record.profileId,
  session: record.session ?? '',
});
