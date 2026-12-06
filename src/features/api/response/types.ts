export type HttpHeader = { name: string; value: string };
export type HttpHop = {
  url: string;
  status: number;
  dnsMs: number;
  connectMs: number;
  tlsMs: number;
  sendMs: number;
  waitMs: number;
  downloadMs: number;
  reused: boolean;
  tlsVersion: string | null;
  certificate: string | null;
};
export type HttpResponse = {
  status: number;
  reason: string;
  elapsedMs: number;
  size: number;
  truncated: boolean;
  tlsUnverified: boolean;
  historyError?: string;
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
