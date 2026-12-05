import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { TerminalSession } from '../features/terminal/session';
import { desktop, errorText } from '../lib/ipc';
import {
  agentStatusEvent,
  nextBlocked,
  parseAgentStatus,
  sortRows,
  tabRowKey,
  type AgentRow,
} from './agentRows';
import { agentReportOf, watchAgentReport, type AgentSource } from './agentStatus';
import { focusWindow } from './windowFocus';
import { watchWindows } from './windowGone';
import type { TabRef } from './workspaceLayout';
import { focusActiveTerminal } from './WorkspaceGrid';

/** What the status bar item shows and does. The list is already in order. */
export type AgentBoardState = {
  rows: AgentRow[];
  activate(row: AgentRow): void;
};

const same = (a: AgentRow[], b: AgentRow[]) => JSON.stringify(a) === JSON.stringify(b);

/** The rows of this window's tabs, recomputed only when one of them reports a change. */
class TabRows {
  private rows: AgentRow[] = [];
  constructor(private readonly tabs: readonly AgentSource[]) {
    this.rows = this.read();
  }
  private read() {
    return this.tabs.flatMap((tab) => {
      const report = tab.read();
      return report ? [{ ...report, key: tab.key }] : [];
    });
  }
  subscribe = (listener: () => void) => {
    const changed = () => {
      const next = this.read();
      if (same(next, this.rows)) return;
      this.rows = next;
      listener();
    };
    const stops = this.tabs.map((tab) => tab.watch(changed));
    changed();
    return () => stops.forEach((stop) => stop());
  };
  snapshot = () => this.rows;
}

/**
 * Rows reported by independent windows. A row lives until its window sends nothing to report or
 * is destroyed. Storage events are not used: they never reach the same window (rules §7).
 */
function useWindowRows() {
  const [rows, setRows] = useState<ReadonlyMap<string, AgentRow>>(new Map());
  const drop = useCallback(
    (label: string) =>
      setRows((old) => {
        if (!old.has(label)) return old;
        const next = new Map(old);
        next.delete(label);
        return next;
      }),
    [],
  );
  useEffect(() => {
    if (!desktop) return;
    const windows = watchWindows(drop);
    const status = listen<unknown>(agentStatusEvent, (event) => {
      const message = parseAgentStatus(event.payload);
      if (!message) return;
      const { window: label, report } = message;
      if (!report) return drop(label);
      windows.watch(label);
      setRows((old) =>
        new Map(old).set(label, { ...report, key: `window:${label}`, window: label }),
      );
    });
    return () => {
      void status.then((stop) => stop());
      windows.stop();
    };
  }, [drop]);
  return { rows, drop };
}

/** Tabs other than terminals that report to the list: chat tabs (AC.4). */
export type BoardTabs = {
  sources: readonly AgentSource[];
  /** The focused one's row key, when one of these tabs has the focus. */
  focused?: string;
  /** Goes to the tab of a row key. False for a key that is not one of these tabs. */
  activate(key: string): boolean;
};

/**
 * Everything the main window's agent list needs: rows from its own tabs and from independent
 * windows, and how to go to one.
 */
export function useAgentBoard({
  tabs,
  chats: { board: chats },
  selected,
  open,
  fail,
}: {
  tabs: readonly TerminalSession[];
  chats: { board: BoardTabs };
  /** The focused tab, from which the next waiting tab is found. */
  selected?: TerminalSession;
  open(tab: TabRef): void;
  fail(message: string): void;
}) {
  const local = useMemo(
    () =>
      new TabRows([
        ...tabs.map((tab) => ({
          key: tabRowKey(tab.tabId),
          read: () => agentReportOf(tab),
          watch: (changed: () => void) => watchAgentReport(tab, changed),
        })),
        ...chats.sources,
      ]),
    [tabs, chats.sources],
  );
  const own = useSyncExternalStore(local.subscribe, local.snapshot);
  const windows = useWindowRows();
  const rows = useMemo(() => sortRows([...own, ...windows.rows.values()]), [own, windows.rows]);
  const activate = (row: AgentRow) => {
    if (row.window) {
      const label = row.window;
      void focusWindow(label)
        .then((shown) => shown || windows.drop(label))
        .catch((e) => fail(errorText(e)));
      return;
    }
    if (chats.activate(row.key)) return;
    const tab = tabs.find((t) => tabRowKey(t.tabId) === row.key);
    if (!tab) return;
    open({ kind: 'session', tabId: tab.tabId });
    focusActiveTerminal();
  };
  return {
    rows,
    activate,
    /** Goes to the next tab waiting for input. */
    next: () => {
      const row = nextBlocked(rows, chats.focused ?? (selected && tabRowKey(selected.tabId)));
      if (row) activate(row);
    },
  };
}
