import type { CheckRule } from '../request/checkRules';

export type HttpHeader = { name: string; value: string };
export type HttpHop = {
  url: string;
  status: number;
  dnsMs: number | null;
  connectMs: number;
  tlsMs: number;
  sendMs: number;
  waitMs: number;
  downloadMs: number;
  reused: boolean;
  httpVersion?: string;
  tlsVersion: string | null;
  certificate: string | null;
};
export type AddCheck = (
  source: 'jsonPath' | 'xPath',
  expression: string,
  expected: string | null,
) => void;
export type HttpResponse = {
  checks?: CheckVerdict[];
  oauth?: { expiresIn: number | null };
  status: number;
  reason: string;
  elapsedMs: number;
  /** Display name captured when the request was sent through SSH. */
  sourceName?: string;
  size: number;
  truncated: boolean;
  tlsUnverified: boolean;
  decoded?: boolean;
  historyError?: string;
  historyId?: number;
  cookieError?: string;
  sensitive?: boolean;
  extractionErrors?: string[];
  bodyBase64: string;
  headers: HttpHeader[];
  sent: { method: string; url: string; headers: HttpHeader[]; body: string };
  timeline: HttpHop[];
};

export type AddExtraction = (
  source: 'jsonPath' | 'xPath',
  expression: string,
  name: string,
) => void;
export type CheckDetail = Pick<CheckRule, 'target' | 'selector' | 'op'> & {
  expected?: string;
  actual?: string;
  state:
    | 'value'
    | 'masked'
    | 'missing'
    | 'present'
    | 'unavailable'
    | 'schemaValid'
    | 'schemaInvalid'
    | 'schemaMissing'
    | 'schemaUnreadable';
};
export type CheckVerdict = {
  label: string;
  passed: boolean;
  kind?: 'extraction';
  detail?: CheckDetail;
};
