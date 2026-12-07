import type { CheckVerdict } from '../response/types';

export type Frame =
  | { kind: 'raw' }
  | { kind: 'fixed'; width: number }
  | { kind: 'delimiter'; hex: string }
  | { kind: 'length'; width: number; format: 'ascii' | 'be' | 'le'; includesHeader: boolean };
export type Field = {
  name: string;
  kind: 'text' | 'number' | 'signed' | 'binary' | 'total' | 'group';
  width: number;
  default: string;
  description: string;
  countField?: string;
  fields?: Field[];
};
export type Layout = { name: string; fields: Field[]; revision: string };
export type Mode = 'text' | 'hex' | 'layout';
export type Rule = {
  kind: 'regex' | 'hex' | 'field';
  field: string;
  pattern: string;
  mode: Mode;
  value: unknown;
};
export type Template = { name: string; mode: Mode; content: string };
export type Config = {
  host: string;
  port: number;
  tls: boolean;
  timeoutMs: number;
  perMessage: boolean;
  framing: Frame;
  encoding: 'utf8' | 'ascii' | 'eucKr' | 'cp949';
  sendLayout: string;
  receiveLayout: string;
  correlation: string;
  rules: Rule[];
  templates: Template[];
};
export const defaults: Config = {
  host: '127.0.0.1',
  port: 0,
  tls: false,
  timeoutMs: 10000,
  perMessage: false,
  framing: { kind: 'raw' },
  encoding: 'utf8',
  sendLayout: '',
  receiveLayout: '',
  correlation: '',
  rules: [],
  templates: [],
};
export const blankField = (): Field => ({
  name: '',
  width: 8,
  kind: 'text',
  default: '',
  description: '',
});
export type Entry = {
  seq: number;
  timeMs: number;
  size: number;
  outgoing: boolean;
  text: string | null;
  hex: string;
  fields: Record<string, unknown> | null;
  replyTo: number | null;
  masked: boolean;
  checks: CheckVerdict[];
};
export type Page = {
  port: number;
  state: 'connecting' | 'connected' | 'closed';
  error: string | null;
  items: Entry[];
};
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
export function validTcp(value: unknown): boolean {
  if (!record(value)) return false;
  const c = { ...defaults, ...value };
  const f = c.framing;
  return (
    typeof c.host === 'string' &&
    Number.isInteger(c.port) &&
    Number.isInteger(c.timeoutMs) &&
    typeof c.perMessage === 'boolean' &&
    typeof c.tls === 'boolean' &&
    ['utf8', 'ascii', 'eucKr', 'cp949'].includes(c.encoding) &&
    [c.sendLayout, c.receiveLayout, c.correlation].every((x) => typeof x === 'string') &&
    record(f) &&
    ['raw', 'delimiter', 'fixed', 'length'].includes(f.kind) &&
    (f.kind !== 'delimiter' || typeof f.hex === 'string') &&
    ((f.kind !== 'fixed' && f.kind !== 'length') || Number.isInteger(f.width)) &&
    (f.kind !== 'length' ||
      (['ascii', 'be', 'le'].includes(f.format) && typeof f.includesHeader === 'boolean')) &&
    Array.isArray(c.templates) &&
    c.templates.every(
      (v) =>
        record(v) &&
        typeof v.name === 'string' &&
        typeof v.content === 'string' &&
        ['text', 'hex', 'layout'].includes(String(v.mode)),
    ) &&
    Array.isArray(c.rules) &&
    c.rules.every(
      (v) =>
        record(v) &&
        ['regex', 'hex', 'field'].includes(String(v.kind)) &&
        typeof v.pattern === 'string' &&
        ['text', 'hex', 'layout'].includes(String(v.mode)),
    )
  );
}
export function shown(item: Entry, mode: Mode) {
  if (item.masked) return '••••';
  if (mode === 'hex') return item.hex;
  if (mode === 'layout' && item.fields) return JSON.stringify(item.fields);
  return item.text ?? item.hex;
}

export function exportMessages(items: Entry[], format: 'text' | 'hex' | 'csv') {
  const lines = items.map((e) => {
    const time = new Date(e.timeMs).toISOString(),
      direction = e.outgoing ? 'TX' : 'RX';
    if (format !== 'csv') return [time, direction, shown(e, format)].join(' ');
    return [
      time,
      direction,
      String(e.seq),
      String(e.replyTo ?? ''),
      shown(e, 'text'),
      shown(e, 'hex'),
    ]
      .map((v) => {
        const safe = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
        return '"' + safe.replaceAll('"', '""') + '"';
      })
      .join(',');
  });
  if (format === 'csv') lines.unshift('time,direction,sequence,replyTo,text,hex');
  return lines.join('\n');
}
