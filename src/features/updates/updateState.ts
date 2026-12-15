import { getLocale, tr } from '../../lib/i18n';
import { useSyncExternalStore } from 'react';
import { call, desktop, errorText } from '../../lib/ipc';

/** Mirrors `updates::Phase` in the backend. */
export type UpdatePhase =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'latest'; checked: number }
  | { state: 'available'; version: string; notes: string | null; date: string | null }
  | { state: 'downloading'; version: string; received: number; total: number | null }
  | { state: 'ready'; version: string }
  | { state: 'installing'; version: string }
  | { state: 'failed'; message: string };

export type UpdateStatus = {
  current: string;
  /** The app checks on start and once a day by itself. */
  auto: boolean;
  /** Why this build cannot update itself. */
  unavailable: string | null;
  phase: UpdatePhase;
};

/** The version waiting for the user or being installed, which the title bar points out. */
export function pendingVersion(phase: UpdatePhase): string | null {
  switch (phase.state) {
    case 'available':
    case 'downloading':
    case 'ready':
    case 'installing':
      return phase.version;
    default:
      return null;
  }
}

/**
 * The error a button's request returned, unless the phase already says the same thing: a failed
 * install is both the phase and the request's error.
 */
export const separateError = (phase: UpdatePhase, error: string) =>
  error && !(phase.state === 'failed' && phase.message === error) ? error : '';

export const isBusy = (phase: UpdatePhase) =>
  phase.state === 'checking' || phase.state === 'downloading' || phase.state === 'installing';

const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

export function progressText(phase: Extract<UpdatePhase, { state: 'downloading' }>) {
  if (!phase.total)
    return tr('updates.updateState.mbDownloaded', { value1: megabytes(phase.received) });
  return `${megabytes(phase.received)} / ${megabytes(phase.total)} MB`;
}

/** Whole percent, or null while the size is unknown. */
export function progressPercent(phase: Extract<UpdatePhase, { state: 'downloading' }>) {
  if (!phase.total) return null;
  return Math.min(100, Math.floor((phase.received / phase.total) * 100));
}

export function checkedText(checked: number, now = new Date()) {
  const at = new Date(checked * 1000);
  const time = at.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === now.toDateString()
    ? tr('updates.updateState.today', { time })
    : `${at.toLocaleDateString(getLocale())} ${time}`;
}

/** The title bar notice's words for a phase that `pendingVersion` names. */
export function badgeText(phase: UpdatePhase, version: string) {
  switch (phase.state) {
    case 'downloading': {
      const percent = progressPercent(phase);
      return percent === null
        ? tr('updates.updateBadge.downloading')
        : tr('updates.updateBadge.downloadingPercent', { percent });
    }
    case 'ready':
      return tr('updates.updateBadge.ready', { version });
    case 'installing':
      return tr('updates.updateBadge.installing');
    default:
      return tr('updates.updateBadge.newVersion', { version });
  }
}

/** Settings → 업데이트's status line: the running version, then what the last check found. */
export function statusLine({ current, phase }: UpdateStatus) {
  const head = tr('updates.updateSettings.currentVersion', { version: current });
  const found = (() => {
    switch (phase.state) {
      case 'idle':
        return null;
      case 'checking':
        return tr('updates.updateSettings.checkingForNewVersion');
      case 'latest':
        return tr('updates.updateSettings.latestVersionLastChecked', {
          value1: checkedText(phase.checked),
        });
      case 'failed':
        return phase.message;
      default:
        return tr('updates.updateSettings.newVersion', { version: phase.version });
    }
  })();
  return found ? `${head} · ${found}` : head;
}

let current: UpdateStatus | null = null;
const listeners = new Set<() => void>();
function publish(next: UpdateStatus) {
  current = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Null until the first answer from the backend, and always outside the desktop app. */
export const useUpdateStatus = () => useSyncExternalStore(subscribe, () => current);

export async function loadUpdates() {
  if (!desktop) return;
  publish(await call<UpdateStatus>('update_status'));
}

/** `automatic` checks are skipped by the backend when the user turned them off. */
export async function checkUpdates(automatic: boolean) {
  if (!desktop) return;
  publish(await call<UpdateStatus>('update_check', { automatic }));
}

export async function setAutoUpdates(on: boolean) {
  publish(await call<UpdateStatus>('update_auto_set', { on }));
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Keep reporting progress even if the user leaves the settings panel. */
async function downloadUpdate(version: string) {
  let running = true;
  const download = call('update_download', { version }).finally(() => {
    running = false;
  });
  const watch = (async () => {
    while (running) {
      await pause(400);
      if (running) await loadUpdates();
    }
  })().catch(() => {
    // The final status request below can recover from a failed progress read.
  });
  try {
    await download;
  } finally {
    await watch;
    await loadUpdates();
  }
}

/** A long download can outlive both the original settings panel and its decision to restart. */
export async function installUpdate(
  phase: Extract<UpdatePhase, { state: 'available' | 'ready' }>,
  mayRestart: () => boolean,
) {
  if (!current || current.phase !== phase || !mayRestart()) return;
  const { version } = phase;
  if (phase.state === 'available') {
    publish({ ...current, phase: { state: 'downloading', version, received: 0, total: null } });
    await downloadUpdate(version);
    if (!mayRestart()) return;
  }
  if (current?.phase.state !== 'ready' || current.phase.version !== version) return;
  publish({ ...current, phase: { state: 'installing', version } });
  try {
    await call('update_install', { version });
  } catch (error) {
    // An IPC failure must also release the settings dialog if status cannot be read.
    publish({ ...current, phase: { state: 'failed', message: errorText(error) } });
    throw error;
  }
}

const firstCheck = 10_000;
const daily = 24 * 60 * 60 * 1000;

/**
 * The automatic check: shortly after start, then once a day while the app stays open. The main
 * window runs it once; the backend skips it when the setting is off.
 */
export function startAutomaticChecks(): () => void {
  if (!desktop) return () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const run = async () => {
    try {
      await checkUpdates(true);
    } catch {
      // A failed automatic check stays quiet; the settings show the last result and retry.
    }
    if (!stopped) timer = setTimeout(() => void run(), daily);
  };
  void loadUpdates().catch(() => undefined);
  timer = setTimeout(() => void run(), firstCheck);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
