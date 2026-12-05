import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { Window } from '@tauri-apps/api/window';

/**
 * Tells once when a watched independent window is destroyed, for what the main window keeps of
 * it. A window already gone when the watch starts sends no event, so it is looked up once.
 */
export function watchWindows(closed: (label: string) => void) {
  const watched = new Map<string, Promise<UnlistenFn>>();
  const gone = (label: string) => {
    closed(label);
    void watched.get(label)?.then((stop) => stop());
    watched.delete(label);
  };
  return {
    watch(label: string) {
      if (watched.has(label)) return;
      const stop = listen('tauri://destroyed', () => gone(label), {
        target: { kind: 'Window', label },
      });
      watched.set(label, stop);
      void stop
        .then(() => Window.getByLabel(label))
        .then((window) => {
          if (!window) gone(label);
        })
        .catch(() => gone(label));
    },
    stop() {
      watched.forEach((stop) => void stop.then((unlisten) => unlisten()));
    },
  };
}
