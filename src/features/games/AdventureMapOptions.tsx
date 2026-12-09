import { tr } from '../../lib/i18n';
import { BIOMES, randomAdventureSeed } from './adventureLevels';

export function AdventureMapOptions({
  seed,
  biome,
  playing,
  loadMap,
  seedText,
  setSeedText,
}: {
  seedText: string;
  setSeedText: (value: string) => void;
  seed: number;
  biome: string;
  playing: boolean;
  loadMap: (seed: number, index?: number) => void;
}) {
  return (
    <details className="adventure-map-options">
      <summary>{tr('games.adventureGame.mapSelectionReplayWithSeed')}</summary>
      <p>
        {tr('games.adventureGame.randomAdventureSeed', { seed })} ·{' '}
        {tr('games.adventureGame.sameSeedAndSectionResults')}
      </p>
      <div className="game-actions">
        {BIOMES.map((b, i) => (
          <button
            key={b.id}
            disabled={playing}
            aria-pressed={biome === b.id}
            onClick={() => loadMap(seed, i)}
          >
            {b.name}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!playing && /^\d{1,10}$/.test(seedText) && Number(seedText) <= 4294967295)
            loadMap(Number(seedText));
        }}
      >
        <label>
          {tr('games.adventureGame.mapSeed')}{' '}
          <input
            aria-label={tr('games.adventureGame.mapSeed')}
            inputMode="numeric"
            pattern="[0-9]{1,10}"
            required
            value={seedText}
            disabled={playing}
            onChange={(e) => setSeedText(e.target.value)}
          />
        </label>
        <button disabled={playing || !/^\d{1,10}$/.test(seedText) || Number(seedText) > 4294967295}>
          {tr('games.adventureGame.generateWithSeed')}
        </button>
        <button type="button" disabled={playing} onClick={() => loadMap(randomAdventureSeed())}>
          {tr('games.adventureGame.newRandomMap')}
        </button>
      </form>
      {playing && <p>{tr('games.adventureGame.pauseToChangeTheMap')}</p>}
    </details>
  );
}
