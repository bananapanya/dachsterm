import { useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { ensureDefaultCollection } from '../collections/requestFolder';
import { folderName, type OpenApiRequest, type OpenCollection } from '../collections/model';
import { selectedEnvironment } from '../variables/state';
import { MockSpecImport } from './MockSpecImport';
import { createMock, mockChanged, type MockSnapshot } from './model';
import type { MockCatalog, SidebarDocument } from './MockList';
import { MockStartConfirm, startOptions } from './MockStartConfirm';
import { remember } from './restore';
import './mockServices.css';

type PendingStart = { root: string; name: string; snapshot: MockSnapshot };

export function MockServices({
  collections,
  catalogs,
  open,
}: {
  collections: OpenCollection[] | null;
  catalogs: MockCatalog[];
  open: OpenApiRequest;
}) {
  const t = useTranslation();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [importRoot, setImportRoot] = useState('');
  const [confirm, setConfirm] = useState<PendingStart | null>(null);
  const groups = (collections ?? []).map((c) => ({
    collection: c,
    catalog: catalogs.find((group) => group.root === c.root),
  }));
  const loading =
    !collections || groups.some(({ collection, catalog }) => !collection.error && !catalog);
  const rootErrors = groups.filter(({ collection, catalog }) => collection.error || catalog?.error);
  function edit(root: string, name: string) {
    open({ root, path: name, name, method: 'Mock', documentKind: 'mock' });
  }
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function prepare(importSpec: boolean) {
    const root = await ensureDefaultCollection();
    window.dispatchEvent(new Event('dachsterm-api-changed'));
    if (importSpec) setImportRoot(root);
    else {
      const created = await createMock(root, name.trim() || t('api.untitledMock'));
      setName('');
      edit(root, created);
    }
  }
  async function start({ root, name, snapshot }: PendingStart) {
    await call('api_mock_start', {
      root,
      name,
      options: startOptions(snapshot, selectedEnvironment(root)),
    });
    window.dispatchEvent(new Event(mockChanged));
  }
  async function toggle(root: string, service: SidebarDocument) {
    const name = service.name;
    if (service.live) {
      await call('api_mock_stop', { root, name });
      remember(root, name);
      window.dispatchEvent(new Event(mockChanged));
    } else {
      const snapshot = await call<MockSnapshot>('api_mock_read', { root, name });
      const entry = { root, name, snapshot };
      const options = startOptions(snapshot, selectedEnvironment(root));
      if (options.allowLan || options.allowUpstream) setConfirm(entry);
      else await start(entry);
    }
  }
  return (
    <section
      className="api-mock-services"
      data-testid="api-mock-services"
      aria-label={t('api.mock.services')}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void act(() => prepare(false));
        }}
      >
        <input
          aria-label={t('api.mock.serviceName')}
          placeholder={t('api.mock.serviceName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={busy}>
          <Icon name="plus" size={13} />
          {t('api.mock.newService')}
        </button>
        <button type="button" disabled={busy} onClick={() => void act(() => prepare(true))}>
          <Icon name="upload" size={13} />
          {t('api.mock.fromSpec')}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {rootErrors.map(({ collection, catalog }) => (
        <p key={collection.root} role="alert">
          {folderName(collection.root)} · {collection.error || catalog?.error}
        </p>
      ))}
      {loading && <p role="status">{t('api.reading')}</p>}
      {!loading &&
        !rootErrors.length &&
        !groups.some(({ catalog }) => catalog?.documents.length) && (
          <p>{t('api.mock.noServices')}</p>
        )}
      {groups.map(
        ({ collection, catalog }) =>
          catalog &&
          catalog.documents.length > 0 && (
            <div className="api-mock-service-group" key={collection.root}>
              <h3 title={collection.root}>
                {collection.tree?.name || folderName(collection.root)}
              </h3>
              <ul>
                {catalog.documents.map((service) => {
                  const port = service.live?.port ?? service.port;
                  const host = service.bind?.includes(':')
                    ? '[' + service.bind + ']'
                    : service.bind;
                  return (
                    <li key={service.name} aria-label={service.name}>
                      <button
                        className="api-mock-service-edit"
                        aria-label={service.name}
                        onClick={() => edit(collection.root, service.name)}
                      >
                        <strong>{service.name}</strong>
                        {host && service.protocol && (
                          <span>
                            {service.protocol}://{host}
                            {port ? ':' + port : ' · ' + t('api.mock.autoPort')}
                          </span>
                        )}
                      </button>
                      <button
                        disabled={busy || (!!service.error && !service.live)}
                        onClick={() => void act(() => toggle(collection.root, service))}
                      >
                        {t(service.live ? 'api.mock.stop' : 'api.mock.start')}
                      </button>
                      <small data-running={!!service.live}>
                        {t(service.live ? 'api.mock.serviceRunning' : 'api.mock.stopped')}
                        {service.routeCount !== undefined &&
                          ' · ' + t('api.mock.routeCount', { count: service.routeCount })}
                      </small>
                      {service.error && <p role="alert">{service.error}</p>}
                    </li>
                  );
                })}
              </ul>
            </div>
          ),
      )}
      {confirm && (
        <MockStartConfirm
          doc={confirm.snapshot.document}
          close={() => setConfirm(null)}
          start={() => {
            setConfirm(null);
            void act(() => start(confirm));
          }}
        />
      )}
      {importRoot && (
        <MockSpecImport
          root={importRoot}
          saved={(name) => {
            edit(importRoot, name);
            setImportRoot('');
          }}
          close={() => setImportRoot('')}
        />
      )}
    </section>
  );
}
