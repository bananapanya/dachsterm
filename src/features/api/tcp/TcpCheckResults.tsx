import { useMemo, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { CheckResults } from '../response/CheckResults';
import type { Entry } from './model';

export function TcpCheckResults({
  items,
  configured,
  compose,
}: {
  items: Entry[];
  configured: boolean;
  compose(): void;
}) {
  const t = useTranslation();
  const replies = useMemo(
    () =>
      items.filter(
        (entry) => !entry.outgoing && entry.checks?.some((r) => r.kind !== 'extraction'),
      ),
    [items],
  );
  const [pinned, setPinned] = useState<Pick<Entry, 'seq' | 'timeMs'> | null>(null);
  function pin(entry: Entry | null) {
    setPinned(entry && { seq: entry.seq, timeMs: entry.timeMs });
  }
  const pinnedIndex = pinned
    ? replies.findIndex((entry) => entry.seq === pinned.seq && entry.timeMs === pinned.timeMs)
    : -1;
  const index = pinnedIndex < 0 ? replies.length - 1 : pinnedIndex;
  const reply = replies[index];
  return (
    <section className="tcp-check-results" aria-label={t('api.tcp.checkResults')}>
      <header className="tcp-panel-heading">
        <h3>{t('api.tcp.checkResults')}</h3>
        {replies.length > 1 && (
          <div className="tcp-check-history">
            <button
              disabled={index <= 0}
              title={t('api.tcp.previousReply')}
              aria-label={t('api.tcp.previousReply')}
              onClick={() => pin(replies[index - 1])}
            >
              <span className="tcp-previous-reply">
                <Icon name="chevron" size={14} />
              </span>
            </button>
            <span>
              {index + 1} / {replies.length}
            </span>
            <button
              disabled={index === replies.length - 1}
              title={t('api.tcp.nextReply')}
              aria-label={t('api.tcp.nextReply')}
              onClick={() => pin(index + 1 === replies.length - 1 ? null : replies[index + 1])}
            >
              <Icon name="chevron" size={14} />
            </button>
          </div>
        )}
      </header>
      {reply ? (
        <>
          <p className="tcp-checked-reply">
            <strong>{t('api.tcp.responseNumber', { seq: reply.seq })}</strong>
            <time dateTime={new Date(reply.timeMs).toISOString()}>
              {new Date(reply.timeMs).toLocaleTimeString()}
            </time>
          </p>
          <CheckResults checks={reply.checks.filter((r) => r.kind !== 'extraction')} />
        </>
      ) : (
        <div className="tcp-awaiting-checks">
          <p>{t(configured ? 'api.tcp.awaitCheckedReply' : 'api.tcp.unconfiguredChecks')}</p>
          {configured && <button onClick={compose}>{t('api.tcp.composeMessage')}</button>}
        </div>
      )}
    </section>
  );
}
