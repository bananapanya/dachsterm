import { onLocaleChange, richText, tr } from '../../lib/i18n';
import { useCallback, useSyncExternalStore } from 'react';
import type { Terminal } from '@xterm/xterm';
import { isMac } from '../../lib/platform';
import { guideKeys, type GuideProgram } from './guideData';
import type { TerminalSession } from './session';
import { usePaneView } from './paneView';
import { useTerminalPreferences } from './preferences';
import './assistant.css';
/** Keys shown in the status bar itself; the rest are in the full table. */
const INLINE_KEYS = 5;
const guideNote = (program: GuideProgram) =>
  program === 'vi' || program === 'vim'
    ? tr('terminal.commandGuide.currentModeIsNotDetected')
    : program === 'tail' || program === 'cat'
      ? tr('terminal.commandGuide.noCustomSearchOrPage')
      : tr('terminal.commandGuide.thisIsForGuidanceOnly');

function buildAutoNote() {
  return tr('terminal.commandGuide.autoShowsWhenRunningVi');
}
let autoNote = buildAutoNote();
onLocaleChange(() => {
  autoNote = buildAutoNote();
});

/** Whether a full-screen program such as vim or top has switched to the alternate screen. */
function useAlternateScreen(terminal: Terminal) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const subscription = terminal.buffer.onBufferChange(listener);
      return () => subscription.dispose();
    },
    [terminal],
  );
  return useSyncExternalStore(subscribe, () => terminal.buffer.active.type === 'alternate');
}

/**
 * The program guide in the status bar. It shows a few keys while a known program runs and opens
 * the full table on request. A full-screen program it cannot name gets a general notice, since a
 * name is never guessed from the screen. It only displays keys; it never sends or intercepts them.
 */
export function ProgramGuide({ session }: { session: TerminalSession }) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const view = usePaneView(session.view);
  const { programGuide } = useTerminalPreferences();
  const alternate = useAlternateScreen(session.terminal);
  const program = view.pinned ?? (programGuide ? state.guideProgram : null);
  const fullScreen = !program && programGuide && alternate;
  const close = () => session.view.set({ guide: false });
  return (
    <div
      className="program-guide"
      role="group"
      aria-label={tr('terminal.commandGuide.programControlPanel')}
    >
      {fullScreen && (
        <span className="guide-inline">
          <strong>{tr('terminal.commandGuide.runningInFullScreenMode')}</strong>
          {/* xterm forces a selection with Shift elsewhere; on a Mac it needs an Option setting. */}
          {!isMac && (
            <span className="guide-key">
              {richText('terminal.commandGuide.selectText', {
                value1: <kbd>{tr('terminal.commandGuide.shiftDrag')}</kbd>,
              })}
            </span>
          )}
        </span>
      )}
      {program && (
        <span className="guide-inline">
          <strong>{program}</strong>
          {guideKeys[program].slice(0, INLINE_KEYS).map(([name, key]) => (
            <span key={name} className="guide-key">
              <kbd>{key}</kbd> {name}
            </span>
          ))}
        </span>
      )}
      {(program || fullScreen) && (
        <button aria-expanded={view.guide} onClick={() => session.view.set({ guide: !view.guide })}>
          {tr('terminal.commandGuide.viewAll')}
        </button>
      )}
      {view.pinned && (
        <button onClick={() => session.view.set({ pinned: null })}>
          {tr('terminal.commandGuide.unpin')}
        </button>
      )}
      {view.guide && (
        <section
          className="guide-popover"
          aria-label={tr('terminal.commandGuide.viewAllControlPanels')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            }
          }}
        >
          <div className="guide-controls">
            <strong>
              {richText('terminal.commandGuide.manipulation', {
                value1: program ? ` · ${program}` : '',
              })}
            </strong>
            <select
              aria-label={tr('terminal.commandGuide.selectAndPinControlPanel')}
              value={view.pinned ?? ''}
              onChange={(e) =>
                session.view.set({ pinned: (e.target.value || null) as GuideProgram })
              }
            >
              <option value="">{tr('terminal.commandGuide.autoUnpin')}</option>
              {Object.keys(guideKeys).map((p) => (
                <option key={p} value={p}>
                  {richText('terminal.commandGuide.fixed', { p })}
                </option>
              ))}
            </select>
            <button aria-label={tr('terminal.commandGuide.closeControlPanel')} onClick={close}>
              ×
            </button>
          </div>
          {program ? (
            <>
              <dl>
                {guideKeys[program].map(([name, key]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>
                      <kbd>{key}</kbd>
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="muted">{guideNote(program)}</p>
            </>
          ) : (
            <>
              <p>{tr('terminal.commandGuide.couldNotDetectCurrentlyRunning')}</p>
              <p className="muted guide-auto">{autoNote}</p>
            </>
          )}
        </section>
      )}
    </div>
  );
}
