import { useTranslation } from '../lib/i18n';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import './dialog.css';

/**
 * Widths every dialog picks from: small for a question or one field, medium for a form, large
 * for a list beside its detail (settings, tunnels, commands).
 */
export type DialogSize = 'small' | 'medium' | 'large';

/**
 * Marks the first control to focus in a dialog. React's `autoFocus` prop does not
 * write the attribute that `Dialog` looks for.
 */
export const defaultChoice = (control: HTMLElement | null) =>
  control?.setAttribute('autofocus', '');

/**
 * The one dialog frame. The title (and a one-line description) sit in a fixed header, the
 * content scrolls, with an optional fixed footer or a trailing sticky `.form-actions` row.
 * Errors use `role="alert"` and show as a banner; see dialog.css for the rest of the layout.
 */
export function Dialog({
  title,
  description,
  size = 'medium',
  children,
  close,
  closeDisabled = false,
  className,
  portal = false,
  footer,
}: {
  title: string;
  description?: ReactNode;
  size?: DialogSize;
  children: ReactNode;
  close: () => void;
  closeDisabled?: boolean;
  className?: string;
  /** Render outside a workspace pane whose toolbar and form styles cascade to descendants. */
  portal?: boolean;
  /** Actions outside the scroll area, so tabbing to fields never puts them behind the footer. */
  footer?: ReactNode;
}) {
  const t = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previousFocus = document.activeElement;
    dialog.showModal();
    (
      dialog.querySelector<HTMLElement>('[autofocus]') ??
      // The choice in use, before a switch that merely happens to be on above it.
      dialog.querySelector<HTMLInputElement>('.dialog-body input[type="radio"]:checked') ??
      dialog.querySelector<HTMLInputElement>('.dialog-body input:checked') ??
      dialog.querySelector<HTMLInputElement>('.dialog-body input')
    )?.focus();
    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  const frame = (
    <dialog
      ref={ref}
      className={`dialog-${size}${className ? ` ${className}` : ''}`}
      onCancel={(event) => {
        event.preventDefault();
        if (!closeDisabled) close();
      }}
      aria-label={title}
      aria-describedby={description ? `${id}-description` : undefined}
    >
      <header className="dialog-heading">
        <div className="dialog-title">
          <h2>{title}</h2>
          {description && <p id={`${id}-description`}>{description}</p>}
        </div>
        <button
          type="button"
          className="dialog-close"
          disabled={closeDisabled}
          aria-label={t('common.closeDialog')}
          onClick={close}
        >
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="dialog-body">{children}</div>
      {footer && <div className="form-actions dialog-footer">{footer}</div>}
    </dialog>
  );
  return portal ? createPortal(frame, document.body) : frame;
}
