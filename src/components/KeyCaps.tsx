import './keyCaps.css';

/** A shortcut as key caps: one for each key of Ctrl+Shift+N, and one for ⌘⇧N as a Mac writes it. */
export function KeyCaps({ keys }: { keys: string }) {
  if (!keys) return null;
  return (
    <span className="key-caps">
      {keys.split('+').map((key) => (
        <kbd key={key}>{key}</kbd>
      ))}
    </span>
  );
}
