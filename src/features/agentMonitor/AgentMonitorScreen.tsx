import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { agentMonitorPalette } from '../../themes/adapters/agentMonitor';
import { getCurrentTheme, subscribeTheme } from '../../themes/store';
import { useThemeFontLoads } from '../../themes/themeFonts';
import { ContextMenu, isMenuKey, type MenuRequest } from '../../components/ContextMenu';
import { tr } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import type { ChannelView } from '../../lib/agentChannel';
import { channelItems } from './channelMenu';
import { messageText, readingMessages } from './agentMessages';
import { endedName, pickEnded } from './ended';
import { Grid } from './grid';
import { nothingDrawn, pick, render } from './render';
import { Scene } from './scene';
import { endedMenu, sessionMenu, type SessionLinks } from './sessionMenu';
import type { Snapshot } from './types';
import { useStatusLineSetup } from './useStatusLineSetup';
import './agentMonitor.css';

const FRAME = 1 / 30;
/** Seconds a frame lasts while every session sleeps, and while the screen is paused. */
const CALM_FRAME = 1 / 15;
const PAUSED_FRAME = 1 / 4;
/** The screen reader's summary ends with this many of the latest messages between agents. */
const SUMMARY_MESSAGES = 3;
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The sessions of the latest read, drawn as a terminal program would draw them. Nothing is drawn
 * while the tab is hidden. `note` is a problem to show over the drawing.
 */
export function AgentMonitorScreen({
  snapshot,
  visible,
  note,
  links,
  channel,
}: {
  snapshot: Snapshot | null;
  visible: boolean;
  note: string | null;
  links: SessionLinks;
  /** The agent channel (AW.10): its messages join the feed, and its menu items the session's. */
  channel: ChannelView;
}) {
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  /** Why continuing an ended session failed, until the next one is tried. */
  const [problem, setProblem] = useState<string | null>(null);
  const setup = useStatusLineSetup(snapshot, setMenu);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const scene = useRef(new Scene());
  const grid = useRef<Grid | null>(null);
  const view = useRef({
    selected: 0,
    paused: false,
    dirty: true,
    drawn: nothingDrawn(),
  });
  const theme = useSyncExternalStore(subscribeTheme, getCurrentTheme);
  // The grid measures a cell when it is built, so build it again once a bundled face has arrived.
  const fontLoads = useThemeFontLoads();
  const latest = useRef(channel);
  useEffect(() => {
    latest.current = channel;
  });
  // The agent channel's messages join the same feed as the transcripts' (AW.10).
  const { messages } = channel.state;
  useEffect(() => {
    scene.current.messages.add('channel', messages, Date.now());
    view.current.dirty = true;
  }, [messages]);

  useEffect(() => {
    if (!snapshot) return;
    scene.current.receive(snapshot);
    // A new read may match the channel's members with sessions.
    if (latest.current.state.members.length) latest.current.refresh();
    const state = view.current;
    const count = scene.current.actors.length + scene.current.ended.length;
    state.selected = Math.min(state.selected, Math.max(0, count - 1));
    state.dirty = true;
  }, [snapshot]);
  const { paused: between } = channel.state;
  const paused =
    between && tr('agentMonitor.channelPaused', { first: between[0], second: between[1] });
  const summary = [
    ...(snapshot?.sessions ?? []).map(
      (s) => `${s.name} ${s.state} ${Math.round(s.context.percent)}%`,
    ),
    ...(snapshot ? pickEnded(snapshot.ended, snapshot.sessions, snapshot.at) : []).map(
      (e) => `${endedName(e)} ended`,
    ),
    // The latest messages between agents, as the log zone shows them.
    ...[...readingMessages(snapshot?.sessions ?? []), ...messages]
      .sort((a, b) => a.at - b.at)
      .slice(-SUMMARY_MESSAGES)
      .map(messageText),
  ].join(', ');

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    grid.current = new Grid(context, theme.foundations.font.mono);
    grid.current.palette = agentMonitorPalette(theme);
    view.current.dirty = true;
  }, [theme, fontLoads]);

  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const fit = () => {
      grid.current?.resize(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
      view.current.dirty = true;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [theme, fontLoads]);

  useEffect(() => {
    if (!visible) return;
    let last = performance.now();
    let pending = 0;
    let handle = 0;
    const tick = (time: number) => {
      handle = requestAnimationFrame(tick);
      pending += Math.min(0.1, (time - last) / 1000);
      last = time;
      const state = view.current;
      const least = state.paused
        ? PAUSED_FRAME
        : scene.current.calm(Date.now())
          ? CALM_FRAME
          : FRAME;
      // What the user or a new reading changed shows at the next frame.
      if (pending < (state.dirty ? FRAME : least)) return;
      const still = reducedMotion();
      const dt = state.paused || still ? 0 : pending;
      pending = 0;
      // Reduced motion: values change only when a read brings new ones.
      if (still && !state.dirty) return;
      const g = grid.current;
      const box = frame.current;
      if (!g || !box) return;
      const resized = g.fit(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
      const now = Date.now();
      scene.current.step(dt, now, still);
      render(
        g,
        scene.current,
        state.selected,
        dt,
        now,
        state.paused,
        state.drawn,
        state.dirty || resized,
      );
      state.dirty = false;
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [visible]);

  const select = (next: number) => {
    const count = scene.current.actors.length + scene.current.ended.length;
    if (!count) return;
    view.current.selected = (next + count) % count;
    view.current.dirty = true;
  };
  const openMenu = (index: number, at: MenuRequest['at']) => {
    const { actors, ended } = scene.current;
    const actor = actors[index];
    const gone = ended[index - actors.length];
    if (!actor && !gone) return;
    select(index);
    const copy = (text: string) => void call('clipboard_write_text', { text });
    const fail = (failure: unknown) => setProblem(errorText(failure));
    setProblem(null);
    if (actor) {
      const items = [
        ...sessionMenu(actor.session, links, copy, fail),
        ...channelItems(actor.session.key, latest.current),
      ];
      // The status line setup is Claude Code's: a Codex session's menu goes without it.
      if (actor.session.program === 'codex') return void setMenu({ at, items });
      return void setup.open(at, items, actor.session.machine);
    }
    const running = actors.find((a) => a.session.sessionId === gone.sessionId)?.session;
    setMenu({ at, items: endedMenu(gone, running, links, copy, fail) });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const state = view.current;
    if (isMenuKey(event)) {
      const box = canvas.current!.getBoundingClientRect();
      openMenu(state.selected, { x: box.left + box.width / 3, y: box.top + box.height / 2 });
    } else if (event.key === 'ArrowDown') select(state.selected + 1);
    else if (event.key === 'ArrowUp') select(state.selected - 1);
    else if (event.key === 'Home') select(0);
    else if (event.key === 'End') select(-1);
    else if (event.key === ' ') {
      state.paused = !state.paused;
      state.dirty = true;
    } else return;
    event.preventDefault();
  };
  const onClick = (event: MouseEvent) => {
    const g = grid.current;
    const box = canvas.current?.getBoundingClientRect();
    if (!g || !box) return;
    const hit = pick(
      view.current.drawn.geometry,
      scene.current,
      g,
      event.clientX - box.left,
      event.clientY - box.top,
    );
    if (hit !== null) select(hit);
  };
  const onContextMenu = (event: MouseEvent) => {
    const g = grid.current;
    const box = canvas.current?.getBoundingClientRect();
    if (!g || !box) return;
    event.preventDefault();
    const hit = pick(
      view.current.drawn.geometry,
      scene.current,
      g,
      event.clientX - box.left,
      event.clientY - box.top,
    );
    const at = { x: event.clientX, y: event.clientY };
    // Empty space: the status line setup of every machine shown.
    if (hit !== null) openMenu(hit, at);
    else void setup.open(at, channelItems(null, latest.current), null);
  };

  return (
    <div className="agent-monitor" ref={frame}>
      <canvas
        ref={canvas}
        className="agent-monitor-canvas"
        tabIndex={0}
        role="img"
        aria-label={tr('agentMonitor.title')}
        onKeyDown={onKeyDown}
        onClick={onClick}
        onContextMenu={onContextMenu}
      />
      <p className="sr-only">{summary}</p>
      {(note ?? problem ?? paused) && (
        <p className="agent-monitor-note">{note ?? problem ?? paused}</p>
      )}
      {menu && (
        <ContextMenu
          at={menu.at}
          items={menu.items}
          label={tr('agentMonitor.menuLabel')}
          close={() => setMenu(null)}
        />
      )}
      {setup.dialog}
    </div>
  );
}
