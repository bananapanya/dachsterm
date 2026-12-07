import { useEffect, useEffectEvent } from 'react';

export function useTcpSaveShortcut(active: boolean, save: () => void) {
  const keySave = useEffectEvent((e: KeyboardEvent) => {
    if (
      active &&
      !e.isComposing &&
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === 's' &&
      !document.querySelector('dialog[open]')
    ) {
      e.preventDefault();
      save();
    }
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => keySave(e);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
}
