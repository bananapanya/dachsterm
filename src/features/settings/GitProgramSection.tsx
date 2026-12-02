import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import { isMac } from '../../lib/platform';

type GitProgramInfo = {
  chosen: string | null;
  found: string | null;
  version: string | null;
  problem: string | null;
};

/** Which git this PC's tabs run. WSL and servers each use the git on their own `PATH`. */
export function GitProgramSection() {
  const [info, setInfo] = useState<GitProgramInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call<GitProgramInfo>('git_program_info').then(setInfo, (e: unknown) => setError(errorText(e)));
  }, []);
  async function set(path: string | null) {
    setBusy(true);
    try {
      setInfo(await call<GitProgramInfo>('git_program_set', { path }));
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function pick() {
    try {
      const path = await call<string | null>('git_program_pick');
      if (path) await set(path);
    } catch (e) {
      setError(errorText(e));
    }
  }
  const inUse = info?.chosen ?? info?.found;
  const missing = info && !inUse && !info.problem;
  return (
    <section
      className="dialog-section git-program"
      aria-label={tr('settings.gitProgramSection.gitLocation')}
    >
      <h3>{tr('settings.gitProgramSection.gitLocationOnThisPc')}</h3>
      <p>{tr('settings.gitProgramSection.wslAndServerUseGit')}</p>
      {info && (
        <dl className="git-program-facts">
          <dt>{tr('settings.gitProgramSection.inUse')}</dt>
          <dd>
            {inUse ? <code>{inUse}</code> : tr('common.none')}
            {info.chosen
              ? tr('settings.gitProgramSection.specifyDirectly')
              : inUse
                ? tr('settings.gitProgramSection.autoDetected')
                : ''}
          </dd>
          {info.version && (
            <>
              <dt>{tr('settings.gitProgramSection.version')}</dt>
              <dd>{info.version}</dd>
            </>
          )}
          {info.chosen && (
            <>
              <dt>{tr('settings.gitProgramSection.autoDetectedPath')}</dt>
              <dd>{info.found ? <code>{info.found}</code> : tr('common.none')}</dd>
            </>
          )}
        </dl>
      )}
      {missing && (
        <p>
          {richText('settings.gitProgramSection.gitNotFoundOnThis', {
            value1: isMac ? (
              <>
                {richText('settings.gitProgramSection.installCommandLineToolsFor', {
                  value1: <code>xcode-select --install</code>,
                })}
              </>
            ) : (
              tr('settings.gitProgramSection.installGitForWindowsAnd')
            ),
          })}
        </p>
      )}
      {info?.problem && <p role="alert">{info.problem}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="git-config-actions">
        <button type="button" disabled={busy} onClick={() => void pick()}>
          {tr('settings.gitProgramSection.selectFile')}
        </button>
        {info?.chosen && (
          <button type="button" disabled={busy} onClick={() => void set(null)}>
            {tr('settings.gitProgramSection.revertToAutoDetection')}
          </button>
        )}
      </div>
    </section>
  );
}
