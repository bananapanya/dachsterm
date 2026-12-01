import { richText, tr } from '../../lib/i18n';
import { useState, type FormEvent } from 'react';
import { ContextMenu, type MenuRequest } from '../../components/ContextMenu';
import { Dialog, defaultChoice } from '../../components/Dialog';
import { errorText } from '../../lib/ipc';
import { CheckRows } from './CheckRows';
import { checkSummary, rowText, type CheckRow, type CheckStart } from './portCheck';
import { hostPort } from './serviceCheck';
import type { Source } from './sourceLink';
import { usePortCheck } from './usePortCheck';

type Confirmation = Extract<CheckStart, { state: 'needsConfirmation' }>;

/** A long list opens on the open ports, which is what such a check is for. */
const MANY_RESULTS = 16;

export function PortOpenTool({
  source,
  sourceName,
  viewService,
}: {
  source: Source | null;
  sourceName: string;
  viewService?: (target: string) => void;
}) {
  const [targets, setTargets] = useState('');
  const [ports, setPorts] = useState('');
  const [seconds, setSeconds] = useState('3');
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const check = usePortCheck();
  const { state } = check;

  async function run(confirmed: boolean) {
    if (!source) return;
    const timeoutSeconds = Number(seconds);
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 30) {
      setError(tr('tools.portOpenTool.timeoutIsBetween1And'));
      return;
    }
    setError('');
    setConfirmation(null);
    try {
      const answer = await check.start({ source, targets, ports, timeoutSeconds, confirmed });
      if (answer.state === 'needsConfirmation') setConfirmation(answer);
      else setShowAll(false);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function recheck(row: CheckRow) {
    if (!source) return;
    setError('');
    try {
      await check.start({
        source,
        targets: row.host,
        ports: String(row.port),
        timeoutSeconds: Number(seconds) || 3,
        confirmed: true,
        keep: true,
      });
    } catch (e) {
      setError(errorText(e));
    }
  }

  const openMenu = (row: CheckRow, at: MenuRequest['at']) =>
    setMenu({
      at,
      items: [
        {
          label: tr('common.copy'),
          // Refused only without clipboard permission, and there is nothing to do about that here.
          run: () => void navigator.clipboard.writeText(rowText(row, sourceName)).catch(() => {}),
        },
        {
          label: tr('tools.portOpenTool.retryCheck'),
          run: () => void recheck(row),
          disabled: state.running || !source,
        },
        ...(viewService
          ? [
              {
                label: tr('tools.portOpenTool.viewViaServiceConnection'),
                run: () => viewService(hostPort(row.host, row.port)),
              },
            ]
          : []),
      ],
    });

  const many = state.rows.length > MANY_RESULTS || state.total > MANY_RESULTS;
  const shown = many && !showAll ? state.rows.filter((row) => row.outcome === 'open') : state.rows;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (state.running) check.stop();
    else void run(false);
  };
  const summary = checkSummary(state);
  return (
    <>
      <form className="tool-form" noValidate onSubmit={submit}>
        <label>
          {tr('tools.portOpenTool.target')}
          <input
            value={targets}
            placeholder="10.0.0.5, db.example, 10.0.0.0/24"
            spellCheck={false}
            onChange={(event) => setTargets(event.target.value)}
          />
        </label>
        <label>
          {tr('common.port')}
          <input
            value={ports}
            placeholder="22,80,8000-8100"
            spellCheck={false}
            onChange={(event) => setPorts(event.target.value)}
          />
        </label>
        <label className="tool-seconds">
          {tr('tools.portOpenTool.timeoutSeconds')}
          <input
            type="number"
            min={1}
            max={30}
            value={seconds}
            onChange={(event) => setSeconds(event.target.value)}
          />
        </label>
        <button
          className={state.running ? undefined : 'primary'}
          type="submit"
          disabled={!state.running && !source}
        >
          {state.running ? tr('common.cancel') : tr('tools.portOpenTool.check')}
        </button>
      </form>
      {!source && (
        <p className="tool-pending">{tr('tools.portOpenTool.selectASourceSessionAnd')}</p>
      )}
      {error && (
        <p className="tool-error" role="alert">
          {error}
        </p>
      )}
      {state.notice && <p className="tool-notice">{state.notice}</p>}
      {(summary || state.ended || state.cancelled) && (
        <div className="tool-summary" aria-live="polite">
          <span>
            {[summary, state.cancelled && tr('tools.portOpenTool.cancelled'), state.ended]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {many && !state.running && (
            <label>
              <input
                type="checkbox"
                checked={showAll}
                onChange={(event) => setShowAll(event.target.checked)}
              />
              {tr('tools.portOpenTool.viewAllResults')}
            </label>
          )}
        </div>
      )}
      {shown.length > 0 && <CheckRows rows={shown} menu={openMenu} />}
      {menu && (
        <ContextMenu
          at={menu.at}
          items={menu.items}
          label={tr('tools.portOpenTool.result')}
          close={() => setMenu(null)}
        />
      )}
      {confirmation && (
        <Dialog
          title={tr('tools.portOpenTool.checkMultipleTargets')}
          size="small"
          close={() => setConfirmation(null)}
        >
          <p>
            {richText('tools.portOpenTool.hostsPortsAttemptingConnectionsIn', {
              hosts: confirmation.hosts,
              ports: confirmation.ports,
              value3: (
                <strong>
                  {richText('tools.portOpenTool.times', { attempts: confirmation.attempts })}
                </strong>
              ),
            })}
          </p>
          <p>{tr('tools.portOpenTool.useOnlyOnAuthorizedNetworks')}</p>
          <div className="form-actions">
            <button type="button" onClick={() => setConfirmation(null)}>
              {tr('common.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              ref={defaultChoice}
              onClick={() => void run(true)}
            >
              {richText('tools.portOpenTool.checks', { attempts: confirmation.attempts })}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
