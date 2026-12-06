import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
export function ExampleDialog({
  value,
  change,
  close,
  save,
}: {
  value: string;
  change: (text: string) => void;
  close: () => void;
  save: () => void;
}) {
  const t = useTranslation();
  return (
    <Dialog
      title={t('api.request.example')}
      description={t('api.request.exampleHint')}
      close={close}
    >
      <label>
        {t('api.request.exampleBody')}
        <textarea value={value} onChange={(e) => change(e.target.value)} />
      </label>
      <div className="form-actions">
        <button onClick={close}>{t('common.cancel')}</button>
        <button className="primary" onClick={save}>
          {t('common.add')}
        </button>
      </div>
    </Dialog>
  );
}
