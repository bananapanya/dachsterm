import { tr } from '../lib/i18n';
import { useMemo, useState } from 'react';
import { channelChosen } from '../features/agents/agentHere';
import { rememberFolder } from '../features/chat/chatFolders';
import {
  opensAsChat,
  startOfChat,
  useChatDefaults,
  type ChatStart,
} from '../features/chat/chatDefaults';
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
import { chatTranscript } from '../features/chat/chatText';
import type { TerminalSession } from '../features/terminal/session';
import { call, errorText, type Profile, type Snapshot } from '../lib/ipc';
import { chatReportOf, type AgentSource } from './agentStatus';
import { sshChatPlace, targetOf, type ChatTarget } from './chatTarget';
import { useChatActivity } from './useActivitySources';
import { ChatLauncher, type Described, type LaunchTarget } from './ChatLauncher';
import { ChatCell } from './ChatCell';
import { useAskAgent, type NewChat } from './useAskAgent';
import { ChatTab } from './ChatTab';
import { favoriteOf, workspaceAt } from './chatFavorites';
import { useFavorites } from './folderFavorites';
import { useNewChat } from './useNewChat';
import { usePastChats } from './usePastChats';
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
  const [launching, setLaunching] = useState(false);
  const saved = useLaunch();
  const favorites = useFavorites();
  const defaults = useChatDefaults();
  const ids = useMemo(() => new Set(profiles.map((p) => p.id)), [profiles]);
  const launch = useMemo(() => withoutMissing(saved, ids), [saved, ids]);
  const setLaunch = (next: ChatLaunch) => saveLaunch(next);
  /**
   * Opens a chat whose agent works in `folder`; empty means the login or home folder. It starts
   * with the settings' defaults for its agent, or what the start screen chose (AC.6). A chat
   * from the history comes back under its own ID (AC.9). `at` puts it in one group under a given
   * tab ID, as a restored workspace does (IX.9).
   */
  const open = (
    target: Target,
    start: ChatStart = startOfChat(target.program),
    origin?: ChatOrigin,
    at?: { beside: Beside; id: string },
  ) => {
    const { place, folder, program } = target;
    // A chat from the history that is open already is shown: a second one under its ID could
    // not start, and closing it would end the first one's agent.
    const there = origin && !at && chats.find((c) => c.session.id === origin.id);
    if (there) {
      workspace.open(refOf(there));
      return there.session;
    }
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
  const past = usePastChats({
    reading: launching,
    isOpen: (id) => chats.some((c) => c.session.id === id),
    resolve,
    describe,
    open: (at, origin) => open(at, undefined, origin),
  });
  const sshPlace = (profile: Profile) => sshChatPlace(sessions, profile);
  const openNew = ({ profile, folder, program: agent }: NewChat, start?: ChatStart) => {
    const place: ChatPlace = profile ? sshPlace(profile) : { kind: 'local', name: '' };
    return open({ place, folder, program: agent }, start);
  };
  const asker = useAskAgent({ chats, profiles, program, open: openNew, show });
  const newChat = useNewChat({ profiles, program, open: openNew });
  /** The start screen with every computer to choose from, at the focused tab's own. */
  const choose = () => {
    const from = typeof followed === 'string' ? null : followed;
    newChat.choose(from?.place.kind === 'ssh' ? from.place.profile : null, from?.folder);
  };
  /** Shows the chat open in a workspace, or opens one. */
  const goTo = (w: ChatWorkspace) => {
    const there = chats.find((c) => sameWorkspace(workspaceOf(c.session), w));
    const at = resolve(w);
    if (there) show(there);
    else if (at) open(at);
  };
  const kept = favorites.flatMap((f) => {
    const w = workspaceAt(f);
    const described = w && describe(w);
    if (!w || !described) return [];
    const { title, detail, program: agent } = described;
    const go = () => goTo(w);
    return [{ key: f.id, title: f.name, detail: `${title} · ${detail}`, program: agent, go }];
  });
  const tree: ChatShortcuts = {
    ask: newChat.ask,
    at: (favorite) => {
      const w = workspaceAt(favorite);
      return w && resolve(w) ? () => goTo(w) : null;
    },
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
          at: favoriteOf(w, ''),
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
    choose,
    /** The kept folders, then the recent ones, as the palette opens them. */
    shortcuts: [...kept, ...tree.recent],
    launcher: (
      <ChatLauncher
        open={launching}
        setOpen={setLaunching}
        target={shown}
        launch={launch}
        setLaunch={setLaunch}
        choices={choices}
        choose={choose}
        favorites={kept}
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
    /** A chat in a folder of the tab's own place, sharing its connection (§9.7), or of this PC. */
    openFrom: (session: TerminalSession | undefined, folder: string) => {
      if (!session) return void open({ place: { kind: 'local', name: '' }, folder, program });
      const at = targetOf(session, program, folder);
      if (typeof at !== 'string') open(at);
    },
    /** What the connection tree offers: a chat from a session, and the recent workspaces. */
    tree,
    /** Takes a draft for a chat's prompt box (`askAgent`). */
    askAgent: asker.ask,
    dialog: asker.dialog ?? newChat.dialog,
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
        const { phase, session, rewound } = chat.session.snapshot();
        return !!session && !rewound && (phase === 'ready' || phase === 'ended');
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
      find: (key: string) => byKey(key)?.session.view.set({ find: true }),
      copy: (key: string) => {
        const chat = byKey(key);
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
    renderCell: (tab: ChatRef, visible: boolean) => {
      const session = find(tab)?.session;
      const actions = session && {
        again: () => open(session),
        anew: () => {
          open(session, session.startWith);
          close(tabKey(tab));
        },
      };
      return session && <ChatCell session={session} tab={actions} visible={visible} />;
    },
  };
}
