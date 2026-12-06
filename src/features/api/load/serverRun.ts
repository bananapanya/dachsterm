export type ServerSample = {
  index: number;
  status: number | null;
  elapsedMs: number;
  error: string | null;
};

export type ServerRun = {
  id: string;
  url: string;
  method: string;
  count: number;
  concurrency: number;
  started: number;
  phase: 'running' | 'stopping' | 'stopped' | 'complete' | 'failed';
  elapsedMs: number;
  samples: (ServerSample & { completedMs: number })[];
};

export const isServerError = (sample: ServerSample) =>
  sample.error !== null || sample.status === null || sample.status >= 400;

export function responsePercentiles(samples: ServerSample[]) {
  const times = samples
    .filter((s) => s.status !== null && s.error === null)
    .map((s) => s.elapsedMs)
    .sort((a, b) => a - b);
  const percentile = (ratio: number) => times[Math.ceil(ratio * times.length) - 1];
  return { p50: percentile(0.5), p95: percentile(0.95) };
}
