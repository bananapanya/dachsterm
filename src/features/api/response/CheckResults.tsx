import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import type { CheckDetail, CheckVerdict } from './types';
import './checkResults.css';

function ValueCell({ detail: d, actual = false }: { detail?: CheckDetail; actual?: boolean }) {
  const t = useTranslation();
  const label = t(actual ? 'api.check.result.actual' : 'api.check.expected');
  const value = actual ? d?.actual : d?.expected;
  let text = value;
  if (actual && d && d.state !== 'value') text = t(`api.check.result.${d.state}`);
  else if (value === '') text = t('api.check.result.emptyString');
  else if (value && d?.op !== 'lengthGt' && (d?.target === 'time' || d?.target === 'size')) {
    const parts = d.op === 'range' ? value.split('..') : [value];
    if (parts.every((n) => n.trim() !== '' && Number.isFinite(Number(n)))) {
      text = value + (d.target === 'time' ? ' ms' : ' B');
    }
  }
  return (
    <td data-value={text !== undefined ? true : undefined}>
      <span className="api-verdict-inline-label" aria-hidden="true">
        {label}
      </span>
      <span className="api-verdict-value">{text ?? '—'}</span>
    </td>
  );
}

export function CheckResults({ checks }: { checks: CheckVerdict[] }) {
  const t = useTranslation();
  const [onlyFailed, setOnlyFailed] = useState(false);
  const rules = checks.filter((c) => c.kind !== 'extraction');
  const failed = rules.filter((c) => !c.passed).length;
  return (
    <section className="api-verdicts" aria-label={t('api.check.result.title')}>
      {rules.length > 0 ? (
        <>
          <header>
            <strong>
              {t('api.check.result.counts', { passed: rules.length - failed, failed })}
            </strong>
            {failed > 0 && (
              <button
                type="button"
                aria-pressed={onlyFailed}
                onClick={() => setOnlyFailed(!onlyFailed)}
              >
                {t('api.check.result.failuresOnly')}
              </button>
            )}
          </header>
          <table className="api-verdict-table" aria-label={t('api.check.result.rules')}>
            <thead>
              <tr>
                <th scope="col">{t('api.check.result.outcome')}</th>
                <th scope="col">{t('api.check.result.condition')}</th>
                <th scope="col">{t('api.check.expected')}</th>
                <th scope="col">{t('api.check.result.actual')}</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r, i) => {
                if (failed && onlyFailed && r.passed) return null;
                const d = r.detail;
                const custom = d && r.label && r.label !== d.target ? r.label : '';
                return (
                  <tr key={i} data-passed={r.passed}>
                    <td className="api-verdict-state">
                      {t(r.passed ? 'api.check.pass' : 'api.check.fail')}
                    </td>
                    <th scope="row">
                      {custom && <strong>{custom}</strong>}
                      <span className="api-verdict-condition">
                        <span>
                          {d
                            ? t(
                                d.target === 'time' || d.target === 'size'
                                  ? `checkEditor.${d.target}`
                                  : `api.check.${d.target}`,
                              )
                            : r.label}
                        </span>
                        {d?.selector && <code>{d.selector}</code>}
                        {d && d.target !== 'schema' && <span>{t(`api.check.${d.op}`)}</span>}
                      </span>
                    </th>
                    <ValueCell detail={d} />
                    <ValueCell detail={d} actual />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : (
        <p>{t('api.check.result.empty')}</p>
      )}
      {checks.some((c) => c.kind === 'extraction') && (
        <ul aria-label={t('api.vars.extract')}>
          {checks
            .filter((c) => c.kind === 'extraction')
            .map((c, i) => (
              <li key={i}>
                {t(c.passed ? 'api.check.pass' : 'api.check.fail')} · {c.label}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
