import { Window } from '@tauri-apps/api/window';

/** Brings an independent window forward. False when it is gone. */
export async function focusWindow(label: string) {
  const window = await Window.getByLabel(label);
  if (!window) return false;
  await window.unminimize();
  await window.setFocus();
  return true;
}
