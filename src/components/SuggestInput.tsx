import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { createPortal } from 'react-dom';
import { menuHost } from './ContextMenu';
import { nextEnabled, placeList } from './menuPlacement';
import { matchSuggestions, type Suggestion } from './suggestions';
import './suggestInput.css';

/**
 * A text field with choices under it, drawn with the theme. A `<datalist>` is drawn by the web
 * view, which ignores the theme and looks different on each OS. Any other text can be typed.
 */
export function SuggestInput({
  value,
  options,
  onValue,
  onKeyDown,
  ...input
}: Omit<ComponentProps<'input'>, 'list' | 'value' | 'onChange' | 'ref'> & {
  value: string | number;
  /** Without it this is a plain field. An empty list may still fill, such as while loading. */
  options?: readonly (string | Suggestion)[];
  onValue: (value: string) => void;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  // Opening shows every choice, so a filled field can still be changed to another one.
  const [filter, setFilter] = useState(false);
  const [active, setActive] = useState(-1);
  const items = host ? matchSuggestions(options ?? [], filter ? String(value) : '') : [];
  const count = items.length;
  const shown = count > 0;

  function open(typed: boolean) {
    setHost(menuHost());
    setFilter(typed);
    setActive(-1);
  }
  const close = () => setHost(null);
  function choose(text: string) {
    onValue(text);
    close();
  }

  useLayoutEffect(() => {
    if (!shown) return;
    const ul = list.current!;
    const rect = field.current!.getBoundingClientRect();
    ul.style.minWidth = `${rect.width}px`;
    ul.style.maxHeight = '';
    const place = placeList(
      rect,
      { width: ul.offsetWidth, height: ul.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    ul.style.left = `${place.x}px`;
    ul.style.top = `${place.y}px`;
    ul.style.maxHeight = `${place.height}px`;
  }, [shown, count]);
  useLayoutEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const moved = useEffectEvent((event: Event) => {
    const target = event.target;
    // The choices scroll themselves, and typing scrolls a long value inside its own field.
    if (target === field.current || (target instanceof Node && list.current?.contains(target)))
      return;
    close();
  });
  useEffect(() => {
    if (!shown) return;
    const onMove = (event: Event) => moved(event);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [shown]);

  return (
    <>
      <input
        autoComplete="off"
        {...input}
        ref={field}
        role={options && 'combobox'}
        aria-autocomplete={options && 'list'}
        aria-expanded={options && shown}
        aria-controls={shown ? id : undefined}
        aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined}
        value={value}
        onChange={(event) => {
          onValue(event.target.value);
          open(true);
        }}
        onMouseDown={(event) => {
          if (event.button === 0 && !shown) open(false);
        }}
        onBlur={close}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented || event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (event.altKey || !shown) {
              if (event.key === 'ArrowUp') return;
              event.preventDefault();
              open(false);
              return;
            }
            event.preventDefault();
            const none = Array<boolean>(count).fill(false);
            setActive(
              active < 0 && event.key === 'ArrowUp'
                ? count - 1
                : nextEnabled(none, active, event.key),
            );
          } else if (shown && event.key === 'Enter' && active >= 0) {
            event.preventDefault();
            choose(items[active].value);
          } else if (shown && event.key === 'Escape') {
            // Only the choices close, not the dialog around the field.
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      />
      {shown &&
        host &&
        createPortal(
          <ul
            ref={list}
            id={id}
            role="listbox"
            aria-label={input['aria-label']}
            className="suggest-list"
            // The field keeps focus, or leaving it would close the list before the click.
            onMouseDown={(event) => event.preventDefault()}
            // React passes events through a portal to the form the field is in.
            onClick={(event) => event.stopPropagation()}
          >
            {items.map((item, i) => (
              <li
                key={item.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                onClick={() => choose(item.value)}
              >
                <span>{item.value}</span>
                {item.hint && <small>{item.hint}</small>}
              </li>
            ))}
          </ul>,
          host,
        )}
    </>
  );
}
