import { useState } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuPoint,
} from '../../../components/ContextMenu';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { checked, type RequestData, type Snapshot } from '../request/model';
import { historyLocation } from './historyReplay';
import { filedHistoryDocument } from './historyFiling';
import { historyDocument, type HistoryEntry } from './history';
import type { OpenApiRequest } from './model';
import type { RequestFolder } from './requestFolder';
import { dragRequest } from './requestFolderDrag';
import { measureAction } from './requestMeasurement';

export function RequestHistoryRow({
  entry,
  time,
  open,
  save,
  saveDefault,
  archive,
  remove,
  fail,
}: {
  entry: HistoryEntry;
  time: string;
  open: OpenApiRequest;
  save(document: RequestData): void;
  saveDefault(document: RequestData): void;
  archive(folder: RequestFolder, document: RequestData): void;
  remove(): void;
  fail(message: string): void;
}) {
  const t = useTranslation();
  const [at, menu] = useState<MenuPoint | null>(null);
  const location = historyLocation(entry);
  async function withDocument(action: (doc: RequestData) => void) {
    try {
      const document =
        location.initial ??
        (location.path
          ? checked(
              await call<Snapshot>('api_request_read', {
                root: location.root,
                path: location.path,
              }),
            ).document
          : historyDocument(entry));
      action(location.historySnapshot ? filedHistoryDocument(entry, document) : document);
    } catch (error) {
      fail(errorText(error));
    }
  }
  const reopen = () => open(location);
  const title = t('api.rowActions', { name: entry.method + ' ' + entry.url });
  const address = /^(https?:\/\/)([^/?#]+)([/?#].*)$/i.exec(entry.url);
  return (
    <li
      onContextMenu={(event) => {
        event.preventDefault();
        event.currentTarget.querySelector('button')?.focus();
        menu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (isMenuKey(event)) {
          event.preventDefault();
          menu(anchorBelow(event.target as Element));
        }
      }}
    >
      <button
        className="api-history-entry"
        title={entry.url + ' · ' + t('api.dragToFolder')}
        onPointerDown={(event) =>
          dragRequest(
            event,
            (folder) => void withDocument((document) => archive(folder, document)),
            location,
          )
        }
        onClick={(event) => open(location, event.detail === 0 ? 'keep' : 'preview')}
        onDoubleClick={reopen}
      >
        <span className="api-history-url">
          {address ? (
            <>
              <span className="api-history-host">
                <span className="api-history-scheme">{address[1]}</span>
                {address[2]}
              </span>
              <span className="api-history-path">{address[3]}</span>
            </>
          ) : (
            entry.url
          )}
        </span>
        <span className="api-history-meta">
          <span className="api-method" data-method={entry.method}>
            {entry.method}
          </span>
          <strong>{entry.status || t('api.historyFailed')}</strong>
          <span>{Math.round(entry.elapsedMs)} ms</span>
          <time>{time}</time>
        </span>
      </button>
      <button
        type="button"
        className="api-history-save"
        aria-label={t('api.saveToFolder')}
        title={t('api.saveToFolder')}
        onClick={() => void withDocument(save)}
      >
        <Icon name="folderPlus" size={14} />
      </button>
      <button
        type="button"
        className="api-history-more"
        aria-label={title}
        title={title}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => menu(anchorBelow(e.currentTarget))}
      >
        <Icon name="more" size={15} />
      </button>
      {at && (
        <ContextMenu
          at={at}
          close={() => menu(null)}
          label={title}
          items={[
            { label: t('api.openRequest'), run: reopen },
            ...measureAction(location),
            { label: t('common.save'), run: () => void withDocument(saveDefault) },
            { label: t('api.saveToFolder'), run: () => void withDocument(save) },
            { label: t('api.deleteHistoryEntry'), run: remove, separated: true, danger: true },
          ]}
        />
      )}
    </li>
  );
}
