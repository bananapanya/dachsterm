import { tr } from '../../lib/i18n';
import { useSyncExternalStore } from 'react';
import type { ProgramStatus } from './programStatus';
import { programStateLabels, type ProgramSummary } from './programStatus';
import './agent.css';

const kindLabels: Record<NonNullable<ProgramSummary['kind']>, string> = {
  get permission() {
    return tr('terminal.statusBadge.approvalRequired');
  },
  get question() {
    return tr('terminal.statusBadge.responseRequired');
  },
  get auth() {
    return tr('terminal.statusBadge.authenticationRequired');
  },
};

export const useProgramSummary = (status: ProgramStatus) =>
  useSyncExternalStore(status.subscribe, status.snapshot);

export function programSummaryText(summary: ProgramSummary) {
  const kind = summary.kind && kindLabels[summary.kind];
  const estimated = summary.estimated && tr('terminal.statusBadge.estimated');
  return [programStateLabels[summary.state], kind, summary.detail, estimated]
    .filter(Boolean)
    .join(' · ');
}

/** Words carry the meaning and color only reinforces it. */
export function StatusBadge({ summary }: { summary: ProgramSummary }) {
  return (
    <small className={`program-status ${summary.state}`} title={programSummaryText(summary)}>
      {programStateLabels[summary.state]}
    </small>
  );
}
