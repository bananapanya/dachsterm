import { useState } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number } from './model';

export function TimelineNavigation({
  seconds,
  cursor,
  move,
  select,
}: {
  seconds: number[];
  cursor: number;
  move: (index: number | null) => void;
  select: (range: [number, number]) => void;
}) {
  const t = useTranslation();
  const [start, setStart] = useState<number | null>(null);
  return (
    <details>
      <summary>{t('api.load.timelineNavigation')}</summary>
      <div className="api-load-row">
        <label>
          {t('api.load.timelineTime')}
          <input
            type="range"
            min={0}
            max={seconds.length - 1}
            value={cursor}
            aria-valuetext={t('api.measure.duration', { seconds: number(seconds[cursor]) })}
            onChange={(event) => move(Number(event.target.value))}
          />
          {number(seconds[cursor])} s
        </label>
        <button type="button" onClick={() => setStart(seconds[cursor])}>
          {t('api.load.markStart')}
        </button>
        <button
          type="button"
          disabled={start === null}
          onClick={() => {
            if (start === null) return;
            const first = seconds.findIndex((n) => n >= start);
            if (first >= 0) select([Math.min(first, cursor), Math.max(first, cursor)]);
            setStart(null);
          }}
        >
          {t('api.load.markEnd')}
        </button>
        <button
          type="button"
          onClick={() => {
            setStart(null);
            move(null);
          }}
        >
          {t('api.load.followLatest')}
        </button>
      </div>
    </details>
  );
}
