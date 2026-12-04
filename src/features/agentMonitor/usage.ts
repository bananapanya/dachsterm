import { tr } from '../../lib/i18n';
import { formatSpan } from './format';
import type { UsageView } from './types';

/** A reading of the five-hour limit, kept to tell how fast it is being used. */
export type UsageSample = { at: number; percent: number };

/** Samples older than this say nothing about the pace now. */
export const PACE_WINDOW_MS = 30 * 60_000;
/** Below this span between samples the pace is noise. */
const PACE_MIN_SPAN_MS = 2 * 60_000;

/**
 * Adds a reading. A drop means the window reset, so earlier readings no longer apply. A reading
 * no newer than the last is the same status line read again and is left out.
 */
export function addSample(samples: UsageSample[], sample: UsageSample): UsageSample[] {
  const last = samples[samples.length - 1];
  if (last && sample.at <= last.at) return samples;
  const kept = last && sample.percent < last.percent ? [] : samples;
  return [...kept.filter((s) => sample.at - s.at <= PACE_WINDOW_MS), sample];
}

/**
 * When the limit would be used up at the pace of the kept readings, or null when there is no
 * pace yet or the window resets first. An estimate, and shown as one.
 */
export function runOutAt(samples: readonly UsageSample[], resetsAt: number | null): number | null {
  if (samples.length < 2) return null;
  const first = samples[0];
  const last = samples[samples.length - 1];
  const span = last.at - first.at;
  const used = last.percent - first.percent;
  if (span < PACE_MIN_SPAN_MS || used <= 0) return null;
  const at = last.at + ((100 - last.percent) / used) * span;
  return resetsAt !== null && at >= resetsAt ? null : at;
}

/** A status line older than this is labelled with its age. */
const STALE_USAGE_MS = 60_000;

/** `N분 전 기준` when the numbers come from a status line written a while ago. */
export function usageAge(usage: UsageView | null, nowMs: number): string | null {
  if (!usage || usage.asOf === null || (!usage.fiveHour && !usage.sevenDay)) return null;
  const age = nowMs - usage.asOf;
  return age < STALE_USAGE_MS
    ? null
    : tr('agentMonitor.usageAsOf', { span: formatSpan(age / 1000) });
}

/** A limit to draw: which window it is, its use from 0 to 1 and when it resets. */
export type Limit = {
  window: 'fiveHour' | 'sevenDay';
  used: number;
  resetsAt: number | null;
};

/** The limits the status line gave, the most used first: the outer ring is the one that binds. */
export function limitsOf(usage: UsageView | null | undefined): Limit[] {
  const out: Limit[] = [];
  for (const window of ['fiveHour', 'sevenDay'] as const) {
    const limit = usage?.[window];
    if (limit)
      out.push({
        window,
        used: Math.max(0, Math.min(1, limit.usedPercentage / 100)),
        resetsAt: limit.resetsAt,
      });
  }
  return out.sort((a, b) => b.used - a.used);
}

export const FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'] as const;
export type Family = (typeof FAMILIES)[number];

/** The model family in a model name such as `claude-opus-4-1`, or null for any other model. */
export function familyOf(model: string | null): Family | null {
  const name = (model ?? '').toLowerCase();
  if (name.includes('fable') || name.includes('mythos')) return 'fable';
  return FAMILIES.find((f) => name.includes(f)) ?? null;
}

/** Output tokens per model family over the sessions, the largest first, families with none left out. */
export function modelShares(
  sessions: readonly { model: string | null; tokens: { output: number } }[],
) {
  const sums = new Map<Family, number>();
  for (const s of sessions) {
    const family = familyOf(s.model);
    if (family) sums.set(family, (sums.get(family) ?? 0) + s.tokens.output);
  }
  return [...sums]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([family, output]) => ({ family, output }));
}
