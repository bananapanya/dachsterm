import { useEffect, useRef } from 'react';
import { useTranslation } from '../../../lib/i18n';
import type { Environment } from './state';

export function EnvironmentSelector({
  active,
  environments,
  name,
  select,
  edit,
  emptyLabel,
}: {
  active: boolean;
  environments: Environment[];
  name: string;
  select: (s: string) => void;
  edit?: () => void;
  emptyLabel?: string;
}) {
  const t = useTranslation();
  const control = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!active) return;
    const focus = () => control.current?.focus();
    const shortcut = (event: KeyboardEvent) => {
      if (
        (!event.ctrlKey && !event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== 'e' ||
        event.isComposing ||
        document.querySelector('dialog[open]')
      )
        return;
      event.preventDefault();
      focus();
    };
    window.addEventListener('keydown', shortcut, true);
    window.addEventListener('dachsterm.api.environment', focus);
    return () => {
      window.removeEventListener('keydown', shortcut, true);
      window.removeEventListener('dachsterm.api.environment', focus);
    };
  }, [active]);
  const production = environments.some((e) => e.name === name && e.production);
  return (
    <select
      ref={control}
      className={production ? 'api-production' : undefined}
      aria-label={t('api.vars.environment')}
      value={name ? 'env:' + name : ''}
      onChange={(e) => {
        if (e.target.value === 'edit') edit?.();
        else select(e.target.value.slice(4));
      }}
    >
      <option value="">{emptyLabel ?? t('api.vars.noEnvironment')}</option>
      {name && !environments.some((e) => e.name === name) && (
        <option disabled value={'env:' + name}>
          {name}
        </option>
      )}
      {environments.map((e) => (
        <option key={e.name} value={'env:' + e.name}>
          {e.production ? '⚠ ' : ''}
          {e.name}
        </option>
      ))}
      {edit && <option value="edit">{t('api.vars.editEnvironment')}</option>}
    </select>
  );
}
