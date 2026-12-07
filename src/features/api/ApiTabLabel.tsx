import type { FocusEvent } from 'react';

/** Reveal the entire focused label without scrolling the request or response panel. */
export function revealFocusedTab({ currentTarget, target }: FocusEvent<HTMLElement>) {
  revealTab(currentTarget, target);
}

export function revealTab(currentTarget: HTMLElement, target: Element) {
  if (target === currentTarget || currentTarget.scrollWidth <= currentTarget.clientWidth) return;
  const nav = currentTarget.getBoundingClientRect();
  const button = target.getBoundingClientRect();
  if (button.left < nav.left) currentTarget.scrollLeft += button.left - nav.left;
  else if (button.right > nav.right) currentTarget.scrollLeft += button.right - nav.right;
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
