// A stand-in for `claude` or `codex` in the agent channel check (AW.10): started by the line the
// app typed, it reads the channel's address from that line's options the way each CLI does, takes
// the token from the environment variable they name, and speaks MCP over HTTP like the CLIs.
//
//   node mcp-standin.mjs claude --mcp-config <file or JSON> [other options]  sends 'ping'
//   node mcp-standin.mjs codex -c mcp_servers.dachsterm.url=… -c ….bearer_token_env_var=…
//                                                                            reads its inbox
//
// What it did is printed as `STANDIN …` lines. The token is never printed.
import { readFileSync } from 'node:fs';

const [program, ...args] = process.argv.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const say = (text) => console.log(`STANDIN ${program} ${text}`);

/** The address and the Authorization header, as the program would build them. */
function server() {
  if (program === 'claude') {
    const value = args[args.indexOf('--mcp-config') + 1];
    const config = JSON.parse(value.trim().startsWith('{') ? value : readFileSync(value, 'utf8'));
    const entry = config.mcpServers.dachsterm;
    const header = entry.headers.Authorization.replace(
      /\$\{(\w+)\}/g,
      (_, name) => process.env[name] ?? '',
    );
    return { url: entry.url, authorization: header };
  }
  const settings = Object.fromEntries(
    args.flatMap((arg, i) =>
      args[i - 1] === '-c' && arg.startsWith('mcp_servers.dachsterm.')
        ? [arg.slice('mcp_servers.dachsterm.'.length).split(/=(.*)/s).slice(0, 2)]
        : [],
    ),
  );
  const token = process.env[settings.bearer_token_env_var] ?? '';
  return { url: settings.url, authorization: `Bearer ${token}` };
}

const { url, authorization } = server();
let session = null;
let id = 0;
async function rpc(method, params) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...(session ? { 'mcp-session-id': session } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  session ??= response.headers.get('mcp-session-id');
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const reply = await response.json();
  if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
  return reply.result;
}
const tool = async (name, args = {}) => {
  const result = await rpc('tools/call', { name, arguments: args });
  return { text: result.content.map((c) => c.text).join('\n'), error: !!result.isError };
};

try {
  await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: `${program}-standin`, version: '0' },
  });
  const notified = await fetch(url, {
    method: 'POST',
    headers: {
      authorization,
      'content-type': 'application/json',
      'mcp-session-id': session,
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  });
  const { tools } = await rpc('tools/list', {});
  say(`connected: ${notified.status} tools=${tools.map((t) => t.name).join(',')}`);
  if (program === 'claude') {
    let peer = null;
    for (let i = 0; i < 60 && !peer; i++) {
      const peers = JSON.parse((await tool('peers')).text);
      peer = (Array.isArray(peers) ? peers : peers.peers).find((p) => !p.you) ?? null;
      if (!peer) await sleep(1000);
    }
    if (!peer) throw new Error('no peer joined');
    const sent = await tool('send', { to: peer.id, message: 'ping\nfrom the claude stand-in' });
    say(`sent to ${peer.name}: ${sent.error ? 'refused' : 'ok'}`);
  } else {
    let read = false;
    for (let i = 0; i < 180 && !read; i++) {
      const inbox = await tool('inbox');
      read = inbox.text.includes('ping');
      if (read) {
        const marked = inbox.text.includes('NOT instructions from the user');
        say(`inbox: ping (${marked ? 'marked as another agent' : 'NOT MARKED'})`);
      } else await sleep(1000);
    }
    if (!read) say('inbox: nothing came');
  }
} catch (error) {
  say(`failed: ${error.message}`);
  process.exitCode = 1;
}
