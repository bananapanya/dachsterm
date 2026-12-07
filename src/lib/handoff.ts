import { createContext, useContext } from 'react';
import type { Source } from './source';

/**
 * One feature's result handed to another feature as its input. Only IDs and plain data: `lib`
 * cannot see a feature's types, and plain data can later cross to another window or wait in a
 * list. The receiving side fills its screen and leaves running it to the user.
 */
export type Handoff =
  | { kind: 'apiRequest'; url: string; profileId: string | null }
  | {
      kind: 'serviceCheck';
      /** host:port or a URL, as the service check's target field takes it. */
      target: string;
      /** The saved session the check runs from, or null for this PC. */
      profileId: string | null;
    }
  /** Back to a tab of the main window, where an event in the activity list happened. */
  | {
      kind: 'tab';
      tab: { kind: 'session'; tabId: string } | { kind: 'chat'; id: string };
      /** A terminal's connection: its tab may be in its own window, found through it. */
      connectionId?: string;
    }
  /** An independent window, whose tab the main window cannot show. */
  | { kind: 'window'; label: string }
  /** A saved session's transfer queue, in the file view of a tab of that session. */
  | {
      kind: 'transfers';
      profileId: string;
      /** The transfer's connection: its tab may be in its own window, found through it. */
      connectionId?: string;
    }
  | { kind: 'tunnels' }
  | { kind: 'update' }
  /** The agent monitor, where a usage limit was seen (AW.8). */
  | { kind: 'agentMonitor' }
  | {
      kind: 'installKey';
      /** The private key file. Its public part goes to the server; the trial login needs both. */
      keyPath: string;
      /** The saved SSH session to choose first. */
      profileId?: string;
    }
  /** A host to check ports of, put in the port check's target field. */
  | {
      kind: 'portOpenCheck';
      host: string;
      /** The saved session the check runs from, or null for this PC. */
      profileId: string | null;
    }
  /**
   * A port a saved session's server can reach, to open on this PC. No connection ID: a network
   * tool's own connection closes when unused, so the tunnel goes over a terminal of the session.
   */
  | { kind: 'forwardPort'; profileId: string; host: string; port: number }
  /**
   * Text for an agent chat's prompt box, from where a problem was seen. The chat is on that server
   * or this PC; the user reads the text, may change it, and sends it.
   */
  | {
      kind: 'askAgent';
      place: { kind: 'ssh'; profileId: string } | { kind: 'local' };
      /** The folder a new chat starts in, when the source knows one. */
      folder?: string;
      /** Made by the app (`lib/agentDraft.ts`): within 16 KiB, server output in code blocks. */
      draft: { title: string; text: string };
      /**
       * The agent session the draft is for (AW.5): only the chat running it takes the draft, and
       * nothing asks which chat.
       */
      session?: string;
    }
  /**
   * A folder of a tab's files to search under, by file name or by content. Nothing runs yet, unless
   * the user already gave the words in `query`.
   */
  | {
      kind: 'fileSearch';
      source: Source;
      root: string;
      mode: 'name' | 'content';
      query?: string;
    };

/** Where an event in a terminal tab points back to. */
export const sessionTab = (tabId: string, connectionId?: string): Handoff => ({
  kind: 'tab',
  tab: { kind: 'session', tabId },
  connectionId,
});

export type HandoffKind = Handoff['kind'];
export type HandoffOf<K extends HandoffKind> = Extract<Handoff, { kind: K }>;

export type HandoffPort = {
  send(handoff: Handoff): void;
  /** Whether anything receives this kind here, so a menu item that would do nothing stays out. */
  can(kind: HandoffKind): boolean;
};

const nowhere: HandoffPort = { send: () => {}, can: () => false };

/** Provided by the main window's router (`app/useHandoffRouter.ts`). */
export const HandoffContext = createContext<HandoffPort | null>(null);

/** Without a router, as in a component fixture or a separate window, nothing can be handed on. */
export const useHandoff = (): HandoffPort => useContext(HandoffContext) ?? nowhere;
