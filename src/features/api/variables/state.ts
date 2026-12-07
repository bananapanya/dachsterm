import { useEffect, useState, useSyncExternalStore } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { Row } from '../request/model';

export type EnvRow = {
  name: string;
  value?: string;
  description?: string;
  secret?: boolean;
  hasSecret?: boolean;
  personal?: string;
};
export type Environment = {
  name: string;
  production?: boolean;
  origin?: string;
  variables: EnvRow[];
};
export type VariableState = {
  collectionVerifyTls?: boolean;
  clientCertificates?: CertificateBinding[];
  environments: Environment[];
  globals: Row[];
  collection: Row[];
  collectionOrigin: string;
  folder: Row[];
  revision: string;
};
export type CertificateBinding = {
  host: string;
  certificate: string;
  key: string;
  format: 'pem' | 'pfx';
  passwordVariable: string;
};
export const variablesChanged = 'dachsterm-api-variables';
const selected = new Map<string, string>();
const subscribers = new Set<() => void>();
export const selectedEnvironment = (root: string) => selected.get(root) ?? '';
function subscribe(fn: () => void) {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}
export function useSelectedEnvironment(root: string) {
  const name = useSyncExternalStore(subscribe, () => selectedEnvironment(root));
  return [
    name,
    (next: string) => {
      selected.set(root, next);
      subscribers.forEach((fn) => fn());
    },
  ] as const;
}
export function useVariableState(root: string, path: string) {
  const [state, setState] = useState<VariableState | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let generation = 0;
    const refresh = () => {
      const id = ++generation;
      void call<VariableState>('api_variable_state', { root, path }).then(
        (next) => {
          if (id === generation) {
            setState(next);
            setError('');
          }
        },
        (e) => {
          if (id === generation) setError(errorText(e));
        },
      );
    };
    refresh();
    window.addEventListener(variablesChanged, refresh);
    window.addEventListener('dachsterm-api-changed', refresh);
    window.addEventListener('dachsterm-api-reread', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      generation++;
      window.removeEventListener(variablesChanged, refresh);
      window.removeEventListener('dachsterm-api-changed', refresh);
      window.removeEventListener('dachsterm-api-reread', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [root, path]);
  return { state, error };
}
