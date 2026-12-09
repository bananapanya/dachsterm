import { memo } from 'react';
import { useTranslation } from '../../lib/i18n';
import { snackCourses } from './snackCourses';
import { SNACK_SECONDS } from './dachsEngines';
import { Stats, useBest } from './shared';

export const SnackHud = memo(function SnackHud({
  course,
  progress,
  score,
  lives,
  combo,
  seconds,
}: {
  course: number;
  progress: number;
  score: number;
  lives: number;
  combo: number;
  seconds: number;
}) {
  const best = useBest('snack', score);
  const tr = useTranslation();
  const order = snackCourses[course];
  const filled = progress === order.target;
  return (
    <>
      <div className="snack-heading">
        <strong>{tr(order.title)}</strong>
        <span className="snack-order" data-testid="snack-order" data-filled={filled}>
          <span className="snack-order-stamp" aria-hidden="true">
            {filled ? '✓' : '◇'}
          </span>
          {filled
            ? tr('games.snack.orderFilled', { bonus: order.bonus })
            : tr(order.order, { got: progress, total: order.target, bonus: order.bonus })}
        </span>
      </div>
      <Stats score={score} best={best}>
        <div>
          <span>{tr('games.dachsGames.remainingTime')}</span>
          <strong data-testid="snack-time">
            {tr('games.dachsGames.seconds', { value1: seconds })}
          </strong>
        </div>
        <div>
          <span>{tr('games.dachsGames.lives')}</span>
          <strong data-testid="snack-lives" aria-label={tr('games.dachsGames.lives3', { lives })}>
            {'♥'.repeat(lives)}
            {'♡'.repeat(3 - lives)}
          </strong>
        </div>
        <div>
          <span>{tr('games.dachsGames.eatInARow')}</span>
          <strong data-testid="snack-combo">{tr('games.dachsGames.value', { combo })}</strong>
        </div>
      </Stats>
      <div
        className="snack-clock"
        role="progressbar"
        aria-label={tr('games.dachsGames.remainingTreatTime')}
        aria-valuemin={0}
        aria-valuemax={SNACK_SECONDS}
        aria-valuenow={seconds}
      >
        <span style={{ width: `${(100 * seconds) / SNACK_SECONDS}%` }} />
      </div>
    </>
  );
});
