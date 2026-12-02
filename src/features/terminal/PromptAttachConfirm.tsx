import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { formatBytes } from '../../lib/formatBytes';
import { promptFolder, type PendingAttachment } from './promptAttachments';
import './paste.css';

/** PC data leaves for a server here, so the user sees what, where and to which host first. */
export function PromptAttachConfirm({
  attachment,
  server,
  cancel,
  confirm,
}: {
  attachment: PendingAttachment;
  server: string;
  cancel: () => void;
  confirm: (remember: boolean) => void;
}) {
  const [remember, setRemember] = useState(false);
  return (
    <div
      className="trust-card paste-confirm"
      role="alert"
      aria-label={tr('terminal.promptAttachConfirm.confirmFileUploadToServer')}
    >
      <p>{tr('terminal.promptAttachConfirm.sendThisFileToThe')}</p>
      <ul className="attach-items">
        {attachment.items.map((item, index) => (
          <li key={index}>
            <span>{item.name}</span> <small>{formatBytes(item.size)}</small>
          </li>
        ))}
      </ul>
      <p className="paste-counts">
        {richText('terminal.promptAttachConfirm.serverSaveLocation', {
          server,
          value2: <code>{promptFolder}</code>,
        })}
      </p>
      {attachment.kind === 'clipboard' && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          {tr('terminal.promptAttachConfirm.doNotAskAgainFor')}
        </label>
      )}
      <div className="form-actions">
        <button onClick={cancel}>{tr('common.cancel')}</button>
        <button className="primary" onClick={() => confirm(remember)}>
          {tr('terminal.promptAttachConfirm.sendToServer')}
        </button>
      </div>
    </div>
  );
}
