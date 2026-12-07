import { useEffect, useEffectEvent } from 'react';

export function useRequestShortcuts(
  active: boolean,
  send: () => void,
  save: () => void,
  saveCopy: () => void,
) {
  const saveAs = useEffectEvent(() => {
    if (active && !document.querySelector('dialog[open]')) saveCopy();
  });
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      !active ||
      (!e.ctrlKey && !e.metaKey) ||
      e.altKey ||
      e.shiftKey ||
      e.isComposing ||
      (e.key === 'Enter' && e.target instanceof Element && e.target.closest('.api-bulk-editor')) ||
      document.querySelector('dialog[open]')
    )
      return;
    if (e.key.toLowerCase() !== 's' && e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.key === 'Enter') send();
    else save();
  });
  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcut(e);
    const copy = () => saveAs();
    window.addEventListener('keydown', handler, true);
    window.addEventListener('dachsterm.api.saveAs', copy);
    return () => {
      window.removeEventListener('keydown', handler, true);
      window.removeEventListener('dachsterm.api.saveAs', copy);
    };
  }, []);
}
