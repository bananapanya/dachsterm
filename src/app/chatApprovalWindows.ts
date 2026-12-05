import { useEffect, useMemo, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { chatName } from '../features/chat/chatPlace';
import type { ChatSession } from '../features/chat/chatSession';
import { desktop } from '../lib/ipc';
import { reportToMain } from './agentStatus';
import {
  chatApprovalsEvent,
  parseChatApprovals,
  pendingApprovals,
  windowReport,
  type ChatApprovalsReport,
} from './pendingApprovals';
import { watchWindows } from './windowGone';

/**
 * A chat in a window of its own tells the main window which approvals it waits on (AW.8), the way
 * it reports its state to the agent list: display text only. They are answered in that window;
 * the main window lists them and goes there.
 */
export function useChatApprovalsReport(session: ChatSession | null) {
  useEffect(() => {
    if (!session || !desktop) return;
    return reportToMain<ChatApprovalsReport>(
      chatApprovalsEvent,
      () => {
        const rows = pendingApprovals(session.snapshot());
        return rows.length ? windowReport(chatName(session), rows) : null;
      },
      (changed) => session.subscribe(changed),
    );
  }, [session]);
}

/** One independent chat window's waiting approvals, as the main window lists them. */
export type WindowApprovals = ChatApprovalsReport & { window: string };

/** The approvals independent chat windows report, until they report none or are destroyed. */
export function useWindowApprovals(): readonly WindowApprovals[] {
  const [reports, setReports] = useState<ReadonlyMap<string, ChatApprovalsReport>>(new Map());
  useEffect(() => {
    if (!desktop) return;
    const drop = (label: string) =>
      setReports((old) => {
        if (!old.has(label)) return old;
        const next = new Map(old);
        next.delete(label);
        return next;
      });
    const windows = watchWindows(drop);
    const stop = listen<unknown>(chatApprovalsEvent, (event) => {
      const message = parseChatApprovals(event.payload);
      if (!message) return;
      const { window: label, report } = message;
      if (!report?.approvals.length) return drop(label);
      windows.watch(label);
      setReports((old) => new Map(old).set(label, report));
    });
    return () => {
      void stop.then((unlisten) => unlisten());
      windows.stop();
    };
  }, []);
  return useMemo(() => [...reports].map(([window, report]) => ({ ...report, window })), [reports]);
}
