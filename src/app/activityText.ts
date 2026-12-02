import { elapsedText } from './agentRows';

/** When an entry happened, as the list shows it: how long ago, then the clock time. */
export function activityTime(at: number, now: number) {
  const ago = now - at < 60_000 ? '방금' : `${elapsedText(now - at)} 전`;
  const clock = new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  return `${ago} · ${clock}`;
}
