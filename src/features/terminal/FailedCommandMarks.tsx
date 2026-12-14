import { tr } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { ContextMenu, type MenuRequest } from '../../components/ContextMenu';
import { useHandoff } from '../../lib/handoff';
import { askFromTab, asksAgent, failedCommandDraft } from './agentDraft';
import type { TerminalSession } from './session';
import { commandMarksOf } from './commandMarks';
import './commandMarks.css';

type Shown = { id: number; exit: number; top: number; height: number };

/**
 * A bar at the left of each visible failed command. Where a chat can open, a click on a bar
 * offers to ask an agent about that command.
 */
export function FailedCommandMarks({ session }: { session: TerminalSession }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown[]>([]);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const handoff = useHandoff();
  const asking = handoff.can('askAgent') && asksAgent(session);
  const ask = (id: number) => {
    const failed = commandMarksOf(session.terminal)?.failedById(id);
    const sent = failed && askFromTab(session, failedCommandDraft(failed));
    if (sent) handoff.send(sent);
    else session.notice(tr('terminal.failedCommandMarks.outputGone'));
  };
  useEffect(() => {
    const { terminal } = session;
    const marks = commandMarksOf(terminal);
    if (!marks) return;
    let frame = 0;
    let showing = false;
    const clear = () => {
      if (showing) setShown([]);
      showing = false;
    };
    const measure = () => {
      frame = 0;
      const buffer = terminal.buffer.active;
      if (buffer.type !== 'normal' || !terminal.rows) return clear();
      const top = buffer.viewportY;
      const visible = marks.failedLines(top, top + terminal.rows);
      if (!visible.length) return clear();
      const screen = terminal.element?.querySelector<HTMLElement>('.xterm-screen');
      const base = anchor.current?.getBoundingClientRect();
      if (!screen || !base) return clear();
      const box = screen.getBoundingClientRect();
      const height = box.height / terminal.rows;
      showing = true;
      setShown(
        visible.map(({ id, line, exit }) => ({
          id,
          exit,
          top: box.top - base.top + (line - top) * height,
          height,
        })),
      );
    };
    const schedule = () => {
      if (!showing && !marks.hasFailures) return;
      frame ||= requestAnimationFrame(measure);
    };
    schedule();
    const unsubscribe = marks.subscribe(schedule);
    const scrolled = terminal.onScroll(schedule);
    const resized = terminal.onResize(schedule);
    const buffer = terminal.buffer.onBufferChange(schedule);
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      scrolled.dispose();
      resized.dispose();
      buffer.dispose();
    };
  }, [session]);
  if (!asking)
    return (
      <div className="command-marks" ref={anchor} aria-hidden="true">
        {shown.map((mark) => (
          <span
            key={mark.id}
            className="command-failed"
            style={{ top: mark.top, height: mark.height }}
            title={tr('terminal.failedCommandMarks.failedCommandExitCode', { exit: mark.exit })}
          />
        ))}
      </div>
    );
  return (
    <div className="command-marks" ref={anchor}>
      {shown.map((mark) => (
        <button
          key={mark.id}
          type="button"
          // The terminal keeps the keyboard; the bars are for the pointer.
          tabIndex={-1}
          className="command-failed asks"
          style={{ top: mark.top, height: mark.height }}
          title={tr('terminal.failedCommandMarks.failedCommandExitCode', { exit: mark.exit })}
          aria-label={tr('terminal.failedCommandMarks.failedCommandExitCode', { exit: mark.exit })}
          onClick={(event) =>
            setMenu({
              at: { x: event.clientX, y: event.clientY },
              items: [
                { label: tr('terminal.failedCommandMarks.askAgent'), run: () => ask(mark.id) },
              ],
            })
          }
        />
      ))}
      {menu && (
        <ContextMenu
          label={tr('terminal.failedCommandMarks.menu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}
