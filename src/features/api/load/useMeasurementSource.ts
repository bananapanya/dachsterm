import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import { parentOf, type ApiRequestLocation } from '../collections/model';
import { checked, type Snapshot } from '../request/model';
import { effectiveOrigin } from '../request/origin';
import { selectedEnvironment, type VariableState } from '../variables/state';
import { measurementSeed, type MeasurementSeed } from './measurementSeed';

async function readMeasurementSource(location: ApiRequestLocation) {
  const { root, path } = location;
  const [snapshot, vars] = await Promise.all([
    call<Snapshot>('api_request_read', { root, path }).then(checked),
    call<VariableState>('api_variable_state', { root, path: parentOf(path) }),
  ]);
  const doc = location.initial ?? snapshot.document;
  const environment = location.historyEnvironment ?? selectedEnvironment(root);
  const env = vars.environments.find((e) => e.name === environment);
  return measurementSeed(doc, snapshot.inheritedHeaders, {
    root,
    path,
    environment,
    inheritedAuth: snapshot.inheritedAuth,
    historyOnly:
      !!location.initial && location.historyId !== undefined && !location.historySnapshot,
    remote: effectiveOrigin(doc.settings?.origin, env?.origin, vars.collectionOrigin) !== 'local',
    clientCertificates: vars.clientCertificates,
    verifyTls: vars.collectionVerifyTls,
  });
}

export function useMeasurementSource(
  initial?: MeasurementSeed,
  initialLocation?: ApiRequestLocation,
) {
  const [selection, setSelection] = useState<{
    seed: MeasurementSeed;
    location?: ApiRequestLocation;
  } | null>(initial ? { seed: initial, location: initialLocation } : null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!!initialLocation && !initial);
  const ticket = useRef<symbol | null>(null);
  const read = useCallback((location: ApiRequestLocation) => {
    const id = Symbol();
    ticket.current = id;
    return readMeasurementSource(location).then(
      (seed) => {
        if (id === ticket.current) {
          setSelection({ seed, location });
          setLoading(false);
        }
      },
      (failure) => {
        if (id === ticket.current) {
          setError(errorText(failure));
          setLoading(false);
        }
      },
    );
  }, []);
  useEffect(() => {
    if (!initial && initialLocation) void read(initialLocation);
    return () => {
      ticket.current = null;
    };
  }, [initial, initialLocation, read]);
  function select(location: ApiRequestLocation) {
    setSelection(null);
    setError('');
    setLoading(true);
    return read(location);
  }
  return { selection, select, loading, error };
}
