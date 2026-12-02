import { getLocale, tr } from '../lib/i18n';
import { elapsedText } from './agentRows';

/** When an entry happened, as the list shows it: how long ago, then the clock time. */
export function activityTime(at: number, now: number) {
  const ago =
    now - at < 60_000
      ? tr('git.commitCard.justNow')
      : tr('app.activityText.ago', { elapsed: elapsedText(now - at) });
  const clock = new Date(at).toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${ago} · ${clock}`;
}
