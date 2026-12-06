/** A draft URL for a known TCP destination. Keep an IPv6 literal inside URL brackets. */
export function httpEndpoint(
  host: string,
  port: number,
  scheme: 'http' | 'https' = port === 443 ? 'https' : 'http',
): string | null {
  if (!host || /[\s/?#@\\]/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535)
    return null;
  const name = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  try {
    return new URL(`${scheme}://${name}:${port}/`).href;
  } catch {
    return null;
  }
}
