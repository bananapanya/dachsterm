import { tr } from '../../lib/i18n';
import { useState, type FormEvent, type ReactNode } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';

/** A yes-or-no question. The answer that loses nothing is the one already chosen. */
export function Confirm({
  title,
  action,
  danger,
  children,
  close,
  confirm,
}: {
  title: string;
  action: string;
  danger?: boolean;
  children: ReactNode;
  close: () => void;
  confirm: () => void;
}) {
  return (
    <Dialog title={title} size="small" close={close}>
      {children}
      <div className="form-actions">
        <button type="button" ref={defaultChoice} onClick={close}>
          {tr('common.cancel')}
        </button>
        <button
          type="button"
          className={danger ? 'danger' : 'primary'}
          onClick={() => {
            close();
            confirm();
          }}
        >
          {action}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * A form that closes itself and reports through the view, where the next action starts clean. With
 * `check` it stays open while what was typed has a problem, and says what it is.
 */
export function FormDialog({
  title,
  action,
  close,
  check,
  submit,
  children,
}: {
  title: string;
  action: string;
  close: () => void;
  check?: (form: FormData) => string | null;
  submit: (form: FormData) => void;
  children: ReactNode;
}) {
  const [problem, setProblem] = useState('');
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const found = check?.(form);
    if (found) return setProblem(found);
    close();
    submit(form);
  };
  return (
    <Dialog title={title} size="small" close={close}>
      <form onSubmit={onSubmit} onChange={() => setProblem('')}>
        {children}
        {problem && <p role="alert">{problem}</p>}
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button type="submit" className="primary">
            {action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export const text = (form: FormData, name: string) => String(form.get(name) ?? '');
