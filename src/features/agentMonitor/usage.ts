import { tr } from '../../lib/i18n';
import { formatSpan } from './format';
import type { CodexUsageView, LimitWindow, UsageView } from './types';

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

/** A window's length as its label: `5h`, `7d`, `90m`. */
export function windowLabel(minutes: number | null) {
  if (minutes === null || minutes <= 0) return '?';
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

/**
 * Codex's usage windows to show beside Claude Code's, the first labelled with the program: none
 * when no rollout has told them, and no second one where the plan has none.
 */
export function codexWindows(usage: CodexUsageView | null | undefined) {
  const windows = [usage?.primary, usage?.secondary].filter((w) => !!w);
  return windows.map((w, i) => {
    const length = windowLabel(w.windowMinutes);
    const limit: LimitWindow = { usedPercentage: w.usedPercentage, resetsAt: w.resetsAt };
    return { label: i ? length : tr('agentMonitor.usageCodex', { window: length }), limit };
  });
}
