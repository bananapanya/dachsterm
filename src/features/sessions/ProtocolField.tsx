import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';
import type { Protocol } from './protocol';

/** The protocol choice and what the user must know about the one chosen. */
export function ProtocolField({
  value,
  change,
}: {
  value: Profile['protocol'] | undefined;
  change: (protocol: Protocol) => void;
}) {
  return (
    <>
      <label className="wide">
        {tr('sessions.protocolField.protocol')}
        <select
          aria-label={tr('sessions.protocolField.protocol')}
          value={value ?? 'ssh'}
          onChange={(e) => change(e.target.value as Protocol)}
        >
          <option value="ssh">SSH + SFTP</option>
          <option value="ftps">{tr('sessions.protocolField.ftpsExplicitTls')}</option>
          <option value="ftp">{tr('sessions.protocolField.ftpNoEncryption')}</option>
          <option value="telnet">{tr('sessions.protocolField.telnetNoEncryption')}</option>
          <option value="serial">{tr('sessions.protocolField.serialDeviceConsole')}</option>
        </select>
      </label>
      {value === 'ftp' && (
        <p className="session-protocol-note wide" role="note">
          {tr('sessions.protocolField.ftpDoesNotEncryptLogin')}
        </p>
      )}
      {value === 'telnet' && (
        <p className="session-protocol-note wide" role="note">
          {tr('sessions.protocolField.telnetSendsAllInputIncluding')}
        </p>
      )}
    </>
  );
}
