import { useEffect, useState, useSyncExternalStore } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { Row } from '../request/model';
import { rememberEnvironment, rememberedEnvironments, restorable } from './rememberedEnvironment';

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
/**
 * A request was sent: it may have set variables or cookies and is in the history. The collections'
 * files are as they were, so `dachsterm-api-changed`, which reads all of them again, is not sent.
 */
export const requestSent = 'dachsterm-api-sent';
const selected = new Map<string, string>();
// Choices saved by an earlier run wait here until that collection's environments are read.
const remembered = rememberedEnvironments();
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
      remembered.delete(root);
      selected.set(root, next);
      rememberEnvironment(root, next);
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
          const name = restorable(remembered.get(root), next.environments);
          remembered.delete(root);
          if (name && !selected.has(root)) {
            selected.set(root, name);
            subscribers.forEach((fn) => fn());
          }
        },
        (e) => {
          if (id === generation) setError(errorText(e));
        },
      );
    };
    refresh();
    window.addEventListener(variablesChanged, refresh);
    window.addEventListener(requestSent, refresh);
    window.addEventListener('dachsterm-api-changed', refresh);
    window.addEventListener('dachsterm-api-reread', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      generation++;
      window.removeEventListener(variablesChanged, refresh);
      window.removeEventListener(requestSent, refresh);
      window.removeEventListener('dachsterm-api-changed', refresh);
      window.removeEventListener('dachsterm-api-reread', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [root, path]);
  return { state, error };
}
