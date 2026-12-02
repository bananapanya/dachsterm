import { tr } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { ContextMenu, type MenuRequest } from '../../components/ContextMenu';
import { useHandoff } from '../../lib/handoff';
import { askFromTab, asksAgent, failedCommandDraft } from './agentDraft';
import type { TerminalSession } from './session';
import { commandMarksOf } from './commandMarks';
import './commandMarks.css';

type Shown = { line: number; exit: number; top: number; height: number };

/**
 * A bar at the left of each failed command's line. xterm's decorations need its proposed API,
 * which stays off, so this places its own marks over the screen from the marker lines. Where a
 * chat can open, a click on a bar offers to ask an agent about that command.
 */
export function FailedCommandMarks({ session }: { session: TerminalSession }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown[]>([]);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const handoff = useHandoff();
  const asking = handoff.can('askAgent') && asksAgent(session);
  const ask = (line: number) => {
    const failed = commandMarksOf(session.terminal)?.failedAt(line);
    const sent = failed && askFromTab(session, failedCommandDraft(failed));
    if (sent) handoff.send(sent);
    else session.notice(tr('terminal.failedCommandMarks.outputGone'));
  };
  useEffect(() => {
    const { terminal } = session;
    const marks = commandMarksOf(terminal);
    if (!marks) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const screen = terminal.element?.querySelector<HTMLElement>('.xterm-screen');
      const buffer = terminal.buffer.active;
      const base = anchor.current?.getBoundingClientRect();
      if (!screen || !base || buffer.type !== 'normal' || !terminal.rows) return setShown([]);
      const box = screen.getBoundingClientRect();
      const height = box.height / terminal.rows;
      const top = buffer.viewportY;
      setShown(
        marks
          .failedLines()
          .filter(({ line }) => line >= top && line < top + terminal.rows)
          .map(({ line, exit }) => ({
            line,
            exit,
            top: box.top - base.top + (line - top) * height,
            height,
          })),
      );
    };
    const schedule = () => {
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
            key={mark.line}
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
          key={mark.line}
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
                { label: tr('terminal.failedCommandMarks.askAgent'), run: () => ask(mark.line) },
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
