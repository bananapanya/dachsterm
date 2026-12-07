import type { FocusEvent, KeyboardEvent } from 'react';

export function navigateTabs(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const index = tabs.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  let target: HTMLButtonElement;
  switch (event.key) {
    case 'ArrowLeft':
      target = tabs[(index + tabs.length - 1) % tabs.length];
      break;
    case 'ArrowRight':
      target = tabs[(index + 1) % tabs.length];
      break;
    case 'Home':
      target = tabs[0];
      break;
    case 'End':
      target = tabs[tabs.length - 1];
      break;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
  target.focus({ preventScroll: true });
  target.click();
}

/** Reveal the entire focused label without scrolling the request or response panel. */
export function revealFocusedTab({ currentTarget, target }: FocusEvent<HTMLElement>) {
  revealTab(currentTarget, target);
}

export function revealTab(currentTarget: HTMLElement, target: Element) {
  if (target === currentTarget || currentTarget.scrollWidth <= currentTarget.clientWidth) return;
  const nav = currentTarget.getBoundingClientRect();
  const button = target.getBoundingClientRect();
  if (button.left < nav.left) currentTarget.scrollLeft -= Math.ceil(nav.left - button.left);
  else if (button.right > nav.right)
    currentTarget.scrollLeft += Math.ceil(button.right - nav.right);
}

/** Reserve the selected label's width so switching sections keeps adjacent controls in place. */
export function ApiTabLabel({ children }: { children: string }) {
  return (
    <span className="api-tab-label">
      <span aria-hidden="true" data-label={children} />
      <span>{children}</span>
    </span>
  );
}
