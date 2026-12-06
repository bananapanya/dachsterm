import { lazy, Suspense, type ComponentProps } from 'react';
import { tr } from '../lib/i18n';

import { games, type GameId } from '../features/games/catalog';
import { PlainTab } from './GroupTabBar';

export function GameTab({
  id,
  ...actions
}: {
  id: GameId;
  active: boolean;
  select: () => void;
  close: () => void;
}) {
  return (
    <PlainTab
      {...actions}
      tabKey={'game:' + id}
      id={'game-tab-' + id}
      controls={'game-panel-' + id}
      title={games.find((game) => game.id === id)?.title ?? ''}
    />
  );
}

const GamePane = lazy(() => import('../features/games/GamePane'));
export function GameCell(props: ComponentProps<typeof GamePane>) {
  return (
    <Suspense fallback={props.visible ? <p>{tr('app.app.preparing')}</p> : null}>
      <GamePane {...props} />
    </Suspense>
  );
}
