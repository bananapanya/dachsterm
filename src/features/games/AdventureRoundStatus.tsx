import { tr, richText } from '../../lib/i18n';
import type { Adventure } from './adventureEngine';
import { BIOMES } from './adventureLevels';

export function AdventureRoundStatus({
  state,
  phase,
  continueGame,
}: {
  state: Adventure;
  phase: string;
  continueGame: () => void;
}) {
  const level = state.level;
  return (
    <>
      <p className="game-status" role="status">
        {state.won
          ? tr('games.adventureGame.sectionCompletePointsSpaceNext', {
              name: level.name,
              score: state.score,
            })
          : state.over
            ? tr('games.adventureGame.gameOverRetryAtThe')
            : phase === 'ready'
              ? tr('games.adventureGame.pressSpaceToStartThe')
              : phase === 'paused'
                ? tr('games.adventureGame.pauseSpacePToContinue')
                : tr('games.adventureGame.inProgress')}
      </p>
      {state.won && (
        <button className="adventure-next" onClick={continueGame}>
          {richText('games.adventureGame.nextSection', {
            name: BIOMES[(level.index + 1) % BIOMES.length].name,
          })}
        </button>
      )}
      {state.over && !state.won && (
        <button onClick={continueGame}>{tr('games.adventureGame.retryAtTheSpaceTab')}</button>
      )}
    </>
  );
}
