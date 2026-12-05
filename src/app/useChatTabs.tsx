import { tr } from '../lib/i18n';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  forgetChat,
  loadChatHistory,
  originOf,
  type ChatRecord,
} from '../features/chat/chatHistory';
import { channelChosen } from '../features/agents/agentHere';
import { rememberFolder } from '../features/chat/chatFolders';
import { ChatOpenDialog } from '../features/chat/ChatOpenDialog';
import { opensAsChat, startOfChat, useChatDefaults } from '../features/chat/chatDefaults';
import {
  sameWorkspace,
  saveLaunch,
  useLaunch,
  withoutMissing,
  withoutRecent,
  withRecent,
  type ChatLaunch,
  type ChatWorkspace,
} from '../features/chat/chatPlaces';
import { chatName, placeTitle, type ChatOrigin, type ChatPlace } from '../features/chat/chatPlace';
import { ChatSession } from '../features/chat/chatSession';

import { chatSummary } from '../features/chat/chatStatus';
import { chatTranscript } from '../features/chat/chatText';
import type { TerminalSession } from '../features/terminal/session';
import { StatusBadge } from '../features/terminal/StatusBadge';
import { call, errorText, type Profile, type Snapshot } from '../lib/ipc';
import { chatReportOf, type AgentSource } from './agentStatus';
import { sshChatPlace, targetOf, type ChatTarget } from './chatTarget';
import { useChatActivity } from './useActivitySources';
import { ChatLauncher, type Described, type LaunchTarget } from './ChatLauncher';
import { ChatCell } from './ChatCell';
import { useAskAgent } from './useAskAgent';
import { PlainTab } from './GroupTabBar';
import type { PastChat } from './PastChats';
import type { ChatShortcuts } from './RecentChats';
import type { ChatPlace as OpenChat } from './serverScope';
import type { Opening, TabPlace } from './tabOpening';
import type { BoardTabs } from './useAgentBoard';
import type { Beside, Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';

type ChatRef = Extract<TabRef, { kind: 'chat' }>;
type Chat = { id: string; session: ChatSession };
type Target = ChatTarget;

const refOf = (chat: Chat): ChatRef => ({ kind: 'chat', id: chat.id });
const rowKey = (id: string) => `chat:${id}`;

const workspaceOf = ({ place, folder, program }: Target): ChatWorkspace =>
  place.kind === 'ssh'
    ? { kind: 'ssh', profileId: place.profile.id, folder, program }
    : { kind: 'local', folder, program };

function ChatTab({
  chat,
  active,
  select,
  close,
}: {
  chat: Chat;
  active: boolean;
  select: () => void;
  close: () => void;
}) {
  const state = useSyncExternalStore(chat.session.subscribe, chat.session.snapshot);
  const summary = chatSummary(state);
  return (
    <PlainTab
      tabKey={tabKey(refOf(chat))}
      title={chatName(chat.session)}
      hint={summary?.detail || undefined}
      badge={summary && <StatusBadge summary={summary} />}
      active={active}
      select={select}
      close={close}
    />
  );
}

/**
 * Agent chat tabs (AC.1), their reports to the agent list (AC.4) and the title bar entry (§9.7).
 * The tab, not its pane, owns the agent: moving a tab between cells never reconnects, and closing
 * it ends the agent on the server.
 */
export function useChatTabs({
  workspace,
  sessions,
  snapshot: { profiles },
  follow,
  openTab,
}: {
  workspace: Workspace;
  sessions: readonly TerminalSession[];
  snapshot: Snapshot;
  /** The terminal a new chat follows: the one the sidebar shows for the focused tab. */
  follow: TerminalSession | undefined;
  /** Opens a terminal tab, for a chat handed to the agent's own screen (AC.9). */
  openTab: (place: TabPlace, opening?: Opening) => void;
}) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [history, setHistory] = useState<ChatRecord[]>([]);
  const [asking, setAsking] = useState<{ profile: Profile; folder?: string } | null>(null);
  const [launching, setLaunching] = useState(false);
  const saved = useLaunch();
  const defaults = useChatDefaults();
  const ids = useMemo(() => new Set(profiles.map((p) => p.id)), [profiles]);
  const launch = useMemo(() => withoutMissing(saved, ids), [saved, ids]);
  const setLaunch = (next: ChatLaunch) => saveLaunch(next);
  /**
   * Opens a chat whose agent works in `folder`; empty means the login or home folder. It starts
   * with the settings' defaults for its agent, or the mode the start screen chose (AC.6). A chat
   * from the history comes back under its own ID (AC.9). `at` puts it in one group under a given
   * tab ID, as a restored workspace does (IX.9).
   */
  const open = (
    target: Target,
    mode?: string,
    origin?: ChatOrigin,
    at?: { beside: Beside; id: string },
  ) => {
    const { place, folder, program } = target;
    const start = startOfChat(program, mode);
    const session = new ChatSession(place, folder, program, start, origin);
    const chat: Chat = { id: at?.id ?? crypto.randomUUID(), session };
    if (place.kind === 'ssh') rememberFolder(place.profile.id, folder);
    if (!origin) setLaunch(withRecent(launch, workspaceOf(target)));
    chat.session.open();
    setChats((old) => [...old, chat]);
    workspace.open(refOf(chat), at?.beside);
    return session;
  };
  const find = (tab: ChatRef) => chats.find((c) => c.id === tab.id);
  const byKey = (key: string) => chats.find((c) => tabKey(refOf(c)) === key);
  /** Closes a chat tab and its agent. False for a key that is not a chat. */
  const close = (key: string) => {
    const chat = chats.find((c) => tabKey(refOf(c)) === key);
    if (!chat) return false;
    chat.session.close();
    setChats((old) => old.filter((c) => c !== chat));
    workspace.close(key);
    return true;
  };
  const focusedKey = workspace.focusedGroup.active;
  const focusedChat = chats.find((c) => tabKey(refOf(c)) === focusedKey);
  const focusedPlace = focusedChat?.session.place;
  const places = chats.map((c): OpenChat => ({
    tab: refOf(c),
    profileId: c.session.place.kind === 'ssh' ? c.session.place.profile.id : null,
  }));
  useChatActivity(chats, focusedChat?.id);
  /** A saved workspace as a place to open in. Null when its session was deleted. */
  const resolve = (w: ChatWorkspace): Target | null => {
    const { folder, program } = w;
    if (w.kind === 'local') return { place: { kind: 'local', name: '' }, folder, program };
    const profile = profiles.find((p) => p.id === w.profileId);
    return profile ? { place: { kind: 'ssh', profile }, folder, program } : null;
  };
  const describe = (w: ChatWorkspace): Described | null => {
    const target = resolve(w);
    if (!target) return null;
    const { place } = target;
    const home =
      place.kind === 'ssh' ? tr('app.useChatTabs.loginFolder') : tr('app.useChatTabs.homeFolder');
    return { title: placeTitle(place), detail: w.folder || home, program: w.program };
  };
  const { program } = launch;
  // With a chat in focus, following means beside it: the same place and folder.
  const followed: Target | string = focusedChat
    ? { place: focusedChat.session.place, folder: focusedChat.session.folder, program }
    : targetOf(follow, program);
  const fixed = launch.mode === 'fixed' && launch.fixed ? resolve(launch.fixed) : null;
  // The agent is the one picked in the launcher, wherever the chat opens.
  const target: Target | string = fixed ? { ...fixed, program } : followed;
  const shown: LaunchTarget =
    typeof target === 'string'
      ? { reason: target }
      : (describe(workspaceOf(target)) ?? { reason: tr('app.useChatTabs.sessionNotFound') });
  const choices = [
    ...(typeof followed === 'string' ? [] : [workspaceOf(followed)]),
    ...(launch.fixed ? [launch.fixed] : []),
    ...launch.recent,
  ].filter((w, i, all) => all.findIndex((o) => sameWorkspace(o, w)) === i);
  const show = (chat: Chat) => workspace.open(refOf(chat));
  // The list is read when the launcher opens, so it shows chats closed since.
  useEffect(() => {
    if (!launching) return;
    let current = true;
    loadChatHistory().then(
      (rows) => current && setHistory(rows),
      // Outside the desktop app, or a store that cannot be read: the list stays empty.
      () => current && setHistory([]),
    );
    return () => {
      current = false;
    };
  }, [launching]);
  const past = history.flatMap((record): PastChat[] => {
    if (chats.some((c) => c.session.id === record.id)) return [];
    const { profileId, folder, program } = record;
    const w: ChatWorkspace =
      profileId === null
        ? { kind: 'local', folder, program }
        : { kind: 'ssh', profileId, folder, program };

    const at = resolve(w);
    const described = describe(w);
    if (!at || !described) return [];
    return [
      {
        id: record.id,
        ...described,
        running: originOf(record).reopen,
        go: () => open(at, undefined, originOf(record)),
        forget: () => {
          setHistory((rows) => rows.filter((r) => r !== record));
          // A row that stays only comes back the next time the list is read.
          void forgetChat(record.id).catch(() => {});
        },
      },
    ];
  });
  const sshPlace = (profile: Profile) => sshChatPlace(sessions, profile);
  const asker = useAskAgent({
    chats,
    profiles,
    program,
    open: ({ profile, folder, program: agent }) => {
      const place: ChatPlace = profile ? sshPlace(profile) : { kind: 'local', name: '' };
      return open({ place, folder, program: agent });
    },
    show,
  });
  const tree: ChatShortcuts = {
    ask: (profile, folder) => setAsking({ profile, folder }),
    opens: (profile) => opensAsChat(profile, defaults),
    recent: launch.recent.flatMap((w, i) => {
      const at = resolve(w);
      const described = describe(w);
      if (!at || !described) return [];
      const there = chats.find((c) => sameWorkspace(workspaceOf(c.session), w));
      return [
        {
          key: `${i}:${w.kind === 'ssh' ? w.profileId : ''}:${w.folder}`,
          ...described,
          open: !!there,
          go: () => (there ? show(there) : open(at)),
          again: () => open(at),
          forget: () => setLaunch(withoutRecent(launch, w)),
        },
      ];
    }),
  };
  const board = useMemo<BoardTabs>(
    () => ({
      sources: chats.map((chat): AgentSource => ({
        key: rowKey(chat.id),
        read: () => chatReportOf(chat.session),
        watch: (changed) => chat.session.subscribe(changed),
      })),
      focused: focusedChat && rowKey(focusedChat.id),
      activate: (key) => {
        const chat = chats.find((c) => rowKey(c.id) === key);
        if (chat) workspace.open(refOf(chat));
        return !!chat;
      },
    }),
    [chats, focusedChat, workspace],
  );
  return {
    order: chats.map(refOf),
    /** The words on a chat tab's header, for the palette. */
    title: (key: string) => {
      const chat = chats.find((c) => tabKey(refOf(c)) === key);
      return chat && chatName(chat.session);
    },
    board,
    /** Every chat tab with its saved session, or null for this PC. */
    places,
    /** The saved session of the focused chat tab, whose server the palette offers. */
    focusedProfile: focusedPlace?.kind === 'ssh' ? focusedPlace.profile.id : null,
    /** Opens or closes the title bar's chat popover. */
    toggleLauncher: () => setLaunching((v) => !v),
    launcher: (
      <ChatLauncher
        open={launching}
        setOpen={setLaunching}
        target={shown}
        launch={launch}
        setLaunch={setLaunch}
        choices={choices}
        describe={describe}
        openNew={() => typeof target !== 'string' && open(target)}
        openAt={(w) => {
          const at = resolve(w);
          if (at) open(at);
        }}
        chats={chats}
        past={past}
        focused={focusedChat?.id}
        select={(id) => {
          const chat = chats.find((c) => c.id === id);
          if (chat) workspace.open(refOf(chat));
        }}
      />
    ),
    /** A chat in a folder of the tab's own place, sharing its connection (§9.7). */
    openFrom: (session: TerminalSession, folder: string) => {
      const at = targetOf(session, program, folder);
      if (typeof at !== 'string') open(at);
    },
    /** What the connection tree offers: a chat from a session, and the recent workspaces. */
    tree,
    /** Takes a draft for a chat's prompt box (`askAgent`). */
    askAgent: asker.ask,
    dialog:
      asker.dialog ??
      (asking && (
        <ChatOpenDialog
          profile={asking.profile}
          folder={asking.folder}
          program={program}
          open={(folder, chosen, mode) => {
            setAsking(null);
            open({ place: sshPlace(asking.profile), folder, program: chosen }, mode);
          }}
          close={() => setAsking(null)}
        />
      )),
    close,
    /** A chat tab as a saved workspace keeps it: place, folder, agent, history and header. */
    savedOf: (id: string) => {
      const session = chats.find((c) => c.id === id)?.session;
      return session && { ...workspaceOf(session), label: chatName(session), history: session.id };
    },
    /** A saved chat in one group: continued from the history (AW.12), else a new conversation. */
    restore: (target: Target, beside: Beside, origin?: ChatOrigin) => {
      const id = crypto.randomUUID();
      open(target, undefined, origin, { beside, id });
      return tabKey({ kind: 'chat', id });
    },
    /** What the tab menu offers on a chat tab. */
    menu: {
      owns: (key: string) => chats.some((c) => tabKey(refOf(c)) === key),
      again: (key: string) => {
        const chat = chats.find((c) => tabKey(refOf(c)) === key);
        if (chat) open(chat.session);
      },
      ask: asker.ask,
      /** Whether the chat can be handed to a terminal now: null when it never can (AC.9). */
      terminal: (key: string) => {
        const chat = chats.find((c) => tabKey(refOf(c)) === key);
        if (chat?.session.place.kind !== 'ssh') return null;
        const { phase, session } = chat.session.snapshot();
        return !!session && (phase === 'ready' || phase === 'ended');
      },
      toTerminal: (key: string) => {
        const chat = chats.find((c) => tabKey(refOf(c)) === key);
        const { place, folder } = chat?.session ?? {};
        const command = chat?.session.handOff();
        if (!chat || place?.kind !== 'ssh' || !command) return;
        setChats((old) => old.filter((c) => c !== chat));
        workspace.close(key);
        // The terminal's agent joins the agent channel when its last start did (AW.10).
        const joins = channelChosen(chat.session.program) ? { channel: true as const } : {};
        openTab(
          { kind: 'saved', profile: place.profile },
          { ...joins, launch: { folder: folder ?? '', command } },
        );
      },
      /** Whether the chat can move to a window of its own now (AC.4). */
      window: (key: string) => !!byKey(key)?.session.movable(),
      toWindow: async (key: string) => {
        const chat = byKey(key);
        if (!chat?.session.movable()) return;
        const { session } = chat;
        try {
          const handover = session.handOver();
          await call('chat_detach', { id: session.id, title: chatName(session), handover });
        } catch (e) {
          return session.notice(errorText(e));
        }
        session.moved();
        setChats((old) => old.filter((c) => c !== chat));
        workspace.close(key);
      },
      copy: (key: string) => {
        const chat = chats.find((c) => tabKey(refOf(c)) === key);
        // A failed copy has nowhere better to be said than the chat itself, which shows nothing.
        if (chat)
          void call('clipboard_write_text', {
            text: chatTranscript(chat.session.snapshot()),
          }).catch(() => {});
      },
    },
    renderTab: (tab: ChatRef, active: boolean, select: () => void) => {
      const chat = find(tab);
      return (
        chat && (
          <ChatTab chat={chat} active={active} select={select} close={() => close(tabKey(tab))} />
        )
      );
    },
    renderCell: (tab: ChatRef) => {
      const chat = find(tab);
      return chat && <ChatCell session={chat.session} again={() => open(chat.session)} />;
    },
  };
}
