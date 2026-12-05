import { tr } from '../lib/i18n';
import { useState } from 'react';
import { refLabel, sameBase, type DiffBase } from '../features/git/gitDiff';
import { gitPath } from '../features/git/gitStatus';
import { ReviewPane } from '../features/git/ReviewPane';
import type { ReviewSession } from '../features/git/sessionScope';
import type { TerminalSession } from '../features/terminal/session';
import { sessionSource } from '../features/terminal/sessionKind';
import type { HandoffOf } from '../lib/handoff';
import type { Source } from '../lib/source';
import { PlainTab } from './GroupTabBar';
import { deliverReview, type ReviewTarget } from './reviewDelivery';
import type { Workspace } from './useWorkspaceLayout';
import { groupOfTab, tabKey, type TabRef } from './workspaceLayout';

/**
 * A review and where its comments go: the terminal it was opened from, and nowhere else, or the
 * tab or chat running the agent session it was opened for.
 */
type Review = {
  id: string;
  to: ReviewTarget;
  name: string;
  folder: string;
  /** Where Git runs: the server, the WSL distribution or this PC. */
  source: Source;
  base: DiffBase;
  session?: ReviewSession;
};
/** An agent session the monitor shows, to review in its folder (AW.5). */
export type AgentReview = ReviewSession & {
  source: Source;
  name: string;
  /** Where a chat running the session would be, or null where none runs. */
  chat: HandoffOf<'askAgent'>['place'] | null;
};
const workingTree: DiffBase = { kind: 'workingTree' };
type ReviewRef = Extract<TabRef, { kind: 'review' }>;

const refOf = (review: Review): ReviewRef => ({ kind: 'review', id: review.id });
const sessionKey = (tabId: string) => tabKey({ kind: 'session', tabId });

/**
 * Whether the tab can open a review: null for tabs without one (not an SSH, WSL or this PC's
 * shell), false while it cannot yet (not connected, or the shell's folder is unknown).
 */
export function reviewable(
  session: Pick<TerminalSession, 'kind' | 'snapshot' | 'connectionId' | 'localTarget'> | undefined,
) {
  const source = session && sessionSource(session);
  if (!session || !source || source.kind === 'ftp') return null;
  const { status, directory } = session.snapshot();
  return status === 'connected' && !!directory;
}

/**
 * Change review tabs (DX.6), and the link from a review to its terminal's prompt. The review
 * itself knows nothing of terminals; this is where the two features meet.
 */
export function useReviewTabs({
  workspace,
  sessions,
  narrow,
  chats,
}: {
  workspace: Workspace;
  sessions: TerminalSession[];
  narrow: boolean;
  /** The chat tabs, read when comments go to an agent session no tab runs. */
  chats?: () => { askAgent(handoff: HandoffOf<'askAgent'>): boolean };
}) {
  const [reviews, setReviews] = useState<Review[]>([]);
  /**
   * `folder` is the tab's own unless another one of its machine is given, such as a worktree.
   * `base` is what to compare, the working tree unless given, such as two branches (GV.4).
   */
  const open = (
    session: TerminalSession,
    shown = session.snapshot().directory,
    base: DiffBase = workingTree,
  ) => {
    const source = sessionSource(session);
    if (!reviewable(session) || !shown || !source) return;
    // A Windows shell may spell a folder with backslashes, which Git and the Git view write as `/`.
    const folder = gitPath(shown);
    const existing = reviews.find(
      (r) =>
        r.to.kind === 'tab' &&
        r.to.tabId === session.tabId &&
        r.to.connectionId === session.connectionId &&
        r.folder === folder &&
        sameBase(r.base, base),
    );
    if (existing) return workspace.open(refOf(existing));
    const review: Review = {
      id: crypto.randomUUID(),
      to: { kind: 'tab', tabId: session.tabId, connectionId: session.connectionId },
      name: session.profile.name,
      folder,
      source,
      base,
    };
    setReviews((old) => [...old, review]);
    // Beside its terminal, so the comments and the prompt they fill are in view together.
    const group = groupOfTab(workspace.layout.root, sessionKey(session.tabId));
    workspace.open(
      refOf(review),
      group && !narrow ? { groupId: group.id, side: 'right' } : undefined,
    );
  };
  /**
   * An agent session's review, in the session's folder on its machine, with its scope on. Its
   * comments go to the tab or chat running the session when they are sent.
   */
  const openAgent = ({ source, name, chat, ...session }: AgentReview) => {
    const folder = gitPath(session.cwd);
    const existing = reviews.find(
      (r) => r.session?.sessionId === session.sessionId && r.session.machine === session.machine,
    );
    if (existing) return workspace.open(refOf(existing));
    const { machine, sessionId } = session;
    const review: Review = {
      id: crypto.randomUUID(),
      to: { kind: 'agent', machine, sessionId, chat },
      name,
      folder,
      source,
      base: workingTree,
      session,
    };
    setReviews((old) => [...old, review]);
    workspace.open(refOf(review));
  };
  /** Pastes without Enter, and only into a live connection that types into itself alone. */
  const deliver = (review: Review, format: (multiline: boolean) => string) =>
    deliverReview(review.to, {
      tabs: sessions,
      paste: (session) => {
        // Without bracketed paste a line break would run the line, so the text stays on one line.
        session.terminal.paste(format(session.terminal.modes.bracketedPasteMode));
        const key = sessionKey(session.tabId);
        const group = groupOfTab(workspace.layout.root, key);
        if (group) workspace.select(group.id, key);
        requestAnimationFrame(() => session.terminal.focus());
      },
      ask: (place, session) =>
        !!chats?.().askAgent({
          kind: 'askAgent',
          place,
          session,
          draft: { title: titleOf(review), text: format(true) },
        }),
    });
  const find = (tab: ReviewRef) => reviews.find((r) => r.id === tab.id);
  const titleOf = ({ base, name }: Review) =>
    base.kind === 'refs'
      ? tr('app.useReviewTabs.compareRefs', { name, right: refLabel(base.right) })
      : tr('app.useReviewTabs.reviewChanges', { name });
  /** Closes a review tab and forgets its list. False for a key that is not a review. */
  const close = (key: string) => {
    const review = reviews.find((r) => tabKey(refOf(r)) === key);
    if (!review) return false;
    setReviews((old) => old.filter((r) => r !== review));
    workspace.close(key);
    return true;
  };
  return {
    order: reviews.map(refOf),
    open,
    openAgent,
    close,
    /** The words on a review tab's header, for the palette. */
    title: (key: string) => {
      const review = reviews.find((r) => tabKey(refOf(r)) === key);
      return review && titleOf(review);
    },
    /** The terminal a focused review tab came from, so the sidebar and chats follow it. */
    owner: (key: string) => {
      const to = reviews.find((r) => tabKey(refOf(r)) === key)?.to;
      return to?.kind === 'tab' ? sessions.find((t) => t.tabId === to.tabId) : undefined;
    },
    renderTab: (tab: ReviewRef, active: boolean, select: () => void) => {
      const review = find(tab);
      return (
        review && (
          <PlainTab
            tabKey={tabKey(tab)}
            title={titleOf(review)}
            active={active}
            select={select}
            close={() => close(tabKey(tab))}
          />
        )
      );
    },
    renderCell: (tab: ReviewRef) => {
      const review = find(tab);
      return (
        review && (
          <ReviewPane
            source={review.source}
            folder={review.folder}
            base={review.base}
            session={review.session}
            target={review.name}
            send={(format) => deliver(review, format)}
          />
        )
      );
    },
  };
}
