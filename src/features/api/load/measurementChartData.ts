import { isServerError, type ServerRun } from './serverRun';

type Samples = ServerRun['samples'];
export const number = (value: number | null | undefined) =>
  value == null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 2 });

function niceStep(about: number) {
  const power = 10 ** Math.floor(Math.log10(about));
  return ([1, 2, 5, 10].find((n) => n * power >= about) ?? 10) * power;
}

export const timeBinWidth = (endMs: number) => niceStep(Math.max(100, endMs / 16));
export const lastCompletion = (samples: Samples) =>
  Math.max(0, ...samples.map((s) => s.completedMs));
export const recordedDuration = (run: ServerRun) => {
  const last = lastCompletion(run.samples);
  return run.phase === 'complete' && last > 0 ? last : Math.max(run.elapsedMs, last);
};

// The last bin ends at this run's own endpoint, even when comparing a longer run.
export function completionBins(samples: Samples, endMs: number, width = timeBinWidth(endMs)) {
  if (!(endMs > 0)) return [];
  const bins = Array.from({ length: Math.ceil(endMs / width) }, (_, i) => ({
    start: i * width,
    end: Math.min(endMs, (i + 1) * width),
    count: 0,
    errors: 0,
    bytes: 0,
    byteSamples: 0,
  }));
  for (const s of samples) {
    const i = Math.max(0, Math.ceil(s.completedMs / width) - 1);
    const bin = bins[Math.min(i, bins.length - 1)];
    bin.count++;
    if (isServerError(s)) bin.errors++;
    const bytes = s.response?.bytes ?? s.responseBytes;
    if (bytes != null) {
      bin.bytes += bytes;
      bin.byteSamples++;
    }
  }
  return bins.map((b) => ({
    ...b,
    rate: (b.count * 1000) / (b.end - b.start),
    errorPercent: b.count ? (100 * b.errors) / b.count : null,
  }));
}

export function latencyBins(samples: Samples) {
  const times = samples
    .filter((s) => s.status !== null && s.error === null)
    .map((s) => s.elapsedMs);
  if (!times.length) return [];
  const max = Math.max(...times),
    step = niceStep(Math.max(0.1, max / 7));
  const bins = Array.from({ length: Math.max(1, Math.ceil(max / step)) }, (_, i) => ({
    start: i * step,
    end: (i + 1) * step,
    count: 0,
  }));
  for (const time of times) bins[Math.max(0, Math.ceil(time / step) - 1)].count++;
  return bins;
}
