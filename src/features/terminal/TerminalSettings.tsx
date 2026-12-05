import { richText, tr } from '../../lib/i18n';
import { Dialog } from '../../components/Dialog';
import { SettingGroup as Group, SettingRow as Row } from '../../components/SettingRows';
import { AgentHookGuide } from './AgentHookGuide';
import { HighlightSettings } from './HighlightSettings';
import { NotificationPermission } from './NotificationPermission';
import {
  fontSizeChoices,
  isMacPlatform,
  longCommandChoices,
  saveTerminalDisplay,
  saveTerminalPreferences,
  useTerminalDisplay,
  useTerminalPreferences,
  type TerminalPreferences,
} from './preferences';
import { useState, type ReactNode } from 'react';
import './terminalSettings.css';

type Toggle = keyof {
  [K in keyof TerminalPreferences as TerminalPreferences[K] extends boolean ? K : never]: true;
};

/** Terminal settings on their own, for a detached window that has no app settings. */
export function TerminalSettings({
  close,
  agentHooks,
}: {
  close: () => void;
  agentHooks?: ReactNode;
}) {
  return (
    <Dialog
      title={tr('terminal.terminalSettings.terminalSettings')}
      description={tr('terminal.terminalSettings.appliesImmediatelyToAllTerminals')}
      className="terminal-settings-dialog"
      close={close}
    >
      <TerminalSettingsPanel agentHooks={agentHooks} />
    </Dialog>
  );
}

/**
 * Settings shared by every terminal, grouped by what they act on. Settings that belong to one
 * connection stay in its session form, and the session log and a pinned guide stay in the tab menu.
 * Problems show inside the dialog, which has no pane. `openGit` is absent in a detached window,
 * which has no app settings to go to.
 */
export function TerminalSettingsPanel({
  openGit,
  agentHooks,
}: {
  openGit?: () => void;
  /** The machines with the agent status hooks, which the app lists (AW.1). */
  agentHooks?: ReactNode;
}) {
  const { fontSize, scrollback } = useTerminalDisplay();
  const preferences = useTerminalPreferences();
  const [message, setMessage] = useState('');
  const failed = () => setMessage(tr('terminal.terminalSettings.failedToSaveTerminalSettings'));
  const save = (patch: Partial<TerminalPreferences>) => {
    try {
      saveTerminalPreferences(patch);
    } catch {
      failed();
    }
  };
  const toggles = (items: (readonly [Toggle, string])[]) =>
    items.map(([key, label]) => (
      <Row key={key} label={label}>
        <input
          type="checkbox"
          className="switch"
          checked={preferences[key]}
          onChange={(e) => save({ [key]: e.target.checked })}
        />
      </Row>
    ));
  return (
    <>
      <Group title={tr('terminal.terminalSettings.show')}>
        <Row label={tr('terminal.terminalSettings.fontSize')}>
          <select
            aria-label={tr('terminal.terminalSettings.fontSize')}
            value={fontSize}
            onChange={(e) => {
              try {
                saveTerminalDisplay({ fontSize: Number(e.target.value) });
              } catch {
                failed();
              }
            }}
          >
            {fontSizeChoices(fontSize).map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </Row>
        <Row label={tr('terminal.terminalSettings.scrollHistory')}>
          <select
            aria-label={tr('terminal.terminalSettings.scrollback')}
            value={scrollback}
            onChange={(e) => {
              try {
                saveTerminalDisplay({ scrollback: Number(e.target.value) });
              } catch {
                failed();
              }
            }}
          >
            {[1000, 5000, 10000].map((n) => (
              <option key={n} value={n}>
                {richText('terminal.terminalSettings.lines', { value1: n.toLocaleString() })}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      <Group
        title={tr('terminal.terminalSettings.mouseKeyboard')}
        note={tr('terminal.terminalSettings.supportsCtrlCmdShiftC')}
      >
        {toggles([
          ['copyOnSelect', tr('terminal.terminalSettings.automaticCopyOnMouseSelection')],
          ['rightClickPaste', tr('terminal.terminalSettings.pasteOnRightClick')],
          ...(isMacPlatform
            ? ([['macOptionAsMeta', tr('terminal.terminalSettings.useOptionKeyAsMeta')]] as const)
            : []),
        ])}
        <Row label={tr('terminal.terminalSettings.backspaceSendsInput')}>
          <select
            aria-label={tr('terminal.terminalSettings.backspaceSendsInput')}
            value={preferences.backspace}
            onChange={(e) => save({ backspace: e.target.value as 'del' | 'bs' })}
          >
            <option value="del">{tr('terminal.terminalSettings.delDefaultBehavior')}</option>
            <option value="bs">{tr('terminal.terminalSettings.ctrlHForOlderServer')}</option>
          </select>
        </Row>
      </Group>
      <Group
        title={tr('terminal.terminalSettings.programIntegration')}
        note={tr('terminal.terminalSettings.pathFollowingAndPromptAuto')}
      >
        {toggles([
          ['programGuide', tr('terminal.terminalSettings.autoDisplayPromptDuringExecution')],
          ['followDirectory', tr('terminal.terminalSettings.pathFollowingInNewFile')],
          ['programStatus', tr('terminal.terminalSettings.displayRunningProgramStatusIn')],
          ['clipboardWrite', tr('terminal.terminalSettings.allowClipboardCopyFromPrograms')],
        ])}
      </Group>
      <p className="field-help">
        {richText('terminal.terminalSettings.gitAutoDetectionAndDisplay', {
          value1: openGit ? (
            <button type="button" className="link-button" onClick={openGit}>
              {tr('terminal.terminalSettings.settingsGit')}
            </button>
          ) : (
            tr('terminal.terminalSettings.mainWindowSettingsGit')
          ),
        })}
      </p>
      <Group title={tr('terminal.terminalSettings.alert')}>
        {toggles([
          ['osNotifications', tr('terminal.terminalSettings.showProgramStatusInOs')],
          ['bellNotifications', tr('terminal.terminalSettings.displayTerminalBellAsOs')],
        ])}
        <NotificationPermission />
        <Row label={tr('terminal.terminalSettings.longCommandCompletionNotificationWhen')}>
          <select
            aria-label={tr('terminal.terminalSettings.longCommandCompletionNotification')}
            value={preferences.longCommandNotify}
            onChange={(e) => save({ longCommandNotify: Number(e.target.value) })}
          >
            {longCommandChoices.map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds === 0
                  ? tr('terminal.terminalSettings.click')
                  : seconds < 60
                    ? tr('terminal.terminalSettings.secondsOrLonger', { seconds })
                    : tr('terminal.terminalSettings.minutesOrLonger', { value1: seconds / 60 })}
              </option>
            ))}
          </select>
        </Row>
      </Group>
      <HighlightSettings />
      <section className="dialog-section" aria-label={tr('terminal.terminalSettings.cliAgent')}>
        <h3>{tr('terminal.terminalSettings.cliAgent')}</h3>
        <AgentHookGuide notice={setMessage} machines={agentHooks} />
      </section>
      {message && <p role="status">{message}</p>}
    </>
  );
}
