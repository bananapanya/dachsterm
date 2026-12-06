import type { PointerEvent as ReactPointerEvent } from 'react';
import type { RequestFolder } from './requestFolder';

// Only live tab ids and callbacks are shared. No document or credential enters a browser drag payload.
export const tabFolderActions = new Map<string, (folder: RequestFolder) => void>();

export function folderAt(x: number, y: number) {
  const row = document
    .elementFromPoint(x, y)
    ?.closest('.api-tree-item')
    ?.querySelector<HTMLElement>('[data-request-folder]');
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
) {
  if (!event.isPrimary || event.button !== 0) return;
  const { currentTarget: source, clientX, clientY, pointerId } = event;
  let active = false;
  let over: HTMLElement | null = null;
  function move(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    if (!active) {
      if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 5) return;
      active = true;
      source.setPointerCapture(pointerId);
    }
    over = markFolder(over, folderAt(e.clientX, e.clientY)?.row ?? null);
  }
  function stop() {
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
    stop();
    if (!active) return;
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    const target = folderAt(e.clientX, e.clientY);
    if (target) save(target.folder);
  }
  function cancel(e: PointerEvent) {
    if (e.pointerId === pointerId) stop();
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') stop();
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', stop);
  window.addEventListener('keydown', key, true);
}
