import { useId, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { Icon } from '../../../components/Icon';
import { EnvironmentSelector } from '../variables/EnvironmentSelector';

export function RequestContext({
  origin,
  showOrigin,
  ...environment
}: ComponentProps<typeof EnvironmentSelector> & { origin?: string; showOrigin: () => void }) {
  const t = useTranslation();
  const id = useId();
  return (
    <>
      {origin && (
        <div className="api-request-context" title={t('api.origin.connection')}>
          <label htmlFor={id} id={id + '-label'}>
            {t('api.origin.connection')}
          </label>
          <Icon name="server" size={14} />
          <button
            id={id}
            title={origin}
            aria-label={origin}
            aria-describedby={id + '-label'}
            onClick={showOrigin}
          >
            {origin}
          </button>
        </div>
      )}
      {(environment.environments.length > 0 || environment.edit || environment.name) && (
        <label className="api-request-context" title={t('api.vars.variableEnvironment')}>
          <span>{t('api.vars.variableEnvironment')}</span>
          <Icon name="snippet" size={14} />
          <EnvironmentSelector {...environment} emptyLabel={t('api.vars.notSelected')} />
        </label>
      )}
    </>
  );
}

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
export function MethodPicker({
  value,
  change,
}: {
  value: string;
  change: (method: string) => void;
}) {
  const t = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const custom = editing || !methods.includes(value);
  return (
    <div className="api-method-picker">
      <select
        aria-label={t('api.request.method')}
        value={custom ? '' : value}
        onChange={(event) => {
          const next = event.target.value;
          setEditing(!next);
          if (next) change(next);
          else
            requestAnimationFrame(() => {
              input.current?.focus();
              input.current?.select();
            });
        }}
      >
        {methods.map((method) => (
          <option key={method}>{method}</option>
        ))}
        <option value="">{t('api.request.customMethodOption')}</option>
      </select>
      {custom && (
        <input
          ref={input}
          aria-label={t('api.request.customMethod')}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onChange={(event) => change(event.target.value)}
        />
      )}
    </div>
  );
}
