import type { Profile } from '../../lib/ipc';

type Address = { host: string; port?: number; username?: string; keyPath?: string };

/** The options of `ssh` that take a value, so the value is not read as the host. */
const valueOptions = 'BbcDEeFIiJLlmOopQRSWw';

/**
 * Reads what people copy as a server's address: `user@host`, `host:port`, an `ssh://` link, or a
 * whole `ssh -p 2222 user@host` command. Null when the text has no host in it.
 */
export function parseAddress(text: string): Address | null {
  const found: Partial<Address> = {};
  let target = text.trim();
  if (/^ssh\s/.test(target)) {
    const words = target
      .match(/"[^"]*"|'[^']*'|\S+/g)!
      .map((w) => w.replace(/^(["'])(.*)\1$/, '$2'));
    target = '';
    for (let i = 1; i < words.length && !target; i++) {
      const word = words[i];
      if (!word.startsWith('-')) {
        target = word;
        continue;
      }
      if (!valueOptions.includes(word[1])) continue;
      const value = word.slice(2) || words[++i] || '';
      if (word[1] === 'p') found.port = portOf(value);
      if (word[1] === 'l') found.username = value;
      if (word[1] === 'i') found.keyPath = value;
    }
  }
  const link = /^ssh:\/\/(.*?)\/?$/.exec(target);
  if (link) target = link[1];
  const at = target.lastIndexOf('@');
  if (at > 0) {
    // `user:password@host`: a password is never taken out of an address.
    found.username = target.slice(0, at).split(':')[0];
    target = target.slice(at + 1);
  }
  const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(target);
  // One colon separates a port. More than one is a plain IPv6 address.
  const named = /^([^:]+):(\d+)$/.exec(target);
  const parts = bracket ?? named;
  const host = parts ? parts[1] : target;
  if (!host || /\s/.test(host)) return null;
  const port = parts?.[2] ? portOf(parts[2]) : undefined;
  return { ...found, host, ...(port === undefined ? {} : { port }) };
}

function portOf(text: string) {
  const port = Number(text);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : undefined;
}

/** The profile with the host field's text spread over the fields it names. */
export function withAddress(p: Profile, text: string): Profile {
  const address = p.protocol === 'serial' ? null : parseAddress(text);
  if (!address) return { ...p, host: text.trim() };
  const key = p.protocol === 'ssh' && address.keyPath;
  return {
    ...p,
    host: address.host,
    port: address.port ?? p.port,
    username: address.username ?? p.username,
    // A `~` path names the folder of whoever typed the command, so the key is asked for instead.
    ...(key ? { auth: 'key', keyPath: key.startsWith('~') ? p.keyPath : key } : {}),
  };
}
