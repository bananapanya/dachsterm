import { useState } from 'react';
import { defaultChoice, Dialog } from '../components/Dialog';
import { tr } from '../lib/i18n';
import type { ApiEntry } from './useApiDocuments';
import './apiDiscard.css';

type ClosingTab = Pick<ApiEntry, 'id' | 'name' | 'documentKind' | 'method' | 'running'>;
function kind(entry: ClosingTab) {
  switch (entry.documentKind) {
    case 'load':
      return tr('api.load.mockScenario');
    case 'variables':
      return tr('api.vars.environment');
    case 'mock':
      return 'Mock';
    case 'runner':
      return tr('api.discardRunnerKind');
    case 'serverMeasurement':
      return tr('api.load.serverMeasurement');
    default:
      return entry.method || tr('api.requestTab');
  }
}

export function useApiDiscard() {
  const [confirm, setConfirm] = useState<{
    entries: ClosingTab[];
    finish: (discard: boolean) => void;
  } | null>(null);
  const finish = (discard: boolean) => {
    confirm?.finish(discard);
    setConfirm(null);
  };
  const running = confirm?.entries.some((entry) => entry.running);
  return {
    setConfirm,
    dialog: confirm && (
      <Dialog
        portal
        size="small"
        title={tr(running ? 'api.endRunTitle' : 'api.discardTitle', {
          count: confirm.entries.length,
        })}
        close={() => finish(false)}
      >
        <ul className="api-discard-list">
          {confirm.entries.map((entry) => (
            <li key={entry.id}>
              <span className="api-discard-kind">{kind(entry)}</span>
              <strong>{entry.name}</strong>
              {entry.running && (
                <span className="api-discard-running">{tr('api.load.closeStopsRun')}</span>
              )}
            </li>
          ))}
        </ul>
        <div className="form-actions">
          <button ref={defaultChoice} onClick={() => finish(false)}>
            {tr('common.cancel')}
          </button>
          <button className="danger-quiet" onClick={() => finish(true)}>
            {tr(running ? 'api.endRunClose' : 'api.discard')}
          </button>
        </div>
      </Dialog>
    ),
  };
}
