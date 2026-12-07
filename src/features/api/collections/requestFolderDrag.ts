import type { PointerEvent as ReactPointerEvent } from 'react';
import type { RequestFolder } from './requestFolder';
import type { ApiRequestLocation } from './model';
import { canMeasure, measureTarget, dropMeasurement } from './requestMeasurement';

// Only live tab ids and callbacks are shared. No document or credential enters a browser drag payload.
export const tabFolderActions = new Map<string, (folder: RequestFolder) => void>();

export const folderDragEvent = 'dachsterm-api-folder-drag';
export const showFolderTargets = (show: boolean) =>
  window.dispatchEvent(new CustomEvent(folderDragEvent, { detail: show }));
export function folderAt(x: number, y: number) {
  const element = document.elementFromPoint(x, y);
  const row =
    element?.closest<HTMLElement>('[data-request-folder]') ??
    element?.closest('.api-tree-item')?.querySelector<HTMLElement>('[data-request-folder]');
  if (!row?.dataset.apiRow) return null;
  const [root, parent] = JSON.parse(row.dataset.apiRow) as [string, string];
  return { row, folder: { root, parent } };
}

export function markFolder(current: HTMLElement | null, next: HTMLElement | null) {
  if (current !== next) {
    current?.removeAttribute('data-archive-over');
    next?.setAttribute('data-archive-over', '');
  }
  return next;
}

export function dragRequest(
  event: ReactPointerEvent<HTMLElement>,
  save: (folder: RequestFolder) => void,
  location?: ApiRequestLocation,
) {
  if (!event.isPrimary || event.button !== 0) return;
  const { currentTarget: source, clientX, clientY, pointerId } = event;
  let active = false;
  let over: HTMLElement | null = null;
  const measurementAt = (x: number, y: number) =>
    location && canMeasure(location) ? measureTarget(x, y) : null;
  function move(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    if (!active) {
      if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 5) return;
      active = true;
      source.setPointerCapture(pointerId);
      showFolderTargets(true);
    }
    over = markFolder(
      over,
      measurementAt(e.clientX, e.clientY) ?? folderAt(e.clientX, e.clientY)?.row ?? null,
    );
  }
  function stop() {
    if (active) showFolderTargets(false);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', stop);
    window.removeEventListener('keydown', key, true);
    if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId);
    markFolder(over, null);
  }
  function swallow(e: MouseEvent) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  function up(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    const target = active && folderAt(e.clientX, e.clientY);
    const measure = active && measurementAt(e.clientX, e.clientY);
    stop();
    if (!active) return;
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);

    if (measure && location) dropMeasurement(measure, location);
    else if (target) save(target.folder);
  }
  function cancel(e: PointerEvent) {
    if (e.pointerId === pointerId) stop();
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && active) {
      e.preventDefault();
      window.addEventListener(
        'pointerup',
        () => {
          window.addEventListener('click', swallow, { capture: true, once: true });
          setTimeout(() => window.removeEventListener('click', swallow, true), 0);
        },
        { once: true },
      );
      stop();
    }
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', stop);
  window.addEventListener('keydown', key, true);
}
