/**
 * Lines a file tab is asked to show, as when a content search's result is opened. The request is
 * made before the tab has read its file, so it waits here, by tab ID, until the editor takes it.
 * A later request for the same tab replaces one not yet taken.
 */
const pending = new Map<string, number>();
const listeners = new Map<string, () => void>();

export function requestLine(id: string, line: number) {
  if (!Number.isInteger(line) || line < 1) return;
  pending.set(id, line);
  listeners.get(id)?.();
}

export const hasLineRequest = (id: string) => pending.has(id);

/** The line waiting for the tab, which is then no longer waiting. */
export function takeLine(id: string) {
  const line = pending.get(id);
  pending.delete(id);
  return line;
}

/** Calls `listener` on each request for the tab. One editor listens per tab. */
export function onLineRequest(id: string, listener: () => void) {
  listeners.set(id, listener);
  return () => {
    if (listeners.get(id) === listener) listeners.delete(id);
  };
}

/** Drops what a closed tab never took, as a picture shows no lines. */
export const forgetLine = (id: string) => void pending.delete(id);
