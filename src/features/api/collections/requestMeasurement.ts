import type { MenuItem } from '../../../components/ContextMenu';
import { tr } from '../../../lib/i18n';
import type { ApiRequestLocation, ApiRow, OpenApiRequest } from './model';

export const canMeasure = (location: ApiRequestLocation) =>
  !!location.method && location.method !== 'TCP';

export function measureAction(location: ApiRequestLocation): MenuItem[] {
  if (!canMeasure(location)) return [];
  return [
    {
      label: tr('api.load.serverMeasurement'),
      run: () =>
        window.dispatchEvent(
          new CustomEvent('dachsterm-api-measure-location', { detail: location }),
        ),
    },
  ];
}

export function requestActions(
  { root, path, method, name, kind, error }: ApiRow,
  open: OpenApiRequest,
): MenuItem[] {
  if (kind !== 'request' || error) return [];
  const location = { root, path, method, name };
  return [
    { label: tr('api.openRequest'), run: () => open(location) },
    { label: tr('api.openNewTab'), run: () => open(location, 'new') },
    ...measureAction(location),
  ];
}

export function measureTarget(x: number, y: number) {
  return (
    document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>('[data-api-measure-target]:not([aria-disabled="true"])') ?? null
  );
}

export function dropMeasurement(target: HTMLElement, location: ApiRequestLocation) {
  target.dispatchEvent(new CustomEvent('dachsterm-api-measure-drop', { detail: location }));
}
