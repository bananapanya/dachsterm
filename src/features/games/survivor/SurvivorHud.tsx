import { richText, tr } from '../../../lib/i18n';
import { MAX_LEVEL, xpToNextLevel } from './content';
import { waveBeat } from './encounters';
import type { SurvivorRun } from './types';

export function SurvivorHud({
  run,
  balance,
  bossTime,
}: {
  run: SurvivorRun;
  balance: number;
  bossTime: string;
}) {
  return (
    <div className="survivor-hud" aria-label={tr('games.survivorGame.battleInfo')}>
      <div>
        <strong>{richText('games.survivorGame.stage', { index: run.stage.index })}</strong>
        <span>
          {run.stage.phase === 'wave'
            ? tr('games.survivorWave.status', {
                beat: tr(waveBeat(run.stage.waveTicks).label),
                value1: Math.max(0, Math.ceil((3600 - run.stage.waveTicks) / 60)),
              })
            : run.stage.phase === 'bossWarning'
              ? tr('games.survivorGame.bossAlert')
              : tr('games.survivorGame.bossFight', { value1: bossTime })}
        </span>
      </div>
      <div>
        <label htmlFor="survivor-hp">
          HP {Math.ceil(run.player.hp)} / {run.player.stats.maxHp}
        </label>
        <progress id="survivor-hp" max={run.player.stats.maxHp} value={run.player.hp} />
      </div>
      <div>
        <label htmlFor="survivor-xp">
          {richText('games.survivorGame.level', {
            level: run.level,
            value2:
              run.level === MAX_LEVEL
                ? 'MAX'
                : `XP ${Math.floor(run.xp)} / ${xpToNextLevel(run.level)}`,
          })}
        </label>
        <progress
          id="survivor-xp"
          max={run.level === MAX_LEVEL ? 1 : xpToNextLevel(run.level)}
          value={run.level === MAX_LEVEL ? 1 : run.xp}
        />
      </div>
      <div>
        <span>
          {richText('games.survivorGame.thisRoundCollectBoss', {
            value1: Math.floor(run.gold),
            bossRewardGold: run.bossRewardGold,
          })}
        </span>
        <span>
          {richText('games.survivorGame.permanentBalanceKilled', {
            gold: balance,
            kills: run.kills,
          })}
        </span>
      </div>
    </div>
  );
}
