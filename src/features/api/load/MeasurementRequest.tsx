import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import type { ApiRequestLocation } from '../collections/model';
import type { MeasurementSeed } from './measurementSeed';

export function measurementAddress(value: string) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol)) return url.origin + url.pathname;
  } catch {
    /* An unresolved address is shown as a template. */
  }
  return value.split(/[?#]/, 1)[0];
}

export function MeasurementRequest({
  seed,
  location,
  edit,
  disabled,
}: {
  seed: MeasurementSeed;
  location?: ApiRequestLocation;
  edit?: () => void;
  disabled: boolean;
}) {
  const t = useTranslation();
  const address = measurementAddress(seed.url);
  const names = seed.headers.map((row) => row.name);
  const auth = seed.source?.request.auth?.type;
  return (
    <section className="api-measure-selection" aria-label={t('api.measure.selection')}>
      <div className="api-measure-selected-heading">
        {location?.name && <h3>{location.name}</h3>}
        {edit && (
          <button type="button" disabled={disabled} onClick={edit}>
            {t('api.measure.editOriginal')} <Icon name="file" size={13} />
          </button>
        )}
      </div>
      <div className="api-measure-address">
        <span className="api-method" data-method={seed.method}>
          {seed.method}
        </span>
        <code>{address || '—'}</code>
      </div>
      <div className="api-measure-selection-meta">
        {!!names.length && (
          <span>
            {t('api.request.headers')} · {names.join(', ')}
          </span>
        )}
        {auth && auth !== 'none' && (
          <span>
            {t('api.request.auth')} · {auth}
          </span>
        )}
        {seed.body && <span>{seed.contentType}</span>}
        {seed.source?.environment && <span>{seed.source.environment}</span>}
      </div>
      {seed.constraints.map((reason) => (
        <p role="status" className="api-measure-source-warning" key={reason}>
          {t(`api.measure.constraint.${reason}`)}
        </p>
      ))}
    </section>
  );
}
