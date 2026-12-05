import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useEffectEvent } from 'react';
import { desktop, errorText } from '../lib/ipc';

const closeTasks = new Set<() => Promise<void>>();
/** Longest a close waits for the tasks: a stuck one must not keep the window open. */
const closeTaskMs = 3000;

/**
 * Work that must end before the window closes once the user confirmed, such as the last write of
 * the last work (AW.12). Returns the way to take it back.
 */
export function beforeWindowClose(task: () => Promise<void>) {
  closeTasks.add(task);
  return () => void closeTasks.delete(task);
}

const settleTasks = () =>
  Promise.race([
    Promise.allSettled([...closeTasks].map((task) => task())),
    new Promise((resolve) => setTimeout(resolve, closeTaskMs)),
  ]);

/**
 * What must be settled before the window goes. The native close waits for an answer; a reload can
 * only be refused or let through on the spot, which is why there are two questions.
 */
export function useWindowClose({
  confirm,
  blocked,
  fail,
}: {
  confirm: () => Promise<boolean>;
  blocked: () => boolean;
  fail: (message: string) => void;
}) {
  const ask = useEffectEvent(confirm);
  const refuses = useEffectEvent(blocked);
  const report = useEffectEvent(fail);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (!(await ask())) event.preventDefault();
        else await settleTasks();
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch((e) => report(errorText(e)));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  useEffect(() => {
    // Browser reload/close is best-effort; native close uses the cancellable handler above.
    const save = (event: BeforeUnloadEvent) => {
      if (refuses()) event.preventDefault();
    };
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, []);
}
