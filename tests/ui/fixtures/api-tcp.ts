import { checkSample } from './api-check-sample';
import type { CheckRule } from '../../../src/features/api/request/model';
import {
  blankField,
  defaults,
  type Config,
  type Layout,
  type Entry,
  type Mode,
} from '../../../src/features/api/tcp/model';
import { tr } from '../../../src/lib/i18n';

const orderLayout: Layout = {
  name: 'OrderOut',
  revision: '1',
  fields: [
    { ...blankField(), name: 'account', width: 4, default: 'AB' },
    { ...blankField(), name: 'qty', width: 2, kind: 'number', default: '1' },
  ],
};

export const workbenchConfig: Config = {
  ...defaults,
  host: 'orders.internal.example.test',
  port: 7000,
  sendLayout: 'OrderOut',
  framing: { kind: 'delimiter', hex: '0d0a' },
  templates: [
    { name: 'Inventory ping', mode: 'text', content: 'PING' },
    { name: 'Inventory order', mode: 'layout', content: '{"account":"SALE","qty":"7"}' },
  ],
};

export function tcpCommands(configured: boolean, workbench: boolean, checkReview: boolean) {
  const layouts: Layout[] = workbench
    ? [structuredClone(orderLayout)]
    : configured
      ? ['OrderOut', 'OrderIn'].map((name) => ({ name, fields: [], revision: '1' }))
      : [];
  let traffic: Entry[] = [];
  return (command: string, args: Record<string, unknown>) => {
    if (command === 'api_tcp_layouts') return structuredClone(layouts);
    if (command === 'api_tcp_layout_save') {
      const next = {
        name: String(args.name),
        fields: structuredClone(args.fields as Layout['fields']),
        revision: '2',
      };
      const existing = layouts.findIndex((layout) => layout.name === next.name);
      if (existing < 0) layouts.push(next);
      else layouts[existing] = next;
      return;
    }
    if (command === 'api_tcp_open') {
      traffic = [];
      return;
    }
    if (command === 'api_tcp_close') return;
    if (command === 'api_tcp_poll')
      return {
        state: 'connected',
        port: 7000,
        error: null,
        items: traffic.filter((e) => e.seq > Number(args.after)),
      };
    if (command === 'api_tcp_write') {
      const first = traffic.length + 1;
      for (const outgoing of [true, false]) {
        const text = outgoing ? String(args.value) : 'PONG';
        traffic.push({
          seq: traffic.length + 1,
          timeMs: Date.now(),
          outgoing,
          size: text.length,
          text,
          hex: toHex(text),
          fields: null,
          masked: false,
          checks:
            outgoing || !checkReview
              ? []
              : checkSample((args.checks ?? []) as CheckRule[], {
                  hex: toHex(text),
                  size: String(text.length),
                }),
          replyTo: outgoing ? null : first,
        });
      }
      return;
    }
    if (command !== 'api_tcp_preview') throw Error(command);
    const config = args.config as Pick<Config, 'encoding' | 'framing'>;
    const mode = args.mode as Mode;
    const layout = args.layout as Layout | null;
    let hex: string;
    if (mode === 'layout') {
      const { account, qty } = args.value as { account: string; qty: string };
      hex = toHex(account.padEnd(4) + qty.padStart(2, '0'));
    } else if (mode === 'hex') {
      hex = String(args.value).replace(/\s/g, '').toUpperCase();
      if (!/^(?:[A-F0-9]{2})*$/.test(hex)) throw tr('native.apiTcp.previewHex');
    } else hex = toHex(String(args.value));
    const suffix = config.framing.kind === 'delimiter' ? config.framing.hex.toUpperCase() : '';
    return {
      payloadBytes: hex.length / 2,
      wireBytes: (hex.length + suffix.length) / 2,
      hex: hex + suffix,
      fields: mode === 'layout' ? args.value : null,
      truncated: false,
      fieldError:
        layout?.name === orderLayout.name && mode !== 'layout' && hex.length !== 12
          ? tr('native.apiTcp.previewFields')
          : null,
    };
  };
}
function toHex(text: string) {
  return [...new TextEncoder().encode(text)]
    .map((n) => n.toString(16).padStart(2, '0').toUpperCase())
    .join('');
}
