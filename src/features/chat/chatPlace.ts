import { tr } from '../../lib/i18n';
import { userAtHost, type Profile } from '../../lib/ipc';
import type { ChatStart } from './chatDefaults';
import type { ChatProgram } from './chatPlaces';
import type { ChatQueueState } from './chatQueue';
import type { ChatState } from './chatState';

/**
 * Where a chat's agent runs: on a saved SSH session's server, or on this PC (design §9.7). `via`
 * names a terminal's connection to the same server that the chat may share, when it has one: no
 * second login, and no second one-time password (§9.7).
 */
export type ChatPlace =
  { kind: 'ssh'; profile: Profile; via?: () => string | null } | { kind: 'local'; name: string };

/** The tab title and the line under it. */
export const placeTitle = (place: ChatPlace) =>
  place.kind === 'ssh' ? place.profile.name : tr('chat.chatSession.thisPc');
export const placeDetail = (place: ChatPlace) =>
  place.kind === 'ssh' ? userAtHost(place.profile) : place.name;
/** A chat's name in tabs and lists: `claude` is the default and goes unsaid. */
export const chatName = ({ place, program }: { place: ChatPlace; program: ChatProgram }) =>
  tr('chat.chatSession.chat', {
    value1: placeTitle(place),
    value2: program === 'claude' ? '' : ` · ${program}`,
  });

/**
 * A chat from the history (AC.9): `reopen` reads a server's runner again from the start of its
 * log; `session` is the agent's session to continue when there is no runner to read.
 */
export type ChatOrigin = {
  id: string;
  reopen: boolean;
  session: string;
  /** The conversation began in this chat, though it has a session by now: a tab that moved. */
  fresh?: boolean;
};

/** What a chat tab hands to the window it moves to: the chat as it is, and how it is reached. */
export type ChatHandover = {
  id: string;
  place: ChatPlace;
  folder: string;
  program: ChatProgram;
  startWith: ChatStart;
  state: ChatState;
  connection: string | null;
  trusted: string[];
  /** The conversation began in this chat, so its first message can still be gone back to. */
  fresh?: boolean;
  /** What was typed in the prompt box and not sent. */
  draft?: string;
  /** Messages that wait for the running turn to end. */
  queue?: ChatQueueState;
};
