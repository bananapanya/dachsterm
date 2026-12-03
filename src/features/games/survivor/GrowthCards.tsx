import { tr } from '../../../lib/i18n';
import { ItemArt } from './ItemArt';
import type { CardChoice } from './types';

export function GrowthCards({
  choice,
  disabled,
  choose,
}: {
  choice: CardChoice;
  disabled: boolean;
  choose: (id: string) => void;
}) {
  return (
    <div className="survivor-cards" key={choice.id}>
      {choice.cards.map((card, i) => (
        <button
          className="survivor-card"
          data-kind={card.kind}
          key={card.id}
          onClick={() => choose(card.id)}
          disabled={disabled}
        >
          <ItemArt item={card.target} />
          <small>
            <kbd>{i + 1}</kbd>{' '}
            {
              {
                weapon: tr('games.survivorGame.weapon'),
                ability: tr('games.survivorGame.sustainAbility'),
                evolution: tr('games.survivorGame.evolution2'),
                reward: tr('games.survivorGame.immediateReward'),
              }[card.kind]
            }
          </small>
          <strong>{card.name}</strong>
          {(card.kind === 'weapon' || card.kind === 'ability') && (
            <span>
              {card.fromRank
                ? tr('games.survivorGame.rank', {
                    fromRank: card.fromRank,
                    toRank: card.toRank,
                  })
                : tr('games.survivorGame.newRank1')}
            </span>
          )}
          {card.kind === 'weapon' && (
            <span className="survivor-skill-hint">
              {tr(`games.survivorSkill.${card.target}Hint`)}
            </span>
          )}
          <span className="survivor-card-stats">
            {card.effects.map((effect) => (
              <span key={effect.label}>
                {effect.label}{' '}
                <b>
                  {(card.fromRank > 0 || card.kind === 'reward' || effect.before !== 0) &&
                    `${Number(effect.before.toFixed(2))}${effect.unit} → `}
                  {Number(effect.after.toFixed(2))}
                  {effect.unit}
                </b>
              </span>
            ))}
          </span>
          {card.kind === 'evolution' && (
            <span>{tr('games.survivorGame.conditionMetAccumulated3Minutes')}</span>
          )}
        </button>
      ))}
    </div>
  );
}
