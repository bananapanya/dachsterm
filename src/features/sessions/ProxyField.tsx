import { tr } from '../../lib/i18n';
import { useState, type MutableRefObject } from 'react';
import type { NetworkProxy, Profile, Proxy } from '../../lib/ipc';
import { withProxyKind, type ProxySecret } from './proxy';

/** The proxy of an SSH session: HTTP or SOCKS5 (CG.1), or a command (CG.2). The password goes
 *  to the secure store, never the form; a command typed here is the user's own approval. */
export function ProxyField({
  profile,
  field,
  passwordRef,
}: {
  profile: Profile;
  field: (key: 'proxy', value: Proxy | null) => void;
  passwordRef: MutableRefObject<ProxySecret>;
}) {
  const proxy = profile.proxy ?? null;
  const jumps = (profile.jumpIds?.length ?? 0) > 0;
  return (
    <fieldset className="wide">
      <legend>{tr('sessions.proxyField.proxy')}</legend>
      <label>
        {tr('sessions.proxyField.type')}
        <select
          aria-label={tr('sessions.proxyField.proxyType')}
          value={proxy?.kind ?? ''}
          disabled={jumps && !proxy}
          onChange={(e) => field('proxy', withProxyKind(proxy, e.target.value))}
        >
          <option value="">{tr('sessions.proxyField.disabledDirectConnection')}</option>
          <option value="http">HTTP CONNECT</option>
          <option value="socks5">SOCKS5</option>
          <option value="command">{tr('sessions.proxyField.commandProxycommand')}</option>
        </select>
      </label>
      {jumps && <small>{tr('sessions.proxyField.ifAJumpHostIs')}</small>}
      {proxy?.kind === 'command' && (
        <label className="wide">
          {tr('sessions.proxyField.proxyCommand')}
          <input
            required
            className="mono"
            maxLength={4096}
            spellCheck={false}
            autoComplete="off"
            placeholder="ssh -W %h:%p jump.example.com"
            value={proxy.command}
            onChange={(e) => field('proxy', { ...proxy, command: e.target.value })}
          />
          <small>{tr('sessions.proxyField.runsOnThisPcDuring')}</small>
        </label>
      )}
      {proxy && proxy.kind !== 'command' && (
        <NetworkProxyFields
          proxy={proxy}
          change={(patch) => field('proxy', { ...proxy, ...patch })}
          passwordRef={passwordRef}
        />
      )}
    </fieldset>
  );
}

function NetworkProxyFields({
  proxy,
  change,
  passwordRef,
}: {
  proxy: NetworkProxy;
  change: (patch: Partial<NetworkProxy>) => void;
  passwordRef: MutableRefObject<ProxySecret>;
}) {
  const [action, setAction] = useState<ProxySecret['action']>('keep');
  const saved = !!proxy.secretRef;
  const choose = (next: ProxySecret['action']) => {
    setAction(next);
    passwordRef.current = { ...passwordRef.current, action: next };
  };
  return (
    <div className="form-grid">
      <label>
        {tr('sessions.proxyField.proxyHost')}
        <input
          required
          maxLength={253}
          value={proxy.host}
          onChange={(e) => change({ host: e.target.value.trim() })}
        />
      </label>
      <label>
        {tr('sessions.proxyField.proxyPort')}
        <input
          required
          type="number"
          min={1}
          max={65535}
          value={proxy.port}
          onChange={(e) => change({ port: Number(e.target.value) })}
        />
      </label>
      <label className="wide">
        {tr('sessions.proxyField.proxyUserOptional')}
        <input
          maxLength={255}
          autoComplete="off"
          placeholder={tr('sessions.proxyField.leaveBlankToConnectWithout')}
          value={proxy.username}
          onChange={(e) => change({ username: e.target.value })}
        />
      </label>
      {proxy.username && (
        <>
          <label>
            {tr('ssh.proxyTitle')}
            <input
              type="password"
              autoComplete="off"
              maxLength={255}
              placeholder={
                saved
                  ? tr('sessions.proxyField.storedInSecureVault')
                  : tr('sessions.proxyField.leaveBlankToPromptDuring')
              }
              onChange={(e) => {
                passwordRef.current = { ...passwordRef.current, value: e.target.value };
                if (e.target.value && action === 'keep') choose('replace');
              }}
            />
          </label>
          <label>
            {tr('sessions.proxyField.proxyPasswordVault')}
            <select
              aria-label={tr('sessions.proxyField.proxyPasswordVault')}
              value={action}
              onChange={(e) => choose(e.target.value as ProxySecret['action'])}
            >
              <option value="keep">
                {saved
                  ? tr('sessions.proxyField.keepExistingStoredPassword')
                  : tr('sessions.proxyField.doNotSave')}
              </option>
              <option value="replace">{tr('sessions.proxyField.storeTheEnteredPasswordIn')}</option>
              {saved && (
                <option value="forget">{tr('sessions.proxyField.deleteStoredPassword')}</option>
              )}
            </select>
          </label>
        </>
      )}
      <small className="wide">{tr('sessions.proxyField.terminalSftpTunnelAndMonitoring')}</small>
    </div>
  );
}
