import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import {
  ContextMenu,
  anchorBelow,
  isMenuKey,
  type MenuItem,
  type MenuPoint,
} from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { call, errorText } from '../../lib/ipc';
import { separatorOf } from './pathSegments';

export type Transfer = {
  id: string;
  profileId: string;
  connectionId: string;
  name: string;
  direction: string;
  done: number;
  total: number;
  status: string;
  message: string;
  files?: number;
  finished?: number;
  skipped?: number;
  current?: string;
  currentDone?: number;
  currentTotal?: number;
  conflict?: string;
};
type Item = { name: string; status: string; size: number; directory: boolean; message?: string };
const labels: Record<string, string> = {
  get queued() {
    return tr('sftp.transferQueue.waiting');
  },
  get scanning() {
    return tr('sftp.transferQueue.exploring');
  },
  get running() {
    return tr('sftp.transferQueue.transferring');
  },
  get paused() {
    return tr('sftp.transferQueue.pause');
  },
  get failed() {
    return tr('sftp.transferQueue.failed');
  },
  get completed() {
    return tr('sftp.transferQueue.completed');
  },
  get cancelled() {
    return tr('sftp.transferQueue.cancelled');
  },
  get discarding() {
    return tr('sftp.transferQueue.processing');
  },
  get pending() {
    return tr('sftp.transferQueue.waiting');
  },
  get transferring() {
    return tr('sftp.transferQueue.transferring');
  },
  get committing() {
    return tr('sftp.transferQueue.verifyingCompletion');
  },
  get skipped() {
    return tr('sftp.transferQueue.skipping');
  },
};
const resumable = (t: Transfer) => ['paused', 'failed', 'cancelled'].includes(t.status);
const pausable = (t: Transfer) => ['queued', 'scanning', 'running'].includes(t.status);
const cancellable = (t: Transfer) => pausable(t) || ['paused', 'failed'].includes(t.status);
const size = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${(n / 1024).toFixed(1)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;
export function Results({ id, count }: { id: string; count: number }) {
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The next request waits for the last answer, so a slow queue never has two on their way.
    const poll = () =>
      void call<Item[]>('transfer_items', { id, offset })
        .then((items) => {
          if (alive) {
            setItems(items);
            setError('');
          }
        })
        .catch((e) => {
          if (alive) setError(errorText(e));
        })
        .finally(() => {
          if (alive) timer = setTimeout(poll, 2000);
        });
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, offset]);
  return (
    <div className="transfer-results">
      {error && <p role="alert">{error}</p>}
      <ul>
        {items.map((item) => (
          <li key={item.name}>
            <span title={item.name}>{item.name}</span>
            <small>
              {labels[item.status] ?? item.status} ·{' '}
              {item.directory ? tr('common.folder') : size(item.size)} {item.message}
            </small>
          </li>
        ))}
      </ul>
      <div className="file-toolbar">
        <button disabled={offset === 0} onClick={() => setOffset(offset - 100)}>
          {tr('sftp.transferQueue.previousResult')}
        </button>
        <span>
          {offset + 1}–{Math.min(offset + 100, count)} / {count}
        </span>
        <button disabled={offset + 100 >= count} onClick={() => setOffset(offset + 100)}>
          {tr('sftp.transferQueue.nextResult')}
        </button>
      </div>
    </div>
  );
}
export function TransferQueue({
  transfers,
  connectionId,
  profileId,
  run,
  discard,
}: {
  transfers: Transfer[];
  connectionId: string;
  profileId: string;
  run: (command: string, args: Record<string, unknown>) => Promise<boolean>;
  discard: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [details, setDetails] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: MenuPoint; id: string } | null>(null);
  const menuTransfer = menu && transfers.find((transfer) => transfer.id === menu.id);
  const chosen = transfers.filter((t) => selected.includes(t.id));
  const control = (action: string, values: Transfer[]) =>
    void run('transfer_control', { ids: values.map((t) => t.id), action, connectionId, profileId });
  const verb = (t: Transfer) =>
    t.direction === 'upload' ? tr('sftp.transferQueue.send') : tr('sftp.transferQueue.receive');
  // The one action a row shows; everything else is in its menu.
  const main = (t: Transfer) =>
    pausable(t)
      ? { label: tr('sftp.transferQueue.paused'), run: () => control('pause', [t]) }
      : resumable(t)
        ? {
            label: tr('sftp.transferQueue.confirmAndContinue', { value1: verb(t) }),
            run: () => control('resume', [t]),
          }
        : null;
  const items = (t: Transfer): MenuItem[] => [
    {
      label: tr('sftp.transferQueue.moveToFront'),
      disabled: t.status !== 'queued',
      run: () => control('first', [t]),
    },
    {
      label:
        details === t.id
          ? tr('sftp.transferQueue.closeFileByFileResults')
          : tr('sftp.transferQueue.fileByFileResults'),
      disabled: !t.files,
      run: () => setDetails(details === t.id ? null : t.id),
    },
    {
      label: tr('sftp.transferQueue.cancelTransfer'),
      separated: true,
      disabled: !cancellable(t),
      run: () => control('cancel', [t]),
    },
    {
      label:
        t.status === 'completed'
          ? tr('sftp.transferQueue.cleanupLogs')
          : tr('sftp.transferQueue.deletePartialFiles'),
      danger: t.status !== 'completed',
      disabled: !(resumable(t) || t.status === 'completed'),
      run: () => discard(t.id),
    },
  ];
  return (
    <section aria-label={tr('sftp.transferQueue.transferQueue')} className="transfer-queue">
      {transfers.length > 1 && (
        <div className="transfer-batch">
          <button
            onClick={() =>
              setSelected(chosen.length === transfers.length ? [] : transfers.map((t) => t.id))
            }
          >
            {chosen.length === transfers.length
              ? tr('sftp.transferQueue.deselect')
              : tr('sftp.transferQueue.selectAll')}
          </button>
          {chosen.length > 0 && (
            <>
              <span>{richText('sftp.transferQueue.itemsSelected', { value1: chosen.length })}</span>
              <button
                disabled={!chosen.some(pausable)}
                onClick={() => control('pause', chosen.filter(pausable))}
              >
                {tr('sftp.transferQueue.pauseSelection')}
              </button>
              <button
                disabled={!chosen.some(resumable)}
                onClick={() => control('resume', chosen.filter(resumable))}
              >
                {tr('sftp.transferQueue.confirmResumeSelection')}
              </button>
              <button
                disabled={!chosen.some(cancellable)}
                onClick={() => control('cancel', chosen.filter(cancellable))}
              >
                {tr('sftp.transferQueue.cancelSelection')}
              </button>
            </>
          )}
        </div>
      )}
      {transfers.map((t) => {
        const action = main(t);
        return (
          <div
            className="transfer-item"
            key={t.id}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ at: { x: e.clientX, y: e.clientY }, id: t.id });
            }}
          >
            <div className="transfer-head">
              <label>
                {transfers.length > 1 && (
                  <input
                    type="checkbox"
                    aria-label={tr('sftp.transferQueue.selectTransferFor', { name: t.name })}
                    checked={selected.includes(t.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, t.id]
                          : selected.filter((id) => id !== t.id),
                      )
                    }
                  />
                )}
                <span role="img" aria-label={verb(t)} title={verb(t)}>
                  {t.direction === 'upload' ? '↑' : '↓'}
                </span>
                <span className="transfer-name" title={t.name}>
                  {t.name.split(separatorOf(t.name)).pop()}
                </span>
              </label>
              <strong className="transfer-status" data-status={t.status}>
                {labels[t.status] ?? t.status}
              </strong>
              {action && (
                <button className="transfer-action" onClick={action.run}>
                  {action.label}
                </button>
              )}
              <button
                className="transfer-more"
                aria-label={tr('sftp.transferQueue.transferOperationFor', { name: t.name })}
                aria-haspopup="menu"
                onClick={(e) => setMenu({ at: anchorBelow(e.currentTarget), id: t.id })}
                onKeyDown={(e) => {
                  if (!isMenuKey(e)) return;
                  e.preventDefault();
                  setMenu({ at: anchorBelow(e.currentTarget), id: t.id });
                }}
              >
                <Icon name="more" size={14} />
              </button>
            </div>
            <progress
              aria-label={tr('sftp.transferQueue.overallProgressFor', { name: t.name })}
              value={t.done}
              max={t.total || 1}
            />
            <small>
              {richText('sftp.transferQueue.completedSkippedItems', {
                value1: size(t.done),
                value2: size(t.total),
                value3: t.finished ?? 0,
                value4: t.skipped ?? 0,
                value5: t.files ?? 0,
                value6:
                  t.conflict === 'overwrite'
                    ? tr('sftp.transferQueue.overwriteEntireGroup')
                    : t.conflict === 'rename'
                      ? tr('sftp.transferQueue.renameDuplicateName')
                      : tr('sftp.transferQueue.preserveOriginalFile'),
              })}
            </small>
            {t.current && (
              <small className="transfer-current" title={t.current}>
                {t.current.split(separatorOf(t.current)).pop()} · {size(t.currentDone ?? 0)} /{' '}
                {size(t.currentTotal ?? 0)}
              </small>
            )}
            {t.message && (
              <small role={t.status === 'failed' ? 'alert' : undefined}>{t.message}</small>
            )}
            {details === t.id && <Results id={t.id} count={t.files ?? 0} />}
          </div>
        );
      })}
      {menu && menuTransfer && (
        <ContextMenu
          at={menu.at}
          label={tr('sftp.transferQueue.transferOperationFor', { name: menuTransfer.name })}
          items={items(menuTransfer)}
          close={() => setMenu(null)}
        />
      )}
    </section>
  );
}
