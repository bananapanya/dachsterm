import { tr } from '../lib/i18n';
import { useState } from 'react';
import { SettingGroup, SettingRow } from '../components/SettingRows';
import { gitStatusText, syncText, type GitRepo } from '../features/git/gitStatus';
import {
  saveTerminalPreferences,
  useTerminalPreferences,
  type TerminalPreferences,
} from '../features/terminal/preferences';
import '../features/files/files.css';
import { saveGitDisplay, useGitDisplay, type GitDisplay } from '../lib/gitDisplay';
import { badgeSuffix, badgeText } from './promptBadge';
import './gitDisplaySettings.css';

type TreeRow = { name: string; mark: 'M' | '?' | 'folder' };

/** A small repository shown the way the chosen settings would show it. */
function GitDisplayPreview({
  promptBranch,
  display,
}: {
  promptBranch: TerminalPreferences['promptBranch'];
  display: GitDisplay;
}) {
  const { detail, treeMarks, statusBar, untracked } = display;
  const newFiles =
    untracked === 'files'
      ? [tr('app.gitDisplaySettings.notesTodoTxt'), tr('app.gitDisplaySettings.notesMeetingTxt')]
      : ['notes/'];
  const repo: GitRepo = {
    kind: 'repo',
    root: '/srv/app',
    branch: 'main',
    oid: 'abc1234',
    upstream: 'origin/main',
    ahead: 1,
    behind: 2,
    truncated: false,
    entries: [
      { path: 'src/app.ts', mark: 'M' },
      ...newFiles.map((path) => ({ path, mark: '?' as const })),
    ],
  };
  const rows: TreeRow[] = [
    { name: 'src', mark: 'folder' },
    { name: 'src/app.ts', mark: 'M' },
    ...newFiles.map((name) => ({ name, mark: '?' as const })),
  ];
  const suffix = badgeSuffix(
    detail === 'branch' ? null : String(repo.entries.length),
    detail === 'sync' ? syncText(repo) : '',
  );
  return (
    <div className="git-preview" role="group" aria-label={tr('app.gitDisplaySettings.previewView')}>
      <div className="git-preview-terminal">
        <code>dev@server:~/app$</code>
        {promptBranch !== 'off' && (
          <code data-testid="preview-badge">{badgeText('main', suffix)}</code>
        )}
      </div>
      <ul className="git-preview-tree" aria-label={tr('app.gitDisplaySettings.previewFileList')}>
        {rows.map((row) => (
          <li key={row.name}>
            <span data-git-name={treeMarks === 'letter' ? undefined : row.mark}>{row.name}</span>
            {treeMarks !== 'color' && (
              <small className="file-git-mark" data-mark={row.mark}>
                {row.mark === 'folder' ? '•' : row.mark}
              </small>
            )}
          </li>
        ))}
      </ul>
      <div className="git-preview-status" data-testid="preview-status">
        {statusBar
          ? gitStatusText(repo, detail)
          : tr('app.gitDisplaySettings.doNotDisplayInStatus')}
      </div>
    </div>
  );
}

/** How Git shows up around the app. Applied as it changes, like the other settings here. */
export function GitDisplaySettings() {
  const preferences = useTerminalPreferences();
  const display = useGitDisplay();
  const [message, setMessage] = useState('');
  const failed = () => setMessage(tr('app.gitDisplaySettings.failedToSaveDisplaySettings'));
  const saveTerminal = (patch: Partial<TerminalPreferences>) => {
    try {
      saveTerminalPreferences(patch);
    } catch {
      failed();
    }
  };
  const save = (patch: Partial<GitDisplay>) => {
    try {
      saveGitDisplay(patch);
    } catch {
      failed();
    }
  };
  return (
    <>
      <SettingGroup
        title={tr('app.gitDisplaySettings.displayMode')}
        note={tr('app.gitDisplaySettings.gitAutoRefreshRunsA')}
      >
        <SettingRow label={tr('app.gitDisplaySettings.branchInTerminal')}>
          <select
            aria-label={tr('app.gitDisplaySettings.branchInTerminal')}
            value={preferences.promptBranch}
            onChange={(e) =>
              saveTerminal({ promptBranch: e.target.value as TerminalPreferences['promptBranch'] })
            }
          >
            <option value="right">{tr('app.gitDisplaySettings.rightSideOfPrompt')}</option>
            <option value="off">{tr('app.gitDisplaySettings.click')}</option>
          </select>
        </SettingRow>
        <SettingRow label={tr('app.gitDisplaySettings.displayContent')}>
          <select
            aria-label={tr('app.gitDisplaySettings.displayContent')}
            value={display.detail}
            onChange={(e) => save({ detail: e.target.value as GitDisplay['detail'] })}
          >
            <option value="branch">{tr('app.gitDisplaySettings.branchOnly')}</option>
            <option value="changes">{tr('app.gitDisplaySettings.changeCount')}</option>
            <option value="sync">
              {tr('app.gitDisplaySettings.includingLeadingAndTrailingWhitespace')}
            </option>
          </select>
        </SettingRow>
        <SettingRow label={tr('app.gitDisplaySettings.fileTree')}>
          <select
            aria-label={tr('app.gitDisplaySettings.fileTree')}
            value={display.treeMarks}
            onChange={(e) => save({ treeMarks: e.target.value as GitDisplay['treeMarks'] })}
          >
            <option value="letter">{tr('app.gitDisplaySettings.charactersM')}</option>
            <option value="color">{tr('app.gitDisplaySettings.fileNameColor')}</option>
            <option value="both">{tr('app.gitDisplaySettings.both')}</option>
          </select>
        </SettingRow>
        <SettingRow label={tr('app.gitDisplaySettings.showStatusBar')}>
          <input
            type="checkbox"
            className="switch"
            checked={display.statusBar}
            onChange={(e) => save({ statusBar: e.target.checked })}
          />
        </SettingRow>
        <SettingRow label={tr('app.gitDisplaySettings.autoCheckGitStatus')}>
          <input
            type="checkbox"
            className="switch"
            checked={preferences.gitStatus}
            onChange={(e) => saveTerminal({ gitStatus: e.target.checked })}
          />
        </SettingRow>
        <SettingRow label={tr('app.gitDisplaySettings.untrackedFilesStatusBarFile')}>
          <select
            aria-label={tr('app.gitDisplaySettings.untrackedFiles')}
            value={display.untracked}
            onChange={(e) => save({ untracked: e.target.value as GitDisplay['untracked'] })}
          >
            <option value="folders">{tr('app.gitDisplaySettings.groupByFolder')}</option>
            <option value="files">{tr('app.gitDisplaySettings.oneFileAtATime')}</option>
          </select>
        </SettingRow>
      </SettingGroup>
      <GitDisplayPreview promptBranch={preferences.promptBranch} display={display} />
      {message && <p role="status">{message}</p>}
    </>
  );
}
