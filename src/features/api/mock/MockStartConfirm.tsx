import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import type { MockSnapshot, Spec } from './model';

export function startOptions(snapshot: MockSnapshot, environment: string) {
  return {
    revision: snapshot.revision,
    environment,
    allowLan: !['127.0.0.1', '::1'].includes(snapshot.document.bind),
    allowUpstream: !!snapshot.document.upstream,
  };
}

export function MockStartConfirm({
  doc,
  close,
  start,
}: {
  doc: Spec;
  close(): void;
  start(): void;
}) {
  const t = useTranslation();
  return (
    <Dialog portal size="small" title={t('api.mock.start')} close={close}>
      {!['127.0.0.1', '::1'].includes(doc.bind) && <p>{t('api.mock.lan')}</p>}
      {doc.upstream && <p>{t('api.mock.confirmUpstream', { url: doc.upstream })}</p>}
      <div className="form-actions">
        <button onClick={close}>{t('common.cancel')}</button>
        <button onClick={start}>{t('api.mock.start')}</button>
      </div>
    </Dialog>
  );
}
