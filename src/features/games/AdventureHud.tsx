import { tr } from '../../lib/i18n';
import type { Adventure } from './adventureEngine';
import { enraged } from './adventureGuardian';
import { Stats } from './shared';
import './adventure.css';

export function PawStamp() {
  return (
    <g className="paw-imprint">
      <ellipse cx="-6" cy="-2" rx="2" ry="3" transform="rotate(-20 -6 -2)" />
      <ellipse cx="-2" cy="-5" rx="2" ry="3" />
      <ellipse cx="3" cy="-5" rx="2" ry="3" />
      <ellipse cx="7" cy="-1" rx="2" ry="3" transform="rotate(20 7 -1)" />
      <path d="M-6 5q0 -3 4 -5q3 -3 5 1q5 3 3 6q-2 2 -6 0q-5 2 -6 -2Z" />
    </g>
  );
}
export function AdventureHud({ state: s, best }: { state: Adventure; best: number }) {
  const progress = Math.min(100, (100 * (s.furthest - 100)) / (s.level.goal - 100));
  const stamps = s.pickups.filter((p) => p.stamp);
  return (
    <div className="trail-hud">
      <Stats score={s.score} best={best} bestLabel={tr('games.adventureGame.maximumDistanceM')}>
        <div>
          <span>{tr('games.adventureGame.health')}</span>
          <strong
            className="trail-hearts"
            data-testid="adventure-health"
            aria-label={tr('games.adventureGame.hp5', { health: s.health })}
          >
            {'♥'.repeat(s.health)}
            {'♡'.repeat(5 - s.health)}
          </strong>
        </div>
        <div title={tr('games.adventureGame.stampReward')}>
          <span>{tr('games.adventureGame.stamps')}</span>
          <strong>
            {stamps.filter((p) => p.taken).length} / {stamps.length}
          </strong>
        </div>
      </Stats>
      <div
        className="trail-route"
        role="progressbar"
        aria-valuenow={Math.floor(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={tr('games.adventureGame.progress')}
      >
        <span className="trail-distance" style={{ width: `${progress}%` }} />
        {s.level.checkpoints.map((x) => (
          <i
            key={x}
            data-reached={s.checkpoint >= x}
            style={{ left: `${(100 * (x - 100)) / (s.level.goal - 100)}%` }}
          />
        ))}
      </div>
    </div>
  );
}
const cues = {
  charge: 'games.adventureGame.chargeWarningJumpToAvoid',
  leap: 'games.adventureGame.leapWarningAvoidTheLanding',
  roots: 'games.adventureGame.roots',
  flood: 'games.adventureGame.flood',
  quake: 'games.adventureGame.quake',
  hail: 'games.adventureGame.hail',
} as const;
export function GuardianHud({ state: s }: { state: Adventure }) {
  const b = s.boss;
  const raging = enraged(b);
  return (
    <div className="adventure-boss-hud" data-enraged={raging}>
      <div className="guardian-health">
        <strong>{s.level.arena.name}</strong>
        <span>
          {b.health} / {b.maxHealth}
        </span>
      </div>
      <div className="guardian-meter">
        <i style={{ width: `${(100 * b.health) / b.maxHealth}%` }} />
      </div>
      <div className="guardian-cue">
        {raging && <b>{tr('games.adventureGame.enraged')}</b>}
        {b.mode === 'defeated'
          ? tr('games.adventureGame.exitOpened')
          : b.mode === 'intro'
            ? tr('games.adventureGame.guard')
            : b.mode === 'recover'
              ? tr('games.adventureGame.vulnerabilitySpaceKickHeadStomp')
              : tr(cues[b.move])}
      </div>
    </div>
  );
}
export function AdventureOverlay({
  state: s,
  phase,
  onContinue,
}: {
  state: Adventure;
  phase: string;
  onContinue: () => void;
}) {
  const ready = !s.over && phase === 'ready';
  const title = s.won
    ? tr('games.adventureGame.passed', { name: s.level.name })
    : s.over
      ? tr('games.adventureGame.takeABreakAndContinue')
      : ready
        ? s.level.arena.name
        : tr('games.adventureGame.adventurePausedTemporarily');
  const detail = s.over
    ? tr('games.adventureGame.snackAndBattleScorePoints', { score: s.score })
    : ready
      ? tr('games.adventureGame.objective')
      : s.level.hint;
  return (
    <div className="trail-overlay">
      <div className="trail-card">
        <strong>{title}</strong>
        <p>{detail}</p>
        <button type="button" onClick={onContinue}>
          {s.won
            ? tr('games.adventureGame.spaceStartNextStage')
            : s.over
              ? tr('games.adventureGame.spaceRetryFromLastShelter')
              : ready
                ? tr('games.adventureGame.spaceStartAdventure')
                : tr('games.adventureGame.spacePContinue')}
        </button>
      </div>
    </div>
  );
}
